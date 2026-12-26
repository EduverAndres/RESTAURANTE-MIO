import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

const markPayoutPaid = vi.fn(async (..._args: unknown[]) => ({ ok: true }))
const markCourierPayoutPaid = vi.fn(async (..._args: unknown[]) => ({
  ok: true,
}))
vi.mock('@/app/admin/actions', () => ({
  markPayoutPaid,
  markCourierPayoutPaid,
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {} }) }))

const { PayoutMarkPaidButton } =
  await import('@/components/admin/payout-mark-paid-button')

it('asks how it was paid before closing the payout', async () => {
  render(<PayoutMarkPaidButton payoutId="p1" />)

  fireEvent.click(screen.getByRole('button', { name: 'Marcar pagado' }))
  expect(markPayoutPaid).not.toHaveBeenCalled()

  const reference = screen.getByLabelText(/Referencia/)
  expect(reference).toBeRequired()
  fireEvent.change(reference, { target: { value: 'M1234567' } })
  fireEvent.click(screen.getByRole('button', { name: 'Marcar pagado' }))

  await waitFor(() =>
    expect(markPayoutPaid).toHaveBeenCalledWith('p1', {
      method: 'bank_transfer',
      reference: 'M1234567',
    }),
  )
  expect(markCourierPayoutPaid).not.toHaveBeenCalled()
})
