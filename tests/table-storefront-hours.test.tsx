import { expect, it, vi } from 'vitest'
import { FeaturedSection } from '@/components/store/sections/featured-section'
import { MenuSection } from '@/components/store/sections/menu-section'
import type { StorefrontContext } from '@/components/store/storefront-context'

vi.mock('@/lib/env', () => ({ APP_NAME: 'Cerquita', env: {} }))
vi.mock('@/lib/store/data', () => ({
  fetchMenu: async () => [{ products: [{ id: 'p1' }] }],
}))

/** The merchant's switch is on, but the published hours are over. */
function context(table: StorefrontContext['table']) {
  return {
    store: { id: 's1', slug: 's', name: 'S', is_open: true, min_order: null },
    theme: { featured: { productIds: ['p1'], title: 'T', layout: 'row' } },
    hours: { open: false },
    table,
  } as unknown as StorefrontContext
}

async function openFlags(table: StorefrontContext['table']) {
  const menu = await MenuSection({ context: context(table) })
  const featured = await FeaturedSection({ context: context(table) })
  return [
    menu.props.children.props.store.isOpen,
    featured?.props.children.props.storeOpen,
  ]
}

it('closes the menu at a table, where nothing can be scheduled', async () => {
  expect(await openFlags({ number: 4, token: 'tok' })).toEqual([false, false])
})

it('keeps it open elsewhere, because the order can be scheduled', async () => {
  expect(await openFlags(null)).toEqual([true, true])
})
