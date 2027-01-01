import { describe, expect, it } from 'vitest'
import {
  backgroundFrom,
  finishedFrom,
  ruleMet,
  settledFrom,
  turnsFrom,
  withFinished,
  workedFrom,
} from '../src/done.ts'
import type { EventType, TadeEvent } from '../src/events.ts'
import type { Workspace } from '../src/model.ts'
import { IDLE_REASON } from '../src/state.ts'

let seq = 0
function event(type: EventType, task: string, detail: Record<string, unknown> = {}): TadeEvent {
  seq++
  return {
    seq,
    ts: `2026-09-15T09:00:${String(seq).padStart(2, '0')}Z`,
    type,
    urgency: 'notable',
    task,
    lane: null,
    run: null,
    detail,
  }
}

describe('when a task is finished', () => {
  it('is what the journal last said, and who said it', () => {
    const finished = finishedFrom([
      event('task_done', 'app/refunds', { by: 'agent', summary: 'Charges once.' }),
      event('turn_done', 'app/search'),
      event('task_done', 'app/refunds', { by: 'you' }),
    ])
    expect([...finished.keys()]).toEqual(['app/refunds'])
    expect(finished.get('app/refunds')).toMatchObject({ by: 'you', summary: '' })
  })

  it('counts an agent as having worked only once it ends a turn after it started', () => {
    expect(
      workedFrom([
        event('run_started', 'app/refunds'),
        event('turn_done', 'app/refunds'),
        event('turn_done', 'app/search'),
        // Started again: nothing done in this run yet.
        event('run_started', 'app/search'),
      ]),
    ).toEqual(new Set(['app/refunds']))
  })

  it('reads whether each run is mid-turn, by run, out of its turn lines', () => {
    const of = (type: EventType, run: string) => ({ ...event(type, 'app/refunds'), run })
    expect(
      turnsFrom([
        of('run_started', 'app/refunds/agent'),
        of('turn_started', 'app/refunds/agent'),
        of('turn_done', 'app/refunds/agent'),
        of('turn_started', 'app/search/agent'),
        of('turn_done', 'app/old/agent'),
        // Started again and has said nothing since: not idle, unknown.
        of('run_started', 'app/old/agent'),
        // A line with no run says nothing about any run.
        event('turn_started', 'app/refunds'),
      ]),
    ).toEqual(
      new Map([
        ['app/refunds/agent', 'idle'],
        ['app/search/agent', 'running'],
      ]),
    )
  })

  it('reads what each run left running past its turn, by run, out of its background lines', () => {
    const of = (type: EventType, run: string, detail: Record<string, unknown> = {}) => ({
      ...event(type, 'app/refunds', detail),
      run,
    })
    const left = [{ kind: 'command', id: 'bmpdy2jeu', until: null }]
    expect(
      backgroundFrom([
        of('background_work', 'app/refunds/agent', { work: left }),
        of('background_work', 'app/search/agent', { work: left }),
        // All of it as it now stands: nothing left is an answer too.
        of('background_work', 'app/search/agent', { work: [] }),
        of('background_work', 'app/old/agent', { work: left }),
        // Started again: a new process begins from nothing, and has said nothing.
        of('run_started', 'app/old/agent'),
        // A line that does not parse says nothing, and changes nothing.
        of('background_work', 'app/refunds/agent', { work: [{ kind: 'nonsense' }] }),
        // A line with no run says nothing about any run.
        event('background_work', 'app/refunds', { work: left }),
      ]),
    ).toEqual(
      new Map([
        ['app/refunds/agent', left],
        ['app/search/agent', []],
      ]),
    )
  })

  it('counts a job a task left running as its agent’s, until that job ends', () => {
    const job = { job: 'j-film00', kind: 'command', what: 'Rendering', task: 'app/film' }
    const started = event('job_started', 'app/film', job)
    const work = { kind: 'command', id: 'j-film00', until: null }
    expect(backgroundFrom([started])).toEqual(new Map([['app/film/agent', [work]]]))
    // It outlives the run that started it.
    const again = { ...event('run_started', 'app/film'), run: 'app/film/agent' }
    expect(backgroundFrom([started, again]).get('app/film/agent')).toEqual([work])
    const ended = event('job_finished', 'app/film', { job: 'j-film00', code: 0 })
    expect(backgroundFrom([started, ended]).size).toBe(0)
    // The orchestrator's own is no agent's.
    const own = event('job_started', 'app/film', { ...job, task: undefined })
    expect(backgroundFrom([own]).size).toBe(0)
  })

  it('meets its own rule only on evidence of that rule', () => {
    const idle = {
      state: 'blocked' as const,
      reason: IDLE_REASON,
      workspace: 'checkout' as const,
      worked: true,
      turning: false,
      idle: true,
    }
    expect(ruleMet('idle', idle)).toBe(true)
    // Opened and waiting, having done nothing: not a job finished.
    expect(ruleMet('idle', { ...idle, worked: false })).toBe(false)
    // Stopped for an approval is a question, not a turn that ended.
    expect(ruleMet('idle', { ...idle, reason: 'wants approval: bash' })).toBe(false)
    // A turn that ended with its work committed, the agent still there: done.
    expect(ruleMet('idle', { ...idle, state: 'review', reason: '1 commit ahead' })).toBe(true)
    // Stopped by a person mid-work also reads `review`: no turn ended, so not done.
    const stopped = { ...idle, state: 'review' as const, idle: false }
    expect(
      ruleMet('idle', { ...stopped, reason: 'agent stopped: its work is in the checkout' }),
    ).toBe(false)
    expect(ruleMet('idle', { ...stopped, workspace: 'worktree', reason: '1 commit ahead' })).toBe(
      false,
    )

    const review = { ...idle, state: 'review' as const, workspace: 'worktree' as const }
    expect(ruleMet('committed', review)).toBe(true)
    expect(ruleMet('committed', { ...review, workspace: 'checkout' })).toBe(false)
    expect(ruleMet('merged', review)).toBe(false)
    expect(ruleMet('merged', { ...review, state: 'merged' })).toBe(true)
    // A branch that reads merged under an agent still at work waits for its turn to end.
    expect(ruleMet('merged', { ...review, state: 'merged', turning: true })).toBe(false)
    // Nothing Tade sees can say these: they are said.
    expect(ruleMet('said', review)).toBe(false)
    expect(ruleMet('manual', { ...review, state: 'merged' })).toBe(false)
  })

  it('meets `settled` on its review merged or closed, once its turn has ended', () => {
    const open = {
      state: 'review' as const,
      reason: 'committed, review open',
      workspace: 'checkout' as const,
      worked: true,
      turning: false,
      idle: true,
    }
    // Its branch merged under it is not what this rule asks: the forge is.
    expect(ruleMet('settled', { ...open, state: 'merged' })).toBe(false)
    expect(ruleMet('settled', { ...open, settled: false })).toBe(false)
    expect(ruleMet('settled', { ...open, settled: true })).toBe(true)
    // Nor whether its agent ever ended a turn: a review closed unmerged ends it all the same.
    expect(ruleMet('settled', { ...open, worked: false, settled: true })).toBe(true)
    expect(ruleMet('settled', { ...open, settled: true, turning: true })).toBe(false)
    // And no other rule is met by it.
    expect(ruleMet('said', { ...open, settled: true })).toBe(false)
    expect(ruleMet('merged', { ...open, settled: true })).toBe(false)
  })

  it('reads a review as settled until its agent is started again', () => {
    const events = [
      event('run_started', 'app/refunds'),
      event('review_settled', 'app/refunds', { state: 'closed', url: 'https://x/1' }),
      event('run_started', 'app/search'),
      event('review_settled', 'app/search', { state: 'merged', url: 'https://x/2' }),
      // Somebody opened it again after its review closed: it has work to do.
      event('run_started', 'app/search'),
      event('review_settled', 'app/docs', { state: 'merged', url: 'https://x/3' }),
    ]
    expect([...settledFrom(events)].sort()).toEqual(['app/docs', 'app/refunds'])
  })
})

