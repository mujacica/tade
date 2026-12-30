import { ConfigSchema, inGroups, settingsOf } from '@tade/core'
import type { PlainPage } from '@tade/web'
import { describe, expect, it } from 'vitest'
import {
  HISTORY_MOST,
  plainGlance,
  SAFETY_ASKS,
  settingsAt,
  settingsPage,
} from '../../src/wire/web-plain-settings.ts'

// Settings on a page, grouped as every surface groups it (`GROUPS`): its home,
// a group's page with the summary card, the Changed and Safety filters, a
// search, and one row's own page with what was done to it. Over the rows
// `settingsOf` really builds, so a group or a row moved in core moves here.

const CONFIG = ConfigSchema.parse({
  agents: { push: 'branch' },
  projects: { app: { root: '/src/app', push: 'never' }, web: { root: '/src/web' } },
})
const ROWS = settingsOf(CONFIG)
const page = (at = '', find = '', around = {}) =>
  settingsPage(ROWS, { at, find, from: 0 }, undefined, around)
const rowsOf = (shown: PlainPage) => shown.parts.flatMap((part) => part.rows)

describe('Settings’ home', () => {
  it('is the five groups and Tade itself, each with its state and how many are changed', () => {
    const home = page()
    expect(home.parts).toEqual([])
    expect(home.tabs.map((one) => one.words)).toEqual([
      'Agents',
      'Talking to Tade',
      'Away & notifications',
      'Projects',
      'Project groups',
      'This machine',
      'Tade itself',
    ])
    // Nothing that only a server reads is drawn on a laptop.
    expect(home.tabs.map((one) => one.at)).not.toContain('server')
    expect(home.tabs.at(-1)).toMatchObject({ at: 'tade-itself', link: true })
    const agents = home.tabs[0]
    // What agents may do, in a person's words: never a path and its value.
    expect(agents?.said).toBe('Push their branch · run without asking · checks before push')
    expect(agents?.n).toBe(1)
    expect(home.tabs.find((one) => one.at === 'projects')?.said).toBe(
      '2 projects · 1 differs from this machine',
    )
    // No line says a key path or `set`.
    for (const tab of home.tabs) expect(tab.said ?? '').not.toMatch(/\b(?:set|org)\b|\w\.\w/)
    expect(home.tabs.find((one) => one.at === 'tade-itself')?.said).toBe(
      'No crash reporting chosen · no keys kept',
    )
    expect(home.chips).toEqual([
      expect.objectContaining({ at: 'changed', words: 'Changed', on: false }),
      expect.objectContaining({ at: 'safety', words: 'Safety', on: false }),
    ])
  })

  it('takes an older group’s link to the group that holds it now', () => {
    expect(settingsAt('task-bumps')).toEqual({ kind: 'group', id: 'agents', scope: '' })
    // What a group was called before the regrouping still opens its rows.
    expect(settingsAt('models-and-money')).toEqual({ kind: 'group', id: 'agents', scope: '' })
    expect(settingsAt('reaching-you')).toEqual({
      kind: 'group',
      id: 'away-and-notifications',
      scope: '',
    })
    expect(settingsAt('projects/app')).toEqual({ kind: 'group', id: 'projects', scope: 'app' })
    expect(settingsAt('row/agents.push')).toEqual({ kind: 'row', path: 'agents.push' })
  })
})

describe('a group’s page', () => {
  it('opens with its safety rows, then its rows, the rarely changed folded', () => {
    const agents = page('agents')
    expect(agents.said).toMatch(/^what agents may do without you/)
    const [card, ...rest] = agents.parts
    expect(card?.marks).toEqual(['Safety'])
    expect(card?.rows.map((one) => one.key)).toEqual(
      expect.arrayContaining(['agents.push', 'approvals.mode', 'checks.before']),
    )
    // Each opens its own page.
    expect(card?.rows[0]?.to).toEqual({ page: 'settings', at: `row/${card?.rows[0]?.key}` })
    const fold = rest.at(-1)
    expect(fold).toMatchObject({ key: 'advanced', folded: true })
    expect(fold?.title).toMatch(/^Advanced · \d+$/)
    expect(rest.slice(0, -1).flatMap((part) => part.rows.map((one) => one.key))).not.toContain(
      'agents.unattended_turns',
    )
    expect(rowsOf(agents).find((one) => one.key === 'agents.push')?.changed).toBe(true)
  })

  it('draws a project’s own answers one project at a time', () => {
    const projects = page('projects/app')
    expect(projects.by.map((one) => [one.words, one.on])).toEqual([
      ['app', true],
      ['web', false],
    ])
    expect(rowsOf(projects).some((one) => one.key === 'projects.web.push')).toBe(false)
  })
})

