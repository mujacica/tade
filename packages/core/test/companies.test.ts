import { describe, expect, it } from 'vitest'
import { accountsOfCompany, companiesOf, companyOfAccount } from '../src/companies.ts'
import { type Config, ConfigSchema } from '../src/config.ts'
import { parseConfig } from '../src/config-file.ts'
import { connectionGiven, envGiven, mayKnowOf } from '../src/given.ts'
import { groupWrites, neverMoved } from '../src/group-writes.ts'
import { answersFor, companyOf, projectsTold } from '../src/groups.ts'
import {
  linkedTo,
  linkedWho,
  linksInUse,
  mayBeSent,
  mayRunOn,
  type Sender,
  seesEveryProject,
  sendRefused,
} from '../src/links.ts'
import { accountsOffered, ownMovedTo } from '../src/own-sign-in.ts'
import { accountFor } from '../src/project.ts'
import { settingReach } from '../src/reach.ts'
import { settingsOf } from '../src/settings.ts'

// Companies: Northwind has `ledger` and `ledger-web`, Bluefin has `tides`, and `notebook` is
// nobody's. Every name here is made up.

function config(over: Record<string, unknown> = {}, company = true): Config {
  return ConfigSchema.parse({
    accounts: {
      'nw-agents': { harness: 'durable', ...(company ? { company: 'northwind' } : {}) },
      'nw-spare': { harness: 'durable', ...(company ? { company: 'northwind' } : {}) },
      'bf-team': { harness: 'durable', ...(company ? { company: 'bluefin' } : {}) },
      mine: { harness: 'durable', every_project: true },
      loose: { harness: 'durable' },
    },
    groups: {
      northwind: { title: 'Northwind', ...(company ? { company: true } : {}) },
      bluefin: { title: 'Bluefin', ...(company ? { company: true } : {}) },
      hobby: { title: 'Hobby' },
    },
    projects: {
      ledger: { root: '/src/ledger', group: 'northwind', links: [{ account: 'nw-agents' }] },
      'ledger-web': { root: '/src/ledger-web', group: 'northwind' },
      tides: { root: '/src/tides', group: 'bluefin', links: [{ account: 'bf-team' }] },
      notebook: { root: '/src/notebook', group: 'hobby' },
    },
    ...over,
  })
}
const agent = (project: string): Sender => ({ projects: [project], agentOf: project })

describe('whose an account and a project are', () => {
  it('is what each says, and an ordinary group is no company', () => {
    const c = config()
    expect(companiesOf(c)).toEqual(['northwind', 'bluefin'])
    expect(accountsOfCompany(c, 'northwind')).toEqual(['nw-agents', 'nw-spare'])
    expect(companyOf(c, 'ledger')).toBe('northwind')
    expect(companyOf(c, 'notebook')).toBeNull()
    expect(companyOfAccount(c, 'loose')).toBeNull()
    expect(companyOfAccount(config({ workers: { own_company: 'bluefin' } }), null)).toBe('bluefin')
  })

  it('is the group’s own, and never an answer of its projects', () => {
    expect(answersFor(config(), 'ledger')).not.toHaveProperty('company')
  })
})

describe('may this account be sent this project’s content', () => {
  it('yes where both are one company’s, linked or not', () => {
    const c = config()
    expect(mayBeSent(c, 'ledger', 'nw-spare')).toBe(true)
    expect(mayBeSent(c, 'ledger-web', 'nw-spare')).toBe(true)
    // An orchestrator there, with everything of the company's in it.
    expect(sendRefused(c, { projects: ['ledger', 'ledger-web'] }, 'nw-spare')).toBeNull()
  })

  it('never across companies, nor on an account of none without the mark', () => {
    const c = config()
    for (const [project, account] of [
      ['tides', 'nw-spare'],
      ['ledger', 'bf-team'],
      ['notebook', 'nw-spare'],
      ['ledger', 'loose'],
      ['ledger', null],
    ] as const)
      expect(mayBeSent(c, project, account), `${project} on ${account}`).toBe(false)
    expect(mayBeSent(c, 'ledger', 'mine')).toBe(true)
    expect(sendRefused(c, { projects: ['ledger', 'tides'] }, 'nw-spare')).toBe(
      "This conversation has ledger and tides in it, and nw-spare carries only Northwind's projects. Start a new conversation, or run it on an account that may be sent tides.",
    )
  })

  it('and a company’s account sees no more for being marked', () => {
    const c = config({
      accounts: {
        'nw-agents': { harness: 'durable', company: 'northwind', every_project: true },
        'bf-team': { harness: 'durable', company: 'bluefin' },
      },
    })
    expect(seesEveryProject(c, 'nw-agents')).toBe(false)
    expect(mayBeSent(c, 'tides', 'nw-agents')).toBe(false)
    expect(sendRefused(c, { projects: [], every: true }, 'nw-agents')).toContain('no company')
  })
})

