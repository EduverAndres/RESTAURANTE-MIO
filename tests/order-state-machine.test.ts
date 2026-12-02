// @vitest-environment node
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  LOCATION_FRESH_MINUTES,
  courierMayTransition,
  customerMayTransition,
  merchantMayTransition,
  merchantTargetsFor,
  orderStateMachineSqlBlocks,
  paymentSettled,
  type TransitionFacts,
} from '@/lib/orders/transitions'
import type { OrderStatus, OrderType } from '@/types/app'

// The order state machine exists twice: as data in lib/orders/transitions.ts
// (which the app reads to decide what to offer) and inside
// `guard_order_transition()` (which the database runs on every update). The
// SQL is generated from the data, so this suite checks two things: the
// migration still embeds the generated text verbatim, and the rules
// themselves keep the security properties the audit asked for.

const STATUSES: readonly OrderStatus[] = [
  'pending',
  'accepted',
  'preparing',
  'ready',
  'picked_up',
  'delivered',
  'cancelled',
]
const TYPES: readonly OrderType[] = ['delivery', 'pickup', 'table']

function* everyFact(): Generator<TransitionFacts> {
  for (const from of STATUSES)
    for (const to of STATUSES)
      for (const type of TYPES)
        for (const courierAssigned of [false, true])
          for (const paid of [false, true])
            yield { from, to, type, courierAssigned, paymentSettled: paid }
}

const SQL = readFileSync(
  fileURLToPath(
    new URL(
      '../supabase/migrations/20261202000200_order_state_machine.sql',
      import.meta.url,
    ),
  ),
  'utf8',
).replace(/\r\n/g, '\n')

function block(name: string): string {
  const begin = `-- codegen:begin(${name})`
  const end = `-- codegen:end(${name})`
  const from = SQL.indexOf(begin)
  const to = SQL.indexOf(end)
  expect(from, `missing ${begin}`).toBeGreaterThan(-1)
  expect(to, `missing ${end}`).toBeGreaterThan(from)
  expect(SQL.indexOf(begin, from + 1), `duplicate ${begin}`).toBe(-1)
  return SQL.slice(from + begin.length, to).trim()
}

describe('20261202000200_order_state_machine.sql', () => {
  it('embeds every generated block verbatim', () => {
    for (const [name, sql] of Object.entries(orderStateMachineSqlBlocks())) {
      expect(block(name), name).toBe(sql)
    }
  })

  it('lets a session write only the five columns the app writes', () => {
    expect(SQL).toMatch(
      /revoke update on public\.orders from anon, authenticated;/,
    )
    expect(SQL).toMatch(
      /grant update \(\n {2}status,\n {2}courier_id,\n {2}estimated_at,\n {2}delivery_confirmed_by,\n {2}delivery_confirmed_at\n\) on public\.orders to authenticated;/,
    )
  })

  it('guards browser sessions only and runs before the other update triggers', () => {
    expect(SQL).toMatch(
      /if current_user not in \('anon', 'authenticated'\) or public\.is_admin\(\) then\n {4}return new;/,
    )
    expect(SQL).toMatch(
      /create trigger orders_1_guard_transition\n {2}before update on public\.orders/,
    )
    // Alphabetical order of BEFORE triggers: after orders_0_protect_discounts,
    // before orders_guard_courier_cash_cap and the rest.
    expect('orders_1_guard_transition' > 'orders_0_protect_discounts').toBe(
      true,
    )
    expect('orders_1_guard_transition' < 'orders_guard_courier_cash_cap').toBe(
      true,
    )
  })

  it('opens a claim only to an active courier, on a paid ready delivery, and to themselves', () => {
    const claim = SQL.slice(
      SQL.indexOf('-- A claim:'),
      SQL.indexOf("raise exception 'Este pedido ya no se puede tomar'"),
    )
    for (const condition of [
      'new.courier_id is distinct from v_uid',
      "v_role is distinct from 'courier'",
      'not public.is_active_courier()',
      "old.type <> 'delivery'",
      "old.status <> 'ready'",
      'new.status is distinct from old.status',
      'not v_paid',
    ]) {
      expect(claim, condition).toContain(condition)
    }
  })

  it('checks the role in the courier update policy too', () => {
    expect(SQL).toMatch(
      /with check \(\n {4}courier_id = auth\.uid\(\)\n {4}and public\.user_role_of\(auth\.uid\(\)\) = 'courier'\n {2}\);/,
    )
  })

  it('shares a position only while an order is in flight and the fix is fresh', () => {
    expect(block('location_visible')).toBe(
      `updated_at > now() - interval '${LOCATION_FRESH_MINUTES} minutes'`,
    )
    expect(SQL).toMatch(/o\.status in \('ready', 'picked_up'\)/)
  })

  it('refuses a paid payout with a non-positive net', () => {
    expect(SQL).toMatch(/check \(status <> 'paid' or net > 0\) not valid;/)
  })

  it('closes a delivery with the code in one server-only transaction', () => {
    const fn = SQL.slice(
      SQL.indexOf(
        'create or replace function public.confirm_delivery_with_code(',
      ),
    )
    expect(fn).toMatch(/security definer/)
    expect(fn).toMatch(
      /from public\.orders o\n {2}where o\.id = p_order_id\n {2}for update;/,
    )
    expect(fn).toMatch(
      /from public\.delivery_codes d\n {2}where d\.order_id = p_order_id\n {2}for update;/,
    )
    expect(fn).toMatch(/'already_delivered'/)
    expect(fn).toMatch(/v_order\.courier_id is distinct from p_courier_id/)
    expect(fn).toMatch(/make_interval\(mins => p_lock_minutes\)/)
    expect(SQL).toMatch(
      /revoke all on function public\.confirm_delivery_with_code\(uuid, uuid, text, integer, integer\)\n {2}from public, anon, authenticated;/,
    )
    expect(SQL).toMatch(
      /grant execute on function public\.confirm_delivery_with_code\(uuid, uuid, text, integer, integer\)\n {2}to service_role;/,
    )
  })
})

