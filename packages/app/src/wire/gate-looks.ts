import { relative, sep } from 'node:path'
import { lookShotFile, looksDir, readLooks } from '@tade/core'
import { readKeptPicture } from '@tade/harnesses-core'
import { gateLooksOut, pictureType, type WebGateLooks } from '@tade/web'
import { IMAGE_MAX_BYTES } from '../images.ts'

// The window's half of what a gate is doing on a task (`@tade/web`'s
// `gate-looks.ts`): out of the one small file the gate writes, and its pictures
// from the folder that look keeps them in.
//
// **A look's folder is an agent's to write in too**, as the agent runs as you: a
// picture is read only where its look names it, never through a link of either
// kind, and only where its first bytes are a picture's (`readKeptPicture`).

export interface GateLooksHalf {
  home: string
  /** Whether a task is one this window shows. */
  here(task: string): boolean
  known(): readonly string[]
  trouble(task: string, err: Error): void
}

export function gateLooksHalf(one: GateLooksHalf): WebGateLooks {
  const kept = async (task: string) => {
    if (!one.here(task)) return []
    try {
      return await readLooks(one.home, task)
    } catch (err) {
      one.trouble(task, err instanceof Error ? err : new Error(String(err)))
      return []
    }
  }
  return {
    read: async (task, at) => gateLooksOut(await kept(task), at, one.known()),
    async picture(task, at, file) {
      const look = (await kept(task)).find((each) => each.at === at)
      if (!look?.shots.includes(file)) return null
      const path = lookShotFile(one.home, task, look.run, file)
      if (path === null) return null
      const dir = looksDir(one.home, task)
      const bytes = await readKeptPicture(dir, relative(dir, path).split(sep), IMAGE_MAX_BYTES)
      const type = bytes && pictureType(bytes)
      return bytes && type ? { type, bytes } : null
    },
  }
}
