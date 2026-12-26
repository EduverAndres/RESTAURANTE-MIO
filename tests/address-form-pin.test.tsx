import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AddressFormDialog } from '@/components/address/address-form'
import type { Address } from '@/types/app'

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
const reach = vi.fn()
vi.stubGlobal('fetch', reach)
const saveAddress = vi.fn()
vi.mock('@/app/(protected)/account/address-actions', () => ({
  saveAddress: (...args: unknown[]) => saveAddress(...args),
}))
// A visitor whose approximate area is known from the home page.
const area = { lat: 10.98, lng: -74.8 }
vi.mock('@/hooks/use-visitor-location', () => ({
  useVisitorLocation: () => ({
    location: area,
    locate: async () => ({ lat: 1, lng: 1 }),
    gpsSupport: 'ok',
  }),
}))
vi.mock('@/lib/geocoding', () => ({
  reverseGeocode: async () => null,
  searchAddress: async () => [
    { lat: 2, lng: 2, line1: 'Calle 93 # 12-20', label: 'Barranquilla' },
  ],
}))
vi.mock('@/components/map/location-map-lazy', () => ({
  LocationMapLazy: ({
    onPinChange,
  }: {
    onPinChange: (point: { lat: number; lng: number }) => void
  }) => (
    <button type="button" onClick={() => onPinChange({ lat: 3, lng: 3 })}>
      mapa
    </button>
  ),
}))

function open(address?: Address) {
  render(<AddressFormDialog open onOpenChange={() => {}} address={address} />)
  fireEvent.change(screen.getByLabelText('Dirección'), {
    target: { value: 'Cra 50 # 80-10' },
  })
}
const click = (name: string | RegExp, role = 'button') =>
  act(async () => {
    fireEvent.click(screen.getByRole(role, { name }))
  })
const save = () => click('Guardar dirección')
const CONFIRM = 'El punto del mapa es donde recibo'

// Radix's switch measures itself; jsdom has no ResizeObserver.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)

beforeEach(() => {
  saveAddress.mockReset().mockResolvedValue({ ok: false, error: 'x' })
  reach.mockResolvedValue({ ok: true })
  refresh.mockClear()
})
afterEach(cleanup)

it('does not save a pin nobody set, and takes the person to the one step left', async () => {
  open()
  await save()
  expect(saveAddress).not.toHaveBeenCalled()
  expect(screen.getByRole('alert')).toHaveTextContent(/confírmalo/)
  expect(screen.getByRole('switch', { name: CONFIRM })).toHaveFocus()

  await click(CONFIRM, 'switch')
  expect(screen.queryByRole('alert')).toBeNull()
  await save()
  expect(saveAddress).toHaveBeenCalledWith(
    expect.objectContaining(area),
    undefined,
  )
})

it.each([
  ['moving the map', { lat: 3, lng: 3 }, () => click('mapa')],
  [
    'the current location',
    { lat: 1, lng: 1 },
    () => click('Usar mi ubicación'),
  ],
  [
    'a search result',
    { lat: 2, lng: 2 },
    async () => {
      fireEvent.change(screen.getByLabelText('Buscar en el mapa'), {
        target: { value: 'Calle 93' },
      })
      await screen.findByRole('option')
      await click(/Calle 93/, 'option')
    },
  ],
])('takes %s as the confirmation', async (_, point, setPin) => {
  open()
  await setPin()
  await save()
  expect(saveAddress).toHaveBeenCalledWith(
    expect.objectContaining(point),
    undefined,
  )
})

it('does not ask again for a saved address, unless it never had a point', async () => {
  const saved = { id: 'a1', label: 'Casa', line1: 'x', lat: 4, lng: 4 }
  open(saved as Address)
  await save()
  expect(saveAddress).toHaveBeenCalledWith(
    expect.objectContaining({ lat: 4, lng: 4 }),
    'a1',
  )
  cleanup()
  saveAddress.mockClear()

  open({ ...saved, lat: null, lng: null } as Address)
  await save()
  expect(saveAddress).not.toHaveBeenCalled()
})

it('keeps the form and refreshes the list when the answer never arrives', async () => {
  saveAddress.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  open()
  await click(CONFIRM, 'switch')
  await save()
  expect(screen.getByLabelText('Dirección')).toHaveValue('Cra 50 # 80-10')
  expect(refresh).toHaveBeenCalledTimes(1)
})
