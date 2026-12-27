import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CancelOrderButton } from '@/app/(protected)/orders/[id]/cancel-order-button'
import ConsumerProtectionPage from '@/app/(public)/(legal)/proteccion-al-consumidor/page'
import { DeliverySection } from '@/components/home/home-sections'
import { SiteFooter } from '@/components/layout/site-footer'

vi.mock('next/navigation', () => ({ useRouter: () => ({}) }))
vi.mock('@/app/(protected)/orders/[id]/actions', () => ({}))
vi.mock('@/lib/env', () => ({ APP_NAME: 'Cerquita', env: {} }))
vi.mock('@/lib/env.server', () => ({
  corporateAccountsEnabled: () => false,
}))
let methods: string[] = []
vi.mock('@/lib/payments', () => ({
  listPaymentOptions: () => methods.map((method) => ({ method })),
}))

afterEach(cleanup)

const REFUND =
  /Si ya pagaste en línea, el equipo de Cerquita te devuelve el valor completo por el mismo medio de pago/

describe('refund wording', () => {
  it('says the same in the cancel dialog and in the legal page', () => {
    render(<CancelOrderButton orderId="o1" />)
    fireEvent.click(screen.getByText('Cancelar pedido'))
    expect(screen.getByText(REFUND)).toBeVisible()
    cleanup()
    const { container } = render(<ConsumerProtectionPage />)
    expect(container.textContent).toMatch(REFUND)
  })
})

describe('home promises', () => {
  it('does not promise a code on every delivery', () => {
    const { container } = render(<DeliverySection />)
    expect(container.textContent).not.toMatch(
      /Sin tu código no hay entrega|Se entrega con tu código|Con tu código de entrega/,
    )
    expect(container.textContent).toMatch(/domiciliario de Cerquita/)
    expect(container.textContent).toMatch(
      /Si lo lleva el propio negocio, no hay código/,
    )
  })

  it('talks about online charges only when they exist', () => {
    methods = ['cash']
    render(<DeliverySection />)
    expect(screen.queryByText('Pagos protegidos')).toBeNull()
    cleanup()
    methods = ['cash', 'wompi']
    render(<DeliverySection />)
    expect(screen.getByText('Pagos protegidos')).toBeVisible()
  })
})

describe('footer promises', () => {
  it('promises neither online payments nor a code on every delivery', () => {
    const { container } = render(<SiteFooter />)
    expect(container.textContent).not.toMatch(/Pagos protegidos/)
    expect(container.textContent).not.toMatch(/Entrega con código/)
    expect(container.textContent).toMatch(
      /Código con domiciliarios de Cerquita/,
    )
  })
})
