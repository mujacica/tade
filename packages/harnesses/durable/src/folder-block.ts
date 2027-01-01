import { type ChildProcess, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import {
  type Folders,
  foldersHeldOn,
  type KeptPlace,
  lastingNode,
  type OtherFolders,
  placeOf,
  realPath,
  runProgram,
} from '@tade/core'
import { renameSync } from '@tade/core/rename'
import type { AccountGate } from './account-gate.ts'
import { BoxEnvServer, type BoxExecutionEnv, ENV_DIR, SERVE } from './box-env.ts'
import { traceOf } from './commits-made.ts'
import { hostPaths } from './host-wire.ts'
import type { DurableLaunch } from './launch.ts'
import type { Said } from './said.ts'

// How an agent of a linked project is held to its own folders (`core/src/folders.ts`), or how what
// it reaches for outside them is reported. On macOS alone.
//
// **The kernel does it**, by a Seatbelt profile put on with `sandbox-exec`: on each command as its
// keeper starts it, and on a small process of the agent's own that its read, write and edit run in
// (`box-serve.mjs`, as a boxed agent's do), because one agent host holds agents of many projects
// and a profile is a whole process's. What a held process starts is held with it.
//
// **Why a program Apple calls deprecated**: App Sandbox, which it points to instead, is for a signed
// app with its folders in its entitlements, and nothing else denies one process a folder without
// root. If it is ever gone, `works` says so before anything runs: a project that blocks has its
// tools refused, and one that reports runs as it did and says that nothing is seen.
//
// **Reporting stops nothing.** The same rules allow, and have the kernel write each use to the
// system log, which is read here (`Reports`) for refusals too. A program that puts itself in a
// sandbox cannot do that inside another, so while reporting those run outside (`LET_OUT`), unseen.
//
// **What blocking does not cover**: `ps` shows the environment of every program the person runs, a
// hard link made before is another name for the file, and a program already running outside can
// be asked to read for it. What a path is — there, a folder, how big — is not hidden either:
// programs look at every folder above the one they work in, and fail where they cannot.

const SANDBOX_EXEC = '/usr/bin/sandbox-exec'
const LOG = '/usr/bin/log'
/** What every line of ours in the system log carries, and then whose agent's it is. */
const MARK = 'tade-folders'
/** How long putting a profile on may take before it counts as not working. */
const TRY_MS = 10_000
/** How long the reader of the system log waits before it is started again. */
const AGAIN_MS = 5_000
/** How long the process its files are read in is kept with nothing to do. */
const IDLE_MS = 60_000
/** How many things one agent may have said of it: a program can be called anything. */
const TOLD_MOST = 200
/** How many times in a row it may end at once before it is said that nothing is seen. */
const TRIES = 3

const quoted = (text: string): string => `"${text.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
const literals = (paths: Iterable<string>): string =>
  [...paths].map((path) => `(literal ${quoted(path)})`).join(' ')

/**
 * What cannot run inside a sandbox, and so runs outside one while only reporting: a program that
 * runs as another user, and those that make a sandbox of their own.
 */
const LET_OUT = [
  '(file-mode #o4000)',
  '(file-mode #o2000)',
  literals([SANDBOX_EXEC, '/bin/launchctl', '/usr/sbin/sshd']),
  '(regex #"/chrome-headless-shell$")',
  // Not Python, whose own program is in an app's folder too.
  '(require-all (regex #"\\.app/Contents/MacOS/[^/]+$") (require-not (regex #"/Python\\.app/")))',
].join(' ')

/** Every folder a path is in. */
function above(path: string): string[] {
  const up = dirname(path)
  return up === path ? [] : [up, ...above(up)]
}

export interface ProfileOf {
  folders: Folders
  blocked: boolean
  /** What its lines in the system log are known by. */
  mark: string
  /** The start of the names of its own commands' folders, whose whole output it is pointed at. */
  calls: string
}

/** The Seatbelt profile that says it. A later rule wins, so the deeper path is the later. */
export function profileOf({ folders, blocked, mark, calls }: ProfileOf): string {
  const kept = (what: string) =>
    blocked
      ? `(deny ${what} (with message ${quoted(mark)}))`
      : `(allow ${what} (with report) (with message ${quoted(mark)}))`
  const rules = [
    ...folders.kept.map(({ path }) => ({
      path,
      rank: 0,
      says: ['file-read* file-write*', 'network-outbound'].map((how) =>
        kept(`${how} (subpath ${quoted(path)})`),
      ),
    })),
    ...folders.open.map(({ path, write }) => ({
      path,
      rank: 1,
      says: write
        ? ['file-read* file-write*', 'network-outbound'].map(
            (how) => `(allow ${how} (subpath ${quoted(path)}))`,
          )
        : [`(allow file-read* (subpath ${quoted(path)}))`],
    })),
  ].sort((a, b) => a.path.length - b.path.length || a.rank - b.rank)
  // Moved away whole, a kept folder would be at a path no rule names; and its own, replaced by a
  // link, would open whatever the link is to at the next command.
  const own = folders.open.filter((one) => one.write).map(({ path }) => path)
  const stays = new Set([
    ...own,
    ...[...own, ...folders.kept.map(({ path }) => path)].flatMap(above),
  ])
  return [
    '(version 1)',
    '(allow default)',
    ...rules.flatMap(({ says }) => says),
    `(allow file-read* (prefix ${quoted(calls)}))`,
    '(allow file-read-metadata)',
    ...folders.ports.map((port) => kept(`network-outbound (remote ip "*:${port}")`)),
    ...(blocked
      ? [
          `(deny file-write-unlink ${literals(stays)})`,
          `(deny file-write-create (require-all (vnode-type SYMLINK) (require-any ${literals(stays)})))`,
          // Both run as root and read no file for anybody.
          '(allow process-exec (with no-sandbox) (literal "/bin/ps") (literal "/usr/bin/top"))',
          // An app asked to open something, or told to do something, does it outside.
          '(deny lsopen)',
          '(deny appleevent-send)',
        ]
      : [`(allow process-exec (with no-sandbox) ${LET_OUT})`]),
    '',
  ].join('\n')
}

export interface Reached {
  mark: string
  program: string
  blocked: boolean
  /** A path, or `remote:*:7654`. */
  what: string
}

/** A line of the system log that is one of ours, or null. */
export function reachedIn(line: string): Reached | null {
  if (!line.startsWith('{')) return null
  let said: unknown
  try {
    said = (JSON.parse(line) as { eventMessage?: unknown }).eventMessage
  } catch (err) {
    if (err instanceof SyntaxError) return null
    throw err
  }
  if (typeof said !== 'string') return null
  const found =
    /Sandbox: (.+?)\(\d+\) (allow|deny\(\d+\)) (?:file|network)\S* (.+)\n(tade-folders \S+)/s.exec(
      said,
    )
  if (!found) return null
  const [, program = '', how, what = '', mark = ''] = found
  return { mark, program, blocked: how !== 'allow', what }
}

type Hear = (reached: Reached) => void

/** One reader of the system log for every agent this process holds. */
class Reports {
  private readonly hearing = new Map<string, { hear: Hear; trouble: (why: string) => void }>()
  private child: ChildProcess | null = null
  private again: NodeJS.Timeout | null = null
  private short = 0
  private why = ''

  listen(mark: string, hear: Hear, trouble: (why: string) => void): () => void {
    this.hearing.set(mark, { hear, trouble })
    if (this.short >= TRIES) trouble(this.why)
    this.start()
    return () => {
      this.hearing.delete(mark)
      if (this.hearing.size > 0) return
      if (this.again) clearTimeout(this.again)
      this.again = null
      this.child?.kill()
      this.child = null
    }
  }

  private start(): void {
    if (this.child || this.again) return
    const since = Date.now()
    // It ends by itself within the hour, so one whose host was killed does not stay for ever.
    const child = spawn(
      LOG,
      [
        'stream',
        '--timeout',
        '1h',
        '--style',
        'ndjson',
        '--predicate',
        `sender == "Sandbox" AND eventMessage CONTAINS "${MARK}"`,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    )
    this.child = child
    let said = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      said = (said + chunk).slice(-500)
    })
    createInterface({ input: child.stdout }).on('line', (line) => {
      const reached = reachedIn(line)
      if (reached) this.hearing.get(reached.mark)?.hear(reached)
    })
    let over = false
    const ended = (why: string) => {
      if (over) return
      over = true
      if (this.child !== child) return
      this.child = null
      this.short = Date.now() - since < AGAIN_MS ? this.short + 1 : 0
      this.why = `what its agent reaches for outside its project is not seen: ${why}`
      if (this.short === TRIES) for (const { trouble } of this.hearing.values()) trouble(this.why)
      this.again = setTimeout(
        () => {
          this.again = null
          if (this.hearing.size > 0) this.start()
          // At once where it only reached its hour, so little goes unseen between two.
        },
        this.short > 0 ? AGAIN_MS : 0,
      )
      this.again.unref()
    }
    child.on('error', (err) => ended(err.message))
    child.on('close', (code) => ended(said.trim() || `the system log's reader ended (${code})`))
    child.unref()
  }
}
const reports = new Reports()

