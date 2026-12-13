import { readdir, readFile, readlink, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { runProgram, stringEnv } from '@tade/core'
import { WORKER_ENV } from '@tade/harnesses-core'

// Whether anything still runs that a removed task's temporary folder belongs to.
//
// A closed lane is not the end of what it started: a dev server an agent put in
// the background leaves the lane's process group and its parent, and its
// folder may not go from under it. Two things give one away, and either is
// enough: the task's name in its environment, which everything a lane starts
// inherits (`WORKER_ENV.task`), and a file or a working directory inside the
// folder — which is also how a process of somebody else's is seen using it.
//
// An environment is read for that one name and nothing else of it is kept.

/** How long one look may take: `lsof` over a busy Mac is four seconds. */
const LOOK_MS = 60_000

/** What was found: a process, or why nobody could tell. Null is nothing running. */
export type Held = { pid: number } | { unknown: string } | null

export async function heldBy(task: string, folder: string, signal: AbortSignal): Promise<Held> {
  try {
    return process.platform === 'linux'
      ? await heldOnLinux(task, folder)
      : await heldHere(task, folder, signal)
  } catch (err) {
    return { unknown: err instanceof Error ? err.message : String(err) }
  }
}

const inside = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`)

/** macOS: `ps` for the environments, `lsof` for what is open. */
async function heldHere(task: string, folder: string, signal: AbortSignal): Promise<Held> {
  const look = async (command: string, args: string[]) => {
    const ran = await runProgram(command, args, {
      timeoutMs: LOOK_MS,
      signal,
      env: { ...stringEnv(process.env), LC_ALL: 'C' },
    })
    // Never what it printed: an environment holds keys.
    if (ran.missing) throw new Error(`there is no ${command} on this machine`)
    if (ran.timedOut) throw new Error(`${command} took too long`)
    return ran
  }
  // Its own processes, with their environments after their command lines.
  const ps = await look('ps', ['-xwwE', '-o', 'pid=,command='])
  if (ps.code !== 0) throw new Error(`ps exited ${ps.code}`)
  const name = ` ${WORKER_ENV.task}=${task}`
  for (const line of ps.stdout.split('\n')) {
    const at = line.indexOf(name)
    if (at < 0) continue
    const after = line[at + name.length]
    if (after === undefined || after === ' ') return { pid: Number.parseInt(line, 10) }
  }
  // It exits 1 where one file of one process could not be read, which is
  // ordinary: what says it did not look is having listed nothing at all.
  const uid = String(process.getuid?.() ?? '')
  const open = await look('lsof', ['-n', '-P', '-w', '-u', uid, '-Fpn'])
  if (!open.stdout.startsWith('p')) throw new Error(`lsof exited ${open.code}`)
  let pid = 0
  for (const line of open.stdout.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1))
    else if (line.startsWith('n') && inside(line.slice(1), folder)) return { pid }
  }
  return null
}

/** Linux: each of this person's processes, out of `/proc`. */
async function heldOnLinux(task: string, folder: string): Promise<Held> {
  const uid = process.getuid?.()
  const marks = `${WORKER_ENV.task}=${task}`
  // A process that went while it was looked at, or that keeps itself to
  // itself, is nothing found; a `/proc` that cannot be listed is thrown.
  const unseen = (answer: string) => (problem: unknown) => {
    const code = (problem as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ESRCH' || code === 'EACCES' || code === 'EPERM') {
      return answer
    }
    throw problem
  }
  for (const name of await readdir('/proc')) {
    if (!/^\d+$/.test(name)) continue
    const dir = join('/proc', name)
    const owner = await stat(dir).then((one) => String(one.uid), unseen(''))
    if (owner !== String(uid)) continue
    const environment = await readFile(join(dir, 'environ'), 'utf8').catch(unseen(''))
    if (environment.split('\0').includes(marks)) return { pid: Number(name) }
    if (inside(await readlink(join(dir, 'cwd')).catch(unseen('')), folder)) {
      return { pid: Number(name) }
    }
    const files = await readdir(join(dir, 'fd')).then((all) => all.join(' '), unseen(''))
    for (const fd of files.split(' ')) {
      if (fd && inside(await readlink(join(dir, 'fd', fd)).catch(unseen('')), folder)) {
        return { pid: Number(name) }
      }
    }
  }
  return null
}

/** A session id, as a harness names a session's folder and puts it on a command line. */
const SESSION_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g

/**
 * Which of many session folders anything still uses, in one look at every
 * process of this person's: the disk sweep's question (`sweep.ts`), asked of a
 * thousand folders at once, where `heldBy` is asked of one.
 *
 * A folder is held where a process names its session anywhere in its command
 * line or environment — a Claude Code started on it, a browser whose profile
 * is in it — or has a file or its working directory inside it. A look that
 * could not be had is `unknown`, and the sweep then takes none of them.
 */
export async function heldAmong(
  folders: readonly string[],
  signal: AbortSignal,
): Promise<{ held: Set<string> } | { unknown: string }> {
  const sessions = new Map(folders.map((folder) => [folder.split('/').at(-1) ?? '', folder]))
  const all = new Set(folders)
  const held = new Set<string>()
  const named = (text: string) => {
    for (const id of text.match(SESSION_ID) ?? []) {
      const folder = sessions.get(id)
      if (folder !== undefined) held.add(folder)
    }
  }
  const open = (path: string) => {
    // Every folder above the path, nearest first: one of them may be a session's.
    for (let at = path; at.length > 1; at = at.slice(0, Math.max(at.lastIndexOf('/'), 1))) {
      if (all.has(at)) {
        held.add(at)
        return
      }
    }
  }
  try {
    if (process.platform === 'linux') await everyProcessOnLinux(named, open)
    else await everyProcessHere(named, open, signal)
    return { held }
  } catch (err) {
    return { unknown: err instanceof Error ? err.message : String(err) }
  }
}

async function everyProcessHere(
  named: (text: string) => void,
  open: (path: string) => void,
  signal: AbortSignal,
): Promise<void> {
  const look = async (command: string, args: string[]) => {
    const ran = await runProgram(command, args, {
      timeoutMs: LOOK_MS,
      signal,
      env: { ...stringEnv(process.env), LC_ALL: 'C' },
    })
    // Never what it printed: an environment holds keys.
    if (ran.missing) throw new Error(`there is no ${command} on this machine`)
    if (ran.timedOut) throw new Error(`${command} took too long`)
    return ran
  }
  const ps = await look('ps', ['-xwwE', '-o', 'pid=,command='])
  if (ps.code !== 0) throw new Error(`ps exited ${ps.code}`)
  named(ps.stdout)
  const uid = String(process.getuid?.() ?? '')
  const files = await look('lsof', ['-n', '-P', '-w', '-u', uid, '-Fn'])
  if (!files.stdout.startsWith('p')) throw new Error(`lsof exited ${files.code}`)
  for (const line of files.stdout.split('\n')) if (line.startsWith('n/')) open(line.slice(1))
}

async function everyProcessOnLinux(
  named: (text: string) => void,
  open: (path: string) => void,
): Promise<void> {
  const uid = String(process.getuid?.())
  const unseen = (answer: string) => (problem: unknown) => {
    const code = (problem as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ESRCH' || code === 'EACCES' || code === 'EPERM') {
      return answer
    }
    throw problem
  }
  for (const name of await readdir('/proc')) {
    if (!/^\d+$/.test(name)) continue
    const dir = join('/proc', name)
    if ((await stat(dir).then((one) => String(one.uid), unseen(''))) !== uid) continue
    named(await readFile(join(dir, 'cmdline'), 'utf8').catch(unseen('')))
    named(await readFile(join(dir, 'environ'), 'utf8').catch(unseen('')))
    const cwd = await readlink(join(dir, 'cwd')).catch(unseen(''))
    if (cwd) open(cwd)
    const fds = await readdir(join(dir, 'fd')).catch((problem: unknown) => {
      unseen('')(problem)
      return [] as string[]
    })
    for (const fd of fds) {
      const path = await readlink(join(dir, 'fd', fd)).catch(unseen(''))
      if (path.startsWith('/')) open(path)
    }
  }
}
