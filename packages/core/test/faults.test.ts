import { describe, expect, it } from 'vitest'
import type { TadeEvent } from '../src/events.ts'
import {
  FAULT_BY,
  faultContext,
  faultFailed,
  faultKindOf,
  faultPrompt,
  faultsIn,
  faultTold,
  faultToldNowhere,
  faultWorkOf,
  LEFT_QUIET_MS,
  nextFaultSlug,
} from '../src/faults.ts'

// One kind of harness fault is one piece of work, however many agents hit it and however often:
// the rule that keeps a recurring fault one fix, read off the journal and nothing else.

let seq = 0
const at = (ms: number) => new Date(ms).toISOString()
const line = (
  type: string,
  task: string | null,
  detail: Record<string, unknown>,
  ms = 1_000,
): TadeEvent =>
  ({
    seq: ++seq,
    ts: at(ms),
    type,
    urgency: 'notable',
    task,
    lane: null,
    run: null,
    detail,
  }) as TadeEvent

const fault = (task: string, kind = 'image_unprepared', healed = false, ms = 1_000) =>
  line('harness_fault', task, { kind, harness: 'durable', tool: 'read', healed }, ms)

describe('harness faults', () => {
  it('reads a kind off its own line only, and an unknown kind as none', () => {
    expect(faultKindOf(fault('tade/a'))).toBe('image_unprepared')
    expect(faultKindOf(fault('tade/a', 'something new'))).toBeNull()
    expect(faultKindOf(line('failed', 'tade/a', { kind: 'image_unprepared' }))).toBeNull()
  })

  it('counts every occurrence of a kind, healed apart, and who hit it once each', () => {
    const facts = faultsIn(
      [
        fault('tade/a', 'image_unprepared', false, 1_000),
        fault('tade/b', 'image_unprepared', true, 2_000),
        fault('tade/a', 'image_unprepared', false, 3_000),
        fault('tade/a', 'tool_unavailable', false, 4_000),
      ],
      'image_unprepared',
    )
    expect(facts).toMatchObject({
      count: 3,
      unhealed: 2,
      tasks: ['tade/a', 'tade/b'],
      harnesses: ['durable'],
      tools: ['read'],
      since: 1_000,
      last: 3_000,
    })
    // Only what came after the last piece of work ended.
    expect(
      faultsIn([fault('tade/a', 'image_unprepared', false, 1_000)], 'image_unprepared', 2_000)
        .count,
    ).toBe(0)
  })

  it('counts a kind on the work that stands, and proposes again only once it is over', () => {
    const made = line('task_created', 'tade/harness-fault-image-unprepared', { by: FAULT_BY })
    expect(faultWorkOf([], 'tade', 'image_unprepared', 0)).toEqual({
      standing: null,
      left: null,
      since: 0,
    })
    expect(faultWorkOf([made], 'tade', 'image_unprepared', 0).standing).toBe(
      'tade/harness-fault-image-unprepared',
    )
    // Somebody's own task of the same name is not fault work.
    const theirs = line('task_created', 'tade/harness-fault-image-unprepared', { by: 'you' })
    expect(faultWorkOf([theirs], 'tade', 'image_unprepared', 0).standing).toBeNull()
    const done = line('task_done', 'tade/harness-fault-image-unprepared', {}, 5_000)
    expect(faultWorkOf([made, done], 'tade', 'image_unprepared', 6_000)).toEqual({
      standing: null,
      left: null,
      since: 5_000,
    })
    expect(nextFaultSlug([made, done], 'tade', 'image_unprepared')).toBe(
      'harness-fault-image-unprepared-2',
    )
    const again = line('task_created', 'tade/harness-fault-image-unprepared-2', { by: FAULT_BY })
    expect(faultWorkOf([made, done, again], 'tade', 'image_unprepared', 6_000).standing).toBe(
      'tade/harness-fault-image-unprepared-2',
    )
  })

  it('keeps a kind the orchestrator left quiet for a day, then proposes it again', () => {
    const task = 'tade/harness-fault-tool-unavailable'
    const events = [
      line('task_created', task, { by: FAULT_BY }),
      line('proposal_decided', task, { decision: 'leave' }, 10_000),
      line('task_removed', task, {}, 10_000),
    ]
    expect(faultWorkOf(events, 'tade', 'tool_unavailable', 10_000 + 1).left).toBe(task)
    expect(faultWorkOf(events, 'tade', 'tool_unavailable', 10_000 + LEFT_QUIET_MS).left).toBeNull()
  })

  it("says what broke, how often and who hit it, and never anybody's words", () => {
    const facts = faultsIn([fault('tade/a'), fault('tade/b'), fault('tade/b')], 'image_unprepared')
    const told = faultTold(facts, 'tade/harness-fault-image-unprepared')
    expect(told).toContain('image_unprepared')
    expect(told).toContain('3 times in read on durable, by the agents on tade/a and tade/b')
    expect(told).toContain('tade_proposal_decide')
    expect(faultPrompt(facts)).toContain('never by changing the work of the agents that hit it')
    expect(faultContext(facts)).toContain('- agents: tade/a, tade/b')
  })

  it('never calls a fault outside any tool call a failed tool call', () => {
    const facts = faultsIn(
      [line('harness_fault', 'tade/a', { kind: 'status_check' })],
      'status_check',
    )
    for (const said of [faultTold(facts, 'tade/x'), faultToldNowhere(facts), faultPrompt(facts)]) {
      expect(said).not.toContain('tool calls')
      expect(said).toContain('outside any tool call')
    }
    expect(faultFailed('image_unprepared')).toBe("Agents' tool calls failed")
  })
})
