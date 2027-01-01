import { lstat } from 'node:fs/promises'
import { isBelow, type RunResult, runProgram, savedDir, stringEnv, type TaskId } from '@tade/core'
import { ifMissing, type WorkerAdapter } from '@tade/harnesses-core'
import type { EventStore } from './events.ts'
import type { LaneRecord } from './registry.ts'
import { taskGone } from './run-files.ts'
import { heldBy } from './scratch-holders.ts'
import { saveUnfinished } from './scratch-save.ts'

// The temporary folder a removed task's agent was given, which nothing took
// away: 212 of them filled a Mac by 2 December 2026, mostly clones and what was
// built in them.
//
// Which folder it is, is the harness's answer (`WorkerAdapter.scratch`), asked
// while the folder the agent worked in is still there; a harness that gives a
// session none of its own answers nothing. What is unfinished in it is saved
// first (`scratch-save.ts`), and everything that cannot be told keeps it: a
// process still running, a checkout git cannot read, a disk mounted in it.
//
// It is all other programs doing the work, with a deadline for the whole, so
// removing a task never waits for it and the window never draws slower. A
// folder that was kept is kept for good: old ones are never swept.

/** The whole of one folder: the looking, the saving and the deleting. */
export const SETTLE_MS = 15 * 60_000
/** How long a closed lane's processes are given to end before it counts as still running. */
export const GOING_MS = 20_000
const AGAIN_MS = 1_000
/** How long closing waits for one that was stopped to be written down. */
const STOP_MS = 5_000
/** Reading the size of what is left, once it was stopped. */
const SIZE_MS = 60_000

/** A folder a harness says is one task's session's alone. */
export interface Scratch {
  harness: string
  folder: string
  /** Which folder it was when it was asked about, so nothing put in its place is ever deleted. */
  ino: number
  dev: number
}

/** A folder nobody could tell about: what the harness said instead of naming one. */
export interface Untold {
  harness: string
  why: string
}

export interface ScratchHome {
  home: string
  log: Pick<EventStore, 'append'>
  lanes: () => readonly LaneRecord[]
}

/**
 * The folders every harness says a task's session was given, wherever its
 * agent worked. Asked of each of them, since a task may have run in several.
 */
export async function scratchOf(
  adapters: readonly WorkerAdapter[],
  task: string,
  cwds: readonly string[],
): Promise<(Scratch | Untold)[]> {
  const found = new Map<string, Scratch | Untold>()
  for (const adapter of adapters) {
    if (!adapter.capabilities.scratch) continue
    for (const cwd of new Set(cwds)) {
      try {
        const folder = await adapter.scratch(task as TaskId, cwd)
        if (folder === null) continue
        const { ino, dev } = await lstat(folder)
        found.set(folder, { harness: adapter.id, folder, ino, dev })
      } catch (err) {
        found.set(`${adapter.id}\0${cwd}`, { harness: adapter.id, why: message(err) })
      }
    }
  }
  return [...found.values()]
}

/**
 * The folders being settled, one at a time however many tasks go at once: each
 * is a walk of a folder of gigabytes. Closing stops the one under way and
 * leaves the rest, each written down as kept.
 */
export class Scratches {
  private readonly deps: ScratchHome
  private readonly over = new AbortController()
  private going: Promise<void> = Promise.resolve()
  /** A journal that could not be written to, for whoever closes: there is nowhere else to say it. */
  private trouble: { err: unknown } | null = null

  constructor(deps: ScratchHome) {
    this.deps = deps
  }

  settle(task: string, root: string, found: readonly (Scratch | Untold)[]): void {
    for (const one of found) {
      this.going = this.going
        .then(() => settleScratch(this.deps, one, { task, root, signal: this.over.signal }))
        .catch((err) => {
          this.trouble ??= { err }
        })
    }
  }

  settled(): Promise<void> {
    return this.going
  }

