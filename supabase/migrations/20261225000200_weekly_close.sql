-- generate_payouts refuses a period it cannot settle without counting orders
-- twice.
--
-- A store's window starts where its previous payout ended, looking only at
-- payouts that ended before the period. So settling a month on top of its
-- weeks, or an old week after a newer one, read the same orders again and
-- transferred them twice. v6 is v5 (20261202000400) plus:
--
--   1. SQLSTATE CQ001 for a period that overlaps or precedes an existing
--      payout. Repeating a period that already has payouts still answers how
--      many were skipped.
--   2. Repeating a period never adds a row to a store settled past it.
--   3. The plan is charged from `stores.active_since`, the day the store was
--      approved or reactivated. It never overcharges, and forgives the days it
--      was active before a suspension in a week still open: exact days would
--      need a history table. v5 charged the whole week to a store approved on
--      Friday and, catching up, weeks it spent pending or suspended.
--
-- The refusal is `PERIOD_CONFLICT_SQL` in lib/payouts/sql.ts, pinned by
-- tests/payouts-sql-drift.test.ts. generate_courier_payouts does not need it:
-- it takes each ledger entry once, by `settled_in_payout_id is null`.
--
-- And the columns the close and the payments need:
--
--   * stores.active_since. Nothing recorded an approval until now, so the stores
--     that already exist count from the day this runs, never earlier.
--   * payouts.announced_at: when the owner was told, and announcing_at: when a
--     run started to. A payout without the first is announced on the next run,
--     even if a process died halfway: its claim expires in 10 minutes. The payouts that already exist count as announced.
--   * paid_method, paid_reference and paid_by on both payout tables: how the
--     money moved and which admin recorded it. The app requires them; there is
--     no constraint because the version still online while this runs does not
--     send them. Stores and couriers cannot read paid_by.
--
-- No existing value changes.
--
-- Undo: supabase/rollbacks/20261225000200_weekly_close.down.sql.

set lock_timeout = '3s';

alter table public.stores
  add column active_since timestamptz not null default now();

comment on column public.stores.active_since is
  'Last time the store became active (its creation until it is approved). Written by trigger only: the plan is billed from here, so earlier active days are forgiven.';

create or replace function public.stamp_store_active_since()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    new.active_since := now();
  elsif new.status = 'active' and old.status <> 'active' then
    new.active_since := now();
  else
    -- An owner may update their store: this date is not theirs to choose.
    new.active_since := old.active_since;
  end if;
  return new;
end;
$$;

revoke all on function public.stamp_store_active_since() from public, anon, authenticated;

create trigger stores_stamp_active_since
  before insert or update of status, active_since on public.stores
  for each row execute function public.stamp_store_active_since();

alter table public.payouts
  add column announced_at timestamptz default now(),
  add column announcing_at timestamptz,
  add column paid_method text,
  add column paid_reference text,
  add column paid_by uuid references public.profiles (id) on delete set null;
alter table public.payouts alter column announced_at drop default;

alter table public.courier_payouts
  add column paid_method text,
  add column paid_reference text,
  add column paid_by uuid references public.profiles (id) on delete set null;

-- Every column but paid_by and the notice ones; a new one needs its own grant.
revoke select on public.payouts from anon, authenticated;
grant select (id, store_id, period_start, period_end, window_start, window_end, gross, commission, cash_collected, plan_fee, ads_fee, delivery_and_tips, carried_in, carried_into_payout_id, net, status, paid_at, paid_method, paid_reference, created_at, updated_at)
  on public.payouts to authenticated;
revoke select on public.courier_payouts from authenticated;
grant select (id, courier_id, period_start, period_end, deliveries, earnings, cash_collected, adjustments, carried_in, carried_into_payout_id, net, status, paid_at, paid_method, paid_reference, created_at, updated_at)
  on public.courier_payouts to authenticated;

comment on column public.payouts.announced_at is
  'When the owner was told about this payout. Null: the next weekly close tells them.';
comment on column public.payouts.paid_reference is
  'Transfer number or receipt the admin wrote when marking it paid.';
comment on column public.courier_payouts.paid_reference is
  'Transfer number or receipt the admin wrote when marking it paid.';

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

  -- After the lock, so a run that was waiting sees what the other one wrote.
  -- Repeating a period that already has payouts stays allowed.
  if exists (
    select 1
    from public.payouts other
    where
-- codegen:begin(period_conflict)
other.period_end >= p_period_start and (other.period_start, other.period_end) <> (p_period_start, p_period_end)
-- codegen:end(period_conflict)
  ) and not exists (
    select 1
    from public.payouts same
    where same.period_start = p_period_start
      and same.period_end = p_period_end
  ) then
    raise exception 'Period % to % overlaps or precedes an existing payout',
      p_period_start, p_period_end
      using errcode = 'CQ001';
  end if;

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
        else 0 end) as delivery_and_tips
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
      sum(p.adj_passthrough) as delivery_and_tips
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
greatest(0, p_period_end - greatest(p_period_start, coalesce(s.founder_until + 1, p_period_start), (s.active_since at time zone 'America/Bogota')::date) + 1)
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
      sum(u.delivery_and_tips) as delivery_and_tips
    from (
      select e.store_id, e.gross, e.commission, e.cash_collected,
        0::numeric as plan_fee, 0::numeric as ads_fee, e.delivery_and_tips
      from eligible e
      union all
      select a.store_id, a.gross, a.commission, a.cash_collected,
        0::numeric, 0::numeric, a.delivery_and_tips
      from adjustments a
      union all
      select f.store_id, 0::numeric, 0::numeric, 0::numeric,
        f.plan_fee, 0::numeric, 0::numeric
      from plan_fees f
      where f.plan_fee > 0
      union all
      -- An ads fee alone produces a row, like a plan fee: the days ran.
      select af.store_id, 0::numeric, 0::numeric, 0::numeric,
        0::numeric, af.ads_fee, 0::numeric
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
      carried_in, net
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
      coalesce(ct.carried_in, 0),
-- codegen:begin(payout_net)
t.gross - t.commission - t.cash_collected - t.plan_fee - t.ads_fee + t.delivery_and_tips + coalesce(ct.carried_in, 0)
-- codegen:end(payout_net)
    -- Only stores with a row of their own this period: a carry alone never
    -- creates one (mirror of `summarizePayouts`).
    from totals t
    left join carry_totals ct on ct.store_id = t.store_id
    left join last_window lw on lw.store_id = t.store_id
    -- Repeating an old period: a store settled past it already had these
    -- orders counted in its later window.
    where not exists (
      select 1
      from public.payouts other
      where other.store_id = t.store_id
        and
-- codegen:begin(store_period_conflict)
other.period_end >= p_period_start and (other.period_start, other.period_end) <> (p_period_start, p_period_end)
-- codegen:end(store_period_conflict)
    )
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

revoke all on function public.generate_payouts(date, date) from public, anon, authenticated;
grant execute on function public.generate_payouts(date, date) to service_role;

reset lock_timeout;
