import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AddressList } from '@/app/(protected)/account/address-list'
import { ProfileForm } from '@/app/(protected)/account/profile-form'
import { CancelOrderButton } from '@/app/(protected)/orders/[id]/cancel-order-button'
import { RepeatOrderButton } from '@/app/(protected)/orders/[id]/repeat-order-button'
import { ReviewForm } from '@/app/(protected)/orders/[id]/review-form'
import { AdvanceOrderButton } from '@/components/courier/advance-order-button'
import { AvailableOrderCard } from '@/components/courier/available-order-card'
import { CourierDocuments } from '@/components/courier/courier-documents'
import {
  CourierProfileForm,
  type CourierProfileFormDefaults,
} from '@/components/courier/courier-profile-form'
import { OrderBoard } from '@/components/dashboard/orders/order-board'
import { DeliveryCodePanel } from '@/components/orders/delivery-code-panel'
import { refreshWhenReachable } from '@/lib/unconfirmed'

// The connection drops: the request may have been applied, nobody knows.
const { live, lost, refresh, toast } = vi.hoisted(() => {
  const fail = () => Promise.reject(new TypeError('Failed to fetch'))
  const names =
    'updateOrderStatus claimOrder advanceOrder uploadCourierDocument saveCourierProfile cancelOrder confirmDelivery prepareReorder submitReview updateProfile deleteAddress setDefaultAddress saveAddress'
  return {
    live: { status: 'connected' },
    lost: Object.fromEntries(names.split(' ').map((name) => [name, fail])),
    refresh: vi.fn(),
    toast: { error: vi.fn(), success: vi.fn() },
  }
})
vi.mock('server-only', () => ({}))
vi.mock('@/lib/env', () => ({ APP_NAME: 'Cerquita', env: {} }))
vi.mock('sonner', () => ({ toast }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
vi.mock('@/app/dashboard/billing-actions', () => ({}))
vi.mock('@/app/dashboard/actions', () => lost)
vi.mock('@/app/courier/actions', () => lost)
vi.mock('@/app/(protected)/orders/[id]/actions', () => lost)
vi.mock('@/app/(protected)/account/actions', () => lost)
vi.mock('@/app/(protected)/account/address-actions', () => lost)
vi.mock('@/components/providers/realtime-provider', () => ({
  useRealtimeStatus: () => live.status,
  useRealtimeRefresh: () => refresh,
  useRealtimeChannel: () => {},
}))

const reach = vi.fn()
vi.stubGlobal('fetch', reach)
beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  // Refreshing without network would replace the page with an error.
  reach
    .mockReset()
    .mockResolvedValue({ ok: true })
    .mockRejectedValueOnce(new TypeError())
})
afterEach(cleanup)

const control = (name: string | RegExp) =>
  screen.queryByRole('button', { name }) ?? screen.getByRole('radio', { name })
const tap = (name: string | RegExp) =>
  act(async () => void fireEvent.click(control(name)))
const row = (value: object) => value as never
const address = row({ id: 'a1', label: 'Casa', line1: 'Cra 50 # 80-10' })
const order = {
  ...{ id: 'o1', short_code: 'AB3K7Z', type: 'pickup', status: 'pending' },
  ...{ payment_method: 'cash', created_at: '2026-12-24T17:00:00Z', items: [] },
  ...{ courier_id: null, estimated_at: null, total: 1, cashToCollect: null },
  ...{ distanceKm: null, rideMinutes: null, earnings: 1, tip: 0 },
}
const board = (status: string) => (
  <OrderBoard storeId="s1" initial={[row({ ...order, status })]} />
)
const id = { orderId: 'o1', orderType: 'delivery' as const }

it.each([
  [board('pending'), [/^Aceptar/]],
  [<AvailableOrderCard key="" order={row(order)} />, ['Tomar pedido']],
  [<AdvanceOrderButton key="" {...id} status="ready" />, [/recog/i]],
  [<CancelOrderButton key="" {...id} />, ['Cancelar pedido', /^Sí/]],
  [<DeliveryCodePanel key="" {...id} code="1" />, ['Ya lo recibí', /^Sí/]],
  [<AddressList key="" addresses={[address]} />, ['Eliminar Casa', /^Sí/]],
  [<AddressList key="" addresses={[address]} />, [/^Usar Casa/]],
])('says it is not confirmed and asks the server: %#', async (ui, taps) => {
  render(ui)
  for (const name of taps) await tap(name)
  expect(toast.error).toHaveBeenCalledWith(
    expect.stringMatching(/^No pudimos confirmar/),
  )
  expect(control(taps[0])).toBeEnabled()
  expect(refresh).not.toHaveBeenCalled()
  await act(() => vi.advanceTimersByTimeAsync(3_000))
  expect(refresh).toHaveBeenCalledTimes(1)
})

