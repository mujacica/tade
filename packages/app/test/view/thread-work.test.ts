import { stripTerminalSequences } from '@earendil-works/pi-tui'
import { describe, expect, it } from 'vitest'
import type { Frame } from '../../src/frame.ts'
import { turning } from '../../src/turning.ts'
import { LastFrame } from '../../src/view/last-frame.ts'
import { draw } from '../../src/view.ts'
import { WORK_STATES, workScreen } from '../screens/scenarios/thread-work.ts'

// What a channel and a thread say of a question and the work started from it: the question first,
// one live message changed in place, its agent opened from it, and a mark under what was asked.

const TASK = 'tade/cache-ci'
function shown(name: string, thread = true, over: Partial<Frame> = {}, width = 160) {
  const one = WORK_STATES.find((each) => each.name === name)
  if (one === undefined) throw new Error(`no ${name}`)
  const screen = workScreen(one, width, thread)
  const drawn = draw(screen.state, { ...screen.frame, ...over })
  return { ...screen, drawn, rows: drawn.rows.map((row) => stripTerminalSequences(row).trimEnd()) }
}
const has = (rows: readonly string[], words: string) => rows.some((row) => row.includes(words))
const rowOf = (rows: readonly string[], words: string) =>
  rows.findIndex((row) => row.includes(words))

describe('a channel’s message', () => {
  it('is the question, with the way to reply only where nobody has', () => {
    expect(has(shown('no-reply', false).rows, 'Reply in thread')).toBe(true)
    const { rows } = shown('answered', false)
    expect(has(rows, 'Why is CI slow')).toBe(true)
    expect(has(rows, '1 reply')).toBe(true)
    expect(has(rows, 'Reply in thread')).toBe(false)
    expect(has(rows, 'six of its nine')).toBe(false)
  })

  it('offers no first reply where how many there are is not known', () => {
    const { state, frame } = shown('no-reply', false)
    const facts = frame.threads
    if (!facts || 'loading' in facts) throw new Error('no facts')
    for (const thread of facts.fold.threads) thread.replies = null
    const rows = draw(state, frame).rows.map((row) => stripTerminalSequences(row))
    expect(has(rows, 'View thread')).toBe(true)
    expect(has(rows, 'Reply in thread')).toBe(false)
  })

  it('says who is thinking, how many they answer first, and who could not', () => {
    expect(has(shown('thinking', false).rows, 'Tade is thinking…')).toBe(true)
    expect(has(shown('ahead', false).rows, 'Tade is on something else · 2 ahead')).toBe(true)
    expect(has(shown('could-not-answer', false).rows, 'Tade could not answer')).toBe(true)
  })

  it('says the orchestrator is on it from its main conversation, in the channel and the thread', () => {
    for (const thread of [false, true])
      expect(has(shown('from-main', thread).rows, 'Tade · Reading the checks')).toBe(true)
  })

  it.each([
    ['ahead', 'Seen'],
    ['thinking', 'Working'],
    ['needs-you', 'Needs you'],
    ['finished', 'Done'],
    ['failed', 'Failed'],
    ['declined', 'Declined'],
  ])('wears how what it asked goes: %s is %s', (name, word) => {
    const { rows } = shown(name, false)
    // Under its words, and only there: the sidebar and the line say none of these.
    const at = rowOf(rows, 'Why is CI slow')
    expect(has(rows.slice(at + 1, at + 4), ` ${word}`)).toBe(true)
  })

  it('wears no mark once the work was stopped', () => {
    const { rows } = shown('stopped', false)
    expect(has(rows, '1 reply')).toBe(true)
    for (const word of ['Working', 'Seen', 'Done', 'Failed']) expect(has(rows, word)).toBe(false)
  })
})

