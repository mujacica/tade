import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { effectByName, type InLanePicks, taskDir, taskDocumentsDir } from '@tade/core'
import type {
  PermissionDecision,
  PlanLimits,
  RunId,
  WorkerAdapter,
  WorkerCapabilities,
  WorkerHandle,
  WorkerSignal,
  WorkerSignalListener,
  WorkerSpec,
} from '@tade/harnesses-core'
import { NO_HISTORY, NO_WORK, noHarnessSpend, WorkerRefusedError } from '@tade/harnesses-core'
import type { Reporter } from '@tade/telemetry'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { EventLog } from '../src/events.ts'
import { WorkerSupervisor, type WorkerSupervisorOptions } from '../src/workers.ts'

// The world a supervisor test runs in, and the only one: what is under test is
// the decision and bookkeeping around a worker, so the worker is fake, every
// signal is delivered on demand, and nothing here reaches a model or a network.
//
// Its own file because the tests using it outgrew one — a file over its line is
// a conversation, and the harness is the half of that conversation that is not
// about any particular behaviour.

// A scripted adapter: no agent, no model, no network. What is under test is
// the decision and bookkeeping around a worker, so the worker is fake and
// every signal is delivered on demand.

export class FakeAdapter implements WorkerAdapter {
  readonly id = 'fake'
  /** It routes, like pi: what a run was reached through is the route's to say. */
  readonly provider = null
  readonly capabilities: WorkerCapabilities = {
    permissionGate: true,
    answerInLane: 'live',
    steer: 'live',
    queue: 'live',
    abort: 'live',
    model: 'live',
    thinking: 'live',
    thinkingLevels: ['low', 'high'],
    rename: 'live',
    visibleUi: false,
    resume: false,
    resumeKeeps: true,
    continues: true,
    background: true,
    images: 'none',
    done: true,
    nativeExtensions: false,
    skills: false,
    tools: true,
    spend: { usd: 'none', tokens: false, limits: 'none' },
    accounts: false,
    mcp: false,
    headless: true,
    withoutOwnTools: true,
    commands: null,
    compact: 'idle',
    pins: false,
    scratch: false,
    work: {
      messages: true,
      calls: true,
      thinking: false,
      helpers: false,
      todo: false,
      progress: false,
      questions: false,
      parts: false,
      everyMs: 500,
    },
    why: {},
  }
  readonly decisions: Array<{ run: string; requestId: string; decision: PermissionDecision }> = []
  readonly steered: Array<{ run: string; message: string }> = []
  /** What was sent as an ordinary instruction, and how it was to arrive if busy. */
  readonly prompted: Array<{ run: string; message: string; whenBusy?: string }> = []
  readonly stopped: string[] = []
  /** What each start was given, in order: what a headless run was told. */
  readonly starts: WorkerSpec[] = []
  /** The runs compacted, in order. */
  readonly compacted: string[] = []
  /** How full the context is once compacted, which it says as a harness does; null says nothing. */
  afterCompact: number | null = 12
  /** Why the next compaction fails, as the harness would say it; null for one that works. */
  compactFails: string | null = null
  readonly answers: Array<{ run: string; callId: string; ok: boolean; text: string }> = []
  /** What was answered in a lane, in order, and why the next one is refused; null takes it. */
  readonly answeredInLane: Array<{ run: string; id: string; picks: InLanePicks }> = []
  refuseInLane: string | null = null
  private readonly listeners = new Map<string, Set<WorkerSignalListener>>()
  private readonly handles = new Map<string, WorkerHandle>()

  launchSpec(spec: WorkerSpec) {
    return { command: 'fake', args: [spec.run], env: {} }
  }

  async probe() {
    return { ok: true, version: null, problems: [] }
  }

  effectOf(tool: string) {
    return tool === 'bash' ? ('exec' as const) : effectByName(tool)
  }

  conversationKey(task: string) {
    return task
  }

  async hasConversation() {
    return false
  }

  async spent() {
    return noHarnessSpend()
  }

  async history() {
    return NO_HISTORY
  }

  async callAnswer() {
    return null
  }

  async answerInLane(run: string, id: string, picks: InLanePicks) {
    if (this.refuseInLane !== null) throw new WorkerRefusedError(this.refuseInLane)
    this.answeredInLane.push({ run, id, picks })
  }

  async work() {
    return NO_WORK
  }

  async workThreads() {
    return []
  }

  /** The tasks whose own record was taken away, in order. */
  readonly forgotten: string[] = []

  async forgetRecord(task: string) {
    this.forgotten.push(task)
    return true
  }

  async sessions() {
    return []
  }

  async scratch(): Promise<string | null> {
    return null
  }

  async carrySession() {
    return false
  }

  async models() {
    return []
  }

  async resolveModel() {
    return { ok: false as const, reason: 'the fake has no models' }
  }

  async modelOf() {
    return null
  }

  async account() {
    return { signedIn: true, who: null, plan: null, method: null, problem: null }
  }

  signIn() {
    return null
  }

  async signOut() {}

  /** What the service last told it about its plan, as `limits()` answers; null for nothing yet. */
  plan: PlanLimits | null = null

  limits() {
    return this.plan
  }

  async askLimits() {
    return null
  }

  async prepareAccount() {}

  async carryConversation() {
    return false
  }

  async forgetRuns() {
    return []
  }

  async start(spec: WorkerSpec): Promise<WorkerHandle> {
    this.starts.push(spec)
    return this.supervise(spec)
  }

