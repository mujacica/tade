import { z } from 'zod'
import { ATTACHMENT_PIECE } from './attachments.ts'
import { PickAsk, PlacePeople } from './place.ts'

// The rest of what a device reads of the machine that is not a task, a tree or a glance — parity
// audit G5, G7, G8, G10, G11 — each **the very answer the machine's own away view gives a page**
// at the route named beside it, made there by the same half and cleaned there, said here in the
// protocol's words so a phone, a Duo, an iPad and the Mac draw what the desk draws.
//
// **Typed or generic, decided by what a device draws natively** (parity audit §1, Amir: "figure out
// what needs to be typed vs not"):
//
// - **Typed** where a device draws real structure of its own and presses on it: the notes (a list
//   with Change, Headline, Forget), the slash list (a picker under the composer), a call's whole
//   answer (a sheet), what was found in Tade's conversation and a stretch of it (a list that
//   opens a place, and rows), what agents said (a list that opens an agent at an event), the
//   extensions' sections (two-row items with marks, figures, links and an action), the devices
//   and the shares (rows with Revoke, Send, Dismiss), the roots a project is opened under, and a
//   document's comments (passages with the words under them).
// - **Generic** (`plain`) for the long tail of the window's settings groups and its other plain
//   pages — agents, checks, queue, models, threads, orchestrator, telemetry, intake, shares,
//   bumps, extensions, updates, folders, branches and the rest. Each is headings, rows of a label
//   and a value, a switch, a list or a field, and presses that name a verb and its fields: the
//   page already draws every one of them from that one shape (`plain-screen.js`), so a device
//   that draws the shape once draws all of them, and a group the window grows tomorrow reaches
//   every surface without a protocol change. A typed read per group would be twenty schemas that
//   say the same thing and go stale one at a time. Usage, Notes and Proposals are typed elsewhere
//   (`usage.ts`, here, and the glance's Inbox).
//
// **Nothing here is a command.** A press names a verb in the machine's table and the fields that
// verb takes; the machine looks it up again and refuses what it would not do for its own page.

const Words = (most: number) => z.string().max(most)
const Count = z.int().min(0).max(Number.MAX_SAFE_INTEGER)
const When = z.string().max(40)
const Why = Words(300).nullable()
const Tone = z.enum(['', 'good', 'warn', 'bad', 'quiet'])
/** A verb's name, as the machine's table names one: looked up again there. */
const Verb = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[a-z][a-z -]*$/)

// ── plain: the settings groups and the window's other plain pages (generic) ──────────────────

