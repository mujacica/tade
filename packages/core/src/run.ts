import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { constants } from 'node:os'
import { win32 } from 'node:path'
import { setImmediate } from 'node:timers'
import { gitToldAt, installedGit, windowsPowerShell } from './git-places.ts'
import { envNamed, namesFile, resolveCommand } from './which.ts'
import { inJob } from './windows-helper.ts'

// Running a program: the one way Tade starts one it waits for.
//
// Terminal.app names its window after the newest process in the terminal's
// foreground process group, and iTerm2 its job the same way. Anything Tade
// starts in that group — a `git`, a `ps`, the clipboard's `osascript` —
// retitles the window for as long as it runs, which is what made the title
// flicker between them. So every program runs in a group of its own.
//
// `execFile` cannot do that, whatever its options say. It hands `spawn` a fixed
// list of them and `detached` is not on it, so `execFile(…, { detached: true })`
// runs in Tade's own group every time — five files said otherwise in a comment,
// and the types were right. `test/spawns.test.ts` keeps `execFile` and `exec`
// out of every package's `src`; `spawn` with `detached` is setsid.
//
// And always from an absolute path. Given a bare name, libuv forks to search
// PATH and calls setsid in the child, which sits in Tade's group, named `node`,
// for about a millisecond and costs the thread that draws ~2.7 ms; given a path
// it is posix_spawn with SETSID, ~0.35 ms and no such moment. A command is
// looked up once per name and PATH (`located`), and looked up again a minute
// later, so a program installed or moved meanwhile is found.

export interface RunOptions {
  cwd?: string
  /** The whole environment it runs with. Tade's own when not given. */
  env?: Readonly<Record<string, string | undefined>>
  /** When it and everything it started are killed. 0 waits as long as it takes. */
  timeoutMs?: number
  /** Bytes of each of its outputs kept. Past it, it is stopped and that is said. */
  maxBuffer?: number
  /** Aborting it kills it, and everything it started. */
  signal?: AbortSignal
  /** What it reads on standard input, which is empty when not given. */
  input?: string
  /**
   * Each piece of its output as it comes, either stream, for a program that
   * says something to act on before it ends: a sign-in that prints its link
   * and waits for the person to follow it. What it said is still kept whole.
   */
  onOutput?: (text: string) => void
}

/** What running it came to. Never thrown: a failure is a code and what was said. */
export interface RunResult {
  /** Its exit code; 128 and the signal's number when one ended it, as a shell says it. */
  code: number
  stdout: string
  stderr: string
  /** It ran out of time and was killed. */
  timedOut: boolean
  /** Nothing answers to the command: not installed, or not on PATH. */
  missing: boolean
}

/** Long enough for any probe; a caller that waits on a person says 0. */
const DEADLINE_MS = 120_000
const MAX_BUFFER = 64 * 1024 * 1024
/** How long a lookup stands. A lookup is a stat per PATH entry; a spawn from a bare name is far dearer. */
const LOOKUP_MS = 60_000

const looked = new Map<string, { path: string | null; at: number }>()

/**
 * The absolute path a command runs from, or the command as given where nothing
 * answers to it — so starting it fails the ordinary way. A command with a slash
 * in it names its own file and is taken as written.
 */
export function located(
  command: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  if (namesFile(command)) return command
  const path = envNamed(env, 'PATH') ?? ''
  const key = `${command}\0${path}`
  const now = Date.now()
  const known = looked.get(key)
  let found = known?.path ?? null
  if (!known || now - known.at >= LOOKUP_MS) {
    found = resolveCommand(command, { PATH: path, PATHEXT: envNamed(env, 'PATHEXT') })
    looked.set(key, { path: found, at: now })
  }
  if (found === null && command === 'git' && process.platform === 'win32') {
    found = installedGit({ env })
    // For the next one who asks: this one cannot wait.
    if (found === null && now - asked >= ASK_AGAIN_MS) void askForGit()
  }
  return found ?? command
}

const ASK_AGAIN_MS = 10_000
let asked = Number.NEGATIVE_INFINITY

/**
 * In .NET's own words, for a cmdlet fails where another PowerShell's modules are named; and as
 * base64, for a folder may have letters in it that a console's code page has not.
 */
