import { open } from 'node:fs/promises'
import type { BackgroundWork } from '@tade/core'
import { linesFrom, tailOf } from '@tade/core/file-lines'

// What a Claude Code agent has left running past its turn, read out of its own
// transcript: the `background` signal (`WorkerCapabilities.background`).
//
// An agent that ends its turn with a background command, a Monitor, a helper
// agent or a wakeup still to come is not waiting on anybody: Claude Code starts
// its next turn by itself when that work reports. Read as an ended turn and
// nothing else, ~40 agents in unsampled on 16 Dec 2026 showed "idle: waiting
// for you" while their tests ran.
//
// The transcript and not the hooks, because the end of a piece of work is a
// `<task-notification>` and no hook runs for one that arrives mid-turn: it goes
// in as a `queued_command` attachment, and only the transcript has it. Every
// shape below is one Claude Code 2.1.332 wrote (`test/outstanding.test.ts`):
//
// - started: the tool's result, `toolUseResult` — a `backgroundTaskId` (Bash,
//   asked for or moved there at its timeout), a `taskId` with a `timeoutMs`
//   (Monitor), `status: 'async_launched'` with an `agentId` (Agent), a
//   `scheduledFor` (ScheduleWakeup), or an MCP call's words saying it "was
//   moved to the background as task …";
// - ended: a `<task-notification>` naming its `<task-id>` with a `<status>` —
//   completed, failed, killed or stopped; one with no status is a Monitor's
//   event, and the Monitor runs on — or TaskStop's result naming the task, or
//   ScheduleWakeup's saying it `stopped`.
//
// Work whose end leaves no mark — Claude Code says a stop from its own task
// list leaves none — is held until the process goes, so a new process starts
// from nothing (`BackgroundRead.from`).

/** A line worth parsing says one of these; every other line is skipped unparsed. */
const MENTIONS = [
  'backgroundTaskId',
  'async_launched',
  '"timeoutMs"',
  '"scheduledFor"',
  'moved to the background as task',
  'task-notification',
  '"task_type"',
]

const MOVED = /moved to the background as task ([A-Za-z0-9_-]+)/
const NOTIFICATION = /<task-notification>([\s\S]*?)<\/task-notification>/g
const WAKEUP = 'wakeup'

/** The work a transcript says was started and has not ended, folded line by line. */
export class Outstanding {
  private readonly open = new Map<string, BackgroundWork>()

  /** One line of the transcript; anything it cannot read is passed over. */
  take(text: string): void {
    if (!MENTIONS.some((one) => text.includes(one))) return
    let line: Record<string, unknown>
    try {
      line = JSON.parse(text) as Record<string, unknown>
    } catch (err) {
      // A line that is not JSON says nothing of its work; anything else is trouble.
      if (err instanceof SyntaxError) return
      throw err
    }
    if (typeof line !== 'object' || line === null) return
    const at = typeof line.timestamp === 'string' ? Date.parse(line.timestamp) : Number.NaN
    for (const id of endedIn(line)) this.open.delete(id)
    const started = startedIn(line.toolUseResult, Number.isNaN(at) ? null : at)
    if (started) this.open.set(started.id, started)
  }

  /** What is outstanding, oldest first. */
  work(): BackgroundWork[] {
    return [...this.open.values()]
  }
}

function startedIn(result: unknown, at: number | null): BackgroundWork | null {
  if (Array.isArray(result)) {
    for (const part of result as Array<{ type?: unknown; text?: unknown }>) {
      const id = typeof part?.text === 'string' ? MOVED.exec(part.text)?.[1] : undefined
      if (id) return { kind: 'call', id, until: null }
    }
    return null
  }
  if (typeof result !== 'object' || result === null) return null
  const r = result as Record<string, unknown>
  if (typeof r.backgroundTaskId === 'string') {
    return { kind: 'command', id: r.backgroundTaskId, until: null }
  }
  if (r.status === 'async_launched' && typeof r.agentId === 'string') {
    return { kind: 'helper', id: r.agentId, until: null }
  }
  if (typeof r.taskId === 'string' && typeof r.timeoutMs === 'number') {
    // A persistent one runs as long as the session does.
    const until = r.persistent === true || at === null ? null : at + r.timeoutMs
    return { kind: 'watch', id: r.taskId, until }
  }
  if (typeof r.scheduledFor === 'number' && r.stopped !== true) {
    // One wakeup at a time: a second replaces the first.
    return { kind: 'wakeup', id: WAKEUP, until: r.scheduledFor }
  }
  return null
}

