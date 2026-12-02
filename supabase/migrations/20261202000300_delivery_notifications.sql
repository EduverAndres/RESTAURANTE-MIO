-- Notifications for the delivery cycle.
--
-- The three parties of a delivery now hear about each step in their inbox
-- (and by web push when it is configured), not only while they keep a page
-- open:
--
--   order_update        customer: a courier took the order, picked it up,
--                       delivered it.
--   delivery_update     store owner: a courier took, picked up or delivered
--                       one of their orders.
--   delivery_available  active couriers: an order is waiting in the pool.
--   delivery_changed    courier: their delivery was closed or cancelled by
--                       someone else.
--
-- The kinds live in lib/notifications/vocabulary.ts; the list below is the
-- full set, embedded between `codegen:` markers and compared by
-- tests/notifications.test.ts.
--
-- Undo: supabase/rollbacks/20261202000300_delivery_notifications.down.sql.

set lock_timeout = '3s';

alter table public.notifications
  drop constraint notifications_kind_check;

alter table public.notifications
  add constraint notifications_kind_check check (kind in (
-- codegen:begin(notification_kinds)
'ad_requested', 'company_registered', 'courier_submitted', 'store_registered', 'ad_reviewed', 'store_reviewed', 'payout', 'reservation_new', 'reservation_cancelled', 'delivery_update', 'courier_reviewed', 'courier_payout', 'delivery_available', 'delivery_changed', 'company_reviewed', 'company_member_joined', 'company_statement', 'reservation_updated', 'order_update'
-- codegen:end(notification_kinds)
  ));

reset lock_timeout;
