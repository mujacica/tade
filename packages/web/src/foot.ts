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
