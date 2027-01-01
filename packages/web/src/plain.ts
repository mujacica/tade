import { createHash } from 'node:crypto'
import { z } from 'zod'
import { cleanText } from './screen.ts'

// The plain screens of a page: settings, what was used and paid, notes,
// extensions, updates, chats and the like. Each is read when somebody
// opens it, as the same few parts — headings, rows, a few facts, what may be
// pressed — so there is one drawing of all of them.
//
// **What may be pressed is said here and done elsewhere.** A press names a verb
// out of the closed table and that verb's own fields, and the server asks the
// table again whatever a page sends: nothing here can make a verb there is not.
//
// **Keys come out in one place** (`plainOut`): every word a person reads goes
// through the rule the rest of the away view has. What a verb is asked with is
// names and ids of Tade's own and is left as it is, and a value that would not
// come through the cleaning whole is not offered to be edited: saving a
// shortened path would write the shortened path.

export const PLAIN_PAGES = [
  'start',
  'queued',
  'schedules',
  'branches',
  'search',
  'settings',
  'usage',
  'notes',
  'extensions',
  'updates',
  'chats',
  'folders',
  'intake',
  'proposals',
  'finished',
] as const
export type PlainName = (typeof PLAIN_PAGES)[number]

export const isPlain = (name: string): name is PlainName =>
  (PLAIN_PAGES as readonly string[]).includes(name)

/** How many rows one answer carries over all its parts: past it there is a next page. */
export const PLAIN_ROWS = 200
/** The most one text may be. Nothing is cut to it: what is longer says it is not here. */
export const PLAIN_WORDS = 256 * 1024
export const TOO_LONG = 'It is too long to read here.'

export const TONES = ['', 'good', 'warn', 'bad', 'quiet'] as const
export type Tone = (typeof TONES)[number]

/** One thing to fill in before a press. */
export interface PlainAsk {
  /** The verb's own field it fills in. */
  name: string
  label: string
  kind: 'line' | 'text' | 'secret' | 'pick'
  value: string
  options: { value: string; words: string; note: string }[]
  /** May be left empty. */
  empty: boolean
}

/** What a press sends besides what is filled in: fields of the verb's own. */
export type Typed = Readonly<Record<string, string | number | boolean>>

export interface PlainPress {
  verb: string
  words: string
  /** The project or the task it is about; empty is this machine. */
  about: string
  was: string
  typed: Typed
  asks: PlainAsk[]
  /** What the second press says, where it asks once more. Empty is at once. */
  sure: string
  /** Exactly what a destructive second press deletes, where that needs saying. */
  what?: string
  /** Why it cannot be pressed now, or the empty string. */
  off: string
  /**
   * Where it is off and Tade can do it, what it is asked for in words (`hand.js`);
   * the empty string where nobody but the machine's own screen can.
   */
  tade: string
  /** Another place this opens instead of pressing anything. */
  to: { page: PlainName; at: string } | null
}

export interface PlainRow {
  key: string
  name: string
  said: string
  tone: Tone
  facts: { name: string; words: string; tone: Tone }[]
  /** Longer words: folded, and never cut. */
  long: string
  /** Out to the web, and only `https`. */
  url: string
  /** Another of these screens, or this one at another place. */
  to: { page: PlainName; at: string } | null
  /** A file of a project's own folder, opened on the Desk. */
  file: { project: string; path: string } | null
  presses: PlainPress[]
  /** A quiet line above its name: where it lives, when it is listed away from there. */
  over?: string
  /** Not what Tade does on its own: drawn with the changed mark. */
  changed?: boolean
  /** Changed where it stands and saved as it changes, where the row is one value. */
  edit?: PlainEdit
  /** In a part drawn as a list: what its icon is of, in a word (`ExtensionIcon`'s and the page's own). */
  icon?: string
  /** In a list: how it stands, in a word, at the row's end: `On`. */
  state?: string
  /**
   * A switch, and which way it stands. Its first press is what flipping it does:
   * sent as it is, or opened where it has a `to`; `off` on it is why not.
   */
  switch?: boolean
}

