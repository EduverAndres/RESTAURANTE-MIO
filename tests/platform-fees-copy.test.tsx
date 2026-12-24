import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { OrderReceipt } from '@/components/orders/order-receipt'
import { formatCOP } from '@/lib/format'
import { courierFeeNote } from '@/lib/marketing/courier-earnings'

vi.mock('@/lib/payments', () => ({ listPaymentOptions: () => [] }))
vi.mock('@/lib/marketplace/support', () => ({ supportWhatsAppUrl: () => null }))
vi.mock('@/components/motion/live-order-demo', () => ({
  LiveOrderDemo: () => null,
}))

// With a fee at 0 the copy is the one of always; above 0 it says the fee; and
// when the setting cannot be read it promises nothing that may be false.

async function renderPrices(serviceFee: number | null) {
  const { PriceSection } = await import('@/components/home/home-sections')
  return render(
    <PriceSection
      fees={serviceFee === null ? null : { serviceFee, courierFee: 0 }}
    />,
  ).container
}

describe('the home price example', () => {
  it('stays as it was with the fee off', async () => {
    const page = await renderPrices(0)
    expect(page).toHaveTextContent('El precio de la carta es el precio')
    expect(page).not.toHaveTextContent('Tarifa de servicio')
    expect(page).toHaveTextContent('Pagas$ 37.000')
  })

  it('adds the fee to what the customer pays', async () => {
    const page = await renderPrices(1500)
    expect(page).not.toHaveTextContent('El precio de la carta es el precio')
    expect(page).toHaveTextContent('Tarifa de servicio$ 1.500')
    expect(page).toHaveTextContent('Pagas$ 38.500')
  })

  it('is conditional when the setting cannot be read', async () => {
    const page = await renderPrices(null)
    expect(page).not.toHaveTextContent('El precio de la carta es el precio')
    expect(page).toHaveTextContent(/si el pedido tiene tarifa de servicio/i)
  })
})

describe('courierFeeNote', () => {
  it('says nothing, the fee, or that there may be one', () => {
    expect(courierFeeNote({ courierFee: 0 })).toBe('')
    expect(courierFeeNote({ courierFee: 500 })).toBe(
      ` (menos una tarifa de ${formatCOP(500)} por entrega desde la número 21)`,
    )
    expect(courierFeeNote(null)).toMatch(/si aplica/)
  })
})

describe('the receipt', () => {
  const totals = {
    items: [],
    subtotal: 40000,
    deliveryFee: 5000,
    tip: 0,
    notes: null,
  }

  it('shows the service fee only when the order has one', () => {
    const { rerender } = render(<OrderReceipt {...totals} total={45000} />)
    expect(screen.queryByText('Tarifa de servicio')).toBeNull()
    rerender(<OrderReceipt {...totals} serviceFee={1500} total={46500} />)
    expect(screen.getByText('Tarifa de servicio')).toBeInTheDocument()
  })
})
