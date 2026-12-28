import { describe, expect, it } from 'vitest'
import { type Config, ConfigSchema } from '../src/config.ts'
import { parseConfig } from '../src/config-file.ts'
import {
  freelyTold,
  linkedTo,
  linksInUse,
  mayBeSent,
  mayRunOn,
  moveRefused,
  type Sender,
  senderOfTask,
  sendRefused,
} from '../src/links.ts'
import { accountFor, signInUse } from '../src/project.ts'
import { settingReach } from '../src/reach.ts'

// Which account may carry which project. Northwind has `ledger` and `ledger-web`, Bluefin has
// `tides`, and `notebook` is nobody's: every name here is made up.

const ACCOUNTS = {
  northwind: { harness: 'durable' },
  'bluefin-team': { harness: 'durable' },
  'bluefin-pro': { harness: 'durable' },
  spare: { harness: 'durable' },
  keyed: { harness: 'durable', kind: 'api-key' },
}

function config(over: Record<string, unknown> = {}, links = true): Config {
  return ConfigSchema.parse({
    accounts: ACCOUNTS,
    projects: {
      ledger: { root: '/src/ledger', ...(links ? { links: [{ account: 'northwind' }] } : {}) },
      'ledger-web': {
        root: '/src/ledger-web',
        ...(links ? { links: [{ account: 'northwind' }] } : {}),
      },
      tides: {
        root: '/src/tides',
        ...(links ? { links: [{ account: 'bluefin-team' }, { account: 'bluefin-pro' }] } : {}),
      },
      notebook: { root: '/src/notebook' },
    },
    ...over,
  })
}

const agent = (project: string): Sender => ({ projects: [project], agentOf: project })
const ORCHESTRATOR: Sender = { projects: [], every: true }
const CHAT: Sender = { projects: [] }

describe('a config with no links', () => {
  it('refuses nothing to anybody, and picks accounts as it always did', () => {
    const plain = config({ workers: { accounts: { durable: 'spare' } } }, false)
    expect(linksInUse(plain)).toBe(false)
    for (const account of [null, 'northwind', 'keyed', { provider: 'openai-codex' }])
      for (const sender of [agent('ledger'), agent('gone'), ORCHESTRATOR, CHAT])
        expect(sendRefused(plain, sender, account)).toBeNull()
    expect(moveRefused(plain, agent('ledger'), null, 'northwind')).toBeNull()
    expect(freelyTold(plain, agent('ledger'), 'northwind')).toBe(true)
    expect(accountFor(plain, 'ledger', 'durable')).toBe('spare')
  })

  it('is not changed by the mark alone', () => {
    const marked = config(
      { accounts: { ...ACCOUNTS, spare: { harness: 'durable', every_project: true } } },
      false,
    )
    expect(linksInUse(marked)).toBe(false)
    expect(sendRefused(marked, ORCHESTRATOR, 'northwind')).toBeNull()
  })
})

describe('may an agent of this project run on this account', () => {
  it('only where the project links it, on any of several', () => {
    const c = config()
    expect(linkedTo(c, 'tides')).toEqual(['bluefin-team', 'bluefin-pro'])
    expect(mayRunOn(c, 'tides', 'bluefin-team')).toBe(true)
    expect(mayRunOn(c, 'tides', 'bluefin-pro')).toBe(true)
    expect(mayRunOn(c, 'tides', 'northwind')).toBe(false)
    expect(mayRunOn(c, 'tides', 'spare')).toBe(false)
    expect(mayRunOn(c, 'tides', null)).toBe(false)
  })

  it('and a project with none, on any account nobody links', () => {
    const c = config()
    expect(mayRunOn(c, 'notebook', 'spare')).toBe(true)
    expect(mayRunOn(c, 'notebook', null)).toBe(true)
    expect(mayRunOn(c, 'notebook', 'northwind')).toBe(false)
  })

  it('never by the mark: an agent needs a link', () => {
    const c = config({
      accounts: { ...ACCOUNTS, spare: { harness: 'durable', every_project: true } },
    })
    expect(mayBeSent(c, 'ledger', 'spare')).toBe(true)
    expect(mayRunOn(c, 'ledger', 'spare')).toBe(false)
    expect(sendRefused(c, agent('ledger'), 'spare')).toContain('tade links add ledger spare')
  })

  it('not where it cannot be told: a project that is not open, or another provider', () => {
    const c = config()
    expect(mayRunOn(c, 'gone', 'spare')).toBe(false)
    expect(sendRefused(c, agent('gone'), 'spare')).toContain('Open gone again')
    expect(sendRefused(c, agent('ledger'), { provider: 'openai-codex' })).toContain(
      'only Claude accounts can be linked',
    )
    // Nobody links it, so a project with none runs there as it did.
    expect(sendRefused(c, agent('notebook'), { provider: 'openai-codex' })).toBeNull()
  })

  it('takes an API-key account for the own sign-in, which is what its requests go out on', () => {
    const c = config({
      projects: {
        ledger: { root: '/src/ledger', links: [{ account: 'default' }] },
        tides: { root: '/src/tides', links: [{ account: 'keyed' }] },
      },
    })
    expect(mayRunOn(c, 'ledger', 'keyed')).toBe(true)
    expect(linkedTo(c, 'tides')).toEqual([])
    expect(mayRunOn(c, 'tides', 'keyed')).toBe(false)
  })

  it('and new agents start on a linked one: the one chosen where it is linked, else the first', () => {
    const c = config({ workers: { accounts: { durable: 'northwind' } } })
    expect(accountFor(c, 'tides', 'durable')).toBe('bluefin-team')
    expect(accountFor(c, 'tides', 'durable', 'bluefin-pro')).toBe('bluefin-pro')
    expect(accountFor(c, 'tides', 'durable', 'northwind')).toBe('bluefin-team')
    expect(accountFor(c, 'notebook', 'durable')).toBe('northwind')
    expect(signInUse(c, 'durable', 'bluefin-team').projects).toEqual(['tides'])
  })
})

