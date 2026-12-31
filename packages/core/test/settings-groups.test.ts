import { describe, expect, it } from 'vitest'
import { checksFor } from '../src/checks.ts'
import { type Config, ConfigSchema, GroupConfigSchema, ProjectConfigSchema } from '../src/config.ts'
import { parseConfig } from '../src/config-file.ts'
import { groupNameFrom, groupWrites, neverMoved, withWrites } from '../src/group-writes.ts'
import {
  answerAt,
  answeredAt,
  answeredKeys,
  answersFor,
  groupOf,
  membersOf,
  ownAnswers,
  projectsTold,
  sameAsGroup,
} from '../src/groups.ts'
import { followUpDepthFor, overrunLimitsFor } from '../src/overrun.ts'
import {
  accountFor,
  closeWhenDoneFor,
  noAttributionFor,
  pushFor,
  signInUse,
  workspaceFor,
} from '../src/project.ts'
import { namedBy, settingReach } from '../src/reach.ts'
import { resolveRoute } from '../src/routes.ts'
import { settingsOf } from '../src/settings.ts'
import { projectOverrides } from '../src/settings-card.ts'
import {
  ADVANCED,
  GROUPS,
  homeOf,
  inGroups,
  isAPage,
  SAFETY,
  SERVER_ONLY,
  SHARED_TITLES,
} from '../src/settings-groups.ts'
import { effectsSaid } from '../src/settings-projects.ts'
import { syncFor } from '../src/sync.ts'

// The five groups every surface draws Settings in (`settings-groups.ts`), and
// the three marks a row carries into them: folded, never hidden, a server's.

const CONFIG = ConfigSchema.parse({
  projects: { app: { root: '/src/app' } },
  groups: { client: {} },
  accounts: { work: { harness: 'durable' } },
  workers: { routes: { default: {}, fast: { harness: 'durable' } } },
  extensions: { sentry: {} },
})
const SECRET = {
  path: 'extensions.jev.key',
  title: 'Jev API key',
  means: 'what Jev asks with',
  value: '',
  from: null,
}
const laptop = settingsOf(CONFIG, [SECRET])
const server = settingsOf(CONFIG, [SECRET], {}, null, true)
const rowsOf = (groups: typeof laptop) => groups.flatMap((group) => group.settings)

