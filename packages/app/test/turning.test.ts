import { QUIET_PACE } from '@tade/core/tade-mark'
import { describe, expect, it } from 'vitest'
import type { ActionsView, CheckView } from '../src/frame.ts'
import { initialState, SPIN_MS, spinner, withTasks, withTerminals } from '../src/model.ts'
import { turnedSince, turning, untilMarkMoves, untilTurns } from '../src/turning.ts'

// What makes a look a frame: something on screen turning, and having turned
// since the frame that is there. The window asks this on every look, which is
// up to thirty a second with a lane printing in front of you — and the one
// thing it may never do is decide a frame is not news when a spinner moved.
// `test/wire/frame.probe.test.ts` holds the same rule through the real window.

describe('whether anything on screen turns', () => {
  it('is true while an agent works, in this project or another', () => {
    const state = withTasks(initialState(), [
      { task: 'app/one', state: 'working' },
      { task: 'app/two', state: 'review' },
    ])
    expect(turning(state)).toBe(true)
    // Another project's tab wears its agents' marks, the spinner among them,
    // and the right of the top row counts every project's working.
    expect(turning({ ...state, project: 'elsewhere' })).toBe(true)
    expect(turning(withTasks(initialState(), [{ task: 'app/two', state: 'review' }]))).toBe(false)
  })

  it('is false for an agent that has stalled, whose mark holds still everywhere it is drawn', () => {
    const quiet = withTasks(initialState(), [{ task: 'app/one', state: 'working', stalled: true }])
    expect(turning(quiet)).toBe(false)
    expect(turnedSince(quiet, 0, SPIN_MS)).toBe(false)
    // Beside one still speaking, the spinner turns for that one.
    const going = withTasks(initialState(), [
      { task: 'app/one', state: 'working', stalled: true },
      { task: 'app/two', state: 'working' },
    ])
    expect(turning(going)).toBe(true)
  })

  it('is true while the orchestrator thinks, or one of its tools runs', () => {
    const quiet = initialState()
    expect(turning(quiet)).toBe(false)
    expect(turning({ ...quiet, transcript: { ...quiet.transcript, thinking: 1_000 } })).toBe(true)
    expect(
      turning({
        ...quiet,
        transcript: {
          ...quiet.transcript,
          entries: [
            {
              kind: 'tool',
              id: 't1',
              tool: 'tade_status',
              detail: '',
              state: 'running',
              result: '',
              progress: null,
              at: 1_000,
            },
          ],
        },
      }),
    ).toBe(true)
  })

  // One that is not the state's, and turned only when something else drew:
  // the ACTIONS page draws a spinner of its own, out of what the frame was
  // handed.
  it('is true while a check runs on the ACTIONS page, or a run is going', () => {
    const quiet = initialState()
    expect(turning(quiet, { actions: page() })).toBe(false)
    expect(turning(quiet, { actions: null })).toBe(false)
    expect(turning(quiet, { actions: page({ checks: [check('running')] }) })).toBe(true)
    // Pressed, before the run has written anything down: `Running…` and its
    // tenths of a second, with every check still saying what it said before.
    const asked = { since: 1_000, by: 'you', done: 0, total: 1 }
    expect(turning(quiet, { actions: page({ running: asked }) })).toBe(true)
  })
})

describe('when the spinner next turns', () => {
  it('is the next boundary, never the moment itself', () => {
    expect(untilTurns(1_000)).toBe(SPIN_MS)
    expect(untilTurns(1_001)).toBe(SPIN_MS - 1)
    expect(untilTurns(1_099)).toBe(1)
    for (const now of [0, 1, 37, 99, 100, 12_345, 1_760_000_000_042]) {
      const at = now + untilTurns(now)
      expect(at % SPIN_MS).toBe(0)
      // One glyph on, and only one: the frame drawn then is the next one.
      expect(Math.floor(at / SPIN_MS)).toBe(Math.floor(now / SPIN_MS) + 1)
      expect(spinner(at)).not.toBe(spinner(now))
    }
  })
})

