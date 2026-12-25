import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NewOrderAlert } from '@/components/dashboard/orders/new-order-alert'
import type { BoardOrder } from '@/lib/orders/kanban'
import * as player from '@/lib/sound/player'
import { speak } from '@/lib/sound/speech'

const server = vi.hoisted(() => ({
  fetchPendingOrders: vi.fn(),
  updateOrderStatus: vi.fn(),
}))
const live = vi.hoisted(() => ({
  status: 'connected',
  channel: null as null | {
    onEvent: (payload: unknown) => void
    onResync: () => void
  },
}))
vi.mock('@/app/dashboard/actions', () => server)
vi.mock('@/components/providers/realtime-provider', () => ({
  useRealtimeStatus: () => live.status,
  useRealtimeChannel: (options: typeof live.channel) => {
    live.channel = options
  },
}))
vi.mock('@/lib/sound/speech', () => ({
  speak: vi.fn(),
  stopSpeaking: vi.fn(),
}))
vi.mock('@/lib/sound/player', () => ({
  audioBlocked: vi.fn(() => false),
  onAudioStateChange: () => () => {},
  playSoundEvent: vi.fn(),
  unlockAudio: vi.fn(),
}))
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}))

function order(overrides: Partial<BoardOrder> = {}): BoardOrder {
  return {
    id: 'o1',
    short_code: 'AB3K7Z',
    status: 'pending',
    type: 'delivery',
    table_number: null,
    total: 25000,
    payment_status: 'pending',
    payment_method: 'cash',
    notes: 'Sin cebolla',
    created_at: '2026-12-24T17:00:00.000Z',
    estimated_at: null,
    customer_name: 'Ana Pérez',
    contact: null,
    courier_id: null,
    courier_name: null,
    items: [{ name: 'Combo', quantity: 2, options: ['Bebida: Limonada'] }],
    ...overrides,
  }
}
const second = order({
  id: 'o2',
  short_code: 'ZZ9999',
  created_at: '2026-12-24T17:02:00.000Z',
})

/** Moves the clock and lets the server answers land. */
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const pending = (...orders: BoardOrder[]) =>
  server.fetchPendingOrders.mockResolvedValue({ ok: true, orders })
const button = (name: string) => screen.getByRole('button', { name })

async function open(...orders: BoardOrder[]) {
  pending(...orders)
  render(<NewOrderAlert storeId="s1" />)
  // Two acts: the first paints the order, the second lets a tap count.
  await wait(0)
  await wait(700)
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime('2026-12-24T17:05:00.000Z')
  server.updateOrderStatus.mockResolvedValue({ ok: true })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
  live.status = 'connected'
  vi.mocked(player.audioBlocked).mockReturnValue(false)
})

