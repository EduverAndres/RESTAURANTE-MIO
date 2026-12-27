import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import AdminUsersPage from '@/app/admin/users/page'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/env', () => ({ APP_NAME: 'Cerquita', env: {} }))
vi.mock('@/lib/site-url', () => ({ siteUrl: () => 'https://tienda.app' }))
vi.mock('@/lib/auth', () => ({
  requireRole: async () => ({ user: { id: 'admin' } }),
}))
vi.mock('@/components/admin/user-role-select', () => ({
  UserRoleSelect: () => null,
}))
const PEOPLE = Array.from({ length: 1001 }, (_, index) => ({
  id: `u${index}`,
  email: `persona${index}@correo.co`,
  full_name: `Persona ${index}`,
  role: 'customer',
  created_at: '2026-12-01T12:00:00Z',
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => {
    const chain = {
      select: () => chain,
      order: () => chain,
      range: async (from: number, to: number) => ({
        data: PEOPLE.slice(from, to + 1),
        error: null,
      }),
      // Without a range the server answers its first 1000 rows.
      then: (resolve: (value: unknown) => void) =>
        resolve({ data: PEOPLE.slice(0, 1000), error: null }),
    }
    const listUsers = async ({ page = 1, perPage = 50 }) => ({
      data: { users: PEOPLE.slice((page - 1) * perPage, page * perPage) },
      error: null,
    })
    return { from: () => chain, auth: { admin: { listUsers } } }
  },
}))

it('lists every person with their email past the first thousand', async () => {
  const html = renderToStaticMarkup(await AdminUsersPage())
  expect(html).toContain('Persona 1000')
  expect(html).toContain('persona1000@correo.co')
})
