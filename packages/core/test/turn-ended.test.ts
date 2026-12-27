import { describe, expect, it } from 'vitest'
import type { TadeEvent } from '../src/events.ts'
import {
  LAST_WORDS_MAX,
  quietTurns,
  TURN_SETTLE_MS,
  type TurnFacts,
  turnEndedTell,
  turnEndStep,
} from '../src/turn-ended.ts'

// An agent's turn ends one of three ways: it finished, it asked, or it wrote
// something in its own last message and stopped. The first two already reach
// somebody; the third reached nobody for every harness until this — on
// 2026-12-17 a Pi Durable agent wrote "I'm stopping here to report" and sat
// until the person happened to look at its pane.

const T = Date.UTC(2026, 11, 17, 15, 13, 49)
const TASK = 'tade/durable-lane-looks-like-tade'
const RUN = `${TASK}/agent`

let seq = 0
function line(type: string, at: number, detail: Record<string, unknown> = {}, task = TASK) {
  return {
    seq: ++seq,
    ts: new Date(at).toISOString(),
    type: type as TadeEvent['type'],
    urgency: 'notable',
    task,
    lane: null,
    run: `${task}/agent`,
    detail,
  } satisfies TadeEvent
}

function fold(lines: TadeEvent[]): Map<string, TurnFacts> {
  const turns = new Map<string, TurnFacts>()
  for (const one of lines) turnEndStep(turns, one)
  return turns
}

const settled = T + TURN_SETTLE_MS + 1