/**
 * A row's value as a control of its own: a switch, a list or a field, sent
 * through `press` with `value` filled in the moment it changes.
 */
export interface PlainEdit {
  kind: 'switch' | 'pick' | 'line'
  /** What it is now: the option or the words the control starts at. */
  value: string
  /** A pick's options, or a switch's two words. */
  options: { value: string; words: string }[]
  /** What an empty field means. */
  hint: string
  press: PlainPress
  /**
   * Asked once, in place, before it moves: why this row is worth a second
   * look. Empty is saved at once. Not asked of its reset, which is one press.
   */
  sure: string
  /** Beside the control while it is changed: what going back says (`↺ Default: Off`), or empty. */
  reset: string
}

export interface PlainPart {
  key: string
  title: string
  said: string
  /** Words drawn whole and never folded, above the rows: what a press here would do. */
  blocks: { name: string; words: string; code: boolean }[]
  rows: PlainRow[]
  presses: PlainPress[]
  /** Short words beside its title, each a badge: `Safety`, `Your words`. */
  marks?: string[]
  /** Drawn closed, behind its title: what is rarely worth reading past. */
  folded?: boolean
  /** Drawn as Settings' home draws its rows: an icon, a name, a line, a state and ›, each opening its `to`. */
  list?: boolean
}

export interface PlainPage {
  page: PlainName
  /** Where in it this is: a tab, a name. Opaque to the page. */
  at: string
  /** What this place is called, where it is one thing's own page: `Dependencies`. */
  name?: string
  tabs: PlainTab[]
  /** A second row of them, where there are two things to choose. */
  by: PlainTab[]
  said: string
  parts: PlainPart[]
  /** Where the next page starts; null at the end. */
  next: string | null
  /** Why there is nothing, or null. */
  why: string | null
  /** Filters over the whole of it, each with how many it holds: Settings' Changed. */
  chips?: PlainTab[]
  /**
   * Settings' home only: the machine's own screens it lists as rows, each with
   * what it stands at in a few words (`Extensions` · `5 on`), by its word in the
   * address. Absent where it was not asked or this Tade cannot say.
   */
  screens?: PlainTab[]
  /** What this place is inside of, to go back up to. */
  up?: { at: string; words: string }
  /** Usage and money's own board, drawn above its parts (`usage-board.js`). */
  usage?: UsageBoard
}

/**
 * What the agents used, as figures already said: the page draws them and
 * counts nothing. Shares are 0 to 1. Money billed and money at list price are
 * separate words and never one figure.
 */
export interface UsageBoard {
  /** `Nothing today.` where the range used nothing, and the board is only its switches. */
  nothing: string
  tiles: { key: string; figure: string; word: string; more: string }[]
  plans: { key: string; name: string; said: string; tone: Tone; why: string }[]
  /** Where work moves to another account, in a few words. */
  swap: string
  chart: {
    title: string
    said: string
    /** The top of the scale, its half and nought, said. */
    axis: string[]
    bars: { key: string; label: string; figure: string; share: number }[]
  }
  ranked: {
    title: string
    led: string
    rows: UsageRanked[]
    /** How many rows are drawn before Show all, with `other` under them. */
    shown: number
    /** The rows past `shown`, added up; null where there are none. */
    other: UsageRanked | null
  }
  split: { name: string; figure: string; share: number }[]
  agents: { name: string; figure: string }[]
  /** Every turn at list price: a figure of what it would have cost, never a bill. */
  cost: {
    name: string
    figure: string
    said: string
    lines: { name: string; figure: string; tone: Tone }[]
  }
}

export interface UsageRanked {
  key: string
  name: string
  model: string
  /** Against the biggest single row; the folded tail is capped: always 0 to 1. */
  bar: number
  figure: string
  percent: string
  cost: string
  tone: Tone
}

