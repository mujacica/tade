import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { LaneId, TadeEvent, TaskId } from '@tade/core'
import type { WorkerAdapter, WorkerSpec } from '@tade/harnesses-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  durableConversation,
  durableLaunchOf,
  durableStoreOf,
} from '../../../test/fixtures/durable.ts'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { wasTold } from '../src/accounts.ts'
import type { HarnessOptions } from '../src/harnesses.ts'
import { Workbench } from '../src/workbench.ts'
import { FakeAdapter } from './workers-harness.ts'

// An agent comes back to its own conversation, whichever account new agents run
// as by now.
//
// One agent reopened on an account that had never heard of it opened a new empty
// session under its own id: no prompt, no history, and nothing to say anything
// was wrong. A window that lost a lane's record by a failed save did that.
//
// Which sign-in keeps a conversation, carrying it to another and refusing to open
// an empty one are the workbench's rules over any harness with accounts. A Pi
// Durable conversation is the task's own store, kept whichever account it runs as,
// so those rules are held here over a harness that keeps one per sign-in — as
// Claude Code and Codex did — and what Pi Durable itself does over the real one.

/** Where each sign-in keeps each task's conversation: `''` for the harness's own. */
type Kept = Map<string, Set<string>>

/**
 * A harness with sign-ins of its own, each keeping its own conversations: a real
 * lane that stays up, a conversation kept on the sign-in that was told something,
 * carried by copying it to another. Every launch is written down.
 */
class PerSignIn extends FakeAdapter {
  override readonly capabilities = {
    ...new FakeAdapter().capabilities,
    accounts: true,
    resume: true,
  }
  /** Whose sign-in this is: `''` for the harness's own. */
  readonly whose: string
  private readonly kept: Kept
  private readonly launched: Launched[]

  constructor(opts: HarnessOptions, kept: Kept, launched: Launched[]) {
    super()
    this.whose = opts.account?.name ?? ''
    this.kept = kept
    this.launched = launched
  }

  override launchSpec(spec: WorkerSpec) {
    const told = spec.prompt !== ''
    this.launched.push({ signIn: this.whose, task: spec.task, told })
    if (told) this.keep(spec.task, this.whose)
    return {
      command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 60_000)', spec.run],
      env: {},
    }
  }

  override async hasConversation(task?: string): Promise<boolean> {
    return this.kept.get(task ?? '')?.has(this.whose) ?? false
  }

  override async carryConversation(task?: string, _cwd?: string, to?: WorkerAdapter) {
    if (!(await this.hasConversation(task))) return false
    this.keep(task ?? '', (to as unknown as PerSignIn).whose)
    return true
  }

  private keep(task: string, signIn: string): void {
    const on = this.kept.get(task) ?? new Set<string>()
    on.add(signIn)
    this.kept.set(task, on)
  }
}

/** A launch, as the harness was asked for it: on whose sign-in, for which task, told something. */
interface Launched {
  signIn: string
  task: string
  told: boolean
}

