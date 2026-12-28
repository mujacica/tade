import { describe, expect, it } from 'vitest'
import { ConfigSchema } from '../src/config.ts'
import { settingsOf } from '../src/settings.ts'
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
      'How agents work',
      'Models & money',
      'Reaching you',
      'Projects',
      'Project groups',
      'This machine',
      'Tade itself',
      'Server',
    ])
    expect(GROUPS.filter((one) => one.link).map((one) => one.id)).toEqual(['tade-itself'])
    expect(GROUPS.filter((one) => one.serverOnly).map((one) => one.id)).toEqual(['server'])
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
    expect(home('budget.usd_per_day')).toBe('models-and-money')
    expect(home('orchestrator.model')).toBe('models-and-money')
    expect(home('surfaces.window.notify')).toBe('reaching-you')
    expect(home('surfaces.voice.talk.key')).toBe('reaching-you')
    expect(home('agents.push')).toBe('how-agents-work')
    expect(home('checks.before')).toBe('how-agents-work')
    expect(home('queue.holds')).toBe('how-agents-work')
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
      'surfaces.voice.stt.driver',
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

  it('draws the key you hold to talk once, on Voice beside how you talk', () => {
    const talk = server.filter((group) =>
      group.settings.some((row) => row.path === 'surfaces.voice.talk.key'),
    )
    expect(talk.map((group) => group.id)).toEqual(['voice'])
  })
})
