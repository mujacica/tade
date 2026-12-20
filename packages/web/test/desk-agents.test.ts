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
  it('count what needs you, what failed and what works, in that order, and nothing that is none', () => {
    for (const name of names) {
      const counts = countsOf(rows, name)
      expect(counts.every((one) => one.n > 0)).toBe(true)
      const order = ['need', 'fail', 'work']
      expect(counts.map((one) => order.indexOf(one.key))).toEqual(
        [...counts.map((one) => order.indexOf(one.key))].sort(),
      )
    }
  })

  it('give each project its own accent, and mark the one chosen', () => {
    const tabs = tabsView(names, rows, names[0] ?? null, HOME)
    expect(new Set(tabs.map((one) => one.accent)).size).toBe(Math.min(8, names.length))
    expect(tabs.filter((one) => one.on).map((one) => one.name)).toEqual([names[0]])
    expect(tabs[0]?.href).toContain('v=agents')
  })
})

describe('the side', () => {
  it('lists what is going or waits, what needs you first, and leaves the finished to the overview', () => {
    const name = rows.find((row) => row.group === 'need')?.project ?? names[0] ?? ''
    const view = agentsView(store, rows, name, HOME, NOW)
    expect(view?.agents.length).toBeGreaterThan(0)
    expect(view?.agents[0]?.group).toBe('need')
    for (const one of view?.agents ?? [])
      expect(['need', 'fail', 'review', 'work', 'idle', 'stall']).toContain(one.group)
    expect(view?.links.map((one) => one.key)).toEqual([
      'changes',
      'files',
      'commits',
      'overview',
      'notes',
    ])
    expect(agentsView(store, rows, null, HOME, NOW)).toBeNull()
  })

  it('aligns whole-life cost and a ticking run with the terminal’s agent row', () => {
    const view = agentsView(store, rows, 'parcel-api', HOME, NOW)
    const agent = view?.agents.find((one) => one.name === 'refill-limiter')
    expect(agent?.cost).toBe('1.0M plan')
    expect(agent?.runtime).toBe('4m 12s · 3.1M tok · $0.62')
    const later = agentsView(store, rows, 'parcel-api', HOME, NOW + 1_000)
    expect(later?.agents.find((one) => one.name === 'refill-limiter')?.runtime).toBe(
      '4m 13s · 3.1M tok · $0.62',
    )
  })
})
