import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  type AccountModels,
  MODELS_EVERY_MS,
  MODELS_RETRY_MS,
  modelListSaid,
  modelListTrouble,
  modelOf,
  modelsDue,
  neverRead,
} from '../src/account-models.ts'
import { type Config, ConfigSchema } from '../src/config.ts'
import { parseConfig } from '../src/config-file.ts'
import {
  accountDir,
  folderTrouble,
  leftOnOwn,
  ownMovedTo,
  ownSignInUses,
  routingOf,
  signInLine,
} from '../src/own-sign-in.ts'
import {
  accountFor,
  isAccountOf,
  isOwnSignIn,
  ownSignInName,
  signInChosen,
  signsInAs,
} from '../src/project.ts'
import { settingReach } from '../src/reach.ts'
import { settingsOf } from '../src/settings.ts'
import { modelRowAccount } from '../src/settings-models.ts'
import { openedGroup } from '../src/settings-opened.ts'

// A durable agent on Claude reaches it through the Claude Code a person is signed in to, the same
// sign-ins Tade's Claude Code harness ran on. That harness is gone, so what an older Tade filed as
// Claude Code's — an account, a choice of account, a plan reading — is Pi Durable's sign-in now,
// and a config written then still says what it meant.

const read = parseConfig(
  [
    'accounts:',
    '  work: { harness: claude-code }',
    '  home: { harness: claude-code }',
    'workers:',
    '  accounts: { claude-code: work }',
    '  default_names: { claude-code: mine }',
    'projects:',
    '  shop: { root: /src/shop, accounts: { claude-code: home } }',
    '  folio: { root: /src/folio, accounts: { claude-code: default } }',
    '  docs: { root: /src/docs }',
    '',
  ].join('\n'),
)
if (!read.ok) throw new Error(JSON.stringify(read.issues))
const config = read.config

describe('a sign-in an older Tade filed as Claude Code’s', () => {
  it('is read as durable’s, and durable’s is its own', () => {
    expect(signsInAs('claude-code')).toBe('durable')
    expect(signsInAs('durable')).toBe('durable')
  })

  it('is said, every key that moved', () => {
    expect(read.warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining('workers.accounts.claude-code is read as workers.accounts.durable'),
        expect.stringContaining('projects.shop.accounts.claude-code is read as'),
        expect.stringContaining('accounts.work.harness: claude-code is read as durable'),
      ]),
    )
  })

  it('runs as the account chosen for the project, or the machine', () => {
    expect(accountFor(config, 'shop', 'durable')).toBe('home')
    expect(accountFor(config, 'docs', 'durable')).toBe('work')
    expect(accountFor(config, null, 'durable')).toBe('work')
    // `default` is the own sign-in.
    expect(accountFor(config, 'folio', 'durable')).toBeNull()
  })

  it('takes those accounts as durable’s', () => {
    expect(isAccountOf(config, 'work', 'durable')).toBe(true)
    expect(isAccountOf(config, 'ghost', 'durable')).toBe(false)
  })

  it('knows the own sign-in by the name somebody gave it', () => {
    expect(ownSignInName(config, 'durable')).toBe('mine')
    expect(isOwnSignIn(config, 'durable', 'mine')).toBe(true)
    expect(signInChosen(config, 'durable', 'mine')).toBeNull()
    expect(signInChosen(config, 'durable', 'home')).toBe('home')
  })
})

// Where an account's folder is, and the own sign-in as an account that can be
// turned off: what the config has run as it, and what may not be left on it.

const parsed = (config: object) => ConfigSchema.parse(config)
const WORK = { work: { harness: 'durable' } }

