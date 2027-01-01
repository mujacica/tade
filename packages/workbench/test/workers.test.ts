import { join } from 'node:path'
import { spendFrom } from '@tade/core'
import { PermissionNotPendingError, type WorkerSpec } from '@tade/harnesses-core'
import type { Reporter, Span, Work } from '@tade/telemetry'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { EventLog } from '../src/events.ts'
import {
  aboutToolCall,
  clipped,
  TURN_WHY_MOST,
  turnWhy,
  UNREAD_TOLD_MS,
  WorkerSupervisor,
  type WorkerSupervisorOptions,
} from '../src/workers.ts'
import { FakeAdapter, logged, setup, until, WORKTREE } from './workers-harness.ts'

describe('WorkerSupervisor', () => {
  let close: (() => Promise<void>) | null = null
  afterEach(async () => {
    await close?.()
    close = null
  })

  it('records the run and its posture when it starts', async () => {
    const { log, supervisor, handle } = await setup('bypass')
    close = () => log.close()
    expect(handle.run).toBe('r1')
    expect(supervisor.list().map((h) => h.run)).toEqual(['r1'])
    const started = (await logged(log, 'run_started'))[0]
    expect(started?.detail).toMatchObject({ adapter: 'fake', approvals: 'bypass' })
    expect(started?.task).toBe('app/refunds')
  })

  describe('words an agent was not given', () => {
    const kept = [
      { words: 'one', typed: false },
      { words: 'two', typed: true },
    ]
    const stands = async (log: EventLog) =>
      (await logged(log, 'message_unsent')).map(({ task, detail }) => [
        task,
        detail.stands,
        detail.said,
        detail.why,
      ])

    it('are written down as waiting, with why', async () => {
      const { log, adapter } = await setup('bypass')
      close = () => log.close()
      adapter.emit('r1', { type: 'unsent', words: 'one', why: 'a form is up', stands: 'waiting' })
      await until(async () => (await stands(log)).length > 0)
      expect(await stands(log)).toEqual([['app/refunds', 'waiting', 'one', 'a form is up']])
    })

    it.each([
      ['stopped', 'the agent was stopped first'],
      ['ended', 'the agent ended first'],
      ['detached', 'Tade was closed first, and the agent works on'],
    ])('are written down with the words when it is %s first', async (how, why) => {
      const { log, adapter, supervisor } = await setup('bypass')
      close = () => log.close()
      adapter.unsent.set('r1', [...kept])
      if (how === 'stopped') await supervisor.stop('r1')
      else if (how === 'ended') await supervisor.gone('r1', 1)
      else await supervisor.detach()
      expect(await stands(log)).toEqual([
        ['app/refunds', 'lost', 'one', why],
        ['app/refunds', 'unsure', 'two', why],
      ])
    })
  })

  it('writes an agent that ended before it lets go of it, so a closing journal gets its end', async () => {
    const { log, adapter, supervisor } = await setup('bypass')
    close = () => log.close()
    // The harness is slow to let go of the run that ended: the end is still under way as Tade closes.
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    adapter.stop = async (run) => {
      adapter.stopped.push(run)
      await held
    }
    const ending = supervisor.gone('r1', 0)
    const detached = supervisor.detach()
    release()
    await detached
    expect((await logged(log, 'run_exited')).map(({ detail }) => detail)).toEqual([{ code: 0 }])
    await log.close()
    close = null
    await ending
  })

  it('lets go of an agent still starting as Tade closes, rather than taking it back after', async () => {
    const { log, adapter, supervisor } = await setup('bypass')
    close = () => log.close()
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const supervise = adapter.supervise.bind(adapter)
    adapter.supervise = async (spec) => {
      await held
      return supervise(spec)
    }
    const starting = supervisor.start({ run: 'r2', task: 'app/late', cwd: WORKTREE, prompt: 'go' })
    const detached = supervisor.detach()
    release()
    await detached
    await starting
    // Started before the journal closed, and held by nothing once Tade let go.
    expect((await logged(log, 'run_started')).map(({ run }) => run)).toEqual(['r1', 'r2'])
    expect(supervisor.list()).toEqual([])
    expect(supervisor.has('r2')).toBe(false)
    // One asked for once it has let go is refused, rather than held by nothing.
    await expect(
      supervisor.start({ run: 'r3', task: 'app/later', cwd: WORKTREE, prompt: 'go' }),
    ).rejects.toThrow(/let go/)
    expect(supervisor.has('r3')).toBe(false)
    expect((await logged(log, 'run_started')).map(({ run }) => run)).toEqual(['r1', 'r2'])
  })

  describe('words Tade says to an agent', () => {
    it('are written down as sent once its harness took them, and as delivered when it says so', async () => {
      const { log, adapter, supervisor } = await setup('bypass')
      close = () => log.close()
      await supervisor.steer('r1', 'read the ledger first')
      const sent = await logged(log, 'message_sent')
      expect(sent.map(({ task, detail }) => [task, detail.how, detail.said])).toEqual([
        ['app/refunds', 'steer', 'read the ledger first'],
      ])
      adapter.emit('r1', { type: 'delivered', id: 'm1', words: 'read the ledger first' })
      await until(async () => (await logged(log, 'message_delivered')).length > 0)
      expect((await logged(log, 'message_delivered'))[0]?.detail.said).toBe('read the ledger first')
    })

    it('are not written down as sent when its harness refused them', async () => {
      const { log, adapter, supervisor } = await setup('bypass')
      close = () => log.close()
      adapter.steer = async () => {
        throw new Error('its lane did not connect')
      }
      await expect(supervisor.steer('r1', 'hello')).rejects.toThrow('did not connect')
      expect(await logged(log, 'message_sent')).toEqual([])
    })

    it('say, behind a call that has run a while, that they are read only when it ends', async () => {
      // 29 December: a steer said 24 minutes into a `pnpm check` was answered a bare ok, and the
      // agent read it only once a second one said now had stopped the run.
      const { log, adapter, supervisor } = await setup('bypass')
      close = () => log.close()
      const started = Date.now() - 18 * 60_000
      adapter.emit('r1', { type: 'turn_started', at: started })
      adapter.emit('r1', {
        type: 'tool_call',
        callId: 'c1',
        tool: 'bash',
        input: { command: 'pnpm check' },
        at: started,
      })
      await until(async () => supervisor.turnOf('r1') === 'running')
      const waits = await supervisor.steer('r1', 'only run the gates in CI')
      expect(waits).toMatchObject({ tool: 'bash', about: 'pnpm check', since: started })
      // Said now, the turn is stopped and the call with it: nothing waits.
      expect(await supervisor.steer('r1', 'stop the run', { now: true })).toBeNull()
      // A call that only just started is not waited behind for long: nothing to say.
      adapter.emit('r1', { type: 'tool_result', callId: 'c1', ok: false })
      adapter.emit('r1', {
        type: 'tool_call',
        callId: 'c2',
        tool: 'bash',
        input: {},
        at: Date.now(),
      })
      expect(await supervisor.steer('r1', 'and then this')).toBeNull()
    })

    it('still unread minutes later are handed back once, with what they wait behind', async () => {
      const { log, adapter, supervisor } = await setup('bypass')
      close = () => log.close()
      const started = Date.now() - 30 * 60_000
      adapter.emit('r1', { type: 'turn_started', at: started })
      adapter.emit('r1', {
        type: 'tool_call',
        callId: 'c1',
        tool: 'bash',
        input: { command: 'pnpm check' },
        at: started,
      })
      await until(async () => supervisor.turnOf('r1') === 'running')
      await supervisor.steer('r1', 'only run the gates in CI')
      adapter.owed.set('r1', 1)
      const said = Date.now()
      // Not yet: a few minutes is what a command that ends on its own takes.
      expect(supervisor.steersUnread(said + UNREAD_TOLD_MS - 1_000)).toEqual([])
      const late = supervisor.steersUnread(said + UNREAD_TOLD_MS + 1_000)
      expect(late).toHaveLength(1)
      expect(late[0]).toMatchObject({
        task: 'app/refunds',
        words: 'only run the gates in CI',
        behind: { tool: 'bash', about: 'pnpm check' },
      })
      // Once: a second look says nothing new.
      expect(supervisor.steersUnread(said + 2 * UNREAD_TOLD_MS)).toEqual([])
    })

    it("read by the agent, or all read by its harness's count, are not handed back", async () => {
      const { log, adapter, supervisor } = await setup('bypass')
      close = () => log.close()
      adapter.emit('r1', { type: 'turn_started' })
      await until(async () => supervisor.turnOf('r1') === 'running')
      await supervisor.steer('r1', 'first')
      await supervisor.steer('r1', 'second')
      adapter.owed.set('r1', 1)
      adapter.emit('r1', { type: 'delivered', id: 'm1', words: 'first' })
      await until(async () => (await logged(log, 'message_delivered')).length > 0)
      const late = Date.now() + UNREAD_TOLD_MS + 1_000
      expect(supervisor.steersUnread(late).map((one) => one.words)).toEqual(['second'])
      // Its harness says it has read every word: nothing left to tell.
      await supervisor.steer('r1', 'third')
      adapter.owed.set('r1', 0)
      expect(supervisor.steersUnread(late + UNREAD_TOLD_MS)).toEqual([])
    })

    it('keep its task from being marked done while any are unread', async () => {
      const { log, adapter } = await setup('bypass')
      close = () => log.close()
      adapter.owed.set('r1', 1)
      adapter.emit('r1', { type: 'done', summary: 'all done' })
      await until(async () => (await logged(log, 'warning')).length > 0)
      expect(await logged(log, 'task_done')).toEqual([])
      expect(String((await logged(log, 'warning'))[0]?.detail.message)).toContain('not read yet')
      adapter.owed.set('r1', 0)
      adapter.emit('r1', { type: 'done', summary: 'all done' })
      await until(async () => (await logged(log, 'task_done')).length > 0)
    })
  })

  describe('bypass (the default)', () => {
    it('answers every request immediately, without asking', async () => {
      const { log, adapter, supervisor } = await setup('bypass')
      close = () => log.close()
      adapter.askPermission('r1', 'q1', 'bash', { command: 'npm test' }, 'bash: npm test')
      await until(() => adapter.decisions.length > 0)

      expect(adapter.decisions).toEqual([{ run: 'r1', requestId: 'q1', decision: { allow: true } }])
      expect(supervisor.pending()).toEqual([])
    })

    it('still records what ran, so the journal stays honest', async () => {
      const { log, adapter } = await setup('bypass')
      close = () => log.close()
      adapter.askPermission(
        'r1',
        'q1',
        'bash',
        { command: 'git push --force origin main' },
        'bash: git push --force origin main',
      )
      await until(async () => (await logged(log, 'tool_call')).length > 0)

      const [event] = await logged(log, 'tool_call')
      expect(event?.detail).toMatchObject({
        tier: 'hard',
        rule: 'force-push',
        approved: 'automatically',
        summary: 'bash: git push --force origin main',
      })
      // A destructive command that ran unasked is not filed as routine noise.
      expect(event?.urgency).toBe('notable')
    })
  })

  describe('a question an agent puts up in its lane', () => {
    it('keeps a question put up in its lane until its call is answered, or the turn ends', async () => {
      const { log, adapter, supervisor } = await setup('bypass')
      close = () => log.close()
      const asks = 'Where should I read the key from?'
      const input = { questions: [{ question: asks, options: [{ label: '.dev.vars' }] }] }
      adapter.emit('r1', { type: 'tool_call', callId: 'q1', tool: 'AskUserQuestion', input, asks })
      await until(() => supervisor.upInLaneOf('r1')?.asks === asks)
      expect(supervisor.upInLaneOf('r1')?.form).toBe(true)
      // What it was doing reads as the question, never the call's JSON.
      expect(supervisor.doingByTask()[0]?.did.at(-1)?.about).toBe(asks)
      // A helper of its own working meanwhile is not the answer.
      adapter.emit('r1', { type: 'tool_result', callId: 'other', ok: true })
      adapter.emit('r1', { type: 'tool_result', callId: 'q1', ok: true })
      await until(() => supervisor.upInLaneOf('r1') === null)

      // Put away with Escape, no result comes: the turn's end says it is over.
      adapter.emit('r1', { type: 'tool_call', callId: 'q2', tool: 'AskUserQuestion', input, asks })
      await until(() => supervisor.upInLaneOf('r1')?.asks === asks)
      adapter.emit('r1', { type: 'turn_done', status: 'aborted' })
      await until(() => supervisor.upInLaneOf('r1') === null)
    })
  })

  describe('what an agent has been doing', () => {
    it('keeps the last tools and turns, in memory and out of the journal', async () => {
      const { log, adapter, supervisor } = await setup('bypass')
      close = () => log.close()
      adapter.emit('r1', {
        type: 'tool_call',
        callId: 'c1',
        tool: 'bash',
        input: { command: 'pnpm migrate --env staging' },
      })
      adapter.emit('r1', { type: 'tool_result', callId: 'c1', ok: false, summary: 'bash' })
      adapter.emit('r1', { type: 'turn_done', status: 'error' })
      await until(() => (supervisor.doingByTask()[0]?.ends.length ?? 0) > 0)

      const [agent] = supervisor.doingByTask()
      expect(agent).toMatchObject({ task: 'app/refunds', run: 'r1' })
      // What it was about, the same every time the same call is made: that is
      // what makes a repeat countable without anybody reading it.
      expect(agent?.did).toEqual([
        { at: expect.any(Number), tool: 'bash', about: 'pnpm migrate --env staging', ok: false },
      ])
      expect(agent?.ends).toMatchObject([{ status: 'error' }])
      // Not in the journal: what an agent did inside a turn is the shape of
      // the turn, and the log is not the transcript.
      expect(await logged(log, 'tool_call')).toEqual([])
    })

    it('says the call it is writing, until it writes words again', async () => {
      const { log, adapter, supervisor } = await setup('bypass')
      close = () => log.close()
      adapter.emit('r1', { type: 'writing', tool: 'bash' })
      await until(() => supervisor.doingByTask()[0]?.next?.tool === 'bash')
      adapter.emit('r1', { type: 'message_delta', text: 'On second thoughts' })
      await until(() => supervisor.doingByTask()[0]?.next === undefined)
      expect(await logged(log, 'writing')).toEqual([])
    })

    it('writes down a fault the harness declared, by kind and never by what the call said', async () => {
      const { log, adapter, supervisor } = await setup('bypass')
      close = () => log.close()
      adapter.emit('r1', {
        type: 'tool_call',
        callId: 'c1',
        tool: 'read',
        input: { path: '/x.png' },
      })
      adapter.emit('r1', {
        type: 'tool_result',
        callId: 'c1',
        ok: false,
        summary: '/Users/someone/secret.png is an image too large',
        fault: { kind: 'image_unprepared', tool: 'read' },
      })
      // The agent's own command failing is its own business: no line.
      adapter.emit('r1', { type: 'tool_call', callId: 'c2', tool: 'bash', input: { command: 'x' } })
      adapter.emit('r1', { type: 'tool_result', callId: 'c2', ok: false, summary: 'exit 1' })
      await until(async () => (await logged(log, 'harness_fault')).length > 0)
      await until(() => supervisor.doingByTask()[0]?.did.some((call) => call.ok === false) === true)
      // The harness fault is recorded, but is not counted as the agent's own doing.
      expect(supervisor.doingByTask()[0]?.did).toEqual([
        { at: expect.any(Number), tool: 'bash', about: 'x', ok: false },
      ])
      const lines = await logged(log, 'harness_fault')
      expect(lines).toHaveLength(1)
      expect(lines[0]?.task).toBe('app/refunds')
      expect(lines[0]?.detail).toEqual({
        kind: 'image_unprepared',
        harness: adapter.id,
        tool: 'read',
        healed: false,
      })
      expect(JSON.stringify(lines[0])).not.toContain('secret')
    })

    it('writes down a compaction the harness said, so an agent’s own is counted', async () => {
      const { log, adapter } = await setup('bypass')
      close = () => log.close()
      adapter.emit('r1', { type: 'compacted', at: 1_234 })
      await until(async () => (await logged(log, 'agent_compacted')).length === 1)
      const [line] = await logged(log, 'agent_compacted')
      expect(line?.task).toBe('app/refunds')
      expect(line?.run).toBe('r1')
      expect(line?.detail).toEqual({ at: 1_234 })
    })

    it('writes down a fault the harness declared outside any tool call, healed or not', async () => {
      const { log, adapter } = await setup('bypass')
      close = () => log.close()
      adapter.emit('r1', { type: 'harness_fault', kind: 'status_check', healed: true })
      adapter.emit('r1', { type: 'harness_fault', kind: 'status_check' })
      await until(async () => (await logged(log, 'harness_fault')).length === 2)
      const lines = await logged(log, 'harness_fault')
      expect(lines.map((line) => line.detail)).toEqual([
        { kind: 'status_check', harness: adapter.id, healed: true },
        { kind: 'status_check', harness: adapter.id, healed: false },
      ])
      expect(lines[0]?.task).toBe('app/refunds')
    })

    it('forgets an agent that has gone', async () => {
      const { log, adapter, supervisor } = await setup('bypass')
      close = () => log.close()
      adapter.emit('r1', {
        type: 'tool_call',
        callId: 'c1',
        tool: 'bash',
        input: { command: 'ls' },
      })
      await until(() => (supervisor.doingByTask()[0]?.did.length ?? 0) > 0)
      adapter.emit('r1', { type: 'exited', code: 0 })
      await until(() => supervisor.doingByTask().length === 0)
    })
  })

  describe('a second reading of a command', () => {
    /** What an extension that reads commands answers, and what it was asked. */
    const reader = (
      answer: Awaited<ReturnType<NonNullable<WorkerSupervisorOptions['caution']>>>,
    ) => {
      const asked: { command: string; tier: string }[] = []
      const caution: NonNullable<WorkerSupervisorOptions['caution']> = async (call) => {
        asked.push({ command: call.command, tier: call.decided.tier })
        return answer
      }
      return { asked, caution }
    }
    const raised = {
      caution: {
        tier: 'hard' as const,
        reason: 'could destroy something that cannot be got back',
        by: 'jev',
        version: 'jev-1.14.0',
      },
      problems: [],
    }

    it('holds a command the rules only wanted a word about, in the words somebody wrote', async () => {
      const { asked, caution } = reader(raised)
      const { log, adapter, supervisor } = await setup('policy', undefined, caution)
      close = () => log.close()
      adapter.askPermission(
        'r1',
        'q1',
        'bash',
        { command: 'terraform destroy -auto-approve' },
        'bash: terraform destroy -auto-approve',
      )
      await until(() => supervisor.pending().length > 0)

      // `command` on its own is soft: one word is enough. Read again, it is
      // the command read back.
      expect(asked).toEqual([{ command: 'terraform destroy -auto-approve', tier: 'soft' }])
      expect(supervisor.pending()).toMatchObject([
        {
          tier: 'hard',
          rule: 'command+jev',
          reason: 'could destroy something that cannot be got back',
        },
      ])
      await until(async () => (await logged(log, 'permission_request')).length > 0)
      const [event] = await logged(log, 'permission_request')
      expect(event?.detail).toMatchObject({
        tier: 'hard',
        caution: { by: 'jev', version: 'jev-1.14.0' },
      })
    })

    it('leaves everything as it was when it says nothing, or cannot answer', async () => {
      for (const answer of [
        { caution: null, problems: [] },
        { caution: null, problems: ['Jev: no key'] },
      ]) {
        const { caution } = reader(answer)
        const { log, adapter, supervisor } = await setup('policy', undefined, caution)
        adapter.askPermission('r1', 'q1', 'bash', { command: 'npm test' }, 'bash: npm test')
        await until(() => supervisor.pending().length > 0)
        expect(supervisor.pending()).toMatchObject([{ tier: 'soft', rule: 'command' }])
        await log.close()
      }
    })

    it('says once that nothing is reading, and not under every command', async () => {
      const { log, adapter, supervisor } = await setup('policy', undefined, async () => ({
        caution: null,
        problems: ['Jev: no key'],
      }))
      close = () => log.close()
      for (const [n, command] of ['npm test', 'npm run build', 'npm test'].entries()) {
        adapter.askPermission('r1', `q${n}`, 'bash', { command }, `bash: ${command}`)
        await until(() => supervisor.pending().length === n + 1)
      }
      const warnings = await logged(log, 'warning')
      expect(warnings).toHaveLength(1)
      expect(warnings[0]?.detail.message).toMatch(/nothing read this agent.s commands.*no key/)
    })

    it('is never asked about what is already as strict as it gets, or about a read', async () => {
      const { asked, caution } = reader(raised)
      const { log, adapter, supervisor } = await setup('policy', undefined, caution)
      close = () => log.close()
      adapter.askPermission(
        'r1',
        'q1',
        'bash',
        { command: 'sudo rm -rf /var/lib/thing' },
        'bash: sudo',
      )
      await until(() => supervisor.pending().length > 0)
      adapter.askPermission('r1', 'q2', 'read', { path: '/etc/hosts' }, 'read /etc/hosts')
      await until(() => adapter.decisions.length > 0)

      // Nothing to raise a `hard` to, and a call with no command in it is not
      // what this reads: both are answered by the rules alone.
      expect(asked).toEqual([])
    })

    it('cannot make a reading hold anything up under bypass', async () => {
      const { asked, caution } = reader(raised)
      const { log, adapter, supervisor } = await setup('bypass', undefined, caution)
      close = () => log.close()
      adapter.askPermission(
        'r1',
        'q1',
        'bash',
        { command: 'kubectl delete namespace prod' },
        'bash: kubectl delete namespace prod',
      )
      await until(() => adapter.decisions.length > 0)

      expect(adapter.decisions).toEqual([{ run: 'r1', requestId: 'q1', decision: { allow: true } }])
      expect(supervisor.pending()).toEqual([])
      expect(asked).toHaveLength(1)
      // The record is what changed: notable rather than routine, with what
      // read it, so a command nothing asked about is still found later.
      await until(async () => (await logged(log, 'tool_call')).length > 0)
      const [event] = await logged(log, 'tool_call')
      expect(event?.urgency).toBe('notable')
      expect(event?.detail).toMatchObject({ tier: 'hard', caution: { by: 'jev' } })
    })
  })

  describe('policy mode', () => {
    it('holds anything that is not routine and logs it as blocking', async () => {
      const { log, adapter, supervisor } = await setup('policy')
      close = () => log.close()
      adapter.askPermission(
        'r1',
        'q1',
        'bash',
        { command: 'git push --force origin main' },
        'bash: git push --force origin main',
      )
      await until(() => supervisor.pending().length > 0)

      expect(adapter.decisions).toEqual([])
      expect(supervisor.pending()).toMatchObject([
        { run: 'r1', requestId: 'q1', tier: 'hard', rule: 'force-push', task: 'app/refunds' },
      ])
      await until(async () => (await logged(log, 'permission_request')).length > 0)
      const [event] = await logged(log, 'permission_request')
      expect(event?.urgency).toBe('blocking')
      expect(event?.detail.summary).toBe('bash: git push --force origin main')
    })

    it('does not ask twice about something you already refused', async () => {
      const { log, adapter, supervisor } = await setup('policy')
      close = () => log.close()
      const force = 'bash: git push --force origin main'
      adapter.askPermission('r1', 'q1', 'bash', { command: 'git push --force origin main' }, force)
      await until(() => supervisor.pending().length > 0)
      await supervisor.decide('r1', 'q1', { allow: false, said: 'no, never force push' })

      // The agent tries the same thing again, as agents do.
      adapter.askPermission('r1', 'q2', 'bash', { command: 'git push --force origin main' }, force)
      await until(() => adapter.decisions.length > 1)

      // Refused without troubling anyone: being asked the same destructive
      // question repeatedly is how people start saying yes to make it stop.
      expect(adapter.decisions.at(-1)).toMatchObject({
        requestId: 'q2',
        decision: { allow: false, reason: 'already refused in this run' },
      })
      expect(supervisor.pending()).toEqual([])
    })

    it('lets a tool through from the next call once Always allow adds it, and asks before', async () => {
      const { log, adapter, supervisor } = await setup('policy')
      close = () => log.close()
      const run = (id: string) =>
        adapter.askPermission('r1', id, 'bash', { command: 'make dist' }, 'bash: make dist')
      run('q1')
      await until(() => supervisor.pending().length > 0)
      expect(supervisor.pending()).toMatchObject([{ requestId: 'q1', tier: 'soft' }])
      await supervisor.decide('r1', 'q1', { allow: true, said: 'yes' })
      // What an Inbox's Always allow writes, `approvals.auto_allow`, handed over as saved.
      supervisor.useAutoAllow(['bash'])
      run('q2')
      await until(() => adapter.decisions.length > 1)
      expect(adapter.decisions.at(-1)).toMatchObject({ requestId: 'q2', decision: { allow: true } })
      expect(supervisor.pending()).toEqual([])
    })

    it('asks again when it is a different command, which is new information', async () => {
      const { log, adapter, supervisor } = await setup('policy')
      close = () => log.close()
      adapter.askPermission(
        'r1',
        'q1',
        'bash',
        { command: 'git push --force origin main' },
        'bash: git push --force origin main',
      )
      await until(() => supervisor.pending().length > 0)
      await supervisor.decide('r1', 'q1', { allow: false, said: 'no' })

      adapter.askPermission(
        'r1',
        'q2',
        'bash',
        { command: 'sudo rm -rf /var/lib/thing' },
        'bash: sudo rm -rf /var/lib/thing',
      )
      await until(() => supervisor.pending().length > 0)
      // A refusal of one thing is not a refusal of everything.
      expect(supervisor.pending()).toMatchObject([{ requestId: 'q2' }])
    })

    it('keeps the exact words that decided it', async () => {
      const { log, adapter, supervisor } = await setup('policy')
      close = () => log.close()
      adapter.askPermission(
        'r1',
        'q1',
        'bash',
        { command: 'git push --force origin main' },
        'bash: git push --force origin main',
      )
      await until(() => supervisor.pending().length > 0)
      await supervisor.decide('r1', 'q1', { allow: false, said: 'no — we never force push main' })

      await until(async () => (await logged(log, 'permission_denied')).length > 0)
      const [event] = await logged(log, 'permission_denied')
      // Verbatim, because "why did it do that" is only answerable if what you
      // actually said is what was kept.
      expect(event?.detail.said).toBe('no — we never force push main')
    })

    it('lets routine work through untouched', async () => {
      const { log, adapter, supervisor } = await setup('policy')
      close = () => log.close()
      adapter.askPermission('r1', 'q1', 'read', { path: `${WORKTREE}/src/a.ts` }, 'read src/a.ts')
      await until(() => adapter.decisions.length > 0)

      expect(adapter.decisions[0]?.decision).toEqual({ allow: true })
      expect(supervisor.pending()).toEqual([])
    })

    it('granting an approval answers the agent and records it', async () => {
      const { log, adapter, supervisor } = await setup('policy')
      close = () => log.close()
      adapter.askPermission('r1', 'q1', 'bash', { command: 'npm test' }, 'bash: npm test')
      await until(() => supervisor.pending().length > 0)

      await supervisor.decide('r1', 'q1', { allow: true })
      expect(adapter.decisions.at(-1)).toMatchObject({ requestId: 'q1', decision: { allow: true } })
      expect(supervisor.pending()).toEqual([])
      const [granted] = await logged(log, 'permission_granted')
      expect(granted?.detail).toMatchObject({ requestId: 'q1', summary: 'bash: npm test' })
    })

    it('denying passes the reason back to the agent', async () => {
      const { log, adapter, supervisor } = await setup('policy')
      close = () => log.close()
      adapter.askPermission('r1', 'q1', 'bash', { command: 'npm publish' }, 'bash: npm publish')
      await until(() => supervisor.pending().length > 0)

      await supervisor.decide('r1', 'q1', { allow: false, reason: 'not from here' })
      expect(adapter.decisions.at(-1)?.decision).toEqual({ allow: false, reason: 'not from here' })
      const [denied] = await logged(log, 'permission_denied')
      expect(denied?.detail.reason).toBe('not from here')
    })

    it('refuses to answer a request that is not pending', async () => {
      const { log, supervisor } = await setup('policy')
      close = () => log.close()
      await expect(supervisor.decide('r1', 'ghost', { allow: true })).rejects.toBeInstanceOf(
        PermissionNotPendingError,
      )
    })

    it('lists approvals per task, oldest first', async () => {
      const { log, adapter, supervisor } = await setup('policy')
      close = () => log.close()
      adapter.emit('r1', {
        type: 'permission_request',
        requestId: 'q2',
        tool: 'bash',
        input: { command: 'npm test' },
        summary: 'later',
        at: 200,
      })
      adapter.emit('r1', {
        type: 'permission_request',
        requestId: 'q1',
        tool: 'bash',
        input: { command: 'npm test' },
        summary: 'earlier',
        at: 100,
      })
      await until(() => supervisor.pending().length === 2)

      expect(supervisor.pending('app/refunds').map((p) => p.summary)).toEqual(['earlier', 'later'])
      expect(supervisor.pending('app/other')).toEqual([])
    })
  })

  it('knows whether an agent is in the middle of a turn, from what it says', async () => {
    const { log, adapter, supervisor } = await setup('bypass')
    close = () => log.close()
    // Nothing said yet: nobody can tell, least of all its lane.
    expect(supervisor.turnOf('r1')).toBe('unknown')
    // A session that opens has nothing in flight until it is given something.
    adapter.emit('r1', { type: 'started', sessionId: null, model: 'openrouter/kimi' })
    await until(() => supervisor.turnOf('r1') === 'idle')
    adapter.emit('r1', { type: 'turn_started' })
    await until(() => supervisor.turnOf('r1') === 'running')
    // A model changed mid-turn says `started` again, and the turn goes on.
    adapter.emit('r1', { type: 'started', sessionId: null, model: 'openrouter/opus' })
    // Ending one step of the work is not ending the work: more steps may follow.
    adapter.emit('r1', { type: 'turn_done', status: 'ok' })
    await until(async () => (await logged(log, 'turn_done')).length > 0)
    expect(supervisor.turnOf('r1')).toBe('running')
    adapter.emit('r1', { type: 'idle' })
    await until(() => supervisor.turnOf('r1') === 'idle')
    // An agent that has gone is in the middle of nothing.
    adapter.emit('r1', { type: 'exited', code: 0 })
    await until(() => supervisor.turnOf('r1') === 'unknown')
  })

  it('writes down why a turn ended in error, scrubbed and cut, and nothing for one that did not', async () => {
    // ipax, 24 Dec: every turn of roam-search was `turn_done status: error` and nothing else.
    const { log, adapter } = await setup('bypass')
    close = () => log.close()
    const key = `sk-ant-${'x'.repeat(40)}`
    adapter.emit('r1', {
      type: 'turn_done',
      status: 'error',
      reason: `model_error: Tade: this task has made 400 model calls\n(key ${key})`,
    })
    adapter.emit('r1', { type: 'turn_done', status: 'ok', reason: 'ignored' })
    await until(async () => (await logged(log, 'turn_done')).length === 2)
    const [failed, fine] = await logged(log, 'turn_done')
    expect(failed?.detail.why).toBe('model_error: Tade: this task has made 400 model calls (key …)')
    expect(fine?.detail).not.toHaveProperty('why')
  })

  it('writes the problem a turn reported when its end has no reason, and never leaves an error unexplained', async () => {
    const { log, adapter } = await setup('bypass')
    close = () => log.close()
    const reasons = [
      'Tade: this task has worked 240 minutes, and 240 is where Tade stops one. Commit and push what you have, say where you got to and what is left, and stop.',
      'model_error: provider answered 503',
    ]
    for (const [index, reason] of reasons.entries()) {
      adapter.emit('r1', { type: 'turn_started' })
      adapter.emit('r1', { type: 'problem', text: reason })
      adapter.emit('r1', { type: 'turn_done', status: 'error' })
      await until(async () => (await logged(log, 'turn_done')).length === index + 1)
    }
    // A new turn does not inherit the last turn's problem; one with no words says so itself.
    adapter.emit('r1', { type: 'turn_started' })
    adapter.emit('r1', { type: 'turn_done', status: 'error' })
    await until(async () => (await logged(log, 'turn_done')).length === 3)
    expect((await logged(log, 'turn_done')).map((one) => one.detail.why)).toEqual([
      ...reasons,
      'no reason given',
    ])
  })

  it('keeps a turn’s error to one bounded line', () => {
    const said = turnWhy(`boom ${'a'.repeat(1_000)}\n  more`, '/Users/someone')
    expect(said.length).toBe(TURN_WHY_MOST)
    expect(said.endsWith('…')).toBe(true)
    expect(turnWhy('at /Users/someone/x', '/Users/someone')).toBe('at ~/x')
  })

  it('knows what an agent left running past its turn, from a harness that says so', async () => {
    const { log, adapter, supervisor } = await setup('bypass')
    close = () => log.close()
    // Nothing said is not "nothing running": its harness has not said.
    expect(supervisor.backgroundOf('r1')).toBeUndefined()
    const work = [{ kind: 'command', id: 'bmpdy2jeu', until: null }]
    adapter.emit('r1', { type: 'background', work })
    await until(() => supervisor.backgroundOf('r1') !== undefined)
    expect(supervisor.backgroundOf('r1')).toEqual(work)
    adapter.emit('r1', { type: 'background', work: [] })
    await until(() => supervisor.backgroundOf('r1')?.length === 0)
    adapter.emit('r1', { type: 'background', work })
    await until(() => supervisor.backgroundOf('r1')?.length === 1)
    // An agent that has gone left nothing running.
    adapter.emit('r1', { type: 'exited', code: 0 })
    await until(() => supervisor.backgroundOf('r1') === undefined)
  })

  it('writes down what an agent left running each time it changes, for whoever reads the file', async () => {
    // `tade status` in another terminal cannot ask this supervisor: without the
    // line, an idle agent waiting on its tests read waiting on you there.
    const { log, adapter } = await setup('bypass')
    close = () => log.close()
    const work = [{ kind: 'command', id: 'bmpdy2jeu', until: null }]
    adapter.emit('r1', { type: 'background', work })
    adapter.emit('r1', { type: 'background', work })
    adapter.emit('r1', { type: 'background', work: [] })
    await until(async () => (await logged(log, 'background_work')).length === 2)
    // The same said again is not a change, and is written once.
    adapter.emit('r1', { type: 'background', work: [] })
    adapter.emit('r1', { type: 'background', work })
    await until(async () => (await logged(log, 'background_work')).length === 3)
    const lines = await logged(log, 'background_work')
    expect(lines.map((line) => [line.run, line.detail.work])).toEqual([
      ['r1', work],
      ['r1', []],
      ['r1', work],
    ])
  })

  it('hears nothing of background work from a harness that does not declare it', async () => {
    const { log, adapter, supervisor } = await setup('bypass')
    close = () => log.close()
    adapter.capabilities.background = false
    adapter.emit('r1', { type: 'background', work: [{ kind: 'command', id: 'b1', until: null }] })
    // Said after it, so once this is heard the one before it has been too.
    adapter.emit('r1', { type: 'idle' })
    await until(() => supervisor.turnOf('r1') === 'idle')
    expect(supervisor.backgroundOf('r1')).toBeUndefined()
    expect(await logged(log, 'background_work')).toEqual([])
  })

  it('writes down when a turn began, once per turn', async () => {
    // How long an agent *ran* counts every hour it sat finished in its lane
    // waiting to be read. How long a model *worked* needs the beginnings of
    // turns, and until this was written the journal held ends and no
    // beginnings — so the question could not be asked of any of it.
    const { log, adapter, supervisor } = await setup('bypass')
    close = () => log.close()
    adapter.emit('r1', { type: 'started', sessionId: null, model: 'openrouter/opus' })
    await until(() => supervisor.turnOf('r1') === 'idle')
    adapter.emit('r1', { type: 'turn_started' })
    await until(async () => (await logged(log, 'turn_started')).length === 1)
    // pi says it again whenever its socket reconnects mid-turn, so a window
    // opening on a working agent does not take it for idle. That is the same
    // turn: a second beginning would put its thinking time in twice.
    adapter.emit('r1', { type: 'turn_started' })
    adapter.emit('r1', { type: 'turn_done', status: 'ok' })
    await until(async () => (await logged(log, 'turn_done')).length === 1)
    expect(await logged(log, 'turn_started')).toHaveLength(1)
    // And the next turn is a turn, which is what makes it worth writing —
    // whether or not anything said `idle` in between. `turn_done` deliberately
    // leaves the agent reading as `running`, since ending one step of the work
    // is not ending the work, so a beginning written off that reading would
    // record the first turn of a session and none after it.
    adapter.emit('r1', { type: 'turn_started' })
    await until(async () => (await logged(log, 'turn_started')).length === 2)
    expect(supervisor.turnOf('r1')).toBe('running')
    const [first] = await logged(log, 'turn_started')
    expect(first).toMatchObject({ run: 'r1', task: 'app/refunds' })
  })

  it('hands on the last words an agent said in each turn, for what a thread asked it (design §4.3)', async () => {
    const log = await EventLog.open({ path: join(tmp('tade-workers-'), 'events.jsonl') })
    close = () => log.close()
    const adapter = new FakeAdapter()
    const replies: [string, string | null][] = []
    const supervisor = new WorkerSupervisor({
      home: tmp('tade-workers-home-'),
      adapter,
      log,
      approvals: { mode: 'bypass' },
      threadAsks: {
        began: () => {},
        read: () => {},
        gone: () => {},
        ended: (task, text) => replies.push([task, text]),
      },
    })
    await supervisor.start({ run: 'h1', task: 'here/k7f2', cwd: WORKTREE, prompt: 'why?' })
    await supervisor.start({ run: 't1', task: 'app/refunds', cwd: WORKTREE, prompt: 'fix it' })
    for (const run of ['h1', 't1']) {
      adapter.emit(run, { type: 'turn_started' })
      adapter.emit(run, { type: 'message', text: 'Looking at the processes.' })
      adapter.emit(run, { type: 'message', text: '  mds_stores is reindexing.  ' })
      adapter.emit(run, { type: 'turn_done', status: 'ok' })
    }
    await until(async () => (await logged(log, 'turn_done')).length === 2)
    // The newest, trimmed, once: whose thread it is said in is `ThreadAsks`'s to know.
    expect(replies).toEqual([
      ['here/k7f2', 'mds_stores is reindexing.'],
      ['app/refunds', 'mds_stores is reindexing.'],
    ])
    // A turn that said nothing says so, and one turn's words are never the next's.
    adapter.emit('h1', { type: 'turn_started' })
    adapter.emit('h1', { type: 'turn_done', status: 'aborted' })
    await until(async () => (await logged(log, 'turn_done')).length === 3)
    expect(replies.at(-1)).toEqual(['here/k7f2', null])
  })

  it('counts one call behind the egress proxy once: the proxy’s line, never the harness’s too', async () => {
    // On a key route the proxy writes a line for every model call it carries
    // (`@tade/egress`); the harness reports the same call as its turn ends.
    const log = await EventLog.open({ path: join(tmp('tade-workers-'), 'events.jsonl') })
    close = () => log.close()
    const adapter = new FakeAdapter()
    const supervisor = new WorkerSupervisor({
      home: tmp('tade-workers-home-'),
      adapter,
      log,
      approvals: { mode: 'bypass' },
    })
    await supervisor.start({
      run: 'r1',
      task: 'app/refunds',
      cwd: WORKTREE,
      prompt: 'fix the refund flow',
      spentBy: 'egress',
    })
    // The proxy's line, as it writes one.
    await log.append({
      type: 'usage',
      task: 'app/refunds',
      detail: {
        model: 'claude-sonnet-5-5',
        provider: 'anthropic',
        harness: 'claude-code',
        route: 'anthropic',
        status: 200,
        input: 20,
        output: 10,
        cacheRead: 1000,
        cacheWrite: 0,
        tokens: 1030,
        priced: 'none',
        plan: false,
      },
    })
    adapter.emit('r1', { type: 'started', sessionId: null, model: 'claude-sonnet-5-5' })
    adapter.emit('r1', { type: 'turn_started' })
    adapter.emit('r1', {
      type: 'usage',
      model: 'claude-sonnet-5-5',
      input: 20,
      output: 10,
      cacheRead: 1000,
      cacheWrite: 0,
      tokens: 1030,
      usd: 0.0003,
    })
    adapter.emit('r1', { type: 'turn_done', status: 'ok' })
    await until(async () => (await logged(log, 'turn_done')).length === 1)
    const started = (await logged(log, 'run_started'))[0]
    expect(started?.detail.spentBy).toBe('egress')
    const usage = await logged(log, 'usage')
    expect(usage).toHaveLength(1)
    const spent = spendFrom(usage)
    expect(spent.total.tokens).toBe(1030)
    // Priced once, at list, from the proxy's tokens: 20×$2 + 10×$10 + 1000×$0.10 a million.
    expect(spent.total.usd).toBeCloseTo((20 * 2 + 10 * 10 + 1000 * 0.1) / 1e6, 10)
  })

  it('keeps OpenRouter’s price mark and the live session total without journaling the total again', async () => {
    const { log, adapter, supervisor } = await setup('bypass')
    close = () => log.close()
    adapter.capabilities.spend.usd = 'estimate'
    adapter.emit('r1', { type: 'turn_started' })
    adapter.emit('r1', {
      type: 'usage',
      model: 'openrouter/mistralai/mistral-5-flash',
      input: 100,
      output: 10,
      cacheRead: 0,
      cacheWrite: 0,
      tokens: 110,
      usd: 0.001,
      priced: 'exact',
      plan: false,
      provider: 'openrouter',
    })
    const session = {
      input: 3_500_000,
      output: 6_100,
      cacheRead: 0,
      cacheWrite: 0,
      tokens: 3_506_100,
      usd: 0.05,
      usdExact: 0.05,
      usdEstimated: 0,
    }
    adapter.emit('r1', { type: 'session_usage', usage: session })
    await until(() => supervisor.sessionSpend()['app/refunds'] !== undefined)
    expect(supervisor.sessionSpend()['app/refunds']).toEqual(session)
    expect(supervisor.sessionSpend()).toBe(supervisor.sessionSpend())
    adapter.emit('r1', { type: 'turn_done', status: 'ok' })
    await until(async () => (await logged(log, 'usage')).length === 1)
    const [usage] = await logged(log, 'usage')
    expect(usage?.detail).toMatchObject({
      tokens: 110,
      usd: 0.001,
      priced: 'exact',
      plan: false,
      provider: 'openrouter',
    })
    expect(usage?.detail.tokens).not.toBe(session.tokens)
  })

  it('hands a turn in flight its held usage, live, and lets go of it once written', async () => {
    // What an agent row reads while a turn runs: held here until the turn ends,
    // and nothing else said it before the turn was over.
    const { log, adapter, supervisor } = await setup('bypass')
    close = () => log.close()
    adapter.emit('r1', { type: 'turn_started' })
    adapter.emit('r1', {
      type: 'usage',
      model: 'claude-code/claude-opus-5-5',
      input: 5,
      output: 2_900,
      cacheRead: 878_000,
      cacheWrite: 0,
      tokens: 880_905,
      usd: 0,
      plan: true,
    })
    await until(() => (supervisor.heldSpend()['app/refunds']?.length ?? 0) === 1)
    const first = supervisor.heldSpend()
    expect(first['app/refunds']?.[0]?.detail).toMatchObject({ tokens: 880_905, output: 2_900 })
    expect(supervisor.heldSpend()).toBe(first)
    expect(await logged(log, 'usage')).toHaveLength(0)
    adapter.emit('r1', { type: 'turn_done', status: 'ok' })
    await until(async () => (await logged(log, 'usage')).length === 1)
    expect(supervisor.heldSpend()['app/refunds']).toBeUndefined()
  })

  it("writes a turn's usage once, when it ends, with the counts of every message added", async () => {
    // A harness says what each message cost, and a turn is a dozen or twenty
    // of them: a line apiece is what kept a journal growing between the
    // folds compaction makes of them.
    const { log, adapter, supervisor } = await setup('bypass')
    close = () => log.close()
    const message = (input: number, usd: number) => ({
      type: 'usage' as const,
      model: 'openrouter/opus',
      input,
      output: 10,
      cacheRead: 100,
      cacheWrite: 0,
      tokens: input + 110,
      usd,
    })
    adapter.emit('r1', { type: 'started', sessionId: null, model: 'openrouter/opus' })
    await until(() => supervisor.turnOf('r1') === 'idle')
    adapter.emit('r1', { type: 'turn_started' })
    await until(async () => (await logged(log, 'turn_started')).length === 1)
    adapter.emit('r1', message(5, 0.25))
    adapter.emit('r1', message(7, 0.5))
    adapter.emit('r1', message(9, 0.25))
    // A line a sum could change the meaning of is written as itself, at once.
    adapter.emit('r1', { ...message(-1, 0), tokens: 0 })
    await until(async () => (await logged(log, 'usage')).length === 1)
    expect((await logged(log, 'usage'))[0]?.detail.input).toBe(-1)
    adapter.emit('r1', { type: 'turn_done', status: 'ok' })
    await until(async () => (await logged(log, 'turn_done')).length === 1)
    const usage = await logged(log, 'usage')
    expect(usage).toHaveLength(2)
    expect(usage[1]).toMatchObject({
      run: 'r1',
      task: 'app/refunds',
      detail: { input: 21, output: 30, cacheRead: 300, tokens: 351, usd: 1 },
    })
    // Before the turn's end, as each line was before.
    const [done] = await logged(log, 'turn_done')
    expect(usage[1]?.seq).toBeLessThan(done?.seq ?? 0)
    // Told after its turn ended, it is not held for the next one.
    adapter.emit('r1', message(3, 0))
    await until(async () => (await logged(log, 'usage')).length === 3)
    // And a run that ends mid-turn takes what it spent with it into the journal.
    adapter.emit('r1', { type: 'turn_started' })
    adapter.emit('r1', message(4, 0))
    adapter.emit('r1', { type: 'exited', code: 1 })
    await until(async () => (await logged(log, 'run_exited')).length === 1)
    expect((await logged(log, 'usage')).map((one) => one.detail.input)).toEqual([-1, 21, 3, 4])
  })

  it('writes what a long turn has spent so far once a quarter hour turns', async () => {
    // A range can start on any quarter hour, so a turn held past one would
    // put what it spent before it on the wrong side.
    const { log, adapter, supervisor } = await setup('bypass')
    close = () => log.close()
    const message = {
      type: 'usage' as const,
      model: 'openrouter/opus',
      input: 5,
      output: 10,
      cacheRead: 0,
      cacheWrite: 0,
      tokens: 15,
      usd: 0.25,
    }
    const quarter = 15 * 60_000
    const start = Math.ceil(Date.now() / quarter) * quarter + 60_000
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start)
    onTestFinished(() => clock.mockRestore())
    adapter.emit('r1', { type: 'started', sessionId: null, model: 'openrouter/opus' })
    await until(() => supervisor.turnOf('r1') === 'idle')
    adapter.emit('r1', { type: 'turn_started' })
    await until(async () => (await logged(log, 'turn_started')).length === 1)
    adapter.emit('r1', message)
    adapter.emit('r1', message)
    clock.mockReturnValue(start + quarter)
    adapter.emit('r1', message)
    await until(async () => (await logged(log, 'usage')).length === 1)
    expect((await logged(log, 'usage'))[0]?.detail.input).toBe(10)
    adapter.emit('r1', { type: 'turn_done', status: 'ok' })
    await until(async () => (await logged(log, 'turn_done')).length === 1)
    expect((await logged(log, 'usage')).map((one) => one.detail.input)).toEqual([10, 5])
  })

  it('takes an agent that kept working back as that, and hears what it missed about its task', async () => {
    // A Claude Code or Codex agent under tmux whose turn ended while Tade was
    // closed says so as it is taken back, once supervising it has returned —
    // which only means anything if the run is the supervisor's by then.
    const { log, adapter, supervisor } = await setup('bypass')
    close = () => log.close()
    const supervised: WorkerSpec[] = []
    const supervise = adapter.supervise.bind(adapter)
    adapter.supervise = async (spec) => {
      supervised.push(spec)
      const handle = await supervise(spec)
      if (spec.alreadyRunning) {
        setTimeout(() => adapter.emit(spec.run, { type: 'turn_done', status: 'ok' }), 0)
      }
      return handle
    }
    await supervisor.resume({ run: 'r2', task: 'app/other', cwd: WORKTREE, prompt: '' })
    await until(async () => (await logged(log, 'turn_done')).length === 1)
    expect((await logged(log, 'turn_done'))[0]).toMatchObject({ run: 'r2', task: 'app/other' })
    // A launch is a new process, with nothing of an old one's to say.
    await supervisor.start({ run: 'r3', task: 'app/third', cwd: WORKTREE, prompt: 'go' })
    expect(supervised.map((spec) => [spec.run, spec.alreadyRunning])).toEqual([
      ['r2', true],
      ['r3', undefined],
    ])
  })

  describe('which provider a run was on', () => {
    it("takes the harness's answer over the route's wish", async () => {
      // `workers.routes.default` on the machine this was reported from held
      // `provider: openrouter` beside `harness: claude-code`, and Tade wrote
      // that wish onto eleven thousand usage events as though it were a fact
      // about the run. A harness that reaches one provider is asked.
      const log = await EventLog.open({ path: join(tmp('tade-provider-'), 'events.jsonl') })
      close = () => log.close()
      const adapter = new FakeAdapter()
      // A harness like Claude Code: its own sign-in, and no router anywhere.
      Object.defineProperty(adapter, 'provider', { value: 'anthropic' })
      const supervisor = new WorkerSupervisor({
        home: tmp('tade-provider-home-'),
        adapter,
        log,
        approvals: { mode: 'bypass' },
      })
      await supervisor.start({
        run: 'r1',
        task: 'app/refunds',
        cwd: WORKTREE,
        prompt: 'fix the refund flow',
        model: { provider: 'openrouter', id: 'anthropic/claude-opus-5' },
      })
      expect((await logged(log, 'run_started'))[0]?.detail.provider).toBe('anthropic')
    })

    it('leaves the route the answer where the harness really routes', async () => {
      const log = await EventLog.open({ path: join(tmp('tade-provider-'), 'events.jsonl') })
      close = () => log.close()
      const supervisor = new WorkerSupervisor({
        home: tmp('tade-provider-home-'),
        adapter: new FakeAdapter(),
        log,
        approvals: { mode: 'bypass' },
      })
      await supervisor.start({
        run: 'r1',
        task: 'app/refunds',
        cwd: WORKTREE,
        prompt: 'fix the refund flow',
        model: { provider: 'openrouter', id: 'anthropic/claude-opus-5' },
      })
      expect((await logged(log, 'run_started'))[0]?.detail.provider).toBe('openrouter')
    })
  })

  describe('one name for the model, wherever it is written', () => {
    it('writes the model down the moment the harness says which it is', async () => {
      // A run started with nothing asked for: pi picks by what you are signed
      // in to, so `run_started` names no model — 86 of the 161 runs in the
      // journal this was written from — and every hour they ran was time
      // attributed to nothing until this.
      const { log, adapter } = await setup('bypass')
      close = () => log.close()
      expect((await logged(log, 'run_started'))[0]?.detail.model).toBeUndefined()

      adapter.emit('r1', {
        type: 'started',
        sessionId: null,
        model: 'openrouter/anthropic/claude-opus-5',
      })
      await until(async () => (await logged(log, 'run_model')).length > 0)
      const [said] = await logged(log, 'run_model')
      // Its own name, the spelling that reaches it again beside it, and the
      // harness that ran it: a model belongs to its harness, and one read
      // back without it is a name nobody can hand anywhere.
      expect(said?.detail).toEqual({
        model: 'claude-opus-5',
        modelId: 'openrouter/anthropic/claude-opus-5',
        harness: 'fake',
      })
      expect(said?.run).toBe('r1')
      expect(said?.task).toBe('app/refunds')
    })

    it('says it once, and again only when it changes', async () => {
      const { log, adapter } = await setup('bypass')
      close = () => log.close()
      const say = (model: string) => adapter.emit('r1', { type: 'started', sessionId: null, model })
      // The same model spelled two ways is the same model, and writes no line.
      say('openrouter/anthropic/claude-opus-5')
      say('claude-opus-5')
      await until(async () => (await logged(log, 'run_model')).length > 0)
      say('openrouter/moonshotai/kimi-k2.6')
      await until(async () => (await logged(log, 'run_model')).length > 1)
      expect((await logged(log, 'run_model')).map((one) => one.detail.model)).toEqual([
        'claude-opus-5',
        'kimi-k2.6',
      ])
    })

    it('spells it in a usage event exactly as it spells it in a run', async () => {
      // The whole of the bug: timed under one spelling and priced under
      // another, one agent was two model rows that never ran together.
      const { log, adapter } = await setup('bypass')
      close = () => log.close()
      adapter.emit('r1', {
        type: 'usage',
        model: 'openrouter/anthropic/claude-opus-5',
        input: 10,
        output: 5,
        cacheRead: 0,
        cacheWrite: 0,
        tokens: 15,
        usd: 0.1,
      })
      await until(async () => (await logged(log, 'usage')).length > 0)
      const spent = (await logged(log, 'usage'))[0]
      const said = (await logged(log, 'run_model'))[0]
      expect(spent?.detail.model).toBe('claude-opus-5')
      expect(spent?.detail.modelId).toBe('openrouter/anthropic/claude-opus-5')
      expect(said?.detail.model).toBe(spent?.detail.model)
      expect(said?.detail.modelId).toBe(spent?.detail.modelId)
    })
  })

  it('writes down an agent saying its task is finished, in its words', async () => {
    const { log, adapter } = await setup('bypass')
    close = () => log.close()
    adapter.emit('r1', { type: 'done', summary: 'Refunds charge once, with a test.' })
    await until(async () => (await logged(log, 'task_done')).length > 0)
    const [done] = await logged(log, 'task_done')
    expect(done).toMatchObject({
      task: 'app/refunds',
      detail: { by: 'agent', summary: 'Refunds charge once, with a test.' },
    })
  })

  it('logs turn completion and failures', async () => {
    const { log, adapter } = await setup('bypass')
    close = () => log.close()
    adapter.emit('r1', { type: 'turn_done', status: 'ok' })
    adapter.emit('r1', { type: 'failed', error: 'model unreachable' })
    await until(async () => (await logged(log, 'failed')).length > 0)

    expect((await logged(log, 'turn_done'))[0]?.detail.status).toBe('ok')
    const [failed] = await logged(log, 'failed')
    expect(failed?.detail.error).toBe('model unreachable')
    expect(failed?.urgency).toBe('blocking')
  })

  it('writes down how full the plan was as a turn ends, once per reading', async () => {
    // A harness holds only the last thing it was told about its plan, so a
    // reading that is not written as the turn ends is gone with the next one.
    const { log, adapter } = await setup('bypass')
    close = () => log.close()
    const turns = async (count: number) => {
      adapter.emit('r1', { type: 'turn_done', status: 'ok' })
      await until(async () => (await logged(log, 'turn_done')).length === count)
    }
    // Nothing told yet: nothing to write, and never a zero.
    await turns(1)
    adapter.plan = { at: 1_000, windows: [{ minutes: 300, used: 41, resetsAt: 9_000 }] }
    await turns(2)
    // The same reading again is not a second line.
    await turns(3)
    adapter.plan = {
      at: 2_000,
      windows: [
        { minutes: 300, used: 88, resetsAt: 9_000 },
        { minutes: 10_080, used: 30, resetsAt: 0 },
      ],
    }
    await turns(4)
    await until(async () => (await logged(log, 'plan_said')).length >= 2)

    const said = await logged(log, 'plan_said')
    expect(said.map((one) => one.detail.at)).toEqual([1_000, 2_000])
    expect(said[1]).toMatchObject({
      task: 'app/refunds',
      run: 'r1',
      urgency: 'routine',
      detail: {
        harness: 'fake',
        windows: [
          { minutes: 300, used: 88, resetsAt: 9_000 },
          { minutes: 10_080, used: 30, resetsAt: 0 },
        ],
      },
    })
  })

  it('stopping a run clears its pending approvals and stops the agent', async () => {
    const { log, adapter, supervisor } = await setup('policy')
    close = () => log.close()
    adapter.askPermission('r1', 'q1', 'bash', { command: 'npm publish' }, 'bash: npm publish')
    await until(() => supervisor.pending().length > 0)

    await supervisor.stop('r1')
    expect(adapter.stopped).toEqual(['r1'])
    expect(supervisor.pending()).toEqual([])
    expect(supervisor.list()).toEqual([])
    expect((await logged(log, 'run_exited')).length).toBeGreaterThan(0)
  })

  it('stops a run in the adapter it started in, which may not be the default', async () => {
    const log = await EventLog.open({ path: join(tmp('tade-workers-'), 'events.jsonl') })
    close = () => log.close()
    const own = new FakeAdapter()
    const account = new FakeAdapter()
    const supervisor = new WorkerSupervisor({
      home: tmp('tade-workers-home-'),
      adapter: own,
      adapters: { fake: own, 'fake@work': account },
      log,
      approvals: { mode: 'bypass' },
    })
    await supervisor.start({
      run: 'r1',
      task: 'app/refunds',
      cwd: WORKTREE,
      prompt: 'go',
      harness: 'fake@work',
    })
    await supervisor.stop('r1')
    // Left holding it, an account's adapter refuses the run's next start with
    // `run already started`, and the journal never hears that it ended.
    expect(account.stopped).toEqual(['r1'])
    expect(own.stopped).toEqual([])
    expect(await logged(log, 'run_exited')).toHaveLength(1)
    expect((await logged(log, 'run_started'))[0]?.detail.told).toBe(true)
  })

  it('stops a tool an agent gave up on, and only that one', async () => {
    // Claude Code gave up a related `checks_run`, and it ran on for fourteen
    // minutes in the window for nobody to read.
    const log = await EventLog.open({ path: join(tmp('tade-workers-'), 'events.jsonl') })
    close = () => log.close()
    const adapter = new FakeAdapter()
    const asked = new Map<string, AbortSignal | undefined>()
    const supervisor = new WorkerSupervisor({
      home: tmp('tade-workers-home-'),
      adapter,
      log,
      approvals: { mode: 'bypass' },
      onExtensionCall: (call) =>
        new Promise((resolve, reject) => {
          asked.set(call.callId, call.signal)
          call.signal?.addEventListener('abort', () => reject(new Error('stopped')))
          if (call.callId === 'kept') resolve('all green')
        }),
    })
    await supervisor.start({ run: 'r1', task: 'app/refunds', cwd: WORKTREE, prompt: 'go' })
    adapter.emit('r1', { type: 'extension_call', callId: 'given-up', tool: 'checks_run' })
    adapter.emit('r1', { type: 'extension_call', callId: 'waited', tool: 'checks_run' })
    await until(() => asked.size === 2)
    adapter.emit('r1', { type: 'extension_cancelled', callId: 'given-up' })
    await until(() => adapter.answers.length === 1)
    expect(adapter.answers).toEqual([{ run: 'r1', callId: 'given-up', ok: false, text: 'stopped' }])
    expect(asked.get('waited')?.aborted).toBe(false)
    // One already answered has nothing left to stop.
    adapter.emit('r1', { type: 'extension_call', callId: 'kept', tool: 'checks_run' })
    await until(() => adapter.answers.length === 2)
    adapter.emit('r1', { type: 'extension_cancelled', callId: 'kept' })
    expect(asked.get('kept')?.aborted).toBe(false)
  })

  it('steering reaches the agent', async () => {
    const { log, adapter, supervisor } = await setup('bypass')
    close = () => log.close()
    await supervisor.steer('r1', 'also update the docs')
    expect(adapter.steered).toEqual([{ run: 'r1', message: 'also update the docs' }])
  })

  it('hands the adapter `now` for a steer to be read now, and nothing for a plain one', async () => {
    const { log, adapter, supervisor } = await setup('bypass')
    close = () => log.close()
    await supervisor.steer('r1', 'stop that', { now: true })
    await supervisor.steer('r1', 'and then this')
    expect(adapter.steered).toEqual([
      { run: 'r1', message: 'stop that', now: true },
      { run: 'r1', message: 'and then this' },
    ])
  })

  it('hands the adapter a hurry, and refuses in words where its harness holds nothing back', async () => {
    const { log, adapter, supervisor } = await setup('bypass')
    close = () => log.close()
    await supervisor.hurry('r1')
    expect(adapter.hurried).toEqual(['r1'])
    expect(adapter.steered).toEqual([])
    Object.defineProperty(adapter, 'hurry', { value: undefined })
    await expect(supervisor.hurry('r1')).rejects.toThrow(/nothing back to hurry/)
  })

  // Scenarios the build plan named and nobody had written. Each is a thing
  // that happens to real agents, and each used to be answered by hoping.

  describe('when things go wrong', () => {
    it('holds a second request while the first is still waiting', async () => {
      const { log, adapter, supervisor } = await setup('policy')
      close = () => log.close()
      adapter.askPermission(
        'r1',
        'p1',
        'bash',
        { command: 'git push --force origin main' },
        'git push --force origin main',
      )
      adapter.askPermission('r1', 'p2', 'bash', { command: 'rm -rf /etc' }, 'rm -rf /etc')
      await until(() => supervisor.pending().length === 2)

      // Answering one must not answer the other: they are separate decisions
      // about separate commands, and a yes is never transferable.
      await supervisor.decide('r1', 'p1', { allow: true })
      const left = supervisor.pending()
      expect(left.map((p) => p.requestId)).toEqual(['p2'])
      expect(adapter.decisions.map((d) => d.requestId)).toEqual(['p1'])
    })

    it('forgets what an agent was waiting on when it dies', async () => {
      const { log, adapter, supervisor } = await setup('policy')
      close = () => log.close()
      adapter.askPermission(
        'r1',
        'p1',
        'bash',
        { command: 'git push --force origin main' },
        'git push --force origin main',
      )
      await until(() => supervisor.pending().length === 1)

      // Killed from outside: nobody told us, the process simply ended.
      adapter.emit('r1', { type: 'exited', code: 137 })
      // Wait for the journal rather than the in-memory state: it is the slower
      // of the two, so seeing it means both have happened.
      await until(async () => (await logged(log, 'run_exited')).length > 0)
      // An approval for an agent that no longer exists would sit there forever
      // looking like something is waiting on you — and would keep the task
      // `blocked` against an agent that cannot act on a yes.
      expect(supervisor.pending()).toEqual([])
    })

    it('reports a run that failed rather than dropping it', async () => {
      const { log, adapter } = await setup('bypass')
      close = () => log.close()
      // A crash mid-turn: pi says what happened before going away.
      adapter.emit('r1', { type: 'failed', error: 'harness exited unexpectedly' })
      adapter.emit('r1', { type: 'exited', code: 1 })
      await until(async () => (await logged(log, 'failed')).length > 0)
      const [failure] = await logged(log, 'failed')
      expect(failure?.detail.error).toBe('harness exited unexpectedly')
    })

    it('ignores a signal it cannot make sense of', async () => {
      const { log, adapter, supervisor } = await setup('policy')
      close = () => log.close()
      // Malformed output from the agent — a version skew, a half-written line.
      // The rule is the same as for transcripts: skip it, never throw over it.
      adapter.emit('r1', { type: 'nonsense-from-the-future' } as never)
      adapter.askPermission(
        'r1',
        'p1',
        'bash',
        { command: 'git push --force origin main' },
        'git push --force origin main',
      )
      await until(() => supervisor.pending().length === 1)
      expect(supervisor.pending()).toHaveLength(1)
    })

    it('answers an approval for an agent that has gone, without throwing', async () => {
      const { log, adapter, supervisor } = await setup('policy')
      close = () => log.close()
      adapter.askPermission(
        'r1',
        'p1',
        'bash',
        { command: 'git push --force origin main' },
        'git push --force origin main',
      )
      await until(() => supervisor.pending().length === 1)
      adapter.emit('r1', { type: 'exited', code: 0 })
      await until(() => supervisor.pending().length === 0)

      // You said yes a moment after it died. That is an answer to a question
      // nobody is asking any more, not an error worth a stack trace.
      await expect(supervisor.decide('r1', 'p1', { allow: true })).rejects.toThrow(
        PermissionNotPendingError,
      )
    })
  })
})

