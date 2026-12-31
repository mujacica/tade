import { createHash } from 'node:crypto'
import type { StartCondition } from '@tade/core'

/**
 * What a piece of queued work is told, waits for and would touch, as one revision: a verb that
 * changes it echoes this as `was`, and the page of it reads its words again when it moves.
 */
export const queuedRev = (start: StartCondition): string =>
  `w${createHash('sha256')
    .update(JSON.stringify([start.prompt, start.after, start.touches]))
    .digest('hex')
    .slice(0, 14)}`
