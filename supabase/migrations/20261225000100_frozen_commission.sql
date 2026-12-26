-- The commission of an order no longer changes after the order is placed.
--
-- `compute_order_totals` runs on every update and read the store's CURRENT
-- rates, so changing a rate recharged old orders on their next update (a
-- refund, a status change). The percentage is now frozen in the order. One is
-- enough: nothing changes `type` or `payment_method` after the insert.
--
-- Changes no price, no payout and no existing order.
--
-- Undo: restore `compute_order_totals` from 20261105000300 and
-- `protect_order_columns` from 20261124000600, then drop the column.

set lock_timeout = '3s';

alter table public.orders
  add column platform_fee_pct numeric not null default 0 check (platform_fee_pct >= 0);

comment on column public.orders.platform_fee_pct is
  'Commission percentage frozen when the order was created.';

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

-- Same function as 20261105000300_discounts_loyalty_referrals.sql, with the
-- frozen percentage.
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
  else
    -- Frozen with the order, whatever the statement wrote.
    new.platform_fee_pct := old.platform_fee_pct;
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
    + coalesce(new.delivery_fee, 0) + coalesce(new.tip, 0);
  return new;
end;
$$;

-- Same function as 20261124000600_companies.sql, plus the new column.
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
