import { ConfigSchema } from '@tade/core'
import type { AccountsAnswer, ProjectsAnswer, WebAccounts, WebProjects } from '@tade/web'
import { describe, expect, it } from 'vitest'
import { cardReads, cardsRev } from '../../src/wire/card-reads.ts'

// Settings' card pages for a device (`card-reads.ts`): each answer the route's own with a `rev`,
// every word cleaned by itself, and a press refused on a screen drawn before they changed.

const KEY = 'sk-ant-api03-CARDREADSKEY0123456789abcdefghijklmnopqrstuvwxyz'

const config = ConfigSchema.parse({
  projects: { shop: { root: '/p/shop' } },
  accounts: { work: { harness: 'durable', folder: '~/.claude-work' } },
})

function answer(over: Partial<AccountsAnswer> = {}): AccountsAnswer {
  return {
    accounts: [
      {
        harness: 'durable',
        title: 'Accounts',
        name: 'work',
        ownName: null,
        kind: 'subscription',
        endpoint: null,
        model: null,
        provider: 'Claude',
        everyProject: false,
        company: null,
        carries: 'every project',
        forTade: true,
        folder: '/Users/somebody/.claude-work',
        canAdd: true,
        why: null,
        signedIn: true,
        who: 'somebody@example.com',
        plan: 'max',
        problem: `it said ${KEY}`,
        models: '9 models, read 2h ago',
        windows: [],
        agents: 0,
        forNewAgents: true,
        projects: [],
        canSignIn: true,
        install: null,
      },
    ],
    own: true,
    ownName: null,
    tade: { account: 'work', offers: [], next: [] },
    machine: [],
    providers: [],
    said: null,
    trouble: false,
    keys: '',
    ...over,
  }
}

function subject(held = { config }) {
  const pressed: unknown[] = []
  const accounts: WebAccounts = {
    carry: async (call) => {
      pressed.push(call)
      return call.do === 'look' ? answer() : answer({ said: 'office is renamed.' })
    },
  }
  const projects: WebProjects = {
    carry: async (call) => {
      pressed.push(call)
      return {
        projects: [],
        groups: [],
        tade: { name: 'Tade', projects: [], account: 'work', held: '' },
        several: false,
        accounts: ['work'],
        own: 'you',
        levels: [],
        said: call.do === 'says' ? 'work will carry shop.' : null,
        trouble: false,
        ...(call.do === 'says' ? { seen: 'work will carry shop.' } : {}),
      } satisfies ProjectsAnswer
    },
  }
  const reads = cardReads({ accounts, projects, config: () => held.config, known: () => [KEY] })
  return { reads, pressed, held }
}

describe('Settings’ card pages for a device', () => {
  it('says each page with the rev of what it is drawn from, every field kept and every key taken out', async () => {
    const { reads } = subject()
    const said = JSON.parse((await reads.read('accounts', '', 'phone1')) ?? 'null')
    expect(said.rev).toBe(cardsRev(config))
    const [work] = said.accounts
    // A folder's path is hidden, and nothing after it goes with it.
    expect(work.folder).not.toContain('somebody')
    expect([work.signedIn, work.who, work.plan, work.models]).toEqual([
      true,
      'somebody@example.com',
      'max',
      '9 models, read 2h ago',
    ])
    expect(JSON.stringify(said)).not.toContain(KEY.slice(20, 40))
  })

  it('reads what a link would do only for a says, and refuses any other query', async () => {
    const { reads, pressed } = subject()
    const says = JSON.stringify({ do: 'says', project: 'shop', account: 'work' })
    const would = JSON.parse(
      (await reads.read('projects', `says=${encodeURIComponent(says)}`, 'p')) ?? '{}',
    )
    expect(would.seen).toBe('work will carry shop.')
    expect(pressed.at(-1)).toEqual({ do: 'says', project: 'shop', account: 'work' })
    // What changing a link's model or thinking would do is read the same way (`linkEdits`).
    const relink = { do: 'says-relink', project: 'shop', row: 1, account: 'work', thinking: 'low' }
    await reads.read('projects', `says=${encodeURIComponent(JSON.stringify(relink))}`, 'p')
    expect(pressed.at(-1)).toEqual(relink)
    const link = JSON.stringify({ do: 'link', project: 'shop', account: 'work', seen: 'x' })
    for (const query of [
      `says=${encodeURIComponent(link)}`,
      'says=nope',
      'path=x',
      'says=%7B%7D&x=1',
    ])
      expect(await reads.read('projects', query, 'p'), query).toBeNull()
    expect(await reads.read('accounts', 'x=1', 'p')).toBeNull()
  })

  it('presses at the rev it said, and refuses a screen drawn before they changed with what holds now', async () => {
    const { reads, pressed, held } = subject()
    const rev = cardsRev(config)
    const done = await reads.accounts(
      { was: rev, press: { do: 'rename', account: 'work', name: 'office' } },
      { how: 'remote', device: 'phone1' },
    )
    expect(done).toEqual({ did: true, rev, said: 'office is renamed.' })
    held.config = ConfigSchema.parse({
      ...config,
      projects: { ...config.projects, more: { root: '/m' } },
    })
    await expect(
      reads.projects(
        { was: rev, press: { do: 'unlink', project: 'shop', account: 'work' } },
        { how: 'remote', device: 'phone1' },
      ),
    ).rejects.toMatchObject({ name: 'Moved', rev: cardsRev(held.config) })
    expect(pressed.filter((one) => (one as { do: string }).do === 'unlink')).toHaveLength(0)
  })
})
