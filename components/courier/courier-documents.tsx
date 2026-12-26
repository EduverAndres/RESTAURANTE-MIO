'use client'

import {
  CheckCircle2Icon,
  CircleAlertIcon,
  ExternalLinkIcon,
  LoaderCircleIcon,
  UploadIcon,
} from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useRef, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { uploadCourierDocument } from '@/app/courier/actions'
import { Button } from '@/components/ui/button'
import {
  COURIER_DOCUMENT_HINTS,
  COURIER_DOCUMENT_LABELS,
  COURIER_DOCUMENT_TYPES,
  checkDocumentFile,
  type CourierDocumentKind,
} from '@/lib/couriers/documents'
import { orUnconfirmed, refreshWhenReachable } from '@/lib/unconfirmed'
import { cn } from '@/lib/utils'

interface CourierDocumentsProps {
  /** The documents this courier must have, in order (by vehicle). */
  required: CourierDocumentKind[]
  /** Which of them are on file. */
  uploaded: Partial<Record<CourierDocumentKind, boolean>>
  /** Short-lived links to open what is on file. */
  links: Partial<Record<CourierDocumentKind, string>>
  /** No profile saved yet: documents hang from the profile. */
  disabled?: boolean
}

const ACCEPT = Object.keys(COURIER_DOCUMENT_TYPES).join(',')

function DocumentRow({
  kind,
  uploaded,
  link,
  disabled,
}: {
  kind: CourierDocumentKind
  uploaded: boolean
  link?: string
  disabled?: boolean
}) {
  const router = useRouter()
  const inputRef = useRef<HTMLInputElement>(null)
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const errorId = `document-${kind}-error`

  function upload(file: File) {
    const check = checkDocumentFile(file)
    if (!check.ok) {
      setError(check.error)
      return
    }
    setError(null)
    const body = new FormData()
    body.set('kind', kind)
    body.set('file', file)
    startTransition(async () => {
      const result = await orUnconfirmed(uploadCourierDocument(body))
      if (!result.ok) {
        setError(result.error)
        void refreshWhenReachable(() => router.refresh())
        return
      }
      toast.success(`${COURIER_DOCUMENT_LABELS[kind]} subido.`)
      router.refresh()
    })
  }

  return (
    <li className="border-border flex flex-col gap-3 border-b py-4 last:border-0 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 space-y-0.5">
        <p className="flex items-center gap-2 text-sm font-semibold">
          {uploaded ? (
            <CheckCircle2Icon
              aria-hidden="true"
              className="text-success size-4 shrink-0"
            />
          ) : (
            <CircleAlertIcon
              aria-hidden="true"
              className="text-accent-strong size-4 shrink-0"
            />
          )}
          {COURIER_DOCUMENT_LABELS[kind]}
          <span className="sr-only">
            {uploaded ? ': en el expediente' : ': falta'}
          </span>
        </p>
        <p className="text-muted-foreground text-xs">
          {COURIER_DOCUMENT_HINTS[kind]}
        </p>
        {error ? (
          <p id={errorId} role="alert" className="text-destructive text-xs">
            {error}
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {link ? (
          <Button asChild variant="ghost" size="lg" className="rounded-pill">
            <a href={link} target="_blank" rel="noopener noreferrer">
              <ExternalLinkIcon aria-hidden="true" />
              Ver
            </a>
          </Button>
        ) : null}
        <Button
          type="button"
          variant={uploaded ? 'outline' : 'default'}
          size="lg"
          className={cn('rounded-pill', !uploaded && 'min-w-28')}
          disabled={disabled || pending}
          aria-describedby={error ? errorId : undefined}
          onClick={() => inputRef.current?.click()}
        >
          {pending ? (
            <LoaderCircleIcon aria-hidden="true" className="animate-spin" />
          ) : (
            <UploadIcon aria-hidden="true" />
          )}
          {uploaded ? 'Reemplazar' : 'Subir'}
        </Button>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          className="sr-only"
          tabIndex={-1}
          aria-label={`Seleccionar ${COURIER_DOCUMENT_LABELS[kind].toLowerCase()}`}
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) upload(file)
          }}
        />
      </div>
    </li>
  )
}

/**
 * The courier's documents on file. Each one goes to a private folder only
 * they and the Cerquita team can open; replacing one an admin already
 * verified sends the profile back to review.
 */
export function CourierDocuments({
  required,
  uploaded,
  links,
  disabled = false,
}: CourierDocumentsProps) {
  const missing = required.filter((kind) => !uploaded[kind]).length
  return (
    <div className="space-y-2">
      <div className="space-y-1">
        <h2 className="font-display text-xl font-semibold">Documentos</h2>
        <p className="text-muted-foreground text-sm text-pretty">
          {disabled
            ? 'Guarda primero tus datos; después podrás subir tus documentos.'
            : missing > 0
              ? `Te falta subir ${missing} ${missing === 1 ? 'documento' : 'documentos'}. Solo los ve el equipo de Cerquita.`
              : 'Tus documentos están en el expediente. Solo los ve el equipo de Cerquita.'}
        </p>
      </div>
      <ul>
        {required.map((kind) => (
          <DocumentRow
            key={kind}
            kind={kind}
            uploaded={Boolean(uploaded[kind])}
            link={links[kind]}
            disabled={disabled}
          />
        ))}
      </ul>
    </div>
  )
}