describe('status with what is finished on it', () => {
  const finish = { at: '2027-01-01T18:16:49.000Z', by: 'agent', summary: 'redrawn' }
  const seen = (state: string, reason: string, done = true) => {
    const ws = { projects: [{ name: 'app', tasks: [{ id: 'app/map', state, reason }] }] }
    const finished = new Map(done ? [['app/map', finish]] : [])
    return withFinished(ws as unknown as Workspace, finished).projects[0]?.tasks[0]
  }

  it('says finished, whatever its agent sitting idle derives', () => {
    for (const [state, reason] of [
      ['blocked', IDLE_REASON],
      ['blocked', 'turn ended with 2 uncommitted files'],
      ['review', '2 commits ahead, tests unverified'],
      ['failed', 'agent exited without committing'],
    ] as const)
      expect(seen(state, reason), reason).toMatchObject({
        state: 'finished',
        reason: 'finished',
        finished: finish,
      })
  })

  it('leaves what is working, merged, parked or asking as it is', () => {
    for (const [state, reason] of [
      ['working', 'agent running'],
      ['merged', 'review merged'],
      ['parked', 'parked by you'],
      ['blocked', 'wants approval: Bash'],
      ['blocked', 'asks you: which one?'],
    ] as const)
      expect(seen(state, reason), reason).toMatchObject({ state, reason, finished: finish })
    expect(seen('blocked', IDLE_REASON, false)).toEqual({
      id: 'app/map',
      state: 'blocked',
      reason: IDLE_REASON,
    })
  })
})
