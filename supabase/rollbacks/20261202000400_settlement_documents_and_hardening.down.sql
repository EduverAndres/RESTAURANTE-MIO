-- Undoes 20261202000400_settlement_documents_and_hardening.sql.
--
-- The courier-documents bucket and the files in it are left in place: they
-- are people's identity papers, and deleting them is a decision to take on
-- purpose through the Storage API, not a side effect of a rollback. With the
-- policies gone only the service role can reach them.
set lock_timeout = '3s';

-- ---------------------------------------------------------------------------
-- 4. Permissions back to how 20260910000400_rls.sql and the earlier grants
--    left them
-- ---------------------------------------------------------------------------
alter policy "profiles: read own or related"
  on public.profiles
  using (
    id = auth.uid()
    or exists (
      select 1
      from public.orders o
      where public.owns_store(o.store_id)
        and (o.customer_id = profiles.id or o.courier_id = profiles.id)
    )
    or exists (
      select 1
      from public.orders o
      where o.courier_id = auth.uid()
        and o.customer_id = profiles.id
    )
  );

update storage.buckets
set file_size_limit = null,
    allowed_mime_types = null
where id in ('store-assets', 'product-images');

alter policy "stores: owner insert"
  on public.stores
  with check (owner_id = auth.uid());

grant execute on function public.user_role_of(uuid) to public, anon;

-- 20260919000900_next_short_code_column_default_grant.sql
grant execute on function public.next_short_code() to anon, authenticated;

grant execute on function public.can_edit_order_items(uuid)
  to public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Courier documents
-- ---------------------------------------------------------------------------
drop policy if exists "courier documents: admin reads all" on storage.objects;
drop policy if exists "courier documents: courier reads own" on storage.objects;
drop policy if exists "courier documents: courier uploads into own folder"
  on storage.objects;

alter table public.courier_profiles
  drop constraint if exists courier_profiles_document_paths;

alter table public.courier_profiles
  drop column if exists id_document_path,
  drop column if exists license_document_path,
  drop column if exists soat_document_path;

-- ---------------------------------------------------------------------------
-- 2. Admin balances
-- ---------------------------------------------------------------------------
drop function if exists public.admin_courier_balances();

-- ---------------------------------------------------------------------------
-- 1. Settlement windows: back to UTC days
-- ---------------------------------------------------------------------------
-- generate_courier_payouts, v1 (20261124000300_courier_ledger.sql).
create or replace function public.generate_courier_payouts(
  p_period_start date,
  p_period_end date
)
returns table (
  payouts_created integer,
  payouts_skipped integer,
  entries_settled integer,
  debts_carried integer
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  -- Same UTC day boundary as generate_payouts.
  v_to timestamptz := ((p_period_end + 1)::timestamp at time zone 'UTC');
begin
  perform pg_advisory_xact_lock(hashtext('public.generate_courier_payouts'));

  perform 1
  from public.courier_payouts prev
  where
-- codegen:begin(courier_carryable_lock)
prev.status = 'pending' and prev.net < 0 and prev.carried_into_payout_id is null and prev.period_end < p_period_start
-- codegen:end(courier_carryable_lock)
  for update;

  return query
  with entries as (
    -- Everything not settled yet up to the end of the period, stragglers
    -- from earlier periods included.
    select l.id, l.courier_id, l.kind, l.earnings, l.cash_collected, l.amount
    from public.courier_ledger l
    where l.settled_in_payout_id is null
      and l.occurred_at < v_to
  ),
  totals as (
    select
      e.courier_id,
      (count(*) filter (where e.kind = 'delivery'))::integer as deliveries,
      sum(e.earnings) as earnings,
      sum(e.cash_collected) as cash_collected,
      sum(e.amount) as adjustments
    from entries e
    group by e.courier_id
  ),
  carry as (
    select prev.id, prev.courier_id, prev.net
    from public.courier_payouts prev
    where
-- codegen:begin(courier_carryable)
prev.status = 'pending' and prev.net < 0 and prev.carried_into_payout_id is null and prev.period_end < p_period_start
-- codegen:end(courier_carryable)
  ),
  carry_totals as (
    select c.courier_id, sum(c.net) as carried_in
    from carry c
    group by c.courier_id
  ),
  inserted as (
    insert into public.courier_payouts (
      courier_id, period_start, period_end, deliveries, earnings,
      cash_collected, adjustments, carried_in, net
    )
    select
      t.courier_id,
      p_period_start,
      p_period_end,
      t.deliveries,
      t.earnings,
      t.cash_collected,
      t.adjustments,
      coalesce(ct.carried_in, 0),
-- codegen:begin(courier_payout_net)
t.earnings - t.cash_collected + t.adjustments + coalesce(ct.carried_in, 0)
-- codegen:end(courier_payout_net)
    from totals t
    left join carry_totals ct on ct.courier_id = t.courier_id
    on conflict on constraint courier_payouts_period_key do nothing
    returning id, courier_id
  ),
  settled as (
    update public.courier_ledger l
      set settled_in_payout_id = i.id
    from inserted i, entries e
    where l.id = e.id
      and e.courier_id = i.courier_id
      and l.settled_in_payout_id is null
    returning l.id
  ),
  carried as (
    update public.courier_payouts prev
      set carried_into_payout_id = i.id
    from inserted i, carry c
    where prev.id = c.id
      and c.courier_id = i.courier_id
      and prev.carried_into_payout_id is null
      and prev.status = 'pending'
    returning prev.id
  )
  select
    (select count(*) from inserted)::integer,
    ((select count(*) from totals) - (select count(*) from inserted))::integer,
    (select count(*) from settled)::integer,
    (select count(*) from carried)::integer;
end;
$$;

revoke all on function public.generate_courier_payouts(date, date) from public, anon, authenticated;
grant execute on function public.generate_courier_payouts(date, date) to service_role;

-- generate_payouts, v4 (20261124000900_ad_campaigns.sql).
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
  -- Mirrors `periodEndExclusive` in `lib/payouts/compute.ts`, which builds
  -- `YYYY-MM-DDT00:00:00.000Z`. `at time zone 'UTC'` is load-bearing: a bare
  -- `::timestamptz` would be read in the session's time zone and shift every
  -- period boundary by the deployment's offset.
  v_from timestamptz := (p_period_start::timestamp at time zone 'UTC');
  v_to timestamptz := ((p_period_end + 1)::timestamp at time zone 'UTC');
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
  with eligible as (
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
    where
-- codegen:begin(eligible)
o.status = 'delivered'
    and o.payment_status <> 'refunded'
    and (o.payment_status = 'paid' or o.payment_method = 'cash')
-- codegen:end(eligible)
      and o.delivered_at >= v_from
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
        and o.delivered_at >= (settled.period_start::timestamp at time zone 'UTC')
        and o.delivered_at < ((settled.period_end + 1)::timestamp at time zone 'UTC')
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
      store_id, period_start, period_end, gross, commission, cash_collected,
      plan_fee, ads_fee, delivery_and_tips, carried_in, net
    )
    select
      t.store_id,
      p_period_start,
      p_period_end,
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

alter table public.payouts
  drop constraint if exists payouts_window_order;

alter table public.payouts
  drop column if exists window_start,
  drop column if exists window_end;

reset lock_timeout;
