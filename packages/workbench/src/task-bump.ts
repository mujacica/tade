import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { Config, TadeEvent, TaskSize } from '@tade/core'
import { type Retune, type Retuned, WorkerRefusedError } from '@tade/harnesses-core'
import { parse as parseYaml } from 'yaml'
import {
  activeTime,
  type BumpEvidence,
  completedTimes,
  failedCorrection,
  jevCircles,
  jevConfirmed,
  nextSize,
  noProgress,
  overTime,
  repeatedFailure,
  sameCheck,
} from './bump-detectors.ts'
import type { TurnEnd } from './doing.ts'
import type { EventStore } from './events.ts'
import { aloneOn, rewriteTaskFile, taskFilePath } from './tasks.ts'

export interface SavedMove {
  operation: string
  from: TaskSize
  to: TaskSize
  state: 'pending' | 'applied' | 'undone' | 'undo-pending'
  sessionId: string
  account: string | null
  before: string
  beforeThinking: string | null
  model: string
  thinking: string | null
  evidence: BumpEvidence
  undo?: { operation: string; why: string }
}

export type BumpRequest = { task: string; action: 'bump' | 'undo'; reason: string }
export type BumpResult = { state: 'held' | 'applied' | 'undone'; reason: string; size?: TaskSize }

export interface LiveBump {
  start: number
  sessionId: string
  model: string
  thinking: string | null
  retuneOperation?: string
  account: string | null
  move(change: Retune): Promise<Retuned>
}
export interface Dest {
  provider: string
  id: string
  thinking: string | null
}
interface BumpDeps {
  home: string
  log: EventStore
  config(): Config
  observes?(task: string): boolean
  live(task: string): LiveBump | null
  ends(task: string): readonly TurnEnd[]
  stopReason(task: string, lines: readonly TadeEvent[]): string | null
  destination(
    task: string,
    live: LiveBump,
    from: TaskSize,
    to: TaskSize,
    saved?: SavedMove,
  ): Promise<Dest>
}

export const BUMP_WAKES = [
  'turn_done',
  'tool_call',
  'check_ran',
  'watch_found',
  'jev_confirmed',
  'run_started',
] as const
export const BUMP_EVENTS = [
  ...BUMP_WAKES,
  'commit_seen',
  'message_delivered',
  'message_sent',
  'person_answered',
  'turn_started',
  'harness_fault',
  'failed',
  'permission_denied',
  'question_asked',
  'question_answered',
  'task_done',
  'task_bumped',
  'run_exited',
] as const

/** One act at a time per task. The journal wakes it; there is no periodic scan. */
export class TaskBumps {
  private readonly d: BumpDeps
  private readonly due = new Map<string, Promise<unknown>>()
  private readonly again = new Set<string>()
  private readonly manual = new Set<Promise<BumpResult>>()
  private closed = false
  private history: { at: number; lines: Promise<TadeEvent[]> } | null = null
  private readonly evidence = new Map<string, TadeEvent[]>()
  private readonly recorded = new Map<string, string>()
  constructor(deps: BumpDeps) {
    this.d = deps
  }

  wake(event: TadeEvent): void {
    if (this.closed || !this.d.config().workers.bump.enabled) return
    const task = event.task
    if (!task || (event.type === 'watch_found' && event.detail.watch !== 'jev.circles')) return
    if (event.type === 'run_exited' || event.type === 'task_done') {
      this.evidence.delete(task)
      this.recorded.delete(task)
      return
    }
    if (this.d.observes?.(task) === false) return
    if (event.type === 'tool_call' && event.detail.caller !== 'agent') return
    const recent = event.type === 'run_started' ? [] : (this.evidence.get(task) ?? [])
    recent.push(event)
    if (recent.length > 600) recent.splice(1, 1) // keep the start alongside the newest evidence
    this.evidence.set(task, recent)
    if ((BUMP_WAKES as readonly string[]).includes(event.type)) this.consider(task)
  }

