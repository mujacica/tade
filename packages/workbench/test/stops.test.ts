import type { TadeEvent } from '@tade/core'
import { describe, expect, it } from 'vitest'
import type { EventStore } from '../src/events.ts'
import { StoppedAgents } from '../src/stops.ts'

// Which agents were stopped is asked once for every lane at every look: answered from one set kept
// until a line changes it, where it was every stop of the journal's life copied each time.

const line = (type: string, task: string, detail: Record<string, unknown> = {}): TadeEvent =>
  ({ seq: 1, ts: '', type, task, lane: `${task}/agent`, run: null, detail }) as unknown as TadeEvent

describe('the agents that were stopped', () => {
  it('are one set until a line changes who was stopped', async () => {
    let tell: (event: TadeEvent) => void = () => {}
    const log = {
      read: async () => [
        line('run_exited', 'app/a', { stopped: true }),
        line('lane_closed', 'app/a'),
      ],
      subscribe: (fn: (event: TadeEvent) => void) => {
        tell = fn
        return () => {}
      },
    } as unknown as EventStore
    const stops = new StoppedAgents()
    await stops.open(log)
    const first = stops.tasks()
    expect([...first]).toEqual(['app/a'])
    expect(stops.tasks()).toBe(first)
    // About an agent that was never stopped: nothing to answer again.
    tell(line('run_started', 'app/b'))
    expect(stops.tasks()).toBe(first)
    tell(line('run_exited', 'app/b', { stopped: true }))
    tell(line('lane_closed', 'app/b'))
    expect([...stops.tasks()]).toEqual(['app/a', 'app/b'])
    tell(line('run_started', 'app/a'))
    expect([...stops.tasks()]).toEqual(['app/b'])
    // What was handed out before is as it was.
    expect([...first]).toEqual(['app/a'])
  })
})
