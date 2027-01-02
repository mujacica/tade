import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, open, readdir, readFile, rm, stat, statfs } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  askedIn,
  askedOpen,
  under as below,
  type Config,
  expandHome,
  isInside,
  JOB_LINES,
  JOB_TAIL_CHARS,
  JOB_WHAT_MOST,
  type Job,
  type JobShown,
  jobEndedTell,
  jobsFrom,
  jobsRunning,
  jobsShown,
  jobsWithTade,
  lastLineOf,
  projectEnvOf,
  runProgram,
  shellRun,
  type TadeEvent,
  WINDOWS_HELPER,
} from '@tade/core'
import { keeperAlive, readExit, readPid, startKept, stopKept } from '@tade/harnesses-durable/calls'
import { scrub } from '@tade/telemetry'
import type { EventStore } from './events.ts'
import { type OutAsk, type OutPart, outPart } from './job-out.ts'

// Background jobs (`@tade/core`'s `jobs.ts` has the why): what runs them.
//
// **A command is held by the durable harness's keeper** (`calls.ts`,
// `keeper.ts`) — started detached in a process group of its own, its output to
// `out` and its end to `exit.json` in a folder under `<home>/runs/jobs/<id>`,
// written whole — so a job is the same thing an agent's `bash` is, and its
// deadline is the keeper's. Nothing here waits on it: a beat looks at every
// running job's folder, and the first beat that finds its `exit.json` writes
// `job_finished` and tells the orchestrator.
//
// **A helper is a thread agent** (`here/<topic>`): a topic is started in
// #general and its agent told what to dig for, through the workbench's own
// door (`threadAgentIn`), so it has no task, no branch and nothing to commit.
// Its end is the first turn that ends with nothing waiting: its own last words
// are what the orchestrator is told, and it is stopped, its thread kept. A turn
// that ends on its own `tade_ask` still open is not its end — the question
// reaches the orchestrator as every agent's does (`questionTold`), and the job
// stays open until it is answered and a later turn ends. An agent gone without
// its turn ending is `job_lost`, and the orchestrator is told.
//
// **The guards** run on the same beat, each a look that costs a few
// milliseconds and spawns nothing that is waited on without a deadline:
//
// - its time: past `limit_s` the keeper kills it itself;
// - its memory: the whole group's footprint (`footprint(1)` on macOS — RSS
//   undercounts a runaway whose pages went to swap, as the machine's guard
//   learned on 25 Dec — `ps` RSS elsewhere) past `MEMORY_MOST`;
// - writing too fast: what its group wrote since the last look, from the free
//   space of the disk its folder is on and its own `out`, past `WRITE_MOST` a
//   second over `WRITE_WINDOW_MS` — asked every beat (`writtenPast`), so a
//   job at the disk's full speed is stopped past the window's allowance, not
//   at the window's end;
// - reading outside the projects: a file its group holds open under a folder
//   that is no project's and not its own — a search that wandered into `/`,
//   Google Drive's File Provider or `/Volumes` — which is how 55 GB went on
//   one search.
//
// **Tade closing ends the orchestrator's jobs** (`close`), and says so
// (`job_stopped`, why `Tade closed`); a job a window before left running whose
// end nobody wrote is `job_lost` on open — never carried in the count.
//
// **A task's job is its agent's** (`JobAsk.task`): it goes on while Tade is
// closed, as the agent does, and the next window tells that agent how it ended;
// it is stopped when the agent is (`lane_closed`); it has a time limit only
// where whoever started it gave one; and a task has one at a time, outside
// `orchestrator.background.most`, which is about the orchestrator's own.

/** How often the running jobs are looked at. */
export const JOB_BEAT_MS = 2_000
/** A command's whole process group past this footprint is stopped: an agent's commands' cap. */
export const MEMORY_MOST = 8 * 1024 ** 3
/** Bytes a second a job may write, held over `WRITE_WINDOW_MS`, before it is stopped. */
export const WRITE_MOST = 200 * 1024 ** 2
export const WRITE_WINDOW_MS = 10_000
/** How long one look of a guard may take before it is skipped for this beat. */
const LOOK_MS = 3_000
const WINDOWS = process.platform === 'win32'
/** How long a stopped keeper is given to say how it ended. */
const STOP_MS = 5_000
/** What says whether a helper's own question still waits (`askedIn`). */
const QUESTION_LINES = [
  'question_asked',
  'question_answered',
  'question_withdrawn',
  'person_answered',
] as const

/** Folders no job may read in, whatever it was asked: where a wandering search lost 55 GB. */
const NEVER_READ: readonly string[] = [
  '/Volumes',
  '/System',
  join(homedir(), 'Library', 'CloudStorage'),
  join(homedir(), 'Library', 'Mobile Documents'),
]

