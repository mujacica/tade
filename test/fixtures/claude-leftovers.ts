import type { Stats } from 'node:fs'
import { lstat, readdir, readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { ifMissing, jsonOf, type ScratchSession } from '../../packages/harnesses/core/src/index.ts'
import { claudeSessionIdFor as sessionIdFor } from './old-harnesses.ts'

// What Claude Code left on the disk past an agent (`HarnessLeftovers`), as Tade's Claude Code
// harness listed it. That harness is gone; this copy is kept for the sweep's tests, which use it as
// a real lister over folders laid out as Claude Code laid them out, until they are moved onto a
// durable agent's leftovers.
//
// The original's notes, as they were:
//
// **Every session's temporary folder**: `<base>/claude-<uid>/<the folder it
// works in>/<session id>` (`scratch.ts`). 1,158 of them, 13 GB, were left on
// one Mac by 13 December 2026 — sessions of chats, subagents and test runs, and
// tasks whose folder was kept at removal because a process was still running,
// which nothing ever looked at again. Only a folder named like a session is
// listed: anything else an agent put in the base is somebody's, not a session's.
//
// **Whether one is live** is Claude Code's own answer: every interactive
// process writes `<config>/sessions/<pid>.json` naming its session, and a pid
// still running is a session still open. The sweep asks more than this — Tade's
// lanes, every command line, every open file — and this is the one that also
// sees sessions somebody started in a terminal of their own.
//
// **A task's conversation** is `<config>/projects/<the folder>/<session>.jsonl`,
// and `<session>/` beside it holds its subagents and saved tool answers.

/** A session id as Claude Code names its folders: a UUID. */
const SESSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** The most entries read under one folder to say when it last changed. */
const MOST_LOOKED = 400

/** Where Claude Code may keep every session's folders, as `env` has it: now, and before 2.1.334. */
function basesIn(env: Readonly<Record<string, string | undefined>>): string[] {
  if (env.CLAUDE_CODE_TMPDIR) return [env.CLAUDE_CODE_TMPDIR]
  return [env.TMPDIR || env.TMP || env.TEMP || '/tmp', '/tmp']
}

/** Every session folder under the bases `env` names, with whether `configDir` says it is open. */
export async function scratchesIn(
  env: Readonly<Record<string, string | undefined>>,
  configDir: string,
): Promise<ScratchSession[]> {
  const uid = process.getuid?.()
  if (uid === undefined) return []
  const live = await liveSessions(configDir)
  const found = new Map<string, ScratchSession>()
  const roots = new Set<string>()
  for (const base of basesIn(env)) {
    // `$TMPDIR` and `/tmp` are often the same place by another name.
    const root: string | null = await realpath(join(base, `claude-${uid}`)).catch(ifMissing(null))
    if (root === null || roots.has(root)) continue
    roots.add(root)
    const there: Stats = await lstat(root)
    if (!there.isDirectory() || there.uid !== uid) continue
    for (const works of await readdir(root, { withFileTypes: true })) {
      if (!works.isDirectory()) continue
      const dir = join(root, works.name)
      for (const one of await readdir(dir, { withFileTypes: true }).catch(ifMissing([]))) {
        if (!one.isDirectory() || !SESSION.test(one.name)) continue
        const folder = join(dir, one.name)
        const stat = await lstat(folder).catch(ifMissing(null))
        if (stat === null || stat.uid !== uid) continue
        found.set(folder, {
          folder,
          session: one.name,
          touched: await touchedIn(folder, stat.mtimeMs),
          live: live.has(one.name),
        })
      }
    }
  }
  return [...found.values()]
}

/**
 * The newest change at a folder's top two levels: a background command writing
 * its output changes the file, never the folder above it.
 */
async function touchedIn(folder: string, own: number): Promise<number> {
  let newest = own
  let looked = 0
  for (const one of await readdir(folder, { withFileTypes: true }).catch(ifMissing([]))) {
    if (++looked > MOST_LOOKED) break
    const path = join(folder, one.name)
    const stat = await lstat(path).catch(ifMissing(null))
    if (stat === null) continue
    newest = Math.max(newest, stat.mtimeMs)
    if (!one.isDirectory()) continue
    for (const inner of await readdir(path).catch(ifMissing([]))) {
      if (++looked > MOST_LOOKED) break
      const at = await lstat(join(path, inner)).catch(ifMissing(null))
      if (at !== null) newest = Math.max(newest, at.mtimeMs)
    }
  }
  return newest
}

/** The sessions Claude Code says a running process of its has open, out of `<config>/sessions`. */
export async function liveSessions(configDir: string): Promise<Set<string>> {
  const live = new Set<string>()
  const dir = join(configDir, 'sessions')
  for (const name of await readdir(dir).catch(ifMissing([]))) {
    if (!name.endsWith('.json')) continue
    // A file being written as it is read is no session: the next sweep reads it whole.
    const said = (await readFile(join(dir, name), 'utf8').then(jsonOf, ifMissing(null))) as {
      sessionId?: unknown
      pid?: unknown
    } | null
    if (typeof said?.sessionId !== 'string' || typeof said.pid !== 'number') continue
    if (running(said.pid)) live.add(said.sessionId)
  }
  return live
}

/** Whether a process is there: one that is somebody else's is there too. */
function running(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * A task's conversation and what is kept beside it, in every folder under
 * `<config>/projects` — the task may have worked in more than one.
 */
export async function conversationFilesOf(task: string, configDir: string): Promise<string[]> {
  const session = sessionIdFor(task)
  const root = join(configDir, 'projects')
  const out: string[] = []
  for (const dir of await readdir(root).catch(ifMissing([]))) {
    for (const name of [`${session}.jsonl`, `${session}.jsonl.gz`, session]) {
      const path = join(root, dir, name)
      if ((await lstat(path).catch(ifMissing(null))) !== null) out.push(path)
    }
  }
  return out
}
