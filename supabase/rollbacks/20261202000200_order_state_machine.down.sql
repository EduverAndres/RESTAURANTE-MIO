-- Undoes 20261202000200_order_state_machine.sql.
--
-- Restores the previous behaviour exactly: table-wide UPDATE for sessions,
-- no transition trigger, the courier policy without the role check, the
-- untimed position policy, permanent payouts check gone and the handover
-- code back to `try_delivery_code` only. Re-opens the holes the migration
-- closed, so only run it to back out a broken deploy.
set lock_timeout = '3s';

revoke update (
  status,
  courier_id,
  estimated_at,
  delivery_confirmed_by,
  delivery_confirmed_at
) on public.orders from authenticated;
grant update on public.orders to authenticated;

drop trigger if exists orders_1_guard_transition on public.orders;
drop function if exists public.guard_order_transition();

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
  with check (courier_id = auth.uid());

alter policy "courier_locations: courier manage own"
  on public.courier_locations
  using (courier_id = auth.uid())
  with check (courier_id = auth.uid());

alter policy "courier_locations: read for active order"
  on public.courier_locations
  using (
    exists (
      select 1
      from public.orders o
      where o.courier_id = courier_locations.courier_id
        and o.status not in ('delivered', 'cancelled')
        and (o.customer_id = auth.uid() or public.owns_store(o.store_id))
    )
  );

alter table public.courier_payouts
  drop constraint if exists courier_payouts_paid_needs_positive_net;

drop function if exists public.confirm_delivery_with_code(uuid, uuid, text, integer, integer);

grant execute on function public.referral_spent_this_month() to authenticated;

reset lock_timeout;
