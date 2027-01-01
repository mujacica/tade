import { describe, expect, it } from 'vitest'
import { agentsView, countsOf, projectNow, tabsView } from '../src/assets/next/agents.js'
import { everyRow } from '../src/assets/next/folds.js'
import { HOME, placeOf } from '../src/assets/next/place.js'
import { applySnapshot, emptyStore } from '../src/assets/store.js'
import { projector } from '../src/reading.ts'
import { deskInput } from './desk-world.ts'
import { NOW, reach } from './fixtures.ts'

// The project tabs and the agents sidebar, as the window's top and side: one
// project at a time, what needs you first, and its queue and work under it.

const store = emptyStore()
applySnapshot(store, projector(deskInput({ reach: reach() }), NOW).snapshot())
const rows = everyRow(store)
const names = [...new Set(rows.map((row) => row.project))].sort()

describe('which project the side is of', () => {
  it('is the one the address names, then the open agent’s, then where something needs you', () => {
    expect(projectNow({ ...HOME, project: names[1] ?? null }, rows, names)).toBe(names[1])
    const one = rows.find((row) => row.kind === 'task')
    expect(projectNow({ ...HOME, task: one?.id ?? null }, rows, names)).toBe(one?.project)
    const needs = rows.find((row) => row.group === 'need')
    expect(projectNow(HOME, rows, names)).toBe(needs?.project ?? names[0])
    expect(projectNow(HOME, [], [])).toBeNull()
  })

  it('is kept in the address, so a reload lands on it', () => {
    expect(placeOf('?v=agents&j=parcel-api')).toMatchObject({
      view: 'agents',
      project: 'parcel-api',
    })
  })
})

describe('the tabs', () => {
  it('counts every mark in the terminal’s order, and nothing that is none', () => {
    for (const name of names) {
      const counts = countsOf(rows, name)
      expect(counts.every((one) => one.n > 0)).toBe(true)
      const order = ['need', 'fail', 'work', 'queue', 'idle', 'stopped', 'parked']
      expect(counts.map((one) => order.indexOf(one.key))).toEqual(
        [...counts.map((one) => order.indexOf(one.key))].sort(),
      )
    }
  })

  it('counts queued work, queue-only rows and what waits on the person', () => {
    const counted = countsOf(
      [
        { project: 'p', kind: 'task', group: 'work', task: { mark: 'working' }, queued: null },
        {
          project: 'p',
          kind: 'task',
          group: 'queue',
          task: { mark: 'stopped' },
          queued: { state: { kind: 'waiting' } },
        },
        {
          project: 'p',
          kind: 'queue',
          group: 'queue',
          task: null,
          queued: { state: { kind: 'ready' } },
        },
        {
          project: 'p',
          kind: 'task',
          group: 'need',
          task: { mark: 'needs-you' },
          queued: { state: { kind: 'held' } },
        },
        {
          project: 'p',
          kind: 'task',
          group: 'off',
          task: { mark: 'parked', parked: true },
          queued: null,
        },
      ],
      'p',
    )
    expect(counted).toEqual([
      { key: 'need', glyph: '!', n: 1 },
      { key: 'work', glyph: '⠿', n: 1 },
      { key: 'queue', glyph: '◌', n: 2 },
      { key: 'parked', glyph: '‖', n: 1 },
    ])
  })

  it('give each project its own accent, and mark the one chosen', () => {
    const tabs = tabsView(names, rows, names[0] ?? null, HOME)
    expect(new Set(tabs.map((one) => one.accent)).size).toBe(Math.min(8, names.length))
    expect(tabs.filter((one) => one.on).map((one) => one.name)).toEqual([names[0]])
    expect(tabs[0]?.href).toContain('v=agents')
  })

  it('never carries the open agent into another project’s tab', () => {
    const open = rows.find((row) => row.kind === 'task')
    const other = names.find((name) => name !== open?.project)
    if (!open || !other) throw new Error('two projects with an agent are needed')
    const from = { ...HOME, view: 'agents' as const, project: open.project, task: open.id }
    const tab = tabsView(names, rows, open.project, from).find((one) => one.name === other)
    expect(placeOf(tab?.href.slice(1) ?? '')).toMatchObject({
      view: 'agents',
      project: other,
      task: null,
    })
  })

  it('uses the remembered agent supplied for another project’s tab', () => {
    const open = rows.find((row) => row.kind === 'task')
    const other = names.find((name) => name !== open?.project)
    const remembered = rows.find((row) => row.kind === 'task' && row.project === other)
    if (!open || !other || !remembered) throw new Error('two projects with an agent are needed')
    const from = { ...HOME, view: 'agents' as const, project: open.project, task: open.id }
    const destination = {
      ...HOME,
      view: 'agents' as const,
      project: other,
      task: remembered.id,
    }
    const tab = tabsView(names, rows, open.project, from, (name) =>
      name === other ? destination : { ...HOME, view: 'agents', project: name },
    ).find((one) => one.name === other)
    expect(placeOf(tab?.href.slice(1) ?? '')).toMatchObject(destination)
  })
})