describe('changing a setting where it stands', () => {
  const rows = rowsOf(page('agents'))
  const row = (key: string) => {
    const found = rows.find((one) => one.key === key && one.edit !== undefined)
    if (!found) throw new Error(`no control for ${key}`)
    return found
  }

  it('is a switch, a list or a field, set through the same press, with no Change beside it', () => {
    const close = row('agents.close_when_done')
    expect(close.edit).toMatchObject({ kind: 'switch', value: 'false', sure: '' })
    expect(close.edit?.press).toMatchObject({
      verb: 'set',
      typed: { setting: 'agents.close_when_done' },
    })
    expect(close.presses).toEqual([])
    expect(row('agents.workspace').edit?.kind).toBe('pick')
    expect(row('agents.instructions').edit).toMatchObject({ kind: 'line', hint: 'Nothing set' })
  })

  it('asks before a safety row moves, and offers its reset beside a changed value', () => {
    const push = row('agents.push')
    expect(push.edit?.sure).toBe(SAFETY_ASKS)
    expect(push.edit?.value).toBe('branch')
    expect(push.edit?.reset).toMatch(/^↺ Default: /)
    expect(row('agents.close_when_done').edit?.reset).toBe('')
  })

  it('leaves a key to its own presses, and never puts it in a field', () => {
    const keyed = settingsOf(CONFIG, [
      { path: 'extensions.jev.key', title: 'Jev key', means: 'a key', value: 'tsk_1', from: null },
    ])
    const all = rowsOf(settingsPage(keyed, { at: 'row/extensions.jev.key', find: '', from: 0 }))
    expect(all[0]?.edit).toBeUndefined()
    expect(JSON.stringify(all)).not.toContain('tsk_1')
  })
})

describe('the filters and search', () => {
  it('lists only what is changed, each saying where it lives', () => {
    const changed = page('changed')
    const keys = rowsOf(changed).map((one) => one.key)
    expect(keys).toContain('agents.push')
    expect(keys).toContain('projects.app.push')
    expect(keys).not.toContain('projects.web.push')
    const push = rowsOf(changed).find((one) => one.key === 'agents.push')
    expect(push?.over).toBe('Agents · 1 project differs')
  })

  it('answers the window’s own list of what is changed where it is handed one', () => {
    const changed = page('changed', '', { changed: ['machine.name'] })
    expect(rowsOf(changed).map((one) => one.key)).toEqual(['machine.name'])
  })

  it('lists every safety row, and finds a path as it is in the file', () => {
    expect(rowsOf(page('safety')).map((one) => one.key)).toContain('telemetry.dsn')
    expect(rowsOf(page('', 'agents.push'))[0]?.key).toBe('agents.push')
    const found = page('', 'how long are conversations kept')
    expect(rowsOf(found).length).toBeGreaterThan(0)
    expect(found.parts[0]?.title).toMatch(/settings?, best first$/)
  })
})

