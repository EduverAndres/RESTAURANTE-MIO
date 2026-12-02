-- The order state machine moves into the database.
--
-- Until now the legal status moves lived only in the app
-- (`MERCHANT_TRANSITIONS` / `COURIER_TRANSITIONS` in lib/orders/status.ts) and
-- RLS let any party that could update a row write any status. Postgres ORs
-- the USING clauses of every permissive UPDATE policy, and separately their
-- WITH CHECK clauses, so a customer on their own pending order also passed
-- the courier policy's check by setting `courier_id` to themselves — and
-- could then mark the order delivered. A courier could cancel an order after
-- collecting the cash, and a merchant could rewrite `delivered_at` to have
-- old orders settled again.
--
-- This migration closes all of that at the source:
--
-- 1. Column privileges: a signed-in session may only write the five order
--    columns the app actually writes with a session (status, courier_id,
--    estimated_at and the two delivery-confirmation columns). Timestamps are
--    still set by the status trigger, which runs as the table owner.
-- 2. `guard_order_transition`: one BEFORE UPDATE trigger with the transition
--    matrix per actor. The rules are data in lib/orders/transitions.ts; the
--    SQL between the `codegen:` markers is generated from them and pinned by
--    tests/order-state-machine.test.ts. The server (service role) and admins
--    keep their supervisory access.
-- 3. The courier UPDATE policy also checks the role, as defence in depth.
-- 4. A courier's position is readable only while an order they carry is in
--    flight and only while the fix is fresh; only couriers write positions.
-- 5. A payout can only be marked paid with a positive net.
-- 6. The handover code locks for a while instead of forever, and
--    `confirm_delivery_with_code` checks it and closes the order in one
--    transaction.
-- 7. `referral_spent_this_month` loses the browser grants it never needed.
--
-- Undo: supabase/rollbacks/20261202000200_order_state_machine.down.sql.

set lock_timeout = '3s';

-- ---------------------------------------------------------------------------
-- 1. Which order columns a session may write
-- ---------------------------------------------------------------------------
revoke update on public.orders from anon, authenticated;
grant update (
  status,
  courier_id,
  estimated_at,
  delivery_confirmed_by,
  delivery_confirmed_at
) on public.orders to authenticated;

-- ---------------------------------------------------------------------------
-- 2. The transition matrix
-- ---------------------------------------------------------------------------
create or replace function public.guard_order_transition()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_owner boolean;
  v_paid boolean;