describe('reopening an agent after new agents moved to another account', () => {
  let home: string
  let own: string
  let client: Workbench
  let repo: ReturnType<typeof mkrepo>
  let kept: Kept
  let launched: Launched[]

  const open = async () => {
    client = await Workbench.open({
      home,
      version: '9.9.9',
      harnessHome: own,
      harnesses: { durable: (opts) => new PerSignIn(opts, kept, launched) },
    })
  }

  /** The next window, whose `lanes.json` has lost what it knew about this agent. */
  const anotherWindow = async (
    task: string,
    change: (lane: Record<string, unknown>) => unknown,
  ) => {
    await client.close()
    const path = join(home, 'lanes.json')
    const file = JSON.parse(readFileSync(path, 'utf8')) as { lanes: Record<string, unknown>[] }
    file.lanes = file.lanes.flatMap((lane) => {
      if (lane.id !== `${task}/agent`) return [lane]
      const kept = change(lane)
      return kept ? [kept as Record<string, unknown>] : []
    })
    writeFileSync(path, JSON.stringify(file))
    await open()
  }

  const lastRun = async (task: string): Promise<TadeEvent | undefined> =>
    (await client.events({ types: ['run_started'], task })).at(-1)

  beforeEach(async () => {
    repo = mkrepo()
    home = tmp('tade-reopen-')
    own = tmp('tade-reopen-own-')
    kept = new Map()
    launched = []
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    await open()
  })

  afterEach(async () => {
    for (const lane of client.lanes() ?? []) await client.stopAgent(lane.task).catch(() => {})
    await client.close().catch(() => {})
  })

  describe('in a harness that keeps a conversation on the sign-in it ran as', () => {
    /** An agent that ran on the own sign-in, stopped, and has its conversation there. */
    const ranOnOwnSignIn = async () => {
      await client.addAccount({ name: 'personal', harness: 'durable' })
      const task = await client.createTask({ project: 'app', slug: 'ran', intent: 'fix it' })
      await client.startAgent({ task: task.id, cwd: task.worktree, prompt: 'its first prompt' })
      await client.stopAgent(task.id)
      await client.useAccount('durable', 'personal')
      return { task }
    }

    it('goes back to the sign-in that keeps it when the lane’s record is gone', async () => {
      const { task } = await ranOnOwnSignIn()
      await anotherWindow(task.id, () => null)
      await client.reopenAgent({ task: task.id, cwd: task.worktree })
      expect((await lastRun(task.id))?.detail.account).toBeNull()
      expect(launched.at(-1)).toEqual({ signIn: '', task: task.id, told: false })
    }, 60_000)

    it('goes back to the sign-in that keeps it when the lane’s record names another', async () => {
      const { task } = await ranOnOwnSignIn()
      // What a reopen onto an empty session left behind.
      await anotherWindow(task.id, (lane) => ({ ...lane, account: 'personal' }))
      expect((await client.agentHarness(task.id)).account).toBeNull()
      await client.reopenAgent({ task: task.id, cwd: task.worktree })
      expect((await lastRun(task.id))?.detail.account).toBeNull()
      expect(launched.at(-1)?.signIn).toBe('')
    }, 60_000)

    it('carries it, whatever the record says, to the account somebody moved the agent to', async () => {
      const { task } = await ranOnOwnSignIn()
      await anotherWindow(task.id, () => null)
      const moved = await client.setAgentAccount({
        task: task.id,
        worktree: task.worktree,
        account: 'personal',
      })
      expect(moved.carried).toBe(true)
      expect(kept.get(task.id)).toEqual(new Set(['', 'personal']))
      await client.reopenAgent({ task: task.id, cwd: task.worktree })
      expect((await lastRun(task.id))?.detail.account).toBe('personal')
      expect(launched.at(-1)).toEqual({ signIn: 'personal', task: task.id, told: false })
    }, 60_000)

    it('carries it at the reopen where the move could not', async () => {
      const { task } = await ranOnOwnSignIn()
      // Moved by a Tade that looked for it on the wrong sign-in: chosen, not carried.
      const file = join(home, 'projects', 'app', 'tasks', 'ran', 'task.yaml')
      writeFileSync(file, `${readFileSync(file, 'utf8')}account: personal\n`)
      await client.reopenAgent({ task: task.id, cwd: task.worktree })
      expect((await lastRun(task.id))?.detail.account).toBe('personal')
      expect(kept.get(task.id)?.has('personal')).toBe(true)
      const carried = await client.events({ types: ['state_change'], task: task.id })
      expect(carried.at(-1)?.detail).toEqual({ account: 'personal', carried: true, by: 'reopen' })
    }, 60_000)

    it('says so when no sign-in keeps it, rather than opening an empty session', async () => {
      const { task } = await ranOnOwnSignIn()
      kept.delete(task.id)
      await expect(client.reopenAgent({ task: task.id, cwd: task.worktree })).rejects.toThrow(
        /was told what to do, and durable keeps no record of its conversation on any account/,
      )
      expect(client.lane(`${task.id}/agent` as LaneId)?.alive).toBe(false)
      expect(await client.events({ types: ['run_started'], task: task.id })).toHaveLength(1)
      // A prompt is a new start, which nothing here stands in the way of.
      await client.startAgent({ task: task.id, cwd: task.worktree, prompt: 'start over' })
      expect(launched.at(-1)).toMatchObject({ task: task.id, told: true })
    }, 60_000)

    it('opens an agent nothing was ever said to, which has no conversation to have lost', async () => {
      const task = await client.createTask({ project: 'app', slug: 'quiet', intent: 'not yet' })
      await client.reopenAgent({ task: task.id, cwd: task.worktree })
      expect(client.lane(`${task.id}/agent` as LaneId)?.alive).toBe(true)
    }, 60_000)
  })
})