describe('one setting’s page', () => {
  const history = [
    {
      at: '2026-12-16T09:00:00.000Z',
      path: 'agents.push',
      by: 'orchestrator',
      was: '',
      now: 'never',
      said: 'I don’t want push',
    },
    { at: '2026-12-01T09:00:00.000Z', path: 'agents', by: 'cli', was: 'a', now: 'b' },
  ]

  const blocks = (shown: PlainPage) =>
    Object.fromEntries((shown.parts[2]?.blocks ?? []).map((b) => [b.name, b.words]))

  it('offers no reset beside a value that is its default already', () => {
    const at = settingsPage(settingsOf(ConfigSchema.parse({ approvals: { mode: 'bypass' } })), {
      at: 'row/approvals.mode',
      find: '',
      from: 0,
    })
    expect(at.parts[0]?.rows[0]?.edit?.reset).toBe('')
  })

  it('says what it means, who may change it, where it is in the file, and what was done to it', () => {
    const one = page('row/agents.push', '', { history })
    expect(one.up).toEqual({ at: 'agents', words: 'Agents' })
    expect(one.tabs.find((tab) => tab.on)?.at).toBe('agents')
    const [control, projects, , past] = one.parts
    expect(control?.title).toBe('What agents push')
    expect(control?.marks).toEqual(['Safety', 'Your words'])
    expect(control?.rows[0]).toMatchObject({ name: 'This machine', changed: true })
    // Changed where it stands; its reset says what it goes back to, never "Put it back".
    expect(control?.rows[0]?.edit?.reset).toMatch(/^↺ Default: /)
    expect(blocks(one)['Default']).toBeDefined()
    expect(projects?.title).toBe('Projects · 1 differ')
    expect(projects?.rows.map((row) => [row.name, row.said])).toEqual([
      ['app', 'Nothing of app reaches its remote'],
      ['web', expect.stringMatching(/^as this machine/)],
    ])
    expect(blocks(one)['In config.yaml']).toBe('agents.push: branch')
    expect(blocks(one)['Who may change it']).toMatch(/only when your own words name it/)
    expect(blocks(one)['Takes effect']).toBe('now')
    expect(past?.title).toBe('History · 2')
    expect(past?.rows[0]).toMatchObject({
      name: 'not set → never',
      said: '2026-12-16T09:00:00.000Z',
      long: 'On their words: “I don’t want push”',
    })
    // A change to the path around it is one of its changes, said as such.
    expect(past?.rows[1]?.facts).toContainEqual({ name: 'As part of', words: 'agents', tone: '' })
  })

  it('says a history it could not read, and one there is none of, apart', () => {
    expect(page('row/agents.push', '', { history: 'unavailable' }).parts.at(-1)?.said).toBe(
      'Its history could not be read.',
    )
    expect(page('row/agents.push', '', { history: [] }).parts.at(-1)?.said).toBe(
      'Never changed through Tade.',
    )
    const many = Array.from({ length: HISTORY_MOST + 5 }, (_, n) => ({
      ...history[0],
      at: `2026-12-${String((n % 28) + 1).padStart(2, '0')}T00:00:00.000Z`,
    }))
    const past = page('row/agents.push', '', { history: many }).parts.at(-1)
    expect(past?.title).toBe(`History · ${HISTORY_MOST + 5}`)
    expect(past?.rows.length).toBe(HISTORY_MOST)
  })

  it('is gone, and says so, where there is no such setting', () => {
    expect(page('row/no.such').why).toBe('gone')
  })
})

describe('project groups', () => {
  const rows = settingsOf(
    ConfigSchema.parse({
      projects: {
        app: { root: '/src/app', group: 'client', push: 'never', sync: 'off' },
        web: { root: '/src/web', group: 'client' },
        notes: { root: '/src/notes' },
      },
      groups: { client: { title: 'Client A', push: 'branch', sync: 'off' } },
    }),
  )
  const at = (where: string) => settingsPage(rows, { at: where, find: '', from: 0 })
  const row = (where: string, key: string) => {
    const found = rowsOf(at(where)).find(
      (one) => one.key === key && (one.presses.length > 0 || one.edit !== undefined),
    )
    if (!found) throw new Error(`no ${key} on ${where}`)
    return found
  }
  const from = (key: string) =>
    row('projects/app', key).facts.find((one) => one.name === 'From')?.words

  it('say of each of a project’s values who gives it, and clear its own for the group’s', () => {
    expect(from('projects.app.push')).toBe('this project')
    expect(from('projects.app.checks.before')).toBe('this machine')
    const web = row('projects/web', 'projects.web.push')
    expect(web.facts).toContainEqual({ name: 'From', words: 'the Client A group', tone: '' })
    expect(web.edit?.reset).toBe('')
    const app = row('projects/app', 'projects.app.push').edit
    expect(app?.reset).toMatch(/^↺ As the Client A group says: /)
    expect(app?.press.typed).toEqual({ setting: 'projects.app.push' })
  })

  it('offer to clear what the project and its group both say, naming it', () => {
    const same = row('projects/app', 'projects.app.same_as_group')
    expect(same.facts).toContainEqual({
      name: 'The same in both',
      words: 'Keep in step: off',
      tone: '',
    })
    expect(rowsOf(at('projects/web')).some((one) => one.key.endsWith('same_as_group'))).toBe(false)
  })

  it('say what putting a project in, taking it out and removing the group change', () => {
    const page = 'project-groups/client'
    const put = row(page, 'groups.client.projects.notes')
    expect(put.presses.map((one) => one.words)).toEqual(['Put it in'])
    expect(put.facts[0]?.words).toContain('What agents push: never → branch')
    expect(row(page, 'groups.client.projects.web').presses[0]?.words).toBe('Take it out')
    const remove = row(page, 'groups.client')
    expect(remove.presses).toHaveLength(1)
    expect(remove.presses[0]).toMatchObject({ words: 'Remove it', typed: { value: '' } })
    expect(remove.presses[0]?.sure).toContain('Remove Client A?')
    expect(remove.facts[0]?.words).toContain('web — What agents push: branch → never')
    // Its own answer stays, so nothing about app's push is among them.
    expect(remove.facts[0]?.words).not.toContain('app — What agents push')
  })

  it('make a first one where there are none', () => {
    const none = page('project-groups')
    expect(rowsOf(none).map((one) => one.key)).toEqual(['new_group'])
    expect(rowsOf(none)[0]?.presses[0]?.words).toBe('Make a group')
  })
})