export interface JobsHost {
  readonly home: string
  readonly log: EventStore
  readonly config: Config
  /** Start a helper: a thread in #general, and its agent told `prompt`. Its agent's id. */
  startHelper(what: string, prompt: string): Promise<string>
  /** Stop a helper's agent, its thread kept. */
  stopHelper(agent: string): Promise<void>
  /** A helper's last words after its turn, or null where none could be read. */
  helperWords(agent: string): Promise<string | null>
  /** Whether a helper's agent is still running. */
  helperRunning(agent: string): boolean
  /** Tell the orchestrator something, after its turn. */
  tell(text: string): void
  /** Tell a task's agent how its job ended, brought back where it is not running. The orchestrator, where left out. */
  tellTask?(task: string, text: string): void
  /** Something went wrong that nobody asked about: said, never thrown. */
  warn(text: string): void
}

/** What `start` is asked. */
export interface JobAsk {
  kind: 'command' | 'helper'
  what: string
  /** For a command: what to run, in `cwd`. */
  command?: string
  cwd?: string
  /** For a command: its own time limit in minutes, under the setting's. */
  minutes?: number
  /** For a helper: what to tell it. */
  prompt?: string
  /** For a command a task's agent leaves running: the task. */
  task?: string
  /** Who asked: `orchestrator`, `you`, a device, or the task. */
  by: string
}

/** A running command's guard state, between looks. */
interface Watched {
  /** Free bytes on its disk, and when, at the window's start. */
  free: { at: number; bytes: number } | null
  /** The bytes its `out` had then. */
  out: number
  /** Whether a guard already stopped it, so the next look writes nothing again. */
  stopping: boolean
  /** The process groups it had at the last look. */
  groups: number[]
}

/** A short id for a job: `j-` and six hex characters. */
function jobId(): string {
  return `j-${randomBytes(3).toString('hex')}`
}

/** Run a program with a deadline (`runProgram`), its output, or null where it failed or took too long. */
async function quietly(file: string, args: readonly string[]): Promise<string | null> {
  const ran = await runProgram(file, args, { timeoutMs: LOOK_MS, maxBuffer: 4 * 1024 ** 2 })
  // `lsof` and `ps` answer 1 when one pid of several has gone since, and what they said of the rest holds.
  return ran.timedOut || ran.missing || (ran.code !== 0 && ran.stdout === '') ? null : ran.stdout
}

/**
 * The processes a keeper's command is: everything started under the keeper,
 * and every group any of it made. The command is a group of its own, and a
 * program it starts may make another: a browser does, so ending the command's
 * group alone left one running.
 */
async function commandOf(keeper: number): Promise<{ groups: number[]; pids: number[] }> {
  const out = await quietly('ps', ['-A', '-o', 'pid=,ppid=,pgid='])
  if (out === null) return { groups: [], pids: [] }
  const rows = out
    .split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number))
    .filter((row) => row.length === 3 && row.every(Number.isInteger)) as [number, number, number][]
  const under = new Set([keeper])
  const groups = new Set<number>()
  for (let found = true; found; ) {
    found = false
    for (const [pid, ppid, pgid] of rows) {
      if (under.has(pid) || !under.has(ppid)) continue
      under.add(pid)
      groups.add(pgid)
      found = true
    }
  }
  groups.delete(keeper)
  return {
    groups: [...groups],
    pids: rows.filter(([, , pgid]) => groups.has(pgid)).map(([pid]) => pid),
  }
}

/** The same of Windows, which has no groups: what is in the job its keeper holds, and its memory. */
async function inItsJob(folder: string): Promise<{ pids: number[]; memory: number | null }> {
  const out = await quietly(WINDOWS_HELPER, ['members', folder])
  const rows = (out ?? '')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => line.split(' ').map(Number) as [number, number])
  return {
    pids: rows.map(([pid]) => pid),
    memory: rows.length === 0 ? null : rows.reduce((sum, [, bytes]) => sum + bytes, 0),
  }
}

/**
 * Whether everything in a group has ended, though its parent has not reaped it yet: macOS answers
 * a signal to such a group with EPERM, as it does for a live one that is not ours. `E` is macOS's
 * mark for a process on its way out. False where `ps` could not say.
 */
async function groupEnded(group: number): Promise<boolean> {
  const out = await quietly('ps', ['-A', '-o', 'pgid=,stat='])
  if (out === null) return false
  return out
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter(([pgid]) => Number(pgid) === group)
    .every(([, stat]) => /^Z|E/.test(stat ?? ''))
}

/** End these, a group as its number below nought; one gone already is what ending it was for. */
async function killAll(pids: readonly number[]): Promise<void> {
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch (err) {
      const { code } = err as NodeJS.ErrnoException
      if (code !== 'ESRCH' && !(code === 'EPERM' && pid < 0 && (await groupEnded(-pid)))) throw err
    }
  }
}

