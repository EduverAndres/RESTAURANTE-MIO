'use client'

import { useMemo } from 'react'
import { toast } from 'sonner'
import { cartItemKey, type CartStoreRef } from '@/lib/cart'
import { useCartStore } from '@/stores/cart.store'
import type { ProductWithOptions } from '@/types/app'

/**
 * The one-tap add every product surface shares. A product with no option
 * groups goes straight into the cart as a plain line; one with options opens
 * the drawer, because there is genuinely something to choose.
 *
 * `inCart` is the quantity of that plain line — the product with no options
 * and no notes — so the caller can morph its "+" into a stepper in place. A
 * configured line lives under a different key and is edited in the cart.
 */
export function useQuickAdd({
  product,
  storeRef,
  storeOpen,
  onOpenDrawer,
}: {
  product: ProductWithOptions
  storeRef: CartStoreRef
  storeOpen: boolean
  onOpenDrawer: (product: ProductWithOptions) => void
}) {
  const add = useCartStore((state) => state.add)
  const setQuantity = useCartStore((state) => state.setQuantity)
  const items = useCartStore((state) => state.items)

  const hasOptions = product.product_options.length > 0
  const price = Number(product.price)

  const plainKey = useMemo(
    () =>
      cartItemKey({
        productId: product.id,
        name: product.name,
        unitPrice: price,
        imageUrl: product.image_url,
        options: [],
        optionValueIds: [],
        notes: '',
      }),
    [product.id, product.name, product.image_url, price],
  )
  const inCart = items.find((item) => item.key === plainKey)?.quantity ?? 0

  function addOne() {
    if (hasOptions) {
      onOpenDrawer(product)
      return
    }
    if (!storeOpen) {
      toast.error('Este restaurante está cerrado en este momento.')
      return
    }
    add(
      storeRef,
      {
        productId: product.id,
        name: product.name,
        unitPrice: price,
        imageUrl: product.image_url,
        options: [],
        optionValueIds: [],
        notes: '',
      },
      1,
    )
  }

  return {
    hasOptions,
    price,
    inCart,
    addOne,
    setPlainQuantity: (quantity: number) => setQuantity(plainKey, quantity),
  }
}
