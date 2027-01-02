import { describe, expect, it } from 'vitest'
import {
  accountUnsaid,
  accountUseWarnings,
  type Config,
  ConfigSchema,
  firstChoices,
  mayMoveTo,
  orchestratorOn,
  orchestratorUnsaid,
  ownByName,
  ownUsedSaid,
  parseConfig,
  rowsTaken,
  TADE,
} from '../src/index.ts'

// When an account is used (`account-use.ts`): the own sign-in where nobody says, what counts as
// having said, what starts nothing with that off, and where work may move by itself.

const config = (over: Record<string, unknown> = {}): Config => ConfigSchema.parse(over)
const TWO = {
  work: { harness: 'durable' },
  spare: { harness: 'durable' },
}
const shop = (over: Record<string, unknown> = {}) => ({ shop: { root: '/s', ...over } })

describe('whose account new work runs as', () => {
  it('needs no saying with one sign-in, nor beside a key account, which runs nothing', () => {
    expect(accountUnsaid(config({ projects: shop() }), 'shop')).toBeNull()
    const keyed = config({
      accounts: { ci: { harness: 'durable', kind: 'api-key' } },
      projects: shop(),
    })
    expect(accountUnsaid(keyed, 'shop')).toBeNull()
  })

  it('is the own sign-in with more than one and nothing said, which refuses nothing', () => {
    expect(accountUnsaid(config({ accounts: TWO, projects: shop() }), 'shop')).toBeNull()
    expect(accountUnsaid(config({ accounts: TWO }), null)).toBeNull()
  })

  it('is refused only with the own sign-in off and nothing said, with how to say it', () => {
    const off = { accounts: TWO, workers: { own_sign_in: false } }
    const why = accountUnsaid(config({ ...off, projects: shop() }), 'shop')
    expect(why).toContain('which is turned off, so nothing was started')
    expect(why).toContain('tade accounts use <account> --project shop')
    expect(accountUnsaid(config(off), null)).toContain('new work would run as your own sign-in')
  })

  it('is said on the Accounts page where it is the own one and nobody named it', () => {
    const said = (over: Record<string, unknown>) =>
      ownUsedSaid(config({ accounts: TWO, ...over })) ?? ''
    expect(said({})).toContain('new agents and the orchestrator run as your own sign-in')
    expect(said({ workers: { default_names: { durable: 'main' } } })).toContain('run as main')
    expect(said({ workers: { accounts: { durable: 'work' } } })).toContain(
      'the orchestrator runs as your own sign-in',
    )
    const named = { orchestrator: { account: 'work' } }
    expect(said({ ...named, workers: { accounts: { durable: 'work' } } })).toBe('')
    expect(said({ workers: { own_sign_in: false } })).toBe('')
    expect(ownUsedSaid(config())).toBeNull()
  })

  it('is said by the project, its group, its links, its size or the machine', () => {
    const said = (over: Record<string, unknown>, size?: string) =>
      accountUnsaid(
        config({
          accounts: TWO,
          projects: shop(),
          ...over,
          workers: { own_sign_in: false, ...(over.workers as object) },
        }),
        'shop',
        size,
      )
    expect(said({ projects: shop({ accounts: { durable: 'work' } }) })).toBeNull()
    expect(said({ projects: shop({ links: [{ account: 'work' }] }) })).toBeNull()
    expect(
      said({
        projects: shop({ group: 'g' }),
        groups: { g: { accounts: { durable: 'default' } } },
      }),
    ).toBeNull()
    expect(said({}, 'spare')).toBeNull()
    expect(said({ workers: { accounts: { durable: 'default' } } })).toBeNull()
  })
})

describe('the first account added', () => {
  it('writes down that what ran on the own sign-in still does, and no later one does', () => {
    expect(firstChoices(config(), 'endpoint')).toEqual([
      { key: 'workers.accounts.durable', value: 'default' },
      { key: 'orchestrator.account', value: 'default' },
    ])
    expect(firstChoices(config(), 'api-key')).toEqual([])
    expect(firstChoices(config({ accounts: TWO }), 'subscription')).toEqual([])
  })

  it('makes the own sign-in something a page writes by name', () => {
    expect(ownByName(config(), 'workers.accounts.durable', '')).toBe('')
    const two = config({ accounts: TWO })
    expect(ownByName(two, 'workers.accounts.durable', '')).toBe('default')
    expect(ownByName(two, 'orchestrator.account', '')).toBe('default')
    expect(ownByName(two, 'projects.shop.accounts.durable', '')).toBe('')
  })
})