/** A group's memory: footprint where the machine has `footprint`, else RSS. Null where unread. */
export async function groupMemory(pids: readonly number[]): Promise<number | null> {
  if (pids.length === 0) return null
  if (process.platform === 'darwin' && existsSync('/usr/bin/footprint')) {
    const out = await quietly('/usr/bin/footprint', [
      '-f',
      'bytes',
      '--noCategories',
      ...pids.flatMap((pid) => ['-p', String(pid)]),
    ])
    if (out !== null) {
      let sum = 0
      for (const match of out.matchAll(/phys_footprint:\s+(\d+)\s*B/g)) sum += Number(match[1])
      return sum
    }
  }
  const out = await quietly('ps', ['-o', 'rss=', ...pids.flatMap((pid) => ['-p', String(pid)])])
  if (out === null) return null
  return out
    .split('\n')
    .map((one) => Number(one.trim()))
    .filter(Number.isFinite)
    .reduce((sum, kb) => sum + kb * 1024, 0)
}

/**
 * The files a group holds open, from `lsof`'s fields; empty where it could not
 * be asked, which on Windows is always: whoever starts or lists one is told so
 * (`READS_UNSEEN`, the window's `wire/jobs.ts`). Never its root directory (`rtd`): Linux lists `/` for every process
 * there is, which read as every job reading outside the projects. Nor what is
 * mapped (`txt`) out of `/System`: the fonts and libraries macOS hands a browser.
 */
async function openFiles(pids: readonly number[]): Promise<string[]> {
  if (pids.length === 0) return []
  const out = await quietly('lsof', ['-w', '-Ffn', '-p', pids.join(',')])
  if (out === null) return []
  const files: string[] = []
  let root = false
  let mapped = false
  for (const line of out.split('\n')) {
    if (line.startsWith('f')) {
      root = line === 'frtd'
      mapped = line === 'ftxt'
    } else if (line.startsWith('n/') && !root && !(mapped && line.startsWith('n/System/')))
      files.push(line.slice(1))
  }
  return files
}

/**
 * Whether a job may read at `path`: inside one of the open projects, its own
 * folder, its working folder, or a system folder every program reads (`/usr`,
 * `/dev`, `/private`, `/Library`, Node's own); never under `NEVER_READ`.
 * What it is refused is said in words, or null where it may.
 */
export function readRefused(
  path: string,
  allowed: { projects: readonly string[]; cwd: string; own: string; home: string },
): string | null {
  const at = resolve(path)
  const under = (root: string) => isInside(at, root)
  for (const never of NEVER_READ) if (under(never)) return `it read under ${never}`
  // `/` itself and nothing under it: Node on macOS holds it open from its start, and `lsof` says that
  // as it says a listing of it. What goes through the disk is seen in the folders below.
  if (at === '/') return null
  // The program Tade itself runs on, wherever it was put: the file alone, never the folder it is in.
  if (at === resolve(process.execPath)) return null
  // Its working folder counts as its own only where it is narrower than the whole home folder.
  const cwd = resolve(allowed.cwd) === resolve(allowed.home) ? '' : allowed.cwd
  if ([...allowed.projects, cwd, allowed.own].some((root) => root !== '' && under(root)))
    return null
  // Under the home folder, its dot-folders are tools' own (`~/.nvm`, `~/.cache`); the rest is somebody's.
  if (at === resolve(allowed.home)) return null
  const rest = below(at, allowed.home)
  if (rest !== null) {
    if (rest.startsWith('.') || rest.startsWith('Library/')) return null
    return `it read ${at}, which is no project's`
  }
  // What a program reads to run at all: never somebody's files.
  const SYSTEM = [
    '/usr',
    '/bin',
    '/sbin',
    '/dev',
    '/private',
    '/System',
    '/Library',
    '/opt',
    '/etc',
    '/tmp',
    '/var',
    '/Applications',
  ]
  if (SYSTEM.some(under)) return null
  return `it read ${at}, outside the home folder's projects`
}

/**
 * Whether `wrote` bytes in `spanMs` is past what a job may write, in words, or
 * null. The allowance is `WRITE_MOST` a second over `WRITE_WINDOW_MS`, asked on
 * every look rather than once the window is over: a job writing at the disk's
 * full speed (2–3 GB a second) used to have the whole window, 20 GB or more,
 * before it was stopped, and now has the window's allowance and one beat.
 */
export function writtenPast(wrote: number, spanMs: number): string | null {
  if (spanMs <= 0 || wrote <= WRITE_MOST * (Math.max(spanMs, WRITE_WINDOW_MS) / 1000)) return null
  const rate = wrote / (spanMs / 1000)
  return `it wrote ${Math.round(rate / 1024 ** 2)} MB a second, past the ${WRITE_MOST / 1024 ** 2} MB a job may`
}