describe('the five groups', () => {
  it('are the five questions, then Tade itself as a link, then a server’s own', () => {
    expect(GROUPS.map((one) => one.title)).toEqual([
      'Agents',
      'Talking to Tade',
      'Away & notifications',
      'Projects',
      'Project groups',
      'This machine',
      'Tade itself',
      'Server',
    ])
    expect(GROUPS.filter((one) => one.link).map((one) => one.id)).toEqual(['tade-itself'])
    expect(GROUPS.filter((one) => one.serverOnly).map((one) => one.id)).toEqual(['server'])
    // Settings leaves out what the menu has: Projects and Groups (`frame.js`).
    expect(GROUPS.filter((one) => one.menu).map((one) => one.id)).toEqual([
      'projects',
      'project-groups',
    ])
  })

  it('place every group settingsOf builds, so nothing falls to Tade itself unasked', () => {
    const placed = GROUPS.flatMap((one) => one.holds)
    expect(server.map((group) => group.id).filter((id) => !placed.includes(id))).toEqual([])
    // Each of today's groups is held by one of the five, never two.
    expect(new Set(placed).size).toBe(placed.length)
  })

  it('hold every row of a page exactly once', () => {
    for (const groups of [laptop, server]) {
      const regrouped = inGroups(groups).flatMap((one) =>
        one.sections.flatMap((section) => section.settings.map((row) => row.path)),
      )
      expect(regrouped.sort()).toEqual(
        rowsOf(groups.filter(isAPage))
          .map((row) => row.path)
          .sort(),
      )
    }
  })

  it('draw no page of Shortcuts: the keys sheet is where they are changed', () => {
    const shortcuts = laptop.find((group) => group.id === 'shortcuts')
    expect(shortcuts?.keysSheet).toBe(true)
    expect(isAPage(shortcuts ?? { keysSheet: true })).toBe(false)
    const sections = inGroups(laptop).flatMap((one) => one.sections.map((section) => section.id))
    expect(sections).not.toContain('shortcuts')
    // Still built, so search, `tade config` and the orchestrator find every key.
    expect(shortcuts?.settings.map((row) => row.path)).toContain('surfaces.window.keys.search')
  })

  it('draw no Server group on a laptop, and one on a server', () => {
    expect(inGroups(laptop).map((one) => one.id)).not.toContain('server')
    const own = inGroups(server).find((one) => one.id === 'server')
    const paths = own?.sections.flatMap((section) => section.settings.map((row) => row.path)) ?? []
    expect(paths).toContain('boxes.allow')
    expect(paths).toContain('surfaces.intake.enabled')
    expect(paths).toContain('transcripts.keep_days')
  })

  it('put the machine’s own facts under This machine, and the budgets beside the models', () => {
    const home = (path: string) => {
      for (const group of server) {
        const row = group.settings.find((one) => one.path === path)
        if (row) return homeOf(group, row)
      }
      throw new Error(`no row for ${path}`)
    }
    expect(home('agents.keep_awake')).toBe('this-machine')
    expect(home('machine.name')).toBe('this-machine')
    expect(home('checks.suites')).toBe('this-machine')
    expect(home('budget.usd_per_day')).toBe('agents')
    expect(home('orchestrator.model')).toBe('talking-to-tade')
    expect(home('surfaces.window.notify')).toBe('away-and-notifications')
    expect(home('surfaces.web.attention.quiet')).toBe('away-and-notifications')
    expect(home('agents.push')).toBe('agents')
    expect(home('checks.before')).toBe('agents')
    expect(home('queue.holds')).toBe('agents')
    expect(home('projects.app.push')).toBe('projects')
    expect(home('telemetry.dsn')).toBe('tade-itself')
    expect(home('extensions.jev.key')).toBe('tade-itself')
    expect(home('boxes.budgets.month_usd')).toBe('server')
  })
})

describe('the marks a row carries', () => {
  const rows = rowsOf(server)
  const matched = (pattern: string) => {
    const want = pattern.split('.')
    return rows.some((row) => {
      const parts = row.path.split('.')
      return (
        want.length <= parts.length && want.every((one, at) => one === '*' || one === parts[at])
      )
    })
  }

  it('name only rows there are, so a table nobody reads cannot grow', () => {
    for (const table of [ADVANCED, SAFETY, SERVER_ONLY])
      expect(table.filter((pattern) => !matched(pattern))).toEqual([])
  })

  it('keep every safety row out of the fold but one that says how often agents are woken', () => {
    // §3: a safety row is on the summary card even folded; the one folded is
    // the cap on unattended wakes, which the card still states.
    const both = rows.filter((row) => row.safety && row.advanced).map((row) => row.path)
    expect(both.sort()).toEqual(['agents.unattended_turns', 'surfaces.web.trusted_hosts'])
    for (const path of [
      'approvals.mode',
      'agents.push',
      'checks.before',
      'checks.on_red',
      'budget.usd_per_day',
      'surfaces.web.bind',
      'surfaces.search.context',
      'orchestrator.learn_you',
      'telemetry.dsn',
      'projects.app.push',
    ])
      expect(rows.find((row) => row.path === path)?.safety).toBe(true)
  })

  it('leave a row nobody marked unmarked, rather than false', () => {
    const editor = rows.find((row) => row.path === 'surfaces.window.editor')
    expect(editor).toBeDefined()
    expect('advanced' in (editor ?? {})).toBe(false)
    expect('safety' in (editor ?? {})).toBe(false)
    expect('serverOnly' in (editor ?? {})).toBe(false)
  })

  it('draw a server’s rows only on a server, and a linked machine’s half of lent tools on both', () => {
    const here = rowsOf(laptop).map((row) => row.path)
    expect(here.filter((path) => rows.find((row) => row.path === path)?.serverOnly)).toEqual([])
    expect(here).not.toContain('boxes.allow')
    expect(here).not.toContain('transcripts.keep_days')
    expect(here.some((path) => path.startsWith('surfaces.intake'))).toBe(false)
    expect(here).toContain('mcp.server_held')
    expect(laptop.map((group) => group.id)).not.toContain('intake')
  })
})