it('waits for a server that works, not for one that answers', async () => {
  reach.mockReset().mockResolvedValue({ ok: false, status: 503 })
  void refreshWhenReachable(refresh)
  await vi.advanceTimersByTimeAsync(3_000)
  expect(reach).toHaveBeenCalledTimes(2)
  expect(refresh).not.toHaveBeenCalled()
  reach.mockResolvedValue({ ok: true })
  await vi.advanceTimersByTimeAsync(3_000)
  expect(refresh).toHaveBeenCalledTimes(1)
})

it('offers the star on a default only when there are several', () => {
  const home = { ...(address as object), is_default: true }
  const work = { ...home, id: 'a2', label: 'Oficina' }
  const { rerender } = render(<AddressList addresses={[row(home)]} />)
  expect(screen.queryByRole('button', { name: /^Usar/ })).toBeNull()
  rerender(<AddressList addresses={[row(home), row(work)]} />)
  expect(screen.getAllByRole('button', { name: /^Usar/ })).toHaveLength(2)
})

it('keeps the board while offline and refreshes it once when back', async () => {
  live.status = 'reconnecting'
  reach.mockReset().mockRejectedValue(new TypeError())
  render(board('pending'))
  await act(() => vi.advanceTimersByTimeAsync(95_000))
  expect(refresh).not.toHaveBeenCalled()
  expect(control(/^Aceptar/)).toBeVisible()
  reach.mockResolvedValue({ ok: true })
  await act(() => vi.advanceTimersByTimeAsync(3_000))
  live.status = 'connected'
  expect(refresh).toHaveBeenCalledTimes(1)
})

it('lets the refreshed board win over the undone move', async () => {
  const { rerender } = render(board('pending'))
  await tap(/^Aceptar/)
  rerender(board('accepted'))
  expect(screen.queryByRole('button', { name: /^Aceptar/ })).toBeNull()
})

const courier: CourierProfileFormDefaults = {
  ...{ plate: '', documentNumber: '1045678901' },
  ...{ city: 'Barranquilla', zone: '', licenseExpiresOn: '' },
  ...{ vehicleType: 'on_foot', soatExpiresOn: '' },
}
const files = [new File(['x'], 'a.png', { type: 'image/png' })]
it.each([
  [
    <AdvanceOrderButton key="" {...id} status="picked_up" />,
    [/entreg/i, 'Código de entrega', { value: '1234' }, 'Confirmar entrega'],
  ],
  [
    <ProfileForm key="" fullName="" phone="" />,
    ['', 'Nombre completo', { value: 'Ana' }, 'Guardar cambios'],
  ],
  [
    <ReviewForm key="" orderId="o1" storeName="Arepa" />,
    [/^5/, /Comentario/, { value: 'Rico' }, 'Enviar valoración'],
  ],
  [
    <CourierDocuments key="" required={['id']} uploaded={{}} links={{}} />,
    ['', /^Seleccionar/, { files }, ''],
  ],
  [
    <CourierProfileForm key="" defaults={courier} approved={false} />,
    ['', /^Zona/, { value: 'Norte' }, 'Guardar perfil'],
  ],
  [<RepeatOrderButton key="" orderId="o1" />, ['', '', {}, 'Repetir pedido']],
] as const)('keeps what was typed, with the notice: %#', async (ui, steps) => {
  const [first, label, target, last] = steps
  render(ui)
  if (first) await tap(first)
  const field = label ? screen.getByLabelText(label) : null
  if (field) await act(async () => void fireEvent.change(field, { target }))
  if (last) await tap(last)
  await act(() => vi.advanceTimersByTimeAsync(10))
  const alert = screen.queryByRole('alert')?.textContent
  expect(alert ?? toast.error.mock.calls[0][0]).toMatch(/^No pudimos/)
  if ('value' in target) expect(field).toHaveValue(target.value)
})
