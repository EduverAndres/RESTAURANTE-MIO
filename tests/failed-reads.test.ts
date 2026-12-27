// @vitest-environment node
import { expect, it, vi } from 'vitest'
import AccountPage from '@/app/(protected)/account/page'
import CheckoutPage from '@/app/(protected)/checkout/page'
import { saveProductOptions } from '@/app/dashboard/menu/actions'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('@/lib/env', () => ({ APP_NAME: 'Cerquita', env: {} }))
vi.mock('@/lib/env.server', () => ({ pushConfigured: () => false }))
vi.mock('@/lib/auth', () => ({
  requireUser: async () => ({ user: { id: 'u1' }, profile: null, role: '' }),
}))
vi.mock('@/lib/companies/server', () => ({
  fetchCorporateCheckoutOption: async () => null,
}))
vi.mock('@/lib/payments', () => ({ listPaymentOptions: () => [] }))

let broken = ''
const writes: string[] = []
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) },
    from(table: string) {
      const answer =
        table === broken
          ? { data: null, error: { message: 'outage' } }
          : { data: [{ id: ID }], error: null }
      const chain: Record<string, unknown> = {
        maybeSingle: async () => ({ data: { id: ID, slug: 'arepa' } }),
        then: (resolve: (value: unknown) => void) => resolve(answer),
      }
      for (const step of ['select', 'eq', 'in', 'gt', 'order', 'limit'])
        chain[step] = () => chain
      for (const step of ['upsert', 'delete'])
        chain[step] = () => (writes.push(table), chain)
      return chain
    },
  }),
}))
const ID = '7f1c1d3e-8f5e-4c7a-9a39-5d5c2f6b1a10'

it.each([
  ['addresses', AccountPage],
  ['orders', AccountPage],
  ['favorites', AccountPage],
  ['addresses', CheckoutPage],
])('never shows a failed read of %s as an empty list', async (table, page) => {
  broken = table
  const searchParams = Promise.resolve({})
  await expect(page({ searchParams })).rejects.toThrow(/Query failed/)
})

it.each(['product_options', 'product_option_values'])(
  'does not duplicate the options when %s cannot be read',
  async (table) => {
    broken = table
    const value = { id: ID, name: 'Queso', price_delta: 0 }
    const group = { id: ID, name: 'Adiciones', required: false, min: 0, max: 1 }
    expect(
      await saveProductOptions(ID, ID, [{ ...group, values: [value] }]),
    ).toEqual({ ok: false, error: expect.stringMatching(/opciones/) })
    expect(writes).toEqual([])
  },
)
