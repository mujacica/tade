import { stripTerminalSequences } from '@earendil-works/pi-tui'
import { describe, expect, it } from 'vitest'
import type { ThreadsFacts } from '../src/frame.ts'
import { COLOUR } from '../src/skin.ts'
import { NO_POINTER } from '../src/ui.ts'
import { DECISIONS_ACTIONS } from '../src/view/decisions.ts'
import { renderThread } from '../src/view/threads.ts'
import { frame } from './screens/scenarios/fixtures.ts'
import { onThisMac } from './screens/scenarios/machines.ts'
import { RELEASE_WAITS, THREAD_LINES, threadsFacts } from './screens/scenarios/threads.ts'

// THREADS.md row 1.6: a question drawn in its thread is answered there with
// the Inbox's own pick, so either place settles the one item.

const asked = RELEASE_WAITS[0]
const drawThread = (width: number, height = 30, over: Partial<ThreadsFacts> = {}) => {
  const facts = {
    ...threadsFacts(THREAD_LINES, ['tade', 'tade-mobile', 'search'], RELEASE_WAITS),
    ...over,
  }
  const state = {
    ...onThisMac(),
    side: 'threads' as const,
    threads: { place: 'channel:releases', thread: 'topic:r060' },
  }
  const drawn = renderThread(
    state,
    frame({ width, height, threads: facts, waiting: RELEASE_WAITS }),
    width,
    height,
    COLOUR,
    NO_POINTER,
  )
  if (drawn === null) throw new Error('the thread did not draw')
  return drawn
}

describe('a card in its thread', () => {
  it('answers with the Inbox’s own pick, one per option', () => {
    expect(asked?.kind).toBe('asked')
    const drawn = drawThread(120)
    const picks = drawn.hits.flatMap((hit) =>
      hit.target.kind === 'action' && hit.target.name.startsWith(DECISIONS_ACTIONS.pick)
        ? [hit.target.name]
        : [],
    )
    expect(new Set(picks)).toEqual(
      new Set([
        `${DECISIONS_ACTIONS.pick}0 ${asked?.key}`,
        `${DECISIONS_ACTIONS.pick}1 ${asked?.key}`,
        `${DECISIONS_ACTIONS.pick}2 ${asked?.key}`,
      ]),
    )
    const text = drawn.rows.map((row) => stripTerminalSequences(row)).join('\n')
    expect(text).toContain('Allow')
    expect(text).toContain('Always')
    expect(text).toContain('also in Inbox ›')
    // The Inbox is still a door to the same card.
    expect(
      drawn.hits.some(
        (hit) =>
          hit.target.kind === 'action' &&
          hit.target.name === `${DECISIONS_ACTIONS.choose}${asked?.key}`,
      ),
    ).toBe(true)
  })

  it('puts the options a row each where they do not fit across', () => {
    // Tall enough to reach the card past the messages above it, each under its own head.
    const rows = drawThread(40, 60).rows.map((row) => stripTerminalSequences(row))
    const at = (words: string) => rows.findIndex((row) => row.includes(words))
    expect(at('Allow')).toBeGreaterThan(-1)
    expect(at('Always')).toBeGreaterThan(at('Allow'))
  })

  it('draws the question once: one card, however many lines of the thread name it', () => {
    const text = drawThread(120)
      .rows.map((row) => stripTerminalSequences(row))
      .join('\n')
    expect(text.split('Wants to push to origin/main').length - 1).toBe(1)
    expect(text.split('also in Inbox ›').length - 1).toBe(1)
  })
})

describe('the row under a thread whose agent works', () => {
  const text = (over: Partial<ThreadsFacts>) =>
    drawThread(120, 60, over)
      .rows.map((row) => stripTerminalSequences(row))
      .join('\n')

  it('is there in a turn, and gone once the turn ends or nobody runs', () => {
    const doing = new Map([['topic:r060', 'Thinking']])
    const quiet = { fold: threadsFacts(THREAD_LINES, ['tade'], []).fold }
    const working = new Map([['topic:r060', 'working' as const]])
    expect(text({ ...quiet, agents: working, doing })).toContain('thinking…')
    const idle = new Map([['topic:r060', 'idle' as const]])
    expect(text({ ...quiet, agents: idle, doing })).not.toContain('thinking…')
    expect(text({ ...quiet, agents: new Map(), doing: new Map() })).not.toContain('thinking…')
  })
})
