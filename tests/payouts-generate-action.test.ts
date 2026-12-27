// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/site-url', () => ({ siteUrl: () => 'https://tienda.app' }))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('next/server', () => ({ after: () => {} }))

const requireRole = vi.fn()
vi.mock('@/lib/auth', () => ({ requireRole }))

// The run itself (one transaction per week, in order, one notice per payout)
// is tested in weekly-close.test.ts. The action adds who may start it and what
// the admin reads. It must not read or write a table itself.
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => {
    throw new Error('generatePayouts must leave the database to weekly-close')
  },
}))
const closeFinishedWeeks = vi.fn()
vi.mock('@/lib/payouts/weekly-close', () => ({
  closeFinishedWeeks,
  notifyPayout: vi.fn(),
}))

const { generatePayouts } = await import('@/app/admin/actions')

const RUN = { weeks: 1, created: 3, skipped: 1, failures: 0, conflict: false }

beforeEach(() => {
  requireRole.mockReset().mockResolvedValue({ user: { id: 'admin-1' } })
  closeFinishedWeeks.mockReset().mockResolvedValue(RUN)
})

describe('generatePayouts', () => {
  it('closes the finished weeks and counts what it wrote', async () => {
    expect(await generatePayouts()).toEqual({
      ok: true,
      created: 3,
      skipped: 1,
    })
    expect(requireRole).toHaveBeenCalledWith(['admin'])
  })

  it('closes nothing for anyone but an admin', async () => {
    requireRole.mockRejectedValue(new Error('redirect'))
    await expect(generatePayouts()).rejects.toThrow('redirect')
    expect(closeFinishedWeeks).not.toHaveBeenCalled()
  })

  it('reports failure when a week did not commit', async () => {
    closeFinishedWeeks.mockResolvedValue({ ...RUN, failures: 1 })
    expect(await generatePayouts()).toEqual({
      ok: false,
      error:
        'No pudimos completar las liquidaciones. Revisa la lista e inténtalo de nuevo.',
    })
  })

  it('says in words that the database refused a crossed period', async () => {
    closeFinishedWeeks.mockResolvedValue({
      ...RUN,
      failures: 1,
      conflict: true,
    })
    const result = await generatePayouts()
    expect(result.ok ? '' : result.error).toMatch(/se cruza con otra/)
  })
})
