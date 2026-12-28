import type { EventInput, SetChange, TadeEvent } from '@tade/core'
import { setsRev, watchPath } from '@tade/core'
import { NotOffered, type WebActing } from '@tade/web'
import { describe, expect, it } from 'vitest'
import { type AppState, initialState } from '../../src/model.ts'
import { DECISIONS_ACTIONS } from '../../src/view/decisions.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Decisions } from '../../src/wire/decisions.ts'
import type { PressedDoors } from '../../src/wire/inbox-sets.ts'

// A decision pressed in the Inbox changes a setting: an option carries the
// exact changes (`tade_ask`'s `sets`), the card shows them, and pressing it
// applies exactly those as the person's act — written by them, pressed in the
// Inbox, on that question. An option's words alone still change nothing, and
// a question asked before the setting moved is refused rather than applied.

const NOW = Date.parse('2026-12-27T22:00:00.000Z')
const DEVICE = 'device 0123456789abcdef'

const OFF: SetChange = {
  path: 'mcp.servers.linear.enabled',
  value: 'false',
  was: 'true',
  title: 'linear MCP server',
  reach: 'an MCP server is somebody else’s code with tools your agents will call',
}
const WATCH_OFF: SetChange = {
  path: watchPath('app', 'review.ci'),
  value: 'off',
  was: 'on',
  title: 'review.ci watch in app',
  reach: 'a watch starts work on a clock',
}

/** The orchestrator's own question, as `inbox/ask` writes it. */
function asked(detail: Record<string, unknown>): TadeEvent {
  return {
    seq: 1,
    ts: new Date(NOW - 60_000).toISOString(),
    type: 'question_asked',
    urgency: 'blocking',
    task: null,
    lane: null,
    run: null,
    detail: { to: 'person', by: 'orchestrator', ...detail },
  }
}

/** A stand-in window whose settings and watches are a map, written only through the doors. */
function windowWith(events: TadeEvent[], settings: Record<string, string>, on = true) {
  let state: AppState = initialState()
  const appended: EventInput[] = []
  const told: string[] = []
  const writes: { path: string; value: string; by: string; said: string }[] = []
  const turned: { watch: string; project: string; on: boolean; by: string; said: string }[] = []
  let watching = on
  const wire = {
    opts: {
      home: '/nowhere',
      client: { log: { append: async (line: EventInput) => void appended.push(line) } },
    },
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    live: {
      queueFacts: () => ({ events, finished: new Map(), gated: new Set() }),
      refresh: async () => {},
    },
    now: () => NOW,
    openedAt: 0,
    draw: () => {},
  } as unknown as Wiring
  const pressed: PressedDoors = {
    reaches: () => ({}),
    valueOf: (path) => settings[path],
    write: async (path, value, by, said) => {
      writes.push({ path, value, by, said })
      settings[path] = value
      return 'Saved. It applies now.'
    },
    watching: () => watching,
    turnWatch: async (watch, project, turn, by, said) => {
      turned.push({ watch, project, on: turn, by, said })
      watching = turn
      return 'turned'
    },
  }
  const decisions = new Decisions(wire, {
    rows: () => [],
    acting: () => ({}) as WebActing,
    revOf: () => null,
    decideProposal: async () => 'decided',
    note: () => {},
    tell: async (text) => void told.push(text),
    steer: async () => {},
    holdMs: 0,
    pressed: () => pressed,
  })
  return { decisions, appended, told, writes, turned }
}

const question = (sets: unknown) =>
  asked({
    id: 'q1',
    question: 'Turn the linear server off?',
    options: ['Turn it off', 'Leave it'],
    sets,
  })