export class Jobs {
  private readonly host: JobsHost
  private readonly dir: string
  /** The fold, as the journal says it: kept in step by `heard`. */
  private lines: TadeEvent[] = []
  /** The jobs those lines say, worked out once a change: asked for each agent at every look. */
  private folded: Job[] | null = null
  private readonly watched = new Map<string, Watched>()
  private timer: NodeJS.Timeout | null = null
  private looking = false
  private closed = false
  private readonly listeners = new Set<() => void>()
  /**
   * Helpers whose end is being told or whose agent is being stopped, so a
   * second `turn_done` tells nothing twice and a beat takes no stop for a loss.
   */
  private readonly ending = new Set<string>()
  /** Jobs being ended, so two asking at once end one and say so once. */
  private readonly stopping = new Set<string>()
  /**
   * The last line each job printed, cleaned, as its last look read it: kept
   * past its end so the list of what ended says it, and never read while drawing.
   */
  private readonly lasts = new Map<string, string>()

  constructor(host: JobsHost) {
    this.host = host
    this.dir = join(host.home, 'runs', 'jobs')
  }

  /**
   * Read what the journal says, end what a window before left running unseen,
   * and start looking. A job whose keeper still runs is carried on — the keeper
   * outlives a window like an agent's command does — and one whose keeper is
   * gone without a word is `job_lost`.
   */
  async open(): Promise<void> {
    this.lines = await this.host.log.read({ types: [...JOB_LINES] })
    this.folded = null
    for (const job of jobsRunning(jobsFrom(this.lines))) {
      if (job.kind === 'helper') continue
      const folder = join(this.dir, job.id)
      const exit = await readExit(folder).catch((err: unknown) => this.unread(job, err))
      if (exit) continue
      const pid = await readPid(folder).catch((err: unknown) => this.unread(job, err))
      if (pid === null || !(await keeperAlive(folder, pid))) {
        await this.ended(
          job,
          folder,
          'job_lost',
          {
            job: job.id,
            why: 'whatever held it ended without saying how, with the machine or a Tade before this one',
          },
          job.task !== null,
        )
      }
    }
    this.timer = setInterval(() => void this.beat(), JOB_BEAT_MS)
    this.timer.unref()
  }

  /**
   * A journal line, folded in: the window hands every line here as it is
   * written. A helper's turn ending is its end unless it ended on its own
   * question (`helperEnded`).
   */
  heard(event: TadeEvent): void {
    if (event.type === 'turn_done' && event.task) {
      const helper = this.running().find((one) => one.kind === 'helper' && one.agent === event.task)
      if (helper)
        void this.helperEnded(helper).catch((err: unknown) =>
          this.host.warn(
            `background helper ${helper.id} ended and could not be told: ${String(err)}`,
          ),
        )
      return
    }
    // Its agent stopped or closed: nobody is left to be told, so what it left running ends too.
    if (event.type === 'lane_closed' && event.task && event.lane === `${event.task}/agent`) {
      const job = this.ofTask(event.task)
      if (job)
        void this.end(job, 'its agent was stopped', 'tade', false).catch((err: unknown) =>
          this.host.warn(`background job ${job.id} could not be stopped: ${String(err)}`),
        )
      return
    }
    if (!(JOB_LINES as readonly string[]).includes(event.type)) return
    if (this.lines.some((one) => one.seq === event.seq)) return
    this.lines.push(event)
    this.folded = null
    for (const listener of this.listeners) listener()
  }

  /** Called whenever what runs changes. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Every job the journal says, oldest first. */
  all(): Job[] {
    this.folded ??= jobsFrom(this.lines)
    return [...this.folded]
  }

  running(): Job[] {
    return jobsRunning(this.all())
  }

  /** The job a task's agent has running, or undefined. */
  ofTask(task: string): Job | undefined {
    return this.running().find((one) => one.task === task)
  }

  /** What it last printed, cleaned: what its agent's live message says it is at. */
  lastOf(id: string): string {
    return this.lasts.get(id) ?? ''
  }

  /** What a list shows (`jobsShown`): what runs, then what ended lately, each with its last line. */
  shown(now: number): JobShown[] {
    return jobsShown(this.all(), now, (id) => this.lasts.get(id) ?? '')
  }

  /**
   * One job opened: what it is, its command as it was run, and a part of what it
   * printed (`outPart`) — read only now, never for the list. **Nothing here is
   * cleaned**: whoever shows it does that, with what stands either side of the part.
   */
  async opened(id: string, ask: OutAsk, most: number): Promise<OpenedJob | null> {
    const job = this.all().find((one) => one.id === id)
    if (!job) return null
    if (job.kind === 'helper') return { job, command: null, out: null }
    const folder = join(this.dir, job.id)
    const out = await outPart(join(folder, 'out'), ask, most, job.ended !== null)
    return {
      job,
      command: (await commandKept(folder)) ?? job.command,
      // One just started has no `out` yet: nothing printed, rather than nothing kept.
      out: out ?? (job.ended === null ? NOTHING_YET : null),
    }
  }

