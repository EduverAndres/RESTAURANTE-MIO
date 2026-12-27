import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BoardOrder } from '@/lib/orders/kanban'
import {
  isBeingWritten,
  ordersToAnswer,
  paymentLine,
  spokenOrder,
  waitingLabel,
} from '@/lib/orders/new-order-alert'
import { useSoundPreferences } from '@/lib/sound/preferences'
import { pickSpanishVoice, speak } from '@/lib/sound/speech'

const NOW = Date.parse('2026-12-24T17:05:00.000Z')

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
    notes: null,
    created_at: '2026-12-24T17:00:00.000Z',
    estimated_at: null,
    customer_name: 'Ana Pérez',
    guest: false,
    contact: null,
    courier_id: null,
    courier_name: null,
    items: [{ name: 'Hamburguesa', quantity: 1, options: [] }],
    ...overrides,
  }
}

const ids = (orders: BoardOrder[]) => orders.map(({ id }) => id)

describe('ordersToAnswer', () => {
  it('keeps only pending orders, oldest first', () => {
    const queue = ordersToAnswer(
      [
        order({ id: 'new', created_at: '2026-12-24T17:04:00.000Z' }),
        order({ id: 'old', created_at: '2026-12-24T17:01:00.000Z' }),
        order({ id: 'taken', status: 'accepted' }),
        order({ id: 'gone', status: 'cancelled' }),
      ],
      {},
      NOW,
    )
    expect(ids(queue)).toEqual(['old', 'new'])
  })

  it('waits for an online payment to be confirmed', () => {
    const unpaid = order({ payment_method: 'wompi' })
    expect(ordersToAnswer([unpaid], {}, NOW)).toEqual([])
    const paid = { ...unpaid, payment_status: 'paid' as const }
    expect(ids(ordersToAnswer([paid], {}, NOW))).toEqual(['o1'])
  })

  it('brings a snoozed order back when its time is up', () => {
    const snoozed = { o1: NOW + 1 }
    const orders = [order(), order({ id: 'o2' })]
    expect(ids(ordersToAnswer(orders, snoozed, NOW))).toEqual(['o2'])
    expect(ids(ordersToAnswer(orders, snoozed, NOW + 1))).toEqual(['o1', 'o2'])
  })
})

describe('isBeingWritten', () => {
  it('holds back an order whose dishes have not landed yet, briefly', () => {
    const created = Date.parse('2026-12-24T17:00:00.000Z')
    const empty = order({ items: [] })
    expect(isBeingWritten(empty, created + 1_000)).toBe(true)
    expect(isBeingWritten(empty, created + 60_000)).toBe(false)
    expect(isBeingWritten(order(), created + 1_000)).toBe(false)
  })
})

describe('spokenOrder', () => {
  it('reads the number one character at a time and the dishes', () => {
    expect(
      spokenOrder(
        order({
          items: [
            { name: 'Combo clásico · bien cocido', quantity: 2, options: [] },
            { name: 'Papas', quantity: 1, options: [] },
          ],
        }),
      ),
    ).toBe(
      '¡Hola! Llegó un pedido nuevo. Domicilio. 2 de Combo clásico, Papas. Es el A, B, 3, K, 7, Z.',
    )
  })

  it('stays brief on a long order and names the table', () => {
    const dish = (name: string) => ({ name, quantity: 1, options: [] })
    const text = spokenOrder(
      order({
        type: 'table',
        table_number: 4,
        items: ['Arepa', 'Jugo', 'Papas', 'Brownie', 'Café'].map(dish),
      }),
    )
    expect(text).toContain('En mesa 4.')
    expect(text).toContain('Arepa, Jugo, Papas y 2 más.')
  })
})

describe('what the screen says', () => {
  it('tells how the order is paid', () => {
    expect(paymentLine('cash')).toBe('Paga en efectivo')
    expect(paymentLine('corporate')).toBe('Empresa · no cobrar')
    expect(paymentLine('wompi')).toBe('Pagado en línea')
  })

  it('tells how long the order has waited', () => {
    const at = '2026-12-24T17:00:00.000Z'
    expect(waitingLabel(at, new Date(NOW))).toBe(
      'Espera respuesta desde hace 5 min',
    )
    expect(waitingLabel(at, new Date(at))).toBe('Acaba de llegar')
  })
})

describe('pickSpanishVoice', () => {
  const voice = (lang: string, name = '') =>
    ({ lang, name }) as SpeechSynthesisVoice

  it('prefers Colombia, then any Spanish, whatever the separator', () => {
    const voices = [voice('en-US'), voice('es-ES'), voice('es_CO')]
    expect(pickSpanishVoice(voices)?.lang).toBe('es_CO')
    expect(pickSpanishVoice(voices.slice(0, 2))?.lang).toBe('es-ES')
    expect(pickSpanishVoice([voice('en-US')])).toBeNull()
  })

  it('prefers a natural voice over a robotic one', () => {
    const helena = voice('es-ES', 'Microsoft Helena - Spanish (Spain)')
    const google = voice('es-US', 'Google español de Estados Unidos')
    const salome = voice('es-CO', 'Microsoft Salome Online (Natural)')
    expect(pickSpanishVoice([helena, google])).toBe(google)
    expect(pickSpanishVoice([helena, google, salome])).toBe(salome)
    expect(pickSpanishVoice([helena])).toBe(helena)
  })
})

describe('speak', () => {
  const online = { lang: 'es-CO', name: 'Salome Online (Natural)' }
  const local = { lang: 'es-ES', name: 'Helena', localService: true }
  const said: { voice?: unknown; onerror?: (e: { error: string }) => void }[] =
    []

  function start(onLine: boolean) {
    said.length = 0
    useSoundPreferences.setState({ enabled: true })
    vi.stubGlobal('SpeechSynthesisUtterance', class {})
    vi.stubGlobal('navigator', { onLine })
    vi.stubGlobal('speechSynthesis', {
      getVoices: () => [local, online],
      speak: (utterance: (typeof said)[number]) => said.push(utterance),
    })
    speak('Hola')
  }
  afterEach(() => vi.unstubAllGlobals())

  it('repeats with the installed voice, once, when the online one fails', () => {
    start(true)
    expect(said[0].voice).toBe(online)
    said[0].onerror?.({ error: 'network' })
    expect(said[1].voice).toBe(local)
    said[1].onerror?.({ error: 'synthesis-failed' })
    expect(said).toHaveLength(2)
  })

  it('does not repeat what the merchant silenced', () => {
    start(true)
    said[0].onerror?.({ error: 'canceled' })
    expect(said).toHaveLength(1)
  })

  it('goes straight to the installed voice without a connection', () => {
    start(false)
    expect(said[0].voice).toBe(local)
  })
})