describe('a turn that ended', () => {
  it('reached nobody when it neither finished nor asked: said once, after it settles', () => {
    const turns = fold([
      line('run_started', T - 60_000),
      line('turn_started', T - 50_000),
      line('turn_done', T, { status: 'ok' }),
    ])
    expect(quietTurns(turns, T + 1_000)).toEqual([])
    const said = quietTurns(turns, settled)
    expect(said).toEqual([
      { task: TASK, run: RUN, seq: expect.any(Number), began: T - 50_000, ended: T },
    ])
    expect(quietTurns(turns, settled + 60_000)).toEqual([])
  })

  it('reached somebody when it finished, in the turn or just after it', () => {
    const during = fold([
      line('turn_started', T - 50_000),
      line('task_done', T - 1_000, { by: 'agent' }),
      line('turn_done', T, { status: 'ok' }),
    ])
    expect(quietTurns(during, settled)).toEqual([])
    // A done rule met on the window's next look lands after the turn's end.
    const after = fold([
      line('turn_started', T - 50_000),
      line('turn_done', T, { status: 'ok' }),
      line('task_done', T + 2_000, { by: 'rule', rule: 'idle' }),
    ])
    expect(quietTurns(after, settled)).toEqual([])
  })

  it('is not said of a later turn on a task already finished', () => {
    const turns = fold([
      line('run_started', T - 90_000),
      line('turn_started', T - 80_000),
      line('task_done', T - 70_000, { by: 'agent' }),
      line('turn_done', T - 60_000, { status: 'ok' }),
      line('turn_started', T - 50_000),
      line('turn_done', T, { status: 'ok' }),
    ])
    expect(quietTurns(turns, settled)).toEqual([])
  })

  it('is still said of a quiet turn on a task not finished', () => {
    const turns = fold([
      line('run_started', T - 60_000),
      line('turn_started', T - 50_000),
      line('turn_done', T, { status: 'ok' }),
    ])
    expect(quietTurns(turns, settled)).toHaveLength(1)
  })

  it('is said of a quiet turn after finished work is reopened', () => {
    const turns = fold([
      line('run_started', T - 90_000),
      line('turn_started', T - 80_000),
      line('task_done', T - 70_000, { by: 'agent' }),
      line('turn_done', T - 60_000, { status: 'ok' }),
      line('run_started', T - 40_000),
      line('turn_started', T - 30_000),
      line('turn_done', T, { status: 'ok' }),
    ])
    expect(quietTurns(turns, settled)).toHaveLength(1)
  })

  it('reached somebody when it asked, or handed over a document with a question', () => {
    const asked = fold([
      line('turn_started', T - 50_000),
      line('question_asked', T - 2_000, { id: 'q1', by: 'agent', to: 'orchestrator' }),
      line('turn_done', T, { status: 'ok' }),
    ])
    expect(quietTurns(asked, settled)).toEqual([])
    const handed = fold([
      line('turn_started', T - 50_000),
      line('document_ready', T - 2_000, { produces: '/d.md' }),
      line('turn_done', T, { status: 'ok' }),
    ])
    expect(quietTurns(handed, settled)).toEqual([])
  })

  it('reaches nobody where all it did was hand over a draft and carry on', () => {
    const turns = fold([
      line('turn_started', T - 50_000),
      line('document_ready', T - 2_000, { produces: '/d.md', waits: false }),
      line('turn_done', T, { status: 'ok' }),
    ])
    expect(quietTurns(turns, settled)).toHaveLength(1)
  })

  it('is not said where the person is talking to it in its lane, or a message waits to be typed', () => {
    const typed = fold([
      line('turn_started', T - 50_000),
      line('turn_done', T, { status: 'ok' }),
      line('person_answered', T + 1_000, { words: 'go on', how: 'lane' }),
    ])
    expect(quietTurns(typed, settled)).toEqual([])
    // And the turn their words start is theirs too.
    turnEndStep(typed, line('turn_started', T + 2_000))
    turnEndStep(typed, line('turn_done', T + 30_000, { status: 'ok' }))
    expect(quietTurns(typed, T + 30_000 + TURN_SETTLE_MS + 1)).toEqual([])
    const waiting = fold([
      line('turn_started', T - 50_000),
      line('turn_done', T, { status: 'ok' }),
      line('message_unsent', T + 500, { stands: 'waiting', why: 'mid-turn' }),
    ])
    expect(quietTurns(waiting, settled)).toEqual([])
  })

  it('is not said where it failed, was stopped, or began another turn', () => {
    const failed = fold([
      line('turn_started', T - 50_000),
      line('turn_done', T, { status: 'error' }),
    ])
    expect(quietTurns(failed, settled)).toEqual([])
    const stopped = fold([
      line('turn_started', T - 50_000),
      line('turn_done', T, { status: 'ok' }),
      line('run_exited', T + 1_000, { stopped: true }),
    ])
    expect(quietTurns(stopped, settled)).toEqual([])
    const again = fold([
      line('turn_started', T - 50_000),
      line('turn_done', T, { status: 'ok' }),
      line('turn_started', T + 1_000),
    ])
    expect(quietTurns(again, settled)).toEqual([])
  })

  it('asking in one turn does not excuse the next', () => {
    const turns = fold([
      line('turn_started', T - 90_000),
      line('question_asked', T - 80_000, { id: 'q1', by: 'agent', to: 'orchestrator' }),
      line('turn_done', T - 70_000, { status: 'ok' }),
      line('turn_started', T - 50_000),
      line('turn_done', T, { status: 'ok' }),
    ])
    expect(quietTurns(turns, settled)).toHaveLength(1)
  })

  it('is never said of a chat, which is the person’s own conversation', () => {
    const turns = fold([
      line('turn_started', T - 50_000, {}, 'chats/3'),
      line('turn_done', T, { status: 'ok' }, 'chats/3'),
      line('turn_started', T - 50_000, {}, 'here/k7f2'),
      line('turn_done', T, { status: 'ok' }, 'here/k7f2'),
    ])
    expect(quietTurns(turns, settled)).toEqual([])
  })
})

describe('what the orchestrator is told', () => {
  it('names the agent, says why it is told, and carries its last words as material', () => {
    const told = turnEndedTell(TASK, { kind: 'said', text: "I'm stopping here to report." })
    expect(told).toContain(TASK)
    expect(told).toContain('without finishing')
    expect(told).toContain('"I\'m stopping here to report."')
    expect(told).toContain('tade_steer')
    expect(told).toContain('tade_ask')
  })

  it('says when there were no words, or they could not be read — never as if it said nothing', () => {
    expect(turnEndedTell(TASK, { kind: 'nothing' })).toContain('said nothing')
    expect(turnEndedTell(TASK, { kind: 'unread', why: 'timed out' })).toContain(
      'could not be read (timed out)',
    )
  })

  it('cuts long words, and says where the rest is', () => {
    const told = turnEndedTell(TASK, { kind: 'said', text: 'x'.repeat(LAST_WORDS_MAX + 10) })
    expect(told).toContain('(and more, in its lane)')
    expect(told.length).toBeLessThan(LAST_WORDS_MAX + 1_000)
  })
})
