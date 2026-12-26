import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { formatCOP } from '@/lib/format'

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
  render(<PayoutMarkPaidButton payoutId="p1" net={120_000} />)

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

it.each([
  ['stores', 120_000, 'Marcar pagado', /Cerquita le paga (.+) a la tienda\./],
  ['couriers', 120_000, 'Marcar pagado', /le paga (.+) al domiciliario\./],
  [
    'stores',
    -120_000,
    'Registrar pago recibido',
    /La tienda le paga (.+) a Cerquita\. .*ya llegó.*deja de descontarse/,
  ],
] as const)(
  'says who pays whom: %s with %i',
  (target, net, action, sentence) => {
    render(<PayoutMarkPaidButton payoutId="p1" net={net} target={target} />)
    fireEvent.click(screen.getByRole('button', { name: action }))
    const text = screen.getByRole('dialog').textContent
    expect(text?.match(sentence)?.[1]).toBe(formatCOP(120_000))
  },
)
