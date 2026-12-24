-- Platform fees: a service fee per order, a fee per courier delivery, and a
-- commission that no longer changes after the order is placed.
--
-- 1. `orders.platform_fee_pct`: the commission percentage, frozen when the
--    order is created. `compute_order_totals` runs on every update and used to
--    read the store's CURRENT rates, so changing a rate recharged old orders on
--    their next update (a refund, a status change). One percentage is enough:
--    nothing changes `type` or `payment_method` after the insert.
-- 2. `orders.service_fee`: what the customer pays the platform, stamped at
--    insert from `platform_settings.service_fee`. Zero at the table and on
--    company accounts. Part of `total`, never of the merchant's sale or its
--    commission. `payouts.service_fees` charges it to the merchant that took
--    the cash.
-- 3. `orders.courier_fee`: what a platform courier pays per delivery, stamped
--    when they take the order from `platform_settings.courier_fee`, never above
--    the delivery fee and zero on their first 20 completed deliveries. The
--    ledger, the cash in progress and the cash cap use the net.
--
-- Both settings start at 0, so applying this changes no price, no payout and
-- no existing order.
--
-- Undo: supabase/rollbacks/20261203000100_platform_fees.down.sql.

set lock_timeout = '3s';

-- ---------------------------------------------------------------------------
-- 1. Settings and columns
-- ---------------------------------------------------------------------------
alter table public.platform_settings
  add column service_fee numeric not null default 0
    constraint platform_settings_service_fee_check
      check (service_fee between 0 and 10000 and service_fee = trunc(service_fee)),
  add column courier_fee numeric not null default 0
    constraint platform_settings_courier_fee_check
      check (courier_fee between 0 and 5000 and courier_fee = trunc(courier_fee));

comment on column public.platform_settings.service_fee is
  'Pesos the customer pays the platform per delivery or pickup order. 0 = off.';
comment on column public.platform_settings.courier_fee is
  'Pesos a platform courier pays per completed delivery, from the delivery fee. 0 = off.';

alter table public.orders
  add column platform_fee_pct numeric not null default 0 check (platform_fee_pct >= 0),
  add column service_fee numeric not null default 0 check (service_fee >= 0),
  add column courier_fee numeric not null default 0 check (courier_fee >= 0);

comment on column public.orders.platform_fee_pct is
  'Commission percentage frozen when the order was created.';
comment on column public.orders.service_fee is
  'Platform income paid by the customer, included in total. Stamped at insert.';
comment on column public.orders.courier_fee is
  'Platform income taken from the delivery fee. Stamped when a courier takes the order.';

alter table public.payouts
  add column service_fees numeric not null default 0;

comment on column public.payouts.service_fees is
  'Service fees the merchant collected in cash and owes the platform.';

-- ---------------------------------------------------------------------------
-- 2. Existing orders keep the commission they have
-- ---------------------------------------------------------------------------
-- Without the triggers: they would recompute the very amounts this preserves.
-- An order whose stored commission is not today's percentage gets the one that
-- reproduces it.
alter table public.orders disable trigger user;

update public.orders o
set platform_fee_pct = case
    when o.subtotal > o.merchant_discount
      and o.platform_fee <> round((o.subtotal - o.merchant_discount) * r.pct / 100, 2)
      then o.platform_fee * 100 / (o.subtotal - o.merchant_discount)
    else r.pct
  end
from (
  select o2.id,
    (case
      when o2.type = 'table' then 0
      when s.founder_until is not null
        and (o2.created_at at time zone 'America/Bogota')::date <= s.founder_until then 0
      else s.commission_pct
    end)
    + (case when o2.payment_method = 'cash' then 0 else s.online_payment_pct end) as pct
  from public.orders o2
  join public.stores s on s.id = o2.store_id
) r
where r.id = o.id;

alter table public.orders enable trigger user;

-- ---------------------------------------------------------------------------
-- 3. What an order costs
-- ---------------------------------------------------------------------------
-- Same function as 20261105000300_discounts_loyalty_referrals.sql, with the
-- frozen percentage and the two fees.
create or replace function public.compute_order_totals()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  s_commission numeric;
  s_online numeric;
  s_founder_until date;
  v_service_fee numeric;
  v_courier_fee numeric;
  v_completed integer;
  v_md numeric;
  v_pd numeric;
