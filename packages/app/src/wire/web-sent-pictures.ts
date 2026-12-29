import { keptPicture, readKeptPicture } from '@tade/harnesses-core'
import { pictureType, type WebSentPicture } from '@tade/web'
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
      if (parts === null) return null
      const bytes = await readKeptPicture(source.options.runDir, parts, IMAGE_MAX_BYTES)
      const type = bytes && pictureType(bytes)
      return bytes && type ? { type, bytes } : null
    } catch (err) {
      // Too much asked at once is nothing to draw now, and nobody's trouble.
      if (!(err instanceof WorkBusy) && !signal.aborted) {
        one.trouble(task, err instanceof Error ? err : new Error(String(err)))
      }
      return null
    }
  }
}