/** The ids of the work a line says is over. */
function endedIn(line: Record<string, unknown>): string[] {
  const ended: string[] = []
  const result = line.toolUseResult as Record<string, unknown> | undefined
  if (typeof result?.task_id === 'string' && typeof result.task_type === 'string') {
    ended.push(result.task_id)
  }
  // ScheduleWakeup told to stop: its pending wakeup is cancelled.
  if (result?.stopped === true && 'scheduledFor' in result) ended.push(WAKEUP)
  for (const text of notificationsIn(line)) {
    for (const [, body = ''] of text.matchAll(NOTIFICATION)) {
      const id = /<task-id>([^<]+)<\/task-id>/.exec(body)?.[1]
      if (id && /<status>[^<]+<\/status>/.test(body)) ended.push(id.trim())
    }
  }
  return ended
}

/**
 * Where a line carries a notification: a turn it began (a user line), one put
 * into a running turn (a `queued_command` attachment), or one waiting in the
 * queue for either (`queue-operation`).
 */
function notificationsIn(line: Record<string, unknown>): string[] {
  const message = line.message as { content?: unknown } | undefined
  const attachment = line.attachment as { type?: unknown; prompt?: unknown } | undefined
  const texts: string[] = []
  if (line.type === 'user' && typeof message?.content === 'string') texts.push(message.content)
  if (attachment?.type === 'queued_command' && typeof attachment.prompt === 'string') {
    texts.push(attachment.prompt)
  }
  if (line.type === 'queue-operation' && typeof line.content === 'string') texts.push(line.content)
  return texts.filter((text) => text.includes('<task-notification>'))
}

/**
 * Reading what is outstanding out of a transcript as it grows, as `SpendRead`
 * reads what was spent: from where it got to, and from the start again where
 * the file was written over.
 */
export class BackgroundRead {
  readonly path: string
  private fold = new Outstanding()
  private size: number
  private readonly start: number
  private tail = ''
  private looking: Promise<unknown> = Promise.resolve()

  /** From `start`: everything before it is a process that has gone, and its work with it. */
  private constructor(path: string, start: number) {
    this.path = path
    this.start = start
    this.size = start
  }

  /** The whole transcript. */
  static whole(path: string): BackgroundRead {
    return new BackgroundRead(path, 0)
  }

  /** What a process starting now leaves running: what its transcript says from here on. Throws where it cannot be read. */
  static async from(path: string): Promise<BackgroundRead> {
    const handle = await open(path, 'r').catch((err: NodeJS.ErrnoException) => {
      // Not written yet: everything it will hold is this process's.
      if (err.code === 'ENOENT') return null
      throw err
    })
    if (!handle) return new BackgroundRead(path, 0)
    try {
      return new BackgroundRead(path, (await handle.stat()).size)
    } finally {
      await handle.close()
    }
  }

  /** What is outstanding by now; nothing where there is no file. One look at a time. Throws where it cannot be read. */
  look(): Promise<BackgroundWork[]> {
    const run = this.looking.then(() => this.lookNow())
    this.looking = Promise.allSettled([run])
    return run
  }

  private async lookNow(): Promise<BackgroundWork[]> {
    const handle = await open(this.path, 'r').catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return null
      throw err
    })
    if (!handle) return []
    try {
      const { size } = await handle.stat()
      if (
        size < this.size ||
        (this.size > this.start && (await tailOf(handle, this.size)) !== this.tail)
      ) {
        this.reset()
      }
      this.size = await linesFrom(handle, this.size, size, (line) => this.fold.take(line))
      this.tail = await tailOf(handle, this.size)
      return this.fold.work()
    } catch (err) {
      this.reset()
      throw err
    } finally {
      await handle.close()
    }
  }

  /** Written over under it: read again, from the start of the file. */
  private reset(): void {
    this.fold = new Outstanding()
    this.size = 0
    this.tail = ''
  }
}
