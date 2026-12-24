// @vitest-environment node
// Reads a .sql file as text; under jsdom `import.meta.url` is not a file://
// URL, so it cannot be resolved back to a path.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { isCarryable, type CarryCandidate } from '@/lib/payouts/carry'
import {
  isCollectedByMerchant,
  isEligible,
  isPassedThroughToMerchant,
  payoutNet,
  type PayoutOrderInput,
} from '@/lib/payouts/compute'
import { REFUND_REVERSES_PLATFORM_FEE } from '@/lib/payouts/reversal'
import {
  CARRYABLE_RULE,
  MERCHANT_COLLECTED_RULE,
  MERCHANT_PASSTHROUGH_RULE,
  PAYOUT_NET_SQL,
  payoutSqlBlocks,
  PAYOUT_ELIGIBLE_RULE,
} from '@/lib/payouts/sql'
import type { PayoutStatus } from '@/types/app'
import type {
  OrderStatus,
  OrderType,
  PaymentMethod,
  PaymentStatus,
} from '@/types/app'

// ---------------------------------------------------------------------------
// Payout generation runs inside one database transaction, so the decisions it
// makes exist twice: in `lib/payouts/` for the app, and in SQL for the
// transaction. This suite is the reason that is safe rather than merely fast.
// ---------------------------------------------------------------------------

const ORDER_STATUSES: readonly OrderStatus[] = [
  'pending',
  'accepted',
  'preparing',
  'ready',
  'picked_up',
  'delivered',
  'cancelled',
]
const PAYMENT_STATUSES: readonly PaymentStatus[] = [
  'pending',
  'paid',
  'failed',
  'refunded',
]
const PAYMENT_METHODS: readonly PaymentMethod[] = [
  'cash',
  'wompi',
  'mercadopago',
  'mock',
  'corporate',
]

function order(
  status: OrderStatus,
  payment_status: PaymentStatus,
  payment_method: PaymentMethod,
): PayoutOrderInput {
  return {
    store_id: 'store-1',
    status,
    type: 'delivery',
    courier_id: 'courier-1',
    subtotal: 10000,
    platform_fee: 600,
    merchant_discount: 0,
    platform_discount: 0,
    service_fee: 0,
    delivery_fee: 0,
    tip: 0,
    delivered_at: '2026-09-15T12:00:00.000Z',
    payment_method,
    payment_status,
  }
}

describe('the SQL mirror of the eligibility rule', () => {
  it('agrees with isEligible on every reachable order state', () => {
    // Exhaustive rather than sampled: the whole input space is 112 rows, and
    // a rule that agrees on the cases someone thought of is exactly the rule
    // that drifts on the one they did not.
    for (const status of ORDER_STATUSES) {
      for (const paymentStatus of PAYMENT_STATUSES) {
        for (const method of PAYMENT_METHODS) {
          const input = order(status, paymentStatus, method)
          expect(
            PAYOUT_ELIGIBLE_RULE.matches(input),
            `${status}/${paymentStatus}/${method}`,
          ).toBe(isEligible(input))
        }
      }
    }
  })
})

const ORDER_TYPES: readonly OrderType[] = ['delivery', 'pickup', 'table']

describe('the SQL mirror of the cash-held-by-merchant rule', () => {
  it('agrees with isCollectedByMerchant on every method, type and courier', () => {
    for (const method of PAYMENT_METHODS) {
      for (const type of ORDER_TYPES) {
        for (const courier_id of [null, 'courier-1']) {
          const input = { payment_method: method, type, courier_id }
          expect(
            MERCHANT_COLLECTED_RULE.matches(input),
            `${method}/${type}/${courier_id ?? 'sin domiciliario'}`,
          ).toBe(isCollectedByMerchant(input))
        }
      }
    }
  })
})

describe('the SQL mirror of the merchant pass-through rule', () => {
  it('agrees with isPassedThroughToMerchant on every method, type and courier', () => {
    for (const method of PAYMENT_METHODS) {
      for (const type of ORDER_TYPES) {
        for (const courier_id of [null, 'courier-1']) {
          const input = { payment_method: method, type, courier_id }
          expect(
            MERCHANT_PASSTHROUGH_RULE.matches(input),
            `${method}/${type}/${courier_id ?? 'sin domiciliario'}`,
          ).toBe(isPassedThroughToMerchant(input))
        }
      }
    }
  })

  it('never passes through money the merchant already holds in cash', () => {
    // The two rules partition cash vs online: no order is in both.
    for (const method of PAYMENT_METHODS) {
      for (const type of ORDER_TYPES) {
        for (const courier_id of [null, 'courier-1']) {
          const input = { payment_method: method, type, courier_id }
          expect(
            isPassedThroughToMerchant(input) && isCollectedByMerchant(input),
          ).toBe(false)
        }
      }
    }
  })
})

describe('the SQL mirror of the carry rule', () => {
  it('agrees with isCarryable on every status, sign, stamp and period position', () => {
    const statuses: readonly PayoutStatus[] = ['pending', 'paid']
    const periodStart = '2026-09-14'
    for (const status of statuses) {
      for (const net of [-1, 0, 1]) {
        for (const carried_into_payout_id of [null, 'payout-2']) {
          for (const period_end of ['2026-09-13', '2026-09-14', '2026-09-20']) {
            const row: CarryCandidate = {
              id: 'payout-1',
              store_id: 'store-1',
              status,
              net,
              period_end,
              carried_into_payout_id,
            }
            expect(
              CARRYABLE_RULE.matches(row, periodStart),
              `${status}/${net}/${carried_into_payout_id}/${period_end}`,
            ).toBe(isCarryable(row, { periodStart }))
          }
        }
      }
    }
  })
})

