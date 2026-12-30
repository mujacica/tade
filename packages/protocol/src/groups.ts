import { z } from 'zod'

// One group of projects' own Settings page, as `tade/1` reads it (`place.ts`'s `group` read,
// `groupPages`): which projects are in it, what they share, its own orchestrator where it is a
// company, and removing it — the rows the window's Settings › Project groups draws for that group
// and away's Groups page places (`groups-page.js`), each with the `was` the `set` verb takes, so a
// device puts a project in a group, changes what they share or makes a new group through the one
// path every setting is written by, and a stale screen is refused there.
//
// **Only that group's rows, and never a key**: a row whose value is a credential is left out
// whole, and every word is cleaned on the machine before it leaves.

/** The most rows of one group a read says: its projects, what they share and its orchestrator. */
export const GROUP_ROWS_MOST = 120

/** How a row is changed: a switch, one of its options, words typed, or an act done by writing it empty. */
export const GROUP_ROW_KINDS = ['flag', 'choice', 'text', 'number', 'act'] as const

export const GroupRowSaid = z.strictObject({
  /** Its key in the config, which `set` takes as `setting`. */
  path: z.string().min(1).max(200),
  title: z.string().max(200),
  /** What it is for, in a sentence. */
  means: z.string().max(1_000),
  /** The heading it sits under: `Projects in it`, `What they share`, `Its orchestrator`, `Removing it`. */
  section: z.string().max(120),
  kind: z.enum(GROUP_ROW_KINDS),
  /** As written; empty where nobody wrote it, and `fallback` holds. */
  value: z.string().max(2_000),
  fallback: z.string().max(2_000),
  /** A choice's options, as `set` takes them; empty for the rest. */
  options: z.array(z.string().max(200)).max(60),
  /** A switch's words, or an act's press and what it asks first; empty where it says none. */
  words: z.strictObject({
    on: z.string().max(80),
    off: z.string().max(80),
    press: z.string().max(80),
    sure: z.string().max(200),
  }),
  /** What changing it would change, as the machine works it out (`Setting.says`): read before it is done. */
  says: z.array(z.string().max(400)).max(20),
  /** Its revision: what `set` takes as `was`, compared and never read. */
  was: z.string().min(1).max(64),
})
export type GroupRowSaid = z.infer<typeof GroupRowSaid>

/** A `group` read's answer: the group's rows, the new-group row, or why there are none. */
export const GroupSaid = z.strictObject({
  /** The group, by its name in the config; empty for the new-group row alone. */
  id: z.string().max(64),
  title: z.string().max(200),
  rows: z.array(GroupRowSaid).max(GROUP_ROWS_MOST),
  /** Rows there were past `GROUP_ROWS_MOST`, read at the machine. */
  more: z.int().nonnegative(),
  why: z.string().max(300).nullable(),
})
export type GroupSaid = z.infer<typeof GroupSaid>

/** What a `group` read names as its task: the machine answering, and nothing else. */
export const GROUP_READ_TASK = 'here'

/** The group a read's query names (`id=…`), `''` for making a new one; null where it names nothing it reads. */
export function groupAsked(query: string): string | null {
  const params = new URLSearchParams(query)
  const keys = [...params.keys()]
  if (keys.length !== 1 || keys[0] !== 'id') return null
  const id = params.get('id') ?? ''
  return id === '' || /^[a-z0-9][a-z0-9-]{0,63}$/.test(id) ? id : null
}
