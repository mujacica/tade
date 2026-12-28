import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { composeAgentPrompt } from '../src/compose.ts'
import { type Config, ConfigSchema } from '../src/config.ts'
import { parseConfig } from '../src/config-file.ts'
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
  signInUse,
  signsInAs,
} from '../src/project.ts'
import { settingReach } from '../src/reach.ts'
import { settingsOf } from '../src/settings.ts'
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
      expect(freelyTold(c, { agentOf: 'ledger' }, 'northwind')).toBe(false)
      expect(freelyTold(c, { agentOf: 'notebook' }, 'spare')).toBe(true)
      expect(freelyTold(c, { agentOf: 'notebook' }, null)).toBe(false)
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
      for (const one of ['env', 'connections', 'notes'])
        expect(settingReach(`projects.ledger.allow.${one}`).reach).toBe('never')
      const rows = settingsOf(allowing({ env: ['A_KEY'] }))
        .flatMap((group) => group.settings)
        .filter((one) => one.path.includes('.allow.'))
      expect(rows.map((one) => [one.path, one.value])).toEqual([
        ['projects.ledger.allow.env', 'A_KEY'],
        ['projects.ledger.allow.connections', ''],
        ['projects.tides.allow.env', ''],
        ['projects.tides.allow.connections', ''],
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