  /** Read the last line a job printed, cleaned, and say whether it changed. */
  private async readLast(job: Job, folder: string): Promise<void> {
    const { tail } = await tailOf(join(folder, 'out'), 2_000)
    const last = lastLineOf(scrub(tail, homedir()))
    if (this.lasts.get(job.id) === last) return
    this.lasts.set(job.id, last)
    for (const listener of this.listeners) listener()
  }

  /** Start one, or throw why not: past the cap, no command, a folder that is not there. */
  async start(ask: JobAsk): Promise<Job> {
    if (this.closed) throw new Error('Tade is closing, so nothing new starts')
    const most = this.host.config.orchestrator.background.most
    const running = jobsWithTade(this.running())
    const task = ask.task ?? null
    const had = task === null ? undefined : this.ofTask(task)
    if (had)
      throw new Error(
        `${task} has ${had.what} running already (${had.id}): one at a time, so stop it or wait for it`,
      )
    if (task === null && running.length >= most) {
      throw new Error(
        `${running.length} background jobs are running already, the most at once (orchestrator.background.most is ${most}): wait for one to end, stop one with tade_background stop, or run this in the foreground`,
      )
    }
    const what = ask.what.trim().slice(0, JOB_WHAT_MOST)
    if (what === '') throw new Error('say in a few words what the job is for (`what`)')
    const id = jobId()
    if (ask.kind === 'helper') {
      const prompt = ask.prompt?.trim() ?? ''
      if (prompt === '') throw new Error('a helper needs `prompt`: what it is to find out')
      const agent = await this.host.startHelper(what, prompt)
      await this.write('job_started', {
        job: id,
        kind: 'helper',
        what,
        agent,
        asked: scrub(prompt, ''),
        cwd: '~',
        by: ask.by,
      })
      return this.job(id)
    }
    const command = ask.command?.trim() ?? ''
    if (command === '') throw new Error('a command job needs `command`: the shell line to run')
    const cwd = resolve(expandHome(ask.cwd?.trim() || homedir()))
    if (!existsSync(cwd)) throw new Error(`there is no folder ${cwd} to run it in`)
    const ceiling = this.host.config.orchestrator.background.limit_minutes
    const asked = ask.minutes && ask.minutes > 0 ? ask.minutes : null
    const minutes = task === null ? Math.min(ceiling, asked ?? ceiling) : asked
    const run = shellRun(command)
    const folder = join(this.dir, id)
    await mkdir(folder, { recursive: true, mode: 0o700 })
    await startKept(
      folder,
      {
        shell: run.shell,
        args: run.args,
        cwd,
        deadline: minutes === null ? null : Date.now() + minutes * 60_000,
      },
      {
        ...this.env(),
        // A task's own command has its project's variables, as its `bash` has (`project-env.ts`).
        ...(task === null ? {} : projectEnvOf(this.host.config, task.split('/')[0] ?? '').env),
        ...run.env,
      },
    )
    // Its keeper's pid written, so a stop straight after this has something to stop.
    const until = Date.now() + STOP_MS
    while ((await readPid(folder)) === null && Date.now() < until) {
      await new Promise((go) => setTimeout(go, 20))
    }
    await this.write('job_started', {
      job: id,
      kind: 'command',
      what,
      command: scrub(command, '').slice(0, 2_000),
      cwd,
      ...(task === null ? {} : { task }),
      ...(minutes === null ? {} : { limit_s: minutes * 60 }),
      by: ask.by,
    })
    return this.job(id)
  }

  /** Stop one, as `by` asked; throws for one that is not running. */
  async stop(id: string, by: string, why = 'asked to stop'): Promise<Job> {
    const job = this.running().find((one) => one.id === id.trim())
    if (!job)
      throw new Error(`no background job ${id} is running: tade_background list says which are`)
    await this.end(job, why, by)
    return this.job(job.id)
  }