describe('the SQL mirror of the payout net', () => {
  it('adds and subtracts the same columns payoutNet does', () => {
    // Evaluate the SQL expression with the totals bound as numbers.
    const parts = {
      gross: 50000,
      commission: 5500,
      cash_collected: 12000,
      plan_fee: 1663,
      ads_fee: 45000,
      service_fees: 1500,
      delivery_and_tips: 7000,
      carried_in: -2500,
    }
    const expression = PAYOUT_NET_SQL.replace(
      'coalesce(ct.carried_in, 0)',
      `(${parts.carried_in})`,
    ).replace(/\bt\.(\w+)/g, (_, column: string) =>
      String(parts[column as keyof typeof parts]),
    )
    expect(expression).toMatch(/^[\d\s+\-().]+$/)
    const evaluated = Function(`return ${expression}`)() as number
    expect(evaluated).toBe(payoutNet(parts))
  })
})

describe('the SQL mirror of the commission reversal', () => {
  it('follows REFUND_REVERSES_PLATFORM_FEE', () => {
    // Flipping that constant must not be able to mean one thing to the app
    // and another to the ledger.
    expect(payoutSqlBlocks().reversal_commission).toBe(
      REFUND_REVERSES_PLATFORM_FEE ? '-o.platform_fee' : '0',
    )
  })
})

// ---------------------------------------------------------------------------
// The migration embeds the emitted SQL between `codegen:` markers, the same
// way `scripts/audit-unapplied-events.sql` does. This is the test that fails
// when the function in the database and the rules in `lib/` disagree.
// ---------------------------------------------------------------------------
const SQL_PATH = fileURLToPath(
  new URL(
    // The latest migration that defines public.generate_payouts.
    '../supabase/migrations/20261203000100_platform_fees.sql',
    import.meta.url,
  ),
)

/** Windows checks this file out with CRLF; compare on LF only. */
function readSql(): string {
  return readFileSync(SQL_PATH, 'utf8').replace(/\r\n/g, '\n')
}

/** v5: what it backfilled, and the courier payouts, still live there. */
const V5_SQL = readFileSync(
  fileURLToPath(
    new URL(
      '../supabase/migrations/20261202000400_settlement_documents_and_hardening.sql',
      import.meta.url,
    ),
  ),
  'utf8',
).replace(/\r\n/g, '\n')

/**
 * Blocks of other functions (the sponsored rail, the ads billing) still live
 * in the migration that last defined those functions.
 */
const PREVIOUS_SQL_PATH = fileURLToPath(
  new URL(
    '../supabase/migrations/20261124000900_ad_campaigns.sql',
    import.meta.url,
  ),
)

function extract(sql: string, name: string): string | null {
  const begin = `-- codegen:begin(${name})`
  const end = `-- codegen:end(${name})`
  const from = sql.indexOf(begin)
  if (from === -1) return null
  const to = sql.indexOf(end)
  expect(to, `missing ${end}`).toBeGreaterThan(from)
  expect(sql.indexOf(begin, from + 1), `duplicate ${begin}`).toBe(-1)
  return sql.slice(from + begin.length, to).trim()
}

/** The block as the newest migration that carries it has it. */
function block(name: string): string {
  const latest = extract(readSql(), name)
  if (latest !== null) return latest
  const previous = extract(
    readFileSync(PREVIOUS_SQL_PATH, 'utf8').replace(/\r\n/g, '\n'),
    name,
  )
  expect(previous, `missing -- codegen:begin(${name})`).not.toBeNull()
  return previous ?? ''
}

describe('20261203000100 (generate_payouts v6)', () => {
  it('embeds every generated block verbatim', () => {
    for (const [name, sql] of Object.entries(payoutSqlBlocks())) {
      expect(block(name), name).toBe(sql)
    }
  })

  it('carries every block of generate_payouts itself, reversal included', () => {
    for (const name of [
      'eligible',
      'reversal_needed',
      'payout_net',
      'carryable',
    ]) {
      expect(extract(readSql(), name), name).not.toBeNull()
    }
  })

  it('pins period bounds to Bogotá, like periodStart/periodEndExclusive do', () => {
    // A bare `::timestamptz` would be read in the session's time zone and
    // move every period boundary by the deployment's offset.
    expect(readSql()).not.toMatch(/period_(start|end)::timestamptz/)
    expect(readSql()).toContain(
      "(p_period_start::timestamp at time zone 'America/Bogota')",
    )
    expect(readSql()).toContain(
      "((p_period_end + 1)::timestamp at time zone 'America/Bogota')",
    )
  })

  it("continues each store's window from its previous payout", () => {
    expect(readSql()).toContain(
      'and o.delivered_at >= coalesce(lw.window_end, v_from)',
    )
    expect(readSql()).toMatch(/coalesce\(lw\.window_end, v_from\),\n {6}v_to,/)
  })

  it('backfills the windows of existing payouts with the UTC days they used', () => {
    expect(V5_SQL).toContain(
      "set window_start = (period_start::timestamp at time zone 'UTC'),",
    )
    expect(V5_SQL).toContain(
      'add constraint payouts_window_order check (window_end > window_start);',
    )
  })

  it('moves the courier payouts to Bogotá days too', () => {
    const courier = V5_SQL.slice(
      V5_SQL.indexOf(
        'create or replace function public.generate_courier_payouts(',
      ),
    )
    expect(courier).toContain(
      "v_to timestamptz := ((p_period_end + 1)::timestamp at time zone 'America/Bogota');",
    )
    expect(courier).toContain('where l.settled_in_payout_id is null')
  })
})
