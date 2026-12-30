import { describe, expect, it } from 'vitest'
import { activityOf, agentOf } from '../src/agent.ts'
import { heldWith, pathFor, timelineOf } from '../src/assets/next/timeline-screen.js'
import { agentHeld, earlierActivity, input } from './fixtures.ts'

// An agent's Timeline: what happened to its task, oldest first, in Tade's words,
// out of the same answer the agent's own read gives.

const TASK = 'sentry/away-projection'
const tasks = input().tasks
const NOW = Date.parse('2026-10-08T14:30:00.000Z')

describe('an agent’s Timeline', () => {
  it('is its moments oldest first, each in Tade’s words and coloured by how it went', () => {
    const answer = agentOf(tasks, TASK, agentHeld({ activity: earlierActivity(), earlier: null }))
    const view = timelineOf(answer, NOW)
    expect(view.rows.map((one) => one.said)).toEqual([
      'Was made',
      'Its agent started',
      'Tests failed',
      'Committed',
      'Its agent stopped',
    ])
    expect(view.rows.map((one) => one.tone)).toEqual(['', '', 'bad', 'ok', ''])
    expect(view.rows[0]?.at).toBe('2026-10-08T13:10:00.000Z')
    expect(view.earlier).toBe(false)
    expect(view.none).toBe('')
  })

  it('says there was more before the stretch the machine sent, and never draws it as all', () => {
    const answer = agentOf(tasks, TASK, agentHeld({ activity: earlierActivity(), earlier: '55' }))
    expect(timelineOf(answer, NOW).earlier).toBe(true)
  })

  it('says why there is nothing to draw: not asked yet, not here, nothing kept', () => {
    expect(timelineOf(null, NOW)).toEqual({
      rows: [],
      earlier: false,
      none: 'Asking the machine…',
      reading: true,
    })
    const gone = timelineOf(agentOf(tasks, 'sentry/nothing-here', agentHeld()), NOW)
    expect(gone.none).toBe('This agent is not on this machine any more.')
    const quiet = timelineOf(agentOf(tasks, TASK, agentHeld({ activity: [], earlier: null })), NOW)
    expect(quiet.none).toBe('Nothing has happened to it yet that Tade keeps.')
  })
})

describe('what the Timeline holds as it reads further back', () => {
  const at = (minute: number) =>
    Date.parse(`2026-10-08T14:${String(minute).padStart(2, '0')}:00.000Z`)
  const moment = (id: string, minute: number) => ({
    id,
    at: at(minute),
    kind: 'used' as const,
    what: 'Bash',
    ok: null,
  })
  const answer = (ids: Array<[string, number]>, earlier: string | null) =>
    activityOf(tasks, TASK, { activity: ids.map(([id, m]) => moment(id, m)), earlier })

  it('asks for the moments alone, and the stretch before a cursor', () => {
    expect(pathFor('sentry/away projection')).toBe(
      '/api/agent/sentry/away%20projection?only=activity',
    )
    expect(pathFor(TASK, '120')).toBe('/api/agent/sentry/away-projection?only=activity&before=120')
  })

  it('keeps every moment it was sent as the newest stretch moves on, and the first cursor', () => {
    const first = heldWith(
      null,
      answer(
        [
          ['130', 3],
          ['120', 2],
        ],
        '120',
      ),
    )
    expect(first.earlier).toBe('120')
    // Two moments later the newest stretch's cursor has moved past one still held.
    const later = heldWith(
      first,
      answer(
        [
          ['150', 5],
          ['140', 4],
          ['130', 3],
        ],
        '130',
      ),
    )
    expect(later.activity.map((one) => one.id)).toEqual(['150', '140', '130', '120'])
    expect(later.earlier).toBe('120')
    expect(timelineOf(later, NOW).rows.map((one) => one.key)).toEqual(['120', '130', '140', '150'])
  })

  it('takes a page further back below what it holds, by number, and its cursor', () => {
    const held = heldWith(
      null,
      answer(
        [
          ['130', 3],
          ['120', 2],
        ],
        '120',
      ),
    )
    const back = heldWith(
      held,
      answer(
        [
          ['99', 1],
          ['110', 1],
        ],
        '99',
      ),
      true,
    )
    // Numbers, not text: '99' is older than '110'.
    expect(back.activity.map((one) => one.id)).toEqual(['130', '120', '110', '99'])
    expect(back.earlier).toBe('99')
    const first = heldWith(back, answer([['56', 0]], null), true)
    expect(first.earlier).toBeNull()
    expect(timelineOf(first, NOW).earlier).toBe(false)
  })

  it('keeps its cursor where a page could not be read, so the next scroll asks again', () => {
    const held = heldWith(null, answer([['130', 3]], '130'))
    const unread = { ...answer([], '130'), unread: 'could not read' as const }
    const after = heldWith(held, unread, true)
    expect(after.earlier).toBe('130')
    expect(after.activity.map((one) => one.id)).toEqual(['130'])
  })

  it('holds nothing of an agent that is no longer here', () => {
    const held = heldWith(null, answer([['130', 3]], '130'))
    const gone = heldWith(held, activityOf(tasks, 'sentry/nothing-here', null))
    expect(gone).toEqual({ here: false, activity: [], earlier: null })
    expect(timelineOf(gone, NOW).none).toBe('This agent is not on this machine any more.')
  })
})
