import { stripTerminalSequences } from '@earendil-works/pi-tui'
import { describe, expect, it } from 'vitest'
import { PLAIN } from '../src/skin.ts'
import { beginsStretch, exactlyWhen, STRETCH_MS, toolTook, turnTook } from '../src/talk-times.ts'
import {
  emptyTranscript,
  fromThinker,
  fromTurn,
  interrupted,
  type Transcript,
  thinking,
  turnEnded,
  turnOf,
  withEarlier,
  youSaid,
} from '../src/transcript.ts'
import { transcriptLines } from '../src/transcript-view.ts'

// When each thing in the conversation with the orchestrator was said, and how
// long what took time took: one time per stretch, a duration only where it took
// time, and every line's time on demand (the leader then `t`).

const T0 = Date.UTC(2026, 11, 30, 14, 1, 0)
const S = 1_000
const pointer = { hover: null, pressed: null }
const clock = (at: number) => new Date(at).toISOString().slice(11, 16)
const drawn = (transcript: Transcript, now: number, every = false, width = 60) =>
  transcriptLines(transcript, width, PLAIN, pointer, now, [], false, {}, { clock, every }).map(
    (line) => stripTerminalSequences(line.text).trimEnd(),
  )

/** A turn: you asked at T0, it ran a tool for four minutes twelve, answered, and went idle. */
function aTurn(): Transcript {
  let t = thinking(youSaid(emptyTranscript(), 'ship the to-do list', T0), T0)
  t = fromThinker(t, { type: 'tool', id: 'c1', tool: 'checks_run', input: {} }, T0 + 3 * S)
  t = fromThinker(t, { type: 'tool_done', id: 'c1', ok: true, text: 'green' }, T0 + 255 * S)
  t = fromThinker(t, { type: 'tool', id: 'c2', tool: 'review_open', input: {} }, T0 + 256 * S)
  t = fromThinker(t, { type: 'tool_done', id: 'c2', ok: true, text: '#104' }, T0 + 256 * S + 400)
  t = fromThinker(t, { type: 'message', text: 'Opened PR #104, CI is green.' }, T0 + 300 * S)
  return fromThinker(t, { type: 'idle' }, T0 + 663 * S)
}

describe('what was recorded', () => {
  it('writes down when a tool call answered', () => {
    const t = aTurn()
    const call = t.entries.find((one) => one.kind === 'tool' && one.id === 'c1')
    expect(call?.kind === 'tool' && call.done).toBe(T0 + 255 * S)
  })

  it('writes the length of a finished turn on its last line, and nowhere else', () => {
    const t = aTurn()
    expect(t.thinking).toBeNull()
    expect(turnOf(t, t.entries.at(-1)!)).toBe(663 * S)
    expect(t.entries.slice(0, -1).every((one) => turnOf(t, one) === undefined)).toBe(true)
    // Kept beside the line, never by remaking it: a line is known again by being the same one.
    expect(t.entries.at(-1)).not.toHaveProperty('turn')
  })

  it('keeps no length for a turn you stopped: it did not take that long, it was stopped', () => {
    let t = thinking(youSaid(emptyTranscript(), 'go', T0), T0)
    t = fromThinker(t, { type: 'tool', id: 'c1', tool: 'checks_run', input: {} }, T0 + S)
    t = interrupted(t)
    t = fromThinker(t, { type: 'idle' }, T0 + 60 * S)
    expect(t.entries.every((one) => turnOf(t, one) === undefined)).toBe(true)
  })

  it('keeps none where nothing began, or where the last line was read back out of the record', () => {
    const none = turnEnded(youSaid(emptyTranscript(), 'hi', T0), T0 + S)
    expect(turnOf(none, none.entries[0]!)).toBeUndefined()
    const read = withEarlier(
      { ...emptyTranscript(), thinking: T0 + 10 * S },
      [{ kind: 'reply', text: 'earlier', at: T0 }],
      null,
      () => false,
    )
    const ended = turnEnded(read, T0 + 20 * S)
    expect(turnOf(ended, ended.entries.at(-1)!)).toBeUndefined()
  })

  it('moves the length to the line a settling turn adds after its idle, so it is under the whole turn', () => {
    let t = thinking(youSaid(emptyTranscript(), 'status', T0), T0)
    t = fromThinker(t, { type: 'idle' }, T0 + 30 * S)
    expect(turnOf(t, t.entries.at(-1)!)).toBe(30 * S)
    // The grammar settles the free line afterwards, with Tade's own reply.
    t = fromTurn(t, { utterance: 'status', intent: 'free', reply: 'All quiet.', at: T0 + 31 * S })
    expect(t.entries.at(-1)?.kind).toBe('said')
    expect(turnOf(t, t.entries.at(-1)!)).toBe(30 * S)
    // Nought, never taken away, on the line it left: a page merges fields and hears of none gone.
    expect(t.entries.filter((one) => (turnOf(t, one) ?? 0) > 0)).toHaveLength(1)
    expect(turnOf(t, t.entries.at(-2)!)).toBe(0)
  })

  it('a turn that failed keeps its length on the line saying why', () => {
    let t = thinking(youSaid(emptyTranscript(), 'go', T0), T0)
    t = fromThinker(t, { type: 'failed', reason: 'out of credit' }, T0 + 5 * S)
    expect(t.entries.at(-1)?.kind).toBe('problem')
    expect(turnOf(t, t.entries.at(-1)!)).toBe(5 * S)
  })
})