describe('an orchestrator', () => {
  it('runs as the own sign-in where nobody says, and is refused only with that off', () => {
    expect(orchestratorUnsaid(config())).toBeNull()
    expect(orchestratorUnsaid(config({ accounts: TWO }))).toBeNull()
    const off = { accounts: TWO, workers: { own_sign_in: false } }
    expect(orchestratorUnsaid(config(off))).toContain('which is turned off')
    expect(orchestratorUnsaid(config({ ...off, orchestrator: { account: 'work' } }))).toBeNull()
  })

  it('goes on as another only while its own is full, and only as one named for it', () => {
    const on = (when_full: string[] | undefined, full: (string | null)[]) =>
      orchestratorOn(
        config({
          accounts: TWO,
          orchestrator: { account: 'work', ...(when_full ? { when_full } : {}) },
        }),
        TADE,
        (one) => full.includes(one),
      )
    expect(on(undefined, ['work'])).toBe('work')
    expect(on(['spare', 'default'], [])).toBe('work')
    expect(on(['spare', 'default'], ['work'])).toBe('spare')
    expect(on(['spare', 'default'], ['work', 'spare'])).toBeNull()
    expect(on(['spare'], ['work', 'spare'])).toBe('work')
  })
})

describe('where work may move by itself', () => {
  it('is an account named in workers.swap.to, or nowhere', () => {
    expect(mayMoveTo(config({ accounts: TWO }), undefined, 'spare')).toBe(false)
    const named = config({
      accounts: TWO,
      projects: shop(),
      workers: { swap: { to: ['spare', 'default'] } },
    })
    expect(mayMoveTo(named, { agentOf: 'shop' }, 'spare')).toBe(true)
    expect(mayMoveTo(named, { agentOf: 'shop' }, null)).toBe(true)
    expect(mayMoveTo(named, { agentOf: 'shop' }, 'work')).toBe(false)
  })

  it('is a linked project’s own links that take it by themselves, whatever the machine names', () => {
    const linked = (when?: string) =>
      config({
        accounts: TWO,
        projects: shop({
          links: [{ account: 'work' }, { account: 'spare', ...(when ? { when } : {}) }],
        }),
        workers: { swap: { to: ['spare'] } },
      })
    for (const [when, may] of [
      [undefined, false],
      ['asked', false],
      ['full', true],
      ['always', true],
    ] as const)
      expect(mayMoveTo(linked(when), { agentOf: 'shop' }, 'spare'), String(when)).toBe(may)
  })

  it('warns of a swap that names nowhere', () => {
    expect(accountUseWarnings(config({ workers: { swap: { enabled: true } } })).join()).toContain(
      'workers.swap.to',
    )
    expect(accountUseWarnings(config())).toEqual([])
  })
})

describe('when a link takes work', () => {
  it('is always for the first, as each says for the rest, and unsaid where one does not', () => {
    const c = config({
      accounts: TWO,
      projects: shop({
        links: [{ account: 'work' }, { account: 'spare', when: 'full' }, { account: 'default' }],
      }),
    })
    expect(rowsTaken(c, 'shop', 'large').map((one) => one.when)).toEqual([
      'always',
      'full',
      'unsaid',
    ])
  })

  it('takes only the words there are, saying which link', () => {
    const read = parseConfig(
      'accounts: { work: { harness: durable } }\nprojects:\n  shop: { root: /s, links: [{ account: work, when: sometimes }] }\n',
    )
    expect(read.ok ? null : read.issues[0]?.path).toBe('projects.shop.links.0.when')
    const next = parseConfig(
      'accounts: { work: { harness: durable } }\norchestrator: { account: work, when_full: [gone] }\n',
    )
    expect(next.ok ? null : next.issues[0]?.path).toMatch(/^orchestrator\.when_full/)
  })
})