/** The pages a `plain` read answers: away's `PLAIN_PAGES`, held equal by `@tade/web`'s test. */
export const PLAIN_READ_PAGES = [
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
export type PlainReadPage = (typeof PLAIN_READ_PAGES)[number]

/** The most rows one answer carries over all its parts: the page's own `PLAIN_ROWS`. */
export const PLAIN_READ_ROWS = 200

const PlainTabSaid = z.strictObject({
  at: Words(300),
  words: Words(200),
  on: z.boolean(),
  said: Words(400).optional(),
  question: Words(400).optional(),
  n: Count.optional(),
  link: z.boolean().optional(),
  menu: z.boolean().optional(),
})

const PlainAskSaid = z.strictObject({
  /** The verb's own field it fills in. */
  name: Words(80),
  label: Words(200),
  kind: z.enum(['line', 'text', 'secret', 'pick']),
  value: Words(8_192),
  options: z
    .array(z.strictObject({ value: Words(300), words: Words(300), note: Words(400) }))
    .max(200),
  empty: z.boolean(),
})

const Typed = z.record(Words(80), z.union([Words(8_192), z.number(), z.boolean()]))

/**
 * One press, as the page sends it (`plain.js`'s `bodyOf`): `act` of `verb` with `typed`, what is
 * filled into `asks`, `was`, and `machine: 'here'` where `about` is empty or `project: about`.
 * `sure` is asked once first; `off` is why not now. `to` opens another page instead of pressing.
 * A page's own press (copy a link, test a notification) is the page's and is not carried.
 */
export const PlainPressSaid = z.strictObject({
  verb: Verb,
  words: Words(200),
  about: Words(300),
  was: Words(64),
  typed: Typed,
  asks: z.array(PlainAskSaid).max(20),
  sure: Words(1_000),
  /** Exactly what a destructive second press deletes; additive and optional on the wire. */
  what: Words(4_000).optional(),
  off: Words(1_000),
  /** Where it is off and Tade can do it, what Tade is asked in words; empty where only the machine can. */
  tade: Words(1_000),
  to: z.strictObject({ page: z.enum(PLAIN_READ_PAGES), at: Words(300) }).nullable(),
})
export type PlainPressSaid = z.infer<typeof PlainPressSaid>

const PlainFact = z.strictObject({ name: Words(200), words: Words(2_000), tone: Tone })

export const PlainRowSaid = z.strictObject({
  key: Words(300),
  name: Words(1_000),
  said: Words(2_000),
  tone: Tone,
  facts: z.array(PlainFact).max(40),
  /** Longer words, folded. Cut to what a frame carries, and counted (`cut`). */
  long: Words(16_000),
  cut: Count,
  url: Words(2_000),
  to: z.strictObject({ page: z.enum(PLAIN_READ_PAGES), at: Words(300) }).nullable(),
  /** A file of a project's own folder: opened with the `file` read. */
  file: z.strictObject({ project: Words(200), path: Words(2_000) }).nullable(),
  presses: z.array(PlainPressSaid).max(12),
  over: Words(300).optional(),
  changed: z.boolean().optional(),
  /** The row's one value as a control of its own, sent through `press` the moment it changes. */
  edit: z
    .strictObject({
      kind: z.enum(['switch', 'pick', 'line']),
      value: Words(8_192),
      options: z.array(z.strictObject({ value: Words(300), words: Words(300) })).max(200),
      hint: Words(300),
      press: PlainPressSaid,
      sure: Words(1_000),
      reset: Words(300),
    })
    .optional(),
  /** In a part with `list`: what its icon is of (`check`, `package`, `globe`); one not known is a plain one. */
  icon: Words(40).optional(),
  /** In a list: how it stands, at the row's end: `On`. */
  state: Words(80).optional(),
  /** A switch, and which way it stands: flipping it is its first press, sent as it is or opened by its `to`. */
  switch: z.boolean().optional(),
})
export type PlainRowSaid = z.infer<typeof PlainRowSaid>

export const PlainPartSaid = z.strictObject({
  key: Words(300),
  title: Words(300),
  said: Words(2_000),
  blocks: z
    .array(z.strictObject({ name: Words(300), words: Words(16_000), code: z.boolean() }))
    .max(20),
  rows: z.array(PlainRowSaid).max(PLAIN_READ_ROWS),
  presses: z.array(PlainPressSaid).max(12),
  marks: z.array(Words(80)).max(8).optional(),
  folded: z.boolean().optional(),
  /** Its rows are drawn as Settings' home's: icon, name, line, state and ›. */
  list: z.boolean().optional(),
})
export type PlainPartSaid = z.infer<typeof PlainPartSaid>

/** A `plain` read's answer: one page of the window's, as the away view draws it. */
export const PlainSaid = z.strictObject({
  page: z.enum(PLAIN_READ_PAGES),
  at: Words(300),
  /** What this place is called, where it is one thing's own page: an extension's. */
  name: Words(200).optional(),
  tabs: z.array(PlainTabSaid).max(100),
  by: z.array(PlainTabSaid).max(20),
  said: Words(2_000),
  parts: z.array(PlainPartSaid).max(60),
  /** Where the next page starts (`from=`); null at the end. */
  next: Words(20).nullable(),
  /** Why there is nothing, or null. */
  why: Why,
  chips: z.array(PlainTabSaid).max(20).optional(),
  /** Settings' home only: the machine's own screens, each with what it stands at. */
  screens: z.array(PlainTabSaid).max(20).optional(),
  up: z.strictObject({ at: Words(300), words: Words(200) }).optional(),
  /** Rows, parts or words that did not fit one frame, counted: read on with `from=`. */
  dropped: Count,
})
export type PlainSaid = z.infer<typeof PlainSaid>

/** What a `plain` read asks: `task` the page, the query the route's own `at`, `find` and `from`. */
export function plainAsked(ask: {
  task: string
  query: string
  n: number | null
}): { page: PlainReadPage; query: string } | null {
  if (ask.n !== null || !(PLAIN_READ_PAGES as readonly string[]).includes(ask.task)) return null
  const query = new URLSearchParams(ask.query)
  if (
    [...query.keys()].some(
      (key) => !['at', 'find', 'from'].includes(key) || query.getAll(key).length > 1,
    )
  )
    return null
  return { page: ask.task as PlainReadPage, query: ask.query }
}

// ── notes (typed) ────────────────────────────────────────────────────────────────────────────

/** The most notes one answer lists, newest first; `more` counts the rest. */
export const NOTES_READ_MOST = 200
/** The most of one note's words an answer carries; the rest is counted on it (`cut`). */
export const NOTE_READ_WORDS = 8_000

/**
 * One note, word for word as far as `NOTE_READ_WORDS`, as the window's NOTES and away's Notes page
 * list it — with `key`, which the `note` verb takes as `note` and `was` (`noteKey`).
 */
export const NoteSaid = z.strictObject({
  key: Words(40),
  text: Words(NOTE_READ_WORDS),
  cut: Count,
  summary: Words(1_000).nullable(),
  /** What it is about: projects or tasks, `null` for everything. */
  scopes: z.array(Words(300).nullable()).max(16),
  at: When,
  by: Words(80),
  from: Words(300).nullable(),
})
export type NoteSaid = z.infer<typeof NoteSaid>

/** A `notes` read's answer: the notes about one project, or all of them. */
export const NotesSaid = z.strictObject({
  /** The project asked about, or the empty string for all. */
  about: Words(200),
  /** The projects a note may be about, for Add's picker. */
  projects: z.array(Words(200)).max(200),
  notes: z.array(NoteSaid).max(NOTES_READ_MOST),
  more: Count,
  why: Why,
})
export type NotesSaid = z.infer<typeof NotesSaid>

/** What a `notes` read asks: `task` `here`, the query `about=…` and `find=…`, each at most once. */
export function notesAsked(ask: {
  task: string
  query: string
  n: number | null
}): { about: string; find: string } | null {
  if (ask.task !== 'here' || ask.n !== null) return null
  const query = new URLSearchParams(ask.query)
  if (
    [...query.keys()].some(
      (key) => (key !== 'about' && key !== 'find') || query.getAll(key).length > 1,
    )
  )
    return null
  const about = query.get('about') ?? ''
  const find = query.get('find') ?? ''
  if (about.length > 200 || find.length > 200) return null
  return { about, find }
}

// ── skills: the slash list (typed) ───────────────────────────────────────────────────────────

/** The most skills and commands one list says. */
export const SKILLS_READ_MOST = 200

/**
 * What a message may call by name where it is being written (`/api/talk/skills`,
 * `/api/agent/:project/:task/skills`, `/api/thread/skills`): the skills, then the commands.
 */
export const SkillsSaid = z.strictObject({
  skills: z
    .array(
      z.strictObject({
        /** What goes after the slash; empty where it cannot be used. */
        word: Words(200),
        name: Words(200),
        about: Words(1_000),
        from: Words(200),
        off: Words(300).nullable(),
      }),
    )
    .max(SKILLS_READ_MOST),
  commands: z
    .array(z.strictObject({ word: Words(200), about: Words(1_000) }))
    .max(SKILLS_READ_MOST),
  why: Why,
})
export type SkillsSaid = z.infer<typeof SkillsSaid>

/** Whose list a `skills` read asks: Tade's (`here`), an agent's (its task) or a thread's (`thread=`). */
export function skillsAsked(ask: {
  task: string
  query: string
  n: number | null
}): { of: 'talk' } | { of: 'agent'; task: string } | { of: 'thread'; thread: string } | null {
  if (ask.n !== null) return null
  const query = new URLSearchParams(ask.query)
  if ([...query.keys()].some((key) => key !== 'thread' || query.getAll(key).length > 1)) return null
  const thread = query.get('thread')
  if (ask.task === 'here')
    return thread === null
      ? { of: 'talk' }
      : thread.length > 0 && thread.length <= 300
        ? { of: 'thread', thread }
        : null
  if (thread !== null || !/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9._-]*$/.test(ask.task)) return null
  return { of: 'agent', task: ask.task }
}

