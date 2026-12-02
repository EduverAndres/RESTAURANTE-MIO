// @vitest-environment node
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  COURIER_DOCUMENTS_BUCKET,
  COURIER_DOCUMENT_COLUMNS,
  checkDocumentFile,
  documentObjectPath,
  isCourierDocumentKind,
  missingDocuments,
  requiredDocuments,
} from '@/lib/couriers/documents'

const USER = '10000000-0000-4000-8000-000000000031'

describe('requiredDocuments', () => {
  it('asks a motorised courier for identity, licence and SOAT', () => {
    expect(requiredDocuments('motorcycle')).toEqual(['id', 'license', 'soat'])
    expect(requiredDocuments('car')).toEqual(['id', 'license', 'soat'])
  })

  it('asks a courier on a bicycle or on foot only for identity', () => {
    expect(requiredDocuments('bicycle')).toEqual(['id'])
    expect(requiredDocuments('on_foot')).toEqual(['id'])
    expect(requiredDocuments(null)).toEqual(['id'])
  })
})

describe('missingDocuments', () => {
  const none = {
    id_document_path: null,
    license_document_path: null,
    soat_document_path: null,
  }

  it('lists what a profile still has to upload', () => {
    expect(missingDocuments({ vehicle_type: 'motorcycle', ...none })).toEqual([
      'id',
      'license',
      'soat',
    ])
    expect(
      missingDocuments({
        vehicle_type: 'motorcycle',
        ...none,
        id_document_path: `${USER}/id-1.jpg`,
        soat_document_path: `${USER}/soat-1.pdf`,
      }),
    ).toEqual(['license'])
    expect(
      missingDocuments({
        vehicle_type: 'bicycle',
        ...none,
        id_document_path: `${USER}/id-1.jpg`,
      }),
    ).toEqual([])
  })
})

describe('checkDocumentFile', () => {
  it('accepts photos and PDFs up to 5 MB', () => {
    expect(checkDocumentFile({ type: 'image/jpeg', size: 1000 })).toEqual({
      ok: true,
      extension: 'jpg',
    })
    expect(checkDocumentFile({ type: 'application/pdf', size: 1000 })).toEqual({
      ok: true,
      extension: 'pdf',
    })
  })

  it('refuses other types, empty files and files over 5 MB', () => {
    expect(checkDocumentFile({ type: 'image/gif', size: 1000 }).ok).toBe(false)
    expect(checkDocumentFile({ type: 'text/html', size: 1000 }).ok).toBe(false)
    expect(checkDocumentFile({ type: 'image/png', size: 0 }).ok).toBe(false)
    expect(
      checkDocumentFile({ type: 'image/png', size: 5 * 1024 * 1024 + 1 }).ok,
    ).toBe(false)
  })
})

describe('documentObjectPath', () => {
  it('keeps every upload in the courier folder, the one the policies check', () => {
    expect(documentObjectPath(USER, 'soat', 'pdf', 1700000000000)).toBe(
      `${USER}/soat-1700000000000.pdf`,
    )
  })

  it('knows its kinds and their columns', () => {
    expect(isCourierDocumentKind('license')).toBe(true)
    expect(isCourierDocumentKind('passport')).toBe(false)
    expect(COURIER_DOCUMENT_COLUMNS).toEqual({
      id: 'id_document_path',
      license: 'license_document_path',
      soat: 'soat_document_path',
    })
  })
})

describe('the documents migration', () => {
  const sql = readFileSync(
    fileURLToPath(
      new URL(
        '../supabase/migrations/20261202000400_settlement_documents_and_hardening.sql',
        import.meta.url,
      ),
    ),
    'utf8',
  ).replace(/\r\n/g, '\n')

  it('creates the bucket private, with the same limits as the app', () => {
    expect(sql).toContain(
      `'${COURIER_DOCUMENTS_BUCKET}',\n  false,\n  5242880,`,
    )
    expect(sql).toContain(
      "array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']",
    )
    expect(sql).not.toMatch(/courier-documents[^;]*to anon/)
  })

  it('lets a courier write and read only their own folder, and admins read', () => {
    expect(sql).toContain(
      'create policy "courier documents: courier uploads into own folder"',
    )
    expect(sql).toMatch(
      /\(storage\.foldername\(name\)\)\[1\] = auth\.uid\(\)::text\n {4}and public\.user_role_of\(auth\.uid\(\)\) = 'courier'/,
    )
    expect(sql).toContain('create policy "courier documents: admin reads all"')
    // Nobody updates or deletes a document through the API.
    expect(sql).not.toMatch(
      /courier documents[^"]*"\n {2}on storage\.objects for (update|delete)/,
    )
  })

  it('keeps each stored path inside the courier folder', () => {
    expect(sql).toContain(
      "(id_document_path is null or id_document_path like user_id::text || '/%')",
    )
  })
})