describe('what an agent does, as the work of a model', () => {
  /** A reporter that keeps the spans it was asked for, and how they nest. */
  function timing() {
    const spans: {
      name: string
      op: string
      attributes: Record<string, unknown>
      startedAt?: number
      endedAt?: number | 'open'
      inside: string[]
    }[] = []
    const make = (work: Work): Span => {
      const kept = {
        name: work.name,
        op: work.op,
        attributes: { ...(work.attributes ?? {}) },
        ...(work.startedAt ? { startedAt: work.startedAt } : {}),
        endedAt: 'open' as number | 'open',
        inside: [] as string[],
      }
      spans.push(kept)
      return {
        about: (attributes) => Object.assign(kept.attributes, attributes),
        inside: (child) => {
          kept.inside.push(child.name)
          return make(child)
        },
        wrong: () => {},
        end: (at) => {
          kept.endedAt = at ?? Date.now()
        },
        carry: () => null,
      }
    }
    const report = {
      id: 'keeping',
      on: true,
      trouble: () => {},
      note: () => {},
      measure: () => {},
      doing: make,
      flush: async () => {},
      close: async () => {},
    } as Reporter
    return { report, spans }
  }

  it('times a turn, the tools it called and what it cost, and nothing of what was said', async () => {
    const { report, spans } = timing()
    const { log, adapter, supervisor } = await setup('bypass', report)
    // Closed here rather than left to the garbage collector: a journal handle
    // nobody closes is an error Node raises whenever it happens to collect it,
    // which reads as a flake in whichever test was running at the time.
    onTestFinished(() => log.close())
    adapter.emit('r1', { type: 'started', sessionId: null, model: 'openrouter/opus' })
    adapter.emit('r1', { type: 'turn_started', at: 1_000 })
    adapter.emit('r1', {
      type: 'tool_call',
      callId: 'c1',
      tool: 'bash',
      input: { command: 'pnpm test' },
      at: 1_100,
    })
    adapter.emit('r1', {
      type: 'tool_result',
      callId: 'c1',
      ok: true,
      summary: 'tests passed',
      at: 1_400,
    })
    adapter.emit('r1', {
      type: 'usage',
      model: 'openrouter/opus',
      input: 900,
      output: 120,
      cacheRead: 40,
      cacheWrite: 0,
      tokens: 1_060,
      usd: 0.31,
    })
    adapter.emit('r1', { type: 'turn_done', status: 'ok', at: 2_000 })
    await until(() => spans.every((span) => span.endedAt !== 'open'))

    const turn = spans.find((span) => span.op === 'gen_ai.invoke_agent')
    expect(turn).toMatchObject({
      name: 'invoke_agent app/refunds',
      startedAt: 1_000,
      endedAt: 2_000,
      inside: ['execute_tool bash'],
    })
    expect(turn?.attributes).toMatchObject({
      'gen_ai.operation.name': 'invoke_agent',
      'gen_ai.agent.name': 'app/refunds',
      'gen_ai.request.model': 'openrouter/opus',
      'gen_ai.usage.input_tokens': 900,
      'gen_ai.usage.output_tokens': 120,
      'gen_ai.usage.total_tokens': 1_060,
      'gen_ai.usage.input_tokens.cached': 40,
      'gen_ai.cost.total_tokens': 0.31,
      'tade.project': 'app',
      'tade.harness': 'fake',
    })
    const tool = spans.find((span) => span.op === 'gen_ai.execute_tool')
    expect(tool).toMatchObject({ name: 'execute_tool bash', startedAt: 1_100, endedAt: 1_400 })
    // What the agent was asked, what it answered and what a tool was given are
    // not the shape of the work, and are nowhere in it.
    expect(JSON.stringify(spans)).not.toContain('pnpm test')
    expect(JSON.stringify(spans)).not.toContain('tests passed')
    expect(JSON.stringify(spans)).not.toContain('fix the refund flow')
    await supervisor.shutdown()
  })

  it('ends a turn its agent never finished, when the agent is gone', async () => {
    const { report, spans } = timing()
    const { log, adapter, supervisor } = await setup('bypass', report)
    onTestFinished(() => log.close())
    adapter.emit('r1', { type: 'turn_started', at: 1_000 })
    adapter.emit('r1', { type: 'tool_call', callId: 'c1', tool: 'bash', input: {}, at: 1_100 })
    adapter.emit('r1', { type: 'exited', code: 1 })
    await until(() => spans.length === 2 && spans.every((span) => span.endedAt !== 'open'))
    expect(spans.map((span) => span.op)).toEqual(['gen_ai.invoke_agent', 'gen_ai.execute_tool'])
    await supervisor.shutdown()
  })
})

describe('what a tool was called with, kept small', () => {
  it('keeps a list of objects as their own small shapes, never [object Object]', () => {
    const input = {
      questions: [{ question: 'Which?', multiSelect: false, options: [{ label: 'A' }] }],
    }
    expect(clipped(input)).toEqual(input)
    expect(aboutToolCall(input)).not.toContain('[object Object]')
  })

  it('stops a couple of levels down', () => {
    expect(clipped({ a: [{ b: [{ c: [{ d: 1 }] }] }] })).toEqual({ a: [{ b: [{ c: ['…'] }] }] })
    expect(clipped({ a: [[1, 2]] })).toEqual({ a: ['…'] })
  })
})
