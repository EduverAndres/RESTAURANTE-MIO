// In-app notification vocabulary. Pure, safe on client and server.
//
// MIRRORED IN SQL: the check on `notifications.kind` embeds this list
// between `codegen:` markers. The latest migration that redefines it
// (20261202000300_delivery_notifications.sql) must carry the full list;
// tests/notifications.test.ts compares.

export const NOTIFICATION_KINDS = [
  // To admins: something waits for a decision.
  'ad_requested',
  'company_registered',
  'courier_submitted',
  'store_registered',
  // To store owners.
  'ad_reviewed',
  'store_reviewed',
  'payout',
  'reservation_new',
  'reservation_cancelled',
  'delivery_update',
  // To couriers.
  'courier_reviewed',
  'courier_payout',
  'delivery_available',
  'delivery_changed',
  // To company admins.
  'company_reviewed',
  'company_member_joined',
  'company_statement',
  // To customers.
  'reservation_updated',
  'order_update',
] as const

export type NotificationKind = (typeof NOTIFICATION_KINDS)[number]

/** Kinds that ask an admin to act: shown with an accent in the bell. */
export const ACTION_REQUIRED_KINDS: readonly NotificationKind[] = [
  'ad_requested',
  'company_registered',
  'courier_submitted',
  'store_registered',
  'reservation_new',
]

/** A notification as it is stored and shown. */
export interface NotificationMessage {
  kind: NotificationKind
  title: string
  body: string
  /** In-app path, starting with "/". */
  url: string
}
