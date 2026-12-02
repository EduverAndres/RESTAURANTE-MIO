// A courier's identity and road documents, as files. Pure.
//
// The files live in the private `courier-documents` bucket
// (20261202000400_settlement_documents_and_hardening.sql), in the courier's
// own folder; the profile keeps one path per document. Only the courier and
// the admins can read them, and the admin opens each through a short-lived
// signed URL — never a public link.

import { MOTORIZED_VEHICLES, type VehicleType } from '@/lib/couriers/vocabulary'

export const COURIER_DOCUMENTS_BUCKET = 'courier-documents'

export const COURIER_DOCUMENT_KINDS = ['id', 'license', 'soat'] as const
export type CourierDocumentKind = (typeof COURIER_DOCUMENT_KINDS)[number]

export const COURIER_DOCUMENT_LABELS: Record<CourierDocumentKind, string> = {
  id: 'Documento de identidad',
  license: 'Licencia de conducción',
  soat: 'SOAT',
}

export const COURIER_DOCUMENT_HINTS: Record<CourierDocumentKind, string> = {
  id: 'Foto legible de tu cédula por ambos lados, o un PDF.',
  license: 'La licencia vigente para el vehículo que usas.',
  soat: 'La póliza vigente del vehículo de la placa registrada.',
}

/** The profile column that keeps each document's path. */
export const COURIER_DOCUMENT_COLUMNS = {
  id: 'id_document_path',
  license: 'license_document_path',
  soat: 'soat_document_path',
} as const satisfies Record<CourierDocumentKind, string>

/** Same limits as the bucket: 5 MB, photos or a PDF. */
export const COURIER_DOCUMENT_MAX_BYTES = 5 * 1024 * 1024
export const COURIER_DOCUMENT_TYPES: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
}

/** How long an admin's link to a document stays valid, in seconds. */
export const DOCUMENT_LINK_SECONDS = 5 * 60

export function isCourierDocumentKind(
  value: unknown,
): value is CourierDocumentKind {
  return (
    typeof value === 'string' &&
    (COURIER_DOCUMENT_KINDS as readonly string[]).includes(value)
  )
}

/**
 * The documents a courier must have on file: their identity always, and
 * the licence and SOAT only for a motorcycle or a car — a courier on a
 * bicycle or on foot has neither.
 */
export function requiredDocuments(
  vehicle: VehicleType | null,
): CourierDocumentKind[] {
  return vehicle && MOTORIZED_VEHICLES.includes(vehicle)
    ? ['id', 'license', 'soat']
    : ['id']
}

export type DocumentFileCheck =
  { ok: true; extension: string } | { ok: false; error: string }

export function checkDocumentFile(file: {
  type: string
  size: number
}): DocumentFileCheck {
  const extension = COURIER_DOCUMENT_TYPES[file.type]
  if (!extension)
    return { ok: false, error: 'Sube una foto (JPG, PNG o WebP) o un PDF.' }
  if (file.size === 0) return { ok: false, error: 'El archivo está vacío.' }
  if (file.size > COURIER_DOCUMENT_MAX_BYTES)
    return { ok: false, error: 'El archivo no puede superar 5 MB.' }
  return { ok: true, extension }
}

/**
 * `<user_id>/<kind>-<timestamp>.<ext>`: the folder is what the storage
 * policies check, the timestamp keeps every upload (a renewed SOAT does not
 * overwrite the previous one, which an admin may still need).
 */
export function documentObjectPath(
  userId: string,
  kind: CourierDocumentKind,
  extension: string,
  timestamp: number,
): string {
  return `${userId}/${kind}-${timestamp}.${extension}`
}

/** Which required documents are still missing from a profile. */
export function missingDocuments(profile: {
  vehicle_type: VehicleType | null
  id_document_path: string | null
  license_document_path: string | null
  soat_document_path: string | null
}): CourierDocumentKind[] {
  return requiredDocuments(profile.vehicle_type).filter(
    (kind) => !profile[COURIER_DOCUMENT_COLUMNS[kind]],
  )
}
