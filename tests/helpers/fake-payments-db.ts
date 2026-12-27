// In-memory stand-in for the tables the payment paths touch. It honours the
// filters the way Postgres does (a conditional write that matches no row
// changes nothing), the unique key of `payment_events`, and the trigger that
// gives a referral credit back when an order is cancelled, so races and
// replays run against the same rules as production.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'

type Row = Record<string, unknown>
type Operation = 'select' | 'insert' | 'update' | 'delete'
type Predicate = (row: Row) => boolean

export const ORDER_ID = '11111111-1111-4111-8111-111111111111'
export const STORE_ID = '22222222-2222-4222-8222-222222222222'
export const CUSTOMER_ID = '33333333-3333-4333-8333-333333333333'
export const CREDIT_ID = '44444444-4444-4444-8444-444444444444'
export const REFERENCE = `ord_${ORDER_ID}`

export function minutesAgo(minutes: number, now = Date.now()): string {
  return new Date(now - minutes * 60_000).toISOString()
}

export function orderRow(overrides: Row = {}): Row {
  return {
    id: ORDER_ID,
    short_code: 'A1B2',
    status: 'pending',
    type: 'delivery',
    payment_method: 'wompi',
    payment_status: 'pending',
    payment_ref: REFERENCE,
    total: 49000,
    store_id: STORE_ID,
    customer_id: CUSTOMER_ID,
    credit_id: null,
    created_at: minutesAgo(5),
    // Not a whole minute: an immediate order (lib/orders/schedule.ts).
    estimated_at: '2026-12-25T12:00:00.001Z',
    ...overrides,
  }
}

export class FakePaymentsDb {
  tables: Record<string, Row[]> = {
    orders: [],
    payment_events: [],
    customer_credits: [],
    stores: [
      {
        id: STORE_ID,
        name: 'La Parrilla',
        status: 'active',
        is_open: true,
        schedule: {},
      },
    ],
  }
  /** Every write that changed a row of `orders`. */
  orderWrites: Row[] = []
  private failures: { table: string; operation: Operation }[] = []
  private hooks: { table: string; operation: Operation; run: () => void }[] = []

  constructor(...orders: Row[]) {
    this.tables.orders = orders
  }

  get order(): Row {
    return this.tables.orders[0]
  }

  get events(): Row[] {
    return this.tables.payment_events
  }

  /** The next such statement answers a database error. */
  failOnce(table: string, operation: Operation): void {
    this.failures.push({ table, operation })
  }

  /** Runs right before the next such statement: another writer got in first. */
  before(table: string, operation: Operation, run: () => void): void {
    this.hooks.push({ table, operation, run })
  }

  get client(): SupabaseClient<Database> {
    return {
      from: (table: string) => this.query(table),
    } as unknown as SupabaseClient<Database>
  }

  private query(table: string) {
    if (!this.tables[table]) throw new Error(`unexpected table ${table}`)
    const predicates: Predicate[] = []
    let operation: Operation = 'select'
    let payload: Row = {}
    let max = Infinity
    const sorts: { column: string; ascending: boolean }[] = []

    const run = async (): Promise<{ data: Row[] | null; error: unknown }> => {
      await Promise.resolve()
      const hook = this.hooks.findIndex(
        (h) => h.table === table && h.operation === operation,
      )
      if (hook >= 0) this.hooks.splice(hook, 1)[0].run()
      const failure = this.failures.findIndex(
        (f) => f.table === table && f.operation === operation,
      )
      if (failure >= 0) {
        this.failures.splice(failure, 1)
        return { data: null, error: { code: '57P01', message: 'outage' } }
      }
      if (operation === 'insert') return this.insert(table, payload)
      const rows = this.tables[table]
        .filter((row) => predicates.every((matches) => matches(row)))
        .sort((a, b) => {
          for (const { column, ascending } of sorts) {
            const [x, y] = [a[column] as string, b[column] as string]
            if (x !== y) return x < y === ascending ? -1 : 1
          }
          return 0
        })
        .slice(0, max)
      if (operation === 'delete')
        this.tables[table] = this.tables[table].filter(
          (row) => !rows.includes(row),
        )
      if (operation === 'update')
        for (const row of rows) this.write(table, row, payload)
      return { data: rows.map((row) => this.embed(table, row)), error: null }
    }

    const filter = (predicate: Predicate) => {
      predicates.push(predicate)
      return chain
    }
    const chain = {
      select: () => chain,
      insert: (row: Row) => {
        operation = 'insert'
        payload = row
        return chain
      },
      update: (row: Row) => {
        operation = 'update'
        payload = row
        return chain
      },
      delete: () => {
        operation = 'delete'
        return chain
      },
      eq: (column: string, value: unknown) =>
        filter((row) => row[column] === value),
      neq: (column: string, value: unknown) =>
        filter((row) => row[column] !== value),
      is: (column: string, value: unknown) =>
        filter((row) => (row[column] ?? null) === value),
      /** Only the form the code uses: `not(column, 'is', null)`. */
      not: (column: string, _operator: 'is', value: null) =>
        filter((row) => (row[column] ?? null) !== value),
      in: (column: string, values: unknown[]) =>
        filter((row) => values.includes(row[column])),
      gt: (column: string, value: string) =>
        filter((row) => String(row[column]) > value),
      lt: (column: string, value: string) =>
        filter((row) => String(row[column]) < value),
      /** Only the two forms the code uses: `col.is.null,col.eq.value`. */
      or: (expression: string) =>
        filter((row) =>
          expression.split(',').some((part) => {
            const [column, operator, value] = part.split('.')
            return operator === 'is'
              ? (row[column] ?? null) === null
              : row[column] === value
          }),
        ),
      order: (column: string, { ascending = true } = {}) => {
        sorts.push({ column, ascending })
        return chain
      },
      limit: (value: number) => {
        max = value
        return chain
      },
      maybeSingle: async () => {
        const { data, error } = await run()
        return { data: data?.[0] ?? null, error }
      },
      then: (
        resolve: (value: unknown) => unknown,
        reject: (reason: unknown) => unknown,
      ) => run().then(resolve, reject),
    }
    return chain
  }

  private insert(table: string, row: Row) {
    const taken =
      table === 'payment_events' &&
      this.tables[table].some((other) =>
        ['provider', 'event_id', 'status'].every(
          (key) => other[key] === row[key],
        ),
      )
    if (taken)
      return { data: null, error: { code: '23505', message: 'duplicate key' } }
    this.tables[table].push({ applied_at: null, ...row })
    return { data: [row], error: null }
  }

  private write(table: string, row: Row, patch: Row): void {
    const before = row.status
    Object.assign(row, patch)
    if (table !== 'orders') return
    this.orderWrites.push(patch)
    // settle_order_credits(): a cancelled order hands its credit back.
    if (row.status === 'cancelled' && before !== 'cancelled')
      for (const credit of this.tables.customer_credits)
        if (credit.id === row.credit_id && credit.used_order_id === row.id)
          credit.used_order_id = null
  }

  private embed(table: string, row: Row): Row {
    return table === 'orders'
      ? {
          ...row,
          stores: this.tables.stores.find((s) => s.id === row.store_id) ?? null,
        }
      : { ...row }
  }
}
