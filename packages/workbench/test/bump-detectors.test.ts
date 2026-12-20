import { ConfigSchema, type TadeEvent } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { circlingIn } from '../../extensions/jev/src/circles.ts'
import {
  activeTime,
  checksQueueWait,
  completedTimes,
  failedCorrection,
  jevCircles,
  jevConfirmed,
  noProgress,
  overTime,
  repeatedFailure,
  sameCheck,
} from '../src/bump-detectors.ts'
import { Doings } from '../src/doing.ts'

const task = 'shop/refund'
const run = 'shop/refund/agent'
const now = Date.parse('2026-12-20T12:00:00Z')
const config = ConfigSchema.parse({}).workers.bump
function event(seq: number, type: TadeEvent['type'], detail: TadeEvent['detail'] = {}): TadeEvent {
  return {
    seq,
    type,
    detail,
    ts: new Date(now + seq * 1000).toISOString(),
    urgency: 'routine',
    task,
    run,
    lane: null,
  }
}
const problem = { tool: 'verify_cost', problem: 'expected USD, got EUR' }
const failure = (seq: number, detail = problem) => event(seq, 'tool_call', detail)

const queued = [
  'checks of tade are already running in its own tree: pre-commit. Wait for them rather than starting a second run.',
  'checks_run queued behind three other runs',
]

