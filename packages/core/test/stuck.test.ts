import { describe, expect, it } from 'vitest'
import type { TadeEvent } from '../src/events.ts'
import {
  capOf,
  capSays,
  freshBrief,
  INSTANT_MS,
  STUCK_TURNS,
  stuckFrom,
  stuckSays,
} from '../src/stuck.ts'

// A saved conversation that cannot be resumed, told apart from a cap Tade itself holds an agent
// to — the two looked the same on ipax on 24 Dec, every turn an error within milliseconds.

const TASK = 'tade/roam-search'
let seq = 0
let clock = Date.parse('2026-12-24T08:00:00Z')

function line(type: string, detail: Record<string, unknown> = {}, after = 1): TadeEvent {
  clock += after
  return {
    seq: ++seq,
    ts: new Date(clock).toISOString(),
    type,
    urgency: 'routine',
    task: TASK,
    lane: null,
    run: null,
    detail,
  } as unknown as TadeEvent
}

/** A turn that errors `ms` after it began, with nothing spent: what a store that will not resume does. */
const failedAtOnce = (
  why = 'model_error: messages: text content blocks must be non-empty',
  ms = 11,
) => [line('turn_started', {}, 60_000), line('turn_done', { status: 'error', why }, ms)]

/** A turn that answered. */
const worked = () => [
  line('turn_started', {}, 60_000),
  line('usage', { model: 'claude-opus-5-5' }, 3_000),
  line('turn_done', { status: 'ok' }, 10),
]

const capped = (reached = 400) =>
  line('egress_refused', { why: 'give up', cap: 'calls', reached, limit: 400 }, 1)

describe('a conversation that will not resume', () => {
  it(`is called so after ${STUCK_TURNS} turns in a row each fail at once, with the error`, () => {
    const events = [...worked(), ...failedAtOnce(), ...failedAtOnce(), ...failedAtOnce()]
    const stuck = stuckFrom(events)
    expect(stuck).toEqual({
      kind: 'unresumable',
      why: 'model_error: messages: text content blocks must be non-empty',
      turns: 3,
      healed: false,
    })
    if (stuck.kind !== 'unresumable') throw new Error('unreachable')
    expect(stuckSays(stuck)).toContain("its saved conversation can't be resumed")
    expect(stuckSays(stuck)).toContain('text content blocks must be non-empty')
  })

  it('is not called so for fewer, for slow failures, or once a turn worked again', () => {
    expect(stuckFrom([...failedAtOnce(), ...failedAtOnce()]).kind).toBe('fine')
    const slow = [1, 2, 3].flatMap(() => failedAtOnce('overloaded', INSTANT_MS + 5_000))
    expect(stuckFrom(slow).kind).toBe('fine')
    expect(
      stuckFrom([...failedAtOnce(), ...failedAtOnce(), ...failedAtOnce(), ...worked()]).kind,
    ).toBe('fine')
  })

  it('counts a turn that spent something as one that got somewhere, however fast it failed', () => {
    const spent = [1, 2, 3].flatMap(() => [
      line('turn_started', {}, 60_000),
      line('usage', {}, 5),
      line('turn_done', { status: 'error', why: 'boom' }, 5),
    ])
    expect(stuckFrom(spent).kind).toBe('fine')
  })

  it('is healed once: after a fresh start, a second run of instant failures asks a person', () => {
    const before = [...failedAtOnce(), ...failedAtOnce(), ...failedAtOnce()]
    const fresh = line('conversation_unresumable', { fresh: 'started', by: 'tade' })
    // Just started fresh: its count starts again, so nothing more is done yet.
    expect(stuckFrom([...before, fresh]).kind).toBe('fine')
    const again = stuckFrom([
      ...before,
      fresh,
      ...failedAtOnce(),
      ...failedAtOnce(),
      ...failedAtOnce(),
    ])
    expect(again).toMatchObject({ kind: 'unresumable', healed: true })
  })

  it('is forgotten with its task', () => {
    const events = [...failedAtOnce(), ...failedAtOnce(), ...failedAtOnce(), line('task_removed')]
    expect(stuckFrom(events).kind).toBe('fine')
  })
})

describe('a cap Tade holds an agent to', () => {
  it('is a cap whatever its turns look like, never a conversation to start fresh', () => {
    // roam-search: 400 calls, then every turn refused at once.
    const events = [
      ...worked(),
      capped(),
      ...failedAtOnce('Tade: this task has made 400 model calls'),
      ...failedAtOnce(),
      ...failedAtOnce(),
    ]
    const stuck = stuckFrom(events)
    expect(stuck.kind).toBe('capped')
    if (stuck.kind !== 'capped') throw new Error('unreachable')
    expect(stuck.cap.kind).toBe('calls')
    expect(capSays(stuck.cap)).toBe(
      'Tade stopped its model calls: this task has made 400 model calls, and 400 is where Tade stops one. To go on, raise its cap, or start a new task for what is left.',
    )
  })

  it('is lifted by a raise, and by a call that went through', () => {
    expect(stuckFrom([capped(), line('calls_raised', { calls: 800, by: 'you' })]).kind).toBe('fine')
    expect(stuckFrom([capped(), line('usage', {})]).kind).toBe('fine')
  })

  it('says a spent budget with what lifts it', () => {
    const cap = capOf(
      line('egress_refused', { why: 'budget', level: 'task', spentUsd: 10.02, limitUsd: 10 }),
    )
    expect(cap?.kind).toBe('budget')
    expect(cap && capSays(cap)).toContain("this task's budget of $10.00 is spent ($10.02)")
    expect(cap?.fix).toContain('let it spend more')
  })

  it('is not a credential wanted, a tunnel or a push: only a cap or a budget', () => {
    for (const why of ['no credential', 'subscription unusable', 'tunnel', 'push']) {
      expect(capOf(line('egress_refused', { why }))).toBeNull()
    }
  })
})

describe('what a fresh conversation is told', () => {
  it('says why, the intent, what is committed and the last words, and not to start over', () => {
    const brief = freshBrief({
      intent: 'add search to Away',
      why: "its saved conversation can't be resumed",
      commits: ['a1b2c3d Search results drop known keys', 'd4e5f6a Away search page'],
      summary: 'Pushed to PR #39, CI green; left: catch the failed search in Find.',
    })
    expect(brief).toContain("its saved conversation can't be resumed")
    expect(brief).toContain('add search to Away')
    expect(brief).toContain('- a1b2c3d Search results drop known keys')
    expect(brief).toContain('catch the failed search in Find')
    expect(brief).toContain('Do not start the task over.')
  })

  it('says so where nothing is committed and nothing could be read back', () => {
    const brief = freshBrief({ intent: 'x', why: 'y', commits: [], summary: null })
    expect(brief).toContain('Nothing is committed on its branch yet.')
    expect(brief).toContain('Nothing could be read back')
  })
})
