'use client'

import {
  ChevronLeftIcon,
  ChevronRightIcon,
  Maximize2Icon,
  XIcon,
} from 'lucide-react'
import Image from 'next/image'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { cn } from '@/lib/utils'
import type { StoreThemeImage } from '@/types/app'

/**
 * Cell shapes, repeated every six photos on a dense grid: a large square, a
 * tall one, a wide one and three small ones. Dense packing fills the holes,
 * so any count from one to twelve lands as a composed spread.
 */
const CELL: readonly string[] = [
  'col-span-2 row-span-2',
  '',
  'row-span-2',
  '',
  'col-span-2',
  '',
]

/** Below this, a flick is a tap; above it, it turns the page. */
const SWIPE_DISTANCE = 48
/** px per ms: a quick flick turns the page however short it was. */
const SWIPE_VELOCITY = 0.11

interface GalleryGridProps {
  images: StoreThemeImage[]
  storeName: string
}

/**
 * The mosaic and its viewer. Each photo is a button that opens it full
 * screen; inside, the arrow keys, the two buttons and a horizontal swipe move
 * between photos. Moving between photos is instant — it is repeated, often by
 * keyboard, and an animation there only adds delay. Opening and closing are
 * the only transitions, and closing is quicker than opening.
 */
export function GalleryGrid({ images, storeName }: GalleryGridProps) {
  const [open, setOpen] = useState<number | null>(null)
  const swipe = useRef<{ x: number; t: number; id: number } | null>(null)
  const count = images.length
  const current = open === null ? null : images[open]

  function step(delta: number) {
    setOpen((index) =>
      index === null ? index : (index + delta + count) % count,
    )
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      step(1)
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      step(-1)
    }
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    // One finger only: a second touch mid-swipe must not make the photo jump.
    if (swipe.current || event.pointerType === 'mouse') return
    swipe.current = {
      x: event.clientX,
      t: event.timeStamp,
      id: event.pointerId,
    }
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    const start = swipe.current
    if (!start || start.id !== event.pointerId) return
    swipe.current = null
    const distance = event.clientX - start.x
    const velocity = Math.abs(distance) / Math.max(event.timeStamp - start.t, 1)
    if (Math.abs(distance) >= SWIPE_DISTANCE || velocity > SWIPE_VELOCITY) {
      if (distance !== 0) step(distance < 0 ? 1 : -1)
    }
  }

  return (
    <DialogPrimitive.Root
      open={open !== null}
      onOpenChange={(next) => {
        if (!next) setOpen(null)
      }}
    >
      <ul className="grid grid-flow-dense auto-rows-[9.5rem] grid-cols-2 gap-3 sm:auto-rows-[13rem] sm:gap-4 lg:auto-rows-[15rem] lg:grid-cols-4">
        {images.map((image, index) => (
          <li key={image.url} className={cn('min-w-0', CELL[index % 6])}>
            <button
              type="button"
              onClick={() => setOpen(index)}
              aria-label={
                image.alt
                  ? `Ampliar foto: ${image.alt}`
                  : `Ampliar foto ${index + 1} de ${count}`
              }
              className="group relative block size-full overflow-hidden rounded-[var(--store-image-radius)] bg-[rgb(var(--store-text-rgb)/0.06)] focus-visible:ring-2 focus-visible:ring-[var(--store-primary)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--store-background)] focus-visible:outline-none"
            >
              <Image
                src={image.url}
                alt={image.alt}
                fill
                sizes="(min-width: 1024px) 50vw, (min-width: 640px) 50vw, 100vw"
                className="store-zoom object-cover group-hover:scale-[1.04]"
              />
              <span
                aria-hidden="true"
                className="absolute inset-0 flex items-end justify-between gap-3 bg-gradient-to-t from-black/60 via-transparent to-transparent p-4 text-left text-sm text-white opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100"
              >
                <span className="line-clamp-2">{image.alt}</span>
                <Maximize2Icon className="size-4 shrink-0" />
              </span>
            </button>
          </li>
        ))}
      </ul>

      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="store-lightbox-overlay fixed inset-0 z-50 bg-black/92" />
        <DialogPrimitive.Content
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onPointerCancel={() => {
            swipe.current = null
          }}
          className="store-lightbox fixed inset-0 z-50 flex touch-pan-y flex-col items-center justify-center gap-4 p-4 text-white outline-none sm:p-8"
        >
          <DialogPrimitive.Title className="sr-only">
            Galería de {storeName}
          </DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">
            Usa las flechas del teclado o desliza para ver la foto anterior o la
            siguiente.
          </DialogPrimitive.Description>

          {current ? (
            <figure className="flex w-full max-w-6xl flex-1 flex-col items-center justify-center gap-4">
              <div className="relative h-[min(78svh,56rem)] w-full">
                <Image
                  key={current.url}
                  src={current.url}
                  alt={current.alt}
                  fill
                  sizes="100vw"
                  className="object-contain"
                />
              </div>
              <figcaption className="flex w-full items-center justify-between gap-4 text-sm text-white/80">
                <span className="line-clamp-2">{current.alt}</span>
                <span className="shrink-0 tabular-nums" aria-live="polite">
                  {(open ?? 0) + 1} / {count}
                </span>
              </figcaption>
            </figure>
          ) : null}

          {count > 1 ? (
            <>
              <button
                type="button"
                onClick={() => step(-1)}
                aria-label="Foto anterior"
                className="absolute top-1/2 left-3 flex size-12 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 transition-[background-color,scale] duration-150 hover:bg-white/20 active:scale-95 sm:left-6"
              >
                <ChevronLeftIcon aria-hidden="true" className="size-6" />
              </button>
              <button
                type="button"
                onClick={() => step(1)}
                aria-label="Foto siguiente"
                className="absolute top-1/2 right-3 flex size-12 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 transition-[background-color,scale] duration-150 hover:bg-white/20 active:scale-95 sm:right-6"
              >
                <ChevronRightIcon aria-hidden="true" className="size-6" />
              </button>
            </>
          ) : null}

          <DialogPrimitive.Close
            aria-label="Cerrar la galería"
            className="absolute top-3 right-3 flex size-12 items-center justify-center rounded-full bg-white/10 transition-[background-color,scale] duration-150 hover:bg-white/20 active:scale-95 sm:top-6 sm:right-6"
          >
            <XIcon aria-hidden="true" className="size-6" />
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
