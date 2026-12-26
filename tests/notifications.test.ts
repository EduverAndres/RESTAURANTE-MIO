// @vitest-environment node
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { formatCOP } from '@/lib/format'
import {
  adRequestedNotification,
  adStatusNotification,
  companyRegisteredNotification,
  courierSubmittedNotification,
  fromPush,
  payoutNotification,
  storeRegisteredNotification,
  weeklyCloseNotification,
} from '@/lib/notifications/messages'
import {
  isInAppPath,
  relativeTimeLabel,
  unreadBadge,
} from '@/lib/notifications/time'
import { NOTIFICATION_KINDS } from '@/lib/notifications/vocabulary'
import { sqlValueList } from '@/lib/refunds/vocabulary'

vi.mock('server-only', () => ({}))

describe('notification messages', () => {
  it('sends admins to the page where they decide', () => {
    expect(
      adRequestedNotification({
        storeName: 'La Parrilla',
        placement: 'la página principal',
        dates: '1 al 7 de dic',
      }),
    ).toMatchObject({ kind: 'ad_requested', url: '/admin/publicidad' })
    expect(companyRegisteredNotification({ companyName: 'Acme' }).url).toBe(
      '/admin/companies',
    )
    expect(
      courierSubmittedNotification({ courierName: 'Jhon', again: false }).url,
    ).toBe('/admin/domiciliarios')
    expect(storeRegisteredNotification({ storeName: 'Sushi' }).url).toBe(
      '/admin/stores',
    )
  })

  it('tells a courier who changed papers apart from a new one', () => {
    expect(
      courierSubmittedNotification({ courierName: 'Jhon', again: true }).title,
    ).toMatch(/actualizó/)
  })

  // The merchant acts on these words: each must be true for who owes whom,
  // and only a paid payout may say that money moved.
  const payout = (stage: 'generated' | 'paid', net: number) =>
    payoutNotification({ stage, periodLabel: '17–23 nov', net })

  it('promises, not claims, the transfer of a payout just created', () => {
    const { body } = payout('generated', 120_000)
    expect(body).toMatch(/^Cerquita te debe/)
    expect(body).toContain(formatCOP(120_000))
    expect(body).not.toMatch(/transferimos|pagamos/i)
  })

  it('says a created debt is a balance with Cerquita', () => {
    const { body } = payout('generated', -8_000)
    expect(body).toMatch(/tu saldo por pagar a Cerquita es de/)
    expect(body).toContain(formatCOP(8_000))
    expect(body).not.toMatch(/transfer|te debe/i)
  })

  it('says the money moved only when a payout in favour was paid', () => {
    expect(payout('paid', 120_000).body).toBe(
      `Te pagamos ${formatCOP(120_000)} del periodo 17–23 nov.`,
    )
  })

  it('never says we transferred a debt the store settled', () => {
    const { title, body } = payout('paid', -8_000)
    expect(title).toMatch(/tu saldo/)
    expect(body).toMatch(/lo que debías a Cerquita/)
    expect(body).toContain(formatCOP(8_000))
    expect(body).not.toMatch(/transfer|te pagamos/i)
  })

  it('says a payout in zero moves nothing', () => {
    for (const stage of ['generated', 'paid'] as const) {
      expect(payout(stage, 0).body).toMatch(/cerró en cero/)
    }
  })

  it('fits the inbox even when everything in the close went wrong', () => {
    // The table refuses a body over 400 characters: the report would be lost.
    const { body } = weeklyCloseNotification({
      stores: 1200,
      owedToStores: 999_999_999,
      owedByStores: 999_999_999,
      closeFailed: true,
      noticesPending: true,
      emailsFailed: 1200,
    })
    expect(body.length).toBeLessThanOrEqual(400)
  })

  it('says what a paused campaign costs', () => {
    expect(
      adStatusNotification({ change: 'paused', placement: 'Inicio' }).body,
    ).toMatch(/no se muestra ni se cobra/)
  })

  it('wraps an existing push without changing its words', () => {
    expect(
      fromPush('reservation_new', {
        title: 'Nueva reserva',
        body: 'Hoy',
        url: '/dashboard/reservas',
        tag: 'new-reservation',
      }),
    ).toEqual({
      kind: 'reservation_new',
      title: 'Nueva reserva',
      body: 'Hoy',
      url: '/dashboard/reservas',
      tag: 'new-reservation',
    })
  })

  it('keeps every title within what the table accepts', () => {
    const samples = [
      adRequestedNotification({
        storeName: 'x'.repeat(80),
        placement: 'p',
        dates: 'd',
      }),
      companyRegisteredNotification({ companyName: 'x'.repeat(150) }),
    ]
    for (const sample of samples) {
      expect(sample.title.length).toBeLessThanOrEqual(120)
      expect(sample.url.startsWith('/')).toBe(true)
    }
  })
})