describe('what a linked project’s agents reached for', () => {
  const linked = (over: Record<string, unknown> = {}) =>
    settingsOf(
      ConfigSchema.parse({
        accounts: { northwind: { harness: 'durable' } },
        projects: {
          ledger: { root: '/src/ledger', links: [{ account: 'northwind' }], ...over },
          notes: { root: '/src/notes' },
        },
      }),
    )
  const report = (path: string, blocked = false) => ({
    task: 'ledger/fix',
    place: 'project',
    name: 'tides',
    program: 'cat',
    path,
    blocked,
    at: 1,
  })
  const reachedOn = (
    rows: ReturnType<typeof settingsOf>,
    reports: unknown,
    where = 'projects/ledger',
  ) =>
    settingsPage(rows, { at: where, find: '', from: 0 }, undefined, {
      reached: () => reports as never,
    }).parts.find((part) => part.key === 'reached')

  it('are listed under its rows, Allow writing the path into its allowed folders and Block blocking', () => {
    const rows = linked({ allow: { folders: ['/src/shared'] } })
    const part = reachedOn(rows, [report('/src/tides/a'), report('http://127.0.0.1:7777')])
    expect(part?.title).toBe('Reached outside')
    const [first, web] = part?.rows ?? []
    expect(first).toMatchObject({
      name: 'tides, by cat (reported, not stopped)',
      said: '/src/tides/a',
    })
    const allow = first?.presses.find((one) => one.words === 'Allow')
    expect(allow?.verb).toBe('set')
    expect(allow?.typed).toEqual({
      setting: 'projects.ledger.allow.folders',
      value: '/src/shared /src/tides/a',
    })
    const shown = rowsOf(settingsPage(rows, { at: 'projects/ledger', find: '', from: 0 }))
    // Against the very row's revision, so a press after it moved is refused.
    expect(allow?.was).toBe(
      shown.find((one) => one.key === 'projects.ledger.allow.folders')?.edit?.press.was,
    )
    const block = first?.presses.find((one) => one.words === 'Block')
    expect(block?.typed).toEqual({ setting: 'projects.ledger.other_folders', value: 'block' })
    expect(block?.sure).not.toBe('')
    // Tade's own web page is no folder to let through.
    expect(web?.presses.map((one) => one.words)).toEqual(['Block'])
  })

  it('offer no Block once blocking is on, and none at all on a project with no links', () => {
    const blocking = reachedOn(linked({ other_folders: 'block' }), [report('/src/tides/a', true)])
    expect(blocking?.said).toContain('Blocked now')
    expect(blocking?.rows[0]?.presses.map((one) => one.words)).toEqual(['Allow'])
    expect(reachedOn(linked(), [report('/a')], 'projects/notes')).toBeUndefined()
    expect(reachedOn(linked(), [])).toBeUndefined()
  })

  it('say they could not be read rather than nothing', () => {
    expect(reachedOn(linked(), 'unavailable')?.said).toBe(
      'What its agents reached for could not be read now.',
    )
  })
})