  /**
   * Tade is closing: every job of the orchestrator's ends, each said as stopped
   * with why, and the beat stops. A task's goes on. A keeper that does not answer in time is killed with its group.
   */
  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    await Promise.all(
      jobsWithTade(this.running()).map((job) =>
        this.end(job, 'Tade closed', 'tade').catch((err: unknown) =>
          this.host.warn(
            `background job ${job.id} could not be stopped as Tade closed: ${String(err)}`,
          ),
        ),
      ),
    )
  }

  /** One look at every running job: its end, then its guards. Never two at once. */
  async beat(): Promise<void> {
    if (this.looking || this.closed) return
    this.looking = true
    try {
      for (const job of this.running()) {
        await this.look(job).catch((err: unknown) =>
          this.host.warn(`background job ${job.id} could not be looked at: ${String(err)}`),
        )
      }
    } finally {
      this.looking = false
    }
  }

  private async look(job: Job): Promise<void> {
    // A helper whose agent is gone is over: its turn will never end, so it is lost, and said.
    if (job.kind === 'helper') {
      if (
        job.agent &&
        !this.ending.has(job.id) &&
        !this.host.helperRunning(job.agent) &&
        Date.now() - job.at > STOP_MS
      ) {
        await this.write('job_lost', { job: job.id, why: 'its agent went without its turn ending' })
        this.host.tell(jobEndedTell(this.job(job.id), '', 0, null))
      }
      return
    }
    const folder = join(this.dir, job.id)
    await this.readLast(job, folder)
    const exit = await readExit(folder)
    if (exit) return this.finished(job, exit)
    const keeper = await readPid(folder)
    if (keeper === null) return
    if (!(await keeperAlive(folder, keeper))) {
      await this.ended(
        job,
        folder,
        'job_lost',
        { job: job.id, why: 'whatever held it ended without saying how' },
        job.task !== null,
      )
      return
    }
    const seen = this.watched.get(job.id) ?? {
      free: null,
      out: 0,
      stopping: false,
      groups: [],
    }
    this.watched.set(job.id, seen)
    if (seen.stopping) return
    const { pids: all, memory } = WINDOWS
      ? await inItsJob(folder)
      : await commandOf(keeper).then(async ({ groups, pids }) => {
          seen.groups = groups
          return { pids, memory: await groupMemory(pids) }
        })
    if (memory !== null && memory > MEMORY_MOST) {
      return this.guarded(
        job,
        `it used ${Math.round(memory / 1024 ** 3)} GB of memory, past the ${MEMORY_MOST / 1024 ** 3} GB an agent's command may`,
      )
    }
    const fast = await this.writing(job, folder, seen)
    if (fast) return this.guarded(job, fast)
    const projects = Object.values(this.host.config.projects).map((one) =>
      resolve(expandHome(one.root)),
    )
    for (const path of await openFiles(all)) {
      const refused = readRefused(path, { projects, cwd: job.cwd, own: folder, home: homedir() })
      if (refused)
        return this.guarded(job, `${refused}, and a job reads only in the home folder's projects`)
    }
  }

  /** Whether it is writing too fast, in words, or null. */
  private async writing(job: Job, folder: string, seen: Watched): Promise<string | null> {
    const now = Date.now()
    const out = await sizeOf(join(folder, 'out'))
    const disk = await statfsFree(job.cwd)
    if (seen.free === null || disk === null) {
      seen.free = disk === null ? null : { at: now, bytes: disk }
      seen.out = out
      return null
    }
    const span = now - seen.free.at
    // The disk's own fall over the window, or what it printed, whichever is more: both are its.
    const wrote = Math.max(seen.free.bytes - disk, out - seen.out)
    const fast = writtenPast(wrote, span)
    if (fast || span >= WRITE_WINDOW_MS) {
      seen.free = { at: now, bytes: disk }
      seen.out = out
    }
    return fast
  }

  private async guarded(job: Job, why: string): Promise<void> {
    const seen = this.watched.get(job.id)
    if (seen) seen.stopping = true
    await this.end(job, why, 'tade')
  }

  /**
   * End a job and write why. Who it is told: the orchestrator where a guard
   * ended it, and the task's agent, which waits on it, whoever else did.
   */
  private async end(
    job: Job,
    why: string,
    by: string,
    tells = job.task === null ? by === 'tade' && why !== 'Tade closed' : by !== job.task,
  ): Promise<void> {
    if (this.stopping.has(job.id)) return
    this.stopping.add(job.id)
    try {
      await this.endNow(job, why, by, tells)
    } finally {
      this.stopping.delete(job.id)
    }
  }

  private async endNow(job: Job, why: string, by: string, tells: boolean): Promise<void> {
    if (job.kind === 'helper') {
      this.ending.add(job.id)
      try {
        if (job.agent)
          await this.host
            .stopHelper(job.agent)
            .catch((err: unknown) =>
              this.host.warn(`background helper ${job.agent} could not be stopped: ${String(err)}`),
            )
        await this.write('job_stopped', { job: job.id, by, why })
      } finally {
        this.ending.delete(job.id)
      }
      return
    }
    const folder = join(this.dir, job.id)
    const keeper = await readPid(folder).catch((err: unknown) => this.unread(job, err))
    if (keeper !== null && (await keeperAlive(folder, keeper))) {
      const groups = WINDOWS ? [] : (await commandOf(keeper)).groups
      await stopKept(folder)
      const until = Date.now() + STOP_MS
      while (
        !(await readExit(folder).catch((err: unknown) => this.unread(job, err))) &&
        Date.now() < until
      ) {
        await new Promise((go) => setTimeout(go, 50))
      }
      // The keeper ends the command's own group; one the command made is ended here. A keeper that
      // did not answer is ended too: on Windows it is enough, as the job holding the rest ends with it.
      const held = await keeperAlive(folder, keeper)
      await killAll([
        ...(held ? [WINDOWS ? keeper : -keeper] : []),
        ...groups.map((group) => -group),
      ])
    }
    await this.ended(job, folder, 'job_stopped', { job: job.id, by, why }, tells)
  }

  /** Whoever a job is for, told. */
  private told(job: Job, text: string): void {
    if (job.task !== null && this.host.tellTask) this.host.tellTask(job.task, text)
    else this.host.tell(text)
  }

  private async finished(
    job: Job,
    exit: {
      code: number | null
      signal: string | null
      timedOut: boolean
      stopped: boolean
      error?: string
    },
  ): Promise<void> {
    const folder = join(this.dir, job.id)
    const bytes = await sizeOf(join(folder, 'out'))
    if (exit.timedOut) {
      // The keeper ended the command's own group alone.
      await killAll((this.watched.get(job.id)?.groups ?? []).map((group) => -group))
      await this.ended(
        job,
        folder,
        'job_stopped',
        {
          job: job.id,
          by: 'tade',
          why: `past its time limit of ${Math.round((job.limit ?? 0) / 60)}m`,
        },
        true,
      )
    } else if (exit.stopped) {
      // Stopped by `end`, which writes its own line. A task's, which outlives the window that was
      // stopping it, is said here where that one closed first.
      if (job.task === null || this.stopping.has(job.id)) return
      await this.ended(
        job,
        folder,
        'job_stopped',
        { job: job.id, by: 'tade', why: 'it was stopped' },
        true,
      )
    } else if (exit.error) {
      await this.ended(
        job,
        folder,
        'job_stopped',
        { job: job.id, by: 'tade', why: `it never started: ${exit.error}` },
        true,
      )
    } else {
      await this.ended(
        job,
        folder,
        'job_finished',
        {
          job: job.id,
          code: exit.code,
          signal: exit.signal,
          took_ms: Date.now() - job.at,
          bytes,
        },
        true,
      )
    }
  }

  /**
   * A helper's turn ended with nothing waiting: what it found is its last
   * words, told the orchestrator, and its agent is stopped, its thread kept —
   * typing there brings it back on its conversation, as any thread agent. A
   * turn that ended on its own question still open is not its end: the question
   * was told the orchestrator when it was asked, and the answer starts its next turn.
   */
  private async helperEnded(job: Job): Promise<void> {
    if (!job.agent || this.ending.has(job.id)) return
    this.ending.add(job.id)
    try {
      const questions = askedIn(await this.host.log.read({ types: [...QUESTION_LINES] }))
      if (questions.some((one) => one.task === job.agent && askedOpen(one))) return
      const words = (await this.host.helperWords(job.agent)) ?? ''
      // Its last line kept before its end is written, and the orchestrator told straight after, as
      // a command's is (`ended`): a list that sees it finished sees what it found.
      const clean = scrub(words, homedir())
      this.lasts.set(job.id, lastLineOf(clean))
      await this.write('job_finished', {
        job: job.id,
        code: 0,
        signal: null,
        took_ms: Date.now() - job.at,
        bytes: Buffer.byteLength(words),
      })
      this.host.tell(
        jobEndedTell(
          this.job(job.id),
          clean.slice(-JOB_TAIL_CHARS),
          Math.max(0, clean.length - JOB_TAIL_CHARS),
          null,
        ),
      )
      await this.host
        .stopHelper(job.agent)
        .catch((err: unknown) =>
          this.host.warn(
            `background helper ${job.agent} finished and could not be stopped: ${String(err)}`,
          ),
        )
    } finally {
      this.ending.delete(job.id)
    }
  }

  /**
   * Write how a command ended, and tell whoever it is for (`told`) where `tells`. Its folder is
   * read once its end is known and before the line is written — its last line for the list of what
   * ended, the tail of what it printed for the tell — because nothing reads it again after: a look
   * that read `out` just before the command printed and ended kept an older last line for good.
   * The tell follows the line with nothing awaited between them, so whoever sees it ended, on any
   * later turn of the loop, sees it told as well.
   */
  private async ended(
    job: Job,
    folder: string,
    type: 'job_finished' | 'job_stopped' | 'job_lost',
    detail: Record<string, unknown>,
    tells: boolean,
  ): Promise<void> {
    await this.readLast(job, folder)
    const path = join(folder, 'out')
    const { tail, more } = tells ? await tailOf(path, JOB_TAIL_CHARS) : { tail: '', more: 0 }
    await this.write(type, detail)
    if (tells)
      this.told(
        job,
        jobEndedTell(this.job(job.id), scrub(tail, homedir()), more, more > 0 ? path : null),
      )
  }

  /** A job's folder that could not be read: said, and read as nothing there for this look. */
  private unread(job: Job, err: unknown): null {
    this.host.warn(`background job ${job.id}'s folder could not be read: ${String(err)}`)
    return null
  }

  private job(id: string): Job {
    const found = this.all().find((one) => one.id === id)
    if (!found) throw new Error(`background job ${id} is not in the journal`)
    return found
  }

  private async write(
    type: (typeof JOB_LINES)[number],
    detail: Record<string, unknown>,
  ): Promise<void> {
    const event = await this.host.log.append({ type, detail })
    this.heard(event)
  }

  /** What a job's command runs under: the window's, without what is Tade's own or another agent's. */
  private env(): Record<string, string> {
    const env: Record<string, string> = {}
    for (const [key, value] of Object.entries(process.env)) {
      if (typeof value !== 'string') continue
      if (key.startsWith('TADE_RUN_') || key === 'TADE_TASK_ID' || key === 'TADE_SOCKET') continue
      env[key] = value
    }
    return env
  }

  /** Old finished jobs' folders, a day on: their output was told already. */
  async sweep(now = Date.now()): Promise<void> {
    const names = await readdir(this.dir).catch((err: unknown) => {
      // No job was ever run here: nothing to sweep. Anything else is said.
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT')
        this.host.warn(`the background jobs' folder could not be read: ${String(err)}`)
      return [] as string[]
    })
    const running = new Set(this.running().map((one) => one.id))
    for (const name of names) {
      if (running.has(name)) continue
      const folder = join(this.dir, name)
      const at = await stat(folder).then(
        (one) => one.mtimeMs,
        (err: unknown) => {
          // Gone since it was listed: nothing to sweep. Anything else is said, and kept.
          if ((err as NodeJS.ErrnoException).code !== 'ENOENT')
            this.host.warn(`background job folder ${name} could not be looked at: ${String(err)}`)
          return now
        },
      )
      if (now - at > 24 * 3_600_000) await rm(folder, { recursive: true, force: true })
    }
  }
}