describe('one title per setting', () => {
  it('is the machine’s title on every project’s row too', () => {
    const rows = rowsOf(server)
    for (const [machine, title] of Object.entries(SHARED_TITLES)) {
      const key = machine.startsWith('agents.') ? machine.slice('agents.'.length) : machine
      expect(rows.find((row) => row.path === machine)?.title).toBe(title)
      expect(rows.find((row) => row.path === `projects.app.${key}`)?.title).toBe(title)
    }
  })
})

// ---- project groups: the other kind of group, which holds projects -------------
//
// Project groups: a setting is answered by the project, then its group, then the
// machine — for every setting a group can hold, and with nothing changed where there
// is no group at all.

type Said = Record<string, unknown>

/** Every setting a group can hold: what the machine, a group and a project each say, all different. */
const EVERY: {
  key: string
  machine: Said
  group: unknown
  project: unknown
  /** What applies to `app`, asked the way everything that uses it asks. */
  read: (config: Config) => unknown
  /** What applies where only the machine says, and where the project's or group's value is read as another. */
  is: { machine: unknown; group?: unknown; project?: unknown }
}[] = [
  {
    key: 'workspace',
    machine: { agents: { workspace: 'checkout' } },
    group: 'worktree',
    project: 'checkout',
    read: (config) => workspaceFor(config, 'app'),
    is: { machine: 'checkout' },
  },
  {
    key: 'push',
    machine: { agents: { push: 'never' } },
    group: 'branch',
    project: 'branch-and-review',
    read: (config) => pushFor(config, 'app', 'worktree').mode,
    is: { machine: 'never' },
  },
  {
    key: 'worker',
    machine: { workers: { default: 'main' } },
    group: 'fast',
    project: 'deep',
    read: (config) => resolveRoute(config, { project: 'app' }).name,
    is: { machine: 'main' },
  },
  {
    key: 'report_after_hours',
    machine: { agents: { report_after_hours: 9 } },
    group: 7,
    project: 5,
    read: (config) => (overrunLimitsFor(config, 'app').reportMs ?? 0) / 3_600_000,
    is: { machine: 9 },
  },
  {
    key: 'pause_after_hours',
    machine: { agents: { pause_after_hours: 9 } },
    group: 7,
    project: 5,
    read: (config) => (overrunLimitsFor(config, 'app').pauseMs ?? 0) / 3_600_000,
    is: { machine: 9 },
  },
  {
    key: 'follow_up_depth',
    machine: { agents: { follow_up_depth: 9 } },
    group: 7,
    project: 5,
    read: (config) => followUpDepthFor(config, 'app'),
    is: { machine: 9 },
  },
  {
    key: 'max_parallel',
    machine: {},
    group: 3,
    project: 1,
    read: (config) => answersFor(config, 'app').max_parallel,
    is: { machine: undefined },
  },
  {
    key: 'close_when_done',
    machine: { agents: { close_when_done: false } },
    group: 'on',
    project: 'off',
    read: (config) => closeWhenDoneFor(config, 'app'),
    is: { machine: false, group: true, project: false },
  },
  {
    key: 'no_attribution',
    machine: { agents: { no_attribution: false } },
    group: 'on',
    project: 'off',
    read: (config) => noAttributionFor(config, 'app'),
    is: { machine: false, group: true, project: false },
  },
  {
    key: 'test_command',
    machine: {},
    group: 'make test',
    project: 'pnpm test',
    read: (config) => projectsTold(config).app?.test_command,
    is: { machine: undefined },
  },
  ...(['usd_per_day', 'tokens_per_day'] as const).map((key) => ({
    key: `budget.${key}`,
    // The machine's budget is every project together, so it is never a project's answer.
    machine: { budget: { [key]: 900 } },
    group: 50,
    project: 20,
    read: (config: Config) => answersFor(config, 'app').budget?.[key],
    is: { machine: undefined },
  })),
  {
    key: 'checks.before',
    machine: { checks: { before: 'push' } },
    group: 'commit',
    project: 'off',
    read: (config) => checksFor(config, 'app').before,
    is: { machine: 'push' },
  },
  {
    key: 'checks.on_red',
    machine: { checks: { on_red: 'hold' } },
    group: 'tell',
    project: 'note',
    read: (config) => checksFor(config, 'app').on_red,
    is: { machine: 'hold' },
  },
  {
    key: 'checks.full',
    machine: { checks: { full: 'batched' } },
    group: 'per-task',
    project: 'batched',
    read: (config) => checksFor(config, 'app').full,
    is: { machine: 'batched' },
  },
  {
    key: 'checks.only',
    machine: { checks: { only: ['lint'] } },
    group: ['types'],
    project: ['tests'],
    read: (config) => checksFor(config, 'app').only,
    is: { machine: ['lint'] },
  },
  {
    key: 'checks.parallel',
    machine: { checks: { parallel: 2 } },
    group: 3,
    project: 4,
    read: (config) => checksFor(config, 'app').parallel,
    is: { machine: 2 },
  },
  {
    key: 'checks.ci',
    machine: { checks: { ci: true } },
    group: false,
    project: true,
    read: (config) => checksFor(config, 'app').ci,
    is: { machine: true },
  },
  {
    key: 'prepare.command',
    machine: {},
    group: 'make setup',
    project: 'pnpm install',
    read: (config) => answersFor(config, 'app').prepare?.command,
    is: { machine: undefined },
  },
  {
    key: 'prepare.deadline_minutes',
    machine: {},
    group: 30,
    project: 5,
    read: (config) => answersFor(config, 'app').prepare?.deadline_minutes,
    is: { machine: undefined },
  },
  {
    key: 'prepare.files',
    machine: {},
    group: ['.env'],
    project: [],
    read: (config) => answersFor(config, 'app').prepare?.files,
    is: { machine: undefined },
  },
  {
    key: 'prepare.link',
    machine: {},
    group: true,
    project: false,
    read: (config) => answersFor(config, 'app').prepare?.link,
    is: { machine: undefined },
  },
  {
    key: 'sync',
    machine: {},
    group: 'off',
    project: 'ask',
    read: (config) => syncFor(config, 'app'),
    is: { machine: 'origin' },
  },
  {
    key: 'accounts.durable',
    machine: { workers: { accounts: { durable: 'house' } } },
    group: 'shared',
    project: 'mine',
    read: (config) => accountFor(config, 'app', 'durable'),
    is: { machine: 'house' },
  },
]

