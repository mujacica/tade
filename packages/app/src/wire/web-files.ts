import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, stat, utimes, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { forgetOldPictures, orchestratorAttachments, printable } from '@tade/core'
import { narrow } from '@tade/core/private'
import { rename } from '@tade/core/rename'
import { FILE_ID, type SaidPicture, TooMuch } from '@tade/web'
import { saidFile } from '../away.ts'
import { IMAGE_MAX_BYTES, imageType } from '../images.ts'
import type { Transcript } from '../transcript.ts'

// What a paired device hands Tade with its words: a picture or a file, kept
// where a picture pasted at the line is (`orchestratorAttachments`) and for as
// long — a week after it was written, as the next one is.
//
// **A file's id is its content and its name**, so one sent again after a lost
// signal is the same file and not a second, and the id a page holds is only
// ever compared with what is in the folder: no path is built out of it.
//
// Bounded altogether as well as each: a device is the person's own, and a page
// that went wrong should still not be able to fill their disk.

/** How much of what devices handed over is kept at once. */
export const KEPT_BYTES = 300 * 1024 * 1024

/** A name as a file's, so no word of it is a folder, an option or a control character. */
export function safeName(said: string): string {
  const name = printable(said)
    .replace(/[^\p{L}\p{N}._ -]+/gu, '-')
    .replace(/^[.\- ]+/, '')
    .trim()
  // Its end is kept, because what a file is called ends in what kind it is.
  return name === '' ? 'file' : name.slice(-80)
}

export interface KeptFiles {
  keep(name: string, bytes: Buffer): Promise<string>
  path(id: string): Promise<string | null>
}

/** The files devices handed over, in this home. */
export function keptFiles(home: string, now: () => number = Date.now): KeptFiles {
  const folder = orchestratorAttachments(home)
  const find = async (id: string): Promise<string | null> => {
    if (!FILE_ID.test(id)) return null
    const held = (await namesIn(folder)).find((name) => name.startsWith(`${id}-`))
    return held === undefined ? null : join(folder, held)
  }
  return {
    path: find,
    async keep(name, bytes) {
      const called = safeName(name)
      const id = createHash('sha256')
        .update(called)
        .update('\0')
        .update(bytes)
        .digest('hex')
        .slice(0, 24)
      await mkdir(folder, { recursive: true, mode: 0o700 })
      await narrow(folder, 0o700)
      forgetOldPictures(folder, now())
      const held = await find(id)
      if (held !== null) {
        // Sent again is wanted again, so it is kept a week from now.
        await utimes(held, new Date(now()), new Date(now()))
        return id
      }
      if ((await sizeOf(folder)) + bytes.length > KEPT_BYTES) {
        throw new TooMuch('there is no more room for files sent from a device')
      }
      // Whole or not at all: a name that is there is a file that is finished.
      const path = join(folder, `${id}-${called}`)
      const part = join(folder, `.${id}.part`)
      await writeFile(part, bytes, { mode: 0o600 })
      await rename(part, path)
      return id
    },
  }
}

async function namesIn(folder: string): Promise<string[]> {
  try {
    return await readdir(folder)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
}

async function sizeOf(folder: string): Promise<number> {
  let all = 0
  for (const name of await namesIn(folder)) {
    all += await bytesOf(join(folder, name))
  }
  return all
}

/** A file that went between being listed and being looked at weighs nothing. */
async function bytesOf(path: string): Promise<number> {
  try {
    return (await stat(path)).size
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 0
    throw err
  }
}

/**
 * A picture said in the conversation, by the id its row carries: looked up
 * there, so nothing but what somebody said can be asked for. Null for one that
 * has gone since, and for anything that is not a picture.
 */
export async function pictureSaid(transcript: Transcript, id: string): Promise<SaidPicture | null> {
  const path = saidFile(transcript, id)
  const type = path === null ? null : imageType(path)
  if (path === null || type === null) return null
  try {
    const found = await stat(path)
    if (!found.isFile() || found.size > IMAGE_MAX_BYTES) return null
    return { type, bytes: await readFile(path) }
  } catch (err) {
    // Gone is what a picture is after a week; anything else is worth saying.
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

/**
 * A picture said with words in a thread (`tade/1`'s `ThreadLineSaid.files`), by the
 * id it was handed over as (24 hex): only one a thread line names (`named`) — so an
 * id a device made up, or one handed over and never said, is no picture — read from
 * where devices' files are kept, never a path from the asker.
 */
export async function threadPictureSaid(
  kept: KeptFiles,
  id: string,
  named: (id: string) => boolean,
): Promise<SaidPicture | null> {
  if (!FILE_ID.test(id) || !named(id)) return null
  const path = await kept.path(id)
  const type = path === null ? null : imageType(path)
  if (path === null || type === null) return null
  try {
    const found = await stat(path)
    if (!found.isFile() || found.size > IMAGE_MAX_BYTES) return null
    return { type, bytes: await readFile(path) }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

/** A file said with words in a thread that is no picture, by the same rule (`threadPictureSaid`). */
export async function threadFileSaid(
  kept: KeptFiles,
  id: string,
  named: (id: string) => boolean,
): Promise<{ name: string; bytes: Buffer } | null> {
  if (!FILE_ID.test(id) || !named(id)) return null
  const path = await kept.path(id)
  if (path === null) return null
  try {
    return { name: basename(path).slice(id.length + 1), bytes: await readFile(path) }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

/**
 * Files attached at the window's line, for words said in a thread (`Heart.sayInThreadWith`):
 * each kept where a device's handed files are (`keptFiles`), by the id its content and name give,
 * so the thread's line names it by that id and the `attachment` read and its away view draw it as
 * one a phone sent. One that cannot be read throws, so the words go back in their box with it.
 */
export async function keptForThread(
  home: string,
  paths: readonly string[],
): Promise<{ id: string; name: string; picture: boolean; path: string }[]> {
  if (paths.length === 0) return []
  const kept = keptFiles(home)
  const out: { id: string; name: string; picture: boolean; path: string }[] = []
  for (const path of paths) {
    const bytes = await readFile(path).catch(() => null)
    const name = basename(path)
    if (bytes === null)
      throw new Error(`${name} could not be read. Take it out, or attach it again.`)
    if (bytes.length > IMAGE_MAX_BYTES) throw new Error(`${name} is over 20 MB. Take it out.`)
    const id = await kept.keep(name, bytes)
    const at = await kept.path(id)
    if (at !== null)
      out.push({ id, name: safeName(name), picture: imageType(path) !== null, path: at })
  }
  return out
}