  async close(): Promise<void> {
    this.over.abort()
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<void>((done) => {
      timer = setTimeout(done, STOP_MS)
    })
    await Promise.race([this.going, late])
    clearTimeout(timer)
    if (this.trouble) throw this.trouble.err
  }
}

/** What settling one folder needs beside it. */
export interface SettleAsk {
  task: string
  /** The project's checkout, where commits that are in it are safe. */
  root: string | null
  /** Stops it wherever it is: the window is closing. */
  signal: AbortSignal
  /** For tests: `GOING_MS`. */
  going?: number
  /** For tests: the most patches may come to. */
  most?: number
}

/**
 * Save what is unfinished in one folder, then delete it, and write down what
 * came of it. Never throws for the folder's sake: what goes wrong keeps it, and
 * is the reason written down. A journal that cannot be written to is thrown.
 */
export async function settleScratch(
  deps: ScratchHome,
  one: Scratch | Untold,
  ask: SettleAsk,
): Promise<void> {
  if (!('folder' in one)) {
    await kept(deps, ask.task, { harness: one.harness, folder: null, why: one.why })
    return
  }
  const { harness, folder } = one
  const signal = AbortSignal.any([ask.signal, AbortSignal.timeout(SETTLE_MS)])
  let saved: string | null = null
  let began = false
  let bytes: number | null = null
  try {
    signal.throwIfAborted()
    await guardTask(deps, ask.task)
    await guardOver(ask, folder, signal)
    await guardItself(one)
    await guardMounts(folder, signal)
    bytes = await sizeOf(folder, signal)
    const work = await saveUnfinished({
      folder,
      to: savedDir(deps.home, ask.task),
      root: ask.root,
      signal,
      ...(ask.most === undefined ? {} : { most: ask.most }),
    })
    saved = work.at
    if (work.at) {
      await deps.log.append({
        type: 'scratch_saved',
        task: ask.task,
        detail: { harness, folder, saved, checkouts: work.checkouts, bytes: work.bytes },
      })
    }
    // Saving takes a while, and something may have started in it since.
    await guardTask(deps, ask.task)
    await guardOver({ ...ask, going: 0 }, folder, signal)
    await guardItself(one)
    began = true
    await remove(folder, signal)
    await deps.log.append({
      type: 'scratch_deleted',
      task: ask.task,
      detail: { harness, folder, bytes, saved },
    })
  } catch (err) {
    const why = ask.signal.aborted
      ? 'Tade closed before it was done'
      : signal.aborted
        ? `it took longer than ${SETTLE_MS / 60_000} minutes`
        : message(err)
    let more = ''
    if (began) bytes = null
    if (bytes === null && !ask.signal.aborted) {
      const closing = AbortSignal.any([ask.signal, AbortSignal.timeout(SIZE_MS)])
      bytes = await sizeOf(folder, closing).catch((problem) => {
        more = `; ${message(problem)}`
        return null
      })
    }
    await kept(deps, ask.task, {
      harness,
      folder,
      why: `${why}${more}`,
      bytes,
      saved,
      deleted: began,
    })
  }
}

async function kept(
  deps: ScratchHome,
  task: string,
  what: {
    harness: string
    folder: string | null
    why: string
    bytes?: number | null
    saved?: string | null
    deleted?: boolean
  },
): Promise<void> {
  await deps.log.append({
    type: 'scratch_kept',
    task,
    detail: {
      harness: what.harness,
      folder: what.folder,
      why: what.why,
      ...(typeof what.bytes === 'number' ? { bytes: what.bytes } : {}),
      saved: what.saved ?? null,
      deleted: what.deleted === true,
    },
  })
}

// --- what keeps one

/** The task is gone and no lane of its runs or waits to be opened again: the rule its run files go by. */
async function guardTask(deps: ScratchHome, task: string): Promise<void> {
  if (!(await taskGone(deps.home, task))) throw new Error('the task is still there')
  const lane = deps.lanes().find((one) => one.task === task && (one.alive || one.lost))
  if (lane) throw new Error(`its lane ${lane.id} is still running`)
}