/** One job opened (`Jobs.opened`), as it was read: not cleaned of anything yet. */
export interface OpenedJob {
  job: Job
  /** The shell line as it was run, whole; the journal's own where its folder has gone. */
  command: string | null
  /** A part of what it printed; null for a helper, and where it is no longer kept. */
  out: OutPart | null
}

const NOTHING_YET: OutPart = {
  before: '',
  text: '',
  open: '',
  after: '',
  from: 0,
  next: 0,
  size: 0,
  more: false,
}

/** The shell line a job's folder says it runs, or null where the folder has gone. */
async function commandKept(folder: string): Promise<string | null> {
  try {
    const spec = JSON.parse(await readFile(join(folder, 'spec.json'), 'utf8')) as {
      args?: unknown
    }
    const line = Array.isArray(spec.args) ? spec.args[1] : null
    return typeof line === 'string' ? line : null
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

/** The free bytes of the disk `path` is on, or null where it cannot be asked. */
async function statfsFree(path: string): Promise<number | null> {
  try {
    const fs = await statfs(path)
    return fs.bavail * fs.bsize
  } catch (err) {
    // A folder gone since is no disk to measure: this look skips it. Anything else is thrown.
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

/** A file's size; nought where it is not there yet (the keeper makes `out` as it starts). */
async function sizeOf(path: string): Promise<number> {
  try {
    return (await stat(path)).size
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 0
    throw err
  }
}

/** The last `most` characters of a file, and how many came before them. */
export async function tailOf(path: string, most: number): Promise<{ tail: string; more: number }> {
  let handle: Awaited<ReturnType<typeof open>>
  try {
    handle = await open(path, 'r')
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    // Nothing printed yet, or its folder gone: nothing to tell.
    if (code === 'ENOENT' || code === 'ENOTDIR') return { tail: '', more: 0 }
    throw err
  }
  try {
    const { size } = await handle.stat()
    const from = Math.max(0, size - most * 4)
    const bytes = Buffer.alloc(size - from)
    await handle.read(bytes, 0, bytes.length, from)
    const read = bytes.toString('utf8')
    const tail = read.length > most ? read.slice(-most) : read
    return { tail, more: Math.max(0, size - Buffer.byteLength(tail)) }
  } finally {
    await handle.close()
  }
}

/** What a helper's thread is opened with, its title and its question: what was asked, and nothing of Tade's. */
export function helperTitle(what: string): string {
  return what.slice(0, 120)
}