describe('bell labels', () => {
  const now = Date.parse('2026-11-24T15:00:00Z')
  const ago = (ms: number) => new Date(now - ms).toISOString()

  it('says how long ago, in words that never vary by browser', () => {
    expect(relativeTimeLabel(ago(10_000), now)).toBe('ahora')
    expect(relativeTimeLabel(ago(5 * 60_000), now)).toBe('hace 5 min')
    expect(relativeTimeLabel(ago(3 * 3_600_000), now)).toBe('hace 3 h')
    expect(relativeTimeLabel(ago(30 * 3_600_000), now)).toBe('ayer')
    expect(relativeTimeLabel(ago(4 * 86_400_000), now)).toBe('hace 4 días')
    expect(relativeTimeLabel(ago(30 * 86_400_000), now)).toMatch(/2026/)
  })

  it('treats a clock slightly ahead as now', () => {
    expect(relativeTimeLabel(new Date(now + 5_000).toISOString(), now)).toBe(
      'ahora',
    )
  })

  it('only follows in-app paths', () => {
    expect(isInAppPath('/admin/publicidad')).toBe(true)
    expect(isInAppPath('/')).toBe(true)
    expect(isInAppPath('//evil.example')).toBe(false)
    expect(isInAppPath('https://evil.example')).toBe(false)
  })

  it('caps the badge at one small circle', () => {
    expect(unreadBadge(0)).toBeNull()
    expect(unreadBadge(3)).toBe('3')
    expect(unreadBadge(12)).toBe('9+')
  })
})

// ---------------------------------------------------------------------------
// The migration
// ---------------------------------------------------------------------------
const SQL = readFileSync(
  fileURLToPath(
    new URL(
      '../supabase/migrations/20261125000100_notifications.sql',
      import.meta.url,
    ),
  ),
  'utf8',
).replace(/\r\n/g, '\n')

/** The kinds block of a migration, between its codegen markers. */
function kindsBlock(sql: string): string {
  const begin = '-- codegen:begin(notification_kinds)'
  const from = sql.indexOf(begin) + begin.length
  const to = sql.indexOf('-- codegen:end(notification_kinds)')
  return sql.slice(from, to).trim()
}

// The check is redefined by later migrations; the newest one must carry
// the current vocabulary, and the original keeps the list it shipped with.
const LATEST_KINDS_SQL = readFileSync(
  fileURLToPath(
    new URL(
      '../supabase/migrations/20261202000300_delivery_notifications.sql',
      import.meta.url,
    ),
  ),
  'utf8',
).replace(/\r\n/g, '\n')

describe('20261202000300_delivery_notifications.sql', () => {
  it('redefines the check with every current kind verbatim', () => {
    expect(kindsBlock(LATEST_KINDS_SQL)).toBe(sqlValueList(NOTIFICATION_KINDS))
    expect(LATEST_KINDS_SQL).toContain(
      'drop constraint notifications_kind_check;',
    )
  })

  it('only adds kinds: every original kind is still allowed', () => {
    const original = kindsBlock(SQL).split(', ')
    const latest = kindsBlock(LATEST_KINDS_SQL).split(', ')
    for (const kind of original) expect(latest).toContain(kind)
  })
})

describe('20261125000100_notifications.sql', () => {
  it('lets each person read and mark only their own', () => {
    expect(SQL).toContain(
      'revoke all on public.notifications from anon, authenticated;',
    )
    expect(SQL).toContain(
      'grant select on public.notifications to authenticated;',
    )
    expect(SQL).toContain(
      'grant update (read_at) on public.notifications to authenticated;',
    )
    expect(SQL.match(/create policy "notifications: [^"]+"/g)).toEqual([
      'create policy "notifications: recipient reads own"',
      'create policy "notifications: recipient marks read"',
    ])
    expect(SQL).not.toMatch(/for insert/)
  })

  it('is delivered live through Realtime', () => {
    expect(SQL).toContain(
      'alter publication supabase_realtime add table public.notifications;',
    )
  })

  it('follows the migration conventions', () => {
    expect(SQL).toContain("set lock_timeout = '3s';")
    expect(SQL).toContain('reset lock_timeout;')
    expect(SQL).not.toMatch(/^\s*(begin|commit);/m)
  })
})

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8').replace(
    /\r\n/g,
    '\n',
  )