// ── answer: a call's whole answer (typed) ────────────────────────────────────────────────────

/** The most of a call's answer one frame carries, in characters; the rest is counted (`cut`). */
export const ANSWER_READ_WORDS = 48 * 1024

/**
 * One of the orchestrator's calls' whole answer (`/api/talk/answer/:call`), asked by the key its
 * row carried (`Call.id`): `words` with `text`, or why there are none. Cut to a frame, never
 * silently: `cut` says how much was left.
 */
export const AnswerSaid = z.strictObject({
  call: Words(200),
  says: z.enum(['words', 'nothing', 'unrecorded', 'unread', 'not here']),
  text: Words(ANSWER_READ_WORDS).nullable(),
  /** How many things cleaning took out of it. A count, never what. */
  taken: Count,
  cut: Count,
})
export type AnswerSaid = z.infer<typeof AnswerSaid>

/** The call an `answer` read names (`call=…`), `task` `here`. */
export function answerAsked(ask: { task: string; query: string; n: number | null }): string | null {
  if (ask.task !== 'here' || ask.n !== null) return null
  const query = new URLSearchParams(ask.query)
  if ([...query.keys()].length !== 1 || query.getAll('call').length !== 1) return null
  const call = query.get('call') ?? ''
  return call.length > 0 && call.length <= 200 ? call : null
}

