'use client'

import { ArrowUpRightIcon, PlusIcon } from 'lucide-react'
import { Reveal } from '@/components/motion/reveal'
import { DishRatingBadge } from '@/components/store/dish-rating-badge'
import { QuantityStepper } from '@/components/store/quantity-stepper'
import { StoreImage } from '@/components/store/store-image'
import { useQuickAdd } from '@/components/store/use-quick-add'
import type { CartStoreRef } from '@/lib/cart'
import { formatCOP } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { ProductWithOptions, StoreTheme } from '@/types/app'

interface SignatureDishProps {
  product: ProductWithOptions
  index: number
  theme: StoreTheme
  storeRef: CartStoreRef
  storeOpen: boolean
  onOpenDrawer: (product: ProductWithOptions) => void
}

/**
 * One plate the house is known for: a large photograph and, beside it, the
 * number, the name in the display face, the description at reading size, the
 * price and the same one-tap add as every product card. Rows alternate sides
 * on a wide screen so a list of four reads as a sequence, not a grid.
 */
function SignatureDish({
  product,
  index,
  theme,
  storeRef,
  storeOpen,
  onOpenDrawer,
}: SignatureDishProps) {
  const { hasOptions, price, inCart, addOne, setPlainQuantity } = useQuickAdd({
    product,
    storeRef,
    storeOpen,
    onOpenDrawer,
  })
  const flipped = index % 2 === 1
  const number = String(index + 1).padStart(2, '0')

  return (
    <li className="grid items-center gap-8 lg:grid-cols-12 lg:gap-16">
      <Reveal
        className={cn(
          'min-w-0 lg:col-span-7',
          flipped && 'lg:order-2 lg:col-start-6',
        )}
      >
        <button
          type="button"
          onClick={() => onOpenDrawer(product)}
          aria-haspopup="dialog"
          aria-label={`Ver ${product.name}`}
          className="group relative block aspect-[4/3] w-full overflow-hidden rounded-[var(--store-image-radius)] bg-[rgb(var(--store-text-rgb)/0.06)] focus-visible:ring-2 focus-visible:ring-[var(--store-primary)] focus-visible:ring-offset-4 focus-visible:ring-offset-[var(--store-background)] focus-visible:outline-none lg:aspect-[5/4]"
        >
          <StoreImage
            src={product.image_url}
            alt={product.name}
            seed={product.id}
            color={theme.primary}
            label={product.name}
            sizes="(min-width: 1024px) 58vw, 100vw"
            className="store-zoom group-hover:scale-[1.04]"
          />
          <span
            aria-hidden="true"
            className="absolute right-4 bottom-4 flex size-11 items-center justify-center rounded-full bg-black/45 text-white opacity-0 backdrop-blur-sm transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100"
          >
            <ArrowUpRightIcon className="size-5" />
          </span>
        </button>
      </Reveal>

      <Reveal
        className={cn(
          'min-w-0 space-y-5 lg:col-span-5',
          flipped && 'lg:order-1 lg:col-start-1',
        )}
      >
        <p
          aria-hidden="true"
          className="store-heading text-5xl leading-none text-[var(--store-primary-ink)] tabular-nums"
        >
          {number}
        </p>
        <h3 className="store-heading text-[clamp(1.75rem,1.2rem+1.8vw,2.75rem)] leading-[1.05] text-balance text-[var(--store-text)]">
          {product.name}
        </h3>
        <DishRatingBadge
          average={product.rating_avg}
          count={product.rating_count}
        />
        {product.description ? (
          <p className="text-lead max-w-md text-pretty text-[rgb(var(--store-text-rgb)/0.72)]">
            {product.description}
          </p>
        ) : null}
        {product.tags && product.tags.length > 0 ? (
          <ul className="flex flex-wrap gap-2" aria-label="Etiquetas">
            {product.tags.slice(0, 3).map((tag) => (
              <li
                key={tag}
                className="rounded-pill border border-[rgb(var(--store-text-rgb)/0.16)] px-3 py-1 text-xs font-medium tracking-wide text-[rgb(var(--store-text-rgb)/0.75)] first-letter:uppercase"
              >
                {tag}
              </li>
            ))}
          </ul>
        ) : null}

        <div className="store-rule flex flex-wrap items-center justify-between gap-4 border-t pt-5">
          <p className="store-heading text-3xl text-[var(--store-primary)] tabular-nums">
            {formatCOP(price)}
          </p>
          {inCart > 0 && !hasOptions ? (
            <QuantityStepper
              quantity={inCart}
              itemLabel={product.name}
              size="lg"
              onDecrement={() => setPlainQuantity(inCart - 1)}
              onIncrement={() => setPlainQuantity(inCart + 1)}
            />
          ) : (
            <button
              type="button"
              onClick={addOne}
              aria-haspopup={hasOptions ? 'dialog' : undefined}
              aria-label={
                hasOptions
                  ? `Elegir opciones de ${product.name}`
                  : `Agregar ${product.name} al carrito`
              }
              data-table-primary=""
              className="store-btn h-12 px-6 text-[0.8125rem] tracking-[0.12em] uppercase"
            >
              <PlusIcon aria-hidden="true" className="size-4" />
              {hasOptions ? 'Elegir' : 'Agregar'}
            </button>
          )}
        </div>
      </Reveal>
    </li>
  )
}

interface SignatureListProps {
  products: ProductWithOptions[]
  theme: StoreTheme
  storeRef: CartStoreRef
  storeOpen: boolean
  onOpenDrawer: (product: ProductWithOptions) => void
}

export function SignatureList({ products, ...rest }: SignatureListProps) {
  return (
    <ol className="space-y-20 lg:space-y-28">
      {products.map((product, index) => (
        <SignatureDish
          key={product.id}
          product={product}
          index={index}
          {...rest}
        />
      ))}
    </ol>
  )
}