describe('the side', () => {
  it('lists every agent in the project, with what needs you first', () => {
    const name = rows.find((row) => row.group === 'need')?.project ?? names[0] ?? ''
    const view = agentsView(store, rows, name, HOME, NOW)
    expect(view?.agents.length).toBeGreaterThan(0)
    expect(view?.agents[0]?.group).toBe('need')
    for (const one of view?.agents ?? [])
      expect(['need', 'fail', 'review', 'work', 'idle', 'stall', 'done', 'off']).toContain(
        one.group,
      )
    // CHANGES, FILES, NOTES, GIT: the window's sections, in its order (`view/sidebar.ts`).
    expect(view?.links.map((one) => one.word)).toEqual([
      'To-do',
      'Documents',
      'Changes',
      'Files',
      'Notes',
      'Git',
    ])
    expect(agentsView(store, rows, null, HOME, NOW)).toBeNull()
  })

  it('opens a section where the address or the pane asks, and keeps the old pages’ addresses', () => {
    // Its sections open in place (asked for by the person, 30 Dec): `?s=` names one, and a
    // project's own Changes, Files or Commits in the pane opens the section it came from.
    const asked = placeOf('?v=agents&j=parcel-api&s=git')
    expect(agentsView(store, rows, 'parcel-api', asked, NOW)?.section).toBe('git')
    const beside = placeOf('?v=commits&j=parcel-api&at=' + 'a'.repeat(40))
    expect(agentsView(store, rows, 'parcel-api', beside, NOW)?.section).toBe('git')
    expect(agentsView(store, rows, 'parcel-api', HOME, NOW)?.section).toBeNull()
    expect(placeOf('?v=schedules&at=parcel-api')).toMatchObject({
      view: 'agents',
      project: 'parcel-api',
      section: 'automations',
    })
    expect(placeOf('?v=branches&at=parcel-api')).toMatchObject({ section: 'git' })
    expect(placeOf('?v=proposals')).toEqual(HOME)
    expect(placeOf('?v=agents&j=parcel-api&s=nowhere').section).toBeNull()
  })

  it('carries what an automation’s acts are asked at: `clock` its rev, `timer` its own', () => {
    const view = agentsView(store, rows, 'parcel-api', HOME, NOW)
    const one = view?.clocks.find((each) => each.clock.id === 'nightly')
    expect(one?.clock.rev).toBe('s0.n0')
    expect(view?.host?.project).toBe('parcel-api')
    expect(view?.clocks.some((each) => each.paused)).toBe(true)
  })

  it('aligns whole-life tokens, money and real worked time with the terminal’s agent row', () => {
    const view = agentsView(store, rows, 'parcel-api', HOME, NOW)
    const agent = view?.agents.find((one) => one.name === 'refill-limiter')
    expect(agent).not.toHaveProperty('cost')
    expect(agent?.what).toBe('Running the tests')
    expect(agent?.tokens).toBe('4.1M tok')
    expect(agent?.runtime).toBe('15m 34s · $0.62')
    const later = agentsView(store, rows, 'parcel-api', HOME, NOW + 1_000)
    expect(later?.agents.find((one) => one.name === 'refill-limiter')?.runtime).toBe(
      '15m 35s · $0.62',
    )
  })

  it('keeps a finished agent’s worked time and journal totals after its live session is gone', () => {
    const source = rows.find((row) => row.id === 'parcel-api/refill-limiter')
    if (!source) throw new Error('no source row')
    const finished = {
      ...source,
      id: 'parcel-api/finished',
      key: 'parcel-api/finished',
      name: 'finished',
      group: 'review',
      what: 'finished',
      task: {
        ...source.task,
        vitals: {
          ...source.task.vitals,
          worked: { ms: 2_004_000, unknown: false, since: null },
          row: {
            ...source.task.vitals.row,
            spend: {
              ...source.task.vitals.row.spend,
              tokens: 28_683_834,
              tokensOnPlan: 282_850,
              usd: 0.396,
              usdExact: 0,
              usdEstimated: 0.396,
            },
            run: {
              since: new Date(NOW - 1_000).toISOString(),
              until: new Date(NOW).toISOString(),
              stateSince: new Date(NOW).toISOString(),
            },
          },
        },
      },
    }
    const view = agentsView(
      store,
      [...rows.filter((row) => row.id !== source.id), finished],
      'parcel-api',
      HOME,
      NOW,
    )
    const agent = view?.agents.find((one) => one.name === 'finished')
    expect(agent).not.toHaveProperty('cost')
    expect(agent?.what).toBe('finished')
    expect(agent?.tokens).toBe('28.7M tok')
    expect(agent?.runtime).toBe('33m 24s · ~$0.40')
  })

  it('shows a plan-run’s tokens without a plan label or a dollar figure', () => {
    const source = rows.find((row) => row.id === 'parcel-api/refill-limiter')
    if (!source) throw new Error('no source row')
    const spend = source.task?.vitals?.row?.spend
    if (!spend) throw new Error('no source spend')
    const planned = {
      ...source,
      id: 'parcel-api/planned',
      key: 'parcel-api/planned',
      name: 'planned',
      task: {
        ...source.task,
        vitals: {
          ...source.task.vitals,
          row: {
            ...source.task.vitals.row,
            spend: {
              ...spend,
              tokensOnPlan: spend.tokens,
              usd: 0,
              usdExact: 0,
              usdEstimated: 0,
              usdListed: 0,
            },
          },
        },
      },
    }
    const view = agentsView(store, [planned], 'parcel-api', HOME, NOW)
    const agent = view?.agents[0]
    expect(agent?.tokens).toBe('4.1M tok')
    expect(agent?.runtime).toBe('15m 34s')
    expect(`${agent?.tokens} ${agent?.runtime}`).not.toMatch(/plan|\$/)
  })
})
