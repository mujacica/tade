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

  it('carries what each agent waits on, as its own page is sent it, and counts what it cut', () => {
    const shot = snapshot()
    const listed = shot.tasks.find((one) => listedHere(one))
    if (!listed) throw new Error('no agent a tile lists')
    const long = 'x'.repeat(2_500)
    const rows = shot.tasks.map((one) =>
      one.id !== listed.id
        ? { ...one, approval: null, inLane: undefined }
        : {
            ...one,
            approval: {
              id: 'call_1',
              tool: 'bash',
              since: NOW.toString(),
              command: { text: long, notShown: 3 },
            },
            inLane: {
              id: 'ask_1',
              kind: 'question' as const,
              says: 'Which store?',
              tool: null,
              questions: [
                {
                  ask: 'Which store?',
                  header: null,
                  many: false,
                  options: Array.from({ length: 12 }, (_, at) => ({
                    label: `store ${at}`,
                    detail: null,
                  })),
                },
              ],
              pressable: true,
              why: null,
              since: null,
              waits: null,
            },
          },
    )
    const agents = hereReport({ ...shot, tasks: rows }, 'laptop').projects.flatMap(
      (one) => one.agents,
    )
    const agent = agents.find((one) => one.task === listed.id)
    // Cut to fit, and counted: a command not shown whole is never one the desk may allow.
    expect(agent?.approval).toMatchObject({ id: 'call_1', tool: 'bash' })
    expect(agent?.approval?.command).toHaveLength(2_000)
    expect(agent?.approval?.notShown).toBe(503)
    // A question with options cut off could not be answered right from there.
    expect(agent?.asked?.questions[0]?.options).toHaveLength(9)
    expect(agent?.asked?.pressable).toBe(false)
    for (const other of agents.filter((one) => one.task !== listed.id)) {
      expect(other.approval).toBeNull()
      expect(other.asked).toBeNull()
    }
  })

  it('carries only what was said to Tade and its answers, newest last', () => {
    const report = hereReport(snapshot(), '')
    expect(report.name).toBe('this Tade')
    expect(report.talk.length).toBeLessThanOrEqual(20)
    for (const line of report.talk) expect(['person', 'tade']).toContain(line.who)
  })

  it('counts the older lines of talk it did not send', () => {
    const shot = snapshot()
    const asked = shot.chat.find((row) => row.kind === 'asked' && row.text !== null)
    if (asked?.text == null) throw new Error('no line the person said')
    const chat = Array.from({ length: 25 }, (_, i) => ({
      ...asked,
      text: { ...asked.text!, words: `line ${i}` },
    }))
    const report = hereReport({ ...shot, chat }, 'laptop')
    expect(report.talk.map((one) => one.text)).toEqual(
      Array.from({ length: 20 }, (_, i) => `line ${i + 5}`),
    )
    expect(report.talkMore).toBe(5)
  })
})
