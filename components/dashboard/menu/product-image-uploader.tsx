'use client'

import {
  ImageIcon,
  LoaderCircleIcon,
  Trash2Icon,
  UploadIcon,
} from 'lucide-react'
import Image from 'next/image'
import { useEffect, useRef, useState, useTransition } from 'react'
import { toast } from 'sonner'
import {
  removeProductImage,
  uploadProductImage,
} from '@/app/dashboard/menu/actions'
import { shrinkToLimit } from '@/components/dashboard/theme/image-canvas'
import { Button } from '@/components/ui/button'
import { ACCEPTED_IMAGE_TYPES, validateImageFile } from '@/lib/uploads/image'

interface ProductImageUploaderProps {
  storeId: string
  /** Null while the product has not been created yet. */
  productId: string | null
  currentUrl: string | null
  /** The stored photo changed or was removed. */
  onUploaded?: () => void
  /** The photo to send once the product exists, or null when taken off. */
  onPick: (file: File | null) => void
  /** True while a photo is being shrunk; the form must not be sent yet. */
  onPreparing: (preparing: boolean) => void
  /** The photo a new product was created without, offered again. */
  failedPhoto?: File | null
}

const OFFLINE =
  'No pudimos guardar la foto. Revisa tu conexión e inténtalo de nuevo.'

/** Square preview + file input; uploads to `product-images/${storeId}/…`. */
export function ProductImageUploader({
  storeId,
  productId,
  currentUrl,
  onUploaded,
  onPick,
  onPreparing,
  failedPhoto,
}: ProductImageUploaderProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [url, setUrl] = useState(currentUrl)
  const [retryPhoto, setRetryPhoto] = useState(failedPhoto)
  const [pending, startTransition] = useTransition()

  // Free the local preview when another photo replaces it or the sheet closes.
  useEffect(() => {
    if (!url?.startsWith('blob:')) return
    return () => URL.revokeObjectURL(url)
  }, [url])

  async function handleFile(picked: File | undefined) {
    if (!picked) return
    onPreparing(true)
    const file = await shrinkToLimit(picked).catch(() => picked)
    onPreparing(false)
    // Closed meanwhile: the photo must not land on the next new product.
    if (!productId && !inputRef.current) return
    const valid = validateImageFile(file)
    if (!valid.ok) {
      toast.error(valid.error)
      return
    }
    if (!productId) {
      setUrl(URL.createObjectURL(file))
      onPick(file)
      return
    }
    const formData = new FormData()
    formData.set('storeId', storeId)
    formData.set('productId', productId)
    formData.set('file', file)
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof uploadProductImage>>
      try {
        result = await uploadProductImage(formData)
      } catch {
        // A thrown action (connection lost, or a proxy rejecting the body as
        // too large before it reaches Next) would otherwise take the whole
        // page down to the error screen.
        toast.error(OFFLINE)
        return
      }
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      setUrl(result.url)
      setRetryPhoto(null)
      onUploaded?.()
      toast.success('Foto actualizada.')
    })
  }

  function remove() {
    if (!productId) {
      setUrl(null)
      onPick(null)
      return
    }
    if (!window.confirm('¿Quitar la foto? Desaparece del menú de inmediato.'))
      return
    startTransition(async () => {
      const result = await removeProductImage(storeId, productId).catch(
        () => ({ ok: false, error: OFFLINE }) as const,
      )
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      setUrl(null)
      onUploaded?.()
      toast.success('Foto quitada.')
    })
  }

  return (
    <div className="flex items-start gap-4">
      <div className="rounded-card bg-muted/50 ring-foreground/10 relative size-28 shrink-0 overflow-hidden ring-1">
        {url ? (
          <Image
            src={url}
            // Decorative: a preview of the control's current value, named by
            // the field beside it. Matches product-list.tsx.
            alt=""
            fill
            sizes="112px"
            // A local preview is not on any server for Next to optimise.
            unoptimized={url.startsWith('blob:')}
            className="object-cover"
          />
        ) : (
          <div className="text-muted-foreground flex h-full w-full items-center justify-center">
            <ImageIcon aria-hidden="true" className="size-7" />
          </div>
        )}
        {pending ? (
          <div className="bg-background/70 absolute inset-0 flex items-center justify-center">
            <LoaderCircleIcon aria-hidden="true" className="animate-spin" />
          </div>
        ) : null}
      </div>
      <div className="space-y-2">
        <input
          ref={inputRef}
          id="product-image"
          type="file"
          accept={ACCEPTED_IMAGE_TYPES.join(',')}
          className="sr-only"
          onChange={(event) => {
            void handleFile(event.target.files?.[0])
            event.target.value = ''
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            className="rounded-pill h-11"
            disabled={pending}
            onClick={() => inputRef.current?.click()}
          >
            <UploadIcon aria-hidden="true" />
            {url ? 'Cambiar foto' : 'Subir foto'}
          </Button>
          {url ? (
            <Button
              type="button"
              variant="ghost"
              className="rounded-pill h-11"
              disabled={pending}
              onClick={remove}
            >
              <Trash2Icon aria-hidden="true" />
              Quitar foto
            </Button>
          ) : null}
        </div>
        {retryPhoto && !url ? (
          <div role="alert" className="space-y-2 text-sm">
            <p>El producto quedó creado, pero falta su foto.</p>
            <Button
              type="button"
              className="rounded-pill h-11"
              disabled={pending}
              onClick={() => void handleFile(retryPhoto)}
            >
              Reintentar con la misma foto
            </Button>
          </div>
        ) : null}
        <p className="text-muted-foreground text-xs">
          Cuadrada o 4:3. PNG, JPG o WebP. Si pesa mucho, la reducimos.
        </p>
      </div>
    </div>
  )
}
