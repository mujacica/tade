import { lstat, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { ifMissing } from '@tade/harnesses-core'
import { sessionIdFor } from './transcript.ts'

// The temporary folder Claude Code gives one session: its scratchpad, and what
// its background commands printed.
//
// `<base>/claude-<uid>/<the folder it works in>/<session id>`, where the base
// is `CLAUDE_CODE_TMPDIR`, or else the system's own temporary folder
// (`$TMPDIR`, as `os.tmpdir()` reads it). Read out of 2.1.334 and held against
// the one installed by `live-lane.test.ts`: should a later one move it, this
// finds nothing there and nothing is deleted. 2.1.326 used `/tmp` and never
// `$TMPDIR`, and an agent it started may still be here, so both are looked in.
//
// The two folders above it are every session's, which is why this only ever
// answers with the last one: 212 of them filled a Mac by 2 December 2026.

/** Past this many characters Claude Code cuts a folder's name and adds a hash of the whole. */
const LONGEST = 200

/** The name Claude Code files a folder it works in under: its path, all but letters and digits a dash. */
export function filedAs(cwd: string): string {
  const name = cwd.replace(/[^a-zA-Z0-9]/g, '-')
  if (name.length <= LONGEST) return name
  let hash = 0
  for (let at = 0; at < cwd.length; at++) hash = ((hash << 5) - hash + cwd.charCodeAt(at)) | 0
  return `${name.slice(0, LONGEST)}-${Math.abs(hash).toString(36)}`
}

/** Where Claude Code may keep every session's folders, as `env` has it: now, and before 2.1.334. */
export function basesIn(env: Readonly<Record<string, string | undefined>>): string[] {
  if (env.CLAUDE_CODE_TMPDIR) return [env.CLAUDE_CODE_TMPDIR]
  return [env.TMPDIR || env.TMP || env.TEMP || '/tmp', '/tmp']
}

/**
 * The temporary folder of a task's session in `cwd`, or null where there is
 * none. One that was open under both an old Claude Code and a new one may have
 * two: that is thrown, so neither goes without the other being said.
 */
export async function scratchFor(
  task: string,
  cwd: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<string | null> {
  const uid = process.getuid?.()
  if (uid === undefined) return null
  const works = (await realpath(cwd).catch(ifMissing(cwd))).normalize('NFC')
  const found = new Set<string>()
  for (const base of basesIn(env)) {
    const one = await scratchUnder(resolve(works, base), works, task, uid)
    if (one !== null) found.add(one)
  }
  const [only = null, other] = found
  if (other !== undefined) {
    throw new Error(`its session has two folders, ${only} and ${other}, so both are left alone`)
  }
  return only
}

/**
 * The same under one base. Each step down is looked at as it is and never through a link, and has
 * to be this person's own: something else in its place is thrown, since what
 * this names is deleted.
 */
async function scratchUnder(
  base: string,
  works: string,
  task: string,
  uid: number,
): Promise<string | null> {
  let at: string | null = await realpath(base).catch(ifMissing(null))
  for (const name of [`claude-${uid}`, filedAs(works), sessionIdFor(task)]) {
    if (at === null) return null
    at = join(at, name)
    const there = await lstat(at).catch(ifMissing(null))
    if (there === null) return null
    if (!there.isDirectory()) throw new Error(`${at} is not a folder, so it is left alone`)
    if (there.uid !== uid) throw new Error(`${at} belongs to somebody else, so it is left alone`)
  }
  return at
}
