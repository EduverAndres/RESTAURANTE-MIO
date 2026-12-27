// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('next/server', () => ({ after: () => {} }))
vi.mock('@/lib/site-url', () => ({
  siteUrl: () => 'https://cerquita.test',
  absoluteUrl: (path: string) => `https://cerquita.test${path}`,
}))

const session = vi.hoisted(() => ({ isAdmin: true }))
vi.mock('@/lib/auth', () => ({
  requireRole: async () => {
    if (!session.isAdmin) throw new Error('NEXT_REDIRECT')
    return { user: { id: 'admin-1' }, role: 'admin' }
  },
}))

const STORE = '11111111-1111-4111-8111-111111111111'
const OLD_OWNER = '22222222-2222-4222-8222-222222222222'
const PERSON = '33333333-3333-4333-8333-333333333333'
const INVITED = '44444444-4444-4444-8444-444444444444'
const OTHER_OWNER = '55555555-5555-4555-8555-555555555555'
const EMAIL = 'javi@example.com'

interface FakeUser {
  id: string
  email: string
  app_metadata: Record<string, unknown>
  user_metadata?: Record<string, unknown>
  email_confirmed_at?: string
  invited_at?: string
  banned_until?: string
  password?: string
}

/** In-memory Supabase: auth users, profiles, one store and memberships. */
let db: {
  users: FakeUser[]
  roles: Record<string, string>
  owner: string
  companyMembers: string[]
  mails: Array<{ kind: string; email: string; redirectTo?: string }>
}
let fail: {
  store?: boolean
  storeRead?: boolean
  profile?: boolean
  profileRead?: boolean
  metadata?: boolean
  mail?: { code?: string; status?: number }
}
/** Runs right before the store update, to simulate a race. */
let beforeStoreUpdate: (() => void) | undefined

function addUser(user: Partial<FakeUser> & { id: string }, role = 'customer') {
  db.users.push({
    email: EMAIL,
    email_confirmed_at: '2026-01-01T00:00:00Z',
    ...user,
    app_metadata: { role, ...user.app_metadata },
  })
  db.roles[user.id] = role
}
const userById = (id: string) => db.users.find((user) => user.id === id)!
const pendingOf = (id: string) => userById(id).app_metadata.pending_stores

function sendMail(kind: string, email: string, redirectTo?: string) {
  if (fail.mail) return { message: `mail failed for ${email}`, ...fail.mail }
  db.mails.push({ kind, email, redirectTo })
  return null
}

function table(name: string) {
  const filters: Record<string, unknown> = {}
  let payload: Record<string, unknown> | undefined
  const run = () => {
    if (name === 'profiles') {
      const id = filters.id as string
      if (payload) {
        if (fail.profile) return { data: null, error: { message: 'down' } }
        db.roles[id] = payload.role as string
      }
      if (!payload && fail.profileRead)
        return { data: null, error: { message: 'down' } }
      const role = db.roles[id]
      return { data: role ? [{ id, role }] : [], error: null }
    }
    if (name === 'company_members') {
      const found = db.companyMembers.includes(filters.user_id as string)
      return { data: found ? [{ id: 'member-1' }] : [], error: null }
    }
    if (name !== 'stores') throw new Error(`unexpected table ${name}`)
    if (!payload && fail.storeRead)
      return { data: null, error: { message: 'down' } }
    if (payload) {
      beforeStoreUpdate?.()
      if (fail.store) return { data: null, error: { message: 'down' } }
    }
    const matches =
      filters.id === STORE &&
      (filters.owner_id === undefined || filters.owner_id === db.owner)
    if (matches && payload) db.owner = payload.owner_id as string
    return {
      data: matches
        ? [{ id: STORE, name: 'Donde Javi', owner_id: db.owner }]
        : [],
      error: null,
    }
  }
  const chain = {
    select: () => chain,
    limit: () => chain,
    eq: (column: string, value: unknown) => {
      filters[column] = value
      return chain
    },
    update: (values: Record<string, unknown>) => {
      payload = values
      return chain
    },
    maybeSingle: async () => {
      const { data, error } = run()
      return { data: data?.[0] ?? null, error }
    },
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve(run()).then(resolve),
  }
  return chain
}

