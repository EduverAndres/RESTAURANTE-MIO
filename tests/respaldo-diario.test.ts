// @vitest-environment node
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

type Call = { program: string; args: string[]; env: NodeJS.ProcessEnv }
const state = vi.hoisted(() => ({
  home: '',
  tables: 0,
  calls: [] as unknown[],
}))
const calls = state.calls as Call[]
vi.mock('node:os', async (original) => ({
  ...(await original<typeof import('node:os')>()),
  homedir: () => state.home,
}))
vi.mock('node:child_process', () => ({
  spawnSync: (
    program: string,
    args: string[],
    options: { env: NodeJS.ProcessEnv },
  ) => {
    calls.push({ program, args, env: options.env })
    if (program === 'pg_dump')
      writeFileSync(args[args.indexOf('-f') + 1]!, 'dump')
    return { status: 0, stdout: 'TABLE DATA public x\n'.repeat(state.tables) }
  },
}))

let onExit: () => void
const folder = () => join(state.home, 'respaldos-db')

beforeEach(() => {
  vi.resetModules()
  calls.length = 0
  state.home = mkdtempSync(join(tmpdir(), 'respaldo-'))
  state.tables = 44
  // Not a real address: the script must take it apart.
  vi.stubEnv(
    'SUPABASE_DB_URL',
    'postgresql://user.ref:p%40ss%2Fword@db.test:6543/postgres?sslmode=require',
  )
  vi.spyOn(process, 'umask').mockReturnValue(0)
  vi.spyOn(console, 'log').mockImplementation(() => {})
  onExit = () => {}
  vi.spyOn(process, 'on').mockImplementation((event, listener) => {
    if (event === 'exit') onExit = listener as () => void
    return process
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  rmSync(state.home, { recursive: true, force: true })
})

it('hands the connection over in the environment, never in the arguments', async () => {
  await import('../scripts/respaldo-diario.mjs')
  onExit()
  expect(calls[0]).toMatchObject({
    program: 'pg_dump',
    env: {
      PGHOST: 'db.test',
      PGPORT: '6543',
      PGUSER: 'user.ref',
      PGPASSWORD: 'p@ss/word',
      PGDATABASE: 'postgres',
      PGSSLMODE: 'require',
    },
  })
  const typed = calls.flatMap((call) => call.args).join(' ')
  expect(typed).not.toMatch(/p@ss|p%40ss|postgresql:/)
  expect(readdirSync(folder())).toEqual([
    expect.stringMatching(/^cerquita-.*\.dump$/),
  ])
})

it('leaves no partial file behind when the copy is not good', async () => {
  state.tables = 3
  await expect(import('../scripts/respaldo-diario.mjs')).rejects.toThrow(
    /solo trae 3 tablas/,
  )
  onExit()
  expect(existsSync(folder())).toBe(true)
  expect(readdirSync(folder())).toEqual([])
})
