import { ConfigSchema, KEYS_AND_AGENTS } from '@tade/core'
import { awaitAccount, requestAccount } from '@tade/workbench/account-requests'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { type AppState, initialState } from '../../src/model.ts'
import { AccountsHere } from '../../src/wire/accounts-here.ts'
import type { Wiring } from '../../src/wire/context.ts'

// Settings › Accounts for this machine, as this window answers its door
// (`/api/accounts`) for the person's own phone: through the workbench's own
// acts, and what a terminal beside a running `tade serve` asked, done on the
// beat. A call naming another machine is refused in words.
//
// Built by hand, as `web-sign-in.test.ts` beside it is: what this subject does
// is ask the client, and a real window answers that with a real PTY.

const VIEW = {
  harness: 'claude-code',
  name: 'work',
  ownName: null,
  kind: 'subscription' as const,
  canAdd: true,
  why: null,
  status: { signedIn: true, who: 'amir@example.com', plan: 'Max', problem: null },
  limits: { windows: [{ minutes: 300, used: 42 }] },
  agents: 2,
  forNewAgents: true,
  projects: ['shop'],
  forOrchestrator: false,
  canSignIn: true,
  provider: 'anthropic',
  install: null,
}

/** A window, and everything it asked of the world. */
function world(over: { refuse?: string } = {}) {
  const did: { what: string; with: unknown[] }[] = []
  const journal: unknown[] = []
  const home = tmp('tade-accounts-here-')
  let state: AppState = initialState()
  const now = 1_000
  const act =
    (what: string, returns: unknown = undefined) =>
    async (...args: unknown[]) => {
      did.push({ what, with: args })
      if (over.refuse === what) throw new Error(`${what} refused`)
      return returns
    }
  const client = {
    accounts: async () => [VIEW],
    useAccount: act('useAccount'),
    signOut: act('signOut'),
    addAccount: act('addAccount'),
    removeAccount: act('removeAccount'),
    nameOwnSignIn: async (harness: string, name: string | null) => {
      did.push({ what: 'nameOwnSignIn', with: [harness, name] })
      return name
    },
    saveAccountKey: act('saveAccountKey', 'config.yaml'),
    log: { append: async (line: unknown) => void journal.push(line) },
  }
  const wire = {
    opts: {
      config: ConfigSchema.parse({
        projects: { shop: { root: '/tmp/shop' } },
      }),
      home,
      client,
    },
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    now: () => now,
    draw: () => {},
    note: (err: unknown) => did.push({ what: 'note', with: [String(err)] }),
  } as unknown as Wiring
  const subject = new AccountsHere(wire, {
    use: () => did.push({ what: 'use', with: [] }),
    reread: () => did.push({ what: 'reread', with: [] }),
  })
  return {
    subject,
    did,
    journal,
    home,
  }
}

/** Every promise the subject left running, settled. */
const settle = () => new Promise((done) => setTimeout(done, 0))

describe('this machine’s accounts, at its door', () => {
  it('says every harness’s sign-ins with the plan used, on this machine’s one tab', async () => {
    const { subject } = world()
    const answer = await subject.carry({ do: 'look' }, 'phone1')
    expect(answer.machine).toBeNull()
    expect(answer.machines.map((one) => one.id)).toEqual([null])
    expect(answer.said).toBeNull()
    expect(answer.keys).toBe(KEYS_AND_AGENTS)
    expect(answer.accounts).toEqual([
      {
        harness: 'claude-code',
        title: 'Claude Code',
        name: 'work',
        ownName: null,
        kind: 'subscription',
        canAdd: true,
        why: null,
        signedIn: true,
        who: 'amir@example.com',
        plan: 'Max',
        problem: null,
        windows: [{ label: '5h', minutes: 300, used: 42 }],
        agents: 2,
        forNewAgents: true,
        projects: ['shop'],
        canSignIn: true,
        install: null,
      },
    ])
  })

  it('carries a press out with the workbench’s own act, the window following what it wrote, written down as the device’s', async () => {
    const { subject, did, journal } = world()
    const answer = await subject.carry(
      { do: 'use', harness: 'claude-code', account: 'work' },
      'phone1',
    )
    expect(answer.said).toBe('New Claude Code agents run as work.')
    expect(answer.trouble).toBe(false)
    expect(did).toEqual([
      { what: 'useAccount', with: ['claude-code', 'work'] },
      { what: 'use', with: [] },
      { what: 'reread', with: [] },
    ])
    await settle()
    expect(journal).toEqual([
      { type: 'web_did', detail: { device: 'phone1', verb: 'account use', state: 'done' } },
    ])
    await subject.carry({ do: 'add', harness: 'claude-code', name: 'Ci', kind: 'api-key' }, 'p')
    await subject.carry({ do: 'key', account: 'ci', key: 'sk-test' }, 'p')
    await subject.carry({ do: 'name', harness: 'claude-code', name: '' }, 'p')
    expect(did.filter((one) => !['use', 'reread'].includes(one.what))).toEqual([
      { what: 'useAccount', with: ['claude-code', 'work'] },
      { what: 'addAccount', with: [{ name: 'Ci', harness: 'claude-code', kind: 'api-key' }] },
      { what: 'saveAccountKey', with: ['ci', 'sk-test'] },
      // An empty name takes the name away.
      { what: 'nameOwnSignIn', with: ['claude-code', null] },
    ])
    // A key typed on the phone is never written down.
    expect(JSON.stringify(journal)).not.toContain('sk-test')
  })

  it('says what the workbench refused as trouble, with the accounts as they are', async () => {
    const { subject, journal } = world({ refuse: 'removeAccount' })
    const answer = await subject.carry({ do: 'remove', account: 'work' }, 'phone1')
    expect(answer).toMatchObject({ said: 'removeAccount refused', trouble: true })
    expect(answer.accounts).toHaveLength(1)
    await settle()
    expect(journal).toEqual([
      { type: 'web_did', detail: { device: 'phone1', verb: 'account remove', state: 'failed' } },
    ])
  })
})

describe('another machine’s accounts, asked at this one’s door', () => {
  it('is refused in words: no machine is linked here to carry it to', async () => {
    const { subject, did } = world()
    const answer = await subject.carry({ machine: 'ipax', do: 'look' }, 'p')
    expect(answer).toMatchObject({
      machine: 'ipax',
      accounts: null,
      said: 'No machine called ipax is linked here.',
      trouble: true,
    })
    expect(did).toEqual([])
  })
})

describe('what a terminal beside `tade serve` asked of the accounts', () => {
  it('is done on the beat with the workbench’s own act, answered, and the window follows it', async () => {
    const { subject, did, home } = world()
    const id = await requestAccount(home, { do: 'use', harness: 'claude-code', account: 'work' })
    const waiting = awaitAccount(home, id, { takeMs: 2_000, doMs: 2_000, everyMs: 10 })
    await subject.takeRequests()
    expect(await waiting).toEqual({ ok: true, named: 'work' })
    expect(did).toEqual([
      { what: 'useAccount', with: ['claude-code', 'work', undefined] },
      { what: 'use', with: [] },
      { what: 'reread', with: [] },
    ])
  })
})