const admin = {
  from: table,
  auth: {
    resetPasswordForEmail: async (
      email: string,
      options: { redirectTo: string },
    ) => ({ data: {}, error: sendMail('recovery', email, options.redirectTo) }),
    admin: {
      listUsers: async () => ({
        data: { users: structuredClone(db.users) },
        error: null,
      }),
      getUserById: async (id: string) => ({
        data: { user: structuredClone(userById(id)) },
        error: null,
      }),
      updateUserById: async (
        id: string,
        values: { app_metadata?: Record<string, unknown>; password?: string },
      ) => {
        if (
          fail.metadata &&
          values.app_metadata &&
          'pending_stores' in values.app_metadata
        )
          return { data: { user: null }, error: { message: 'down' } }
        const user = userById(id)
        // GoTrue merges top-level keys and deletes the null ones.
        for (const [key, value] of Object.entries(values.app_metadata ?? {})) {
          if (value === null) delete user.app_metadata[key]
          else user.app_metadata[key] = value
        }
        if (values.password) user.password = values.password
        return { data: { user }, error: null }
      },
      inviteUserByEmail: async (
        email: string,
        options: { redirectTo: string },
      ) => {
        const existing = db.users.find((user) => user.email === email)
        if (existing?.email_confirmed_at)
          return { data: { user: null }, error: { code: 'email_exists' } }
        const error = sendMail('invite', email, options.redirectTo)
        if (error) return { data: { user: null }, error }
        if (!existing)
          addUser({ id: INVITED, email, email_confirmed_at: undefined })
        const user = db.users.find((entry) => entry.email === email)!
        user.invited_at = '2026-01-02T00:00:00Z'
        return { data: { user: structuredClone(user) }, error: null }
      },
    },
  },
}
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => admin }))

/** The signed-in browser session of the invited person. */
let signedIn = INVITED
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: structuredClone(userById(signedIn)) },
      }),
      updateUser: async ({ password }: { password: string }) => {
        const user = userById(signedIn)
        if (user.password === password)
          return { data: { user: null }, error: { code: 'same_password' } }
        user.password = password
        return { data: { user: structuredClone(user) }, error: null }
      },
    },
  }),
}))

async function link(email = EMAIL, storeId = STORE) {
  const { linkStoreOwner } = await import('@/app/admin/actions')
  return linkStoreOwner(storeId, email)
}
async function cancel() {
  const { cancelStoreInvitation } = await import('@/app/admin/actions')
  return cancelStoreInvitation(STORE)
}
/** Clicks the emailed link: the address is confirmed and a session opens. */
function accept(id = INVITED) {
  userById(id).email_confirmed_at = '2026-01-03T00:00:00Z'
  signedIn = id
}
async function choosePassword(password = 'clave-nueva-1') {
  const { updatePassword } = await import('@/app/(auth)/actions')
  return updatePassword({ password, confirm: password })
}

const logs: string[] = []
beforeEach(() => {
  session.isAdmin = true
  fail = {}
  beforeStoreUpdate = undefined
  signedIn = INVITED
  db = {
    users: [],
    roles: {},
    owner: OLD_OWNER,
    companyMembers: [],
    mails: [],
  }
  addUser({ id: OLD_OWNER, email: 'admin@example.com' }, 'admin')
  logs.length = 0
  for (const level of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args) => {
      logs.push(JSON.stringify(args))
    })
  }
})