/** `{ 'a.b': 1 }` as `{ a: { b: 1 } }`. */
function nested(key: string, value: unknown): Said {
  return key
    .split('.')
    .reverse()
    .reduce<unknown>((inner, part) => ({ [part]: inner }), value) as Said
}

function configOf(machine: Said, group: Said | null, project: Said): Config {
  const { workers, ...rest } = machine
  return ConfigSchema.parse({
    ...rest,
    workers: { routes: { main: {}, fast: {}, deep: {} }, default: 'main', ...(workers as Said) },
    accounts: {
      house: { harness: 'durable' },
      shared: { harness: 'durable' },
      mine: { harness: 'durable' },
    },
    projects: {
      app: { root: '/src/app', ...project, ...(group === null ? {} : { group: 'client' }) },
      other: { root: '/src/other' },
    },
    ...(group === null ? {} : { groups: { client: group } }),
  })
}

describe('who answers a setting', () => {
  it('is asked of every setting a group can hold', () => {
    // Out of the schema, so one added tomorrow fails here until its order is held too.
    const shape = GroupConfigSchema.shape
    const inside = (key: string, block: { shape: object }) =>
      Object.keys(block.shape).map((one) => `${key}.${one}`)
    const held = Object.keys(shape)
      .filter((key) => !['title', 'company', 'tade_reaches', 'orchestrator'].includes(key))
      .flatMap((key) => {
        if (key === 'checks') return inside(key, shape.checks.unwrap())
        if (key === 'budget') return inside(key, shape.budget.unwrap())
        if (key === 'prepare') return inside(key, shape.prepare.unwrap())
        return key === 'accounts' ? ['accounts.durable'] : [key]
      })
    expect(EVERY.map((one) => one.key).sort()).toEqual(held.sort())
  })

  it('is asked of every project setting but the ones only one project can have', () => {
    const group = Object.keys(GroupConfigSchema.shape)
    const project = Object.keys(ProjectConfigSchema.shape)
    expect(project.filter((key) => !group.includes(key))).toEqual([
      'root',
      'brief',
      'group',
      'links',
      'share',
      'allow',
      'other_folders',
      'builds',
    ])
    expect(Object.keys(GroupConfigSchema.shape.checks.unwrap().shape)).not.toContain('run_here')
  })

  for (const { key, machine, group, project, read, is } of EVERY) {
    it(`${key}: the project, then its group, then the machine`, () => {
      const all = nested(key, group)
      const own = nested(key, project)
      expect(read(configOf(machine, null, {}))).toEqual(is.machine)
      expect(read(configOf(machine, {}, {}))).toEqual(is.machine)
      expect(read(configOf(machine, all, {}))).toEqual('group' in is ? is.group : group)
      expect(read(configOf(machine, all, own))).toEqual('project' in is ? is.project : project)
      expect(read(configOf(machine, {}, own))).toEqual('project' in is ? is.project : project)
      // And never to a project that is not in it.
      expect(answersFor(configOf(machine, all, {}), 'other')).toEqual({})
    })
  }

  it('is asked a key at a time, so one answer of its own leaves the rest to the group', () => {
    const config = configOf(
      {},
      { checks: { before: 'commit', on_red: 'tell' }, budget: { usd_per_day: 50 }, sync: 'off' },
      { checks: { before: 'off' }, budget: { tokens_per_day: 7 } },
    )
    expect(checksFor(config, 'app')).toMatchObject({ before: 'off', on_red: 'tell' })
    expect(answersFor(config, 'app').budget).toEqual({ usd_per_day: 50, tokens_per_day: 7 })
    expect(answeredAt(config, 'app', 'checks.before')).toBe('projects.app.checks.before')
    expect(answeredAt(config, 'app', 'sync')).toBe('groups.client.sync')
    expect(answeredAt(config, 'app', 'push')).toBeNull()
  })

  it('tells extensions whether Tade is named in a project as its group and it say', () => {
    const on = { no_attribution: 'on' }
    const told = (own: Said) => projectsTold(configOf({}, on, own)).app?.no_attribution
    expect(told({})).toBe('on')
    expect(told({ no_attribution: 'off' })).toBe('off')
    expect(projectsTold(configOf({}, on, {})).other?.no_attribution).toBeUndefined()
    // And the orchestrator may set it for a group on their words, as for one project.
    expect(settingReach('groups.client.no_attribution').reach).toBe('asked')
  })

  it('counts a budget for each project and never a total: both have the whole of it', () => {
    const config = ConfigSchema.parse({
      projects: { app: { root: '/a', group: 'client' }, web: { root: '/w', group: 'client' } },
      groups: { client: { budget: { usd_per_day: 50 }, max_parallel: 2 } },
    })
    for (const name of ['app', 'web'])
      expect(answersFor(config, name)).toMatchObject({
        budget: { usd_per_day: 50 },
        max_parallel: 2,
      })
    const rows = settingsOf(config).flatMap((group) => group.settings)
    for (const path of [
      'groups.client.budget.usd_per_day',
      'groups.client.budget.tokens_per_day',
      'groups.client.max_parallel',
    ]) {
      const row = rows.find((one) => one.path === path)
      expect(row?.title, path).toContain('for each project')
      expect(row?.means, path).toContain('never a total')
    }
  })

  it('files a group’s sign-in under every project it answers for', () => {
    const config = configOf({}, { accounts: { durable: 'shared' } }, {})
    expect(signInUse(config, 'durable', 'shared').projects).toEqual(['app'])
  })
})