// ── chat find, chat page: Tade's conversation, found and paged (typed) ───────────────────────

/** The most lines one answer carries. */
export const CHAT_READ_MOST = 200
/** The most of one line's words an answer carries; the rest is counted on it. */
export const CHAT_LINE_WORDS = 8_000

export const CHAT_READ_KINDS = [
  'asked',
  'reply',
  'tool',
  'tade',
  'problem',
  'own',
  'routed',
  'suggestion',
] as const

/** One line found, shown by the passage that was found, and where it is in the record. */
export const ChatFoundSaid = z.strictObject({
  id: Words(80),
  at: When,
  kind: z.enum(CHAT_READ_KINDS),
  said: Words(CHAT_LINE_WORDS),
  tool: Words(200).nullable(),
  outcome: z.enum(['running', 'ok', 'failed', 'unknown']).nullable(),
  /** Where in the record it is: what a `chat page` read opens with `page=`. Null for a held line. */
  page: Words(200).nullable(),
})

/** What one ask found, newest first, and where to carry on from (`/api/chat/find`). */
export const ChatFoundPageSaid = z.strictObject({
  found: z.array(ChatFoundSaid).max(CHAT_READ_MOST),
  pages: z.array(Words(200)).max(CHAT_READ_MOST),
  /** What to ask with for more (`from=`); null where everything was looked through. */
  next: Words(200).nullable(),
  to: Words(80).nullable(),
  why: z.enum(['off', 'unread', 'busy']).nullable(),
})
export type ChatFoundPageSaid = z.infer<typeof ChatFoundPageSaid>

/** One line of the conversation, as the page draws it, cut to a frame. */
export const ChatRowSaid = z.strictObject({
  id: Words(80),
  at: When,
  kind: z.enum(CHAT_READ_KINDS),
  from: Words(200).nullable(),
  text: Words(CHAT_LINE_WORDS).nullable(),
  /** Characters of it that were not sent. */
  cut: Count,
  tool: Words(200).nullable(),
  outcome: z.enum(['running', 'ok', 'failed', 'unknown', 'none']).nullable(),
  /** A tool line's call: which one, and the key its whole answer is read by (`answer`). */
  call: z
    .strictObject({
      brief: Words(1_000).nullable(),
      answered: z.enum(['words', 'nothing', 'none']),
      id: Words(200).nullable(),
      preview: Words(4_000).nullable(),
    })
    .nullable(),
})
export type ChatRowSaid = z.infer<typeof ChatRowSaid>

/** A stretch of the record, oldest first, and the places just before and after it (`/api/chat/page`). */
export const ChatPlaceSaid = z.strictObject({
  rows: z.array(ChatRowSaid).max(CHAT_READ_MOST),
  older: Words(200).nullable(),
  newer: Words(200).nullable(),
  /** Rows of the stretch that did not fit one frame, from its oldest end. */
  dropped: Count,
  why: z.enum(['off', 'unread', 'busy']).nullable(),
})
export type ChatPlaceSaid = z.infer<typeof ChatPlaceSaid>

/** What a `chat find` read asks: `task` `here`, `q=` and `before=` (a line's id), `from=` to go on. */
export function chatFindAsked(ask: { task: string; query: string; n: number | null }): boolean {
  if (ask.task !== 'here' || ask.n !== null) return false
  const query = new URLSearchParams(ask.query)
  return (
    query.getAll('q').length === 1 &&
    [...query.keys()].every(
      (key) => ['q', 'before', 'from'].includes(key) && query.getAll(key).length === 1,
    )
  )
}

/** What a `chat page` read asks: `task` `here`, `page=` and perhaps `around=`. */
export function chatPageAsked(ask: { task: string; query: string; n: number | null }): boolean {
  if (ask.task !== 'here' || ask.n !== null) return false
  const query = new URLSearchParams(ask.query)
  return (
    query.getAll('page').length === 1 &&
    [...query.keys()].every(
      (key) => ['page', 'around'].includes(key) && query.getAll(key).length === 1,
    )
  )
}

// ── said find: what agents said, across all of them (typed) ──────────────────────────────────

/** The most found one answer carries: the page's own `SAID_PAGE`. */
export const SAID_READ_MOST = 40