describe('linkStoreOwner: existing account', () => {
  it('refuses a visitor who is not an admin, before touching anything', async () => {
    session.isAdmin = false
    addUser({ id: PERSON })

    await expect(link()).rejects.toThrow('NEXT_REDIRECT')
    await expect(cancel()).rejects.toThrow('NEXT_REDIRECT')
    expect(db.owner).toBe(OLD_OWNER)
    expect(db.mails).toEqual([])
  })

  it('hands the store to a customer and makes them a merchant', async () => {
    addUser({ id: PERSON })

    expect(await link('  JAVI@example.com ')).toEqual({
      ok: true,
      outcome: 'assigned',
    })
    expect(db.owner).toBe(PERSON)
    expect(db.roles[PERSON]).toBe('merchant')
    expect(userById(PERSON).app_metadata.role).toBe('merchant')
    expect(userById(PERSON).password).toBeUndefined()
    expect(db.mails).toEqual([])
  })

  it('keeps the role of someone who is already a merchant', async () => {
    addUser({ id: PERSON }, 'merchant')
    expect((await link()).ok).toBe(true)
    expect(db.owner).toBe(PERSON)
    expect(db.roles[PERSON]).toBe('merchant')
  })

  it('refuses admin, courier, company and blocked accounts', async () => {
    const cases: Array<[() => void, RegExp]> = [
      [() => addUser({ id: PERSON }, 'admin'), /administra/],
      [() => addUser({ id: PERSON }, 'courier'), /domiciliario/],
      [
        () => {
          addUser({ id: PERSON })
          db.companyMembers = [PERSON]
        },
        /empresa/,
      ],
      [
        () => addUser({ id: PERSON, banned_until: '2999-01-01T00:00:00Z' }),
        /bloqueada/,
      ],
    ]
    for (const [setUp, message] of cases) {
      db.users = db.users.filter((user) => user.id !== PERSON)
      db.companyMembers = []
      setUp()
      const result = await link()
      expect(result.ok ? '' : result.error).toMatch(message)
      expect(db.owner).toBe(OLD_OWNER)
    }
  })

  it('refuses the account that already owns the store', async () => {
    addUser({ id: PERSON }, 'merchant')
    db.owner = PERSON
    const result = await link()
    expect(result.ok ? '' : result.error).toMatch(/ya es la titular/)
  })

  it('puts the role claim back when the profile write fails', async () => {
    addUser({ id: PERSON })
    fail.profile = true

    expect((await link()).ok).toBe(false)
    expect(userById(PERSON).app_metadata.role).toBe('customer')
    expect(db.roles[PERSON]).toBe('customer')
    expect(db.owner).toBe(OLD_OWNER)
  })

  it('puts the role back when the store write fails', async () => {
    addUser({ id: PERSON })
    fail.store = true

    expect((await link()).ok).toBe(false)
    expect(db.roles[PERSON]).toBe('customer')
    expect(userById(PERSON).app_metadata.role).toBe('customer')
    expect(db.owner).toBe(OLD_OWNER)
  })

  it('does not demote a merchant whose two role copies disagreed', async () => {
    for (const [profile, claim] of [
      ['merchant', 'customer'],
      ['customer', 'merchant'],
    ]) {
      db.users = db.users.filter((user) => user.id !== PERSON)
      addUser({ id: PERSON, app_metadata: { role: claim } })
      userById(PERSON).app_metadata.role = claim
      db.roles[PERSON] = profile!
      fail.store = true

      expect((await link()).ok).toBe(false)
      expect(db.roles[PERSON]).toBe('merchant')
      expect(userById(PERSON).app_metadata.role).toBe('merchant')
    }
  })

  it('says so when the owner changed in between', async () => {
    addUser({ id: PERSON })
    beforeStoreUpdate = () => {
      db.owner = OTHER_OWNER
    }
    const result = await link()
    expect(result.ok ? '' : result.error).toMatch(/cambió de titular/)
    expect(db.owner).toBe(OTHER_OWNER)
    expect(db.roles[PERSON]).toBe('customer')
  })

  it('rejects a badly typed email or store id', async () => {
    expect((await link('javi@')).ok).toBe(false)
    expect((await link(EMAIL, 'nope')).ok).toBe(false)
    expect(db.mails).toEqual([])
  })
})

