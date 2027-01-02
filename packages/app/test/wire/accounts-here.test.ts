import { ConfigSchema, KEYS_AND_AGENTS } from '@tade/core'
import { awaitAccount, requestAccount } from '@tade/workbench/account-requests'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { type AppState, initialState } from '../../src/model.ts'
import { AccountsHere, awayOf } from '../../src/wire/accounts-here.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { cardsOf, ProjectsHere } from '../../src/wire/projects-here.ts'

// Settings › Accounts for this machine, as this window answers its door
// (`/api/accounts`) for the person's own phone: through the workbench's own
// acts, and what a terminal beside a running `tade serve` asked, done on the
// beat. A call naming another machine is refused in words.
//
// Built by hand, as `web-sign-in.test.ts` beside it is: what this subject does
// is ask the client, and a real window answers that with a real PTY.

const VIEW = {
  harness: 'durable',
  name: 'work',
  ownName: null,
  kind: 'subscription' as const,
  whose: 'anthropic',
  endpoint: null,
  model: null,
  everyProject: true,
  company: null,
  carries: 'shop',
  folder: '~/.claude-work',
  canAdd: true,
  why: null,
  status: {
    signedIn: true,
    who: 'amir@example.com',
    plan: 'Max',
    method: 'claude.ai',
    problem: null,
  },
  limits: { at: 0, windows: [{ minutes: 300, used: 42, resetsAt: 0 }] },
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
    setAccountFolder: act('setAccountFolder', 'work runs there.'),
    moveOwnSignIn: act('moveOwnSignIn', 'home is an account now.'),
    useOwnSignIn: act('useOwnSignIn', 'Your own sign-in is off.'),
    orchestratorSignIn: () => null,
    log: { append: async (line: unknown) => void journal.push(line) },
  }
  const wire = {
    opts: {
      config: ConfigSchema.parse({
        projects: {
          shop: { root: '/tmp/shop', links: [{ account: 'work' }] },
          docs: { root: '/tmp/docs' },
        },
        accounts: {
          work: { harness: 'durable', every_project: true },
          side: { harness: 'durable' },
          ds: { harness: 'durable', kind: 'api-key', provider: 'deepseek' },
        },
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
    moveThinker: () => did.push({ what: 'moveThinker', with: [] }),
    setTade: async (account: string, device: string) => {
      did.push({ what: 'setTade', with: [account, device] })
      return `Saved. The orchestrator starts again as ${account}.`
    },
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
  it('says every harness’s sign-ins with the plan used', async () => {
    const { subject } = world()
    const answer = await subject.carry({ do: 'look' }, 'phone1')
    expect(answer.said).toBeNull()
    expect(answer.keys).toBe(KEYS_AND_AGENTS)
    expect(answer.accounts).toEqual([
      {
        harness: 'durable',
        title: 'Accounts',
        name: 'work',
        ownName: null,
        kind: 'subscription',
        endpoint: null,
        model: null,
        provider: 'Claude',
        everyProject: true,
        company: null,
        carries: 'shop',
        forTade: false,
        folder: '~/.claude-work',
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

  it('puts a custom endpoint’s default model on the accounts door', () => {
    const card = awayOf({
      ...VIEW,
      kind: 'endpoint',
      endpoint: 'https://llm.example.com/v1',
      model: 'qwen3',
    })
    expect(card).toMatchObject({ endpoint: 'https://llm.example.com/v1', model: 'qwen3' })
  })

  it('carries a press out with the workbench’s own act, the window following what it wrote, written down as the device’s', async () => {
    const { subject, did, journal } = world()
    const answer = await subject.carry({ do: 'use', harness: 'durable', account: 'work' }, 'phone1')
    expect(answer.said).toBe('New agents run as work.')
    expect(answer.trouble).toBe(false)
    expect(did).toEqual([
      { what: 'useAccount', with: ['durable', 'work'] },
      { what: 'use', with: [] },
      { what: 'reread', with: [] },
    ])
    await settle()
    expect(journal).toEqual([
      { type: 'web_did', detail: { device: 'phone1', verb: 'account use', state: 'done' } },
    ])
    await subject.carry({ do: 'add', harness: 'durable', name: 'Ci', kind: 'api-key' }, 'p')
    await subject.carry({ do: 'key', account: 'ci', key: 'sk-test' }, 'p')
    await subject.carry({ do: 'name', harness: 'durable', name: '' }, 'p')
    expect(did.filter((one) => !['use', 'reread'].includes(one.what))).toEqual([
      { what: 'useAccount', with: ['durable', 'work'] },
      { what: 'addAccount', with: [{ name: 'Ci', harness: 'durable', kind: 'api-key' }] },
      { what: 'saveAccountKey', with: ['ci', 'sk-test'] },
      // An empty name takes the name away.
      { what: 'nameOwnSignIn', with: ['durable', null] },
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

describe('what a terminal beside `tade serve` asked of the accounts', () => {
  it('is done on the beat with the workbench’s own act, answered, and the window follows it', async () => {
    const { subject, did, home } = world()
    const id = await requestAccount(home, { do: 'use', harness: 'durable', account: 'work' })
    const waiting = awaitAccount(home, id, { takeMs: 2_000, doMs: 2_000, everyMs: 10 })
    await subject.takeRequests()
    expect(await waiting).toEqual({ ok: true, named: 'work' })
    expect(did).toEqual([
      { what: 'useAccount', with: ['durable', 'work', undefined] },
      { what: 'use', with: [] },
      { what: 'reread', with: [] },
    ])
  })
})

describe('folders and the own sign-in, from a phone', () => {
  it('are the workbench’s acts, said in its words, the orchestrator moved where it was on it', async () => {
    const { subject, did } = world()
    const press = (call: Parameters<typeof subject.carry>[0]) => subject.carry(call, 'phone1')
    expect(
      await press({ do: 'folder', account: 'work', folder: ' ~/.claude-work ' }),
    ).toMatchObject({ said: 'work runs there.', trouble: false, own: true })
    await press({ do: 'folder', account: 'work', folder: '' })
    expect(did.filter((one) => one.what === 'moveThinker')).toEqual([])
    await press({ do: 'move-own', folder: '~/.claude-home', name: '' })
    await press({ do: 'own', on: false })
    const added = await press({
      do: 'add',
      harness: 'durable',
      name: 'two',
      kind: 'subscription',
      folder: '~/.claude-two',
    })
    expect(added.said).toBe('two is added, in ~/.claude-two.')
    expect(did.filter((one) => !['use', 'reread'].includes(one.what))).toEqual([
      { what: 'setAccountFolder', with: ['work', '~/.claude-work'] },
      { what: 'setAccountFolder', with: ['work', null] },
      { what: 'moveOwnSignIn', with: [{ folder: '~/.claude-home', name: null }] },
      { what: 'moveThinker', with: [] },
      { what: 'useOwnSignIn', with: [false] },
      {
        what: 'addAccount',
        with: [{ name: 'two', harness: 'durable', kind: 'subscription', folder: '~/.claude-two' }],
      },
    ])
  })

  it('moves Tade only to an account allowed to see every project, through the settings path', async () => {
    const { subject, did } = world()
    const look = await subject.carry({ do: 'look' }, 'phone1')
    expect(look.tade.offers).toEqual([
      { account: null, words: 'your own sign-in', off: 'not allowed to see every project' },
      { account: 'work', words: 'work', off: '' },
      { account: 'side', words: 'side', off: 'not allowed to see every project' },
      { account: 'ds', words: 'ds', off: 'can’t yet: a key account' },
    ])
    const refused = await subject.carry({ do: 'tade', account: 'side' }, 'phone1')
    expect(refused).toMatchObject({ trouble: true })
    expect(refused.said).toContain('not allowed to see every project')
    expect(did.some((one) => one.what === 'setTade')).toBe(false)
    const moved = await subject.carry({ do: 'tade', account: 'work' }, 'phone1')
    expect(moved).toMatchObject({ trouble: false })
    expect(did).toContainEqual({ what: 'setTade', with: ['work', 'phone1'] })
  })

  it('adds an account of the provider asked for, and offers every provider Add knows', async () => {
    const { subject, did } = world()
    const look = await subject.carry({ do: 'look' }, 'phone1')
    expect(look.providers.map((one) => one.title)).toEqual(
      expect.arrayContaining(['Claude', 'DeepSeek', 'OpenRouter']),
    )
    await subject.carry(
      { do: 'add', harness: 'durable', name: 'ds2', kind: 'api-key', provider: 'deepseek' },
      'phone1',
    )
    expect(did.find((one) => one.what === 'addAccount')?.with[0]).toMatchObject({
      name: 'ds2',
      kind: 'api-key',
      provider: 'deepseek',
    })
  })
})

describe('this machine’s projects, at its door', () => {
  const config = ConfigSchema.parse({
    projects: {
      atlas: { root: '/a', links: [{ account: 'work', model: 'opus', for: ['large'] }] },
      lumen: { root: '/l' },
    },
    accounts: { work: { harness: 'durable' }, side: { harness: 'durable' } },
    // Off, so side is the one account no project links and linking it strands lumen.
    workers: { own_sign_in: false },
  })

  it('draws each project with what it may run on, by the rules, and what may be linked', () => {
    const [atlas, lumen] = cardsOf(config, (account) =>
      account === 'side' ? [{ id: 'claude-sonnet-5-6', name: 'Sonnet 5.6', levels: ['low'] }] : [],
    )
    expect(atlas?.runsOn).toBe('work (linked)')
    expect(atlas?.work[0]?.rows).toEqual([
      {
        at: 1,
        row: 1,
        account: 'work',
        model: 'opus',
        thinking: '',
        when: 'always',
        takes: 'always',
        off: '',
      },
    ])
    expect(atlas?.uses).toEqual([{ account: 'work', models: [] }])
    expect(atlas?.offers).toEqual([
      {
        account: 'side',
        off: '',
        models: [{ id: 'claude-sonnet-5-6', name: 'Sonnet 5.6', levels: ['low'] }],
      },
    ])
    expect(lumen?.runsOn).toBe('Nothing linked. It can run on accounts no project links: side.')
  })

  it('links only what was read, through the workbench’s two steps, and says what it strands', async () => {
    const asked: unknown[][] = []
    const client = {
      config,
      linkingSays: async (change: unknown) => {
        asked.push(['says', change])
        return 'side will carry atlas.'
      },
      link: async (change: unknown, seen: string) => {
        asked.push(['link', change, seen])
        return 'linked'
      },
      modelsOf: () => null,
      log: { append: async () => {} },
    }
    const wire = { opts: { config, client }, note: () => {} } as unknown as Wiring
    const used: number[] = []
    const subject = new ProjectsHere(wire, { use: () => void used.push(1) })
    const says = await subject.carry({ do: 'says', project: 'atlas', account: 'side' }, 'phone1')
    expect(says.seen).toBe('side will carry atlas.')
    expect(says.said).toContain('lumen will have nothing to run on until you link an account.')
    const done = await subject.carry(
      { do: 'link', project: 'atlas', account: 'side', for: ['medium'], seen: says.seen ?? '' },
      'phone1',
    )
    expect(done).toMatchObject({ said: 'linked', trouble: false })
    expect(asked.at(-1)).toEqual([
      'link',
      { do: 'link', project: 'atlas', account: 'side', for: ['medium'] },
      'side will carry atlas.',
    ])
    expect(used).toHaveLength(1)
  })

  it('changes one link’s model and thinking only by what was read', async () => {
    const asked: unknown[][] = []
    const client = {
      config,
      linkingSays: async (change: unknown) => {
        asked.push(['says', change])
        return 'New agents will run it.'
      },
      link: async (change: unknown, seen: string) => {
        asked.push(['link', change, seen])
        return 'atlas runs it.'
      },
      modelsOf: (account: string | null) =>
        account === 'work'
          ? {
              readAt: 1,
              models: [
                { id: 'claude-code/claude-opus-5-6', name: 'Opus 5.6', thinkingLevels: ['high'] },
                { id: 'claude-code/claude-opus-5-6[1m]', name: 'Opus 5.6, 1M' },
              ],
            }
          : null,
      log: { append: async () => {} },
    }
    const wire = { opts: { config, client }, note: () => {} } as unknown as Wiring
    const used: number[] = []
    const subject = new ProjectsHere(wire, { use: () => void used.push(1) })
    const look = await subject.carry({ do: 'look' }, 'phone1')
    expect(look.projects[0]?.uses[0]?.models).toEqual([
      { id: 'opus', name: 'Newest Opus', levels: [] },
      { id: 'claude-opus-5-6', name: 'Opus 5.6', levels: ['high'] },
    ])
    expect(look.levels).toContain('xhigh')
    const link = { project: 'atlas', row: 1, account: 'work', was: 'opus' }
    const to = { ...link, model: 'claude-opus-5-6', thinking: 'high' as const }
    const says = await subject.carry({ do: 'says-relink', ...to }, 'phone1')
    expect([says.seen, used.length]).toEqual(['New agents will run it.', 0])
    await subject.carry({ do: 'relink', ...to, seen: says.seen ?? '' }, 'phone1')
    expect(asked.at(-1)).toEqual(['link', { do: 'relink', ...to }, 'New agents will run it.'])
    expect(used).toHaveLength(1)
  })

  it('changes a group only by what was read, and says every group, Tade’s own among them', async () => {
    const asked: unknown[][] = []
    const grouped = ConfigSchema.parse({
      projects: {
        atlas: { root: '/a', group: 'gale', links: [{ account: 'gale-team' }] },
        lumen: { root: '/l' },
      },
      accounts: { 'gale-team': { harness: 'durable', company: 'gale' } },
      groups: { gale: { title: 'Gale', company: true, orchestrator: { account: 'gale-team' } } },
      orchestrator: { per_company: true },
    })
    const journal: { detail?: unknown }[] = []
    const client = {
      config: grouped,
      linkingSays: async (change: unknown) => {
        asked.push(['says', change])
        return 'Gale is no longer kept apart.'
      },
      link: async (change: unknown, seen: string) => {
        asked.push(['link', change, seen])
        return 'done'
      },
      modelsOf: () => null,
      log: { append: async (line: { detail?: unknown }) => void journal.push(line) },
    }
    const wire = { opts: { config: grouped, client }, note: () => {} } as unknown as Wiring
    const used: number[] = []
    const subject = new ProjectsHere(wire, { use: () => void used.push(1) })
    const look = await subject.carry({ do: 'look' }, 'phone1')
    expect(look.several).toBe(true)
    expect(look.groups[0]).toMatchObject({ id: 'gale', projects: ['atlas'], company: true })
    expect(look.tade).toMatchObject({ name: 'Tade', projects: ['lumen'] })
    expect(look.accounts).toContain('gale-team')
    const change = { do: 'company' as const, group: 'gale', on: false }
    const says = await subject.carry({ do: 'says-group', change }, 'phone1')
    expect(says.seen).toBe('Gale is no longer kept apart.')
    // Read and not done: nothing is written down, and nobody's settings moved.
    expect([journal.length, used.length]).toEqual([0, 0])
    await subject.carry({ do: 'group', change, seen: says.seen ?? '' }, 'phone1')
    expect(asked.at(-1)).toEqual(['link', change, 'Gale is no longer kept apart.'])
    expect([journal.length, used.length]).toEqual([1, 1])
  })
})