describe('may this project’s agent run on this account', () => {
  it('only where the project links it, being one company’s or not', () => {
    const c = config()
    expect(mayRunOn(c, 'ledger', 'nw-agents')).toBe(true)
    expect(mayRunOn(c, 'ledger', 'nw-spare')).toBe(false)
    expect(sendRefused(c, agent('ledger'), 'nw-spare')).toContain('tade links add ledger nw-spare')
  })

  it('and a company’s project that links none runs nowhere, and says what to do', () => {
    const c = config()
    for (const account of [null, 'nw-agents', 'loose', 'mine'])
      expect(mayRunOn(c, 'ledger-web', account)).toBe(false)
    expect(sendRefused(c, agent('ledger-web'), 'nw-agents')).toContain(
      "ledger-web is Northwind's and links no account yet",
    )
  })

  it('a link to another’s account is no link, and is said', () => {
    const c = config({
      projects: {
        ledger: {
          root: '/l',
          group: 'northwind',
          links: [{ account: 'bf-team' }, { account: 'loose' }],
        },
        notebook: { root: '/n', links: [{ account: 'nw-spare' }] },
      },
    })
    expect(linkedTo(c, 'ledger')).toEqual([])
    expect(linkedTo(c, 'notebook')).toEqual([])
    const read = parseConfig(
      [
        'accounts: { bf-team: { harness: durable, company: bluefin } }',
        'groups: { northwind: { company: true }, bluefin: { company: true } }',
        'projects: { ledger: { root: /l, group: northwind, links: [{ account: bf-team }] } }',
        '',
      ].join('\n'),
    )
    expect(read.ok ? read.warnings.join() : '').toContain("bf-team, which is bluefin's")
  })

  it('a project of no company runs as it did, on an account of none', () => {
    const c = config()
    expect(mayRunOn(c, 'notebook', 'loose')).toBe(true)
    expect(mayRunOn(c, 'notebook', 'nw-spare')).toBe(false)
  })
})

describe('what a company’s project is given and offered', () => {
  it('is what a linked one is: a fixed list, no connection, and no other project', () => {
    const c = config()
    expect(envGiven(c, 'ledger-web', { HOME: '/me', TIDES_KEY: 'k' }).env).toEqual({ HOME: '/me' })
    expect(connectionGiven(c, 'ledger-web', 'linear')).toBe(false)
    expect(mayKnowOf(c, 'notebook', 'ledger-web')).toBe(false)
    // As the extensions are told of it, which know of no groups.
    expect(projectsTold(c)['ledger-web']?.links).toEqual([])
    expect(connectionGiven({ projects: projectsTold(c) }, 'ledger-web', 'linear')).toBe(false)
  })

  it('offers its accounts to nobody else, and nobody else’s to it', () => {
    const c = config()
    expect(accountsOffered(c, 'durable', 'northwind')).toEqual(['nw-agents', 'nw-spare'])
    expect(accountsOffered(c, 'durable')).toEqual(['mine', 'loose'])
    const options = (path: string) => {
      const row = settingsOf(c)
        .flatMap((group) => group.settings)
        .find((one) => one.path === path)
      return row?.type.kind === 'choice' ? row.type.options : null
    }
    expect(options('projects.ledger.accounts.durable')).toEqual(['', 'nw-agents', 'nw-spare'])
    expect(options('groups.bluefin.accounts.durable')).toEqual(['', 'bf-team'])
    expect(options('orchestrator.account')).toEqual(['', 'mine', 'loose'])
  })

  it('picks a linked one of its own before the machine’s choice', () => {
    const c = config({ workers: { accounts: { durable: 'loose' } } })
    expect(accountFor(c, 'ledger', 'durable')).toBe('nw-agents')
  })
})

describe('who says so', () => {
  it('the person alone, and no words of theirs through the orchestrator', () => {
    for (const path of [
      'accounts.nw-spare.company',
      'accounts.nw-spare.who',
      'workers.own_company',
      'groups.northwind.company',
    ])
      expect(settingReach(path).reach, path).toBe('never')
  })

  it('and a project is not put in or taken out by going round it', () => {
    const c = config()
    const writes = (path: string, value: string) => groupWrites(c, path, value) ?? []
    expect(neverMoved(c, writes('projects.notebook.group', 'northwind'))).toBe(
      'projects.notebook.links',
    )
    expect(neverMoved(c, writes('projects.ledger.group', ''))).toBe('projects.ledger.links')
    expect(neverMoved(c, writes('projects.notebook.group', ''))).toBeNull()
    expect(() => writes('groups.northwind', '')).toThrow('tade companies clear northwind')
  })

  it('moving the own sign-in to a name takes whose it is with it', () => {
    const c = config({ workers: { own_company: 'bluefin', own_who: 'mark' } })
    const writes = ownMovedTo(c, 'work', '~/.claude-work')
    expect(writes).toContainEqual({
      key: 'accounts.work',
      value: expect.objectContaining({ company: 'bluefin', who: 'mark' }),
    })
    expect(writes).toContainEqual({ key: 'workers.own_company', value: undefined })
  })

  it('says who was signed in when it was given, for every project of the company', () => {
    const c = config({
      accounts: { 'nw-spare': { harness: 'durable', company: 'northwind', who: 'mark' } },
      projects: { ledger: { root: '/l', group: 'northwind' } },
    })
    expect(linkedWho(c, 'nw-spare')).toEqual([
      {
        project: 'ledger',
        who: 'mark',
        when: 'it was given to Northwind',
        confirm: 'tade companies add northwind nw-spare',
      },
    ])
  })

  it('an account of a company that is not there carries nothing, and is said', () => {
    const read = parseConfig(
      'accounts: { stray: { harness: durable, company: gone } }\nprojects: { ledger: { root: /l } }\n',
    )
    const c = read.ok ? read.config : config()
    expect(sendRefused(c, agent('ledger'), 'stray')).not.toBeNull()
    expect(sendRefused(c, agent('ledger'), null)).toBeNull()
    expect(read.ok ? read.warnings.join() : '').toContain('so stray carries nothing')
  })
})

describe('a config with groups and no company', () => {
  it('is held to links alone, as it was', () => {
    const c = config({ projects: { ledger: { root: '/l', group: 'northwind' } } }, false)
    expect(linksInUse(c)).toBe(false)
    expect(sendRefused(c, { projects: [], every: true }, 'loose')).toBeNull()
  })
})