describe('a config with no groups', () => {
  const config = ConfigSchema.parse({
    projects: { app: { root: '/src/app', push: 'never', checks: { before: 'off' } } },
  })

  it('answers what the project says and no more, and offers nothing about a group on its page', () => {
    expect(config.groups).toEqual({})
    expect(answersFor(config, 'app')).toEqual(ownAnswers(config, 'app'))
    expect(answersFor(config, 'app')).toEqual({ push: 'never', checks: { before: 'off' } })
    expect(answersFor(config, null)).toEqual({})
    expect(answersFor(config, 'gone')).toEqual({})
    const rows = settingsOf(config).find((group) => group.id === 'projects')?.settings ?? []
    expect(rows.some((row) => /\.(?:group|same_as_group|test_command)$/.test(row.path))).toBe(false)
    expect(rows.filter((row) => row.answered)).toEqual([])
    // The one row that is new: where a first group is made.
    const groups = settingsOf(config).find((group) => group.id === 'project-groups')
    expect(groups?.settings.map((row) => row.path)).toEqual(['new_group'])
  })
})

describe('the file', () => {
  it('refuses a group nobody wrote, and holds a group’s route and accounts as a project’s', () => {
    const issue = (text: string) => {
      const read = parseConfig(text)
      return read.ok ? null : read.issues[0]
    }
    const app = 'projects:\n  app:\n    root: /a\n'
    expect(issue(`${app}    group: gone\n`)).toMatchObject({
      path: 'projects.app.group',
      message: 'unknown group "gone" (have: none)',
    })
    expect(issue(`${app}groups:\n  client:\n    worker: gone\n`)?.path).toBe('groups.client.worker')
    expect(issue(`${app}groups:\n  client:\n    accounts:\n      durable: gone\n`)?.path).toBe(
      'groups.client.accounts.durable',
    )
  })

  it('has no setting for what only one project can have', () => {
    const read = parseConfig(
      'groups:\n  client:\n    root: /a\n    brief: x\n    checks:\n      run_here: { a: true }\n',
    )
    expect(read.ok && [...read.unknown].sort()).toEqual([
      'groups.client.brief',
      'groups.client.checks.run_here',
      'groups.client.root',
    ])
  })

  it('ignores a group’s builds and keeps a project’s own out of its inherited answers', () => {
    const read = parseConfig('groups:\n  client:\n    builds:\n      shared: /b/group\n')
    expect(read.ok && read.unknown).toEqual(['groups.client.builds'])

    const config = ConfigSchema.parse({
      projects: {
        app: { root: '/a', group: 'client', builds: { shared: '/b/app' } },
      },
      groups: { client: {} },
    })
    expect(config.projects.app?.builds).toEqual({ shared: '/b/app' })
    expect(ownAnswers(config, 'app')).not.toHaveProperty('builds')
    expect(answersFor(config, 'app')).not.toHaveProperty('builds')
  })
})

