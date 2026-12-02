import 'server-only'

import {
  COURIER_DOCUMENTS_BUCKET,
  COURIER_DOCUMENT_COLUMNS,
  COURIER_DOCUMENT_KINDS,
  DOCUMENT_LINK_SECONDS,
  type CourierDocumentKind,
} from '@/lib/couriers/documents'
import type { CourierProfileFacts } from '@/lib/couriers/profile'
import { logger } from '@/lib/log/logger'
import type { CourierStatus, VehicleType } from '@/lib/couriers/vocabulary'
import type { createClient } from '@/lib/supabase/server'
import { throwOnQueryError } from '@/lib/supabase/query-error'
import type { CourierProfileRow } from '@/types/app'

type Client = Awaited<ReturnType<typeof createClient>>

export type CourierProfile = CourierProfileFacts &
  Pick<
    CourierProfileRow,
    | 'zone'
    | 'status_note'
    | 'submitted_at'
    | 'approved_at'
    | 'id_document_path'
    | 'license_document_path'
    | 'soat_document_path'
  >

/** Narrows the text columns the database checks into their vocabularies. */
export function toCourierProfile(row: CourierProfileRow): CourierProfile {
  return {
    status: row.status as CourierStatus,
    vehicle_type: row.vehicle_type as VehicleType | null,
    plate: row.plate,
    document_number: row.document_number,
    city: row.city,
    zone: row.zone,
    license_expires_on: row.license_expires_on,
    soat_expires_on: row.soat_expires_on,
    status_note: row.status_note,
    submitted_at: row.submitted_at,
    approved_at: row.approved_at,
    id_document_path: row.id_document_path,
    license_document_path: row.license_document_path,
    soat_document_path: row.soat_document_path,
  }
}

type DocumentLinks = Partial<Record<CourierDocumentKind, string>>

/**
 * Short-lived links to the documents on a profile, for whoever may read
 * them: the courier through their session (storage policy on their own
 * folder) or an admin through the service role. A file that cannot be
 * signed is simply left out.
 */
export async function documentLinks(
  storage: Client['storage'],
  profile: Pick<
    CourierProfile,
    'id_document_path' | 'license_document_path' | 'soat_document_path'
  >,
): Promise<DocumentLinks> {
  const links: DocumentLinks = {}
  await Promise.all(
    COURIER_DOCUMENT_KINDS.map(async (kind) => {
      const path = profile[COURIER_DOCUMENT_COLUMNS[kind]]
      if (!path) return
      const { data, error } = await storage
        .from(COURIER_DOCUMENTS_BUCKET)
        .createSignedUrl(path, DOCUMENT_LINK_SECONDS)
      if (error || !data?.signedUrl) {
        logger.warn('courier.documents.sign_failed', { kind }, error)
        return
      }
      links[kind] = data.signedUrl
    }),
  )
  return links
}

/** The signed-in courier's own profile, read under RLS; null before the first save. */
export async function fetchOwnCourierProfile(
  supabase: Client,
  userId: string,
): Promise<CourierProfile | null> {
  const { data, error } = await supabase
    .from('courier_profiles')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle()
  throwOnQueryError(error, 'own courier profile')
  return data ? toCourierProfile(data) : null
}