describe('linkStoreOwner: invitation', () => {
  it('invites a new email and leaves the owner where it was', async () => {
    expect(await link()).toEqual({ ok: true, outcome: 'invited' })
    expect(db.owner).toBe(OLD_OWNER)
    expect(db.roles[INVITED]).toBe('customer')
    expect(pendingOf(INVITED)).toEqual({ [STORE]: OLD_OWNER })
    expect(db.mails).toEqual([
      {
        kind: 'invite',
        email: EMAIL,
        redirectTo:
          'https://cerquita.test/auth/callback?next=%2Faccount%2Freset-password',
      },
    ])
  })

  it('sends it again while the account is unconfirmed', async () => {
    await link()
    expect(await link()).toEqual({ ok: true, outcome: 'invited' })
    expect(db.mails).toHaveLength(2)
    expect(db.users.filter((user) => user.email === EMAIL)).toHaveLength(1)
  })

  it('voids a password someone set before the address was confirmed', async () => {
    addUser({
      id: PERSON,
      email_confirmed_at: undefined,
      password: 'known-by-a-stranger',
    })
    expect((await link()).ok).toBe(true)
    expect(userById(PERSON).password).not.toBe('known-by-a-stranger')
    expect(db.owner).toBe(OLD_OWNER)
  })

  it('emails a password link to who accepted but never chose one', async () => {
    await link()
    accept()
    expect(await link()).toEqual({ ok: true, outcome: 'invited' })
    expect(db.mails.map((mail) => mail.kind)).toEqual(['invite', 'recovery'])
    expect(db.owner).toBe(OLD_OWNER)
  })

  it('keeps one pending person per store', async () => {
    await link()
    addUser({
      id: PERSON,
      email: 'otro@example.com',
      email_confirmed_at: undefined,
    })
    expect((await link('otro@example.com')).ok).toBe(true)
    expect(pendingOf(INVITED)).toBeUndefined()
    expect(pendingOf(PERSON)).toEqual({ [STORE]: OLD_OWNER })
  })

  it('voids the previous person before writing to the new one', async () => {
    await link()
    fail.mail = { status: 500 }
    const result = await link('otro@example.com')
    expect(result.ok ? '' : result.error).toMatch(/no se envió/i)
    expect(result.ok ? '' : result.error).toMatch(
      /invitación anterior quedó cancelada/i,
    )
    expect(pendingOf(INVITED)).toBeUndefined()

    // The mistyped person can still open their link, but gets no store.
    accept()
    await choosePassword()
    expect(db.owner).toBe(OLD_OWNER)
  })

  it('sends nothing when the previous invitation cannot be voided', async () => {
    await link()
    fail.metadata = true
    const result = await link('otro@example.com')
    expect(result.ok ? '' : result.error).toMatch(
      /no pudimos cancelar la invitación anterior/i,
    )
    expect(db.mails).toHaveLength(1)
  })

  it('warns when a voided password was left without an email', async () => {
    addUser({ id: PERSON, email_confirmed_at: undefined, password: 'vieja-1' })
    fail.mail = { status: 500 }
    const result = await link()
    expect(result.ok ? '' : result.error).toMatch(/¿Olvidaste tu contraseña\?/)
    expect(result.ok ? '' : result.error).not.toMatch(/invitación anterior/)
  })

  it('reports a mail failure, keeps the owner and logs no address', async () => {
    fail.mail = { status: 500 }
    const result = await link()
    expect(result.ok ? '' : result.error).toMatch(/no se envió/i)
    expect(db.owner).toBe(OLD_OWNER)

    fail.mail = { code: 'over_email_send_rate_limit', status: 429 }
    const limited = await link()
    expect(limited.ok ? '' : limited.error).toMatch(/demasiados correos/i)
    expect(logs.join()).not.toContain(EMAIL)
  })

  it('says the link was not saved when the email left but the write failed', async () => {
    fail.metadata = true
    const result = await link()
    expect(result.ok ? '' : result.error).toMatch(/no pudimos guardar/i)
  })

  it('cancels only the pending link, never the account', async () => {
    await link()
    expect(await cancel()).toEqual({ ok: true })
    expect(userById(INVITED)).toBeDefined()
    expect(pendingOf(INVITED)).toBeUndefined()

    accept()
    expect(await choosePassword()).toMatchObject({ redirectTo: '/account' })
    expect(db.owner).toBe(OLD_OWNER)
    expect((await cancel()).ok).toBe(false)
  })
})

