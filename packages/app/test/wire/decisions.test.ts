import type { EventInput, TadeEvent } from '@tade/core'
import type { WebActing } from '@tade/web'
import { describe, expect, it } from 'vitest'
import { blocked, task } from '../../../web/test/fixtures.ts'
import { type AppState, initialState } from '../../src/model.ts'
import { DECISIONS_ACTIONS } from '../../src/view/decisions.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Decisions } from '../../src/wire/decisions.ts'

// The window's DECISIONS subject over a stand-in window: what it counts for
// this machine's tile, what it writes down as seen, what it hands to Tade, and
// which door an answer goes through. The fold itself is core's and is held by
// `core/test/waiting.test.ts`; the drawing by `test/decisions.test.ts`.

const NOW = Date.parse('2026-10-08T15:00:00.000Z')

function windowWith(rows = [blocked(), task()], events: TadeEvent[] = []) {
  let state: AppState = initialState()
  const appended: EventInput[] = []
  const noted: string[] = []
  const told: string[] = []
  const answered: unknown[] = []
  const wire = {
    opts: {
      home: '/nowhere',
      client: {
        log: {
          append: async (line: EventInput) => {
            appended.push(line)
          },
        },
      },
    },
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    live: { queueFacts: () => ({ events }), events: [], refresh: async () => {} },
    now: () => NOW,
    openedAt: 0,
    draw: () => {},
  } as unknown as Wiring
  const acting = {
    answer: async (call: unknown, from: unknown) => {
      answered.push({ call, from })
      return { did: true, rev: 'r', said: 'allowed Bash' }
    },
  } as unknown as WebActing
  const decisions = new Decisions(wire, {
    rows: () => rows,
    acting: () => acting,
    revOf: (id) => (id === 'sentry/blocked' ? 'rev-1' : null),
    decideProposal: async () => 'decided',
    note: (text) => noted.push(text),
    tell: async (text) => {
      told.push(text)
    },
    steer: async () => {},
  })
  return {
    decisions,
    appended,
    noted,
    told,
    answered,
    get state() {
      return state
    },
    set: (next: Partial<AppState>) => {
      state = { ...state, ...next }
    },
  }
}

describe('what the window holds of what waits', () => {
  it('counts for this machine’s tile what the Inbox lists', () => {
    const red = task({
      id: 'sentry/red',
      checks: { state: 'fail', failed: ['tests'], missing: [], overridden: false },
    })
    const { decisions } = windowWith([blocked(), red, task()])
    expect(decisions.waiting().map((one) => one.kind)).toEqual(['approval', 'red'])
    // Not only what asks and what failed: red checks are the Inbox's too.
    expect(decisions.count()).toBe(2)
  })

  it('writes down what DECISIONS showed as seen once, and never a line a frame', () => {
    const w = windowWith()
    w.decisions.facts()
    expect(w.appended).toHaveLength(0)
    w.set({ side: 'decisions' })
    w.decisions.facts()
    w.decisions.facts()
    expect(w.appended).toHaveLength(1)
    expect(w.appended[0]).toMatchObject({
      type: 'inbox_seen',
      detail: { items: ['approval:sentry/blocked:req_914@req_914'], surface: 'window', by: 'you' },
    })
  })
})

describe('answering', () => {
  it('allows an approval through the away view’s own act, as the keyboard', async () => {
    const w = windowWith()
    const [item] = w.decisions.waiting()
    await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.(`0 ${item?.key}`)
    expect(w.answered).toEqual([
      {
        call: { task: 'sentry/blocked', was: 'rev-1', approval: 'req_914', allow: true },
        from: { how: 'local' },
      },
    ])
  })

  it('answers a question put with tade_ask, writes who, and tells the orchestrator that asked', async () => {
    const asked: TadeEvent = {
      seq: 1,
      ts: new Date(NOW - 60_000).toISOString(),
      type: 'question_asked',
      urgency: 'blocking',
      task: null,
      lane: null,
      run: null,
      detail: {
        id: 'q1',
        question: 'A or B?',
        options: ['A', 'B'],
        to: 'person',
        by: 'orchestrator',
      },
    }
    const w = windowWith([], [asked])
    await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.('1 asked:q1')
    expect(w.appended).toEqual([
      expect.objectContaining({
        type: 'question_answered',
        detail: { id: 'q1', answer: 'B', picked: 1, by: 'you' },
      }),
    ])
    expect(w.told).toEqual(['The person answered "A or B?" from the Inbox: B.'])
  })

  it('hands what is ticked to Tade as news in its own words, and unticks it', () => {
    const w = windowWith()
    const [item] = w.decisions.waiting()
    w.set({ ticked: [item!.key] })
    w.decisions.actions()[DECISIONS_ACTIONS.hand]?.('')
    expect(w.noted).toHaveLength(1)
    expect(w.noted[0]).toContain('[approval:sentry/blocked:req_914]')
    expect(w.state.ticked).toEqual([])
  })
})