begin
  -- The server and admins supervise; this guards browser sessions only.
  if current_user not in ('anon', 'authenticated') or public.is_admin() then
    return new;
  end if;

  v_role := public.user_role_of(v_uid);
  v_owner := public.owns_store(old.store_id);
  -- An online payment must be confirmed before anyone works on the order.
  v_paid := (
-- codegen:begin(order_payment_settled)
old.payment_method = 'cash' or old.payment_status = 'paid'
-- codegen:end(order_payment_settled)
  );

  -- A claim: the courier column goes from empty to the caller, nothing else.
  if old.courier_id is null and new.courier_id is not null then
    if new.courier_id is distinct from v_uid
       or v_role is distinct from 'courier'
       or not public.is_active_courier()
       or old.type <> 'delivery'
       or old.status <> 'ready'
       or new.status is distinct from old.status
       or new.delivery_confirmed_by is distinct from old.delivery_confirmed_by
       or new.delivery_confirmed_at is distinct from old.delivery_confirmed_at
       or not v_paid then
      raise exception 'Este pedido ya no se puede tomar'
        using errcode = 'insufficient_privilege';
    end if;
    return new;
  end if;

  if new.courier_id is distinct from old.courier_id then
    raise exception 'Solo el servidor reasigna un pedido'
      using errcode = 'insufficient_privilege';
  end if;

  if new.status is distinct from old.status then
    if v_owner then
      if not (
-- codegen:begin(merchant_transitions)
(old.status = 'pending' and new.status = 'accepted' and v_paid)
or (old.status = 'pending' and new.status = 'cancelled')
or (old.status = 'accepted' and new.status in ('preparing', 'cancelled'))
or (old.status = 'preparing' and new.status = 'ready')
or (old.status = 'ready' and old.type <> 'delivery' and new.status = 'delivered')
or (old.status = 'ready' and old.type = 'delivery' and old.courier_id is null and new.status = 'picked_up')
or (old.status = 'picked_up' and old.type = 'delivery' and new.status = 'delivered')
-- codegen:end(merchant_transitions)
      ) then
        raise exception 'El restaurante no puede pasar este pedido de % a %',
          old.status, new.status
          using errcode = 'insufficient_privilege';
      end if;
    elsif v_role = 'courier' and old.courier_id = v_uid then
      if not (
-- codegen:begin(courier_transitions)
(old.status = 'ready' and new.status = 'picked_up')
-- codegen:end(courier_transitions)
      ) then
        raise exception 'El domiciliario no puede pasar este pedido de % a %',
          old.status, new.status
          using errcode = 'insufficient_privilege';
      end if;
    elsif old.customer_id = v_uid then
      if not (
-- codegen:begin(customer_transitions)
(old.status = 'pending' and new.status = 'cancelled')
-- codegen:end(customer_transitions)
      ) then
        raise exception 'Solo puedes cancelar un pedido que aún no fue aceptado'
          using errcode = 'insufficient_privilege';
      end if;
    else
      raise exception 'No puedes cambiar el estado de este pedido'
        using errcode = 'insufficient_privilege';
    end if;
  end if;

  -- Who closed a delivery is recorded by the merchant's own close only; the
  -- code and the customer's "Ya lo recibí" go through the server.
  if new.delivery_confirmed_by is distinct from old.delivery_confirmed_by
     or new.delivery_confirmed_at is distinct from old.delivery_confirmed_at then
    if not (
      v_owner
      and old.type = 'delivery'
      and new.status = 'delivered'
      and old.status = 'picked_up'
      and new.delivery_confirmed_by = 'merchant'
    ) then
      raise exception 'Solo el servidor registra quién confirmó la entrega'
        using errcode = 'insufficient_privilege';
    end if;
    new.delivery_confirmed_at := now();
  end if;

  -- The arrival estimate belongs to whoever carries the order.
  if new.estimated_at is distinct from old.estimated_at
     and not (old.courier_id = v_uid or v_owner) then
    raise exception 'Solo quien lleva el pedido actualiza la hora de llegada'
      using errcode = 'insufficient_privilege';
  end if;

  return new;
end;
$$;

revoke all on function public.guard_order_transition()
  from public, anon, authenticated;

-- `orders_1_` sorts after `orders_0_protect_discounts` and before the other
-- BEFORE UPDATE triggers, so a refused move never reaches the cash cap, the
-- confirmation check or the timestamps.
drop trigger if exists orders_1_guard_transition on public.orders;
create trigger orders_1_guard_transition
  before update on public.orders
  for each row execute function public.guard_order_transition();

-- ---------------------------------------------------------------------------
-- 3. The courier policy checks the role as well
-- ---------------------------------------------------------------------------
alter policy "orders: courier claim or advance"
  on public.orders
  using (
    courier_id = auth.uid()
    or (
      courier_id is null
      and status = 'ready'
      and type = 'delivery'
      and public.is_active_courier()
    )
  )
  with check (
    courier_id = auth.uid()
    and public.user_role_of(auth.uid()) = 'courier'
  );

-- ---------------------------------------------------------------------------
-- 4. Courier positions: only couriers write them, only fresh ones are shared
-- ---------------------------------------------------------------------------
alter policy "courier_locations: courier manage own"
  on public.courier_locations
  using (courier_id = auth.uid())
  with check (
    courier_id = auth.uid()
    and public.user_role_of(auth.uid()) = 'courier'
  );