describe('20261125000200_notifications_broadcast.sql', () => {
  const BROADCAST = read(
    '../supabase/migrations/20261125000200_notifications_broadcast.sql',
  )
  const ROLLBACK = read(
    '../supabase/rollbacks/20261125000200_notifications_broadcast.down.sql',
  )

  it('sends each new row to its recipient’s private topic as it commits', () => {
    expect(BROADCAST).toContain(
      'after insert on public.notifications\n  for each row execute function public.broadcast_notification();',
    )
    expect(BROADCAST).toContain("'user:' || new.recipient_id::text,")
    expect(BROADCAST).toMatch(
      /realtime\.send\([\s\S]*'notification',[\s\S]*true\n {2}\);/,
    )
  })

  it('carries exactly what the bell shows, no one else’s data', () => {
    const payload = BROADCAST.slice(
      BROADCAST.indexOf('jsonb_build_object('),
      BROADCAST.indexOf("'notification',"),
    )
    expect(payload.match(/'[a-z_]+', new\./g)).toEqual([
      "'id', new.",
      "'kind', new.",
      "'title', new.",
      "'body', new.",
      "'url', new.",
      "'read_at', new.",
      "'created_at', new.",
    ])
  })

  it('lets a signed-in user join only their own topic', () => {
    expect(BROADCAST).toContain(
      'on realtime.messages for select to authenticated',
    )
    expect(BROADCAST).toContain(
      "and realtime.topic() = 'user:' || (select auth.uid())::text",
    )
    expect(BROADCAST).not.toMatch(/on realtime\.messages for insert/)
  })

  it('keeps the trigger function out of the API', () => {
    expect(BROADCAST).toContain("security definer\nset search_path = ''")
    expect(BROADCAST).toContain(
      'revoke all on function public.broadcast_notification() from public, anon, authenticated;',
    )
  })

  it('leaves the slow Postgres Changes path; the rollback restores it', () => {
    expect(BROADCAST).toContain(
      'alter publication supabase_realtime drop table public.notifications;',
    )
    expect(ROLLBACK).toContain(
      'alter publication supabase_realtime add table public.notifications;',
    )
    expect(ROLLBACK).toContain(
      'drop function if exists public.broadcast_notification();',
    )
  })
})

// ---------------------------------------------------------------------------
// notify()
// ---------------------------------------------------------------------------
const inserted: unknown[] = []
const pushed: { ids: readonly string[]; tag: string }[] = []
let insertError: { message: string } | null = null

vi.mock('@/lib/push/send', () => ({
  sendPushToUsers: async (ids: readonly string[], payload: { tag: string }) => {
    pushed.push({ ids, tag: payload.tag })
  },
}))

const emailed: (readonly string[])[] = []
vi.mock('@/lib/notifications/email', () => ({
  emailUsers: async (_admin: unknown, ids: readonly string[]) => {
    emailed.push(ids)
    return 1
  },
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from(table: string) {
      if (table === 'notifications') {
        return {
          insert: async (rows: unknown[]) => {
            inserted.push(...rows)
            return { error: insertError }
          },
        }
      }
      const rowsFor: Record<string, unknown> = {
        profiles: [{ id: 'admin-1' }, { id: 'admin-2' }],
        stores: { owner_id: 'owner-1' },
        company_members: [{ user_id: 'boss-1' }],
      }
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: rowsFor[table], error: null }),
        then: (resolve: (value: unknown) => void) =>
          resolve({ data: rowsFor[table], error: null }),
      }
      return chain
    },
  }),
}))

describe('notify', () => {
  const message = adRequestedNotification({
    storeName: 'La Parrilla',
    placement: 'Inicio',
    dates: 'dic',
  })

  beforeEach(() => {
    inserted.length = 0
    pushed.length = 0
    emailed.length = 0
    insertError = null
  })

  it('writes one inbox row per admin and pushes to all of them', async () => {
    const { notify } = await import('@/lib/notifications/send')
    await notify({ admins: true }, message)
    expect(inserted).toHaveLength(2)
    expect(inserted[0]).toMatchObject({
      recipient_id: 'admin-1',
      kind: 'ad_requested',
      url: '/admin/publicidad',
    })
    expect(pushed).toEqual([
      { ids: ['admin-1', 'admin-2'], tag: 'ad-requested' },
    ])
  })

  it('finds a store owner and a company’s admins', async () => {
    const { notify } = await import('@/lib/notifications/send')
    await notify({ storeOwner: 'store-1' }, message)
    await notify({ companyAdmins: 'company-1' }, message)
    expect(pushed.map((entry) => entry.ids)).toEqual([['owner-1'], ['boss-1']])
  })

  it('emails the same people only when asked to', async () => {
    const { notify } = await import('@/lib/notifications/send')
    await notify({ admins: true }, message)
    expect(emailed).toEqual([])
    expect(await notify({ admins: true }, message, { email: true })).toEqual({
      delivered: true,
      emailsFailed: 1,
    })
    expect(emailed).toEqual([['admin-1', 'admin-2']])
  })

  it('still pushes, and never throws, when the inbox write fails', async () => {
    insertError = { message: 'boom' }
    const { notify } = await import('@/lib/notifications/send')
    await expect(notify({ userIds: ['u1', 'u1'] }, message)).resolves.toEqual({
      delivered: false,
      emailsFailed: 0,
    })
    expect(pushed).toEqual([{ ids: ['u1'], tag: 'ad-requested' }])
  })

  it('leaves the email for the retry when the inbox write fails', async () => {
    insertError = { message: 'boom' }
    const { notify } = await import('@/lib/notifications/send')
    await notify({ userIds: ['u1'] }, message, { email: true })
    expect(emailed).toEqual([])
  })
})
