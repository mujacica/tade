import { z } from 'zod'
import { withoutPaths } from './fields.ts'
import { withoutCredentials } from './screen.ts'

// What the extensions keep in the window's foot — Jev's reviews and what they
// cost today, the machine's resources, whatever else is turned on — as a page
// is sent it, so the Desk's foot bar says what the window's says
// (`view/foot.ts`, `statuses`). An extension's own short words, each cleaned of
// every key Tade knows and every machine path before it crosses: an extension
// may put a figure a service sent in its line, which is somebody else's text.

/** The most a page is sent: the window's foot holds a handful. */
export const FOOT_MOST = 12
/** The longest line one extension may keep there. */
export const FOOT_WORDS = 120

export const FOOT_TONES = ['quiet', 'warning', 'bad'] as const

/** One extension's line, as it crosses. */
export const FootItemSchema = z.strictObject({
  /** The extension's name: its line, and the page that opens it. */
  extension: z.string().min(1).max(64),
  text: z.string().max(FOOT_WORDS),
  tone: z.enum(FOOT_TONES),
})
export type FootItem = z.infer<typeof FootItemSchema>

/** The most background jobs a page is sent: the cap is 16 at most (`orchestrator.background.most`). */
export const BACKGROUND_MOST = 16
/** The most ended jobs a page is sent, newest first: what a glance carries too. */
export const BACKGROUND_ENDED_MOST = 8
/** The longest last line of a job a page is sent. */
export const BACKGROUND_LAST_MOST = 200

/**
 * One job the orchestrator left running (`@tade/core`'s `jobs.ts`), as a page
 * is sent it: its id, which the page's Stop sends back, what it is in its own
 * words, cleaned, whether a command or a helper, when it started, its time
 * limit in seconds where it has one, and the last line it printed, cleaned.
 */
export const BackgroundJobSchema = z.strictObject({
  id: z.string().regex(/^j-[0-9a-f]{6}$/),
  what: z.string().max(FOOT_WORDS),
  kind: z.enum(['command', 'helper']),
  at: z.string().max(40),
  limit: z.number().int().positive().nullable().optional(),
  last: z.string().max(BACKGROUND_LAST_MOST).optional(),
})
export type BackgroundJob = z.infer<typeof BackgroundJobSchema>

/**
 * One that ended lately, newest first: when, how, and that in words (`said`,
 * `exit 0`, `stopped: past its time limit of 30m`), and its last line.
 */
export const BackgroundEndedSchema = z.strictObject({
  id: z.string().regex(/^j-[0-9a-f]{6}$/),
  what: z.string().max(FOOT_WORDS),
  kind: z.enum(['command', 'helper']),
  at: z.string().max(40),
  endedAt: z.string().max(40),
  how: z.enum(['finished', 'stopped', 'lost']),
  said: z.string().max(BACKGROUND_LAST_MOST),
  last: z.string().max(BACKGROUND_LAST_MOST).optional(),
})
export type BackgroundEnded = z.infer<typeof BackgroundEndedSchema>

/** A job as the window hands it: running, or ended with how (`@tade/core`'s `JobShown`). */
export interface BackgroundIn {
  id: string
  what: string
  kind: 'command' | 'helper'
  at: number
  limit?: number | null
  last?: string
  ended?: { at: number; how: 'finished' | 'stopped' | 'lost'; said: string } | null
}

const cleanTo = (text: string, most: number, known: readonly string[]): string => {
  const clean = withoutPaths(withoutCredentials(text, known)).replace(/\s+/g, ' ').trim()
  return clean.length > most ? `${clean.slice(0, most - 1)}…` : clean
}

/** The running jobs a page is sent: cleaned, cut to a line, and no more than the cap. */
export function backgroundOut(
  jobs: readonly BackgroundIn[],
  known: readonly string[],
): BackgroundJob[] {
  return jobs
    .filter((one) => !one.ended)
    .slice(0, BACKGROUND_MOST)
    .map((one) => {
      const last = one.last ? cleanTo(one.last, BACKGROUND_LAST_MOST, known) : ''
      return {
        id: one.id,
        what: cleanTo(one.what, FOOT_WORDS, known),
        kind: one.kind,
        at: new Date(one.at).toISOString(),
        ...(typeof one.limit === 'number' && one.limit > 0 ? { limit: Math.round(one.limit) } : {}),
        ...(last === '' ? {} : { last }),
      }
    })
}

/** The jobs that ended lately, as a page is sent them: newest first, cleaned, capped. */
export function backgroundEndedOut(
  jobs: readonly BackgroundIn[],
  known: readonly string[],
): BackgroundEnded[] {
  return jobs
    .flatMap((one) => (one.ended ? [{ one, ended: one.ended }] : []))
    .sort((a, b) => b.ended.at - a.ended.at)
    .slice(0, BACKGROUND_ENDED_MOST)
    .map(({ one, ended }) => {
      const last = one.last ? cleanTo(one.last, BACKGROUND_LAST_MOST, known) : ''
      return {
        id: one.id,
        what: cleanTo(one.what, FOOT_WORDS, known),
        kind: one.kind,
        at: new Date(one.at).toISOString(),
        endedAt: new Date(ended.at).toISOString(),
        how: ended.how,
        said: cleanTo(ended.said, BACKGROUND_LAST_MOST, known),
        ...(last === '' ? {} : { last }),
      }
    })
}

/** What the window hands over: its strip's statuses (`Frame.statuses`). */
export interface FootIn {
  extension: string
  text: string
  tone: (typeof FOOT_TONES)[number]
}

/** The lines a page is sent: cleaned, cut to a line, and no more than the foot holds. */
export function footOut(items: readonly FootIn[], known: readonly string[]): FootItem[] {
  return items.slice(0, FOOT_MOST).map((one) => {
    const clean = withoutPaths(withoutCredentials(one.text, known)).replace(/\s+/g, ' ').trim()
    return {
      extension: one.extension.slice(0, 64) || '?',
      text: clean.length > FOOT_WORDS ? `${clean.slice(0, FOOT_WORDS - 1)}…` : clean,
      tone: FOOT_TONES.includes(one.tone) ? one.tone : 'quiet',
    }
  })
}