describe('joining, leaving and removing', () => {
  const config = ConfigSchema.parse({
    projects: {
      app: { root: '/a', push: 'never', sync: 'off', checks: { full: 'per-task' } },
      web: { root: '/w', group: 'client' },
    },
    groups: {
      client: { title: 'Client A', push: 'branch', sync: 'off', checks: { full: 'per-task' } },
      solo: {},
    },
  })
  const done = (path: string, value: string, from = config) =>
    withWrites(from, groupWrites(from, path, value) ?? [])

  it('makes one by what to call it, and refuses a second of the name', () => {
    expect(groupNameFrom('  Client B! ')).toBe('client-b')
    expect(groupWrites(config, 'new_group', 'Client B')).toEqual([
      { path: 'groups.client-b.title', value: 'Client B' },
    ])
    expect(() => groupWrites(config, 'new_group', 'client')).toThrow(/There is a group/)
    expect(() => groupWrites(config, 'new_group', '!!')).toThrow(/needs a name/)
  })

  it('keeps every answer of its own on joining, and offers the ones the group says too', () => {
    const after = done('groups.client.projects.app', 'true')
    expect(membersOf(after, 'client')).toEqual(['app', 'web'])
    expect(ownAnswers(after, 'app')).toEqual(ownAnswers(config, 'app'))
    expect(answersFor(after, 'app').push).toBe('never')
    expect(sameAsGroup(after, 'app').sort()).toEqual(['checks.full', 'sync'])
    // From the project's own row it is the same act.
    expect(groupWrites(config, 'projects.app.group', 'client')).toEqual(
      groupWrites(config, 'groups.client.projects.app', 'true'),
    )
    // Everything the group would say, the project says itself, so nothing is another value.
    expect(effectsSaid(config, 'groups.client.projects.app', 'true')).toEqual([])
  })

  it('clears only what is the same, only when asked, and changes no value by it', () => {
    const joined = done('groups.client.projects.app', 'true')
    const cleared = done('projects.app.same_as_group', '', joined)
    expect(answeredKeys(ownAnswers(cleared, 'app'))).toEqual(['push'])
    for (const key of ['push', 'sync', 'checks.full'])
      expect(answerAt(answersFor(cleared, 'app'), key)).toEqual(
        answerAt(answersFor(joined, 'app'), key),
      )
    expect(effectsSaid(joined, 'projects.app.same_as_group', '')).toEqual([])
  })

  it('says which values change on leaving, and leaves the rest of the project alone', () => {
    const says = effectsSaid(config, 'projects.web.group', '')
    expect(says).toContain('What agents push: branch → never')
    expect(says).toContain('Keep in step: off → origin')
    const after = done('projects.web.group', '')
    expect(groupOf(after, 'web')).toBeNull()
    expect(after.projects.web).toEqual({ root: '/w' })
  })

  it('moves a project from one group to another, since it is in one or none', () => {
    const after = done('groups.solo.projects.web', 'true')
    expect(groupOf(after, 'web')).toBe('solo')
    expect(membersOf(after, 'client')).toEqual([])
    expect(groupWrites(config, 'groups.solo.projects.web', 'false')).toEqual([])
  })

  it('removes a group with its projects out of it first, saying what changes and closing none', () => {
    expect(groupWrites(config, 'groups.client', '')).toEqual([
      { path: 'projects.web.group', value: undefined },
      { path: 'groups.client', value: undefined },
    ])
    const after = done('groups.client', '')
    expect(Object.keys(after.projects)).toEqual(['app', 'web'])
    expect(Object.keys(after.groups)).toEqual(['solo'])
    expect(ConfigSchema.safeParse(after).success).toBe(true)
    expect(effectsSaid(config, 'groups.client', '')).toContain(
      'web — What agents push: branch → never',
    )
    expect(() => groupWrites(config, 'groups.client', 'x')).toThrow(/removes the group/)
    expect(() => groupWrites(config, 'groups.gone', '')).toThrow(/no group called gone/)
  })
})

