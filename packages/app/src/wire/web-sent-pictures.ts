import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { keptPicture } from '@tade/harnesses-core'
import { pictureType, type SaidPicture, type WebSentPicture } from '@tade/web'
import type { WorkSource } from '@tade/workbench'
import { IMAGE_MAX_BYTES } from '../images.ts'
import { WorkBusy, type WorkDoor } from './work-door.ts'

// The window's half of a picture the person sent to an agent (`@tade/web`'s
// `sent-picture.ts`): looked up in the agent's own record, and sent only where
// it is a file Tade wrote for that agent (`promptWithImages`).
//
// **An agent runs as you, so nothing it could have put there is trusted**: the
// words of its record, the folder and the file. The path the record names has
// to be the one shape Tade writes, in that agent's own folder; no folder on the
// way and not the file may be a link, of either kind; and its first bytes have
// to be a picture's. Whatever is not is answered as nothing, and its name stays.

export interface SentPictures {
  door: WorkDoor
  source(task: string): Promise<WorkSource | null>
  trouble(task: string, err: Error): void
}

export function sentPictures(one: SentPictures): WebSentPicture {
  return async (task, wanted, signal) => {
    try {
      const source = await one.source(task)
      if (source === null) return null
      const said = await one.door.ask({ kind: 'picture', source, wanted }, signal)
      const path: unknown = typeof said === 'string' ? JSON.parse(said) : null
      if (typeof path !== 'string') return null
      const parts = keptPicture(source.options.runDir, `${task}/agent`, path)
      return parts === null ? null : await pictureIn(source.options.runDir, parts)
    } catch (err) {
      // Too much asked at once is nothing to draw now, and nobody's trouble.
      if (!(err instanceof WorkBusy) && !signal.aborted) {
        one.trouble(task, err instanceof Error ? err : new Error(String(err)))
      }
      return null
    }
  }
}

/** The picture at `parts` under `runDir`, or null for a link, anything else, and one that is gone. */
async function pictureIn(runDir: string, parts: readonly string[]): Promise<SaidPicture | null> {
  try {
    const path = join(await realpath(runDir), ...parts)
    if ((await realpath(dirname(path))) !== dirname(path)) return null
    const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    const handle = await open(path, flags)
    try {
      const { size, nlink } = await handle.stat().then((is) => (is.isFile() ? is : NOTHING))
      // A second name for it is a file from somewhere else.
      if (size === 0 || size > IMAGE_MAX_BYTES || nlink !== 1) return null
      const bytes = Buffer.alloc(size)
      const { bytesRead } = await handle.read(bytes, 0, size, 0)
      // Asked again: a folder may have become a link since.
      if ((await realpath(dirname(path))) !== dirname(path)) return null
      const type = pictureType(bytes.subarray(0, bytesRead))
      return type === null ? null : { type, bytes: bytes.subarray(0, bytesRead) }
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

const NOTHING = { size: 0, nlink: 0 }
