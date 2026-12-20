import type { Setting, TadeEvent } from '@tade/core'

export const BUMP_GROUP = 'task-bumps'
export const BUMP_HISTORY_EVENTS = ['task_bumped', 'task_bump_held'] as const
const WEEK_MS = 7 * 24 * 60 * 60_000
const RECENT = 5

export interface BumpRow {
  seq: number
  task: string
  at: number
  detector: string
  fromModel: string | null
  toModel: string | null
}

export type BumpHistory = {
  counts: Readonly<Record<string, number>>
  recent: readonly BumpRow[]
}

/** Counts recorded applications and holds, not attempts the journal never saw. */
export function bumpHistory(lines: readonly TadeEvent[], now: number): BumpHistory {
  const counts = new Map<string, number>()
  const recent: BumpRow[] = []
  for (const { type, task, seq, ts, detail } of lines) {
    if (!task || detail.undo === true || (type !== 'task_bumped' && type !== 'task_bump_held'))
      continue
    const at = Date.parse(ts)
    if (!Number.isFinite(at) || at > now) continue
    const detector = modelOf(detail.detector) ?? ''
    if (at >= now - WEEK_MS && detector !== '' && detector !== 'manual') {
      counts.set(detector, (counts.get(detector) ?? 0) + 1)
    }
    if (type === 'task_bumped') {
      recent.push({
        seq,
        at,
        task,
        detector,
        fromModel: modelOf(detail.from_model),
        toModel: modelOf(detail.model),
      })
    }
  }
  return {
    counts: Object.fromEntries(counts),
    recent: recent.sort((a, b) => b.at - a.at || b.seq - a.seq).slice(0, RECENT),
  }
}

const modelOf = (word: unknown): string | null =>
  typeof word === 'string' && word !== '' ? word : null

export function bumpDetector(setting: Setting): string | null {
  return setting.path.startsWith('workers.bump.') &&
    setting.type.kind === 'flag' &&
    setting.section !== undefined
    ? setting.path.slice('workers.bump.'.length)
    : null
}

export function bumpDetectorName(settings: readonly Setting[], id: string): string {
  return (
    settings.find((setting) => bumpDetector(setting) === id)?.title ??
    (id === 'manual' ? 'Manual' : 'Unknown detector')
  )
}

export const bumpTime = (at: number): string =>
  `${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC`

export const bumpModels = (row: BumpRow): string =>
  `${row.fromModel ?? 'Unrecorded'} → ${row.toModel ?? 'Unrecorded'}`

export const BUMP_COUNT_WINDOW = 'Recorded fires · last 7 days'
export const BUMP_HISTORY_TITLE = 'Recent bumps'
export const BUMP_HISTORY_UNAVAILABLE = 'Could not read bump history.'
export const BUMP_HISTORY_EMPTY = 'No bumps recorded yet.'