describe('may this account be sent this project’s content', () => {
  it('says why not in words, with what to do', () => {
    const why = sendRefused(config(), { projects: ['ledger', 'tides'] }, 'northwind')
    expect(why).toBe(
      'This conversation has ledger and tides in it, and northwind is linked only to ledger and ledger-web. Start a new conversation, or link this one with `tade links add tides northwind`.',
    )
    expect(sendRefused(config(), { projects: ['ledger', 'ledger-web'] }, 'northwind')).toBeNull()
  })

  it('an orchestrator needs the mark, and with it needs no link', () => {
    const c = config({
      accounts: { ...ACCOUNTS, spare: { harness: 'durable', every_project: true } },
    })
    expect(sendRefused(c, ORCHESTRATOR, 'spare')).toBeNull()
    expect(sendRefused(c, ORCHESTRATOR, 'northwind')).toContain(
      '`tade accounts every-project northwind on`',
    )
    expect(sendRefused(c, ORCHESTRATOR, null)).toContain('`tade accounts every-project default on`')
  })

  it('a linked account carries no chat about nothing, and an unlinked one does', () => {
    expect(sendRefused(config(), CHAT, 'northwind')).toContain('about none of them')
    expect(sendRefused(config(), CHAT, 'spare')).toBeNull()
    expect(senderOfTask('chats/3')).toEqual({ projects: [] })
    expect(senderOfTask('ledger/fix')).toEqual({ projects: ['ledger'], agentOf: 'ledger' })
  })

  it('lets the orchestrator write freely only where nothing of a company’s is reached', () => {
    const c = config({
      accounts: { ...ACCOUNTS, spare: { harness: 'durable', every_project: true } },
    })
    expect(freelyTold(c, { agentOf: 'ledger' }, 'northwind')).toBe(false)
    expect(freelyTold(c, { agentOf: 'notebook' }, 'spare')).toBe(true)
    expect(freelyTold(c, { agentOf: 'notebook' }, null)).toBe(false)
    // So one that ran there takes every project with it, and may not move to where they may not go.
    expect(moveRefused(c, agent('notebook'), 'spare', null)).toContain('every project')
    expect(moveRefused(c, agent('tides'), 'bluefin-team', 'bluefin-pro')).toBeNull()
    expect(moveRefused(c, agent('tides'), 'bluefin-team', 'northwind')).toContain('tides is linked')
  })
})

describe('links in the file', () => {
  const read = (yaml: string) => parseConfig(yaml)

  it('names an account that is not there by the row it is in', () => {
    const bad = read('projects:\n  tides: { root: /t, links: [{ account: nobody }] }\n')
    expect(bad.ok ? [] : bad.issues.map((one) => one.path)).toEqual([
      'projects.tides.links.0.account',
    ])
  })

  it('says a link that does nothing, and a choice that is not linked', () => {
    const c = read(
      [
        'accounts:',
        '  keyed: { harness: durable, kind: api-key }',
        '  team: { harness: durable }',
        '  other: { harness: durable }',
        'projects:',
        '  tides:',
        '    root: /t',
        '    links: [{ account: keyed }, { account: team }]',
        '    accounts: { durable: other }',
        '',
      ].join('\n'),
    )
    const said = c.ok ? c.warnings.join('\n') : ''
    expect(said).toContain('projects.tides.links names keyed')
    expect(said).toContain('projects.tides.accounts names other')
  })

  it('an empty list is an answer: nothing of it runs anywhere', () => {
    const c = config({ projects: { tides: { root: '/t', links: [] } } })
    expect(linksInUse(c)).toBe(true)
    expect(sendRefused(c, agent('tides'), null)).toContain('no account that can run it')
  })
})

describe('who may make a link or give the mark', () => {
  it('the person alone: no words of theirs reach either through the orchestrator', () => {
    for (const path of [
      'projects.tides.links',
      'projects.tides.links.0.account',
      'accounts.spare.every_project',
      'workers.own_every_project',
    ])
      expect(settingReach(path).reach, path).toBe('never')
    expect(settingReach('accounts.spare.harness').reach).toBe('asked')
  })
})
