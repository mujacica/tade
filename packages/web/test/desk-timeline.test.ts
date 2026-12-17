import { describe, expect, it } from 'vitest'
import { agentOf } from '../src/agent.ts'
import { timelineOf } from '../src/assets/next/timeline-screen.js'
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
    expect(timelineOf(null, NOW)).toEqual({ rows: [], earlier: false, none: 'Asking the machine…' })
    const gone = timelineOf(agentOf(tasks, 'sentry/nothing-here', agentHeld()), NOW)
    expect(gone.none).toBe('This agent is not on this machine any more.')
    const quiet = timelineOf(agentOf(tasks, TASK, agentHeld({ activity: [], earlier: null })), NOW)
    expect(quiet.none).toBe('Nothing has happened to it yet that Tade keeps.')
  })
})
