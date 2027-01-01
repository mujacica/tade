import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, open, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@earendil-works/chord/context'
import type { ToolExecutionApi, ToolRegistration } from '@earendil-works/pi-durable'
import { StreamDecoder } from '@earendil-works/pi-durable/env'
import { createBashTool } from '@earendil-works/pi-durable/tools'
import { str } from '@earendil-works/pi-schema'
import {
  agentShell,
  lastingNode,
  NO_WINDOWS_HELPER,
  shellRun,
  WINDOWS_HELPER,
  withMainPush,
} from '@tade/core'
import { fenceIn, fencePrelude } from '@tade/core/search-fence'
import { buildsIn, buildsPrelude } from '@tade/core/shared-builds'
import { WORKER_ENV } from '@tade/harnesses-core'
import { type CommitsMade, trailerSaid } from './commits-made.ts'
import type { KeptExit, KeptSpec } from './keeper.ts'

// `bash` for a durable agent whose commands outlive the process that holds it.
//
// Pi Durable's own `bash` runs its command as a child of the Harness's process, so a host that
// restarts kills every command its agents were running, and the model is told each was
// `interrupted`. Here a command is held by a small program of its own (`keeper.ts`), started
// detached, which writes what the command prints and how it ended into a folder of its own. The
// tool is `replay: 'safe'`: the folder is chosen once and kept in the call's memo before anything
// starts, so a host that opens the store again reruns the call, finds the same folder and reads
// on — the command never runs twice, and what it printed while nobody held it is all there.
//
// Stopping is still stopping: Escape, a deadline, or Tade stopping the agent ends the command's
// process group, exactly as Pi Durable's would. Only a host letting go (`letGo`) leaves it running.
//
// Windows has no process groups and no signals, so there a small program of Tade's holds the
// command in a job object instead (`native/windows`), by the same files and one more: `stop`, made
// to end it. `keeperAlive` and `stopKept` are the two things asked of a keeper, either kind.
//
// The search fence goes in front of every command its agent writes (`fencedLine`): the folders Tade
// declared in its environment (`WORKER_ENV.fence`), which no recursive read may start at or above;
// and its project's shared build folder, where Tade declared one (`WORKER_ENV.builds`).

/** The keeper program, which background jobs are held by too (`@tade/workbench`'s `jobs.ts`). */
export const KEEPER_PATH = fileURLToPath(new URL('./keeper.ts', import.meta.url))
/** How often a running command's output is read. */
const POLL_MS = 150
/** How long a command that was told to stop is waited for to say how it ended. */
const STOP_MS = 5_000
/**
 * How much of a command's output the model is given: its end, with the whole kept in a file it is
 * pointed at, as Pi Durable's `bash` does past 50 KB. What a command prints is read again by every
 * request after it, and four files printed at once were 200 KB of it. `read` keeps its own limit:
 * a file asked for by name is one somebody means to read.
 */
const SPILL_BYTES = 16 * 1024
const SPILL_LINES = 2000
export const BASH_OUTPUT = { maxBytes: SPILL_BYTES, maxLines: SPILL_LINES } as const
/** Finished calls nobody read again are swept after this: a call cut off past its restart limit. */
const SWEEP_MS = 24 * 3_600_000
const MEMO = 'tade.kept'
/** Windows keeps a folder while whoever held it lets go, which is a moment after it said the end. */
const HELD_A_MOMENT = process.platform === 'win32' ? { maxRetries: 10, retryDelay: 50 } : {}

export interface KeptOptions {
  /** Where each call's folder goes. */
  dir: string
  /** The environment a conversation's commands run under: the lane's, which the host was told. */
  envOf: (conversationId: string) => Record<string, string>
  /**
   * True once the process holding the agent is going away and means its commands to outlive it:
   * a call aborted then is let go of, never stopped. False is an abort that stops the command.
   */
  lettingGo: () => boolean
  /** The start of its calls' folders' names: whose they are (`folder-block.ts`). */
  whose?: string
  /** The line a command runs by, held to its agent's folders; throws where it may not run. */
  held?: (shell: string, args: readonly string[]) => Promise<{ shell: string; args: string[] }>
  /** Writes down the commits a command makes, where nothing in them may say whose they are. */
  commits?: CommitsMade | null
}

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Nothing there yet: the one failure a look at a call's folder expects. */
function missing(err: unknown): boolean {
  return (err as NodeJS.ErrnoException | null)?.code === 'ENOENT'
}

