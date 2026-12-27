import { render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import AdminStoresPage from '@/app/admin/stores/page'

const STORE = '11111111-1111-4111-8111-111111111111'
const OWNER = '22222222-2222-4222-8222-222222222222'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/env', () => ({ APP_NAME: 'Cerquita', env: {} }))
vi.mock('@/lib/site-url', () => ({
  siteUrl: () => 'https://tienda.app',
  storeUrl: (slug: string) => `https://tienda.app/t/${slug}`,
}))
vi.mock('@/lib/auth', () => ({ requireRole: async () => ({}) }))
vi.mock('@/app/admin/actions', () => ({}))
vi.mock('next/navigation', () => ({ useRouter: () => ({}) }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from: () => ({
      select: () => ({
        order: async () => ({
          data: [
            {
              id: STORE,
              owner_id: OWNER,
              name: 'Donde Javi',
              slug: 'donde-javi',
              status: 'active',
              commission_pct: 6,
              plan: 'normal',
              founder_until: null,
              created_at: '2026-12-01T00:00:00Z',
              profiles: { full_name: 'Eduver' },
            },
          ],
          error: null,
        }),
      }),
    }),
  }),
}))
const listUsers = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ auth: { admin: { listUsers } } }),
}))

const linkButton = () =>
  screen.getByRole('button', { name: 'Vincular titular de Donde Javi' })

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

it('shows the owner and the pending invitation of each store', async () => {
  listUsers.mockResolvedValue({
    data: {
      users: [
        { id: OWNER, email: 'admin@example.com', app_metadata: {} },
        {
          id: 'x',
          email: 'javi@example.com',
          app_metadata: { pending_stores: { [STORE]: OWNER } },
        },
      ],
    },
    error: null,
  })
  render(await AdminStoresPage({ searchParams: Promise.resolve({}) }))

  expect(screen.getByText('admin@example.com')).toBeVisible()
  expect(screen.getByText(/javi@example.com \(pendiente\)/)).toBeVisible()
  expect(linkButton()).toBeEnabled()
})

it('keeps the other controls when the accounts cannot be read', async () => {
  listUsers.mockResolvedValue({ data: { users: [] }, error: new Error('down') })
  render(await AdminStoresPage({ searchParams: Promise.resolve({}) }))

  expect(screen.getByRole('alert')).toHaveTextContent(
    /No pudimos cargar los correos ni las invitaciones/,
  )
  expect(linkButton()).toBeDisabled()
  expect(
    screen.getByLabelText('Comisión de Donde Javi en porcentaje'),
  ).toBeEnabled()
  for (const button of screen.getAllByRole('button')) {
    if (button !== linkButton()) expect(button).toBeEnabled()
  }
})
