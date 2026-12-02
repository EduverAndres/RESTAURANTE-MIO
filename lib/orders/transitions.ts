// Who may move an order from one status to another. Pure.
//
// The database enforces this in `public.guard_order_transition()`
// (supabase/migrations/20261202000200_order_state_machine.sql). The rules
// live here once, as data; the TypeScript predicates and the SQL the
// migration embeds between `codegen:` markers are both generated from it,
// and tests/order-state-machine.test.ts checks the migration still carries
// the generated text verbatim. Change a rule here, regenerate the SQL into a
// new migration, and both sides move together.

import type { OrderStatus, OrderType, PaymentMethod } from '@/types/app'

/** What the rules look at, read from the row before the update. */
export interface TransitionFacts {
  from: OrderStatus
  to: OrderStatus
  type: OrderType
  /** A courier has claimed the order (`courier_id` is set). */
  courierAssigned: boolean
  /** Cash, or an online payment already confirmed. */
  paymentSettled: boolean
}

interface Rule {
  from: OrderStatus
  to: readonly OrderStatus[]
  /** Restricts the rule to delivery orders, or to every other type. */
  type?: 'delivery' | 'not-delivery'
  /** Only while no courier has claimed the order. */
  unassigned?: boolean
  /** Only once the payment is settled. */
  paid?: boolean
}

/**
 * The restaurant runs its kitchen and hands pickup and table orders over
 * itself. A delivery leaves with a platform courier — the courier marks the
 * pickup — unless nobody claimed it and the restaurant sends its own rider.
 * Closing a delivery that is already on its way stays open to the restaurant
 * as the documented fallback (lost phone, locked code), recorded as theirs.
 */
export const MERCHANT_RULES: readonly Rule[] = [
  { from: 'pending', to: ['accepted'], paid: true },
  { from: 'pending', to: ['cancelled'] },
  { from: 'accepted', to: ['preparing', 'cancelled'] },
  { from: 'preparing', to: ['ready'] },
  { from: 'ready', to: ['delivered'], type: 'not-delivery' },
  { from: 'ready', to: ['picked_up'], type: 'delivery', unassigned: true },
  { from: 'picked_up', to: ['delivered'], type: 'delivery' },
]

/**
 * The courier collects the order. Delivering it needs the customer's code,
 * which only the server checks (`confirm_delivery_with_code`).
 */
export const COURIER_RULES: readonly Rule[] = [
  { from: 'ready', to: ['picked_up'] },
]

/** A customer can call off an order nobody has started on. */
export const CUSTOMER_RULES: readonly Rule[] = [
  { from: 'pending', to: ['cancelled'] },
]

function allows(rules: readonly Rule[], facts: TransitionFacts): boolean {
  return rules.some(
    (rule) =>
      rule.from === facts.from &&
      rule.to.includes(facts.to) &&
      (rule.type === undefined ||
        (rule.type === 'delivery') === (facts.type === 'delivery')) &&
      (!rule.unassigned || !facts.courierAssigned) &&
      (!rule.paid || facts.paymentSettled),
  )
}

export function merchantMayTransition(facts: TransitionFacts): boolean {
  return allows(MERCHANT_RULES, facts)
}

export function courierMayTransition(facts: TransitionFacts): boolean {
  return allows(COURIER_RULES, facts)
}

export function customerMayTransition(facts: TransitionFacts): boolean {
  return allows(CUSTOMER_RULES, facts)
}

/** Every status a merchant may move this order to, in rule order. */
export function merchantTargetsFor(
  facts: Omit<TransitionFacts, 'to'>,
): OrderStatus[] {
  const targets: OrderStatus[] = []
  for (const rule of MERCHANT_RULES) {
    if (rule.from !== facts.from) continue
    for (const to of rule.to) {
      if (!targets.includes(to) && merchantMayTransition({ ...facts, to }))
        targets.push(to)
    }
  }
  return targets
}

/**
 * Whether nobody needs to wait on the payment: cash is paid at the door or
 * the counter; everything else must be confirmed by the gateway first. A
 * corporate order is created already paid.
 */
export function paymentSettled(order: {
  payment_method: PaymentMethod | string
  payment_status: string
}): boolean {
  return order.payment_method === 'cash' || order.payment_status === 'paid'
}

// ---------------------------------------------------------------------------
// SQL mirrors
// ---------------------------------------------------------------------------

function quote(value: string): string {
  return `'${value}'`
}

function ruleSql(rule: Rule): string {
  const parts = [`old.status = ${quote(rule.from)}`]
  if (rule.type === 'delivery') parts.push(`old.type = 'delivery'`)
  if (rule.type === 'not-delivery') parts.push(`old.type <> 'delivery'`)
  if (rule.unassigned) parts.push('old.courier_id is null')
  parts.push(
    rule.to.length === 1
      ? `new.status = ${quote(rule.to[0])}`
      : `new.status in (${rule.to.map(quote).join(', ')})`,
  )
  if (rule.paid) parts.push('v_paid')
  return `(${parts.join(' and ')})`
}

function rulesSql(rules: readonly Rule[]): string {
  return rules.map(ruleSql).join('\nor ')
}

/** Minutes a courier's last position stays visible to the order's parties. */
export const LOCATION_FRESH_MINUTES = 30

/** The blocks the state-machine migration embeds, by marker name. */
export function orderStateMachineSqlBlocks(): Record<string, string> {
  return {
    order_payment_settled: `old.payment_method = 'cash' or old.payment_status = 'paid'`,
    merchant_transitions: rulesSql(MERCHANT_RULES),
    courier_transitions: rulesSql(COURIER_RULES),
    customer_transitions: rulesSql(CUSTOMER_RULES),
    location_visible: `updated_at > now() - interval '${LOCATION_FRESH_MINUTES} minutes'`,
  }
}