describe('a model row, from away', () => {
  const config = ConfigSchema.parse({
    accounts: { team: { harness: 'durable' }, solo: { harness: 'durable' } },
    workers: { accounts: { durable: 'team' } },
    orchestrator: { account: 'solo', model: 'solo-big' },
  })
  const lists: Record<string, { id: string; name: string }[]> = {
    team: [{ id: 'claude-code/team-one', name: 'Team One' }],
    solo: [{ id: 'claude-code/solo-one', name: 'Solo One' }],
  }
  const asked: (string | null | undefined)[] = []
  const models = (_harness: string, account: string | null | undefined) => {
    asked.push(account)
    return lists[account ?? 'team'] ?? []
  }
  const rowAt = (path: string, around = {}) =>
    rowsOf(
      settingsPage(settingsOf(config), { at: `row/${path}`, find: '', from: 0 }, undefined, around),
    )[0]

  it('is a list of the models of the account it runs on, never a name typed blind', () => {
    const edit = rowAt('orchestrator.model', { models })?.edit
    expect(edit?.kind).toBe('pick')
    // The orchestrator's own account's, not the account new agents run as.
    expect(asked).toContain('solo')
    const values = edit?.options.map((one) => one.value)
    expect(values).toContain('claude-code/solo-one')
    expect(values).not.toContain('claude-code/team-one')
    // What is set now stays offered, though no list that was read has it.
    expect(values).toContain('solo-big')
    expect(edit?.value).toBe('solo-big')
    expect(values?.[0]).toBe('')
  })

  it('keeps its typed Change where the account’s models were never read', () => {
    const row = rowAt('orchestrator.model', { models: () => [] })
    expect(row?.edit).toBeUndefined()
    expect(row?.presses.map((one) => one.words)).toContain('Change')
  })
})

describe('a group’s line on the home', () => {
  const lineOf = (config: object, id: string) =>
    plainGlance(
      inGroups(settingsOf(ConfigSchema.parse(config))).find((one) => one.id === id) ?? fail(id),
    )
  const fail = (id: string): never => {
    throw new Error(`no group ${id}`)
  }

  it('says where away is reached, in words, and that it is off', () => {
    expect(lineOf({ surfaces: { web: { enabled: false } } }, 'away-and-notifications')).toBe(
      'Off: no phone can reach this machine',
    )
    expect(
      lineOf(
        { surfaces: { web: { enabled: true, public: 'tade.example.com' } } },
        'away-and-notifications',
      ),
    ).toBe('On at tade.example.com')
  })

  it('says what Tade runs on, what this machine is called, and what Tade reports', () => {
    expect(lineOf({}, 'talking-to-tade')).toBe('Its default model')
    expect(
      lineOf(
        { orchestrator: { model: 'anthropic/claude-opus-5-5', learn_you: true } },
        'talking-to-tade',
      ),
    ).toBe('claude-opus-5-5 · learns how you work')
    expect(
      lineOf({ machine: { name: 'harbour' }, agents: { keep_awake: true } }, 'this-machine'),
    ).toBe('Called harbour · stays awake')
    expect(
      lineOf({ machine: { name: 'harbour' }, agents: { keep_awake: false } }, 'this-machine'),
    ).toBe('Called harbour · may sleep')
    expect(
      lineOf({ telemetry: { dsn: 'https://k@o1.ingest.sentry.io/1' } }, 'tade-itself'),
    ).toContain('Reports its own trouble')
  })

  it('counts the keys kept, and says whether a server takes requests', () => {
    const group = (id: string, settings: object[]) =>
      ({ id, sections: [{ id: 'credentials', settings }] }) as unknown as Parameters<
        typeof plainGlance
      >[0]
    const key = (value: string) => ({
      path: 'keys.one',
      value,
      fallback: '',
      type: { kind: 'text' },
    })
    expect(plainGlance(group('tade-itself', [key('a')]))).toContain('1 key kept')
    expect(plainGlance(group('tade-itself', [key('a'), key('b'), key('')]))).toContain(
      '2 keys kept',
    )
    const intake = (value: string) => [
      { path: 'surfaces.intake.enabled', value, fallback: 'false', type: { kind: 'flag' } },
    ]
    expect(plainGlance(group('server', intake('true')))).toBe('Takes requests from outside')
    expect(plainGlance(group('server', intake('')))).toBe('No intake')
  })

  it('says what agents may do, a budget as money a day', () => {
    expect(lineOf({ agents: { push: 'never' }, budget: { usd_per_day: 40 } }, 'agents')).toContain(
      'Never push',
    )
    expect(lineOf({ budget: { usd_per_day: 40 } }, 'agents')).toContain('$40 a day')
  })
})