begin
  if tg_op = 'INSERT' then
    select s.commission_pct, s.online_payment_pct, s.founder_until
      into s_commission, s_online, s_founder_until
    from public.stores s
    where s.id = new.store_id;
    new.platform_fee_pct :=
-- codegen:begin(fee_pct)
(case
      when new.type = 'table' then 0
      when s_founder_until is not null
        and (coalesce(new.created_at, now()) at time zone 'America/Bogota')::date <= s_founder_until then 0
      else coalesce(s_commission, 0)
    end)
    + (case when new.payment_method = 'cash' then 0 else coalesce(s_online, 0) end)
-- codegen:end(fee_pct)
    ;
    select s.service_fee into v_service_fee
    from public.platform_settings s
    where s.id;
    new.service_fee :=
-- codegen:begin(service_fee)
(case when new.type = 'table' or new.payment_method = 'corporate' or coalesce(new.subtotal, 0) <= 0 then 0 else coalesce(v_service_fee, 0) end)
-- codegen:end(service_fee)
    ;
  else
    -- Frozen with the order, whatever the statement wrote.
    new.platform_fee_pct := old.platform_fee_pct;
    new.service_fee := old.service_fee;
  end if;

  if new.courier_id is null or new.type <> 'delivery' then
    new.courier_fee := 0;
  elsif tg_op = 'INSERT' or new.courier_id is distinct from old.courier_id then
    select s.courier_fee into v_courier_fee
    from public.platform_settings s
    where s.id;
    select count(*) into v_completed
    from public.orders o
    where o.courier_id = new.courier_id
      and o.type = 'delivery'
      and o.status = 'delivered'
      and o.id <> new.id;
    new.courier_fee :=
-- codegen:begin(courier_fee)
(case when v_completed < 20 then 0 else least(coalesce(v_courier_fee, 0), coalesce(new.delivery_fee, 0)) end)
-- codegen:end(courier_fee)
    ;
  else
    new.courier_fee := least(old.courier_fee, coalesce(new.delivery_fee, 0));
  end if;

  -- Mirror of `clampDiscounts` in lib/discounts.ts.
-- codegen:begin(discount_clamp)
v_md := least(greatest(round(coalesce(new.merchant_discount, 0)), 0), greatest(round(coalesce(new.subtotal, 0)), 0));
  v_pd := least(greatest(round(coalesce(new.platform_discount, 0)), 0), greatest(round(coalesce(new.subtotal, 0)), 0) - v_md);
-- codegen:end(discount_clamp)
  new.merchant_discount := v_md;
  new.platform_discount := v_pd;

  new.platform_fee := round((coalesce(new.subtotal, 0) - v_md) * new.platform_fee_pct / 100, 2);
  new.total := coalesce(new.subtotal, 0) - v_md - v_pd
    + coalesce(new.delivery_fee, 0) + coalesce(new.tip, 0) + new.service_fee;
  return new;
end;
$$;

