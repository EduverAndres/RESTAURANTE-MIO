'use client'

import { ArrowDownIcon, ArrowUpIcon, Trash2Icon } from 'lucide-react'
import { TextField } from './editor-primitives'
import { ImageField } from './image-field'
import { Button } from '@/components/ui/button'
import type { StoreAssetKind } from '@/lib/validations/store'
import type { StoreThemeImage } from '@/types/app'

interface ImageListFieldProps {
  label: string
  hint?: string
  storeId: string
  kind: Extract<StoreAssetKind, 'experience' | 'gallery'>
  value: StoreThemeImage[]
  max: number
  /** Width / height of the crop box for every photo in the list. */
  aspect: number
  onChange: (value: StoreThemeImage[]) => void
}

function move<T>(list: readonly T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return [...list]
  const next = [...list]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}

/**
 * A short ordered list of photos for a storefront band. Each one is cropped
 * and uploaded through the same `ImageField` as the cover, carries the text
 * a screen reader announces, and can be moved or removed with plain buttons
 * — no drag needed. The last slot adds a photo until the list is full.
 */
export function ImageListField({
  label,
  hint,
  storeId,
  kind,
  value,
  max,
  aspect,
  onChange,
}: ImageListFieldProps) {
  const full = value.length >= max

  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-sm leading-none font-medium">{label}</p>
        <p className="text-muted-foreground text-xs tabular-nums">
          {value.length}/{max}
        </p>
      </div>
      {hint ? <p className="text-muted-foreground text-xs">{hint}</p> : null}

      {value.length > 0 ? (
        <ol className="space-y-4">
          {value.map((image, index) => (
            <li
              key={image.url}
              className="border-border space-y-3 rounded-[var(--radius-md)] border p-3"
            >
              <ImageField
                label={`Foto ${index + 1}`}
                storeId={storeId}
                kind={kind}
                value={image.url}
                aspect={aspect}
                onChange={(url) =>
                  onChange(
                    url
                      ? value.map((item, i) =>
                          i === index ? { ...item, url } : item,
                        )
                      : value.filter((_, i) => i !== index),
                  )
                }
              />
              <TextField
                label="Qué se ve en la foto"
                hint="Lo leen quienes usan lector de pantalla. Ej.: Terraza con luces cálidas al atardecer."
                value={image.alt}
                maxLength={120}
                onChange={(alt) =>
                  onChange(
                    value.map((item, i) =>
                      i === index ? { ...item, alt } : item,
                    ),
                  )
                }
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  className="rounded-pill"
                  disabled={index === 0}
                  onClick={() => onChange(move(value, index, index - 1))}
                  aria-label={`Subir la foto ${index + 1}`}
                >
                  <ArrowUpIcon aria-hidden />
                  Subir
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  className="rounded-pill"
                  disabled={index === value.length - 1}
                  onClick={() => onChange(move(value, index, index + 1))}
                  aria-label={`Bajar la foto ${index + 1}`}
                >
                  <ArrowDownIcon aria-hidden />
                  Bajar
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="lg"
                  className="rounded-pill"
                  onClick={() => onChange(value.filter((_, i) => i !== index))}
                  aria-label={`Quitar la foto ${index + 1}`}
                >
                  <Trash2Icon aria-hidden />
                  Quitar
                </Button>
              </div>
            </li>
          ))}
        </ol>
      ) : null}

      {full ? (
        <p className="text-muted-foreground text-xs">
          Llegaste al máximo de {max} fotos. Quita una para agregar otra.
        </p>
      ) : (
        <ImageField
          label="Agregar foto"
          storeId={storeId}
          kind={kind}
          value={null}
          aspect={aspect}
          onChange={(url) => {
            if (url && !value.some((item) => item.url === url))
              onChange([...value, { url, alt: '' }])
          }}
        />
      )}
    </div>
  )
}
