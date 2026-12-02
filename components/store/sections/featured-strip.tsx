'use client'

import { useState } from 'react'
import { ProductCard } from '@/components/store/product-card'
import { ProductDrawer } from '@/components/store/product-drawer'
import { SignatureList } from '@/components/store/sections/signature-list'
import type { CartStoreRef } from '@/lib/cart'
import { cn } from '@/lib/utils'
import type { ProductWithOptions, StoreTheme } from '@/types/app'

interface FeaturedStripProps {
  products: ProductWithOptions[]
  theme: StoreTheme
  storeRef: CartStoreRef
  storeOpen: boolean
}

/**
 * Four arrangements of the same products:
 *
 * - `carousel` scrolls sideways with snap points, so a long list stays one row;
 * - `bento` gives the first product a double cell and packs the rest around it;
 * - `row` is a plain responsive grid for merchants who want no drama;
 * - `signature` gives each dish an editorial row of its own (see
 *   signature-list.tsx), for the plates the house is known for.
 */
export function FeaturedStrip({
  products,
  theme,
  storeRef,
  storeOpen,
}: FeaturedStripProps) {
  const [selected, setSelected] = useState<ProductWithOptions | null>(null)
  const layout = theme.featured.layout

  const drawer = (
    <ProductDrawer
      product={selected}
      theme={theme}
      store={{ ...storeRef, isOpen: storeOpen }}
      onClose={() => setSelected(null)}
    />
  )

  if (layout === 'signature') {
    return (
      <>
        <SignatureList
          products={products}
          theme={theme}
          storeRef={storeRef}
          storeOpen={storeOpen}
          onOpenDrawer={setSelected}
        />
        {drawer}
      </>
    )
  }

  const container =
    layout === 'carousel'
      ? 'flex snap-x snap-mandatory gap-card overflow-x-auto pb-2 [scrollbar-width:thin]'
      : layout === 'bento'
        ? 'grid gap-card sm:grid-cols-2 lg:grid-cols-4'
        : 'grid gap-card sm:grid-cols-2 lg:grid-cols-4'

  return (
    <>
      <ul className={container}>
        {products.map((product, index) => (
          <li
            key={product.id}
            className={cn(
              layout === 'carousel' &&
                'w-[78%] shrink-0 snap-start sm:w-[46%] lg:w-[31%]',
              layout === 'bento' &&
                index === 0 &&
                'sm:col-span-2 sm:row-span-2 lg:col-span-2',
            )}
          >
            <ProductCard
              product={product}
              theme={theme}
              storeRef={storeRef}
              storeOpen={storeOpen}
              onOpenDrawer={setSelected}
              feature={layout === 'bento' && index === 0}
              className="h-full"
            />
          </li>
        ))}
      </ul>

      {drawer}
    </>
  )
}
