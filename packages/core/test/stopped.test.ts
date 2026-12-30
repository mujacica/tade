import { describe, expect, it } from 'vitest'
import type { TadeEvent } from '../src/events.ts'
import { markOf } from '../src/mark.ts'
import { STOPPED_REASON } from '../src/state.ts'
import { stoppedFrom } from '../src/stopped.ts'

const T = 'app/fix'
const line = (type: TadeEvent['type'], detail: Record<string, unknown> = {}, lane = `${T}/agent`) =>
  ({
    seq: 1,
    ts: '2026-12-30T19:34:30.000Z',
    type,
    urgency: 'notable',
    task: T,
    lane: type.startsWith('lane_') ? lane : null,
    run: null,
    detail,
  }) as TadeEvent

const started = [line('run_started'), line('lane_opened')]
const stopped = line('run_exited', { stopped: true })
const closed = line('lane_closed')

describe('which agents were stopped on purpose', () => {
  it('is one whose run was stopped and whose lane was closed after it', () => {
    expect([
      ...stoppedFrom([...started, stopped, line('lane_exited', { code: 0 }), closed]),
    ]).toEqual([T])
  })

  it('is not a crash, even where its lane is closed afterwards', () => {
    expect(stoppedFrom([...started, line('run_exited', { code: 1 }), closed]).size).toBe(0)
    expect(stoppedFrom([...started, line('lane_exited', { code: 0 }), closed]).size).toBe(0)
  })

  it('is not a start that failed, which stops its run and closes no lane', () => {
    expect(stoppedFrom([line('run_started'), stopped]).size).toBe(0)
  })

  it('is not a shell of its closed beside it, nor one started again', () => {
    expect(stoppedFrom([...started, stopped, line('lane_closed', {}, `${T}/shell`)]).size).toBe(0)
    expect(stoppedFrom([...started, stopped, closed, line('run_started')]).size).toBe(0)
    expect(stoppedFrom([...started, stopped, closed, line('lane_adopted')]).size).toBe(0)
  })

  it('is drawn as stopped, where any other failure is failed', () => {
    expect(markOf({ state: 'failed', reason: STOPPED_REASON })).toBe('stopped')
    expect(markOf({ state: 'failed', reason: 'agent exited without committing' })).toBe('failed')
  })
})