  async supervise(spec: WorkerSpec): Promise<WorkerHandle> {
    const handle: WorkerHandle = {
      run: spec.run,
      task: spec.task,
      sessionId: 's1',
      startedAt: 1,
      lane: null,
    }
    this.handles.set(spec.run, handle)
    return handle
  }
  async prompt(
    run: RunId,
    message: string,
    _images?: unknown,
    opts?: { whenBusy?: 'steer' | 'queue' },
  ): Promise<void> {
    this.prompted.push({ run, message, ...(opts?.whenBusy ? { whenBusy: opts.whenBusy } : {}) })
  }
  async steer(run: RunId, message: string): Promise<void> {
    this.steered.push({ run, message })
  }
  async queue(): Promise<void> {}
  /** What is still kept for each run, given up once. */
  readonly unsent = new Map<string, { words: string; typed: boolean }[]>()
  takeUnsent(run: RunId) {
    const kept = this.unsent.get(run) ?? []
    this.unsent.delete(run)
    return kept
  }
  /** How many messages each run is owed, as its harness would say (`unread`). */
  readonly owed = new Map<string, number>()
  unread(run: RunId): number {
    return this.owed.get(run) ?? 0
  }
  async decide(run: RunId, requestId: string, decision: PermissionDecision): Promise<void> {
    this.decisions.push({ run, requestId, decision })
  }
  async answer(run: RunId, callId: string, result: { ok: boolean; text: string }): Promise<void> {
    this.answers.push({ run, callId, ...result })
  }
  async setModel(): Promise<void> {}
  async setThinking(): Promise<void> {}
  async name(): Promise<void> {}
  async abort(): Promise<void> {}
  async compact(run: RunId): Promise<void> {
    this.compacted.push(run)
    const fails = this.compactFails
    this.compactFails = null
    if (fails) throw new Error(fails)
    if (this.afterCompact !== null) {
      this.emit(run, { type: 'context', tokens: null, percent: this.afterCompact })
    }
  }
  async stop(run: RunId): Promise<void> {
    this.stopped.push(run)
    this.handles.delete(run)
  }
  onSignal(run: RunId, listener: WorkerSignalListener) {
    let set = this.listeners.get(run)
    if (!set) {
      set = new Set()
      this.listeners.set(run, set)
    }
    set.add(listener)
    return () => set.delete(listener)
  }
  async list(): Promise<WorkerHandle[]> {
    return [...this.handles.values()]
  }
  /** Letting go must be distinguishable from stopping, so it records neither. */
  async detach(): Promise<void> {}
  async shutdown(): Promise<void> {}

  /** Deliver a signal as the agent would. */
  emit(run: string, signal: Record<string, unknown>): void {
    const full = { run, at: 1, ...signal } as unknown as WorkerSignal
    for (const listener of this.listeners.get(run) ?? []) listener(full)
  }

  askPermission(run: string, requestId: string, tool: string, input: unknown, summary: string) {
    this.emit(run, { type: 'permission_request', requestId, tool, input, summary })
  }
}

export const WORKTREE = '/work/wt/app-refunds'

/**
 * Signals are handled asynchronously and `blocking` events are fsynced before
 * the append resolves, so tests wait for the condition they care about rather
 * than for a fixed delay.
 */
export async function until(
  check: () => boolean | Promise<boolean>,
  timeout = 5_000,
): Promise<void> {
  const deadline = Date.now() + timeout
  for (;;) {
    if (await check()) return
    if (Date.now() > deadline) throw new Error('timed out waiting')
    await new Promise((r) => setTimeout(r, 5))
  }
}

export const logged = (
  log: EventLog,
  type: Parameters<EventLog['read']>[0] extends never ? never : string,
) => log.read({ types: [type] as never })

export async function setup(
  mode: 'bypass' | 'policy',
  report?: Reporter,
  caution?: WorkerSupervisorOptions['caution'],
  /** Real directories, for the one thing the supervisor reads off disk: what the task produces. */
  where: { cwd: string; home?: string } = { cwd: WORKTREE },
) {
  const { cwd } = where
  const log = await EventLog.open({ path: join(tmp('tade-workers-'), 'events.jsonl') })
  const adapter = new FakeAdapter()
  const supervisor = new WorkerSupervisor({
    home: where.home ?? tmp('tade-workers-home-'),
    adapter,
    log,
    approvals: { mode },
    ...(report ? { report } : {}),
    ...(caution ? { caution } : {}),
  })
  const handle = await supervisor.start({
    run: 'r1',
    task: 'app/refunds',
    cwd,
    prompt: 'fix the refund flow',
  })
  return { log, adapter, supervisor, handle }
}

/**
 * A worktree, and the home holding a task file saying what the task produces,
 * with the document in the task's own folder unless `wrote` says otherwise — the
 * two cases the line that says a task finished has to tell apart.
 */
export function taskProducing(produces: string, wrote = true): { cwd: string; home: string } {
  const cwd = tmp('tade-produces-')
  const home = tmp('tade-produces-home-')
  const dir = taskDir(home, 'app/refunds')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'task.yaml'),
    [
      'id: app/refunds',
      'project: app',
      'intent_spoken: work out where the token gets taken twice',
      'created: 2026-09-15T09:00:00Z',
      `produces: ${produces}`,
    ].join('\n'),
  )
  if (!wrote) return { cwd, home }
  // In the project's documents folder, not the worktree: that is where the
  // agent was told to write it, and where it outlives its task.
  const kept = taskDocumentsDir(home, 'app/refunds')
  mkdirSync(join(kept, dirname(produces)), { recursive: true })
  writeFileSync(join(kept, produces), '# what I found\n')
  return { cwd, home }
}
