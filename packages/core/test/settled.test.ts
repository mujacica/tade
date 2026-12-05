import { describe, expect, it } from 'vitest'
import type { EventType } from '../src/events.ts'
import type { FleetEvent } from '../src/feed-lines.ts'
import { namesElsewhere } from '../src/feeds.ts'
import {
  type Fleet,
  type FleetMachine,
  followWait,
  queuedThere,
  settledLine,
  settledTasks,
  waitsThere,
} from '../src/fleet-waits.ts'
import { mergesKnown } from '../src/merges.ts'
import { approvedFrom, documentsIn } from '../src/produces.ts'

// A task removed on another machine is settled past a restart (`settledTasks`,
// `settledLine`): most of its lines let go of and the rest cut to the words
// `SETTLED_KEEPS` names. Every rule that reads another machine's lines must
// answer the same over what is kept as over every line — which is all that
// makes letting them go safe.

const NOW = Date.parse('2026-12-05T12:00:00Z')

let seq = 0
function line(
  machine: string,
  type: EventType,
  task: string | null,
  detail: Record<string, unknown> = {},
): FleetEvent {
  seq++
  return {
    seq,
    ts: new Date(NOW - 3_600_000 + seq * 1000).toISOString(),
    type,
    urgency: 'notable',
    task,
    lane: type === 'run_started' ? `${task}/agent` : null,
    run: type.startsWith('run_') ? `${task}/agent` : null,
    detail,
    machine,
  }
}

const asked = { intent_spoken: 'a long sentence somebody said '.repeat(20), base: 'f'.repeat(40) }

function laptopLines(): FleetEvent[] {
  const l = (type: EventType, task: string | null, detail: Record<string, unknown> = {}) =>
    line('laptop', type, task, detail)
  return [
    // Queued, parked, run, finished, removed.
    l('task_created', 'app/a', { ...asked, after: [], branch: 'app/a' }),
    l('state_change', 'app/a', { state: 'parked', by: 'you' }),
    l('state_change', 'app/a', { state: 'resumed', by: 'you' }),
    l('queue_changed', 'app/a', { change: 'after', after: ['app/b'] }),
    l('queue_started', 'app/a', {}),
    l('run_started', 'app/a', { harness: 'pi' }),
    l('permission_request', 'app/a', { tool: 'bash' }),
    l('run_exited', 'app/a', { code: 0 }),
    l('task_done', 'app/a', { by: 'agent', summary: 'did it all, at length' }),
    l('task_removed', 'app/a', { branch: 'app/a', worktree: '/w/a', kept: true }),
    // Removed without finishing.
    l('task_created', 'app/b', { ...asked }),
    l('task_removed', 'app/b', { forced: true }),
    // Moved to the hub, then removed here.
    l('task_created', 'app/c', { ...asked }),
    l('task_moved', 'app/c', { to: 'hub', as: 'app/c2', how: 'queued', by: 'you' }),
    l('task_removed', 'app/c', {}),
    // Removed, then made again under the same name, and waiting.
    l('task_created', 'app/d', { ...asked }),
    l('task_removed', 'app/d', {}),
    l('task_created', 'app/d', { ...asked, after: ['app/g'] }),
    // A document, approved, and the task removed with it kept.
    l('task_created', 'app/e', { ...asked, produces: 'notes/e.md' }),
    l('run_started', 'app/e', {}),
    l('document_ready', 'app/e', { produces: 'notes/e.md', asked: 'which?' }),
    l('document_triaged', 'app/e', { path: 'notes/e.md', decided: 'yes', approved: true }),
    l('task_done', 'app/e', { produces: 'notes/e.md', summary: 'wrote it' }),
    l('task_removed', 'app/e', { kept: true }),
    // A merge made, never proposed in words, and removed.
    l('task_created', 'app/merge-main-1', { ...asked, branch: 'merge/main-1' }),
    l('task_removed', 'app/merge-main-1', {}),
    // Taken from the hub, finished and removed.
    l('task_taken', 'app/f', { was: 'app/f0', from: 'hub', after: ['app/b'] }),
    l('task_done', 'app/f', { summary: 'took it' }),
    l('task_removed', 'app/f', {}),
    // Waiting on another machine's work, and alive.
    l('task_created', 'app/g', { ...asked, after: ['hub:app/c2'] }),
    // Made after the document, then removed.
    l('task_created', 'app/h', { ...asked, after: ['app/e'] }),
    l('task_removed', 'app/h', {}),
    // A line of no task.
    l('project_sync_held', null, { project: 'app', branch: 'main' }),
  ]
}