/** What an agent is held to now: its folders and what becomes of the rest, or why it cannot be told. */
export type Held = { mode: Exclude<OtherFolders, 'off'>; folders: Folders } | null

export interface FolderBlockOptions {
  /** Read before every command and every tool, so what the person changes is there at the next. */
  held: () => Held
  /** Whose agent it is, as its lines in the system log say. */
  name: string
  /** Where its profile is written: out of its own reach, since it names what it is kept from. */
  profile: string
  calls: string
  cwd: string
  /** What its tools' process runs under. */
  env: () => Record<string, string>
  /** Tell Tade; false where it is not there, and it is said again later. */
  say: (said: Said) => boolean
  platform?: NodeJS.Platform
  /** What puts a profile on; a test's own. */
  program?: string
}

/** What its tools' process is made of: Tade's program and Pi Durable. */
export const HELPER_FILES: readonly string[] = [SERVE, dirname(dirname(ENV_DIR))]

export class FolderBlock {
  private readonly opts: FolderBlockOptions
  private readonly mark: string
  private readonly program: string
  private folders: Folders | null = null
  private written: string | null = null
  private tried: { profile: string; why: Promise<string | null> } | null = null
  private helper: { key: string; server: BoxEnvServer } | null = null
  /** Every one it started: one it no longer uses finishes what it was asked, and ends once idle. */
  private readonly helpers = new Set<BoxEnvServer>()
  private stopHearing: (() => void) | null = null
  private readonly told = new Set<string>()
  private readonly unsaid: Said[] = []

