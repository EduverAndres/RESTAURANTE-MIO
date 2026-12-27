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
import { OrderBoard } from '@/components/dashboard/orders/order-board'
import type { BoardOrder } from '@/lib/orders/kanban'
import { ownAnswers } from '@/lib/orders/own-answers'
import * as player from '@/lib/sound/player'
import { speak } from '@/lib/sound/speech'

const server = vi.hoisted(() => ({ updateOrderStatus: vi.fn() }))
const read = vi.fn<typeof fetch>()
interface Channel {
  onEvent: (payload: unknown) => void
  onResync?: () => void
}
const live = vi.hoisted(() => ({
  status: 'connected',
  channel: null as null | Channel,
  board: null as null | Channel,
  refresh: vi.fn(),
}))
vi.mock('@/app/dashboard/billing-actions', () => ({}))
vi.mock('@/components/dashboard/orders/history-section', () => ({
  HistorySection: () => null,
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/app/dashboard/actions', () => server)
/** Reads go to `read`; answers reach `updateOrderStatus`, as in the route. */
const network: typeof fetch = async (input, init) => {
  if (init?.method !== 'POST') return read(input, init)
  const { orderId, to } = JSON.parse(String(init.body))
  const late = new Promise<never>((_, reject) =>
    init.signal?.addEventListener('abort', () => reject(init.signal?.reason)),
  )
  return Response.json(
    await Promise.race([server.updateOrderStatus(orderId, to), late]),
  )
}
vi.mock('@/components/providers/realtime-provider', () => ({
  useRealtimeStatus: () => live.status,
  useRealtimeRefresh: () => live.refresh,
  // Only the alert backfills by itself; the board leaves it to the provider.
  useRealtimeChannel: (options: Channel) => {
    live[options.onResync ? 'channel' : 'board'] = options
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
    guest: false,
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
  read.mockImplementation(async () => Response.json({ orders }))
const button = (name: string) => screen.getByRole('button', { name })
const update = (id: string, status: string) =>
  act(async () =>
    live.channel?.onEvent({ eventType: 'UPDATE', new: { id, status } }),
  )
const escape = () => fireEvent.keyDown(document.body, { key: 'Escape' })

type Result = { ok: true } | { ok: false; error: string; status?: string }
/** The next answer hangs until the returned function settles it. */
function hangAnswer() {
  let settle!: (result: Result | Promise<Result>) => void
  server.updateOrderStatus.mockReturnValueOnce(
    new Promise<Result>((resolve) => (settle = resolve)),
  )
  return async (result: Result | 'lost') => {
    settle(result === 'lost' ? Promise.reject(new TypeError()) : result)
    await wait(0)
  }
}
/** The next read hangs until the returned function lands it. */
function hangRead() {
  let land!: (response: Response) => void
  read.mockReturnValueOnce(new Promise((resolve) => (land = resolve)))
  return async (...orders: BoardOrder[]) => {
    land(Response.json({ orders }))
    await wait(0)
  }
}
const resync = () => act(async () => live.channel?.onResync?.())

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
  vi.stubGlobal('fetch', network)
  // The real one runs on a clock the fake timers do not move.
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const controller = new AbortController()
    setTimeout(
      () => controller.abort(new DOMException('late', 'TimeoutError')),
      ms,
    )
    return controller.signal
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  ownAnswers.clear()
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
    await update('o1', 'pending')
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
    pending(second)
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
    pending()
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
    await update('o1', 'cancelled')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(toast).toHaveBeenCalledWith(
      'El pedido #AB3K7Z se canceló',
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
    await act(async () => live.channel?.onResync?.())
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
      /Sin conexión en vivo.*Reintentando.*cada 30 segundos/,
    )
  })

  it('says the session ended, over an order too, and offers to sign in', async () => {
    await open(order())
    read.mockImplementation(async () => new Response(null, { status: 401 }))
    await wait(30_000)
    const alert = screen.getByRole('alertdialog')
    expect(alert).toHaveTextContent(/Tu sesión terminó/)
    fireEvent.click(button('Ver después'))
    expect(screen.getByRole('status')).toHaveTextContent(/Tu sesión terminó/)
    const link = screen.getByRole('link', { name: /Iniciar sesión/ })
    expect(link).toHaveAttribute('href', '/login?next=/dashboard')
    // Another tab: the page behind may hold unsaved work.
    expect(link).toHaveAttribute('target', '_blank')
    pending()
    await wait(30_000)
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('blames the internet only when the network fails', async () => {
    await open()
    read.mockImplementation(async () => new Response(null, { status: 503 }))
    await wait(30_000)
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent(/No pudimos consultar los pedidos/)
    expect(status).not.toHaveTextContent(/internet|conexión/)
    read.mockRejectedValue(new TypeError('Failed to fetch'))
    await wait(30_000)
    expect(status).toHaveTextContent(/Revisa tu internet/)
  })

  it('gives up on a read that hangs', async () => {
    await open()
    read.mockImplementation(
      (_, init) =>
        new Promise((_, reject) =>
          init?.signal?.addEventListener('abort', () =>
            reject(init.signal?.reason),
          ),
        ),
    )
    await wait(42_000)
    expect(screen.getByRole('status')).toHaveTextContent(/No pudimos consultar/)
  })

  it('lets go of the screen while an answer hangs, then applies it', async () => {
    await open(order())
    const settle = hangAnswer()
    fireEvent.click(button('Aceptar pedido'))
    await wait(14_000)
    expect(screen.queryByRole('alert')).toBeNull()
    escape()
    expect(screen.getByRole('alertdialog')).toBeVisible()
    await wait(2_000)
    expect(screen.getByRole('alert')).toHaveTextContent(/no está confirmada/)
    escape()
    expect(screen.queryByRole('alertdialog')).toBeNull()
    pending()
    await settle({ ok: true })
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(toast).not.toHaveBeenCalled()
    // The board behind has no other way to know while realtime is down.
    expect(live.refresh).toHaveBeenCalled()
  })

  it('gives up on an answer after a minute and lets it be repeated', async () => {
    await open(order())
    hangAnswer()
    fireEvent.click(button('Aceptar pedido'))
    await wait(16_000)
    expect(button('Aceptar pedido')).toBeDisabled()
    expect(button('Rechazar')).toBeDisabled()
    fireEvent.click(button('Ver después'))
    await wait(45_000)
    expect(screen.getByRole('alert')).toHaveTextContent(/Envíala otra vez/)
    expect(button('Aceptar pedido')).toBeEnabled()
    expect(button('Rechazar')).toBeDisabled()
  })

  it('counts a lost answer as saved when its echo arrived', async () => {
    await open(order())
    const settle = hangAnswer()
    fireEvent.click(button('Aceptar pedido'))
    pending()
    await update('o1', 'accepted')
    await settle('lost')
    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(toast.error).not.toHaveBeenCalled()
    expect(toast).not.toHaveBeenCalled()
  })

  it.each([
    ['accepted', 'Pedido #AB3K7Z: Aceptado.'],
    ['cancelled', 'El pedido #AB3K7Z se canceló'],
    ['preparing', 'El pedido #AB3K7Z ya no espera respuesta'],
  ])('finds out a lost answer left the order %s', async (status, said) => {
    await open(order())
    const settle = hangAnswer()
    fireEvent.click(button('Aceptar pedido'))
    const land = hangRead()
    hangRead()
    await settle('lost')
    expect(screen.queryByRole('alert')).toBeNull()
    const refused = { ok: false, error: 'Cambió.', status }
    server.updateOrderStatus.mockResolvedValue(refused)
    await land()
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(toast.error).not.toHaveBeenCalled()
    const saved = status === 'accepted'
    expect(saved ? toast.success : toast).toHaveBeenCalledWith(
      said,
      // Nobody told who did it: it may also have been an administrator.
      saved
        ? expect.anything()
        : expect.objectContaining({
            description: expect.not.stringMatching(/cliente|dispositivo/),
          }),
    )
    expect(saved ? toast : toast.success).not.toHaveBeenCalled()
    expect(live.refresh).toHaveBeenCalled()
  })

  it.each(['TypeError', 'TimeoutError', 'Error'])('resend: %s', async (why) => {
    await open(order())
    const settle = hangAnswer()
    fireEvent.click(button('Aceptar pedido'))
    pending()
    server.updateOrderStatus.mockRejectedValue(new DOMException('', why))
    await settle('lost')
    expect(live.refresh).toHaveBeenCalledTimes(why === 'Error' ? 1 : 0)
  })

  it('counts a repeated answer as saved when it was already applied', async () => {
    await open(order())
    const settle = hangAnswer()
    fireEvent.click(button('Aceptar pedido'))
    read.mockRejectedValue(new TypeError('Failed to fetch'))
    await settle('lost')
    // Without network Next turns a refresh into a full page load.
    expect(live.refresh).not.toHaveBeenCalled()
    const refused = { ok: false, error: 'Cambió.', status: 'accepted' }
    server.updateOrderStatus.mockResolvedValue(refused)
    fireEvent.click(button('Aceptar pedido'))
    await wait(0)
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(toast).not.toHaveBeenCalled()
    expect(live.refresh).toHaveBeenCalled()
  })

  it('tells that the order was cancelled while it was being accepted', async () => {
    await open(order())
    const settle = hangAnswer()
    fireEvent.click(button('Aceptar pedido'))
    pending()
    await update('o1', 'cancelled')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(toast).toHaveBeenCalledWith(
      'El pedido #AB3K7Z se canceló',
      expect.anything(),
    )
    await settle({ ok: false, error: 'Cambió.' })
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('tells about a refused answer after switching store', async () => {
    pending(order())
    const view = render(<NewOrderAlert key="s1" storeId="s1" />)
    await wait(0)
    await wait(700)
    const settle = hangAnswer()
    fireEvent.click(button('Aceptar pedido'))
    pending()
    view.rerender(<NewOrderAlert key="s2" storeId="s2" />)
    await settle({ ok: false, error: 'No se pudo.' })
    expect(toast.error).toHaveBeenCalledWith(
      'Pedido #AB3K7Z: No se pudo.',
      expect.anything(),
    )
  })

  it('rings for a read that lands after a newer one has started', async () => {
    await open()
    const landFirst = hangRead()
    await resync()
    const landSecond = hangRead()
    await resync()
    await landFirst(order())
    expect(screen.getByRole('alertdialog')).toBeVisible()
    await landSecond(order(), second)
    expect(screen.getByText('1 de 2')).toBeVisible()
  })

  it('never goes back to a read older than the one on screen', async () => {
    await open()
    const landFirst = hangRead()
    await resync()
    pending(order())
    await resync()
    await landFirst()
    expect(screen.getByRole('alertdialog')).toBeVisible()
  })

  it('keeps the notice when an older read lands after it', async () => {
    await open()
    const land = hangRead()
    await resync()
    read.mockImplementation(async () => new Response(null, { status: 401 }))
    await resync()
    await land(order())
    expect(screen.getByRole('alertdialog')).toHaveTextContent(/sesión terminó/)
  })

  it('says when another account is signed in, not that the session ended', async () => {
    await open()
    read.mockImplementation(async () => new Response(null, { status: 403 }))
    await wait(30_000)
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent(/no administra este restaurante/)
    expect(status).not.toHaveTextContent(/sesión terminó/)
    // Not the login page: it bounces whoever is already signed in.
    expect(
      screen.getByRole('link', { name: /Cambiar de cuenta/ }),
    ).toHaveAttribute('href', '/account')
  })

  it('brings the order back when a late answer turns out refused', async () => {
    await open(order(), second)
    const settle = hangAnswer()
    fireEvent.click(button('Aceptar pedido'))
    await wait(16_000)
    fireEvent.click(button('Ver después'))
    await wait(700)
    // The next order can be answered meanwhile.
    pending(order())
    fireEvent.click(button('Aceptar pedido'))
    await wait(0)
    expect(server.updateOrderStatus).toHaveBeenLastCalledWith('o2', 'accepted')
    await settle({ ok: false, error: 'No se pudo.' })
    expect(toast.error).toHaveBeenCalledWith(
      'Pedido #AB3K7Z: No se pudo.',
      expect.anything(),
    )
    await wait(1_000)
    expect(screen.getByRole('alert')).toHaveTextContent('No se pudo.')
    expect(button('Aceptar pedido')).toBeEnabled()
  })

  it('only repeats the same answer when its result was lost', async () => {
    await open(order())
    server.updateOrderStatus.mockRejectedValueOnce(new Error('offline'))
    fireEvent.click(button('Aceptar pedido'))
    await wait(0)
    expect(button('Rechazar')).toBeDisabled()
    fireEvent.click(button('Aceptar pedido'))
    await wait(0)
    expect(server.updateOrderStatus).toHaveBeenCalledTimes(2)
    expect(toast.success).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['connected', 0],
    ['disconnected', 1],
  ])('while hidden and %s, polls %i times', async (status, reads) => {
    live.status = status
    await open()
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    read.mockClear()
    await wait(30_000)
    expect(read).toHaveBeenCalledTimes(reads)
  })

  it('does not sound its own rejection on the board', async () => {
    pending(order(), second)
    render(
      <>
        <NewOrderAlert storeId="s1" />
        <OrderBoard storeId="s1" initial={[order(), second]} />
      </>,
    )
    await wait(0)
    await wait(700)
    const settle = hangAnswer()
    fireEvent.click(button('Rechazar'))
    fireEvent.click(button('Sí, rechazar'))
    const echo = (id: string) =>
      act(async () =>
        live.board?.onEvent({
          eventType: 'UPDATE',
          new: { id, status: 'cancelled' },
        }),
      )
    await echo('o1')
    expect(player.playSoundEvent).not.toHaveBeenCalledWith('cancelled')
    await echo('o2')
    expect(player.playSoundEvent).toHaveBeenCalledWith('cancelled')
    await settle({ ok: true })
  })

  it.each([
    ['nothing', null, 'Nuevos'],
    ['the move', 'accepted', 'Aceptados'],
    ['a cancellation', 'cancelled', null],
  ])('shows what the server said after %s', async (_, said, column) => {
    render(<OrderBoard storeId="s1" initial={[order()]} />)
    const settle = hangAnswer()
    fireEvent.click(button('Aceptar'))
    const card = () => screen.queryByRole('article')
    expect(card()?.closest('section')).toHaveAccessibleName(/Aceptados/)
    if (said)
      await act(async () =>
        live.board?.onEvent({
          eventType: 'UPDATE',
          new: { id: 'o1', status: said, courier_id: null },
        }),
      )
    await settle('lost')
    if (column)
      expect(card()?.closest('section')).toHaveAccessibleName(
        new RegExp(column),
      )
    else expect(card()).toBeNull()
    // A cancelled order is in no column, and an undone one may still move.
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringMatching(/se actualiza solo: mira dónde queda/),
    )
  })

  it('ignores an Escape meant for whatever was there before', async () => {
    pending(order())
    render(<NewOrderAlert storeId="s1" />)
    await wait(0)
    await wait(300)
    escape()
    expect(screen.getByRole('alertdialog')).toBeVisible()
    await wait(400)
    escape()
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it.each(['elsewhere', 'here'])(
    'keeps an order answered %s away from a read already in flight',
    async (where) => {
      await open(order())
      const land = hangRead()
      await resync()
      // The read that knows better has not landed yet.
      hangRead()
      if (where === 'here') fireEvent.click(button('Aceptar pedido'))
      else await update('o1', 'accepted')
      await wait(0)
      await land(order())
      expect(screen.queryByRole('alertdialog')).toBeNull()
    },
  )

  it('does not take the echo of its own answer for another device', async () => {
    await open(order())
    const settle = hangAnswer()
    fireEvent.click(button('Aceptar pedido'))
    pending()
    await update('o1', 'accepted')
    await settle({ ok: true })
    expect(toast).not.toHaveBeenCalled()
    expect(toast.success).toHaveBeenCalledTimes(1)
  })

  it('keeps the order on screen when an older one comes back', async () => {
    const unpaid = order({
      id: 'o0',
      short_code: 'WWWWWW',
      payment_method: 'wompi',
      created_at: '2026-12-24T16:00:00.000Z',
    })
    await open(unpaid, order(), second)
    fireEvent.click(button('Ver después'))
    const name = 'Pedido #ZZ9999'
    expect(screen.getByRole('alertdialog')).toHaveAccessibleName(name)
    pending({ ...unpaid, payment_status: 'paid' }, order(), second)
    await update('o0', 'pending')
    expect(screen.getByText('2 de 2')).toBeVisible()
    expect(screen.getByRole('alertdialog')).toHaveAccessibleName(name)
    await wait(121_000)
    expect(screen.getByText('3 de 3')).toBeVisible()
    expect(screen.getByRole('alertdialog')).toHaveAccessibleName(name)
  })
})