-- Same function as 20261124000600_companies.sql, plus the new columns.
create or replace function public.protect_order_columns()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user not in ('anon', 'authenticated') or public.is_admin() then
    return new;
  end if;

  if new.store_id is distinct from old.store_id
     or new.customer_id is distinct from old.customer_id
     or new.address_id is distinct from old.address_id
     or new.type is distinct from old.type
     or new.table_number is distinct from old.table_number
     or new.short_code is distinct from old.short_code
     or new.subtotal is distinct from old.subtotal
     or new.delivery_fee is distinct from old.delivery_fee
     or new.platform_fee is distinct from old.platform_fee
     or new.platform_fee_pct is distinct from old.platform_fee_pct
     or new.service_fee is distinct from old.service_fee
     or (new.courier_fee is distinct from old.courier_fee
       and new.courier_id is not distinct from old.courier_id)
     or new.tip is distinct from old.tip
     or new.total is distinct from old.total
     or new.payment_method is distinct from old.payment_method
     or new.payment_status is distinct from old.payment_status
     or new.payment_ref is distinct from old.payment_ref
     or new.merchant_discount is distinct from old.merchant_discount
     or new.platform_discount is distinct from old.platform_discount
     or new.coupon_id is distinct from old.coupon_id
     or new.loyalty_redeemed is distinct from old.loyalty_redeemed
     or new.credit_id is distinct from old.credit_id
     or new.company_id is distinct from old.company_id
     or new.company_member_id is distinct from old.company_member_id
     or new.corporate_period is distinct from old.corporate_period
     or new.corporate_reference is distinct from old.corporate_reference
     or new.created_at is distinct from old.created_at then
    raise exception 'Only the server can change the price, payment or ownership of an order'
      using errcode = 'insufficient_privilege';
  end if;

  -- The courier column only ever goes from empty to the caller: a courier
  -- claiming the order. Nobody hands an order to someone else this way.
  if new.courier_id is distinct from old.courier_id
     and not (old.courier_id is null and new.courier_id = auth.uid()) then
    raise exception 'Only a courier can assign an order, and only to themselves'
      using errcode = 'insufficient_privilege';
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. The courier is owed the net
-- ---------------------------------------------------------------------------
-- Same functions as 20261124000300_courier_ledger.sql, minus the courier fee.
create or replace function public.record_courier_delivery()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if
-- codegen:begin(courier_entry_eligible)
new.status = 'delivered' and new.type = 'delivery' and new.courier_id is not null and (new.payment_method = 'cash' or new.payment_status in ('paid', 'refunded'))
-- codegen:end(courier_entry_eligible)
  then
    insert into public.courier_ledger
      (courier_id, kind, order_id, store_id, occurred_at, payment_method,
       earnings, cash_collected)
    values (
      new.courier_id,
      'delivery',
      new.id,
      new.store_id,
      coalesce(new.delivered_at, now()),
      new.payment_method,
-- codegen:begin(courier_earnings)
(new.delivery_fee + new.tip - new.courier_fee)
-- codegen:end(courier_earnings)
      ,
-- codegen:begin(courier_cash)
(case when new.payment_method = 'cash' then new.total else 0 end)
-- codegen:end(courier_cash)
    )
    -- An online payment confirmed after the delivery fires this again;
    -- the first entry stands.
    on conflict (order_id) where kind = 'delivery' do nothing;
  end if;
  return new;
end;
$$;

create or replace function public.courier_cash_in_progress(p_courier uuid)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(sum(
-- codegen:begin(courier_cash_owed_in_progress)
greatest(0, (case when o.payment_method = 'cash' then o.total else 0 end) - (o.delivery_fee + o.tip - o.courier_fee))
-- codegen:end(courier_cash_owed_in_progress)
  ), 0)
  from public.orders o
  where o.courier_id = p_courier
    and o.type = 'delivery'
    and o.status in ('ready', 'picked_up');
$$;

create or replace function public.guard_courier_cash_cap()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cap numeric;
  v_exposure numeric;
  v_owed numeric;
begin
  -- Only a courier claiming through the API is capped: the service role and
  -- admins may assign anyone.
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;
  if old.courier_id is not null or new.courier_id is null then
    return new;
  end if;
  if new.payment_method <> 'cash' then
    return new;
  end if;

  -- Serialises this courier's simultaneous claims, so two taps cannot both
  -- pass the check on the same headroom.
  perform 1
  from public.courier_profiles
  where user_id = new.courier_id
  for update;

  v_owed :=
-- codegen:begin(courier_cash_owed_new)
greatest(0, (case when new.payment_method = 'cash' then new.total else 0 end) - (new.delivery_fee + new.tip - new.courier_fee))
-- codegen:end(courier_cash_owed_new)
  ;
  select s.courier_cash_debt_cap into v_cap
  from public.platform_settings s
  where s.id;
  v_exposure := public.courier_cash_in_progress(new.courier_id)
    - public.courier_cash_balance(new.courier_id);

  if v_exposure + v_owed > v_cap then
    raise exception 'courier_cash_cap'
      using errcode = 'P0001',
        hint = 'Consigna el efectivo que tienes para seguir tomando pedidos en efectivo.';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. The merchant owes the service fees it took in cash
