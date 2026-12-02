-- Undoes 20261202000300_delivery_notifications.sql. Rows of the new kinds
-- are deleted first: the previous check would refuse them.
set lock_timeout = '3s';

delete from public.notifications
where kind in (
  'delivery_update', 'delivery_available', 'delivery_changed', 'order_update'
);

alter table public.notifications
  drop constraint notifications_kind_check;

alter table public.notifications
  add constraint notifications_kind_check check (kind in (
    'ad_requested', 'company_registered', 'courier_submitted',
    'store_registered', 'ad_reviewed', 'store_reviewed', 'payout',
    'reservation_new', 'reservation_cancelled', 'courier_reviewed',
    'courier_payout', 'company_reviewed', 'company_member_joined',
    'company_statement', 'reservation_updated'
  ));

reset lock_timeout;
