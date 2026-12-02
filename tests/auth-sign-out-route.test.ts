// @vitest-environment node
import { NextRequest } from 'next/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { POST } from '@/app/auth/sign-out/route'

const supabase = vi.hoisted(() => {
  const calls: string[] = []
  const eqs: Array<[string, unknown]> = []
  const query = {
    delete: vi.fn(() => {
      calls.push('delete')
      return query
    }),
    eq: vi.fn((column: string, value: unknown) => {
      eqs.push([column, value])
      return query
    }),
    then: (resolve: (value: { error: null }) => void) =>
      resolve({ error: null }),
  }
  return {
    calls,
    eqs,
    query,
    auth: {
      signOut: vi.fn(async () => {
        calls.push('signOut')
        return { error: null }
      }),
      getUser: vi.fn(async () => ({ data: { user: { id: 'user-1' } } })),
    },
    from: vi.fn((table: string) => {
      calls.push(`from:${table}`)
      return query
    }),
  }
})

vi.mock('server-only', () => ({}))
vi.mock('@/lib/site-url', () => ({ siteUrl: () => 'https://tienda.app' }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => supabase),
}))

const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc123'

function post(body?: Record<string, string>): Promise<Response> {
  return POST(
    new NextRequest('https://tienda.app/auth/sign-out', {
      method: 'POST',
      headers: { host: 'tienda.app' },
      body: body ? new URLSearchParams(body) : undefined,
    }),
  )
}

afterEach(() => {
  supabase.calls.length = 0
  supabase.eqs.length = 0
  vi.clearAllMocks()
})

describe('POST /auth/sign-out', () => {
  it('ends only this session, never the account on every device', async () => {
    await post()

    // A global sign-out here signed the same account out of every other
    // browser: the customer's open tab fell to /login the moment a store
    // answered their reservation and the page refreshed.
    expect(supabase.auth.signOut).toHaveBeenCalledTimes(1)
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' })
  })

  it('lands on the home page with a GET and no caching', async () => {
    const response = await post()

    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe('https://tienda.app/')
    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  it("forgets this browser's push subscription before the session ends", async () => {
    await post({ push_endpoint: ENDPOINT })

    // Only this endpoint and only the user's own row, while RLS still
    // knows who they are.
    expect(supabase.calls).toEqual([
      'from:push_subscriptions',
      'delete',
      'signOut',
    ])
    expect(supabase.eqs).toEqual([
      ['user_id', 'user-1'],
      ['endpoint', ENDPOINT],
    ])
  })

  it('touches no subscription without a valid endpoint', async () => {
    await post({ push_endpoint: 'not a url' })
    await post()

    expect(supabase.from).not.toHaveBeenCalled()
    expect(supabase.auth.signOut).toHaveBeenCalledTimes(2)
  })
})
