import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type HeadMove, taskDir } from '@tade/core'
import type { WorkerSpec } from '@tade/harnesses-core'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { EventLog } from '../src/events.ts'
import { heldMovePath } from '../src/held-moves.ts'
import { Workbench } from '../src/workbench.ts'
import { WorkerSupervisor } from '../src/workers.ts'
import { FakeAdapter, logged, until, WORKTREE } from './workers-harness.ts'

// A push moved a checkout, and every agent in it was woken to be told: a whole
// turn each, to say it had nothing to do. Told at once only in a turn; held
// for any other, and put above the next thing it is told.

const TASK = 'app/refunds'
const [A, B, C] = ['a', 'b', 'c'].map((one) => one.repeat(40)) as [string, string, string]
const first: HeadMove = { branch: 'main', was: A, now: B, files: ['one.ts', 'both.ts'] }
const second: HeadMove = { branch: 'main', was: B, now: C, files: ['both.ts', 'two.ts'] }

const closing: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const one of closing.splice(0).reverse()) await one()
})

/** An adapter whose next steer can be made to wait, or to fail. */
class Steered extends FakeAdapter {
  readonly asides: string[] = []
  before: (() => Promise<void>) | null = null
  override async steer(run: string, message: string, opts?: { now?: boolean; aside?: boolean }) {
    const before = this.before
    this.before = null
    await before?.()
    if (opts?.aside) this.asides.push(message)
    this.steered.push({ run, message })
  }
}

async function agent(home = tmp('tade-held-')) {
  mkdirSync(taskDir(home, TASK), { recursive: true })
  const log = await EventLog.open({ path: join(tmp('tade-held-log-'), 'events.jsonl') })
  const adapter = new Steered()
  const supervisor = new WorkerSupervisor({ home, adapter, log, approvals: { mode: 'bypass' } })
  closing.push(async () => {
    await supervisor.detach()
    await log.close()
  })
  await supervisor.start({ run: 'r1', task: TASK, cwd: WORKTREE, prompt: 'fix it' })
  const works = async (yes: boolean) => {
    adapter.emit('r1', yes ? { type: 'turn_started' } : { type: 'idle' })
    await until(() => supervisor.turnOf('r1') === (yes ? 'running' : 'idle'))
  }
  const moved = (move: HeadMove) => supervisor.checkoutMoved(TASK, 'r1', move)
  const said = () => adapter.steered.map((one) => one.message)
  return { home, log, adapter, supervisor, works, moved, said }
}