describe('whether a look is worth a frame', () => {
  const working = withTasks(initialState(), [{ task: 'app/one', state: 'working' }])

  it('is a spinner showing another frame than the one on screen', () => {
    // Drawn at the start of a spinner frame, looked at again inside it: the
    // same glyph, and drawing it again is a frame nobody can see.
    expect(turnedSince(working, 1_000, 1_000 + SPIN_MS - 1)).toBe(false)
    expect(turnedSince(working, 1_000, 1_000 + SPIN_MS)).toBe(true)
    expect(spinner(1_000)).not.toBe(spinner(1_000 + SPIN_MS))
  })

  it('caps a look that comes thirty times a second at the ten the spinner moves', () => {
    // A lane printing in front of you asks for a look every 33ms. Every one
    // of them used to be a frame while anything worked.
    let drawn = Number.NEGATIVE_INFINITY
    let frames = 0
    for (let now = 0; now < 1_000; now += 33) {
      if (!turnedSince(working, drawn, now)) continue
      frames++
      drawn = now
    }
    expect(frames).toBe(1_000 / SPIN_MS)
  })

  it('is never, while nothing turns', () => {
    const still = withTasks(initialState(), [{ task: 'app/one', state: 'review' }])
    expect(turnedSince(still, 0, 10_000)).toBe(false)
    // The first frame there ever was is behind every moment.
    expect(turnedSince(working, Number.NEGATIVE_INFINITY, 0)).toBe(true)
  })
})

describe('the empty pane’s mark', () => {
  // Nothing works, and the pane is the empty one: the mark is the only thing
  // that moves, and it may cost frames only while it turns.
  const empty = initialState()
  const turn = QUIET_PACE.restMs
  const cycle = QUIET_PACE.restMs + QUIET_PACE.turnMs

  it('asks for no frame while it rests, and wakes on the boundary its turn starts on', () => {
    expect(turnedSince(empty, 0, SPIN_MS)).toBe(false)
    expect(turnedSince(empty, 0, turn - 1)).toBe(false)
    const wait = untilMarkMoves(empty, 0)
    expect(wait).toBe(turn)
    // The wake is news: it crosses into the turn.
    expect(turnedSince(empty, 0, wait ?? 0)).toBe(true)
  })

  it('draws ten frames a second while it turns, and one more to bring it to rest', () => {
    expect(untilMarkMoves(empty, turn + 30)).toBe(SPIN_MS - 30)
    expect(turnedSince(empty, turn, turn + SPIN_MS)).toBe(true)
    // The last frame of a turn is owed the frame that shows it at rest.
    expect(turnedSince(empty, cycle - SPIN_MS, cycle)).toBe(true)
    expect(turnedSince(empty, cycle, cycle + SPIN_MS)).toBe(false)
    expect(untilMarkMoves(empty, cycle)).toBe(turn)
  })

  it('is still under reduced motion, and where the pane shows anything else', () => {
    expect(untilMarkMoves(empty, turn, { reduceMotion: true })).toBeNull()
    expect(turnedSince(empty, turn, turn + SPIN_MS, { reduceMotion: true })).toBe(false)
    const plan = { ...empty, showingPlan: true }
    expect(untilMarkMoves(plan, turn)).toBeNull()
    const agent = withTasks(initialState(), [{ task: 'app/one', state: 'review' }])
    const focused = { ...agent, focused: 'app/one' }
    expect(untilMarkMoves(focused, turn)).toBeNull()
  })
})

function check(state: string): CheckView {
  return {
    id: 'tests',
    title: null,
    run: null,
    state,
    required: true,
    skip: null,
    chosen: null,
    needs: [],
    summary: null,
    seconds: null,
    startedAt: null,
    at: null,
    commit: 'a1b2c3d',
    carried: false,
    counts: [],
    places: [],
    more: 0,
    tail: [],
  }
}

function page(over: Partial<ActionsView> = {}): ActionsView {
  return {
    task: 'shop/refunds',
    branch: 'tade/refunds',
    base: 'main',
    ahead: 1,
    behind: 0,
    dirty: 0,
    shared: false,
    commit: 'a1b2c3d',
    mine: [],
    others: [],
    review: null,
    checks: [check('passed'), check('failed')],
    rollup: 'fail',
    source: 'the commit hook',
    unread: [],
    running: null,
    notes: [],
    ...over,
  }
}

describe('a command running in the terminal in front', () => {
  const terminal = (busy: boolean) => ({
    terminal: { screen: '$ sleep 9', view: { lines: 1, cursor: { back: 0, column: 9 }, busy } },
  })
  const front = {
    ...withTerminals(initialState(), [{ id: 'app/terminals/1', project: 'app', name: 'x' }]),
    project: 'app',
    bottom: 'app/terminals/1',
  }

  it('turns the mark on its tab, and stops at its prompt', () => {
    expect(turning(front, terminal(true))).toBe(true)
    expect(turnedSince(front, 0, SPIN_MS, terminal(true))).toBe(true)
    expect(turning(front, terminal(false))).toBe(false)
  })

  it('turns nothing once its tab is not in front: its screen is not being read', () => {
    expect(turning({ ...front, bottom: 'orchestrator' }, terminal(true))).toBe(false)
  })
})