  consider(task: string): void {
    if (this.closed || !this.d.config().workers.bump.enabled || !this.d.live(task)) return
    if (this.due.has(task)) {
      this.again.add(task)
      return
    }
    const work = (async () => {
      do {
        this.again.delete(task)
        await this.alone(task, () => this.apply(task))
      } while (!this.closed && this.again.has(task))
    })()
      .catch((err: unknown) =>
        this.d.log.append({
          type: 'warning',
          task,
          detail: { message: `could not evaluate a task size change: ${words(err)}` },
        }),
      )
      .finally(() => this.due.delete(task))
    this.due.set(task, work)
  }

  async close(): Promise<void> {
    this.closed = true
    await Promise.allSettled([...this.due.values(), ...this.manual])
  }

  change(req: BumpRequest): Promise<BumpResult> {
    if (!req.reason.trim()) throw new Error('say why the task should change size')
    const move = this.alone(req.task, async () => {
      const result = await this.apply(req.task, req)
      if (!result) throw new Error('this task has no size change to make')
      return result
    }).finally(() => this.manual.delete(move))
    this.manual.add(move)
    return move
  }

  lock(task: string): string {
    return `${this.d.home}#route:${task}`
  }

  private alone<T>(task: string, apply: () => Promise<T>): Promise<T> {
    return aloneOn(this.lock(task), () => aloneOn(`${this.d.home}#agent:${task}`, apply))
  }

