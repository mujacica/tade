import { lstat, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { ifMissing } from '@tade/harnesses-core'
import { sessionIdFor } from './transcript.ts'

// The temporary folder Claude Code gives one session: its scratchpad, and what
// its background commands printed.
//
// `<base>/claude-<uid>/<the folder it works in>/<session id>`, where the base
// is `CLAUDE_CODE_TMPDIR` or `/tmp` and never `$TMPDIR`. Read out of 2.1.326
// and held against the one installed by `live-lane.test.ts`: should a later
// one move it, this finds nothing there and nothing is deleted.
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

/**
 * The temporary folder of a task's session in `cwd`, or null where there is
 * none. Each step down is looked at as it is and never through a link, and has
 * to be this person's own: something else in its place is thrown, since what
 * this names is deleted.
 */
export async function scratchFor(
  task: string,
  cwd: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<string | null> {
  const uid = process.getuid?.()
  if (uid === undefined) return null
  const works = (await realpath(cwd).catch(ifMissing(cwd))).normalize('NFC')
  let at: string | null = await realpath(env.CLAUDE_CODE_TMPDIR || '/tmp').catch(ifMissing(null))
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
