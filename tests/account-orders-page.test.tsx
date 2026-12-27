import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import AccountPage from '@/app/(protected)/account/page'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/env.server', () => ({ pushConfigured: () => false }))
vi.mock('@/lib/auth', () => ({
  requireUser: async () => ({ user: { id: 'u1' }, profile: null, role: '' }),
}))
vi.mock('@/app/(protected)/account/address-list', () => ({
  AddressList: () => null,
}))
vi.mock('@/app/(protected)/account/profile-form', () => ({
  ProfileForm: () => null,
}))
vi.mock('@/components/notifications/push-toggle', () => ({}))
vi.mock('@/components/notifications/sound-toggle', () => ({
  SoundToggle: () => null,
}))
vi.mock('@/components/orders/account-orders-live', () => ({
  AccountOrdersLive: () => null,
}))
vi.mock('@/components/store/store-card', () => ({ StoreCard: () => null }))
vi.mock('@/components/referrals/referral-card', () => ({
  ReferralCard: () => null,
}))
vi.mock('@/components/auth/sign-out-form', () => ({ SignOutForm: () => null }))

const ORDERS = Array.from({ length: 45 }, (_, index) => ({
  id: `o${index}`,
  short_code: `C${index}`,
  status: 'delivered',
  type: 'pickup',
  total: 1000,
  created_at: '2026-12-01T12:00:00Z',
  stores: null,
}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from(table: string) {
      let max = 1000
      const chain: Record<string, unknown> = {
        limit: (value: number) => ((max = value), chain),
        then: (resolve: (value: unknown) => void) =>
          resolve({
            data: table === 'orders' ? ORDERS.slice(0, max) : [],
            error: null,
          }),
      }
      for (const step of ['select', 'eq', 'in', 'gt', 'order'])
        chain[step] = () => chain
      return chain
    },
  }),
}))

afterEach(cleanup)

const shown = async (pedidos?: string) => {
  render(await AccountPage({ searchParams: Promise.resolve({ pedidos }) }))
  return screen.getAllByText(/^#C/).length
}
const older = () =>
  screen.queryByRole('link', { name: 'Ver pedidos anteriores' })

it('reaches the older orders twenty at a time', async () => {
  expect(await shown()).toBe(20)
  expect(older()).toHaveAttribute('href', '/account?pedidos=2')
  cleanup()
  expect(await shown('2')).toBe(40)
  expect(older()).toHaveAttribute('href', '/account?pedidos=3')
  cleanup()
  expect(await shown('3')).toBe(45)
  expect(older()).toBeNull()
})

it.each(['0', '-3', 'x', ''])('reads "%s" as the first page', async (raw) => {
  expect(await shown(raw)).toBe(20)
})
