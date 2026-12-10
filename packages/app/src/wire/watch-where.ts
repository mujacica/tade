import { nothingToWatch, type Schedule, sinceSaid, type Watched } from '@tade/core'
import { unhush } from '../schedules-view.ts'
import type { Wiring } from './context.ts'

// The look a watch due here does not take, because its project is not open
// (`nothingToWatch`): a quiet fact rather than trouble, written down as the
// look it is — `watch_checked` with what it `said` — and said when it starts
// being true or says something new, never at every look.

/** Why a watch due here does not look, written down as the quiet look it is — or null, and it looks. */
export async function notLooking(
  wire: Wiring,
  one: Pick<Schedule, 'id' | 'name' | 'project'>,
  watched: Watched,
  asked: boolean,
): Promise<{ said: string; news: boolean } | null> {
  const last = watched.looks[0]
  const nothing = nothingToWatch(one.project, Object.keys(wire.opts.config.projects))
  if (nothing === null) return null
  wire.put(unhush(wire.state, one.id))
  await wire.opts.client.watchChecked(one.id, {
    found: 0,
    fresh: [],
    left: 0,
    ...sinceSaid(watched.since, watched.since),
    said: nothing,
  })
  return { said: `${one.name}: ${nothing}`, news: asked || last?.said !== nothing }
}
