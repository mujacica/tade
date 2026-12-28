import { type FolderReport, folderReports, hasLinks } from '@tade/core'
import { inTime } from '@tade/web'
import { pageOf } from '../panels/settings/page.ts'
import type { Wiring } from './context.ts'

// What a linked project's agents reached for outside it (`@tade/core`'s `folder-reports.ts`),
// read out of the journal for the two surfaces that list it beside the project's settings: the
// web's project page (`web-plain.ts`) and the window's Settings › Projects (`settings.ts`).
//
// **One filtered read, shared, and never on the beat.** Only `folder_reached` lines, read when a
// project's page is open and again at most every `AGAIN_MS`; a read past its deadline keeps the
// last answer, and one that never answered says so rather than drawing nothing reached.

const AGAIN_MS = 30_000
const DEADLINE_MS = 2_000

type Lines = readonly { type: string; task?: string | null; at?: number; detail?: unknown }[]
interface Held {
  lines: Lines | 'unavailable' | null
  readAt: number
  reading: Promise<Lines | 'unavailable'> | null
}

const cache = new WeakMap<Wiring, Held>()

function held(wire: Wiring): Held {
  const found = cache.get(wire)
  if (found) return found
  const made: Held = { lines: null, readAt: Number.NEGATIVE_INFINITY, reading: null }
  cache.set(wire, made)
  return made
}

/** The `folder_reached` lines, read again where the last read is older than `AGAIN_MS`. */
export function readReached(wire: Wiring): Promise<Lines | 'unavailable'> {
  const one = held(wire)
  if (one.reading) return one.reading
  if (one.lines !== null && wire.now() - one.readAt < AGAIN_MS) return Promise.resolve(one.lines)
  one.readAt = wire.now()
  one.reading = Promise.resolve().then(async () => {
    try {
      const lines = await inTime(
        wire.opts.client.events({ types: ['folder_reached'] }),
        DEADLINE_MS,
        null,
      )
      if (lines === null) throw new Error('What agents reached for did not answer in time.')
      if (one.lines === null || JSON.stringify(lines) !== JSON.stringify(one.lines)) {
        one.lines = lines
        wire.draw()
      }
      return lines
    } catch (err) {
      wire.note(err)
      if (one.lines === null) {
        one.lines = 'unavailable'
        wire.draw()
      }
      return one.lines
    } finally {
      one.reading = null
    }
  })
  return one.reading
}

/** A project's reports, as the config stands now; `unavailable` where the journal never answered. */
export function reportsOf(
  lines: Lines | 'unavailable',
  wire: Wiring,
  project: string,
): readonly FolderReport[] | 'unavailable' {
  return lines === 'unavailable' ? lines : folderReports(lines, wire.opts.config, project)
}

/**
 * For the window's Settings › Projects, on a project with links: its reports as last read (null
 * while the first read is out), the read asked for again while the page stays open.
 */
export function shownReports(
  wire: Wiring,
  project: string | null,
): readonly FolderReport[] | 'unavailable' | null {
  if (project === null || !hasLinks(wire.opts.config, project)) return null
  const look = () => {
    const panel = wire.state.panel
    if (panel?.kind === 'settings' && panel.category === pageOf('projects')) void readReached(wire)
  }
  wire.live?.keepAsking('folder-reports', look)
  look()
  const lines = held(wire).lines
  return lines === null ? null : reportsOf(lines, wire, project)
}