  constructor(opts: FolderBlockOptions) {
    this.opts = opts
    this.mark = `${MARK} ${opts.name}`
    this.program = opts.program ?? SANDBOX_EXEC
  }

  /**
   * What starts a program held, before its own command line, or null where it runs as it is.
   * Throws where it must be blocked and cannot be.
   */
  async line(): Promise<string[] | null> {
    if (!foldersHeldOn(this.opts.platform ?? process.platform)) return null
    const held = this.opts.held()
    if (!held) {
      this.letGo()
      return null
    }
    const blocked = held.mode === 'block'
    const { calls } = this.opts
    const profile = profileOf({ folders: held.folders, blocked, mark: this.mark, calls })
    this.folders = held.folders
    this.around(held.folders, blocked)
    const line = [this.program, '-f', this.opts.profile]
    if (this.written !== profile) {
      mkdirSync(dirname(this.opts.profile), { recursive: true, mode: 0o700 })
      // Whole or not at all: a command may be starting on it now.
      const tmp = `${this.opts.profile}.${process.pid}`
      writeFileSync(tmp, profile, { mode: 0o600 })
      renameSync(tmp, this.opts.profile)
      this.written = profile
    }
    if (this.tried?.profile !== profile) this.tried = { profile, why: works(line) }
    const why = await this.tried.why
    if (why !== null) {
      // Looked at again by the next: it may have been the machine's moment.
      this.tried = null
      if (blocked)
        throw new Error(
          `Nothing was run: this project's agents are blocked from other folders, and that could not be put in place (${why}).`,
        )
      this.once(`trouble ${why}`, {
        type: 'folders_trouble',
        why: `what its agent reaches for outside its project is not reported: ${why}`,
      })
      return null
    }
    this.stopHearing ??= reports.listen(
      this.mark,
      (reached) => this.heard(reached),
      (trouble) => this.once(`trouble ${trouble}`, { type: 'folders_trouble', why: trouble }),
    )
    return line
  }

  /** Whether it is refused what is outside its project, rather than only seen. */
  blocks(): boolean {
    return (
      foldersHeldOn(this.opts.platform ?? process.platform) && this.opts.held()?.mode === 'block'
    )
  }

  /** A command line, held where it is to be. */
  async command(
    program: string,
    args: readonly string[],
  ): Promise<{ shell: string; args: string[] }> {
    const [first, ...rest] = (await this.line()) ?? []
    return first
      ? { shell: first, args: [...rest, program, ...args] }
      : { shell: program, args: [...args] }
  }