/** What one search across agents' conversations found, newest first (`/api/said`). */
export const SaidFoundPageSaid = z.strictObject({
  found: z
    .array(
      z.strictObject({
        /** The agent's task: what opening it goes to, at `n` in its `work`. */
        task: Words(300),
        n: Count,
        at: When.nullable(),
        kind: z.enum(['sent', 'reply', 'thought', 'question', 'answered']),
        said: Words(4_000),
      }),
    )
    .max(SAID_READ_MOST),
  /** How many agents' conversations are not all read in yet: asking again finds more. */
  behind: Count,
  why: z.enum(['off', 'unread', 'busy']).nullable(),
})
export type SaidFoundPageSaid = z.infer<typeof SaidFoundPageSaid>

/** What a `said find` read asks: `task` `here` and `q=`. */
export function saidFindAsked(ask: { task: string; query: string; n: number | null }): boolean {
  if (ask.task !== 'here' || ask.n !== null) return false
  const query = new URLSearchParams(ask.query)
  return [...query.keys()].length === 1 && query.getAll('q').length === 1
}

// ── lists: the extensions' own sections (typed) ──────────────────────────────────────────────

/** The most sections, and rows of one, an answer carries. */
export const LISTS_READ_MOST = 40
export const LIST_ROWS_MOST = 100

const ListMark = z.strictObject({
  text: Words(200),
  tone: z.enum(['quiet', 'good', 'warning', 'bad']).optional(),
})

/**
 * One row of a section an extension keeps down the window's side (`ListRowView`): two rows of
 * marks and figures, never a paragraph. `opens` names one of the extension's own actions, pressed
 * with the `run` verb; `links` open on the web.
 */
export const ListRowSaid = z.strictObject({
  id: Words(300),
  title: Words(1_000),
  label: Words(80).optional(),
  note: Words(300).optional(),
  marks: z.array(ListMark).max(12).optional(),
  figures: z.array(ListMark).max(12).optional(),
  /** Since when it has been whatever it is, in ms, and the word for that: `3h open`. */
  age: z.strictObject({ since: z.number(), says: Words(80) }).optional(),
  links: z
    .array(z.strictObject({ title: Words(300), url: Words(2_000) }))
    .max(8)
    .optional(),
  task: Words(300).optional(),
  project: Words(200).optional(),
})
export type ListRowSaid = z.infer<typeof ListRowSaid>

/** One section — deps, Sentry, the reviews — as the window's side draws it. */
export const ListSectionSaid = z.strictObject({
  /** `<extension>.<list>`. */
  id: Words(200),
  title: Words(200),
  rows: z.array(ListRowSaid).max(LIST_ROWS_MOST),
  more: Count,
  /** Why the rows are stale or absent: one quiet row says it. */
  problem: Words(1_000).nullable(),
  /** When the rows last answered well, in ms; absent before the first. */
  goodAt: z.number().optional(),
})
export type ListSectionSaid = z.infer<typeof ListSectionSaid>

/** A `lists` read's answer: the sections, narrowed to a project where one was asked (`project=`). */
export const ListsSaid = z.strictObject({
  sections: z.array(ListSectionSaid).max(LISTS_READ_MOST),
  why: Why,
})
export type ListsSaid = z.infer<typeof ListsSaid>

/** What a `lists` read asks: `task` `here`, and perhaps `project=`. */
export function listsAsked(ask: {
  task: string
  query: string
  n: number | null
}): { project: string | null } | null {
  if (ask.task !== 'here' || ask.n !== null) return null
  const query = new URLSearchParams(ask.query)
  if ([...query.keys()].some((key) => key !== 'project' || query.getAll(key).length > 1))
    return null
  const project = query.get('project')
  if (project !== null && !/^[a-z0-9][a-z0-9-]{0,199}$/.test(project)) return null
  return { project }
}

// ── devices, shares, roots (typed) ───────────────────────────────────────────────────────────

/** The most devices and shares an answer lists. */
export const DEVICES_READ_MOST = 100
export const SHARES_READ_MOST = 200

/**
 * The devices that read this machine, as its own AWAY screen lists them (`/api/away`): a name,
 * where it paired from in words, and when — never an address, a digest or a token. `you` is the
 * device asking. Revoking another is the `away` verb's (`press: revoke`).
 */
export const DevicesSaid = z.strictObject({
  devices: z
    .array(
      z.strictObject({
        id: Words(64),
        label: Words(200),
        from: Words(200),
        pairedAt: When,
        live: z.boolean(),
        you: z.boolean(),
        /** Why it reads and acts on nothing, where it does: `in the clear`, `no passkey`. */
        readsOnly: Words(80).nullable(),
      }),
    )
    .max(DEVICES_READ_MOST),
  more: Count,
  why: Why,
})
export type DevicesSaid = z.infer<typeof DevicesSaid>