alter policy "courier_locations: read for active order"
  on public.courier_locations
  using (
-- codegen:begin(location_visible)
updated_at > now() - interval '30 minutes'
-- codegen:end(location_visible)
    and exists (
      select 1
      from public.orders o
      where o.courier_id = courier_locations.courier_id
        and o.status in ('ready', 'picked_up')
        and o.type = 'delivery'
        and (o.customer_id = auth.uid() or public.owns_store(o.store_id))
    )
  );

-- ---------------------------------------------------------------------------
-- 5. A payout is paid only when the platform owes the courier something
-- ---------------------------------------------------------------------------
-- NOT VALID: rows already marked paid stay as history; every new paid row
-- and every status change is checked.
alter table public.courier_payouts
  add constraint courier_payouts_paid_needs_positive_net
  check (status <> 'paid' or net > 0) not valid;

-- ---------------------------------------------------------------------------
-- 6. The handover code: a temporary lock and an atomic close
-- ---------------------------------------------------------------------------
create or replace function public.confirm_delivery_with_code(
  p_order_id uuid,
  p_courier_id uuid,
  p_code text,
  p_max_attempts integer,
  p_lock_minutes integer
)
returns table (outcome text, attempts integer, retry_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_code public.delivery_codes%rowtype;
  v_attempts integer;
  v_next integer;
begin
  -- The order first: a second confirmation, a reassigned order or one that
  -- is not on its way any more stops here, before the code is touched.
  select * into v_order
  from public.orders o
  where o.id = p_order_id
  for update;

  if not found
     or v_order.type <> 'delivery'
     or v_order.courier_id is distinct from p_courier_id then
    return query select 'not_found'::text, 0, null::timestamptz;
    return;
  end if;
  if v_order.status = 'delivered' then
    return query select 'already_delivered'::text, 0, null::timestamptz;
    return;
  end if;
  if v_order.status <> 'picked_up' then
    return query select 'wrong_state'::text, 0, null::timestamptz;
    return;
  end if;

  select * into v_code
  from public.delivery_codes d
  where d.order_id = p_order_id
  for update;

  if not found then
    return query select 'none'::text, 0, null::timestamptz;
    return;
  end if;

  v_attempts := v_code.attempts;
  -- A lock lasts p_lock_minutes; once it lapses the counter starts again.
  if v_code.locked_at is not null then
    if v_code.locked_at + make_interval(mins => p_lock_minutes) > now() then
      return query select
        'locked'::text,
        v_attempts,
        v_code.locked_at + make_interval(mins => p_lock_minutes);
      return;
    end if;
    v_attempts := 0;
  end if;

  if v_code.code = p_code then
    update public.delivery_codes d
    set attempts = 0, locked_at = null
    where d.order_id = p_order_id;

    update public.orders o
    set status = 'delivered',
        delivery_confirmed_by = 'code',
        delivery_confirmed_at = now()
    where o.id = p_order_id;

    return query select 'ok'::text, v_attempts, null::timestamptz;
    return;
  end if;

  v_next := v_attempts + 1;
  update public.delivery_codes d
  set attempts = v_next,
      locked_at = case when v_next >= p_max_attempts then now() else null end
  where d.order_id = p_order_id;

  if v_next >= p_max_attempts then
    return query select
      'locked'::text,
      v_next,
      now() + make_interval(mins => p_lock_minutes);
  else
    return query select 'mismatch'::text, v_next, null::timestamptz;
  end if;
end;
$$;

comment on function public.confirm_delivery_with_code(uuid, uuid, text, integer, integer) is
  'Checks the handover code and closes the delivery in one transaction; the lock lapses after p_lock_minutes. Server-only.';

revoke all on function public.confirm_delivery_with_code(uuid, uuid, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.confirm_delivery_with_code(uuid, uuid, text, integer, integer)
  to service_role;

-- ---------------------------------------------------------------------------
-- 7. A helper only security-definer functions call
-- ---------------------------------------------------------------------------
revoke all on function public.referral_spent_this_month()
  from anon, authenticated;

reset lock_timeout;