/** One of a page's places to go. Settings' groups say more about themselves. */
export interface PlainTab {
  at: string
  words: string
  on: boolean
  /** What is in it, in a few words: its state at a glance. */
  said?: string
  /** The question it answers. */
  question?: string
  /** How many of its rows are changed. */
  n?: number
  /** Drawn as a link at the bottom rather than among the rest. */
  link?: boolean
  /** Reached from its own place in the menu, so not listed among the rest. */
  menu?: boolean
}

export const plainNone = (page: PlainName, why: string | null): PlainPage => ({
  page,
  at: '',
  tabs: [],
  by: [],
  said: '',
  parts: [],
  next: null,
  why,
})

const Wanted = z.strictObject({
  at: z.string().max(300).default(''),
  find: z.string().max(200).default(''),
  from: z
    .string()
    .regex(/^\d{1,9}$/)
    .default('0'),
})
export interface PlainWanted {
  at: string
  find: string
  from: number
}

/** What a request asks for, or null where it asks for nothing there is. */
export function plainWanted(query: URLSearchParams): PlainWanted | null {
  const read = Wanted.safeParse(Object.fromEntries(query))
  return read.success ? { ...read.data, from: Number(read.data.from) } : null
}

/** The window's half. None of it changes anything. */
export interface WebPlain {
  read(page: PlainName, wanted: PlainWanted): Promise<PlainPage>
}

// --- making one -----------------------------------------------------------------

export function rowOf(key: string, name: string, over: Partial<PlainRow> = {}): PlainRow {
  return {
    key,
    name,
    said: '',
    tone: '',
    facts: [],
    long: '',
    url: '',
    to: null,
    file: null,
    presses: [],
    ...over,
  }
}

export function partOf(key: string, title: string, over: Partial<PlainPart> = {}): PlainPart {
  return { key, title, said: '', blocks: [], rows: [], presses: [], ...over }
}

export function pressOf(
  verb: string,
  words: string,
  was: string,
  over: Partial<PlainPress> = {},
): PlainPress {
  return {
    verb,
    words,
    about: '',
    was,
    typed: {},
    asks: [],
    sure: '',
    off: '',
    tade: '',
    to: null,
    ...over,
  }
}

export function askOf(name: string, label: string, over: Partial<PlainAsk> = {}): PlainAsk {
  return { name, label, kind: 'line', value: '', options: [], empty: false, ...over }
}

/** One page of the rows of every part in order, and where the next one starts. */
export function plainPaged(parts: readonly PlainPart[], from: number, most = PLAIN_ROWS) {
  let at = 0
  const out: PlainPart[] = []
  for (const part of parts) {
    const rows = part.rows.filter((_, n) => at + n >= from && at + n < from + most)
    const here = rows.length > 0 || (part.rows.length === 0 && at >= from && at <= from + most)
    if (here) out.push({ ...part, rows })
    at += part.rows.length
  }
  return { parts: out, next: at > from + most ? String(from + most) : null }
}

/** What a device is shown before it turns something on or publishes it. */
export type Block = PlainPart['blocks'][number]

/** The whole of something in a word that moves when any of it does, or null where not all of it shows. */
export function wholeOf(
  blocks: readonly Pick<Block, 'name' | 'words'>[],
  known: readonly string[],
): string | null {
  const all = blocks.flatMap((one) => [one.name, one.words])
  const size = all.reduce((most, one) => most + one.length, 0)
  if (size > PLAIN_WORDS || all.some((one) => cleanText(one, known).text !== one)) return null
  return `w${createHash('sha256').update(JSON.stringify(all)).digest('hex').slice(0, 40)}`
}

