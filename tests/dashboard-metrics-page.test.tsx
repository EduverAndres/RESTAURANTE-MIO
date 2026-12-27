import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import MetricsPage from '@/app/dashboard/metrics/page'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/dashboard/store-context', () => ({
  requireActiveStoreRow: async () => ({ store: { id: 's1', name: 'Arepa' } }),
}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => {
    const chain: Record<string, unknown> = {
      range: async () => ({ data: [], error: null }),
    }
    for (const step of ['select', 'eq', 'gte', 'order'])
      chain[step] = () => chain
    return { from: () => chain }
  },
}))

it('says what the income includes and that the commission is not out', async () => {
  render(await MetricsPage({ searchParams: Promise.resolve({}) }))
  expect(screen.getByText('Ingresos').parentElement).toHaveTextContent(
    /Con domicilio y propina, antes de la comisión/,
  )
})
