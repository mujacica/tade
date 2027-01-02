import { afterEach, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement } from '../scripts/still-dom.ts'
import { keepFinishedFilter } from '../src/assets/next/agent-lifecycle.js'
import { agentsSideOf, agentsView } from '../src/assets/next/agents.js'
import { everyRow } from '../src/assets/next/folds.js'
import { HOME } from '../src/assets/next/place.js'
import { projectActs } from '../src/assets/next/side-menu.js'
import { applySnapshot, emptyStore } from '../src/assets/store.js'
import { projector } from '../src/reading.ts'
import { deskInput } from './desk-world.ts'
import { NOW, reach } from './fixtures.ts'

afterEach(() => vi.unstubAllGlobals())

it('shows finished, stopped, failed and working agents together with one Agents filter', () => {
  vi.stubGlobal('document', new StillDocument())
  const kept = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
  })
  const store = emptyStore()
  applySnapshot(store, projector(deskInput({ reach: reach() }), NOW).snapshot())
  const source = everyRow(store).find((one) => one.id === 'parcel-api/refill-limiter')
  if (!source) throw new Error('no working fixture')
  const rows = [
    source,
    ...[
      ['old', 'done', 'done', 1],
      ['recent', 'review', 'done', 2],
      ['stopped', 'off', 'stopped', 0],
      ['failed', 'fail', 'failed', 0],
    ].map(([name, group, mark, at]) => ({
      ...source,
      name,
      group,
      at,
      key: `alone:${name}`,
      id: `parcel-api/${name}`,
      task: { ...source.task, mark, lane: 'stopped' },
    })),
  ]
  const view = agentsView(store, rows, 'parcel-api', HOME, NOW)
  expect(view?.agents.map((one) => one.name)).toEqual([
    'failed',
    source.name,
    'stopped',
    'recent',
    'old',
  ])
  const side = agentsSideOf()
  side.update(view)
  const node = side.node as StillElement
  expect(node.querySelectorAll('a.ag')).toHaveLength(5)
  // One menu on each agent's row; AUTOMATIONS' rows carry their own (`clockActs`).
  expect(node.querySelectorAll('.ag-list .side-row-more')).toHaveLength(5)
  // Hide finished agents is in the project's own ⋯, and its press keeps the choice on this device.
  const ctx = { session: () => ({ acts: {} }), place: () => HOME, paint: () => {} }
  const turned: boolean[] = []
  const filter = (hideFinished: boolean) =>
    projectActs(ctx, { ...view, hideFinished }, () => turned.push(!hideFinished))
      .flat()
      .find((one) => /finished agents/.test(one.label))
  expect(filter(false)?.label).toBe('Hide finished agents')
  expect(filter(true)?.label).toBe('Show finished agents')
  filter(false)?.pick?.()
  expect(turned).toEqual([true])
  keepFinishedFilter(true)
  expect([...kept.values()]).toEqual(['true'])
})