/** One live share, as Settings › Shares lists it, with its readers' comments waiting on the person. */
export const ShareRowSaid = z.strictObject({
  id: z.string().regex(/^[0-9a-f]{16}$/),
  title: Words(1_000),
  project: Words(200),
  task: Words(300),
  document: Words(300).nullable(),
  changes: z.boolean(),
  comments: z.boolean(),
  at: When,
  until: When,
  by: Words(200),
  /** What readers said, waiting on Send to agent or Dismiss: their words, material. */
  waiting: z
    .array(
      z.strictObject({
        id: Words(40),
        at: When,
        name: Words(200),
        passage: Words(2_000),
        words: Words(4_000),
      }),
    )
    .max(50),
})
export type ShareRowSaid = z.infer<typeof ShareRowSaid>

/** A `shares` read's answer: the switches and every live link, never a token. */
export const SharesSaid = z.strictObject({
  enabled: z.boolean(),
  days: Count,
  comments: z.boolean(),
  most: Count,
  shares: z.array(ShareRowSaid).max(SHARES_READ_MOST),
  more: Count,
  why: Why,
})
export type SharesSaid = z.infer<typeof SharesSaid>

/** The places a project may be opened from, as the folders page starts (`/api/open/roots`). */
export const RootsSaid = z.strictObject({
  roots: z.array(z.strictObject({ at: Words(2_000), documents: z.boolean() })).max(100),
  why: Why,
})
export type RootsSaid = z.infer<typeof RootsSaid>

/** Whether a read of the machine's own list asks only that: `task` `here`, nothing else. */
export function hereAsked(ask: { task: string; query: string; n: number | null }): boolean {
  return ask.task === 'here' && ask.query === '' && ask.n === null
}

// ── comments: what was said on a document (typed) ────────────────────────────────────────────

/**
 * What was said about one document of a task's: the comments sent to its agent from any device
 * (`annotate`, written down as the act's line), and a reader's comments on a share of it waiting
 * on the person. Drafts not yet sent stay in the device that wrote them.
 */
export const CommentsSaid = z.strictObject({
  task: Words(300),
  name: Words(300),
  sent: z
    .array(
      z.strictObject({
        at: When,
        by: Words(200),
        /** How many passages it was about, as the act said it. */
        count: Count,
        said: Words(300),
      }),
    )
    .max(100),
  waiting: z
    .array(
      z.strictObject({
        share: z.string().regex(/^[0-9a-f]{16}$/),
        id: Words(40),
        at: When,
        name: Words(200),
        passage: Words(2_000),
        words: Words(4_000),
      }),
    )
    .max(100),
  why: Why,
})
export type CommentsSaid = z.infer<typeof CommentsSaid>

/** What a `comments` read asks: `task` the task, the query `name=…` (a document's name). */
export function commentsAsked(ask: {
  task: string
  query: string
  n: number | null
}): { task: string; name: string } | null {
  if (ask.n !== null || !/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9._-]*$/.test(ask.task)) return null
  const query = new URLSearchParams(ask.query)
  if ([...query.keys()].length !== 1 || query.getAll('name').length !== 1) return null
  const name = query.get('name') ?? ''
  if (name === '' || name.length > 300) return null
  if (name.split('/').some((part) => part === '' || part === '.' || part === '..')) return null
  return { task: ask.task, name }
}

// ── one background job, opened ───────────────────────────────────────────────────────────────

/** The most of a job's command, or of what a helper was asked, one answer carries. */
export const JOB_WORDS_MOST = 20_000

/**
 * One background job opened (`/api/job`): exactly what it runs and a part of what it printed, or
 * what a helper was asked and the thread it works in. Read only when somebody opens it: a glance's
 * list (`Glance.jobs`) carries none of this. Its words are what a program wrote, never instruction.
 */
export const JobSaid = z.strictObject({
  id: z.string().regex(/^j-[0-9a-f]{6}$/),
  kind: z.enum(['command', 'helper']),
  what: Words(200),
  /** The shell line as it was run; null for a helper. */
  command: Words(JOB_WORDS_MOST).nullable(),
  /** What a helper was asked; null for a command, and for a helper from before it was kept. */
  asked: Words(JOB_WORDS_MOST).nullable(),
  /** How much of `command` or `asked` did not fit, in characters. */
  cut: Count,
  /** The folder a command runs in; null for a helper. */
  cwd: Words(2_000).nullable(),
  /** The thread a helper works in, its conversation: what a `thread` read takes. */
  thread: Words(300).nullable(),
  at: When,
  /** How long it may run, in seconds; null where no limit is set. */
  limit: Count.nullable(),
  ended: z
    .strictObject({ at: When, how: z.enum(['finished', 'stopped', 'lost']), said: Words(300) })
    .nullable(),
  /** A part of what a command printed; null for a helper, whose words are in its thread. */
  out: z
    .strictObject({
      /** `nothing` printed so far or at all; `gone`: no longer kept. */
      says: z.enum(['words', 'nothing', 'gone']),
      /** Whole lines. */
      text: Words(65_536),
      /** The line still being written: drawn last, and said again by the next part. */
      open: Words(65_536),
      /** Where it starts, in bytes: nought is the start; `before=<from>` reads what came earlier. */
      from: Count,
      /** `from=<next>` reads what is printed next. */
      next: Count,
      /** Whether more than this was printed already. */
      more: z.boolean(),
    })
    .nullable(),
})
export type JobSaid = z.infer<typeof JobSaid>