describe('an account’s folder', () => {
  it('is the person’s where one is named, and Tade’s for it where not', () => {
    expect(accountDir('/h', 'work', { folder: '/w/.claude-work/' })).toBe('/w/.claude-work')
    expect(accountDir('/h', 'work', {})).toBe('/h/accounts/work')
    expect(signInLine("/w/it's")).toBe(`CLAUDE_CONFIG_DIR='/w/it'\\''s' claude auth login`)
  })

  it('is refused in the file as half a path, twice over, and for an API key', () => {
    const issue = (accounts: string) => {
      const read = parseConfig(`accounts:\n${accounts}`, '/x')
      return read.ok ? null : read.issues[0]
    }
    const one = (name: string, folder: string, more = '') =>
      `  ${name}:\n    harness: durable\n    folder: ${folder}\n${more}`
    expect(issue(one('work', '~/.claude-work'))).toBeNull()
    expect(issue(one('work', '.claude-work'))?.path).toBe('accounts.work.folder')
    expect(issue(one('work', '/w/a') + one('home', '/w/b/../a'))?.message).toContain(
      '"work" already has the folder',
    )
    expect(issue(one('ci', '/w/a', '    kind: api-key\n'))?.message).toContain('API key')
  })

  it('is another’s where a link leads there, whichever of the two is written as the link', () => {
    const real = join(tmp('tade-own-real-'), 'dir')
    mkdirSync(real)
    const link = join(tmp('tade-own-link-'), 'link')
    symlinkSync(real, link)
    const on = (folder: string) => parsed({ accounts: { work: { harness: 'durable', folder } } })
    expect(folderTrouble(on(real), '/h', 'home', link)).toContain("work's folder already")
    expect(folderTrouble(on(link), '/h', 'home', real)).toContain("work's folder already")
    expect(folderTrouble(on(link), '/h', 'work')).toBeNull()
  })
})

describe('the own sign-in as an account', () => {
  const uses = (config: Config) => ownSignInUses(config).map((one) => one.what)

  it('is on by default, with new agents and the orchestrator on it', () => {
    const config = parsed({})
    expect(config.workers.own_sign_in).toBe(true)
    expect(uses(config)).toEqual(['new agents', 'the orchestrator'])
    expect(leftOnOwn(null, config)).toBeNull()
  })

  it('counts an API-key account, whose agents reach the model through it', () => {
    const config = parsed({
      accounts: { ...WORK, ci: { harness: 'durable', kind: 'api-key' } },
      workers: { accounts: { durable: 'work' } },
      orchestrator: { account: 'work' },
      projects: { app: { root: '/a', accounts: { durable: 'ci' } } },
    })
    expect(uses(config)).toEqual(['project app (ci, paid with an API key)'])
  })

  it('refuses a change that would leave something new on it once off, and warns of a file that has', () => {
    const off = (over: object = {}) =>
      parsed({
        accounts: WORK,
        workers: { own_sign_in: false, accounts: { durable: 'work' } },
        orchestrator: { account: 'work' },
        ...over,
      })
    expect(leftOnOwn(off(), off())).toBeNull()
    expect(leftOnOwn(off(), off({ orchestrator: {} }))).toContain('leave the orchestrator running')
    // One already so in the file does not stop an unrelated change.
    expect(leftOnOwn(off({ orchestrator: {} }), off({ orchestrator: {} }))).toBeNull()
    const read = parseConfig('workers:\n  own_sign_in: false\n', '/x')
    expect(read.ok && read.warnings.join()).toContain('new agents: `tade accounts use <account>`')
  })

  it('is offered by no row while off, and the row that turns it on stays', () => {
    const rows = (own: boolean) =>
      settingsOf(
        parsed({
          accounts: { ...WORK, ci: { harness: 'durable', kind: 'api-key' } },
          projects: { app: { root: '/a' } },
          workers: {
            own_sign_in: own,
            accounts: { durable: 'work' },
            default_names: { durable: 'me' },
          },
          orchestrator: { account: 'work' },
        }),
      ).flatMap((group) => group.settings)
    const choices = (own: boolean) =>
      rows(own).flatMap((row) =>
        /account(s\.durable)?$/.test(row.path) && row.type.kind === 'choice'
          ? [[row.path, row.type.options.join(',')]]
          : [],
      )
    expect(choices(true)).toContainEqual(['workers.accounts.durable', ',work,ci'])
    expect(choices(false)).toEqual([
      ['workers.sizes.small.account', ',work'],
      ['workers.sizes.medium.account', ',work'],
      ['workers.sizes.large.account', ',work'],
      ['workers.accounts.durable', 'work'],
      ['orchestrator.account', 'work'],
      ['projects.app.accounts.durable', ',work'],
    ])
    expect(JSON.stringify(rows(false))).not.toContain('(own sign-in)')
    for (const own of [true, false])
      expect(rows(own).filter((row) => row.path === 'workers.own_sign_in')).toHaveLength(1)
    // Sharing means nothing to an account in the person's own folder.
    const theirs = parsed({ accounts: { work: { harness: 'durable', folder: '/w' } } })
    const paths = openedGroup(theirs).settings.map((row) => row.path)
    expect(paths).not.toContain('accounts.work.share')
  })

  it('takes the person’s own words, as its folder does', () => {
    for (const path of ['workers.own_sign_in', 'accounts.work.folder'])
      expect(settingReach(path)).toMatchObject({
        reach: 'asked',
        because: expect.stringMatching(/./),
      })
  })

  it('moves only what ran as it to the account that takes its name', () => {
    const config = parsed({
      accounts: WORK,
      workers: { default_names: { durable: 'home' }, accounts: { durable: 'work' } },
      projects: {
        named: { root: '/a', accounts: { durable: 'home' } },
        other: { root: '/b', accounts: { durable: 'work' } },
        silent: { root: '/c' },
      },
    })
    expect(ownMovedTo(config, 'home', '/w').map((one) => one.key)).toEqual([
      'workers.default_names.durable',
      'accounts.home',
      'orchestrator.account',
      'projects.named.accounts.durable',
    ])
  })

  it('never hands an account’s key to an extension with its routing', () => {
    const accounts = { ci: { harness: 'durable', kind: 'api-key', key: 'sk-secret' } }
    expect(JSON.stringify(routingOf(parsed({ accounts })))).not.toContain('sk-secret')
  })
})