describe('NewOrderAlert', () => {
  it('fills the screen with the whole order, rings and reads it once', async () => {
    await open(order())
    const alert = screen.getByRole('alertdialog', { name: 'Pedido #AB3K7Z' })
    for (const text of [
      'Domicilio',
      'Ana Pérez',
      /25\.000/,
      /Paga en efectivo/,
      'Espera respuesta desde hace 5 min',
      '2× Combo',
      'Bebida: Limonada',
      'Sin cebolla',
    ]) {
      expect(within(alert).getByText(text)).toBeVisible()
    }
    expect(alert).not.toHaveTextContent(/factura/i)
    await wait(20_000)
    expect(player.playSoundEvent).toHaveBeenCalledTimes(3)
    expect(speak).toHaveBeenCalledTimes(1)
  })

  it('stays closed for an online order nobody has paid yet', async () => {
    await open(order({ payment_method: 'wompi' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    pending(order({ payment_method: 'wompi', payment_status: 'paid' }))
    await act(async () =>
      live.channel?.onEvent({
        eventType: 'UPDATE',
        new: { id: 'o1', status: 'pending' },
      }),
    )
    expect(screen.getByRole('alertdialog')).toBeVisible()
  })

  it('finds an order realtime never delivered', async () => {
    await open()
    pending(order())
    await wait(30_000)
    expect(screen.getByRole('alertdialog')).toBeVisible()
    expect(player.playSoundEvent).toHaveBeenCalledWith('new_order')
  })

  it('accepts once, then shows the next order', async () => {
    await open(order(), second)
    expect(screen.getByText('1 de 2')).toBeVisible()
    fireEvent.click(button('Aceptar pedido'))
    fireEvent.click(button('Aceptar pedido'))
    await wait(0)
    expect(server.updateOrderStatus.mock.calls).toEqual([['o1', 'accepted']])
    expect(screen.getByRole('alertdialog')).toHaveAccessibleName(
      'Pedido #ZZ9999',
    )
    // The second half of a double tap lands on an order nobody has read.
    fireEvent.click(button('Aceptar pedido'))
    await wait(0)
    expect(server.updateOrderStatus).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a refusal', () => Promise.resolve({ ok: false, error: 'No se pudo.' })],
    ['a lost connection', () => Promise.reject(new Error('offline'))],
  ])('stays open and says why after %s', async (_, answer) => {
    await open(order())
    server.updateOrderStatus.mockImplementation(answer)
    fireEvent.click(button('Aceptar pedido'))
    await wait(0)
    expect(screen.getByRole('alert')).toHaveTextContent(/No (se pudo|pudimos)/)
    expect(button('Aceptar pedido')).toBeEnabled()
  })

  it('asks before rejecting', async () => {
    await open(order())
    fireEvent.click(button('Rechazar'))
    expect(server.updateOrderStatus).not.toHaveBeenCalled()
    fireEvent.click(button('Sí, rechazar'))
    await wait(0)
    expect(server.updateOrderStatus.mock.calls).toEqual([['o1', 'cancelled']])
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('comes back two minutes after "Ver después"', async () => {
    await open(order())
    fireEvent.click(button('Ver después'))
    await wait(110_000)
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await wait(11_000)
    expect(screen.getByRole('alertdialog')).toBeVisible()
    expect(speak).toHaveBeenCalledTimes(1)
  })

  it('closes by itself when the order is answered elsewhere', async () => {
    await open(order())
    pending()
    await act(async () =>
      live.channel?.onEvent({
        eventType: 'UPDATE',
        new: { id: 'o1', status: 'cancelled' },
      }),
    )
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(toast).toHaveBeenCalledWith(
      'El pedido #AB3K7Z ya no espera respuesta',
      expect.anything(),
    )
  })

  it('takes focus without landing on a button, and gives it back', async () => {
    pending()
    render(
      <>
        <input aria-label="Nombre del plato" />
        <NewOrderAlert storeId="s1" />
      </>,
    )
    await wait(0)
    const input = screen.getByLabelText('Nombre del plato')
    input.focus()
    pending(order())
    await act(async () => live.channel?.onResync())
    await wait(700)
    expect(screen.getByRole('alertdialog')).toHaveFocus()
    fireEvent.click(button('Ver después'))
    await wait(100)
    expect(input).toHaveFocus()
  })

  it('offers to turn the sound on while the browser blocks it', async () => {
    vi.mocked(player.audioBlocked).mockReturnValue(true)
    await open(order())
    expect(player.playSoundEvent).not.toHaveBeenCalled()
    expect(speak).not.toHaveBeenCalled()
    vi.mocked(player.unlockAudio).mockClear()
    fireEvent.click(button('Activar sonido'))
    expect(player.unlockAudio).toHaveBeenCalledTimes(1)
  })

  it('says so when realtime has been down for a while', async () => {
    live.status = 'disconnected'
    await open()
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    await wait(5_000)
    expect(screen.getByRole('status')).toHaveTextContent(
      /Sin conexión en vivo.*Reintentando/,
    )
  })
})