describe('what a project’s page says of each value', () => {
  const config = ConfigSchema.parse({
    agents: { push: 'never' },
    projects: { app: { root: '/a', group: 'client', sync: 'ask' }, web: { root: '/w' } },
    groups: { client: { title: 'Client A', push: 'branch', sync: 'off' } },
  })
  const rows = settingsOf(config).flatMap((group) => group.settings)
  const row = (path: string) => rows.find((one) => one.path === path)

  it('is where it comes from, and what is under its own answer', () => {
    expect(row('projects.app.sync')).toMatchObject({
      value: 'ask',
      fallback: 'off',
      answered: { by: 'this project', under: 'the Client A group' },
    })
    expect(row('projects.app.push')).toMatchObject({
      value: '',
      fallback: 'branch',
      answered: { by: 'the Client A group' },
    })
    expect(row('projects.app.checks.before')?.answered?.by).toBe('this machine')
    expect(row('projects.web.push')).toMatchObject({
      fallback: 'never',
      answered: { by: 'this machine' },
    })
  })

  it('counts a project its group answers for among those that differ from the machine', () => {
    expect(projectOverrides('agents.push', settingsOf(config)).map((one) => one.scope)).toEqual([
      'app',
    ])
  })

  it('shows the shared build folder beside worktree setup, and never on the group card', () => {
    const configured = ConfigSchema.parse({
      projects: {
        app: { root: '/a', group: 'client', builds: { shared: '/b/app' } },
      },
      groups: { client: { prepare: { command: 'make setup' } } },
    })
    const groups = settingsOf(configured)
    const projectRows = groups.find((group) => group.id === 'projects')?.settings ?? []
    const paths = projectRows.map((row) => row.path)
    expect(paths.indexOf('projects.app.builds.shared')).toBe(
      paths.indexOf('projects.app.prepare.command') + 1,
    )
    expect(projectRows.find((row) => row.path === 'projects.app.builds.shared')).toMatchObject({
      title: 'Shared build folder',
      value: '/b/app',
    })
    const groupPaths = (groups.find((group) => group.id === 'project-groups')?.settings ?? []).map(
      (row) => row.path,
    )
    expect(groupPaths).toContain('groups.client.prepare.command')
    expect(groupPaths).not.toContain('groups.client.builds.shared')
  })
})