const ASK_REGISTRY = `$ErrorActionPreference = 'Stop'
$all = foreach ($at in 'HKEY_CURRENT_USER\\Software', 'HKEY_LOCAL_MACHINE\\Software', 'HKEY_LOCAL_MACHINE\\Software\\WOW6432Node') {
  [Microsoft.Win32.Registry]::GetValue($at + '\\GitForWindows', 'InstallPath', $null)
}
[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($all -join [char]10))`

/** A first PowerShell on a busy PC: past 3 s on GitHub's, and nobody waits here with a Git in reach. */
const REGISTRY_MS = 15_000

/** Where the registry says Git is, and why it could not be asked where it could not. */
export interface GitAsked {
  folders: readonly string[]
  failed: string | null
}

/**
 * Ask the registry where Git for Windows is, for one person and for everybody,
 * so that `located` and Git Bash find one in a folder somebody chose. Never
 * throws; nothing to ask anywhere but on Windows.
 */
export async function askForGit(
  env: Readonly<Record<string, string | undefined>> = process.env,
  run: typeof runProgram = runProgram,
  platform: NodeJS.Platform = process.platform,
): Promise<GitAsked> {
  if (platform !== 'win32') return { folders: [], failed: null }
  asked = Date.now()
  const args = ['-NoProfile', '-NonInteractive', '-Command', ASK_REGISTRY]
  const ran = await run(windowsPowerShell(env), args, { env, timeoutMs: REGISTRY_MS })
  if (ran.code !== 0) {
    const how = ran.timedOut ? 'PowerShell took too long' : `PowerShell ended with ${ran.code}`
    const said = ran.stderr.replace(/\s+/g, ' ').trim().slice(0, 400)
    return { folders: [], failed: said ? `${how}: ${said}` : how }
  }
  const folders = Buffer.from(ran.stdout.trim(), 'base64')
    .toString('utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => win32.isAbsolute(line))
  gitToldAt(folders)
  return { folders, failed: null }
}

/** Process groups started and not yet finished, so leaving never leaves one behind. */
const running = new Set<number>()
let reaping = false

/**
 * Kill a group, or the one process when it is somehow not a leader. Gone already is fine.
 * Windows has no groups: there the one process holds the rest (`inJob`).
 */
function stop(pid: number): void {
  try {
    process.kill(-pid, 'SIGKILL')
  } catch {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // Gone, which is what was wanted.
    }
  }
}

/**
 * End a process group Tade started and talks to itself rather than waits for —
 * the same end `runProgram` gives its own, so the catches live here once.
 */
export function stopGroup(pid: number): void {
  stop(pid)
}

function track(pid: number): void {
  running.add(pid)
  if (reaping) return
  reaping = true
  // Detached means Ctrl+C on the terminal no longer reaches them, so Tade
  // ending ends them: whoever started one ends it.
  process.once('exit', () => {
    for (const one of running) stop(one)
  })
}

/** Programs waiting for their turn to start, in the order asked. */
const waiting: (() => void)[] = []
let started = false

/**
 * Start a program now where none has been this pass of the event loop, else a
 * pass later each.
 *
 * Starting one is not free on the thread that draws: Linux copies the page
 * tables of the process that forks, and Node waits for the child to begin.
 * 6 ms at 3.7 GB on a quiet machine; 20 at the worst in a `tade serve` of 0.6
 * to 1 GB on a busy one. Two looks and a poll that started theirs together held
 * it for 56.
 */
function inTurn(start: () => void): void {
  if (started) {
    waiting.push(start)
    return
  }
  started = true
  passed()
  start()
}

/**
 * The one after, once a whole pass has gone by. Two `setImmediate`s: the first
 * may come in the pass the last start was made in, after its timers.
 */
function passed(): void {
  setImmediate(() =>
    setImmediate(() => {
      const start = waiting.shift()
      if (!start) {
        started = false
        return
      }
      passed()
      start()
    }),
  )
}

/** When a program may be started, for whoever starts one by another way than `runProgram`. */
export function turnToStart(): Promise<void> {
  return new Promise(inTurn)
}