-- ---------------------------------------------------------------------------
-- generate_payouts, v6: v5 (20261202000400) plus `service_fees`.
create or replace function public.generate_payouts(
  p_period_start date,
  p_period_end date
)
returns table (
  payouts_created integer,
  payouts_skipped integer,
  refunds_reversed integer,
  refunds_resolved integer
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  -- Bogotá days, mirrors `periodStart` / `periodEndExclusive` in
  -- `lib/payouts/compute.ts`. The zone is load-bearing: a bare
  -- `::timestamptz` would be read in the session's time zone.
  v_from timestamptz := (p_period_start::timestamp at time zone 'America/Bogota');
  v_to timestamptz := ((p_period_end + 1)::timestamp at time zone 'America/Bogota');
begin
  perform pg_advisory_xact_lock(hashtext('public.generate_payouts'));

  -- Lock the debts this run may carry before the main statement takes its
  -- snapshot. A concurrent `markPayoutPaid` on one of them waits here, and
  -- once this transaction commits it finds the row carried and refuses.
  perform 1
  from public.payouts prev
  where
-- codegen:begin(carryable_lock)
prev.status = 'pending' and prev.net < 0 and prev.carried_into_payout_id is null and prev.period_end < p_period_start
-- codegen:end(carryable_lock)
  for update;

  return query
  with last_window as (
    -- Where each store's previous payout window ended. Its next window starts
    -- there, so consecutive payouts never leave a gap nor overlap — the
    -- one-off move from UTC to Bogotá boundaries included. Mirror of
    -- `previousWindowEnd` in `summarizePayouts`.
    select prev.store_id, max(prev.window_end) as window_end
    from public.payouts prev
    where prev.period_end < p_period_start
    group by prev.store_id
  ),
  eligible as (
    -- Mirror of `isEligible` + the period window in `summarizePayouts`.
    select
      o.store_id,
      sum(
-- codegen:begin(settled_gross)
(o.subtotal - o.merchant_discount)
-- codegen:end(settled_gross)
      ) as gross,
      sum(o.platform_fee) as commission,
      sum(case when
-- codegen:begin(merchant_collected)
o.payment_method = 'cash' and (o.type <> 'delivery' or o.courier_id is null)
-- codegen:end(merchant_collected)
        then
-- codegen:begin(collected_amount)
(o.subtotal - o.merchant_discount - o.platform_discount)
-- codegen:end(collected_amount)
        else 0 end) as cash_collected,
      -- Mirror of `isPassedThroughToMerchant`: delivery fee and tip the
      -- platform collected for an order the merchant handed over.
      sum(case when
-- codegen:begin(merchant_passthrough)
o.payment_method <> 'cash' and (o.type <> 'delivery' or o.courier_id is null)
-- codegen:end(merchant_passthrough)
        then
-- codegen:begin(passthrough_amount)
(o.delivery_fee + o.tip)
-- codegen:end(passthrough_amount)
        else 0 end) as delivery_and_tips,
      -- Mirror of `serviceFeeHeld`: the platform's service fee, in the till of
      -- the merchant that took the cash.
      sum(case when
-- codegen:begin(merchant_collected_fee)
o.payment_method = 'cash' and (o.type <> 'delivery' or o.courier_id is null)
-- codegen:end(merchant_collected_fee)
        then o.service_fee else 0 end) as service_fees
    from public.orders o
    left join last_window lw on lw.store_id = o.store_id
    where
-- codegen:begin(eligible)
o.status = 'delivered'
    and o.payment_status <> 'refunded'
    and (o.payment_status = 'paid' or o.payment_method = 'cash')
-- codegen:end(eligible)
      and o.delivered_at >= coalesce(lw.window_end, v_from)
      and o.delivered_at < v_to
    group by o.store_id
  ),
  pending as (
    -- Refunds no payout has carried yet. Mirror of `planReversals`: a refund
    -- recorded at or after this period's end is skipped entirely.
    select
      r.id as refund_id,
      r.store_id,
      -(
-- codegen:begin(reversal_settled_gross)
(o.subtotal - o.merchant_discount)
-- codegen:end(reversal_settled_gross)
      ) as adj_gross,
-- codegen:begin(reversal_commission)
-o.platform_fee
-- codegen:end(reversal_commission)
        as adj_commission,
      case when
-- codegen:begin(reversal_merchant_collected)
o.payment_method = 'cash' and (o.type <> 'delivery' or o.courier_id is null)
-- codegen:end(reversal_merchant_collected)
        then -(
-- codegen:begin(reversal_collected_amount)
(o.subtotal - o.merchant_discount - o.platform_discount)
-- codegen:end(reversal_collected_amount)
        ) else 0 end as adj_cash,
      -- The customer got the delivery fee and tip back too, so what was
      -- passed through to the merchant for that order is taken back.
      case when
-- codegen:begin(reversal_merchant_passthrough)
o.payment_method <> 'cash' and (o.type <> 'delivery' or o.courier_id is null)
-- codegen:end(reversal_merchant_passthrough)
        then -(
-- codegen:begin(reversal_passthrough_amount)
(o.delivery_fee + o.tip)
-- codegen:end(reversal_passthrough_amount)
        ) else 0 end as adj_passthrough,
      -- The merchant gave the customer the service fee back with the rest.
      case when
-- codegen:begin(reversal_merchant_collected_fee)
o.payment_method = 'cash' and (o.type <> 'delivery' or o.courier_id is null)
-- codegen:end(reversal_merchant_collected_fee)
        then -o.service_fee else 0 end as adj_service_fee,
      -- Mirror of `needsReversal`.
-- codegen:begin(reversal_needed)
exists (
      select 1
      from public.payouts settled
      where settled.store_id = r.store_id
        and o.delivered_at >= settled.window_start
        and o.delivered_at < settled.window_end
        and settled.created_at <= r.issued_at
    )
-- codegen:end(reversal_needed)
        as needs_reversal
    from public.refunds r
    join public.orders o on o.id = r.order_id
    where r.reversed_in_payout_id is null
      and r.issued_at < v_to
  ),
  adjustments as (
    select
      p.store_id,
      sum(p.adj_gross) as gross,
      sum(p.adj_commission) as commission,
      sum(p.adj_cash) as cash_collected,
      sum(p.adj_passthrough) as delivery_and_tips,
      sum(p.adj_service_fee) as service_fees
    from pending p
    where p.needs_reversal
    group by p.store_id
  ),
  plan_fees as (
    -- Mirror of `planFeeForPeriod`: the monthly fee, per billable day.
    select
      s.id as store_id,
      round(pl.monthly_fee * (
-- codegen:begin(billable_days)
greatest(0, p_period_end - greatest(p_period_start, coalesce(s.founder_until + 1, p_period_start)) + 1)
-- codegen:end(billable_days)
      ) / 30) as plan_fee
    from public.stores s
    join public.plans pl on pl.id = s.plan
    where s.status = 'active'
      and pl.monthly_fee > 0
  ),
  ads_fees as (
    -- Mirror of `adsFeesByStore` (lib/ads/billing.ts): each approved
    -- campaign's price per day, for the days of this period it ran. Not
    -- limited to active stores: a suspension pauses the campaigns, and the
    -- days before it still ran.
    select
      c.store_id,
      round(sum(c.daily_price * (
-- codegen:begin(ad_billable_days)
greatest(0, least(c.ends_on, coalesce((c.ended_at at time zone 'America/Bogota')::date - 1, c.ends_on), p_period_end) - greatest(c.starts_on, p_period_start) + 1)
      - coalesce((
        select sum(greatest(0, least(least(c.ends_on, coalesce((c.ended_at at time zone 'America/Bogota')::date - 1, c.ends_on), p_period_end), coalesce((pz.resumed_at at time zone 'America/Bogota')::date - 1, p_period_end)) - greatest(greatest(c.starts_on, p_period_start), (pz.paused_at at time zone 'America/Bogota')::date) + 1))
        from public.ad_campaign_pauses pz
        where pz.campaign_id = c.id
      ), 0)
-- codegen:end(ad_billable_days)
      ))) as ads_fee
    from public.ad_campaigns c
    where c.status in (
-- codegen:begin(ad_billed_statuses)
'active', 'paused', 'ended'
-- codegen:end(ad_billed_statuses)
    )
      -- Only an index-friendly shortcut: outside the period the rule above
      -- counts zero days anyway.
      and c.starts_on <= p_period_end
      and c.ends_on >= p_period_start
    group by c.store_id
  ),
  totals as (
    select
      u.store_id,
      sum(u.gross) as gross,
      sum(u.commission) as commission,
      sum(u.cash_collected) as cash_collected,
      sum(u.plan_fee) as plan_fee,
      sum(u.ads_fee) as ads_fee,
      sum(u.delivery_and_tips) as delivery_and_tips,
      sum(u.service_fees) as service_fees
    from (
      select e.store_id, e.gross, e.commission, e.cash_collected,
        0::numeric as plan_fee, 0::numeric as ads_fee, e.delivery_and_tips,
        e.service_fees
      from eligible e
      union all
      select a.store_id, a.gross, a.commission, a.cash_collected,
        0::numeric, 0::numeric, a.delivery_and_tips, a.service_fees
      from adjustments a
      union all
      select f.store_id, 0::numeric, 0::numeric, 0::numeric,
        f.plan_fee, 0::numeric, 0::numeric, 0::numeric
      from plan_fees f
      where f.plan_fee > 0
      union all
      -- An ads fee alone produces a row, like a plan fee: the days ran.
      select af.store_id, 0::numeric, 0::numeric, 0::numeric,
        0::numeric, af.ads_fee, 0::numeric, 0::numeric
      from ads_fees af
      where af.ads_fee > 0
    ) u
    group by u.store_id
  ),
  carry as (
    -- Mirror of `isCarryable`: open debts from periods that ended before
    -- this one starts.
    select prev.id, prev.store_id, prev.net
    from public.payouts prev
    where
-- codegen:begin(carryable)
prev.status = 'pending' and prev.net < 0 and prev.carried_into_payout_id is null and prev.period_end < p_period_start
-- codegen:end(carryable)
  ),
  carry_totals as (
    select c.store_id, sum(c.net) as carried_in
    from carry c
    group by c.store_id
  ),
  inserted as (
    insert into public.payouts (
      store_id, period_start, period_end, window_start, window_end, gross,
      commission, cash_collected, plan_fee, ads_fee, delivery_and_tips,
      service_fees, carried_in, net
    )
    select
      t.store_id,
      p_period_start,
      p_period_end,
      coalesce(lw.window_end, v_from),
      v_to,
      t.gross,
      t.commission,
      t.cash_collected,
      t.plan_fee,
      t.ads_fee,
      t.delivery_and_tips,
      t.service_fees,
      coalesce(ct.carried_in, 0),
-- codegen:begin(payout_net)
t.gross - t.commission - t.cash_collected - t.plan_fee - t.ads_fee - t.service_fees + t.delivery_and_tips + coalesce(ct.carried_in, 0)
-- codegen:end(payout_net)
    -- Only stores with a row of their own this period: a carry alone never
    -- creates one (mirror of `summarizePayouts`).
    from totals t
    left join carry_totals ct on ct.store_id = t.store_id
    left join last_window lw on lw.store_id = t.store_id
    on conflict on constraint payouts_store_period_key do nothing
    returning id, store_id
  ),
  stamped as (
    update public.refunds r
      set reversed_in_payout_id = i.id
    from inserted i, pending p
    where p.refund_id = r.id
      and p.store_id = i.store_id
      and r.reversed_in_payout_id is null
    returning r.id
  ),
  carried as (
    -- Closes each carried debt. A store whose period already existed got no
    -- inserted row, so nothing of it is stamped and nothing is counted twice.
    update public.payouts prev
      set carried_into_payout_id = i.id
    from inserted i, carry c
    where prev.id = c.id
      and c.store_id = i.store_id
      and prev.carried_into_payout_id is null
      and prev.status = 'pending'
    returning prev.id
  )
  select
    (select count(*) from inserted)::integer,
    ((select count(*) from totals) - (select count(*) from inserted))::integer,
    (select count(*) from pending p where p.needs_reversal)::integer,
    -- `carried` is referenced so the stamp is visibly part of the result;
    -- PostgreSQL runs data-modifying CTEs to completion either way.
    ((select count(*) from stamped) + 0 * (select count(*) from carried))::integer;
end;
$$;

reset lock_timeout;
