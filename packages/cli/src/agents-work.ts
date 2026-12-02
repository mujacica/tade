import { type WorkDoor, workThread } from '@tade/app/wire/work-door'

/** Agents' own records, read on a thread of their own, for whatever holds the home. */
export function agentsWork(): WorkDoor & { close(): void } {
  return workThread({ entry: new URL('./work-thread.ts', import.meta.url) })
}
