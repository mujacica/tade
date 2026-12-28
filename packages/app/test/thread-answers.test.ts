import { stripTerminalSequences } from '@earendil-works/pi-tui'
import { describe, expect, it } from 'vitest'
import { addressed } from '../src/router.ts'
import { COLOUR } from '../src/skin.ts'
import { NO_POINTER } from '../src/ui.ts'
import { DECISIONS_ACTIONS } from '../src/view/decisions.ts'
import { renderThread } from '../src/view/threads.ts'
import { frame } from './screens/scenarios/fixtures.ts'
import { INBOX, onThisMac } from './screens/scenarios/machines.ts'
import { THREAD_LINES, threadsFacts } from './screens/scenarios/threads.ts'

// THREADS.md row 1.6: a question drawn in its thread is answered there with
// the Inbox's own pick, so either place settles the one item; and a line typed
// in a thread goes to whom its mention, or else the thread's kind, says.

const asked = INBOX[1]
const drawThread = (width: number) => {
  const facts = threadsFacts(THREAD_LINES, ['checkout', 'search', 'tade'], INBOX)
  const state = {
    ...onThisMac(),
    side: 'threads' as const,
    threads: { place: 'project:tade', thread: 'task:tade/intake-webhooks' },
  }
  const drawn = renderThread(
    state,
    frame({ width, height: 30, threads: facts, waiting: INBOX }),
    width,
    30,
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
      ]),
    )
    const text = drawn.rows.map((row) => stripTerminalSequences(row)).join('\n')
    expect(text).toContain('Register it now')
    expect(text).toContain('Wait for the doorbell')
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
    const rows = drawThread(60).rows.map((row) => stripTerminalSequences(row))
    const at = (words: string) => rows.findIndex((row) => row.includes(words))
    expect(at('Register it now')).toBeGreaterThan(-1)
    expect(at('Wait for the doorbell')).toBeGreaterThan(at('Register it now'))
  })
})

describe('who a line in a thread is for', () => {
  const tasks = ['tade/apns-push-sender', 'tade/intake-webhooks', 'search/fix-typeerror']

  it('steers the task’s own agent in its thread, and Tade everywhere else', () => {
    expect(addressed('go on', 'task:tade/intake-webhooks', tasks)).toEqual({
      to: { to: 'agent', task: 'tade/intake-webhooks' },
      text: 'go on',
    })
    expect(addressed('go on', 'channel:releases', tasks).to).toEqual({ to: 'tade' })
    expect(addressed('go on', 'general:tade', tasks).to).toEqual({ to: 'tade' })
    expect(addressed('go on', null, tasks).to).toEqual({ to: 'tade' })
  })

  it('lets @tade and @<task> override the thread', () => {
    expect(addressed('@tade what is left?', 'task:tade/intake-webhooks', tasks)).toEqual({
      to: { to: 'tade' },
      text: 'what is left?',
    })
    expect(addressed('@apns-push-sender ship it', 'channel:releases', tasks)).toEqual({
      to: { to: 'agent', task: 'tade/apns-push-sender' },
      text: 'ship it',
    })
    expect(addressed('@search/fix-typeerror look again', 'topic:r060', tasks).to).toEqual({
      to: 'agent',
      task: 'search/fix-typeerror',
    })
  })

  it('reads only a leading mention of something known', () => {
    expect(addressed('mail me@example.com', 'channel:releases', tasks)).toEqual({
      to: { to: 'tade' },
      text: 'mail me@example.com',
    })
    expect(addressed('@nobody hello', 'task:tade/intake-webhooks', tasks)).toEqual({
      to: { to: 'agent', task: 'tade/intake-webhooks' },
      text: '@nobody hello',
    })
    // A name two projects share names neither.
    const twice = [...tasks, 'checkout/intake-webhooks']
    expect(addressed('@intake-webhooks hi', 'channel:releases', twice).to).toEqual({ to: 'tade' })
  })
})