/** Nothing its lane started still runs, given a moment to end. */
async function guardOver(ask: SettleAsk, folder: string, signal: AbortSignal): Promise<void> {
  const until = Date.now() + (ask.going ?? GOING_MS)
  for (;;) {
    const held = await heldBy(ask.task, folder, signal)
    if (held === null) return
    if ('unknown' in held) {
      throw new Error(`whether anything still runs in it could not be told: ${held.unknown}`)
    }
    if (Date.now() >= until || signal.aborted) {
      throw new Error(`a process of its agent’s, ${held.pid}, is still running`)
    }
    await new Promise((again) => setTimeout(again, AGAIN_MS))
  }
}

/** It is the folder the harness named: itself a folder, and the same one. */
async function guardItself(one: Scratch): Promise<void> {
  const now = await lstat(one.folder)
  if (!now.isDirectory() || now.ino !== one.ino || now.dev !== one.dev) {
    throw new Error('something else is in its place now')
  }
}

/** No disk is mounted inside it: deleting would go on into that disk. */
async function guardMounts(folder: string, signal: AbortSignal): Promise<void> {
  if ((await mountsIn(signal)).some((at) => isBelow(at, folder))) {
    throw new Error('a disk is mounted inside it')
  }
}

/** Where every disk is mounted, as `mount` lists them; thrown where it could not. */
export async function mountsIn(signal: AbortSignal): Promise<string[]> {
  const ran = await run('mount', [], signal)
  if (ran.code !== 0) throw new Error(`what is mounted could not be listed: ${said(ran)}`)
  return ran.stdout.split('\n').flatMap((line) => {
    // Linux says `on /x type ext4 (…)`, macOS `on /x (apfs, …)`.
    const at = / on (.+?) type \S+ \(/.exec(line)?.[1] ?? / on (.+?) \(/.exec(line)?.[1]
    return at ? [at] : []
  })
}

// --- the folder itself

/** How much of the disk it takes. */
export async function sizeOf(folder: string, signal: AbortSignal): Promise<number> {
  const ran = await run('du', ['-sk', folder], signal)
  const blocks = /^(\d+)\s/.exec(ran.stdout)?.[1]
  if (ran.code !== 0 || blocks === undefined) {
    throw new Error(`its size could not be read: ${said(ran)}`)
  }
  return Number(blocks) * 1024
}

/**
 * Delete it: `rm` follows no link, so nothing outside it is reached. Folders an
 * agent made read-only — a Go module cache is — are opened first where the
 * first try could not go into them.
 */
export async function remove(folder: string, signal: AbortSignal): Promise<void> {
  let ran = await run('rm', ['-rf', '--', folder], signal)
  if (ran.code !== 0 && !signal.aborted) {
    await run('find', ['-P', folder, '-type', 'd', '-exec', 'chmod', 'u+rwx', '{}', '+'], signal)
    ran = await run('rm', ['-rf', '--', folder], signal)
  }
  if (signal.aborted) throw new Error('it was stopped part way')
  if ((await lstat(folder).catch(ifMissing(null))) !== null) {
    throw new Error(`it could not be deleted: ${said(ran)}`)
  }
}

/** A program with nothing but the folder as its business, from a folder that stays. */
function run(command: string, args: readonly string[], signal: AbortSignal): Promise<RunResult> {
  return runProgram(command, args, {
    // Until it is stopped: the deadline is the whole settling's.
    timeoutMs: SETTLE_MS,
    signal,
    cwd: '/',
    env: { ...stringEnv(process.env), LC_ALL: 'C' },
  })
}

function said(ran: RunResult): string {
  return ran.stderr.trim().split('\n').at(0) || `it exited ${ran.code}`
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