describe('accepting the invitation', () => {
  it('hands over the store when the password is set, once', async () => {
    await link()
    accept()
    expect(db.owner).toBe(OLD_OWNER)

    expect(await choosePassword()).toEqual({
      ok: true,
      redirectTo: '/dashboard',
      notice: null,
    })
    expect(db.owner).toBe(INVITED)
    expect(db.roles[INVITED]).toBe('merchant')
    expect(pendingOf(INVITED)).toBeUndefined()

    // A later password change must not take the store back from a new owner.
    db.owner = OTHER_OWNER
    expect(await choosePassword('otra-clave-2')).toMatchObject({
      redirectTo: '/account',
    })
    expect(db.owner).toBe(OTHER_OWNER)
  })

  it('does nothing and explains when the owner changed meanwhile', async () => {
    await link()
    db.owner = OTHER_OWNER
    accept()

    const result = await choosePassword()
    expect(result).toMatchObject({ ok: true, redirectTo: '/account' })
    expect(result.ok && result.notice).toMatch(/cambió de titular/)
    expect(db.owner).toBe(OTHER_OWNER)
    expect(db.roles[INVITED]).toBe('customer')
    expect(pendingOf(INVITED)).toBeUndefined()
  })

  it('can be retried with the same password after a failure', async () => {
    await link()
    accept()
    fail.store = true
    const failed = await choosePassword()
    expect(failed.ok ? '' : failed.error).toMatch(/contraseña quedó guardada/)
    expect(db.owner).toBe(OLD_OWNER)

    fail.store = false
    expect(await choosePassword()).toMatchObject({ redirectTo: '/dashboard' })
    expect(db.owner).toBe(INVITED)
  })

  it('keeps the merchant role when a second submit already won', async () => {
    await link()
    accept()
    beforeStoreUpdate = () => {
      db.owner = INVITED
    }
    expect(await choosePassword()).toMatchObject({ redirectTo: '/dashboard' })
    expect(db.roles[INVITED]).toBe('merchant')
  })

  it('checks the role again at that moment', async () => {
    await link()
    accept()
    db.roles[INVITED] = 'courier'
    userById(INVITED).app_metadata.role = 'courier'
    const result = await choosePassword()
    expect(result.ok && result.notice).toMatch(/domiciliario/)
    expect(db.owner).toBe(OLD_OWNER)
    expect(pendingOf(INVITED)).toBeUndefined()
  })

  it('keeps the pending store when the account could not be checked', async () => {
    await link()
    accept()
    fail.profileRead = true
    expect((await choosePassword()).ok).toBe(false)
    expect(pendingOf(INVITED)).toEqual({ [STORE]: OLD_OWNER })
  })

  it('ignores a pending store in the metadata a user can edit', async () => {
    addUser({
      id: PERSON,
      user_metadata: { pending_stores: { [STORE]: OLD_OWNER } },
    })
    signedIn = PERSON
    expect(await choosePassword()).toMatchObject({ redirectTo: '/account' })
    expect(db.owner).toBe(OLD_OWNER)
  })

  it('still refuses the same password when nothing is pending', async () => {
    addUser({ id: PERSON, password: 'clave-nueva-1' })
    signedIn = PERSON
    expect((await choosePassword()).ok).toBe(false)
  })
})