/** Keeps the first `cap` bytes of a stream and says when there was more. */
function keeper(cap: number, over: () => void) {
  const chunks: Buffer[] = []
  let size = 0
  return {
    take(chunk: Buffer): void {
      const room = cap - size
      if (chunk.length <= room) {
        chunks.push(chunk)
        size += chunk.length
        return
      }
      // Past the cap, however the chunks fell: one that filled it exactly
      // left no room, and the next byte is the one that is too many.
      if (room > 0) chunks.push(chunk.subarray(0, room))
      size = cap
      over()
    },
    text: (): string => Buffer.concat(chunks).toString('utf8'),
  }
}

/** A shell's number for a signal: 128 and its own. */
function codeOf(code: number | null, signal: NodeJS.Signals | null): number {
  if (typeof code === 'number') return code
  const number = signal ? constants.signals[signal] : undefined
  return typeof number === 'number' ? 128 + number : 1
}

/**
 * Run a program in a process group of its own, from an absolute path, with a
 * deadline, and never throw. Standard input is empty unless given; each output
 * is kept up to `maxBuffer` bytes.
 */
export function runProgram(
  command: string,
  args: readonly string[],
  options: RunOptions = {},
): Promise<RunResult> {
  const env = options.env ?? process.env
  const file = located(command, env)
  const deadline = options.timeoutMs ?? DEADLINE_MS
  const cap = options.maxBuffer ?? MAX_BUFFER
  return new Promise((done) => {
    let child: ChildProcess | undefined
    let timer: NodeJS.Timeout | undefined
    let settled = false
    let timedOut = false
    let capped = false
    const notes: string[] = []
    const kill = () => {
      if (child?.pid) stop(child.pid)
    }
    const finish = (result: Omit<RunResult, 'timedOut'>) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', kill)
      if (child?.pid) running.delete(child.pid)
      const stderr = [result.stderr, ...notes].filter(Boolean).join('\n')
      done({ ...result, stderr, timedOut })
    }
    const over = (which: string) => () => {
      if (capped) return
      capped = true
      notes.push(`${command} said more than ${cap} bytes on ${which} and was stopped`)
      kill()
    }
    const out = keeper(cap, over('stdout'))
    const err = keeper(cap, over('stderr'))
    inTurn(() => {
      try {
        const held = inJob(file, args)
        child = spawn(held.file, held.args, {
          cwd: options.cwd,
          env,
          detached: true,
          stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
        })
      } catch (failed) {
        finish({ code: 126, stdout: '', stderr: (failed as Error).message, missing: false })
        return
      }
      // It may end before it has read everything it was given: what it came to is its code.
      child.stdin?.on('error', () => {})
      child.stdin?.end(options.input)
      child.stdout?.on('data', out.take)
      child.stderr?.on('data', err.take)
      if (options.onOutput) {
        const tell = options.onOutput
        const said = (chunk: Buffer) => tell(chunk.toString('utf8'))
        child.stdout?.on('data', said)
        child.stderr?.on('data', said)
      }
      child.on('error', (failed: NodeJS.ErrnoException) => {
        // ENOENT is a program that is not there or a folder that is not: which is said.
        // A bare name here is one `located` found nowhere on PATH.
        if (failed.code === 'ENOENT') looked.delete(`${command}\0${envNamed(env, 'PATH') ?? ''}`)
        const missing = failed.code === 'ENOENT' && (!namesFile(file) || !existsSync(file))
        const nowhere = failed.code === 'ENOENT' && options.cwd && !existsSync(options.cwd)
        finish({
          code: missing ? 127 : 126,
          stdout: '',
          stderr: missing
            ? `there is no ${command} on this machine`
            : nowhere
              ? `${options.cwd} is not there to run ${command} in`
              : failed.message,
          missing,
        })
      })
      child.on('close', (code, signal) => {
        finish({
          code: codeOf(code, signal),
          stdout: out.text(),
          stderr: err.text(),
          missing: false,
        })
      })
      if (child.pid) track(child.pid)
      if (deadline > 0) {
        timer = setTimeout(() => {
          timedOut = true
          notes.push(
            `${command} took longer than ${Math.round(deadline / 100) / 10}s and was stopped`,
          )
          kill()
        }, deadline)
      }
      if (options.signal?.aborted) kill()
      else options.signal?.addEventListener('abort', kill, { once: true })
    })
  })
}