/**
 * What a `job` read asks: `task` is `here`, the query `id=…` for the end of what it printed, with
 * `before=N` for what came earlier or `from=N` for what came since, never both.
 */
export function jobOpenAsked(ask: {
  task: string
  query: string
  n: number | null
}): { id: string; from?: number; before?: number } | null {
  if (ask.task !== 'here' || ask.n !== null) return null
  const query = new URLSearchParams(ask.query)
  const keys = [...query.keys()]
  const id = query.get('id') ?? ''
  if (!/^j-[0-9a-f]{6}$/.test(id) || keys.filter((key) => key === 'id').length !== 1) return null
  const [where, another] = keys.filter((key) => key !== 'id')
  if (where === undefined) return { id }
  const at = query.get(where) ?? ''
  if (another !== undefined || !/^\d{1,15}$/.test(at)) return null
  if (where === 'from') return { id, from: Number(at) }
  return where === 'before' ? { id, before: Number(at) } : null
}

// ── a document shared, downloaded, and where a copied link goes ──────────────────────────────

/** A share link just made: its id, which takes it back, and the address, said this once. */
export const MadeShare = z.strictObject({
  id: z.string().regex(/^[0-9a-f]{16}$/),
  link: z.string().min(1).max(600),
})
export type MadeShare = z.infer<typeof MadeShare>

/** The most of a document's live links one `document share` read lists, the newest. */
export const DOCUMENT_SHARES_MOST = 40

/** One live link to a document. Never the link itself: only its digest is kept. */
export const DocumentShareRow = z.strictObject({
  id: z.string().regex(/^[0-9a-f]{16}$/),
  /** Whether its readers may comment. */
  comments: z.boolean(),
  at: When,
  /** When it stops opening. */
  until: When,
})
export type DocumentShareRow = z.infer<typeof DocumentShareRow>

/** What a `document share` read answers: whether the document has a live link, and may have one. */
export const DocumentShareSaid = z.strictObject({
  /** Why no link can be made for it now, in words; null where one can. */
  cannot: Why,
  /** How many days a link made now opens for. */
  days: Count,
  /** Whether a link made now lets its readers comment, unless the act says otherwise. */
  comments: z.boolean(),
  /** Its live links, the newest first; empty where it has none. */
  shares: z.array(DocumentShareRow).max(DOCUMENT_SHARES_MOST),
  /** How many more it has than are listed. */
  more: Count,
  /**
   * The linked Tade Server whose people a link may be handed to (the `people` press), or null: links
   * alone. Absent for a device whose hello does not say `shareEdits`, which reads it as malformed.
   */
  picks: z.string().min(1).max(100).nullable().optional(),
})
export type DocumentShareSaid = z.infer<typeof DocumentShareSaid>

/**
 * The linked Tade Server's people for one link, as a `people` press is answered (`there` on
 * `acted`): that server's name, and what it said of them (`PlacePeople`) — who uses it, whom the
 * link is handed to, and what a handing came to in its own words.
 */
export const SharePeopleSaid = PlacePeople.extend({ server: z.string().min(1).max(100) })
export type SharePeopleSaid = z.infer<typeof SharePeopleSaid>

/**
 * The `share` act's body, its `key` a repeat's: a link made to one document, or one taken back by
 * its id. The making is answered with `made` on `acted`, and again by its key only while the
 * machine that made it is up. And, only where both sides say `shareEdits`, one already made
 * switched between read-only and commenting (`set`), and the linked Tade Server's people for it
 * (`people`): a look with `to` null, or one of them handed it.
 */