describe('a thread', () => {
  it('stands on the box, however short', () => {
    const { rows } = shown('no-reply')
    const keys = rowOf(rows, 'b close')
    expect(rows.slice(keys - 5, keys).join('\n')).toContain('install.')
  })

  it('draws the question first and its answer under it', () => {
    const { rows } = shown('answered')
    expect(rowOf(rows, 'six of its nine')).toBeGreaterThan(rowOf(rows, '1 reply'))
  })

  it('says who is asked once, at its foot', () => {
    for (const [name, words] of [
      ['ahead', 'is on something'],
      ['thinking', 'is thinking…'],
    ] as const) {
      const { rows } = shown(name, true, {}, 80)
      const said = rows.filter((row) => row.includes(words) || row.includes('⠋ thinking'))
      expect(said.length, name).toBe(1)
    }
    // Wrapped where the pane is narrow, never cut: how many come first is the end of it.
    expect(has(shown('ahead', true, {}, 80).rows, '2 ahead')).toBe(true)
  })

  it('has one live message per piece of work, each pressed to open its agent', () => {
    const { rows, drawn } = shown('steps')
    expect(rows.filter((row) => row.includes('Open agent ›'))).toHaveLength(2)
    expect(has(rows, '1 of 3 steps')).toBe(true)
    expect(has(rows, 'Waiting to start')).toBe(true)
    const pressed = drawn.hits.flatMap((hit) =>
      hit.target.kind === 'action' ? [hit.target.name] : [],
    )
    expect(pressed).toContain(`show-agent:${TASK}`)
    expect(pressed).toContain('show-agent:tade/split-tests')
  })

  it('says no steps where the harness keeps none', () => {
    expect(has(shown('working').rows, 'steps')).toBe(false)
  })

  it('cuts no step at 80 columns', () => {
    const { rows } = shown('steps', true, {}, 80)
    expect(has(rows, 'Measure three…')).toBe(false)
    expect(has(rows, 'Measure three')).toBe(true)
    expect(has(rows, '11m')).toBe(true)
  })

  it('opens a review where it says it was opened', () => {
    const { drawn } = shown('finished')
    expect(drawn.hits.map((hit) => hit.target)).toContainEqual({
      kind: 'link',
      url: 'https://forge.test/tade/pull/42',
    })
  })

  it('offers the agent’s key only where there is one', () => {
    expect(has(shown('working').rows, 'o open agent')).toBe(true)
    expect(has(shown('answered').rows, 'o open agent')).toBe(false)
  })
})

describe('a beat', () => {
  it('changes the rows that turn and no other', () => {
    const { state, frame, drawn } = shown('working')
    expect(turning(state, frame)).toBe(true)
    const next = draw(state, { ...frame, now: (frame.now ?? 0) + 1_000 })
    const moved = next.rows
      .filter((row, n) => row !== drawn.rows[n])
      .map((row) => stripTerminalSequences(row))
    expect(moved.length).toBeGreaterThan(0)
    expect(moved.length).toBeLessThan(8)
    expect(next.rows).toHaveLength(drawn.rows.length)
    expect(has(moved, 'Editing ci.yml')).toBe(true)
  })

  it('is not missed by what is kept of the last frame, in the channel or the thread', () => {
    for (const thread of [true, false]) {
      const { state, frame } = shown('working', thread)
      const last = new LastFrame()
      const later = { ...frame, now: (frame.now ?? 0) + 1_000 }
      const first = draw(state, frame, last).rows
      const kept = draw(state, later, last).rows
      expect(kept).toEqual(draw(state, later).rows)
      expect(kept).not.toEqual(first)
    }
  })

  it('holds its marks still for somebody who asked for less movement, and its clock goes on', () => {
    const { state, frame } = shown('working')
    const at = (now: number) =>
      draw(state, { ...frame, now, reduceMotion: true })
        .rows.map((row) => stripTerminalSequences(row))
        .find((row) => row.includes('Editing ci.yml · '))
    const now = frame.now ?? 0
    expect(at(now + 100)).toBe(at(now))
    expect(at(now + 5_000)).not.toBe(at(now))
  })
})
