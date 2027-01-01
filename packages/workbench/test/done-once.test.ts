import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { EventLog, type EventStore } from '../src/events.ts'
import { Workbench } from '../src/workbench.ts'
import { WorkerSupervisor } from '../src/workers.ts'
import { FakeAdapter, WORKTREE } from './workers-harness.ts'

// A task finishes once per time it is worked on. Seen on a Tade Server: an
// agent said it was done, and eleven seconds later the orchestrator — acting on
// an older look at the same task — marked it done again, so the journal had two
// `task_done` lines for one finish, in both orders across two tasks.

const TASK = 'app/refunds'

describe('a finished task is finished once', () => {
  let close: (() => Promise<void>) | null = null
  afterEach(async () => {
    await close?.()
    close = null
  })

  const finishes = async (log: EventStore) =>
    (await log.read({ types: ['task_done'] })).map(({ task, detail }) => [
      task,
      detail.by,
      detail.summary,
    ])

  it('the orchestrator marking a task its agent already finished writes nothing', async () => {
    const home = tmp('tade-done-once-')
    const tade = await Workbench.open({ home, version: '9.9.9' })
    close = () => tade.close()
    await tade.log.append({ type: 'run_started', task: TASK, run: 'r1', detail: {} })
    await tade.log.append({
      type: 'task_done',
      task: TASK,
      run: 'r1',
      detail: { by: 'agent', summary: 'charges once' },
    })

    await tade.markDone(TASK, { by: 'orchestrator', summary: 'it waited too long' })
    await tade.markDone(TASK, { by: 'you' })

    expect(await finishes(tade.log)).toEqual([[TASK, 'agent', 'charges once']])
  })

  it('a task started again since it finished is finished again', async () => {
    const home = tmp('tade-done-once-')
    const tade = await Workbench.open({ home, version: '9.9.9' })
    close = () => tade.close()
    await tade.markDone(TASK, { by: 'you', summary: 'first' })
    await tade.log.append({ type: 'run_started', task: TASK, run: 'r2', detail: {} })
    await tade.markDone(TASK, { by: 'orchestrator', summary: 'second' })

    expect(await finishes(tade.log)).toEqual([
      [TASK, 'you', 'first'],
      [TASK, 'orchestrator', 'second'],
    ])
  })

  it('a task a gate sent back to an agent still running is finished again', async () => {
    const home = tmp('tade-done-once-')
    const tade = await Workbench.open({ home, version: '9.9.9' })
    close = () => tade.close()
    await tade.markDone(TASK, { by: 'you', summary: 'first' })
    // Told rather than started, so no `run_started` says it is at work again.
    await tade.log.append({
      type: 'gate_settled',
      task: TASK,
      detail: { gate: 'done-gate', run: 'g1', how: 'sent back', said: 'the button is missing' },
    })
    await tade.markDone(TASK, { by: 'you', summary: 'second' })
    await tade.log.append({
      type: 'gate_settled',
      task: TASK,
      detail: { gate: 'done-gate', run: 'g2', how: 'overruled', said: 'on purpose' },
    })
    await tade.markDone(TASK, { by: 'you', summary: 'third' })

    expect(await finishes(tade.log)).toEqual([
      [TASK, 'you', 'first'],
      [TASK, 'you', 'second'],
    ])
  })

  it('the agent saying so after the orchestrator marked it writes nothing, and after it was started again writes its own', async () => {
    const log = await EventLog.open({ path: join(tmp('tade-done-once-'), 'events.jsonl') })
    close = () => log.close()
    const adapter = new FakeAdapter()
    // Paced by the supervisor saying a signal was handled, not by a sleep:
    // a signal that writes nothing leaves nothing else to wait for.
    let handled = 0
    const supervisor = new WorkerSupervisor({
      home: tmp('tade-done-once-home-'),
      adapter,
      log,
      approvals: { mode: 'bypass' },
      onChanged: () => {
        handled += 1
      },
    })
    await supervisor.start({ run: 'r1', task: TASK, cwd: WORKTREE, prompt: 'fix the refund flow' })
    const signal = async (summary: string) => {
      const before = handled
      adapter.emit('r1', { type: 'done', summary })
      await expect.poll(() => handled, { timeout: 5000 }).toBeGreaterThan(before)
    }

    await log.append({ type: 'task_done', task: TASK, detail: { by: 'orchestrator', summary: '' } })
    await signal('charges once')
    expect(await finishes(log)).toEqual([[TASK, 'orchestrator', '']])

    await log.append({ type: 'run_started', task: TASK, run: 'r2', detail: {} })
    await signal('charges once, again')
    expect(await finishes(log)).toEqual([
      [TASK, 'orchestrator', ''],
      [TASK, 'agent', 'charges once, again'],
    ])
  })
})
