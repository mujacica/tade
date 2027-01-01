import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { open, realpath, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { rename } from '@tade/core/rename'
import {
  blobOf,
  lineEndsOf,
  Moved,
  NotOffered,
  NotThere,
  type Outcome,
  SOURCE_MOST,
  type WebActing,
} from '@tade/web'
import { gone, openedIn, type TreesHeld, treeAt, wholeOf, within } from './web-trees.ts'

// The window's end of a file edited on a page (`save`): all of it written
// where it is still what the page opened.
//
// **The blob's id is the revision.** The page was shown the file's bytes and
// their id (`source`, `blobOf`); the act carries that id as `was`, and the file
// is read again here and refused where its bytes are another's — an agent that
// wrote it since, or somebody at the keyboard. It is asked twice: once before
// anything is written, and again just before the new bytes take its place, with
// nothing awaited between that look and the rename but the rename.
//
// **Where it is, is asked again too**: the tree is the window's own answer for
// the project or the task, the path is followed through every link and must
// stay inside it (`within`), git's own folder is never one, and a file is only
// a file (`O_NOFOLLOW`). Nothing new is made: a path that is not a file there
// is `NotThere`.
//
// **Written whole and in one move**: the new bytes go to a file of their own
// beside it, with its mode, and are renamed over it, so a reader never sees half
// of either. Its lines end as the file's did, which is the one change made to
// what the person wrote: a text box gives `\n` alone.

export type SaveActing = Pick<WebActing, 'save'>

export interface SaveDeps {
  held: Pick<TreesHeld, 'config' | 'live'>
  /** Look again soon: something in this task's tree changed. */
  hurry(task: string): void
}

export function saveActing(deps: SaveDeps): SaveActing {
  // One save of a file at a time: two presses at once must not both pass the look.
  const busy = new Set<string>()
  return {
    async save(call) {
      const key = [call.project, call.task, call.path].join('\0')
      if (busy.has(key)) throw new Moved(`${call.path} is being saved`, call.was)
      busy.add(key)
      try {
        return await save(deps, call)
      } finally {
        busy.delete(key)
      }
    },
  }
}

async function save(deps: SaveDeps, call: Parameters<WebActing['save']>[0]): Promise<Outcome> {
  const tree = await treeAt(deps.held, call)
  if (tree === null) throw new NotThere(`there is no tree of ${call.task || call.project} here`)
  const real = await within(tree.root, call.path)
  const there = real === null ? null : await read(real)
  if (real === null || there === null) throw new NotThere(`there is no file ${call.path} there`)
  const now = blobOf(there.bytes)
  if (now !== call.was) throw new Moved(`${call.path} changed since it was opened`, now)
  const ends = lineEndsOf(there.bytes.toString('utf8'))
  if (ends === 'mixed') throw new NotOffered(`the lines of ${call.path} end in more than one way`)
  const bytes = Buffer.from(ends === 'crlf' ? call.text.replaceAll('\n', '\r\n') : call.text)
  if (bytes.length > SOURCE_MOST) throw new NotOffered(`that is too much to write from here`)
  const rev = blobOf(bytes)
  if (rev === now) return { did: false, rev, said: `${call.path} was already so` }
  await writeOver(real, bytes, there.mode, call.was)
  if (tree.head.task !== '') deps.hurry(tree.head.task)
  return { did: true, rev, said: `Saved ${call.path}` }
}

/** All of a file and its mode, or null where it is not a file there now. */
async function read(real: string): Promise<{ bytes: Buffer; mode: number } | null> {
  const handle = await openedIn(real).catch(gone)
  if (handle === null) return null
  const mode = (await handle.stat().finally(() => handle.close())).mode
  const bytes = await wholeOf(real).catch(gone)
  return bytes === null ? null : { bytes, mode }
}

/** The new bytes in a file of their own beside it, renamed over it where it is still `was`. */
async function writeOver(real: string, bytes: Buffer, mode: number, was: string): Promise<void> {
  const folder = dirname(real)
  const temp = join(folder, `.${basename(real)}.tade-${randomBytes(6).toString('hex')}`)
  const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW
  const handle = await open(temp, flags, 0o600)
  try {
    try {
      await handle.writeFile(bytes)
      await handle.chmod(mode & 0o7777)
      await handle.sync()
    } finally {
      await handle.close()
    }
    // Asked again with nothing written over it yet: the folder is where it was,
    // and the file is still what the page opened.
    if ((await realpath(folder)) !== folder) throw new NotThere('the folder it is in moved')
    const now = blobOf(await wholeOf(real))
    if (now !== was) throw new Moved(`${basename(real)} changed while it was being saved`, now)
    await rename(temp, real)
  } catch (err) {
    // Where the half-written file cannot be taken away either, both are said,
    // what went wrong first: it is left in the project's tree for somebody to find.
    await rm(temp, { force: true }).catch((left: unknown) => {
      throw new Error(
        `${messageOf(err)}; and ${basename(temp)} beside it could not be taken away (${messageOf(left)})`,
        { cause: err },
      )
    })
    throw err
  }
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