describe('what is said of it', () => {
  it('a call that answered in a second or more says how long; a quicker one says nothing', () => {
    const t = aTurn()
    const [slow, quick] = t.entries.filter((one) => one.kind === 'tool')
    expect(slow?.kind === 'tool' && toolTook(slow, 0)).toBe('4m 12s')
    expect(quick?.kind === 'tool' && toolTook(quick, 0)).toBe('')
  })

  it('a call still going counts up; one whose end was never seen says nothing, never 0s', () => {
    let t = thinking(youSaid(emptyTranscript(), 'go', T0), T0)
    t = fromThinker(t, { type: 'tool', id: 'c1', tool: 'checks_run', input: {} }, T0)
    const running = t.entries.at(-1)
    expect(running?.kind === 'tool' && toolTook(running, T0 + 75 * S)).toBe('1m 15s')
    const read = withEarlier(
      emptyTranscript(),
      [{ kind: 'tool', id: 'r', tool: 'x', input: {}, ok: true, result: 'ok', at: T0 }],
      null,
      () => false,
    ).entries[0]
    expect(read?.kind === 'tool' && toolTook(read, T0 + 999 * S)).toBe('')
  })

  it('says a turn as its rule does, and a whole moment with the span a call took', () => {
    expect(turnTook(663 * S)).toBe('turn 11m 3s')
    expect(turnTook(400)).toBe('')
    expect(turnTook(undefined)).toBe('')
    const call = aTurn().entries.find((one) => one.kind === 'tool')
    expect(call && exactlyWhen(call)).toBe('14:01:03 → 14:05:15 · Wed 30 Dec')
    expect(exactlyWhen({ kind: 'routed', text: '', at: T0 })).toBe('14:01:00 · Wed 30 Dec')
  })

  it('begins a stretch at what you said, after five minutes of quiet, and where the voice changes', () => {
    const entries = aTurn().entries
    // you · tool · tool · said: you begin it, the orchestrator's first line after you does not.
    expect(entries.map((_, at) => beginsStretch(entries, at))).toEqual([true, false, false, false])
    const later = [
      ...entries,
      { kind: 'tade' as const, text: 'agent finished', at: T0 + 300 * S + STRETCH_MS },
    ]
    expect(beginsStretch(later, later.length - 1)).toBe(true)
    const voice = [...entries, { kind: 'tade' as const, text: 'noted', at: T0 + 301 * S }]
    expect(beginsStretch(voice, voice.length - 1)).toBe(true)
  })
})

describe('the conversation, drawn', () => {
  it('puts one time per stretch at the right, a duration on a slow call, and the turn under it', () => {
    expect(drawn(aTurn(), T0 + 700 * S)).toEqual([
      `❯ ship the to-do list${' '.repeat(34)}14:01`,
      `  ✓ checks run${' '.repeat(40)}4m 12s`,
      '    green',
      '  ✓ review open',
      '    #104',
      '◆ Opened PR #104, CI is green.',
      '  ─ turn 11m 3s',
    ])
  })

  it('with every time asked for, gives every line its clock beside its duration', () => {
    const lines = drawn(aTurn(), T0 + 700 * S, true)
    expect(lines[1]).toMatch(/checks run +4m 12s · 14:01$/)
    expect(lines[3]).toMatch(/review open +14:05$/)
    expect(lines[5]).toMatch(/is green\. +14:06$/)
  })

  it('never puts a time over words: a line with no room for it goes without', () => {
    const t = youSaid(emptyTranscript(), 'x'.repeat(55), T0)
    const lines = drawn(t, T0, false, 60)
    expect(lines[0]).toBe(`❯ ${'x'.repeat(55)}`)
  })

  it('draws no times at all where it is not asked to, so counting its rows costs nothing more', () => {
    const plain = transcriptLines(aTurn(), 60, PLAIN, pointer, T0)
    expect(plain.map((line) => stripTerminalSequences(line.text))).not.toContain('14:01')
    expect(plain.some((line) => line.text.includes('turn 11m'))).toBe(false)
  })
})
