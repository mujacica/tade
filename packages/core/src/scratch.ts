import { bytesSaid } from './backup.ts'
import type { TadeEvent } from './events.ts'

// What became of the temporary folder a removed task's agent was given, in
// words: one reading of the two lines a person may have to act on, for the
// window, the orchestrator and the account of what a task did.

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** That unfinished work was saved, or a folder kept, as a sentence. Null for any other line. */
export function scratchSaid(event: TadeEvent): string | null {
  const { detail } = event
  if (event.type === 'scratch_saved') {
    const n = typeof detail.checkouts === 'number' ? detail.checkouts : 0
    const from = n === 1 ? 'a checkout' : n > 1 ? `${n} checkouts` : 'what it left'
    return `${event.task} was removed, and its agent’s temporary folder had unfinished work in ${from}: it is saved as patches in ${text(detail.saved)}.`
  }
  if (event.type !== 'scratch_kept') return null
  const size = typeof detail.bytes === 'number' ? ` (${bytesSaid(detail.bytes)})` : ''
  const saved = text(detail.saved)
  const what = detail.deleted === true ? 'was only partly deleted' : 'was kept'
  return `${event.task} was removed, and its agent’s temporary folder ${text(detail.folder) || 'of its harness'}${size} ${what}: ${text(detail.why) || 'nobody said why'}.${saved ? ` What was unfinished in it is saved in ${saved}.` : ''}`
}
