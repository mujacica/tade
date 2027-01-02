import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  carriesSaid,
  PROVIDERS,
  providerOf,
  providerTitle,
  tadeOffers,
} from '../src/account-cards.ts'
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
import { renamedConfig, renamesFrom } from '../src/account-renames.ts'
import { accountsOfCompany, companiesOf, companyOfAccount } from '../src/companies.ts'
import { composeAgentPrompt } from '../src/compose.ts'
import { type Config, ConfigSchema } from '../src/config.ts'
import { parseConfig } from '../src/config-file.ts'
import type { TadeEvent } from '../src/events.ts'
import {
  type FoldersOf,
  foldersOf,
  foldersSaid,
  otherFolders,
  placeOf,
  realPath,
  STARTUP_FILES,
} from '../src/folders.ts'
import { connectionGiven, envGiven, mayKnowOf, notesGiven, projectsNamed } from '../src/given.ts'
import { groupWrites, neverMoved } from '../src/group-writes.ts'
import { answersFor, companyOf, projectsTold } from '../src/groups.ts'
import { plansSaidFrom } from '../src/limits.ts'
import {
  bareModel,
  linesIn,
  linkRows,
  linksEdited,
  linksWith,
  linksWithout,
  modelLinked,
  modelRefused,
  nameCovers,
  rowNotTheirs,
  sizeSaid,
} from '../src/link-rows.ts'
import {
  linkedTo,
  linkedWho,
  linksInUse,
  mayBeSent,
  mayRunOn,
  outsideRefused,
  type Sender,
  seesEveryProject,
  senderOfTask,
  sendRefused,
} from '../src/links.ts'
import type { Note } from '../src/memory.ts'
import {
  configFor,
  heardOf,
  heardTooMuch,
  holdsOf,
  mayHearTask,
  mayRead,
  moveRefused,
  notesFor,
  orchestratorFolder,
  orchestratorFolders,
  orchestratorFor,
  orchestratorSettings,
  orchestratorsOf,
  orchestratorsRefused,
  orchestratorUnset,
  reachSays,
  switchSays,
  TADE,
  tadeHeld,
  unheardNames,
  writesFreely,
} from '../src/orchestrators.ts'
import {
  accountDir,
  accountsOffered,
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
  ownSignInLabel,
  ownSignInName,
  signInChosen,
  signInUse,
  signsInAs,
} from '../src/project.ts'
import {
  canRunOnSaid,
  linkOffers,
  linksByWork,
  linkWouldSay,
  mayRunOnNames,
} from '../src/project-cards.ts'
import { type Queued, type QueueFacts, queueStateOf } from '../src/queue.ts'
import { settingReach } from '../src/reach.ts'
import { settingsOf } from '../src/settings.ts'
import { modelRowAccount } from '../src/settings-models.ts'
import { openedGroup } from '../src/settings-opened.ts'
import { spendFrom } from '../src/spend.ts'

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

  it('labels nothing with the own sign-in’s name while it is turned off', () => {
    // `@personal, @pickleball` for one plan: `pickleball` was the off sign-in's
    // name, drawn beside the account that really ran.
    const off = { workers: { ...config.workers, own_sign_in: false } }
    expect(ownSignInName(off, 'durable')).toBe('mine')
    expect(ownSignInLabel(off, 'durable')).toBeNull()
    expect(ownSignInLabel(config, 'durable')).toBe('mine')
    // What a name means is still known: `mine` is the own sign-in, refused while off.
    expect(isOwnSignIn(off, 'durable', 'mine')).toBe(true)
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
    // A project left on it by its group, as one left on it by itself.
    const inGroup = off({
      groups: { web: { accounts: { durable: 'default' } } },
      projects: { site: { root: '/site', group: 'web' } },
    })
    expect(leftOnOwn(off(), inGroup)).toContain('project site')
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
    expect(choices(true)).toContainEqual(['workers.accounts.durable', 'default,work,ci'])
    expect(choices(false)).toEqual([
      ['workers.sizes.small.account', ',work'],
      ['workers.sizes.medium.account', ',work'],
      ['workers.sizes.large.account', ',work'],
      ['workers.accounts.durable', 'work'],
      ['threads.account', ',work'],
      ['channels.general.account', ',work'],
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

describe('links between projects and accounts', () => {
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
      expect(writesFreely(plain, TADE, agent('ledger'), 'northwind')).toBe(true)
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
        'only Claude accounts and custom endpoints can be linked',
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

    it('and new agents are the first link’s, whatever was chosen beside the links', () => {
      const c = config({ workers: { accounts: { durable: 'northwind' } } })
      expect(accountFor(c, 'tides', 'durable')).toBe('bluefin-team')
      expect(accountFor(c, 'tides', 'durable', 'bluefin-pro')).toBe('bluefin-team')
      expect(accountFor(c, 'tides', 'durable', 'northwind')).toBe('bluefin-team')
      expect(accountFor(c, 'notebook', 'durable')).toBe('northwind')
      expect(signInUse(c, 'durable', 'bluefin-team').projects).toEqual(['tides'])
      expect(signInUse(c, 'durable', 'bluefin-pro').projects).toEqual(['tides'])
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
      expect(sendRefused(c, ORCHESTRATOR, null)).toContain(
        '`tade accounts every-project default on`',
      )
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
      expect(writesFreely(c, TADE, { agentOf: 'ledger' }, 'northwind')).toBe(false)
      expect(writesFreely(c, TADE, { agentOf: 'notebook' }, 'spare')).toBe(true)
      expect(writesFreely(c, TADE, { agentOf: 'notebook' }, null)).toBe(false)
      // So one that ran there takes every project with it, and may not move to where they may not go.
      expect(moveRefused(c, agent('notebook'), 'spare', null)).toContain('every project')
      expect(moveRefused(c, agent('tides'), 'bluefin-team', 'bluefin-pro')).toBeNull()
      expect(moveRefused(c, agent('tides'), 'bluefin-team', 'northwind')).toContain(
        'tides is linked',
      )
    })
  })

  describe('what an agent of a linked project is given', () => {
    const allowing = (allow: Record<string, string[]>) =>
      config({
        projects: {
          ledger: { root: '/src/ledger', links: [{ account: 'northwind' }], allow },
          tides: { root: '/src/tides', title: 'Tides Web', links: [{ account: 'bluefin-team' }] },
          notebook: { root: '/src/notebook' },
        },
      })
    const ENV = {
      HOME: '/home/me',
      PATH: '/usr/bin:/src/tides/node_modules/.bin:/src/ledger/bin',
      LC_ALL: 'C',
      TIDES_API_KEY: 'k',
      GOPATH: '/src/tides/go',
      HTTPS_PROXY: 'http://me:secret@proxy:80',
      HTTP_PROXY: 'http://proxy:80',
      SHLVL: '1',
      UNSET: undefined,
    }

    it('is all of the environment where it has no links, and the fixed list where it has', () => {
      const all = envGiven(config({}, false), 'ledger', ENV)
      expect(all).toMatchObject({ held: [], whole: true })
      expect(all.env).toEqual(Object.fromEntries(Object.entries(ENV).filter(([, one]) => one)))
      expect(envGiven(config(), 'notebook', ENV).whole).toBe(true)
      const { env, held, whole } = envGiven(allowing({}), 'ledger', ENV)
      expect(whole).toBe(false)
      expect(env).toEqual({
        HOME: '/home/me',
        PATH: '/usr/bin:/src/ledger/bin',
        LC_ALL: 'C',
        HTTP_PROXY: 'http://proxy:80',
      })
      // Names for the person to read, and never what a shell sets for itself.
      expect(held).toEqual(['GOPATH', 'HTTPS_PROXY', 'TIDES_API_KEY'])
    })

    it('has what the person allowed by name, and only for that project', () => {
      const c = allowing({ env: ['TIDES_API_KEY', 'GOPATH'] })
      expect(envGiven(c, 'ledger', ENV).env).toMatchObject({
        TIDES_API_KEY: 'k',
        GOPATH: '/src/tides/go',
      })
      expect(envGiven(c, 'tides', ENV).env).not.toHaveProperty('TIDES_API_KEY')
    })

    it('is the fixed list where the config cannot be read, and minds no folder around its own', () => {
      expect(envGiven(null, 'ledger', ENV).env).not.toHaveProperty('TIDES_API_KEY')
      const wide = config({
        projects: {
          ledger: { root: '/home/me/ledger', links: [{ account: 'northwind' }] },
          dotfiles: { root: '/home/me' },
        },
      })
      expect(envGiven(wide, 'ledger', ENV).env.HOME).toBe('/home/me')
    })

    it('has no connection and no note about everything until one is allowed', () => {
      const note = (text: string, scope: string | null, at: string) => ({
        text,
        scope,
        by: 'you',
        at,
      })
      const notes = [note('ours', 'ledger', '1'), note('wide', null, '2'), note('other', null, '3')]
      const words = (c: Config, project = 'ledger') =>
        notesGiven(c, project, notes).told.map((one) => one.text)
      expect(words(allowing({}))).toEqual(['ours'])
      expect(words(allowing({ notes: ['2'] }))).toEqual(['ours', 'wide'])
      expect(words(allowing({}), 'notebook')).toEqual(['ours', 'wide', 'other'])
      expect(connectionGiven(allowing({}), 'ledger', 'linear')).toBe(false)
      expect(connectionGiven(allowing({ connections: ['linear'] }), 'ledger', 'linear')).toBe(true)
      expect(connectionGiven(allowing({}), 'notebook', 'linear')).toBe(true)
    })

    it('may know of no other project, nor any other of it', () => {
      const c = allowing({})
      expect(mayKnowOf(c, 'ledger', 'ledger')).toBe(true)
      expect(mayKnowOf(c, 'ledger', 'notebook')).toBe(false)
      expect(mayKnowOf(c, 'notebook', 'ledger')).toBe(false)
      expect(mayKnowOf(config({}, false), 'ledger', 'tides')).toBe(true)
    })

    it('has other projects’ names found in a text, by name or title, whole', () => {
      const named = (text: string) => projectsNamed(allowing({}), 'ledger', text)
      expect(named('as Tides does it, in ledger')).toEqual(['tides'])
      expect(named('see TIDES WEB and notebook.')).toEqual(['tides', 'notebook'])
      expect(named('riptides, notebooks and tides-old')).toEqual([])
    })

    it('is told that variables are kept from it, and never which', () => {
      const told = (linked: boolean) =>
        composeAgentPrompt({
          task: 'ledger/fix',
          project: 'ledger',
          worktree: '/w',
          root: null,
          intent: 'fix it',
          branch: 'main',
          context: null,
          ...(linked ? { linked } : {}),
        })
      expect(told(true)).toContain('You are not given every environment variable')
      expect(told(false)).not.toContain('environment variable')
    })

    it('is allowed by the person alone, in Settings only where it does something', () => {
      for (const one of ['env', 'connections', 'notes', 'folders'])
        expect(settingReach(`projects.ledger.allow.${one}`).reach).toBe('never')
      const rows = settingsOf(allowing({ env: ['A_KEY'] }))
        .flatMap((group) => group.settings)
        .filter((one) => one.path.includes('.allow.'))
      expect(rows.map((one) => [one.path, one.value])).toEqual([
        ['projects.ledger.allow.env', 'A_KEY'],
        ['projects.ledger.allow.connections', ''],
        ['projects.ledger.allow.folders', ''],
        ['projects.tides.allow.env', ''],
        ['projects.tides.allow.connections', ''],
        ['projects.tides.allow.folders', ''],
      ])
      const idle = parseConfig('projects:\n  tides: { root: /t, allow: { env: [A_KEY] } }\n')
      expect(idle.ok ? idle.warnings.join() : '').toContain('projects.tides.allow does nothing')
      const bad = parseConfig('projects:\n  tides: { root: /t, allow: { env: ["A=b"] } }\n')
      expect(bad.ok).toBe(false)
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
      expect(said).toContain('projects.tides.accounts does nothing while tides has links')
      // Its group's answers do as little, and are named where they are written.
      const grouped = read(
        [
          'accounts:',
          '  team: { harness: durable }',
          '  other: { harness: durable }',
          'groups:',
          '  sea: { accounts: { durable: other }, worker: default }',
          'projects:',
          '  tides: { root: /t, group: sea, links: [{ account: team, model: opus }] }',
          '',
        ].join('\n'),
      )
      const both = grouped.ok ? grouped.warnings.join('\n') : ''
      expect(both).toContain('groups.sea.accounts does nothing while tides has links')
      expect(both).toContain('groups.sea.worker does nothing for tides')
    })

    it('an empty list is an answer: nothing of it runs anywhere', () => {
      const c = config({ projects: { tides: { root: '/t', links: [] } } })
      expect(linksInUse(c)).toBe(true)
      expect(sendRefused(c, agent('tides'), null)).toContain('no account that can run it')
    })
  })

  describe('links that name models', () => {
    const LINKS = [
      { account: 'bluefin-team', model: 'claude-opus-5-6', for: ['large'], thinking: 'high' },
      { account: 'bluefin-pro', model: 'opus', for: ['large'], when: 'full' },
      { account: 'bluefin-team', model: 'claude-code/claude-sonnet-5-6', for: ['medium', 'small'] },
    ]
    const c = config({ projects: { tides: { root: '/t', links: LINKS }, plain: { root: '/p' } } })

    it('are rows in the order they are written, for the sizes they name', () => {
      expect(linkRows(c, 'tides', 'large').map((row) => [row.at, row.account, row.model])).toEqual([
        [1, 'bluefin-team', 'claude-opus-5-6'],
        [2, 'bluefin-pro', 'opus'],
      ])
      expect(linkRows(c, 'tides', 'small').map((row) => row.model)).toEqual(['claude-sonnet-5-6'])
      expect(linkRows(c, 'plain')).toEqual([])
      expect(linkRows(config(), 'tides', 'small').map((row) => row.at)).toEqual([1, 2])
    })

    it('say what each size starts on, in order, and nothing of a project with none', () => {
      expect(sizeSaid(c, 'tides', 'large')).toBe(
        'bluefin-team · claude-opus-5-6, then bluefin-pro · opus when the plans before it are full',
      )
      expect(sizeSaid(c, 'plain', 'large')).toBeNull()
      const heavy = config({ projects: { tides: { root: '/t', links: LINKS.slice(0, 1) } } })
      expect(sizeSaid(heavy, 'tides', 'small')).toBe('nothing is linked for it')
    })

    it('spell one model one way, and a line covers all of itself and no other', () => {
      for (const said of ['claude-code/claude-opus-5-6', 'opus-5.6', 'claude-opus-5-6[1m]'])
        expect(bareModel(said)).toBe('claude-opus-5-6')
      expect(bareModel('claude-haiku-4-5-20251001')).toBe('claude-haiku-4-5')
      expect(nameCovers('opus', 'claude-code/claude-opus-5-7')).toBe(true)
      expect(nameCovers('opus', 'claude-sonnet-5-6')).toBe(false)
      expect(nameCovers('claude-opus-5-6', 'claude-opus-5-7')).toBe(false)
    })

    it('refuse a model that is not linked on that account, with how to link it', () => {
      expect(modelRefused(c, 'tides', 'bluefin-team', 'claude-opus-5-6')).toBeNull()
      expect(modelRefused(c, 'tides', 'bluefin-pro', 'claude-code/claude-opus-5-7')).toBeNull()
      expect(modelRefused(c, 'tides', 'bluefin-pro', 'claude-sonnet-5-6')).toContain(
        'tade links add tides bluefin-pro --model claude-sonnet-5-6',
      )
      // A project with none, and a link that names no model, hold nobody to one.
      expect(modelRefused(c, 'plain', 'spare', 'claude-sonnet-5-6')).toBeNull()
      expect(modelRefused(config(), 'tides', 'bluefin-pro', 'claude-sonnet-5-6')).toBeNull()
    })

    it('are written whole: one added, one changed, the account alone only confirmed', () => {
      const models = (rows: readonly { model?: string | undefined }[]) =>
        rows.map((row) => row.model)
      const sonnet = { account: 'bluefin-pro', model: 'claude-sonnet-5-6' }
      const added = linksWith(c, 'tides', sonnet, 'mark')
      expect(added).toHaveLength(4)
      expect(added[3]).toEqual({ ...sonnet, who: 'mark' })
      // Who is signed in is the account's, so each of its rows says it.
      expect(added[1]?.who).toBe('mark')
      expect(added[0]?.who).toBeUndefined()
      const opus = { account: 'bluefin-team', model: 'claude-opus-5-6' }
      const changed = linksWith(c, 'tides', { ...opus, for: ['medium'] }, null)
      expect(changed).toHaveLength(3)
      expect(changed[0]).toMatchObject({ for: ['medium'], thinking: 'high' })
      expect(models(linksWith(c, 'tides', { ...sonnet, first: true }, null))[0]).toBe(
        'claude-sonnet-5-6',
      )
      expect(models(linksWith(c, 'tides', { account: 'bluefin-team' }, 'mark'))).toEqual(
        models(LINKS),
      )
      expect(models(linksWith(c, 'tides', { account: 'bluefin-pro', first: true }, null))[0]).toBe(
        'opus',
      )
      // A first model named on an account linked whole takes that link's place.
      const whole = linksWith(config(), 'tides', sonnet, null)
      expect(models(whole)).toEqual([undefined, 'claude-sonnet-5-6'])
      expect(linksWithout(c, 'tides', 'bluefin-team')).toHaveLength(1)
      expect(linksWithout(c, 'tides', 'bluefin-team', 'opus-5.6')).toHaveLength(2)
    })

    it('are changed one at a time where they stand, what is left out taken off', () => {
      const [first] = LINKS
      const was = { row: 1, account: first?.account ?? '', was: first?.model }
      const edited = linksEdited(c, 'tides', { ...was, model: 'claude-haiku-5-5', thinking: 'low' })
      expect(edited[0]).toEqual({ ...first, model: 'claude-haiku-5-5', thinking: 'low' })
      expect(edited.slice(1)).toEqual(LINKS.slice(1))
      // Neither said is every model the account has, thinking as nothing set does.
      const { model: _model, thinking: _thinking, ...bare } = first ?? {}
      expect(linksEdited(c, 'tides', was)[0]).toEqual(bare)
      const refused = (over: object) => () => linksEdited(c, 'tides', { ...was, ...over })
      expect(refused({ was: 'claude-haiku-5-5' })).toThrow('have changed since you looked')
      expect(refused({ row: 9 })).toThrow('have changed since you looked')
      expect(refused({ model: first?.model, thinking: first?.thinking })).toThrow('already')
      const twin = LINKS.find((one, at) => at > 0 && one.account === first?.account)
      expect(refused({ model: twin?.model })).toThrow('change that link, or remove it first')
    })

    it('are offered each line there is, once', () => {
      const ids = ['claude-code/claude-opus-5-6', 'claude-opus-5-5', 'claude-haiku-5-5', 'gpt-5']
      expect(linesIn(ids)).toEqual(['opus', 'haiku'])
    })

    it('hold queued work while none can run it, and only then', () => {
      const item: Queued = {
        task: 'tides/fix',
        project: 'tides',
        parked: false,
        start: { after: [], prompt: 'go', touches: [] },
      }
      const facts: QueueFacts = { tasks: new Map(), finished: new Map(), events: [], now: 0 }
      expect(queueStateOf(item, facts).kind).toBe('ready')
      expect(queueStateOf(item, { ...facts, unlinked: () => null }).kind).toBe('ready')
      expect(queueStateOf(item, { ...facts, unlinked: () => 'no room' })).toEqual({
        kind: 'held',
        on: null,
        because: 'no room',
      })
    })

    it('are refused in the file where a model or a size is none there could be', () => {
      const read = (row: string) =>
        parseConfig(`projects:\n  tides: { root: /t, links: [{ account: default, ${row} }] }\n`).ok
      expect(read('model: opus, for: [small], thinking: low')).toBe(true)
      for (const row of ['model: default', 'model: "two words"', 'for: []', 'for: [huge]'])
        expect(read(row), row).toBe(false)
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
})

// Which folders an agent of a linked project is kept from. Every folder, file and name is made up
// and in a temporary folder: the person's own are never looked at.

const made: string[] = []
afterEach(() => {
  for (const one of made.splice(0)) rmSync(one, { recursive: true, force: true })
})

function world(over: Record<string, unknown> = {}) {
  const person = realPath(tmp('tade-folders-'))
  made.push(person)
  const put = (path: string, text = '') => {
    mkdirSync(dirname(join(person, path)), { recursive: true })
    writeFileSync(join(person, path), text)
  }
  put('ledger/a.txt')
  put('tides/b.txt')
  put('.tade/config.yaml')
  const config: Config = ConfigSchema.parse({
    accounts: { northwind: { harness: 'durable' }, bluefin: { harness: 'durable' } },
    projects: {
      ledger: { root: join(person, 'ledger'), links: [{ account: 'northwind' }], ...over },
      tides: { root: join(person, 'tides') },
    },
  })
  const of: FoldersOf = {
    home: join(person, '.tade'),
    person,
    project: 'ledger',
    task: 'ledger/fix',
    cwd: join(person, 'ledger'),
    account: 'northwind',
  }
  return { person, put, config, of, at: (path: string) => join(person, path) }
}

const kindsAt = (folders: ReturnType<typeof foldersOf>, path: string) =>
  placeOf(folders, path)?.kind ?? null

describe('what an agent of a linked project is kept from', () => {
  it('is other projects, Tade’s home, other accounts and the shell’s startup files', () => {
    const { config, of, at } = world()
    const folders = foldersOf(config, of)
    expect(kindsAt(folders, at('tides/b.txt'))).toBe('project')
    expect(kindsAt(folders, at('.tade/config.yaml'))).toBe('home')
    expect(kindsAt(folders, at('.tade/accounts/bluefin/x'))).toBe('account')
    expect(kindsAt(folders, at('.claude/x'))).toBe('account')
    for (const file of STARTUP_FILES) expect(kindsAt(folders, at(file)), file).toBe('startup')
    expect(kindsAt(folders, at('ledger/a.txt'))).toBeNull()
    expect(kindsAt(folders, at('tides-notes/x'))).toBeNull()
    expect(folders.ports).toEqual([7654, 7655])
  })

  it('leaves it its own: its folder, its task’s files, its project’s documents', () => {
    const { config, of, at } = world()
    const open = foldersOf(config, of).open.filter((one) => one.write)
    expect(open.map((one) => one.path)).toEqual(
      expect.arrayContaining([
        at('ledger'),
        at('.tade/projects/ledger/tasks/fix'),
        at('.tade/projects/ledger/documents'),
      ]),
    )
    expect(open.map((one) => one.path)).not.toContain(at('.tade'))
  })

  it('names a place by where it really is, as well as by the link to it', () => {
    const { config, of, at, put } = world()
    put('dotfiles/zshenv')
    symlinkSync(at('dotfiles/zshenv'), at('.zshenv'))
    const paths = foldersOf(config, of).kept.map((one) => one.path)
    expect(paths).toContain(at('.zshenv'))
    expect(paths).toContain(at('dotfiles/zshenv'))
  })

  it('follows each link in fish’s folder, until that folder is allowed', () => {
    const linked = (allow: string[]) => {
      const { config, of, at, put, person } = world()
      put('dotfiles/keys.fish')
      put('tides/theirs.fish')
      put('.config/fish/conf.d/own.fish')
      symlinkSync(at('dotfiles/keys.fish'), at('.config/fish/conf.d/keys.fish'))
      symlinkSync(at('tides/theirs.fish'), at('.config/fish/conf.d/theirs.fish'))
      // Never everything the person has, for a link to it.
      symlinkSync(person, at('.config/fish/home'))
      const ledger = config.projects.ledger
      if (ledger) ledger.allow = { folders: allow.map(at) }
      return { folders: foldersOf(config, of), at, person }
    }
    const { folders, at, person } = linked([])
    expect(placeOf(folders, at('dotfiles/keys.fish'))?.name).toBe('~/.config/fish')
    expect(kindsAt(folders, at('.config/fish/conf.d/own.fish'))).toBe('startup')
    expect(folders.kept.some((one) => one.path === person)).toBe(false)
    const open = linked(['.config/fish'])
    expect(kindsAt(open.folders, open.at('dotfiles/keys.fish'))).toBeNull()
    // Nothing a link there leads to is opened: another project's stays kept.
    expect(kindsAt(open.folders, open.at('tides/theirs.fish'))).toBe('project')
    expect(open.folders.open.map((one) => one.path)).toContain(open.at('.config/fish'))
    expect(open.folders.open.some((one) => one.path.startsWith(open.at('tides')))).toBe(false)
  })

  it('knows another project’s worktrees, and takes no word of a worktree’s own for what is open', () => {
    const { config, of, at, put } = world()
    put('tides/.git/worktrees/w/gitdir', `${at('elsewhere/tides-w')}/.git\n`)
    put('elsewhere/tides-w/.git')
    put('trees/ledger-w/.git', `gitdir: ${at('tides/.git/worktrees/w')}\n`)
    const folders = foldersOf(config, { ...of, cwd: at('trees/ledger-w') })
    expect(placeOf(folders, at('elsewhere/tides-w/x'))?.name).toBe('tides')
    expect(folders.open.some((one) => one.path.startsWith(at('tides')))).toBe(false)
  })

  it('does not keep it from a project its own is inside of, and says which', () => {
    const { config, of, person } = world()
    const wide = { ...config, projects: { ...config.projects, dotfiles: { root: person } } }
    const folders = foldersOf(wide as Config, of)
    expect(folders.around).toEqual(['dotfiles'])
    expect(folders.kept.some((one) => one.path === person)).toBe(false)
  })

  it('has what the person allowed', () => {
    const { of, person, at } = world()
    const { config } = world({ allow: { folders: [at('tides')] } })
    expect(foldersOf(config, { ...of, person }).open).toContainEqual({
      path: at('tides'),
      write: true,
    })
  })
})

describe('what becomes of it', () => {
  it('is reported where a project has links, and left alone where it has none', () => {
    const { config } = world()
    expect(otherFolders(config, 'ledger')).toBe('report')
    expect(otherFolders(config, 'tides')).toBe('off')
    expect(otherFolders(world({ other_folders: 'block' }).config, 'ledger')).toBe('block')
  })

  it('is said as it is: nothing stopped while reporting, and nothing at all on Linux', () => {
    const { config } = world()
    const block = world({ other_folders: 'block' }).config
    expect(foldersSaid(config, 'ledger', 'darwin')).toContain('nothing is stopped until you')
    expect(foldersSaid(block, 'ledger', 'darwin')).toContain('are blocked from')
    for (const one of [config, block])
      expect(foldersSaid(one, 'ledger', 'linux')).toContain('nothing is blocked or reported')
  })

  it('is the person’s alone to change, and said to do nothing without links', () => {
    expect(settingReach('projects.ledger.other_folders').reach).toBe('never')
    expect(settingReach('projects.ledger.allow.folders').reach).toBe('never')
    const rows = settingsOf(world().config).flatMap((group) => group.settings)
    expect(
      rows.filter((one) => one.path.endsWith('.other_folders')).map((one) => one.path),
    ).toEqual(['projects.ledger.other_folders'])
    const idle = parseConfig('projects:\n  tides: { root: /t, other_folders: block }\n')
    expect(idle.ok ? idle.warnings.join() : '').toContain(
      'projects.tides.other_folders does nothing',
    )
    const near = 'projects:\n  tides: { root: /t, links: [], allow: { folders: [src] } }\n'
    expect(parseConfig(near).ok).toBe(false)
  })
})

describe('companies, and the accounts that are their own', () => {
  const agent = (project: string): Sender => ({ projects: [project], agentOf: project })
  // Companies: Northwind has `ledger` and `ledger-web`, Bluefin has `tides`, and `notebook` is
  // nobody's. Every name here is made up.

  function companies(over: Record<string, unknown> = {}, company = true): Config {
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

  describe('whose an account and a project are', () => {
    it('is what each says, and an ordinary group is no company', () => {
      const c = companies()
      expect(companiesOf(c)).toEqual(['northwind', 'bluefin'])
      expect(accountsOfCompany(c, 'northwind')).toEqual(['nw-agents', 'nw-spare'])
      expect(companyOf(c, 'ledger')).toBe('northwind')
      expect(companyOf(c, 'notebook')).toBeNull()
      expect(companyOfAccount(c, 'loose')).toBeNull()
      expect(companyOfAccount(companies({ workers: { own_company: 'bluefin' } }), null)).toBe(
        'bluefin',
      )
    })

    it('is the group’s own, and never an answer of its projects', () => {
      expect(answersFor(companies(), 'ledger')).not.toHaveProperty('company')
    })
  })

  describe('may this account be sent this project’s content', () => {
    it('yes where both are one company’s, linked or not', () => {
      const c = companies()
      expect(mayBeSent(c, 'ledger', 'nw-spare')).toBe(true)
      expect(mayBeSent(c, 'ledger-web', 'nw-spare')).toBe(true)
      // An orchestrator there, with everything of the company's in it.
      expect(sendRefused(c, { projects: ['ledger', 'ledger-web'] }, 'nw-spare')).toBeNull()
    })

    it('never across companies, nor on an account of none without the mark', () => {
      const c = companies()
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
      const c = companies({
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
      const c = companies()
      expect(mayRunOn(c, 'ledger', 'nw-agents')).toBe(true)
      expect(mayRunOn(c, 'ledger', 'nw-spare')).toBe(false)
      expect(sendRefused(c, agent('ledger'), 'nw-spare')).toContain(
        'tade links add ledger nw-spare',
      )
    })

    it('and a company’s project that links none runs nowhere, and says what to do', () => {
      const c = companies()
      for (const account of [null, 'nw-agents', 'loose', 'mine'])
        expect(mayRunOn(c, 'ledger-web', account)).toBe(false)
      expect(sendRefused(c, agent('ledger-web'), 'nw-agents')).toContain(
        "ledger-web is Northwind's and links no account yet",
      )
    })

    it('a link to another’s account is no link, and is said', () => {
      const c = companies({
        projects: {
          ledger: {
            root: '/l',
            group: 'northwind',
            links: [{ account: 'bf-team' }, { account: 'loose' }],
          },
        },
      })
      expect(linkedTo(c, 'ledger')).toEqual([])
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
      const c = companies()
      expect(mayRunOn(c, 'notebook', 'loose')).toBe(true)
      expect(mayRunOn(c, 'notebook', 'nw-spare')).toBe(false)
    })

    describe('a project of no company that links a company’s account', () => {
      const shared = (over: Record<string, unknown> = {}) => {
        const c = companies(over)
        const { notebook } = c.projects
        if (notebook) notebook.links = [{ account: 'nw-agents' }]
        return c
      }

      it('shares it, and the company’s own projects go on as they were', () => {
        const c = shared()
        expect(linkedTo(c, 'notebook')).toEqual(['nw-agents'])
        expect(sendRefused(c, agent('notebook'), 'nw-agents')).toBeNull()
        expect(accountFor(c, 'notebook', 'durable')).toBe('nw-agents')
        expect(sendRefused(c, agent('ledger'), 'nw-agents')).toBeNull()
        expect(rowNotTheirs(c, 'notebook', 'nw-agents')).toBeNull()
        expect(carriesSaid(c, 'nw-agents')).toBe(
          "ledger (Northwind's), and notebook (linked by you)",
        )
      })

      it('opens nothing else: not its other accounts, another company, or a chat', () => {
        const c = shared()
        expect(mayBeSent(c, 'notebook', 'nw-spare')).toBe(false)
        expect(mayBeSent(c, 'tides', 'nw-agents')).toBe(false)
        expect(mayBeSent(c, 'ledger', 'bf-team')).toBe(false)
        expect(sendRefused(c, { projects: [] }, 'nw-agents')).not.toBeNull()
        expect(sendRefused(c, { projects: ['notebook', 'tides'] }, 'nw-agents')).toContain(
          "carries only Northwind's projects and what links it (notebook)",
        )
      })

      it('needs a company there is', () => {
        const plain = { northwind: { title: 'Northwind' }, bluefin: { company: true }, hobby: {} }
        const c = shared({ groups: plain })
        expect(linkedTo(c, 'notebook')).toEqual([])
      })

      it('lets Tade run on it where every project it hears of links it, unsaid whose it is', () => {
        const c = shared({ orchestrator: { per_company: true } })
        const offers = (one: Config) =>
          tadeOffers(one, null).flatMap(({ account, off }) => (off === '' ? [account] : []))
        expect(heardOf(c, TADE)).toEqual(['notebook'])
        expect(offers(c)).toContain('nw-agents')
        expect(offers(c)).not.toContain('nw-spare')
        const told = configFor(c, TADE)
        expect(told.accounts['nw-agents']).toEqual({
          ...c.accounts['nw-agents'],
          company: undefined,
        })
        expect(told.accounts).not.toHaveProperty('nw-spare')
        expect(linkedTo(told, 'notebook')).toEqual(['nw-agents'])
        expect(unheardNames(c, TADE)).not.toContain('nw-agents')
        expect(unheardNames(c, TADE)).toContain('nw-spare')
      })
    })
  })

  describe('what a company’s project is given and offered', () => {
    it('is what a linked one is: a fixed list, no connection, and no other project', () => {
      const c = companies()
      expect(envGiven(c, 'ledger-web', { HOME: '/me', TIDES_KEY: 'k' }).env).toEqual({
        HOME: '/me',
      })
      expect(connectionGiven(c, 'ledger-web', 'linear')).toBe(false)
      expect(mayKnowOf(c, 'notebook', 'ledger-web')).toBe(false)
      // As the extensions are told of it, which know of no groups.
      expect(projectsTold(c)['ledger-web']?.links).toEqual([])
      expect(connectionGiven({ projects: projectsTold(c) }, 'ledger-web', 'linear')).toBe(false)
    })

    it('offers its accounts to nobody else, and nobody else’s to it', () => {
      const c = companies()
      expect(accountsOffered(c, 'durable', 'northwind')).toEqual(['nw-agents', 'nw-spare'])
      expect(accountsOffered(c, 'durable')).toEqual(['mine', 'loose'])
      const options = (path: string) => {
        const row = settingsOf(c)
          .flatMap((group) => group.settings)
          .find((one) => one.path === path)
        return row?.type.kind === 'choice' ? row.type.options : null
      }
      // Its links decide, so a choice beside them is drawn only where one was made.
      expect(options('projects.ledger.accounts.durable')).toBeNull()
      expect(options('groups.bluefin.accounts.durable')).toEqual(['', 'bf-team'])
      expect(options('orchestrator.account')).toEqual(['default', 'mine', 'loose'])
    })

    it('sends nothing of its projects to a service, and says whose they are', () => {
      const c = companies()
      const service = { provider: 'the judge jev', service: true as const }
      for (const project of ['ledger', 'ledger-web'])
        expect(outsideRefused(c, { projects: [project] }, service)).toContain(
          'nothing of it may go to the judge jev',
        )
      expect(outsideRefused(c, { projects: ['ledger-web'] }, service)).toContain("Northwind's")
      expect(outsideRefused(c, { projects: ['notebook'] }, service)).toBeNull()
      // Its own accounts carry it outside the harness too, linked or not.
      expect(outsideRefused(c, { projects: ['ledger-web'] }, 'nw-spare')).toBeNull()
      expect(outsideRefused(c, { projects: ['tides'] }, 'nw-spare')).not.toBeNull()
    })

    it('has a row for another’s account as one that may not be used, with why', () => {
      const c = companies({
        projects: {
          ledger: {
            root: '/l',
            group: 'northwind',
            links: [{ account: 'bf-team' }, { account: 'loose' }, { account: 'nw-agents' }],
          },
        },
      })
      expect(rowNotTheirs(c, 'ledger', 'bf-team')).toContain("Bluefin's")
      expect(rowNotTheirs(c, 'ledger', 'loose')).toContain("not Northwind's")
      expect(rowNotTheirs(c, 'ledger', 'nw-agents')).toBeNull()
      expect(modelLinked(c, 'ledger', 'bf-team', 'claude-opus-5-6')).toBe(false)
      expect(modelLinked(c, 'ledger', 'nw-agents', 'claude-opus-5-6')).toBe(true)
    })

    it('picks a linked one of its own before the machine’s choice', () => {
      const c = companies({ workers: { accounts: { durable: 'loose' } } })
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
      const c = companies()
      const writes = (path: string, value: string) => groupWrites(c, path, value) ?? []
      expect(neverMoved(c, writes('projects.notebook.group', 'northwind'))).toBe(
        'projects.notebook.links',
      )
      expect(neverMoved(c, writes('projects.ledger.group', ''))).toBe('projects.ledger.links')
      expect(neverMoved(c, writes('projects.notebook.group', ''))).toBeNull()
      expect(() => writes('groups.northwind', '')).toThrow('tade companies clear northwind')
    })

    it('moving the own sign-in to a name takes whose it is with it', () => {
      const c = companies({ workers: { own_company: 'bluefin', own_who: 'mark' } })
      const writes = ownMovedTo(c, 'work', '~/.claude-work')
      expect(writes).toContainEqual({
        key: 'accounts.work',
        value: expect.objectContaining({ company: 'bluefin', who: 'mark' }),
      })
      expect(writes).toContainEqual({ key: 'workers.own_company', value: undefined })
    })

    it('says who was signed in when it was given, for every project of the company', () => {
      const c = companies({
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
      const c = read.ok ? read.config : companies()
      expect(sendRefused(c, agent('ledger'), 'stray')).not.toBeNull()
      expect(sendRefused(c, agent('ledger'), null)).toBeNull()
      expect(read.ok ? read.warnings.join() : '').toContain('so stray carries nothing')
    })
  })

  describe('a config with groups and no company', () => {
    it('is held to links alone, as it was', () => {
      const c = companies({ projects: { ledger: { root: '/l', group: 'northwind' } } }, false)
      expect(linksInUse(c)).toBe(false)
      expect(sendRefused(c, { projects: [], every: true }, 'loose')).toBeNull()
    })
  })

  describe('which orchestrators there are, and what each hears of', () => {
    const each = (over: Record<string, unknown> = {}) =>
      companies({
        orchestrator: { per_company: true },
        groups: {
          northwind: {
            title: 'Northwind',
            company: true,
            orchestrator: { account: 'nw-spare', provider: 'made-up', model: 'thinker' },
          },
          bluefin: { title: 'Bluefin', company: true },
          hobby: { title: 'Hobby' },
        },
        ...over,
      })
    const line = (over: Partial<TadeEvent>): TadeEvent =>
      ({
        seq: 1,
        ts: '2026-12-01T10:00:00.000Z',
        type: 'warning',
        task: null,
        detail: {},
        ...over,
      }) as TadeEvent

    it('is one for every project unless the person says otherwise', () => {
      const c = companies()
      expect(orchestratorsOf(c)).toEqual([TADE])
      expect(heardOf(c, TADE)).toEqual(['ledger', 'ledger-web', 'tides', 'notebook'])
      expect(holdsOf(c, TADE)).toEqual({ projects: [], every: true })
      expect(orchestratorFor(c, 'ledger')).toBe(TADE)
      expect(orchestratorFolder(c, TADE)).toBe('orchestrator')
      expect(configFor(c, TADE)).toBe(c)
    })

    it('is Tade and one for each company, each hearing of its own', () => {
      const c = each()
      expect(orchestratorsOf(c)).toEqual([TADE, 'northwind', 'bluefin'])
      expect(heardOf(c, 'northwind')).toEqual(['ledger', 'ledger-web'])
      expect(heardOf(c, 'bluefin')).toEqual(['tides'])
      expect(heardOf(c, TADE)).toEqual(['notebook'])
      expect([null, 'ledger', 'tides', 'notebook'].map((one) => orchestratorFor(c, one))).toEqual([
        TADE,
        'northwind',
        'bluefin',
        TADE,
      ])
      // A project nobody has open is nobody's to hear of.
      expect(mayHearTask(c, TADE, 'gone/fix')).toBe(false)
      expect(mayHearTask(c, TADE, 'chats/one')).toBe(true)
      expect(mayHearTask(c, 'northwind', 'chats/one')).toBe(false)
    })

    it('lets Tade reach a company only from an account marked for it', () => {
      const reaching = (account?: string) =>
        each({
          orchestrator: { per_company: true, ...(account ? { account } : {}) },
          groups: {
            northwind: { title: 'Northwind', company: true, tade_reaches: true },
            bluefin: { company: true },
            hobby: {},
          },
        })
      expect(orchestratorsRefused(each(), reaching('loose'))).toContain(
        'tade accounts every-project loose on',
      )
      expect(orchestratorsRefused(each(), reaching('mine'))).toBeNull()
      expect(heardOf(reaching('mine'), TADE)).toEqual(['ledger', 'ledger-web', 'notebook'])
      expect(
        reachSays(
          each({ orchestrator: { per_company: true, account: 'mine' } }),
          'northwind',
          true,
        )[0],
      ).toBe(
        'Everything of Northwind’s that Tade hears of is sent to mine, the account Tade runs on.',
      )
    })

    it('says Tade is on an account that may not carry what it hears of, and what would do', () => {
      const two = (account: string, over: Record<string, unknown> = {}) =>
        each({
          orchestrator: { per_company: true, account },
          workers: { own_sign_in: false },
          projects: {
            notebook: { root: '/n', links: [{ account: 'loose' }, { account: 'nw-agents' }] },
            garden: { root: '/g', links: [{ account: 'nw-agents' }] },
          },
          accounts: {
            loose: { harness: 'durable' },
            'nw-agents': { harness: 'durable', company: 'northwind' },
          },
          groups: { northwind: { title: 'Northwind', company: true } },
          ...over,
        })
      const held = tadeHeld(two('loose'))
      expect(held).toBe(
        'Tade runs on loose, which may not be sent garden, so Tade cannot answer once it is in the conversation. Have Tade run on nw-agents (Settings › Talking to Tade), or `tade links add garden loose`.',
      )
      // The very rule the send is held to, so it is said where a send would be refused and nowhere else.
      expect(sendRefused(two('loose'), holdsOf(two('loose'), TADE), 'loose')).not.toBeNull()
      expect(sendRefused(two('nw-agents'), holdsOf(two('nw-agents'), TADE), 'nw-agents')).toBeNull()
      expect(tadeHeld(two('nw-agents'))).toBeNull()
      // Moving Tade off an account it answers on is refused; from one it does not, it may go anywhere.
      expect(orchestratorsRefused(two('nw-agents'), two('loose'))).toBe(
        `${held} Nothing was saved.`,
      )
      expect(orchestratorsRefused(two('loose'), two('nw-agents'))).toBeNull()
      // Every project's one names the mark, and offers no company's account it could never use.
      const every = tadeHeld(two('loose', { orchestrator: { account: 'loose' } }))
      expect(every).toContain('may not see every project')
      expect(every).toContain('`tade accounts every-project loose on`')
      expect(every).not.toContain('Have Tade run on')
      // Nothing linked and no company: nothing is held, so nothing is said.
      expect(tadeHeld(ConfigSchema.parse({ projects: { a: { root: '/a' } } }))).toBeNull()
    })

    it('is a warning of the config, so it is read before anything is said to Tade', () => {
      const file = (account: string) => {
        const got = parseConfig(
          [
            `orchestrator: { per_company: true, account: ${account} }`,
            'accounts: { one: { harness: durable }, both: { harness: durable } }',
            'projects:',
            '  a: { root: /a, links: [{ account: one }, { account: both }] }',
            '  b: { root: /b, links: [{ account: both }] }',
            '',
          ].join('\n'),
        )
        return got.ok
          ? got.warnings.filter((said) => said.startsWith('orchestrator.account'))
          : null
      }
      expect(file('one')).toEqual([
        expect.stringContaining('may not be sent b, so Tade cannot answer'),
      ])
      expect(file('both')).toEqual([])
    })

    it('runs a company’s on one of its accounts, which no project has to link', () => {
      const c = each()
      expect(orchestratorSettings(c, 'northwind')).toMatchObject({
        account: 'nw-spare',
        model: 'thinker',
      })
      expect(linkedTo(c, 'ledger')).not.toContain('nw-spare')
      expect(sendRefused(c, holdsOf(c, 'northwind'), 'nw-spare')).toBeNull()
      expect(sendRefused(c, holdsOf(c, 'northwind'), 'bf-team')).not.toBeNull()
      expect(sendRefused(c, holdsOf(c, 'northwind'), 'loose')).not.toBeNull()
      // An agent of its project still runs on what the project links alone.
      expect(sendRefused(c, agent('ledger'), 'nw-spare')).not.toBeNull()
      expect(orchestratorUnset(c, 'northwind')).toBeNull()
      // Its model is chosen among its own account's.
      expect(modelRowAccount(c, 'groups.northwind.orchestrator.model')).toBe('nw-spare')
      expect(orchestratorUnset(c, 'bluefin')).toContain(
        'tade companies orchestrator bluefin <account>',
      )
      const wrong = each({
        groups: {
          northwind: { company: true, orchestrator: { account: 'bf-team' } },
          bluefin: { company: true },
          hobby: {},
        },
      })
      expect(orchestratorUnset(wrong, 'northwind')).toContain('which is not northwind')
      expect(orchestratorsRefused(c, wrong)).not.toBeNull()
    })

    it('lets a company’s write freely to its own agents, and Tade only as before', () => {
      const c = each()
      expect(writesFreely(c, 'northwind', { agentOf: 'ledger' }, 'nw-agents')).toBe(true)
      expect(writesFreely(c, 'northwind', { agentOf: 'tides' }, 'bf-team')).toBe(false)
      expect(writesFreely(c, TADE, { agentOf: 'ledger' }, 'nw-agents')).toBe(false)
      expect(writesFreely(companies(), TADE, { agentOf: 'ledger' }, 'nw-agents')).toBe(false)
    })

    it('keeps every conversation where it was, and leaves one that heard too much', () => {
      const c = each()
      expect(orchestratorFolder(c, TADE)).toBe('orchestrator-own')
      expect(orchestratorFolder(c, 'northwind')).toBe('orchestrator-for-northwind')
      // The one for every project is read back from Tade's, and from no company's.
      expect(orchestratorFolders(c, TADE)).toEqual(['orchestrator-own', 'orchestrator'])
      expect(orchestratorFolders(c, 'northwind')).toEqual(['orchestrator-for-northwind'])
      expect(heardTooMuch(c, 'northwind', { projects: ['ledger'] })).toBeNull()
      expect(heardTooMuch(c, 'northwind', { projects: ['ledger', 'tides'] })).toContain('tides')
      expect(heardTooMuch(c, TADE, { projects: [], every: true })).not.toBeNull()
    })

    it('tells each only of its own config, notes and journal lines', () => {
      const c = each()
      const told = configFor(c, 'northwind')
      expect(Object.keys(told.projects)).toEqual(['ledger', 'ledger-web'])
      expect(Object.keys(told.groups)).toEqual(['northwind'])
      expect(Object.keys(told.accounts)).toEqual(['nw-agents', 'nw-spare'])
      expect(told.orchestrator.account).toBe('nw-spare')
      const note = (scope: string | null, also?: string[]) =>
        ({
          at: 't',
          text: 'x',
          scope,
          summary: 'Tade’s words',
          ...(also ? { also } : {}),
        }) as unknown as Note
      const notes = [note(null), note('ledger'), note('tides'), note('ledger', ['tides'])]
      expect(notesFor(c, 'northwind', notes).map((one) => one.scope)).toEqual(['ledger'])
      expect(notesFor(c, 'northwind', notes)[0]).not.toHaveProperty('summary')
      expect(notesFor(c, TADE, notes).map((one) => one.scope)).toEqual([null])
      const read = (id: string, event: Partial<TadeEvent>) => mayRead(c, id, line(event))
      expect(read('northwind', { task: 'ledger/fix' })).toBe(true)
      expect(read('northwind', { task: 'tides/fix' })).toBe(false)
      expect(read(TADE, { task: 'tides/fix' })).toBe(false)
      expect(read(TADE, { detail: { message: 'tides is behind' } })).toBe(false)
      expect(read(TADE, { detail: { message: 'the disk is full' } })).toBe(true)
      // What was said before there were several is read by none of them.
      expect(
        orchestratorsOf(c).filter((id) => read(id, { type: 'said', detail: { text: 'hm' } })),
      ).toEqual([])
      expect(read('northwind', { type: 'said', detail: { text: 'hm', with: 'northwind' } })).toBe(
        true,
      )
      expect(read(TADE, { type: 'said', detail: { text: 'hm', with: 'northwind' } })).toBe(false)
      expect(mayRead(companies(), TADE, line({ task: 'tides/fix' }))).toBe(true)
      // What an agent reached for outside its project is the person's alone.
      const reached = { type: 'folder_reached' as const, task: 'ledger/fix' }
      expect(read('northwind', { ...reached, detail: { path: '/src/elsewhere' } })).toBe(true)
      expect(read('northwind', { ...reached, detail: { path: '/src/x', theirs: true } })).toBe(
        false,
      )
    })

    it('says what a switch does before it is saved', () => {
      const on = switchSays(companies(), true).join('\n')
      expect(on).toContain(
        'Northwind, Bluefin each get a conversation of their own, which starts empty',
      )
      expect(on).toContain('Turn this off again and that conversation goes on where it was.')
      expect(on).toContain('Still to choose: which account Northwind, Bluefin runs on.')
      expect(switchSays(each(), false).join('\n')).toContain('in the conversation it had before')
    })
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
  // A route and an account a project has from its group are its own as much.
  const grouped = ConfigSchema.parse({
    accounts: config.accounts,
    projects: { site: { root: '/site', group: 'web' } },
    groups: { web: { worker: 'site', accounts: { durable: 'solo' } } },
    workers: config.workers,
  })
  expect(modelRowAccount(grouped, 'workers.routes.site.model')).toBe('solo')
})

// What the Accounts page says about each account, held to the separation
// rules: a sentence naming where a project runs is `mayRunOn`, never prose.

// The mockup's world: work and side are plans, home is a company's, deepseek a key.
const CARDS = ConfigSchema.parse({
  projects: {
    atlas: { root: '/src/atlas', links: [{ account: 'work' }] },
    harbor: { root: '/src/harbor', links: [{ account: 'work' }] },
    lumen: { root: '/src/lumen' },
    quill: { root: '/src/quill' },
    garden: { root: '/src/garden', group: 'home', links: [{ account: 'home' }] },
  },
  groups: { home: { title: 'Home', company: true } },
  accounts: {
    work: { harness: 'durable', every_project: true },
    side: { harness: 'durable' },
    home: { harness: 'durable', company: 'home' },
    deepseek: { harness: 'durable', kind: 'api-key', provider: 'deepseek' },
  },
  workers: { own_sign_in: false },
})

const cardProjects = Object.keys(CARDS.projects)
const namedIn = (said: string) =>
  cardProjects.filter((one) => new RegExp(`\\b${one}\\b`).test(said))

describe('which projects an account may carry', () => {
  it('names exactly the projects the gate lets run on it', () => {
    for (const account of ['work', 'side', 'home']) {
      const said = carriesSaid(CARDS, account)
      const may = cardProjects.filter((project) => mayRunOn(CARDS, project, account))
      expect(namedIn(said), `${account}: ${said}`).toEqual(may)
    }
  })

  it('says why an unlinked account carries what it does, and a company’s whose', () => {
    // lumen and quill link nothing, so they may run on an account nobody links.
    expect(carriesSaid(CARDS, 'side')).toBe('lumen and quill (they link nothing)')
    expect(carriesSaid(CARDS, 'work')).toBe('atlas and harbor')
    expect(carriesSaid(CARDS, 'home')).toBe("garden (Home's)")
  })

  it('says a key carries no project work yet, whatever links it', () => {
    expect(carriesSaid(CARDS, 'deepseek')).toBe('no project work yet')
  })

  it('says nothing can run on an account when every project links another', () => {
    const all = ConfigSchema.parse({
      projects: { atlas: { root: '/a', links: [{ account: 'work' }] } },
      accounts: { work: { harness: 'durable' }, spare: { harness: 'durable' } },
    })
    expect(carriesSaid(all, 'spare')).toBe('none: every project links another account')
    expect(cardProjects.some((one) => mayRunOn(all, one, 'spare'))).toBe(false)
  })

  it('is every project where nothing is linked anywhere', () => {
    const open = ConfigSchema.parse({
      projects: { a: { root: '/a' } },
      accounts: { work: { harness: 'durable' } },
    })
    expect(carriesSaid(open, 'work')).toBe('every project')
  })
})

describe('who Tade may run as', () => {
  it('offers only what may see every project, and says why not of the rest', () => {
    expect(tadeOffers(CARDS, null)).toEqual([
      { account: 'work', words: 'work', off: '' },
      { account: 'side', words: 'side', off: 'not allowed to see every project' },
      { account: 'home', words: 'home', off: "Home's: never sees every project" },
      { account: 'deepseek', words: 'deepseek', off: 'can’t yet: a key account' },
    ])
  })

  it('lists the own sign-in while it is on, by its name', () => {
    const on = ConfigSchema.parse({ accounts: { work: { harness: 'durable' } } })
    expect(tadeOffers(on, 'mine')[0]).toEqual({ account: null, words: 'mine', off: '' })
  })
})

describe('an account’s provider', () => {
  it('is Claude where it says none, and as people call it otherwise', () => {
    expect(providerOf({})).toBe('anthropic')
    expect(providerTitle(providerOf(CARDS.accounts.deepseek ?? {}))).toBe('DeepSeek')
    expect(PROVIDERS.find((one) => one.id === 'deepseek')?.pays).toEqual(['api-key'])
  })
})

describe('renaming an added account', () => {
  const RENAME = ConfigSchema.parse({
    accounts: {
      'claude-work': { harness: 'durable', every_project: true },
      side: { harness: 'durable', company: 'home' },
    },
    projects: {
      atlas: { root: '/a', links: [{ account: 'claude-work', model: 'opus' }] },
      lumen: { root: '/l', accounts: { durable: 'claude-work' } },
      garden: { root: '/g', group: 'home' },
    },
    groups: { home: { title: 'Home', company: true, orchestrator: { account: 'side' } } },
    orchestrator: { account: 'claude-work' },
    workers: {
      accounts: { durable: 'claude-work' },
      sizes: { large: { account: 'claude-work' } },
      default_names: { durable: 'mine' },
    },
  })
  const writes = (from: string, to: string) =>
    Object.fromEntries(renamedConfig(RENAME, from, to).map((one) => [one.key, one.value]))

  it('renames the account and every place the config names it, in one set of writes', () => {
    const all = writes('claude-work', 'Work')
    expect(all['accounts.claude-work']).toBeUndefined()
    expect('accounts.claude-work' in all).toBe(true)
    expect(all['accounts.work']).toMatchObject({ harness: 'durable', every_project: true })
    expect(all['workers.accounts.durable']).toBe('work')
    expect(all['orchestrator.account']).toBe('work')
    expect(all['workers.sizes.large.account']).toBe('work')
    expect(all['projects.lumen.accounts.durable']).toBe('work')
    expect(all['projects.atlas.links']).toEqual([{ account: 'work', model: 'opus' }])
    expect(writes('side', 'house')['groups.home.orchestrator.account']).toBe('house')
  })

  it('refuses before writing a name that is invalid, taken, default or the own sign-in’s', () => {
    expect(() => renamedConfig(RENAME, 'claude-work', 'side')).toThrow(/already an account/)
    expect(() => renamedConfig(RENAME, 'claude-work', 'default')).toThrow(/own sign-in/)
    expect(() => renamedConfig(RENAME, 'claude-work', 'mine')).toThrow(/your own sign-in is called/)
    expect(() => renamedConfig(RENAME, 'claude-work', 'no spaces')).toThrow(/cannot name/)
    expect(() => renamedConfig(RENAME, 'ghost', 'x')).toThrow(/no account called ghost/)
  })

  it('reads a line written under an old name as the account it is now, through every rename', () => {
    const line = (from: string, to: string, seq: number) =>
      ({ seq, ts: '', type: 'account_renamed', detail: { from, to } }) as unknown as TadeEvent
    const now = renamesFrom([line('claude-work', 'work', 1), line('work', 'job', 2)])
    expect(now('claude-work')).toBe('job')
    expect(now('work')).toBe('job')
    expect(now('side')).toBe('side')
    expect(now(null)).toBeNull()
    // A name taken again after it was renamed away is the newer account's.
    const again = renamesFrom([line('a', 'b', 1), line('c', 'a', 2)])
    expect(again('c')).toBe('a')
  })

  it('files spend and a plan reading written under the old name as the renamed account’s', () => {
    const renamed = renamesFrom([
      { seq: 9, ts: '', type: 'account_renamed', detail: { from: 'claude-work', to: 'work' } },
    ] as unknown as TadeEvent[])
    const at = '2026-12-28T10:00:00.000Z'
    const old = [
      {
        seq: 1,
        ts: at,
        type: 'usage',
        task: 'app/x',
        detail: { harness: 'durable', account: 'claude-work', tokens: 10, usd: 0, model: 'm' },
      },
      {
        seq: 2,
        ts: at,
        type: 'plan_said',
        detail: {
          harness: 'durable',
          account: 'claude-work',
          at: 1,
          windows: [{ minutes: 300, used: 40, resetsAt: 9 }],
        },
      },
    ] as unknown as TadeEvent[]
    expect(Object.keys(spendFrom(old, { since: 0, renamed }).byAccount)).toEqual(['durable@work'])
    expect([...plansSaidFrom(old, renamed).keys()].join()).toContain('work')
    expect([...plansSaidFrom(old, renamed).keys()].join()).not.toContain('claude-work')
  })
})

describe('what the Projects page says, from the rules', () => {
  // The mockup's world: work linked by atlas, side and spare linked by none, home a company's.
  const P = ConfigSchema.parse({
    projects: {
      atlas: {
        root: '/a',
        links: [
          { account: 'work', model: 'opus', for: ['large'] },
          { account: 'work', model: 'sonnet', for: ['medium'] },
        ],
      },
      lumen: { root: '/l' },
      quill: { root: '/q' },
      garden: { root: '/g', group: 'home', links: [{ account: 'home' }] },
    },
    groups: { home: { title: 'Home', company: true } },
    accounts: {
      work: { harness: 'durable' },
      side: { harness: 'durable' },
      home: { harness: 'durable', company: 'home' },
      deepseek: { harness: 'durable', kind: 'api-key', provider: 'deepseek' },
    },
    workers: { own_sign_in: false },
  })

  it('says what each project can run on, and only what the gate lets it', () => {
    for (const project of Object.keys(P.projects))
      for (const name of mayRunOnNames(P, project)) expect(mayRunOn(P, project, name)).toBe(true)
    expect(canRunOnSaid(P, 'atlas')).toBe('work (linked)')
    expect(canRunOnSaid(P, 'lumen')).toBe(
      'Nothing linked. It can run on accounts no project links: side.',
    )
    expect(canRunOnSaid(P, 'garden')).toBe('home (linked)')
  })

  it('lists a project’s links by kind of work, heaviest first', () => {
    const rows = linksByWork(P, 'atlas')
    expect(rows.map((one) => one.work)).toEqual(['heavy', 'normal', 'easy'])
    expect(rows[0]?.rows).toEqual([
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
    expect(rows[2]?.rows).toEqual([])
  })

  it('offers only accounts the rules allow, the rest greyed with why', () => {
    expect(linkOffers(P, 'atlas')).toEqual([
      { account: 'side', off: '' },
      // A company's: `atlas` is in none, so it may share it.
      { account: 'home', off: '' },
      { account: 'deepseek', off: 'can’t yet: a key account' },
    ])
    expect(linkOffers(P, 'garden').find((one) => one.account === 'side')?.off).toBe("not Home's")
  })

  it('says what a link would strand, worked out before and after', () => {
    // side is the only account no project links: linking it strands lumen and quill.
    expect(linkWouldSay(P, 'atlas', 'side')).toBe(
      'lumen and quill will have nothing to run on until you link an account. atlas may then run on side.',
    )
  })
})