describe('reopening a Pi Durable agent', () => {
  let home: string
  let client: Workbench
  let repo: ReturnType<typeof mkrepo>

  beforeEach(async () => {
    repo = mkrepo()
    home = tmp('tade-reopen-durable-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    client = await Workbench.open({
      home,
      version: '9.9.9',
      harnessHome: tmp('tade-reopen-durable-own-'),
    })
  })

  afterEach(async () => {
    for (const lane of client.lanes() ?? []) await client.stopAgent(lane.task).catch(() => {})
    await client.close().catch(() => {})
  })

  it('takes its conversation with it to the account somebody moved it to, the same store', async () => {
    await client.addAccount({ name: 'personal', harness: 'durable' })
    const task = await client.createTask({ project: 'app', slug: 'ran', intent: 'fix it' })
    const store = await durableConversation(home, task.id, task.worktree)
    const moved = await client.setAgentAccount({
      task: task.id,
      worktree: task.worktree,
      account: 'personal',
    })
    // Nothing to copy: the store is the task's, whichever account it runs as.
    expect(moved.carried).toBe(true)
    const back = await client.reopenAgent({ task: task.id, cwd: task.worktree })
    expect((await lastRunOf(client, task.id))?.detail.account).toBe('personal')
    expect(durableLaunchOf(back.spec.args).store).toBe(store)
    // Run as that account: its lane is handed that account's Claude Code folder.
    expect(back.spec.env?.CLAUDE_CONFIG_DIR).toBe(join(home, 'accounts', 'personal'))
  }, 60_000)

  it('says so when its store has gone', async () => {
    const task = await client.createTask({ project: 'app', slug: 'solo', intent: 'fix it' })
    await client.startAgent({ task: task.id as TaskId, cwd: task.worktree, prompt: 'look' })
    await client.stopAgent(task.id)
    // However far it got before it stopped: its store is gone either way.
    rmSync(durableStoreOf(home, task.id), { force: true })
    expect(existsSync(durableStoreOf(home, task.id))).toBe(false)
    await expect(client.reopenAgent({ task: task.id, cwd: task.worktree })).rejects.toThrow(
      /was told what to do, and durable keeps no record/,
    )
  }, 60_000)

  it('starts again as an account it was stopped on, and tells the journal it stopped', async () => {
    await client.addAccount({ name: 'personal', harness: 'durable' })
    await client.useAccount('durable', 'personal')
    const task = await client.createTask({ project: 'app', slug: 'moved', intent: 'fix it' })
    await client.startAgent({ task: task.id, cwd: task.worktree, prompt: 'its first prompt' })
    await client.stopAgent(task.id)
    expect(await client.events({ types: ['run_exited'], task: task.id })).toHaveLength(1)
    // Refused as `run already started` while the account's adapter held on to it.
    await client.startAgent({ task: task.id, cwd: task.worktree, prompt: 'again' })
    expect(client.lane(`${task.id}/agent` as LaneId)?.alive).toBe(true)
  }, 60_000)

  describe('told to carry on after the machine slept', () => {
    it('is told through the account it runs on, not its harness’s own sign-in', async () => {
      await client.addAccount({ name: 'personal', harness: 'durable' })
      await client.useAccount('durable', 'personal')
      const task = await client.createTask({ project: 'app', slug: 'slept', intent: 'fix it' })
      await client.startAgent({ task: task.id, cwd: task.worktree, prompt: 'its first prompt' })
      expect((await lastRunOf(client, task.id))?.detail.account).toBe('personal')
      const run = client.runs().find((one) => one.task === task.id)?.run
      if (!run) throw new Error('no run for the agent')
      // Only the telling is stood in for, which needs a model to answer. Its own
      // sign-in's adapter is left real, and refuses a run it does not hold, as it
      // did every agent on an account after a sleep.
      const told = vi.spyOn(client.workers.adapterOf(run), 'prompt').mockResolvedValue()
      await client.continueRun(run, 60 * 60_000)
      expect(told).toHaveBeenCalledOnce()
      expect(await client.events({ types: ['agent_continued'], task: task.id })).toHaveLength(1)
    }, 60_000)
  })
})

const lastRunOf = async (client: Workbench, task: string): Promise<TadeEvent | undefined> =>
  (await client.events({ types: ['run_started'], task })).at(-1)

describe('whether a task’s agent was ever told anything', () => {
  const event = (type: string, detail: Record<string, unknown>) => ({ type, detail }) as TadeEvent

  it('reads what it was told, in this harness and no other', () => {
    const told = event('run_started', { adapter: 'pi', told: true })
    expect(wasTold([told], 'pi')).toBe(true)
    expect(wasTold([told], 'claude-code')).toBe(false)
  })

  it('reads a turn as its run’s harness’s, for what was said after an empty start', () => {
    const empty = event('run_started', { adapter: 'pi' })
    const turn = event('turn_started', {})
    expect(wasTold([empty], 'pi')).toBe(false)
    expect(wasTold([empty, turn], 'pi')).toBe(true)
    expect(wasTold([empty, turn, event('run_started', { adapter: 'codex' })], 'codex')).toBe(false)
  })
})