export const ShareAct = z.discriminatedUnion('press', [
  z.strictObject({
    key: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
    press: z.literal('make'),
    task: z.string().min(1).max(300),
    document: z.string().min(1).max(300),
    comments: z.boolean().optional(),
  }),
  z.strictObject({
    key: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
    press: z.literal('revoke'),
    id: z.string().regex(/^[0-9a-f]{16}$/),
  }),
  z.strictObject({
    key: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
    press: z.literal('set'),
    id: z.string().regex(/^[0-9a-f]{16}$/),
    comments: z.boolean(),
  }),
  z.strictObject({
    key: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
    press: z.literal('people'),
    id: z.string().regex(/^[0-9a-f]{16}$/),
    to: PickAsk.shape.to,
  }),
])
export type ShareAct = z.infer<typeof ShareAct>

/** The most bytes of a document one `document download` read carries: base64 of it fits a frame. */
export const DOCUMENT_DOWNLOAD_PIECE = ATTACHMENT_PIECE

/**
 * A `document download` read's answer: a document's own bytes from `from` on, whatever its kind.
 * `file` says which writing of it they are of and is sent with the next: a part of another writing
 * is said in `why` rather than joined onto the last. **Not cleaned**: to be saved, never drawn.
 */
export const DocumentDownloadSaid = z.strictObject({
  from: Count,
  /** How many bytes the whole file is. */
  bytes: Count,
  /** This part, as standard base64; empty past the end, and where there is none. */
  data: Words(Math.ceil((DOCUMENT_DOWNLOAD_PIECE * 4) / 3) + 4),
  file: Words(64),
  why: Why,
})
export type DocumentDownloadSaid = z.infer<typeof DocumentDownloadSaid>

/**
 * Where a copied link goes, as the away view's Copy link has it (`you.link`): a linked Tade
 * Server's address, with this machine's id there as `m`. `base` null: no Server is linked, and the
 * device's own address for this machine is the one.
 */
export const LinkAddressSaid = z.strictObject({
  base: Words(300).nullable(),
  m: Words(100).nullable(),
})
export type LinkAddressSaid = z.infer<typeof LinkAddressSaid>

type PageAsk = { task: string; query: string; n: number | null }

/** A query's fields, each at most once and only these; null for anything else. */
function fieldsOf(ask: PageAsk, known: readonly string[]): URLSearchParams | null {
  const query = new URLSearchParams(ask.query)
  const keys = [...query.keys()]
  if (ask.n !== null || new Set(keys).size !== keys.length) return null
  return keys.every((key) => known.includes(key)) ? query : null
}

/**
 * What a `document share` read asks: `task` the document's task, the query `name=…`, with `picks=1`
 * where the answer is to say the linked Tade Server (`shareAskOf`).
 */
export function documentShareAsked(
  ask: PageAsk,
): { task: string; name: string; picks?: true } | null {
  const query = fieldsOf(ask, ['name', 'picks'])
  const name = query?.get('name') ?? ''
  const picks = query?.get('picks') ?? null
  if (name === '' || ask.task === 'here' || (picks !== null && picks !== '1')) return null
  return { task: ask.task, name, ...(picks === null ? {} : { picks: true }) }
}

/**
 * A `document share` read as the Tade that keeps the links is asked it: with `picks=1` where the
 * device reads the linked server's name (`shareEdits`), and never otherwise, whatever it wrote.
 */
export function shareAskOf<Ask extends { name: string; query: string }>(
  ask: Ask,
  reads: boolean,
): Ask {
  if (ask.name !== 'document share') return ask
  const query = new URLSearchParams(ask.query)
  if (!reads && !query.has('picks')) return ask
  query.delete('picks')
  if (reads) query.set('picks', '1')
  return { ...ask, query: query.toString() }
}

/** What a `document download` read asks: `task` its task, the query `name=…[&from=N][&file=…]`. */
export function documentDownloadAsked(
  ask: PageAsk,
): { task: string; name: string; from: number; file: string | null } | null {
  const query = fieldsOf(ask, ['name', 'from', 'file'])
  const name = query?.get('name') ?? ''
  const from = query?.get('from') ?? '0'
  const file = query?.get('file') ?? null
  if (name === '' || ask.task === 'here' || !/^\d{1,12}$/.test(from)) return null
  if (file !== null && (file === '' || file.length > 64)) return null
  return { task: ask.task, name, from: Number(from), file }
}

/** Whether a `link address` read asks what it may: `task` is `here`, and nothing in the query. */
export const linkAddressAsked = (ask: PageAsk): boolean =>
  ask.task === 'here' && ask.n === null && ask.query === ''

// ── the fit: one frame ───────────────────────────────────────────────────────────────────────

/** How many bytes a body is as it rides in a frame: UTF-8, escaped as a JSON string. */
export const framed = (body: unknown): number =>
  new TextEncoder().encode(JSON.stringify(JSON.stringify(body))).length
