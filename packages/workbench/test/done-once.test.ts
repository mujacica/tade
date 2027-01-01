import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { doneSays, finishOnce, saysDone } from '../src/done-once.ts'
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

describe('a task a gate holds', () => {
  const HELD = 'tade/background-jobs-open'
  const gated = () => 'done-gate'
  const now = Date.parse('2027-01-01T16:58:00.000Z')
  let log: EventLog
  beforeEach(async () => {
    log = await EventLog.open({ path: join(tmp('tade-done-held-'), 'events.jsonl') })
    await log.append({ type: 'task_done', task: HELD, detail: { by: 'agent', summary: 'opens' } })
    await log.append({
      type: 'gate_judged',
      task: HELD,
      detail: {
        gate: 'done-gate',
        run: '36055e',
        state: 'failed',
        summary: '1 done, 1 looks wrong',
        points: [],
        decides: 'orchestrator',
      },
    })
  })
  afterEach(() => log.close())
  const agentSays = () =>
    finishOnce(log, HELD, { by: 'agent', gated, now }, async () => ({ summary: 'again' }))
  const told = (said: string, by?: string) =>
    log.append({
      type: 'message_sent',
      task: HELD,
      detail: { how: 'steer', said, ...(by === undefined ? {} : { by }) },
    })
  const dones = async () => (await log.read({ types: ['task_done'] })).length

  it('tells its agent what holds it and who can clear it, and writes nothing', async () => {
    const came = await agentSays()
    expect(came.came).toBe('held')
    const says = doneSays(HELD, came)
    expect(says).toContain('not finished yet')
    expect(says).toContain('done-gate')
    expect(says).toContain('The orchestrator decides it')
    expect(await dones()).toBe(1)
  })

  it('finishes on the person’s words its agent was told, and on nobody else’s', async () => {
    // Tade's own, or the orchestrator's: no name on it, so an agent cannot pass it off as theirs.
    await told('ok mark the task as done')
    expect((await agentSays()).came).toBe('held')
    await told('ok mark the task as done', 'device 08afcc13fc35506c')
    expect(await agentSays()).toEqual({ came: 'finished', person: 'ok mark the task as done' })
    expect(await dones()).toBe(2)
    // And said again, it was finished already, which is what it is told.
    const again = await agentSays()
    expect(again.came).toBe('already')
    expect(doneSays(HELD, again)).toContain('was finished already')
    expect(await dones()).toBe(2)
  })

  it('finishes at once when the person marks it', async () => {
    const mine = { by: 'you', gated, now }
    expect((await finishOnce(log, HELD, mine, async () => ({}))).came).toBe('finished')
  })

  it('reads only a plain "mark it done" as one', () => {
    for (const said of ['ok mark the task as done', 'mark the taks as done', 'Mark it as finished'])
      expect(saysDone(said, HELD), said).toBe(true)
    for (const said of [
      'mark it done once CI is green',
      'do not mark it as done',
      'mark both tasks as done',
      'fix the button and mark it done',
      'mark app/other as done',
      'are you done?',
    ])
      expect(saysDone(said, HELD), said).toBe(false)
  })
})
