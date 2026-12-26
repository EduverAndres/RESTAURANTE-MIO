// @vitest-environment node
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import OpengraphImage from '@/app/(public)/t/[slug]/opengraph-image'
import { generateMetadata } from '@/app/(public)/t/[slug]/page'

const store = {
  slug: 'arepa',
  name: 'Arepa',
  description: null,
  category: null,
  address: null,
  logo_url: null,
  theme: {},
  prep_time_min: 15,
  delivery_radius_km: 5,
  lat: 11 as number | null,
  lng: -74.8,
}
vi.mock('@/lib/site-url', () => ({ storeUrl: (slug: string) => slug }))
vi.mock('next/og', () => ({
  ImageResponse: class {
    constructor(public element: ReactElement) {}
  },
}))
vi.mock('@/lib/store/data', () => ({ fetchStore: async () => store }))
vi.mock('@/app/(public)/t/[slug]/storefront', () => ({
  fetchStore: async () => store,
  Storefront: () => null,
}))
vi.mock('@/lib/reservations/server', () => ({}))

const props = { params: Promise.resolve({ slug: 'arepa' }) }
async function shared() {
  const image = (await OpengraphImage(props)) as unknown as {
    element: ReactElement
  }
  return {
    text: (await generateMetadata(props)).description,
    image: renderToStaticMarkup(image.element),
  }
}

it('shares a delivery promise only for a store with a location', async () => {
  const located = await shared()
  expect(located.text).toMatch(/pide a domicilio\.$/)
  expect(located.image).toContain('15 min · 5 km')

  store.lat = null
  const pickupOnly = await shared()
  expect(pickupOnly.text).toMatch(/pide para recoger\.$/)
  expect(pickupOnly.image).toContain('15 min · Para recoger')
})