describe('an option that changes settings, pressed', () => {
  it('applies exactly what it showed, as theirs, pressed in the Inbox on that question', async () => {
    const w = windowWith([question([[OFF, WATCH_OFF], []])], {
      'mcp.servers.linear.enabled': 'true',
      'agents.commit': 'when done',
    })
    const [item] = w.decisions.waiting()
    expect(item?.sets?.[0]).toEqual([OFF, WATCH_OFF])
    await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.(`0 ${item?.key}`)
    await new Promise((resolve) => setImmediate(resolve))
    const said = 'pressed “Turn it off” in the Inbox, on question q1'
    expect(w.writes).toEqual([
      { path: 'mcp.servers.linear.enabled', value: 'false', by: 'you', said },
    ])
    expect(w.turned).toEqual([{ watch: 'review.ci', project: 'app', on: false, by: 'you', said }])
    expect(w.appended).toEqual([
      expect.objectContaining({
        type: 'question_answered',
        detail: { id: 'q1', answer: 'Turn it off', picked: 0, by: 'you', applied: 2 },
      }),
    ])
    // Told it is done, so the orchestrator does not change it a second time.
    expect(w.told[0]).toContain('Their press applied it, as theirs — do not change it again')
  })

  it('changes nothing on the option that shows nothing, or on an option’s words alone', async () => {
    const w = windowWith([question([[OFF], []])], { 'mcp.servers.linear.enabled': 'true' })
    await w.decisions.answerAsked({ was: 'open', id: 'q1', picked: 1, words: '' }, DEVICE)
    expect(w.writes).toEqual([])
    // A question with no sets, whose option's words name the setting exactly: nothing.
    const v = windowWith(
      [
        asked({
          id: 'q2',
          question: 'Set mcp.servers.linear.enabled to false?',
          options: ['mcp.servers.linear.enabled false'],
        }),
      ],
      { 'mcp.servers.linear.enabled': 'true' },
    )
    await v.decisions.answerAsked({ was: 'open', id: 'q2', picked: 0, words: '' }, DEVICE)
    expect(v.writes).toEqual([])
    expect(v.appended[0]?.detail).not.toHaveProperty('applied')
  })

  it('is applied from a device only at what that device drew, never bare', async () => {
    const w = windowWith([question([[OFF], []])], { 'mcp.servers.linear.enabled': 'true' })
    // A device that drew no changes sends `open`: refused, and nothing is answered.
    await expect(
      w.decisions.answerAsked({ was: 'open', id: 'q1', picked: 0, words: '' }, DEVICE),
    ).rejects.toThrow(NotOffered)
    expect(w.writes).toEqual([])
    expect(w.appended).toEqual([])
    // At what it drew: applied, as that device's.
    await w.decisions.answerAsked({ was: setsRev([OFF]), id: 'q1', picked: 0, words: '' }, DEVICE)
    expect(w.writes).toEqual([
      expect.objectContaining({ path: 'mcp.servers.linear.enabled', value: 'false', by: DEVICE }),
    ])
  })

  it('refuses a question asked before the setting moved, and answers nothing', async () => {
    const w = windowWith([question([[OFF], []])], { 'mcp.servers.linear.enabled': 'maybe' })
    await expect(
      w.decisions.answerAsked({ was: setsRev([OFF]), id: 'q1', picked: 0, words: '' }, 'you'),
    ).rejects.toThrow(/has changed since this was asked.*nothing was changed/)
    expect(w.writes).toEqual([])
    expect(w.appended).toEqual([])
  })

  it('refuses what no words reach, whatever the line says, before writing any of it', async () => {
    const name: SetChange = {
      path: 'machine.name',
      value: 'other',
      was: 'ipax',
      title: 'Machine name',
      reach: '',
    }
    const w = windowWith([question([[OFF, name], []])], {
      'mcp.servers.linear.enabled': 'true',
      'machine.name': 'ipax',
    })
    await expect(
      w.decisions.answerAsked({ was: setsRev([OFF, name]), id: 'q1', picked: 0, words: '' }, 'you'),
    ).rejects.toThrow(/Machine name is not changed by an Inbox press/)
    expect(w.writes).toEqual([])
    expect(w.appended).toEqual([])
  })

  it('carries no changes on an agent’s question, however it was passed on', async () => {
    const agent: TadeEvent = {
      ...question([[OFF], []]),
      task: 'app/plan',
      detail: { ...question([[OFF], []]).detail, to: 'orchestrator', by: 'agent' },
    }
    const passed = asked({ id: 'q1', passing: 'yours', sets: [[OFF], []] })
    const w = windowWith([agent, { ...passed, task: 'app/plan' }], {
      'mcp.servers.linear.enabled': 'true',
    })
    expect(w.decisions.waiting().find((one) => one.asked === 'q1')?.sets ?? null).toBeNull()
    await w.decisions.answerAsked({ was: 'open', id: 'q1', picked: 0, words: '' }, 'you')
    expect(w.writes).toEqual([])
  })
})