describe('how far the orchestrator reaches into a group', () => {
  const config = ConfigSchema.parse({
    projects: { app: { root: '/a' }, web: { root: '/w', group: 'plain' } },
    groups: {
      client: { title: 'Client A', prepare: { command: 'make setup' } },
      plain: { push: 'branch' },
    },
    accounts: { work: { harness: 'durable' } },
    workers: { routes: { default: {}, fast: {} } },
  })
  const rows = settingsOf(config).flatMap((group) => group.settings)
  const row = (path: string) => {
    const found = rows.find((one) => one.path === path)
    if (!found) throw new Error(`no row at ${path}`)
    return found
  }

  it('is never further than into a project’s own setting of the name', () => {
    const far = { open: 2, asked: 1, never: 0 } as const
    for (const { key } of EVERY) {
      const group = settingReach(`groups.client.${key}`)
      const project = settingReach(`projects.app.${key}`)
      expect(far[group.reach], key).toBeLessThanOrEqual(far[project.reach])
      // One project's push is an ordinary request; a whole group's takes their words.
      if (key !== 'push') expect(group.reach, key).toBe(project.reach)
    }
    expect(settingReach('groups.client.push').reach).toBe('asked')
    expect(settingReach('groups.client.test_command').reach).toBe('never')
    // A key nobody has decided about is refused on the day it is added.
    expect(settingReach('groups.client.something_next').reach).toBe('never')
  })

  it('stops at any change that would run a command, or take one away', () => {
    const never = (path: string, value: string, from = config) =>
      neverMoved(from, groupWrites(from, path, value) ?? [])
    expect(never('projects.app.group', 'client')).toBe('projects.app.prepare.command')
    expect(never('groups.client.projects.app', 'true')).toBe('projects.app.prepare.command')
    expect(never('groups.client', '')).toBe('groups.client.prepare.command')
    const joined = withWrites(config, groupWrites(config, 'projects.app.group', 'client') ?? [])
    expect(never('projects.app.group', '', joined)).toBe('projects.app.prepare.command')
    // One that only shares what the orchestrator may set is no such change.
    expect(never('projects.app.group', 'plain')).toBeNull()
    expect(never('groups.plain', '')).toBeNull()
  })

  it('takes a line naming the group, never one about a project’s own setting', () => {
    const budget = row('groups.client.budget.usd_per_day')
    expect(namedBy(budget, ['give app a budget of 20 dollars a day'])).toBeNull()
    expect(namedBy(budget, ['how is the client getting on?'])).toBeNull()
    expect(namedBy(budget, ['give the client a group a budget of 20 dollars a day'])).not.toBeNull()
    const push = row('groups.plain.push')
    expect(namedBy(push, ['what agents push in app'])).toBeNull()
    expect(namedBy(push, ['set groups.plain.push to never'])).not.toBeNull()
    // A setting's path is not a line about removing the whole group.
    expect(namedBy(row('groups.plain'), ['set groups.plain.push to never'])).toBeNull()
    expect(namedBy(row('groups.plain'), ['remove the plain group'])).not.toBeNull()
  })
})