  /** The environment its tools work through, in a process of its own; null where it is not held. */
  async env(cwd: string): Promise<BoxExecutionEnv | null> {
    const line = await this.line()
    if (!line) return null
    const env = this.opts.env()
    const key = JSON.stringify([this.written, env])
    if (this.helper?.key !== key) {
      const [command = '', ...args] = line
      const server = new BoxEnvServer(
        {
          id: "the agent's own process for files",
          // This machine's files, so two agents editing one still take turns.
          files: 'node:local',
          workdir: this.opts.cwd,
          command,
          // Nothing is taken out of its environment there: it is given what its commands are.
          args: [...args, lastingNode(), SERVE, ENV_DIR, '(?!)'],
          env,
          cwd: this.opts.cwd,
        },
        { idleMs: IDLE_MS },
      )
      this.helpers.add(server)
      this.helper = { key, server }
    }
    return this.helper.server.env(cwd)
  }

  /** Its commands may outlive it (`calls.ts`), so the profile stays: it goes with the run's files. */
  async close(): Promise<void> {
    this.letGo()
    await Promise.all([...this.helpers].map((one) => one.close()))
    this.helpers.clear()
  }

  /** What could not be said while Tade was closed. */
  flush(): void {
    while (this.unsaid[0] && this.opts.say(this.unsaid[0])) this.unsaid.shift()
  }

  private letGo(): void {
    this.helper = null
    this.stopHearing?.()
    this.stopHearing = null
  }

  private once(key: string, said: Said): void {
    if (this.told.has(key) || this.told.size >= TOLD_MOST) return
    this.told.add(key)
    this.unsaid.push(said)
    this.flush()
  }

  private around({ around }: Folders, blocked: boolean): void {
    if (around.length === 0) return
    this.once(`around ${around.join()}`, {
      type: 'folders_trouble',
      why: `it works inside the folder of ${around.join(', ')}, which so cannot be ${blocked ? 'blocked' : 'reported'}`,
    })
  }

  private heard({ program, blocked, what }: Reached): void {
    const place: KeptPlace | null = what.startsWith('/')
      ? this.folders && placeOf(this.folders, what)
      : { kind: 'web', name: "Tade's web page on this machine", path: what }
    if (!place) return
    this.once(`${blocked} ${place.kind} ${place.name} ${program}`, {
      type: 'folder_reached',
      place: place.kind,
      name: place.name,
      program,
      path: what,
      blocked,
    })
  }
}

/** Why a profile cannot be put on here, or null where it can. */
async function works([command = '', ...args]: readonly string[]): Promise<string | null> {
  const ran = await runProgram(command, [...args, '/usr/bin/true'], { timeoutMs: TRY_MS })
  if (ran.code === 0) return null
  if (ran.missing) return `${command} is not on this machine`
  return ran.stderr.trim().split('\n')[0] || `${command} ended with ${ran.code}`
}

const hashOf = (text: string, length: number): string =>
  createHash('sha1').update(text).digest('hex').slice(0, length)

/** What a run's profile is called, beside its launch file and gone with it (`forgetRuns`). */
export const profileName = (run: string): string => `${hashOf(run, 12)}.sb`

export interface BlockFor {
  gate: AccountGate
  launch: Pick<DurableLaunch, 'store' | 'skills' | 'recordCommits'>
  cwd: string
  task: string
  run: string
  /** Where the commands it runs are held. */
  calls: string
  env: () => Record<string, string>
  say: (said: Said) => boolean
}

/** An agent's own, and what its calls' folders are called by. */
export function blockFor(of: BlockFor): { block: FolderBlock; whose: string } {
  const { launch, cwd, task } = of
  const dir = dirname(launch.store)
  // By its store's whole path: another home may have a task of the same name.
  const name = hashOf(launch.store, 16)
  const whose = `${name}-`
  const block = new FolderBlock({
    held: () => {
      const account = of.env().CLAUDE_CONFIG_DIR
      return of.gate.folders({
        person: homedir(),
        cwd,
        ...(task ? { task } : {}),
        kept: [hostPaths(dir).socket],
        own: [
          ...(account ? [account] : []),
          // Its git writes each commit it makes here, where no trailer may say whose it is.
          ...(launch.recordCommits ? [traceOf(of.calls, launch.recordCommits.task)] : []),
        ],
        open: [...launch.skills, ...HELPER_FILES],
      })
    },
    name,
    profile: join(dir, profileName(of.run)),
    calls: join(realPath(of.calls), whose),
    cwd,
    env: of.env,
    say: of.say,
  })
  return { block, whose }
}