/** The page as it leaves: every word cleaned, and nothing of it cut. */
export function plainOut(page: PlainPage, known: readonly string[]): PlainPage {
  // The same words come again and again — a fallback, a heading — and are read once.
  const held = new Map<string, string>()
  const clean = (text: string): string => {
    if (text === '') return ''
    if (text.length > PLAIN_WORDS) return TOO_LONG
    let got = held.get(text)
    if (got === undefined) {
      got = cleanText(text, known).text
      held.set(text, got)
    }
    return got
  }
  const ask = (one: PlainAsk): PlainAsk => ({
    ...one,
    label: clean(one.label),
    // A secret is never sent, and what the cleaning would change is not offered to be saved.
    value: one.kind === 'secret' || clean(one.value) !== one.value ? '' : one.value,
    options: one.options
      .filter((each) => clean(each.value) === each.value)
      .map((each) => ({ value: each.value, words: clean(each.words), note: clean(each.note) })),
  })
  const press = (one: PlainPress): PlainPress => ({
    ...one,
    words: clean(one.words),
    sure: clean(one.sure),
    ...(one.what === undefined ? {} : { what: clean(one.what) }),
    off: clean(one.off),
    tade: clean(one.tade),
    asks: one.asks.map(ask),
  })
  const tab = (one: PlainTab): PlainTab => ({
    ...one,
    words: clean(one.words),
    ...(one.said === undefined ? {} : { said: clean(one.said) }),
    ...(one.question === undefined ? {} : { question: clean(one.question) }),
  })
  return {
    ...page,
    tabs: page.tabs.map(tab),
    by: page.by.map(tab),
    ...(page.chips === undefined ? {} : { chips: page.chips.map(tab) }),
    ...(page.screens === undefined ? {} : { screens: page.screens.map(tab) }),
    ...(page.name === undefined ? {} : { name: clean(page.name) }),
    ...(page.up === undefined ? {} : { up: { ...page.up, words: clean(page.up.words) } }),
    ...(page.usage === undefined ? {} : { usage: cleanAll(page.usage, clean) }),
    said: clean(page.said),
    why: page.why === null ? null : clean(page.why),
    parts: page.parts.map((part) => ({
      ...part,
      title: clean(part.title),
      said: clean(part.said),
      ...(part.marks === undefined ? {} : { marks: part.marks.map(clean) }),
      blocks: part.blocks.map((one) => ({
        ...one,
        name: clean(one.name),
        words: clean(one.words),
      })),
      presses: part.presses.map(press),
      rows: part.rows.map((row) => ({
        ...row,
        name: clean(row.name),
        said: clean(row.said),
        ...(row.state === undefined ? {} : { state: clean(row.state) }),
        long: clean(row.long),
        ...(row.over === undefined ? {} : { over: clean(row.over) }),
        file: row.file !== null && clean(row.file.path) === row.file.path ? row.file : null,
        url: /^https:\/\/[^\s]+$/.test(row.url) && clean(row.url) === row.url ? row.url : '',
        facts: row.facts.map((one) => ({
          name: clean(one.name),
          words: clean(one.words),
          tone: one.tone,
        })),
        presses: row.presses.map(press),
        // Cleaned as a press is: words read, and a value the cleaning would change never offered.
        ...(row.edit === undefined
          ? {}
          : clean(row.edit.value) !== row.edit.value
            ? { edit: undefined }
            : {
                edit: {
                  ...row.edit,
                  hint: clean(row.edit.hint),
                  sure: clean(row.edit.sure),
                  reset: clean(row.edit.reset),
                  press: press(row.edit.press),
                  options: row.edit.options
                    .filter((each) => clean(each.value) === each.value)
                    .map((each) => ({ value: each.value, words: clean(each.words) })),
                },
              }),
      })),
    })),
  }
}

/** Every word of a board through the same cleaning, its numbers and tones as they are. */
function cleanAll<T>(value: T, clean: (text: string) => string): T {
  if (typeof value === 'string') return clean(value) as T
  if (Array.isArray(value)) return value.map((one) => cleanAll(one, clean)) as T
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value).map(([name, one]) => [
      name,
      name === 'tone' ? one : cleanAll(one, clean),
    ]),
  ) as T
}