/** How the command ended, or null while it has not: `exit.json` is written whole, by a rename. */
export async function readExit(folder: string): Promise<KeptExit | null> {
  let text: string
  try {
    text = await readFile(join(folder, 'exit.json'), 'utf8')
  } catch (err) {
    if (missing(err)) return null
    throw err
  }
  return JSON.parse(text) as KeptExit
}

export async function readPid(folder: string): Promise<number | null> {
  let text: string
  try {
    text = await readFile(join(folder, 'pid'), 'utf8')
  } catch (err) {
    if (missing(err)) return null
    throw err
  }
  const pid = Number(text.trim())
  return Number.isInteger(pid) && pid > 0 ? pid : null
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Start the keeper for a command, detached, and write down its pid. Whatever the command pushes is
 * held to local main (`main-push.ts`): every agent's `bash` and every background job starts here.
 */
export async function startKept(folder: string, spec: KeptSpec, env: Record<string, string>) {
  await writeFile(join(folder, 'spec.json'), JSON.stringify(spec), { mode: 0o600 })
  const windows = process.platform === 'win32'
  if (windows && !existsSync(WINDOWS_HELPER)) throw new Error(NO_WINDOWS_HELPER)
  const [file, args] = windows
    ? [WINDOWS_HELPER, ['hold', folder, heldUntil(spec), spec.cwd, spec.shell, ...spec.args]]
    : [lastingNode(), [KEEPER_PATH, folder]]
  const keeper = spawn(file, args, {
    // Windows lets nobody remove a folder that a program is in, so there it is in neither.
    cwd: windows ? homedir() : spec.cwd,
    // The command's environment is the keeper's, so nothing of it is written to a file.
    env: withMainPush(env),
    stdio: 'ignore',
    detached: true,
  })
  await new Promise<void>((resolve, reject) => {
    keeper.once('spawn', resolve)
    keeper.once('error', reject)
  })
  keeper.unref()
}

const heldUntil = (spec: KeptSpec) => (spec.deadline === null ? '-' : String(spec.deadline))

/**
 * Whether what holds a folder's command is still there. Windows soon hands a number out again, so
 * there it is asked of the `pid` file, which its keeper keeps open and lets nobody else write to.
 */
export async function keeperAlive(folder: string, pid: number): Promise<boolean> {
  if (process.platform !== 'win32') return alive(pid)
  try {
    await (await open(join(folder, 'pid'), 'r+')).close()
    return false
  } catch (err) {
    if (missing(err)) return false
    const { code } = err as NodeJS.ErrnoException
    if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') return true
    throw err
  }
}

/**
 * Tell what holds a folder's command to end it and everything it started. On Windows that is a
 * file, which one still starting finds too; elsewhere a signal, and only to one that is there.
 */
export async function stopKept(folder: string): Promise<void> {
  if (process.platform === 'win32') return writeFile(join(folder, 'stop'), '')
  const keeper = await readPid(folder)
  if (keeper !== null && alive(keeper)) process.kill(keeper, 'SIGTERM')
}

/**
 * Whether a call's command was started: its spec is written before the keeper is, and the keeper
 * writes its pid first thing. A spec with no pid is a host that died between the two, or a keeper
 * not yet up: waited for briefly, then taken as never started.
 */
async function started(folder: string): Promise<boolean> {
  if (!existsSync(join(folder, 'spec.json'))) return false
  const until = Date.now() + STOP_MS
  while (Date.now() < until) {
    if ((await readPid(folder)) !== null || (await readExit(folder)) !== null) return true
    await pause(50)
  }
  return false
}

/**
 * Read what a command printed from `from`, hand it to the call, and return where it got to.
 * Whole bytes are read and decoded as a stream, so a character cut between two reads survives.
 */
async function drain(
  folder: string,
  from: number,
  decoder: StreamDecoder,
  api: ToolExecutionApi,
): Promise<number> {
  let handle: Awaited<ReturnType<typeof open>>
  try {
    handle = await open(join(folder, 'out'), 'r')
  } catch (err) {
    // Not made yet: the keeper opens it as it starts the command.
    if (missing(err)) return from
    throw err
  }
  try {
    const { size } = await handle.stat()
    if (size <= from) return from
    const bytes = Buffer.alloc(size - from)
    await handle.read(bytes, 0, bytes.length, from)
    const text = decoder.decode(bytes)
    if (text) api.output(text)
    return size
  } finally {
    await handle.close()
  }
}

/** The tool's result from how the command ended, worded as Pi Durable's `bash` words it. */
function resultOf(exit: KeptExit, folder: string, size: number, api: ToolExecutionApi) {
  if (exit.error) throw new Error(exit.error)
  if (exit.timedOut) throw new Error('Command timed out')
  if (exit.stopped) throw new Error('Command aborted')
  const exitCode = exit.code ?? (exit.signal ? 128 + (signalNumber(exit.signal) ?? 0) : 1)
  const retained = api.retainedOutput()
  const spilled = size > SPILL_BYTES || retained.truncated
  if (spilled) {
    api.diagnostic({
      severity: 'info',
      code: 'full_output',
      message: `Full output: ${join(folder, 'out')}`,
    })
  }
  const structuredOutput = {
    output: retained.text,
    truncated: retained.truncated,
    ...(spilled ? { fullOutputPath: join(folder, 'out') } : {}),
    exitCode,
  }
  if (exitCode === 0) return { structuredOutput }
  return {
    structuredOutput,
    isError: true,
    diagnostics: [
      {
        severity: 'error' as const,
        code: 'exit_code',
        message: `Command exited with code ${exitCode}`,
      },
    ],
  }
}

function signalNumber(name: string): number | undefined {
  const known: Record<string, number> = { SIGHUP: 1, SIGINT: 2, SIGKILL: 9, SIGTERM: 15 }
  return known[name]
}

/**
 * Pi Durable's `bash` arguments and one more: what the command does, in the model's own words, as
 * Claude Code's `bash` asks for. It is only drawn (`callWords`); without it the lane falls back to
 * reading the command.
 */
export function describedArguments(base: { parameters: unknown }) {
  const schema = base.parameters as { properties: Record<string, unknown> }
  return {
    ...schema,
    properties: {
      ...schema.properties,
      description: str({
        description:
          'What this command does, in a few words in the active voice, for whoever watches: "Run the tests", "Show what changed"',
      }),
    },
  }
}

/**
 * The line a command runs as: behind the search fence its environment declares
 * (`search-fence.ts`), and handed its project's shared build folder where one
 * is declared (`shared-builds.ts`), only where the shell is bash, whose
 * functions hold both. The command itself is unchanged, and so is anything
 * with neither declared.
 */
export function fencedLine(command: string, env: Record<string, string>, program: string): string {
  if (!/bash(?:\.exe)?$/i.test(program)) return command
  return `${fencePrelude(fenceIn(env[WORKER_ENV.fence]))}${buildsPrelude(buildsIn(env[WORKER_ENV.builds]))}${command}`
}

/** `bash`, held by a keeper: Pi Durable's own name, description and arguments, `replay: 'safe'`, and a `description` to be drawn by. */
export function keptBash(opts: KeptOptions): ToolRegistration {
  const base = createBashTool(BASH_OUTPUT)
  const tool = {
    ...base,
    parameters: describedArguments(base),
    replay: 'safe',
    async execute(
      args: { command: string; timeout?: number },
      api: ToolExecutionApi,
      context: Context,
    ) {
      if (args.timeout !== undefined && (!Number.isFinite(args.timeout) || args.timeout <= 0)) {
        throw new Error('Invalid timeout: must be a finite number of seconds')
      }
      // Chosen once, before anything runs: a rerun after a restart finds the same one.
      const id = await api.memo<string>(MEMO, `${opts.whose ?? ''}${randomUUID()}`, context)
      const folder = join(opts.dir, id)
      await mkdir(folder, { recursive: true, mode: 0o700 })
      let exit = await readExit(folder)
      if (!exit && !(await started(folder))) {
        const env = api.env as { cwd?: string } | undefined
        const runs = opts.envOf(String(api.conversationId))
        const program = await agentShell()
        const run = shellRun(fencedLine(args.command, runs, program), program)
        const line = (await opts.held?.(program, run.args)) ?? { shell: program, args: run.args }
        await startKept(
          folder,
          {
            ...line,
            cwd: env?.cwd ?? process.cwd(),
            deadline: args.timeout === undefined ? null : Date.now() + args.timeout * 1000,
          },
          { ...runs, ...opts.commits?.env, ...run.env },
        )
      }
      const decoder = new StreamDecoder()
      let read = 0
      const signal = context.abortSignal
      let stopping = false
      while (!exit) {
        read = await drain(folder, read, decoder, api)
        exit = await readExit(folder)
        if (exit) break
        if (signal?.aborted) {
          // The host is going and means the command to outlive it: nothing is stopped, and the
          // next host reads on from the same folder.
          if (opts.lettingGo()) throw new Error('the agent host let go of the command; it runs on')
          if (!stopping) {
            stopping = true
            await stopKept(folder)
            const until = Date.now() + STOP_MS
            while (!(await readExit(folder)) && Date.now() < until) await pause(50)
            throw new Error('Command aborted')
          }
        }
        // A keeper that is gone without a word died with its machine: the command went with it.
        const keeper = await readPid(folder)
        if (keeper !== null && !(await keeperAlive(folder, keeper)) && !(await readExit(folder))) {
          exit = {
            code: null,
            signal: null,
            timedOut: false,
            stopped: false,
            error: 'the command was lost: whatever held it ended without saying how it did',
          }
          break
        }
        await pause(POLL_MS)
      }
      read = await drain(folder, read, decoder, api)
      const tail = decoder.decode()
      if (tail) api.output(tail)
      const lines = (api.retainedOutput().text.match(/\n/g) ?? []).length
      const size = lines > SPILL_LINES ? SPILL_BYTES + 1 : read
      try {
        return resultOf(exit, folder, size, api)
      } finally {
        // Its output is kept for the model to read in full where it was long; anything else goes.
        // `force`: a folder already gone is no failure, and any other is thrown.
        if (size <= SPILL_BYTES)
          await rm(folder, { recursive: true, force: true, ...HELD_A_MOMENT })
      }
    },
  }
  const { commits } = opts
  if (!commits) return tool as unknown as ToolRegistration
  const recorded: typeof tool = {
    ...tool,
    execute: (args, api, context) =>
      commits.during(
        () => tool.execute(args, api, context),
        (shas) =>
          api.diagnostic({ severity: 'warn', code: 'tade_trailer', message: trailerSaid(shas) }),
      ),
  }
  return recorded as unknown as ToolRegistration
}

/** Finished calls left behind a day ago: their call was never run again to read them. */
export async function sweepCalls(
  dir: string,
  now = Date.now(),
  warn: (text: string) => void = () => {},
): Promise<void> {
  let names: string[]
  try {
    names = await readdir(dir)
  } catch (err) {
    // No call was ever kept here.
    if (missing(err)) return
    throw err
  }
  for (const name of names) {
    const folder = join(dir, name)
    try {
      // An agent's ref trace (`commits-made.ts`), left by a host that never closed it.
      if (name.endsWith('.trace')) {
        if (now - (await stat(folder)).mtimeMs >= SWEEP_MS) await rm(folder, { force: true })
        continue
      }
      const pid = await readPid(folder)
      if (pid !== null && (await keeperAlive(folder, pid))) continue
      if (now - (await stat(folder)).mtimeMs < SWEEP_MS) continue
      await rm(folder, { recursive: true, force: true })
    } catch (err) {
      // One folder that could not be looked at is said, and left for the next sweep.
      if (!missing(err)) warn(`could not sweep ${folder}: ${(err as Error).message}`)
    }
  }
}