  private async apply(task: string, request?: BumpRequest): Promise<BumpResult | null> {
    const d = this.d
    const path = taskFilePath(d.home, task)
    const raw = await readFile(path, 'utf8').catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') throw err
      return null
    })
    if (!raw || this.closed) return null
    const file = parseYaml(raw) as {
      size?: TaskSize
      bump?: SavedMove
      bump_hold?: { reason: string }
      parked?: boolean
    }
    const saved = file.bump
    const undo = request?.action === 'undo'
    const configuration = d.config()
    const config = configuration.workers.bump
    if (!config.enabled && !undo && !saved) {
      if (request) throw new Error('task size bumps are off')
      return null
    }
    const size = file.size
    if (!size || !['small', 'medium', 'large'].includes(size)) {
      if (request) throw new Error('choose a task size before asking for a bump')
      return null
    }
    let live = d.live(task)
    if (!live && !request) return null
    const pending = saved?.state === 'pending' || saved?.state === 'undo-pending'
    if (saved && !pending && !request && this.recorded.has(task)) return null
    const lines = request
      ? await d.log.read({ task, types: BUMP_EVENTS, limit: 600 })
      : [...(this.evidence.get(task) ?? [])]
    if (
      saved &&
      pending &&
      live &&
      live.sessionId === saved.sessionId &&
      live.account === saved.account
    ) {
      // Lost acknowledgement after the host committed: ask what the same
      // conversation is on. Never resend a request whose outcome was unknown.
      const back = saved.state === 'undo-pending'
      if (
        live.retuneOperation === (back ? saved.undo?.operation : saved.operation) &&
        live.model === (back ? saved.before : saved.model) &&
        (live.thinking === (back ? saved.beforeThinking : saved.thinking) ||
          (!back && saved.thinking === null))
      ) {
        await this.settle(
          path,
          task,
          { ...saved, ...(back ? {} : { thinking: live.thinking }) },
          back,
        )
        return {
          state: back ? 'undone' : 'applied',
          reason: 'reconciled with the same conversation',
          size: back ? saved.from : saved.to,
        }
      }
    }
    if (saved && !pending) await this.record(task, saved)
    if (!config.enabled && !undo && !pending) {
      if (request) throw new Error('task size bumps are off')
      return null
    }
    if (saved && !undo && !pending) {
      if (request) throw new Error('this task has already used its one size bump')
      return null
    }
    if (undo && saved?.state !== 'applied' && !pending)
      throw new Error('this task has no applied size bump to undo')
    const to = undo ? saved?.from : nextSize(size)
    if (!to) {
      if (request) throw new Error('large is the last task size')
      return null
    }
    const start = lines.findLast((line) => line.type === 'run_started')
    const commit = lines.findLast((line) => line.type === 'commit_seen')
    const after = Math.max(start?.seq ?? 0, commit?.seq ?? 0)
    const recent = lines.filter((line) => line.seq > after)
    const since = Date.parse(
      (commit && commit.seq > (start?.seq ?? 0) ? commit.ts : start?.ts) ?? lines[0]?.ts ?? '',
    )
    const now = Date.now()
    let evidence: BumpEvidence | null = request
      ? {
          detector: 'manual',
          why: request.reason.trim().replace(/\s+/g, ' ').slice(0, 300),
          refs: [],
        }
      : null
    if (!evidence && pending) evidence = saved.evidence
    if (!evidence && recent.length) {
      evidence =
        (config.failed_correction && failedCorrection(recent, now, config)) ||
        (config.repeated_failure && repeatedFailure(recent, now, config)) ||
        (config.same_check && sameCheck(recent, since, task, config)) ||
        (config.jev_confirmed && jevConfirmed(recent)) ||
        (config.no_progress && noProgress(d.ends(task), since, config)) ||
        null
      if (!evidence && config.over_time && recent.some((line) => line.type === 'turn_done')) {
        const worked = activeTime(lines)
        // A young task cannot meaningfully be an outlier. Do not read machine
        // history on routine turn ends. The cache is filled only by an event.
        if (worked >= config.median_min_minutes * 60_000) {
          if (!this.history || now - this.history.at > 10 * 60_000) {
            this.history = {
              at: now,
              lines: d.log.read({
                types: [
                  'run_started',
                  'run_exited',
                  'turn_started',
                  'turn_done',
                  'task_done',
                  'task_bumped',
                ],
                limit: 12_000,
              }),
            }
          }
          evidence = overTime(worked, completedTimes(await this.history.lines, size), config)
        }
      }
      evidence ??= config.jev_circles ? jevCircles(recent, task) : null
    }
    if (!evidence) return null
    const hold = async (reason: string): Promise<BumpResult> => {
      let changed = false
      await this.save(path, (current) => {
        if (current.bump_hold?.reason === reason) return
        current.bump_hold = { reason }
        changed = true
      })
      if (changed)
        await d.log.append({
          type: 'task_bump_held',
          task,
          detail: { from: size, to, detector: evidence.detector, refs: evidence.refs, reason },
        })
      return { state: 'held', reason, size }
    }
    if (pending)
      return hold(
        'the last size change was not acknowledged; waiting to verify the same conversation',
      )
    if (file.parked || lines.some((line) => line.type === 'task_done'))
      return request ? hold('the task is parked or finished') : null
    const gate = d.stopReason(task, lines)
    if (gate) return request ? hold(gate) : null
    if (evidence.detector === 'jev_circles') return hold(evidence.why)
    live = d.live(task)
    if (!live) return request ? hold('wait for the running agent to reach an idle boundary') : null
    const proposed = live
    const attempt = await d
      .destination(task, proposed, size, to, undo ? saved : undefined)
      .catch((err: unknown) => words(err))
    if (typeof attempt === 'string') return hold(attempt)
    const operation = randomUUID()
    const model = `${attempt.provider}/${attempt.id}`
    const marker: SavedMove =
      undo && saved
        ? { ...saved, state: 'undo-pending', undo: { operation, why: evidence.why } }
        : {
            operation,
            state: 'pending',
            from: size,
            to,
            sessionId: proposed.sessionId,
            account: proposed.account,
            before: proposed.model,
            beforeThinking: proposed.thinking,
            model,
            thinking: attempt.thinking,
            evidence,
          }
    await this.save(path, (current) => {
      if (current.size !== size || current.parked || current.bump?.state !== saved?.state)
        throw new Error('the task changed before the size change')
      current.bump = marker
    })
    const clear = () =>
      this.save(path, (current) => {
        if (saved) current.bump = saved
        else delete current.bump
      })
    const latest = await d.log.read({ task, types: BUMP_EVENTS, since: lines.at(-1)?.seq ?? 0 })
    const current = d.live(task)
    if (
      this.closed ||
      configuration !== d.config() ||
      !current ||
      current.start !== proposed.start ||
      current.model !== proposed.model ||
      current.thinking !== proposed.thinking ||
      d.stopReason(task, [...lines, ...latest]) ||
      latest.some((one) =>
        [
          'task_done',
          'commit_seen',
          'run_started',
          'message_sent',
          'message_delivered',
          'person_answered',
          'jev_confirmed',
          'turn_started',
          'check_ran',
        ].includes(one.type),
      )
    ) {
      await clear()
      return request ? hold('the agent or its evidence changed before the size change') : null
    }
    try {
      const ack = await current.move({
        operation,
        deadline: Date.now() + 18_000,
        sessionId: proposed.sessionId,
        from: proposed.model,
        fromThinking: proposed.thinking,
        ...attempt,
        note: `You were moved to ${model} because ${request ? 'the orchestrator requested a size change' : evidence.why}. Same task, scope and approvals.`,
      })
      if (
        ack.operation !== operation ||
        ack.sessionId !== proposed.sessionId ||
        ack.model !== model ||
        (attempt.thinking !== null && ack.thinking !== attempt.thinking)
      ) {
        return hold('the host acknowledged a different configuration; the size was not changed')
      }
      if (!undo) marker.thinking = ack.thinking
    } catch (err) {
      if (err instanceof WorkerRefusedError) await clear()
      return hold(words(err))
    }
    await this.settle(path, task, marker, undo)
    return { state: undo ? 'undone' : 'applied', reason: evidence.why, size: to }
  }

  private save(
    path: string,
    change: (file: {
      size?: TaskSize
      initial_size?: TaskSize
      bump?: SavedMove
      bump_hold?: { reason: string }
      parked?: boolean
    }) => void,
  ): Promise<void> {
    return aloneOn(path, async () => {
      const file = parseYaml(await readFile(path, 'utf8'))
      change(file)
      await rewriteTaskFile(path, file)
    })
  }

  private async settle(path: string, task: string, move: SavedMove, back: boolean): Promise<void> {
    const settled: SavedMove = { ...move, state: back ? 'undone' : 'applied' }
    await this.save(path, (file) => {
      file.initial_size ??= move.from
      file.size = back ? move.from : move.to
      file.bump = settled
      delete file.bump_hold
    })
    await this.record(task, settled)
  }

  private async record(task: string, move: SavedMove): Promise<void> {
    const back = move.state === 'undone'
    const operation = back ? move.undo?.operation : move.operation
    if (!operation || this.recorded.get(task) === operation) return
    const lines = await this.d.log.read({ task, types: ['task_bumped'] })
    if (lines.some((line) => line.detail.operation === operation)) {
      this.recorded.set(task, operation)
      return
    }
    await this.d.log.append({
      type: 'task_bumped',
      task,
      detail: {
        operation,
        from: back ? move.to : move.from,
        to: back ? move.from : move.to,
        reason: back ? move.undo?.why : move.evidence.why,
        detector: back ? 'manual' : move.evidence.detector,
        refs: back ? [] : move.evidence.refs,
        ...(!back && move.evidence.counts ? { counts: move.evidence.counts } : {}),
        by: back || move.evidence.detector === 'manual' ? 'orchestrator' : 'policy',
        from_model: back ? move.model : move.before,
        model: back ? move.before : move.model,
        thinking: back ? move.beforeThinking : move.thinking,
        account: move.account,
        undo: back,
      },
    })
    this.recorded.set(task, operation)
  }
}

function words(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