function hubLines(): FleetEvent[] {
  return [
    line('hub', 'task_created', 'app/f0', { ...asked }),
    line('hub', 'task_moved', 'app/f0', { to: 'laptop', as: 'app/f' }),
    line('hub', 'task_taken', 'app/c2', { was: 'app/c', from: 'laptop' }),
    line('hub', 'task_done', 'app/c2', {}),
  ]
}

function settledOf(lines: readonly FleetEvent[]): FleetEvent[] {
  const settled = settledTasks(lines)
  const out: FleetEvent[] = []
  for (const one of lines) {
    const kept = one.task !== null && settled.has(one.task) ? settledLine(one) : one
    if (kept !== null) out.push(kept)
  }
  return out
}

function fleetOf(laptop: readonly FleetEvent[]): Fleet {
  const machine = (name: string, lines: readonly FleetEvent[]): FleetMachine => ({
    name,
    heardAt: NOW - 60_000,
    lines,
  })
  return { self: 'ipax', machines: [machine('laptop', laptop), machine('hub', hubLines())] }
}

/** Everything every rule says over one laptop's lines. */
function answers(laptop: readonly FleetEvent[]) {
  const fleet = fleetOf(laptop)
  const tasks = [...new Set(laptopLines().flatMap((one) => (one.task ? [one.task] : [])))]
  const strip = (followed: ReturnType<typeof followWait>) =>
    followed.kind === 'there' ? { ...followed, machine: followed.machine.name } : followed
  return {
    followed: [...tasks.map((task) => `laptop:${task}`), 'hub:app/f0', 'hub:app/c2'].map((id) =>
      strip(followWait(id, fleet, [])),
    ),
    waits: tasks.map((task) => waitsThere(fleet.machines[0] as FleetMachine, task)),
    queued: queuedThere(fleet, NOW),
    names: [...namesElsewhere([...laptop, ...hubLines()])],
    merges: mergesKnown([], fleet.machines, {
      project: 'app',
      repository: null,
      branch: 'main',
      stems: ['merge-main'],
    }),
    approved: [...approvedFrom(laptop)],
    documents: documentsIn(laptop),
  }
}

describe('a task removed on another machine, settled', () => {
  it('is every task removed and not made again, with no document', () => {
    expect([...settledTasks(laptopLines())].sort()).toEqual([
      'app/a',
      'app/b',
      'app/c',
      'app/f',
      'app/h',
      'app/merge-main-1',
    ])
  })

  it('is answered the same by every rule that reads another machine’s lines', () => {
    const all = laptopLines()
    const settled = settledOf(all)
    expect(answers(settled)).toEqual(answers(all))
    // And it is not the same lines: app/a's queue, runs and asking let go of,
    // and most of what was asked of each.
    expect(settled.length).toBe(all.length - 7)
    const gone = settledTasks(all)
    const ofGone = settled.filter((one) => one.task !== null && gone.has(one.task))
    expect(JSON.stringify(ofGone)).not.toContain('intent_spoken')
  })

  it('is answered the same once made again, though what was settled of it before stays settled', () => {
    const all = laptopLines()
    const more = [
      line('laptop', 'task_created', 'app/a', { ...asked, after: ['hub:app/c2'] }),
      line('laptop', 'state_change', 'app/a', { state: 'parked', by: 'you' }),
      line('laptop', 'task_created', 'app/b', { ...asked, after: [] }),
      line('laptop', 'task_moved', 'app/b', { to: 'hub', as: 'app/b2' }),
    ]
    expect(answers([...settledOf(all), ...more])).toEqual(answers([...all, ...more]))
  })

  it('keeps only its kind’s words of a line, and lets go of kinds nobody asks once it is gone', () => {
    const [created] = laptopLines()
    expect(settledLine(created as FleetEvent)?.detail).toEqual({ after: [], branch: 'app/a' })
    expect(settledLine({ ...(created as FleetEvent), type: 'state_change' })).toBeNull()
  })
})
