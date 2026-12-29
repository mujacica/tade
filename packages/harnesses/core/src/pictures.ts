import { randomUUID } from 'node:crypto'
import { constants, mkdirSync, writeFileSync } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { forgetOldPictures } from '@tade/core'
import { runFolderName } from './forget.ts'
import type { WorkerImage } from './port.ts'

/**
 * Pictures as files the agent is told about, for a harness that cannot be
 * handed one and reads a picture it is pointed at: each written into
 * `<dir>/attachments` and named on a line of its own after the message.
 *
 * A picture's name is its own, never the time it was written: named by the
 * millisecond, two prompts in the same one — two agents told at once, or the
 * opening and a message straight after — wrote the same path, and the second
 * picture stood in for the first under both. Written `wx`, so a name that was
 * somehow there already is a throw rather than a picture replaced.
 *
 * Kept a week rather than for good: nothing says when its reader is done, so
 * what is older goes as the next is written (`forgetOldPictures`), by when it
 * was written and never by its name.
 */
export function promptWithImages(
  message: string,
  images: readonly WorkerImage[] | undefined,
  dir: string,
): string {
  if (!images || images.length === 0) return message
  const folder = join(dir, 'attachments')
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  forgetOldPictures(folder, Date.now())
  const paths = images.map((image) => {
    const path = join(folder, `${randomUUID()}.${extensionOf(image.mimeType)}`)
    writeFileSync(path, Buffer.from(image.data, 'base64'), { mode: 0o600, flag: 'wx' })
    return path
  })
  return `${message}\n\n${paths.map((path) => `[picture: ${path}]`).join('\n')}`
}

/**
 * What a message said with the pictures `promptWithImages` named under it taken off again: its words, and
 * each picture's path in order — what a page of history hands a surface as `sent`'s `images`, so a person's
 * line names its pictures (`Message.files`) as it did when it was said. A message with none is as it was.
 */
export function withoutPictures(message: string): { text: string; images: string[] } {
  const lines = message.split('\n')
  const images: string[] = []
  while (lines.length > 0) {
    const last = lines[lines.length - 1] ?? ''
    const named = /^\[picture: (\/.+)\]$/.exec(last)
    if (named === null) break
    images.unshift(named[1] as string)
    lines.pop()
  }
  if (images.length === 0) return { text: message, images }
  // The blank line `promptWithImages` put between the words and the first picture.
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return { text: lines.join('\n'), images }
}

/**
 * A path out of an agent's record as the one `promptWithImages` would have
 * written for that run: `<harness>/<run's folder>/attachments/<its own name>`
 * under `runDir`, said as those four parts, or null for any other path. Only
 * the words of the path are read: what is there is for whoever opens it.
 */
export function keptPicture(runDir: string, run: string, path: string): string[] | null {
  if (!isAbsolute(path) || !isAbsolute(runDir)) return null
  const parts = relative(runDir, path).split(sep)
  const [harness = '', folder, attachments, name = ''] = parts
  const is =
    // Written as it is meant: nothing walked out and back in.
    join(runDir, ...parts) === path &&
    parts.length === 4 &&
    /^[a-z][a-z0-9-]{0,40}$/.test(harness) &&
    folder === runFolderName(run) &&
    attachments === 'attachments' &&
    /^[0-9a-f-]{36}\.[a-z0-9]{1,8}$/.test(name)
  return is ? parts : null
}

/**
 * The bytes of the picture at `parts` (`keptPicture`) under `runDir`, or null for a link of
 * either kind, anything that is not a file, one over `most` bytes, and one that is gone: an
 * agent runs as you, so what stands at that path is not trusted to be what Tade wrote.
 */
export async function readKeptPicture(
  runDir: string,
  parts: readonly string[],
  most: number,
): Promise<Buffer | null> {
  try {
    const path = join(await realpath(runDir), ...parts)
    if ((await realpath(dirname(path))) !== dirname(path)) return null
    const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    const handle = await open(path, flags)
    try {
      const is = await handle.stat()
      // A second name for it is a file from somewhere else.
      if (!is.isFile() || is.size === 0 || is.size > most || is.nlink !== 1) return null
      const bytes = Buffer.alloc(is.size)
      const { bytesRead } = await handle.read(bytes, 0, is.size, 0)
      // Asked again: a folder may have become a link since.
      if ((await realpath(dirname(path))) !== dirname(path)) return null
      return bytes.subarray(0, bytesRead)
    } finally {
      await handle.close()
    }
  } catch (err) {
    // Gone is what a picture is after a week, and a link is refused by the open itself.
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP' || code === 'ENXIO') return null
    throw err
  }
}

/**
 * `png` for `image/png`, `jpg` for `image/jpeg`: a word and nothing else, so
 * a type that is not one — `image/../../x` — is never part of a path, and is
 * `png`.
 */
function extensionOf(mimeType: string): string {
  const said = mimeType.split('/')[1]?.replace('jpeg', 'jpg') ?? ''
  return /^[a-z0-9]{1,8}$/.test(said) ? said : 'png'
}