describe('a checkout that moved under an agent', () => {
  it('is said at once to one in a turn, and nothing is held', async () => {
    const one = await agent()
    await one.works(true)
    expect(await one.moved(first)).toBe('told')
    expect(one.adapter.asides).toHaveLength(1)
    expect(one.said()[0]).toContain('HEAD moved from aaaaaaa to bbbbbbb')
    expect(existsSync(heldMovePath(one.home, TASK))).toBe(false)
    await one.supervisor.steer('r1', 'carry on')
    expect(one.said()[1]).toBe('carry on')
  })

  it('wakes no idle agent, and goes above the next thing it is told, once', async () => {
    const one = await agent()
    await one.works(false)
    expect(await one.moved(first)).toBe('later')
    expect(one.said()).toEqual([])
    await one.supervisor.steer('r1', 'fix the totals')
    expect(one.said()[0]).toMatch(/HEAD moved from aaaaaaa to bbbbbbb[\s\S]*\n\nfix the totals$/)
    await one.supervisor.steer('r1', 'and the tax')
    expect(one.said()[1]).toBe('and the tax')
    // Written down as it was said, with what Tade put above it beside.
    const [sent] = await logged(one.log, 'message_sent')
    expect(sent?.detail.said).toBe('fix the totals')
    expect(sent?.detail.above).toContain('HEAD moved')
    expect(existsSync(heldMovePath(one.home, TASK))).toBe(false)
  })

  it('is one note for two moves: first HEAD to last, each file once', async () => {
    const one = await agent()
    await one.works(false)
    await one.moved(first)
    await one.moved(second)
    await one.supervisor.prompt('r1', 'go on')
    const words = one.adapter.prompted[0]?.message ?? ''
    expect(words).toContain('HEAD moved from aaaaaaa to ccccccc')
    expect(words).toContain('one.ts, both.ts, two.ts')
    expect(words.match(/HEAD moved/g)).toHaveLength(1)
  })

  it('never answers a question: one waiting on it hears with the answer', async () => {
    const one = await agent()
    await one.works(true)
    one.adapter.emit('r1', {
      type: 'tool_call',
      callId: 'q',
      tool: 'tade_ask',
      input: {},
      asks: 'A or B?',
    })
    await until(() => one.supervisor.upInLaneOf('r1') !== null)
    expect(await one.moved(first)).toBe('later')
    expect(one.said()).toEqual([])
    await one.supervisor.steer('r1', 'B')
    expect(one.said()).toHaveLength(1)
    expect(one.said()[0]).toMatch(/HEAD moved[\s\S]*\n\nB$/)
  })

  it('is said in a turn that something else started, as words typed in its pane do', async () => {
    const one = await agent()
    await one.works(false)
    await one.moved(first)
    await one.works(true)
    await until(() => one.said().length === 1)
    expect(one.adapter.asides[0]).toContain('HEAD moved')
  })

  it('is said once, never dropped, where a turn starts as it is being held', async () => {
    const one = await agent()
    await one.works(false)
    const moving = one.moved(first)
    one.adapter.emit('r1', { type: 'turn_started' })
    await moving
    await until(() => one.said().length > 0)
    await one.supervisor.steer('r1', 'next')
    expect(one.said().filter((words) => words.includes('HEAD moved'))).toHaveLength(1)
  })

  it('is held again where it could not be said, joined to what moved meanwhile', async () => {
    const one = await agent()
    await one.works(false)
    await one.moved(first)
    one.adapter.before = async () => {
      await one.moved(second)
      throw new Error('the lane is gone')
    }
    await expect(one.supervisor.steer('r1', 'fix it')).rejects.toThrow('the lane is gone')
    await one.supervisor.steer('r1', 'fix it')
    expect(one.said()[0]).toContain('HEAD moved from aaaaaaa to ccccccc')
  })

  it('rejects with the send error first when the held move cannot be put back', async () => {
    const one = await agent()
    await one.works(false)
    await one.moved(first)
    const sent = new Error('the lane is gone')
    one.adapter.before = async () => {
      // A directory where the temporary file goes makes putting the move back fail.
      mkdirSync(`${heldMovePath(one.home, TASK)}.tmp`)
      throw sent
    }
    const failure = await one.supervisor.steer('r1', 'fix it').then(
      () => null,
      (err: unknown) => err,
    )
    expect(failure).toBeInstanceOf(AggregateError)
    if (!(failure instanceof AggregateError)) throw new Error('expected both errors')
    expect(failure.errors).toHaveLength(2)
    expect(failure.errors[0]).toBe(sent)
    expect(failure.errors[1]).toBeInstanceOf(Error)
    expect(failure.message).toBe(
      `${String(sent)}; and the checkout move could not be held again: ${String(failure.errors[1])}`,
    )
  })

  it('outlives Tade closing, and a stopped agent hears as it is started again', async () => {
    const before = await agent()
    await before.works(false)
    await before.moved(first)
    await before.supervisor.detach()
    const after = await agent(before.home)
    await after.supervisor.stop('r1')
    expect(await after.moved(second)).toBe('later')
    const silent = await after.supervisor.opening(TASK, '', true)
    expect(silent.prompt).toBe('')
    const failed = await after.supervisor.opening(TASK, 'carry on', true)
    await failed.unsent()
    const { prompt } = await after.supervisor.opening(TASK, 'carry on', true)
    expect(prompt).toMatch(/HEAD moved from aaaaaaa to ccccccc[\s\S]*\n\ncarry on$/)
    expect((await after.supervisor.opening(TASK, 'again', true)).prompt).toBe('again')
  })

  it('is let go of by a new conversation, which has read nothing out of date', async () => {
    const one = await agent()
    await one.works(false)
    await one.moved(first)
    expect((await one.supervisor.opening(TASK, 'start', false)).prompt).toBe('start')
    expect(existsSync(heldMovePath(one.home, TASK))).toBe(false)
  })

  it('holds nothing for a file it cannot read, or a task whose folder is gone', async () => {
    const one = await agent()
    writeFileSync(heldMovePath(one.home, TASK), '{"half":')
    await one.supervisor.steer('r1', 'hello')
    expect(one.said()).toEqual(['hello'])
    expect(await one.supervisor.checkoutMoved('app/gone', 'r9', first)).toBe('later')
    expect(existsSync(taskDir(one.home, 'app/gone'))).toBe(false)
  })
})

describe('a workbench whose checkout moved', () => {
  it('starts a stopped agent again under what was held, and lets go of it with its task', async () => {
    const repo = mkrepo()
    const home = tmp('tade-held-home-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  harbor:\n    root: ${repo.root}\n`)
    /** A harness whose conversation is kept, in a lane that stays up. */
    class Kept extends Steered {
      kept = false
      readonly openings: string[] = []
      override launchSpec(spec: WorkerSpec) {
        this.openings.push(spec.prompt)
        return {
          command: process.execPath,
          args: ['-e', 'setInterval(() => {}, 60_000)'],
          env: {},
        }
      }
      override async hasConversation() {
        return this.kept as false
      }
    }
    const adapter = new Kept()
    const client = await Workbench.open({
      home,
      harnessHome: tmp('tade-held-own-'),
      harnesses: { durable: () => adapter },
    })
    closing.push(() => client.close())
    const task = await client.createTask({ project: 'harbor', slug: 'berths', intent: 'do it' })
    // Nobody to tell yet: an agent that starts later reads the tree as it is then.
    await expect(client.checkoutMoved(task.id, first)).rejects.toThrow('no agent has worked on')
    await client.startAgent({ task: task.id, cwd: task.worktree, prompt: 'do it' })
    closing.push(() => client.stopAgent(task.id).catch(() => {}))
    expect(await client.checkoutMoved(task.id, first)).toBe('later')
    await client.stopAgent(task.id)
    adapter.kept = true
    await client.startAgent({ task: task.id, cwd: task.worktree, prompt: 'now the quay' })
    expect(adapter.openings.at(-1)).toMatch(/HEAD moved[\s\S]*\n\nnow the quay$/)
    expect(await client.checkoutMoved(task.id, second)).toBe('later')
    expect(existsSync(heldMovePath(home, task.id))).toBe(true)
    await client.stopAgent(task.id)
    await client.removeTask({
      root: repo.root,
      worktree: task.worktree,
      branch: task.branch,
      task: task.id,
      force: true,
    })
    expect(existsSync(heldMovePath(home, task.id))).toBe(false)
  })
})
