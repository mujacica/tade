// What this machine reports of itself as a place on a Tade Server's rail
// (`reported.ts`): read off its own projection, so a tile on the server says
// what this machine's own page would — and nothing a tile does not need.

import { describe, expect, it } from 'vitest'
import { projector } from '../src/reading.ts'
import { hereReport, inboxOf, listedHere } from '../src/reported.ts'
import { input, NOW } from './fixtures.ts'

const snapshot = () => {
  const made = projector(input({ reach: { device: 'every machine' } }), NOW).snapshot()
  if (made === null) throw new Error('no snapshot')
  return made
}

describe('this machine’s report', () => {
  it('carries its revision, its Inbox by the rail’s rule, and its open projects', () => {
    const shot = snapshot()
    const report = hereReport(shot, 'laptop')
    expect(report.name).toBe('laptop')
    expect(report.rev).toBe(shot.fresh.rev)
    expect(report.inbox).toBe(inboxOf(shot.tasks))
    expect(report.projects.map((one) => one.name)).toEqual(
      shot.projects.filter((one) => one.open).map((one) => one.name),
    )
  })

  it('lists each agent a tile draws with the verbs and revision its own row says', () => {
    const shot = snapshot()
    const report = hereReport(shot, 'laptop')
    for (const project of report.projects)
      for (const agent of project.agents) {
        const row = shot.tasks.find((one) => one.id === agent.task)
        expect(row).toBeDefined()
        if (!row) continue
        expect(listedHere(row)).toBe(true)
        expect(agent.mark).toBe(row.mark)
        expect(agent.reason).toBe(row.reason)
        expect(agent.can).toEqual(row.can.map((one) => one.verb))
        expect(agent.rev).toBe(row.rev)
      }
    // A finished one is its own page's history, never on a tile.
    expect(listedHere({ state: 'merged', mark: 'done', parked: false })).toBe(false)
  })

  it('carries only what was said to Tade and its answers, newest last', () => {
    const report = hereReport(snapshot(), '')
    expect(report.name).toBe('this Tade')
    expect(report.talk.length).toBeLessThanOrEqual(20)
    for (const line of report.talk) expect(['person', 'tade']).toContain(line.who)
  })
})