// Which models an account has, and how old that list is.

const NOW = 1_790_000_000_000
const HOUR = 60 * 60_000
const list = (over: Partial<AccountModels> = {}): AccountModels => ({
  account: 'work',
  who: 'mark',
  readAt: NOW - 2 * HOUR,
  triedAt: NOW - 2 * HOUR,
  problem: null,
  models: [{ id: 'claude-code/claude-haiku-4-5-20251001', provider: 'claude-code', name: 'Haiku' }],
  ...over,
})

describe('an account’s list of models', () => {
  it('says how old it is, that a refresh failed, and that it was never read', () => {
    expect(modelListSaid(list(), NOW)).toBe('1 model, read 2h ago')
    expect(modelListSaid(list({ problem: 'timed out' }), NOW)).toBe(
      '1 model, read 2h ago; the last refresh failed: timed out',
    )
    expect(modelListSaid(neverRead('work'), NOW)).toBe('models never read')
    expect(modelListTrouble(list(), NOW)).toBeNull()
    expect(modelListTrouble(neverRead(null), NOW)).toBe('your own sign-in: models never read')
  })

  it('is due a day after it answered, an hour after it did not, and at once where never asked', () => {
    expect(modelsDue(neverRead('work'), NOW)).toBe(true)
    expect(modelsDue(list(), NOW)).toBe(false)
    expect(modelsDue(list({ triedAt: NOW - MODELS_EVERY_MS }), NOW)).toBe(true)
    expect(modelsDue(list({ triedAt: NOW - MODELS_RETRY_MS, problem: 'x' }), NOW)).toBe(true)
    expect(modelsDue(list({ triedAt: NOW - 1_000, problem: 'x' }), NOW)).toBe(false)
    expect(modelsDue(list({ triedAt: NOW + HOUR }), NOW)).toBe(true)
  })

  it('finds a dated model by its undated id', () => {
    expect(modelOf(list(), 'claude-code/claude-haiku-4-5')?.name).toBe('Haiku')
    expect(modelOf(list(), 'claude-code/claude-haiku-4')).toBeNull()
  })
})

it('has a model row choose among the account it is for, where that is not the machine’s', () => {
  const config = ConfigSchema.parse({
    accounts: { team: { harness: 'durable' }, solo: { harness: 'durable' } },
    projects: { site: { root: '/site', worker: 'site', accounts: { durable: 'solo' } } },
    workers: {
      accounts: { durable: 'team' },
      sizes: { large: { account: 'solo' }, small: { account: 'team' } },
      routes: { default: { harness: 'durable' }, site: { harness: 'durable' } },
    },
  })
  expect(modelRowAccount(config, 'orchestrator.model')).toBeNull()
  expect(modelRowAccount(config, 'workers.sizes.large.model')).toBe('solo')
  expect(modelRowAccount(config, 'workers.sizes.small.model')).toBeUndefined()
  expect(modelRowAccount(config, 'workers.routes.site.model')).toBe('solo')
  expect(modelRowAccount(config, 'workers.routes.default.model')).toBeUndefined()
})