describe('the transition rules', () => {
  it('never let anyone with a session leave a terminal status', () => {
    for (const facts of everyFact()) {
      if (facts.from !== 'delivered' && facts.from !== 'cancelled') continue
      expect(merchantMayTransition(facts)).toBe(false)
      expect(courierMayTransition(facts)).toBe(false)
      expect(customerMayTransition(facts)).toBe(false)
    }
  })

  it('give the courier the pickup and nothing else', () => {
    for (const facts of everyFact()) {
      expect(courierMayTransition(facts), JSON.stringify(facts)).toBe(
        facts.from === 'ready' && facts.to === 'picked_up',
      )
    }
  })

  it('let the customer only call off a pending order', () => {
    for (const facts of everyFact()) {
      expect(customerMayTransition(facts)).toBe(
        facts.from === 'pending' && facts.to === 'cancelled',
      )
    }
  })

  it('never let the restaurant take a pickup a courier claimed', () => {
    for (const facts of everyFact()) {
      if (facts.to !== 'picked_up' || !facts.courierAssigned) continue
      expect(merchantMayTransition(facts), JSON.stringify(facts)).toBe(false)
    }
  })

  it('make the restaurant wait for an online payment before accepting', () => {
    expect(
      merchantMayTransition({
        from: 'pending',
        to: 'accepted',
        type: 'delivery',
        courierAssigned: false,
        paymentSettled: false,
      }),
    ).toBe(false)
    // It may still turn the order down.
    expect(
      merchantMayTransition({
        from: 'pending',
        to: 'cancelled',
        type: 'delivery',
        courierAssigned: false,
        paymentSettled: false,
      }),
    ).toBe(true)
  })

  it('never let a delivery skip the road', () => {
    for (const facts of everyFact()) {
      if (facts.type !== 'delivery' || facts.to !== 'delivered') continue
      if (facts.from === 'picked_up') continue
      expect(merchantMayTransition(facts), JSON.stringify(facts)).toBe(false)
    }
  })

  it('list the board buttons in rule order', () => {
    const base = { type: 'delivery' as const, paymentSettled: true }
    expect(
      merchantTargetsFor({ ...base, from: 'pending', courierAssigned: false }),
    ).toEqual(['accepted', 'cancelled'])
    expect(
      merchantTargetsFor({ ...base, from: 'ready', courierAssigned: false }),
    ).toEqual(['picked_up'])
    expect(
      merchantTargetsFor({ ...base, from: 'ready', courierAssigned: true }),
    ).toEqual([])
    expect(
      merchantTargetsFor({
        ...base,
        from: 'pending',
        courierAssigned: false,
        paymentSettled: false,
      }),
    ).toEqual(['cancelled'])
  })
})

describe('paymentSettled', () => {
  it('treats cash as settled and waits for every other method', () => {
    expect(
      paymentSettled({ payment_method: 'cash', payment_status: 'pending' }),
    ).toBe(true)
    expect(
      paymentSettled({ payment_method: 'wompi', payment_status: 'pending' }),
    ).toBe(false)
    expect(
      paymentSettled({ payment_method: 'wompi', payment_status: 'paid' }),
    ).toBe(true)
    expect(
      paymentSettled({ payment_method: 'corporate', payment_status: 'paid' }),
    ).toBe(true)
    expect(
      paymentSettled({ payment_method: 'mock', payment_status: 'failed' }),
    ).toBe(false)
  })
})