describe('size bump evidence', () => {
  it('counts the same completed problem, not successes or repeats outside the window', () => {
    const calls = [failure(1), failure(2), failure(3)]
    expect(repeatedFailure(calls, now + 4000, config)?.refs).toEqual([1, 2, 3])
    expect(repeatedFailure(calls, now + 16 * 60_000, config)).toBeNull()
    expect(
      repeatedFailure(
        [...calls, event(4, 'tool_call', { tool: problem.tool })],
        now + 4000,
        config,
      ),
    ).toBeNull()
    for (const problem of [
      '429 rate limit',
      'content policy refusal',
      'another agent changed shared files',
      'quota exhausted',
    ]) {
      expect(
        repeatedFailure(
          [1, 2, 3].map((seq) => failure(seq, { tool: 'tool', problem })),
          now + 4000,
          config,
        ),
      ).toBeNull()
    }
  })

  it('requires a named, delivered steer and a new comparable turn, not a late result from the old attempt', () => {
    const said = 'Fix verify_cost: use the recorded currency instead of the default.'
    const lines = [
      failure(1),
      event(2, 'message_sent', { said, how: 'steer' }),
      event(3, 'message_delivered', { said }),
    ]
    expect(failedCorrection([...lines, failure(4)], now + 5000, config)).toBeNull()
    expect(
      failedCorrection([...lines, event(4, 'turn_started'), failure(5)], now + 6000, config)?.refs,
    ).toEqual([1, 3, 4, 5])
    expect(
      failedCorrection(
        [
          ...lines,
          event(4, 'turn_started'),
          failure(5, { ...problem, problem: 'permission denied' }),
        ],
        now + 6000,
        config,
      ),
    ).toBeNull()
  })

  it('counts required checks only in their attributable tree and starts over on a pass', () => {
    const check = (seq: number, state = 'failed', infrastructure = false) =>
      event(seq, 'check_ran', {
        check: 'types',
        required: true,
        by: task,
        where: 'here',
        state,
        infrastructure,
        startedAt: now + seq * 1000,
      })
    const red = [check(1), check(2), check(3)]
    expect(sameCheck(red, now, task, config)?.refs).toEqual([1, 2, 3])
    expect(sameCheck([...red, check(4, 'passed')], now, task, config)).toBeNull()
    expect(
      sameCheck(
        red.map((line) => ({ ...line, task: null })),
        now,
        task,
        config,
      ),
    ).toBeNull()
    expect(sameCheck([check(1), check(2), check(3, 'failed', true)], now, task, config)).toBeNull()
  })

  it('records Jev notices as caution, distinguishing them from a confirmed verdict', () => {
    const notice = event(4, 'watch_found', { watch: 'jev.circles', key: `${task}:retry` })
    expect(jevCircles([notice], task)?.refs).toEqual([4])
    expect(jevCircles([notice], 'shop/other')).toBeNull()
    expect(jevConfirmed([notice])).toBeNull()
    const verdict = event(5, 'jev_confirmed', { finding: 'fix_missing@one', confirmed: true })
    expect(jevConfirmed([verdict])?.refs).toEqual([5])
    expect(
      jevConfirmed([verdict, event(6, 'jev_confirmed', { ...verdict.detail, confirmed: false })]),
    ).toBeNull()
  })

  it.each(queued)(
    'never counts a checks queue wait, including a stale Jev notice: %s',
    (problem) => {
      expect(checksQueueWait('checks_run', problem)).toBe(true)
      const calls = [1, 2, 3].map((seq) => failure(seq, { tool: 'checks_run', problem }))
      const notice = event(4, 'watch_found', { watch: 'jev.circles', key: `${task}:checks_run` })
      expect(repeatedFailure(calls, now + 4000, config)).toBeNull()
      expect(jevCircles([...calls, notice], task)).toBeNull()
      const said = 'Fix checks_run: use the related look instead.'
      const lines = [
        calls[0]!,
        event(2, 'message_sent', { said, how: 'steer' }),
        event(3, 'message_delivered', { said }),
        event(4, 'turn_started'),
        failure(5, { tool: 'checks_run', problem }),
      ]
      expect(failedCorrection(lines, now + 6000, config)).toBeNull()
      const doing = new Doings()
      for (let n = 0; n < config.still_turns; n++) {
        const at = now + n * 1000
        const callId = String(n)
        doing.started(run)
        doing.called(
          run,
          task,
          { type: 'tool_call', run, at, tool: 'checks_run', callId, input: {} },
          'related',
        )
        doing.answered(run, { type: 'tool_result', run, at, callId, ok: false, summary: problem })
        expect(doing.ended(run, { at, status: 'ok' })).toBe(true)
      }
      const { did, ends } = doing.of(run)
      expect(circlingIn(did, ends, 3, 3, 6)).toBeNull()
      expect(noProgress(ends, now - 1, config)).toBeNull()
    },
  )

  it('counts only a whole stretch of visible, still turns since progress', () => {
    const turns = Array.from({ length: 6 }, (_, at) => ({
      at: now + at,
      status: 'ok' as const,
      moved: false,
    }))
    expect(noProgress(turns, now - 1, config)?.refs).toHaveLength(6)
    expect(noProgress(turns, now + 3, config)).toBeNull()
    expect(
      noProgress([...turns, { at: now + 6, status: 'aborted', moved: false }], now - 1, config),
    ).toBeNull()
    expect(noProgress([...turns, { at: now + 6, status: 'ok' }], now - 1, config)).toBeNull()
  })

  it('times completed, attributable work, not idle, incomplete, or infrastructure turns', () => {
    const lines = [
      event(1, 'run_started', { size: 'small' }),
      event(2, 'turn_started'),
      event(4, 'turn_done', { status: 'ok' }),
      event(900, 'turn_started'),
      event(950, 'turn_done', { status: 'ok', infrastructure: true }),
      event(1000, 'task_done'),
    ]
    expect(activeTime(lines)).toBe(2000)
    expect(completedTimes(lines, 'small')).toEqual([2000])
    expect(completedTimes(lines, 'medium')).toEqual([])
    expect(
      completedTimes([...lines.slice(0, -1), event(999, 'task_bumped'), lines.at(-1)!], 'small'),
    ).toEqual([])
    expect(overTime(6000, Array(10).fill(2000), config)?.detector).toBe('over_time')
    expect(overTime(6000, [2000], config)).toBeNull()
    expect(overTime(5900, Array(10).fill(2000), config)).toBeNull()
  })
})
