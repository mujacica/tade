import { type Note, noteKey, type Share, scopesOf } from '@tade/core'
import { ATTACHMENT_PIECE } from '@tade/protocol/attachments'
import {
  type GateLooksSaid,
  gateLooksAsked,
  gatePictureAsked,
  gatePictureOf,
} from '@tade/protocol/gate-looks'
import {
  ANSWER_READ_WORDS,
  AnswerSaid,
  answerAsked,
  CHAT_LINE_WORDS,
  CHAT_READ_MOST,
  ChatFoundPageSaid,
  ChatPlaceSaid,
  CommentsSaid,
  chatFindAsked,
  chatPageAsked,
  commentsAsked,
  DEVICES_READ_MOST,
  DevicesSaid,
  DOCUMENT_SHARES_MOST,
  DocumentDownloadSaid,
  DocumentShareSaid,
  documentDownloadAsked,
  documentShareAsked,
  framed,
  hereAsked,
  JOB_WORDS_MOST,
  JobSaid,
  jobOpenAsked,
  LIST_ROWS_MOST,
  LISTS_READ_MOST,
  LinkAddressSaid,
  ListsSaid,
  linkAddressAsked,
  listsAsked,
  NOTE_READ_WORDS,
  NOTES_READ_MOST,
  NotesSaid,
  notesAsked,
  PLAIN_READ_ROWS,
  PlainSaid,
  plainAsked,
  RootsSaid,
  SAID_READ_MOST,
  SaidFoundPageSaid,
  SHARES_READ_MOST,
  SharesSaid,
  SKILLS_READ_MOST,
  SkillsSaid,
  saidFindAsked,
  skillsAsked,
} from '@tade/protocol/pages'
import type {
  CallAnswer,
  ChatPlace,
  documentShares,
  FoundPage,
  JobRead,
  PlainPage,
  PlainWanted,
  SaidPage,
  SaidPicture,
  SharesAnswer,
  SkillsOut,
  WebGateLooks,
} from '@tade/web'
import type { PlaceReadAsk } from '@tade/web/places'
import type { WebPageReads } from '@tade/web/reads'
import type { ListSectionView } from '../frame.ts'

// The rest of what a device reads of this machine over `tade/1` (`@tade/protocol`'s `pages.ts`,
// parity audit G5, G7, G8, G10, G11): **each out of the very half this machine's away view
// answers a page's route with** — the plain screens' (`web-plain.ts`), the notes the window holds,
// the slash list (`web-skills.ts`), a call's answer (`answering.ts`), the conversation's search
// and record (`web-finding.ts`), what agents said (`web-said.ts`), the extensions' sections as the
// side draws them (`rows.ts`'s `listsShown`), the AWAY screen's devices (`web-panel.ts`), Settings
// › Shares (`shared.ts`), the folders page's roots (`web-opened.ts`) — handed in as functions, so
// this file asks for nothing of the window's own and cleans nothing a second time: what the halves
// hand back is already what a page is sent. It says it in the protocol's words and fits it to one
// frame, **counting what did not fit** and never cutting in silence.

/** What the window hands in: each half as a function, absent where it holds none. */
export interface PageDoors {
  /** One plain page, cleaned as a page is sent it (`plainOut`). */
  plain?: (page: PlainPage['page'], wanted: PlainWanted) => Promise<PlainPage>
  /** Every note the person told Tade, word for word, and the projects a note may be about. */
  notes?: () => { notes: readonly Note[]; projects: readonly string[] }
  /** The slash list where a message is written: Tade's, an agent's, a thread's. */
  skills?: {
    talk: () => Promise<SkillsOut>
    agent: (task: string) => Promise<SkillsOut>
    thread: (thread: string) => Promise<SkillsOut>
  }
  /** One call's whole answer, by its key (`/api/talk/answer/:call`). */
  answer?: (call: string) => Promise<CallAnswer>
  /** The conversation's search and record, by the route's own query. */
  find?: (query: URLSearchParams, signal: AbortSignal) => Promise<FoundPage>
  place?: (query: URLSearchParams, signal: AbortSignal) => Promise<ChatPlace>
  /** What agents said, by the route's own query (`/api/said`). */
  said?: (query: URLSearchParams, signal: AbortSignal) => Promise<SaidPage>
  /** The extensions' sections, as the side draws them (`listsShown`). */
  lists?: () => Promise<readonly ListSectionView[]>
  /** The devices, as the AWAY screen lists them, `you` the asking one by its id. */
  devices?: () => readonly {
    id: string
    label: string
    from: string
    pairedAt: number
    live: boolean
    readsOnly?: string
  }[]
  /** Settings › Shares, as a look answers it (`sharesAnswer`). */
  shares?: () => Promise<SharesAnswer>
  /** Where a project may be opened from, where paths are shown at all. */
  roots?: () => { roots: readonly { at: string; documents: boolean }[] } | null
  /** The comments sent to a task's agent on its document, and a reader's waiting there. */
  comments?: (task: string, name: string) => Promise<Omit<CommentsSaid, 'task' | 'name' | 'why'>>
  /** One background job opened, with `most` bytes of what it printed (`jobOut`); null for none by that id. */
  job?: (
    ask: { id: string; from?: number; before?: number },
    most: number,
  ) => Promise<JobRead | null>
  /** What a gate is doing on a task (`gate-looks.ts`), and one of its pictures made small. */
  gateLooks?: WebGateLooks
  small?: (
    picture: SaidPicture,
  ) => Promise<(SaidPicture & { width?: number | null; height?: number | null }) | null>
  /** One document's links, and why none can be made (`documentShares`); absent where none are kept. */
  documentShare?: (what: {
    task: string
    document: string
  }) => Promise<Awaited<ReturnType<typeof documentShares>>>
  /** A part of any document's own bytes (`downloadPart`); null for a name that is none. */
  download?: (asked: {
    task: string
    name: string
    from: number
    file: string | null
  }) => Promise<DocumentDownloadSaid | null>
  /** Where a copied link goes: a linked Tade Server and this machine's id there; null for none. */
  link?: () => { base: string; m: string | null } | null
}

/**
 * What was said about one document, as a fold over the journal: each `annotate` a device sent
 * that was done (`web_did`, `about` its name) — when, by whom and how many passages, never the
 * words, which are in the agent's conversation — and a reader's comments on a share of it still
 * waiting on the person. What a page keeps unsent is that page's own.
 */
export async function documentComments(
  client: {
    events: (filter: {
      task?: string
      types?: readonly 'web_did'[]
    }) => Promise<readonly { ts: string; detail: Record<string, unknown> }[]>
  },
  task: string,
  name: string,
  sharing?: {
    store: { open(): Promise<void>; live(): readonly Share[] }
  },
): Promise<Omit<CommentsSaid, 'task' | 'name' | 'why'>> {
  const lines = await client.events({ task, types: ['web_did'] })
  const sent = lines
    .filter(
      (one) =>
        one.detail.tool === 'annotate' &&
        one.detail.about === name &&
        typeof one.detail.state === 'string' &&
        one.detail.state !== 'refused',
    )
    .map((one) => {
      const state = String(one.detail.state)
      const count = Number(/(\d+) comments?/.exec(state)?.[1] ?? '0')
      const device = typeof one.detail.device === 'string' ? one.detail.device : ''
      return {
        at: one.ts.slice(0, 40),
        by: device === '' ? 'you' : `device ${device}`.slice(0, 200),
        count,
        said: state.slice(0, 300),
      }
    })
  if (sharing !== undefined) await sharing.store.open()
  const waiting = (sharing?.store.live() ?? [])
    .filter((one) => one.what.task === task && one.what.document === name)
    .flatMap((one) =>
      one.waiting.map((said) => ({
        share: one.id,
        id: said.id.slice(0, 40),
        at: new Date(said.at).toISOString(),
        name: said.name.slice(0, 200),
        passage: said.passage.slice(0, 2_000),
        words: said.words.slice(0, 4_000),
      })),
    )
  return { sent, waiting }
}

const cut = (text: string, most: number) => ({
  text: text.length > most ? text.slice(0, most) : text,
  cut: Math.max(0, text.length - most),
})

/** The protocol's reads over this machine's own halves. */
export function pageReads(doors: PageDoors): WebPageReads {
  return {
    async read(ask, by, most, signal) {
      switch (ask.name) {
        case 'plain':
          return plainRead(doors, ask, most)
        case 'notes':
          return notesRead(doors, ask, most)
        case 'skills':
          return skillsRead(doors, ask)
        case 'answer':
          return answerRead(doors, ask)
        case 'chat find':
          return findRead(doors, ask, signal, most)
        case 'chat page':
          return placeRead(doors, ask, signal, most)
        case 'said find':
          return saidRead(doors, ask, signal)
        case 'lists':
          return listsRead(doors, ask, most)
        case 'devices':
          return devicesRead(doors, ask, by)
        case 'shares':
          return sharesRead(doors, ask, most)
        case 'roots':
          return rootsRead(doors, ask)
        case 'comments':
          return commentsRead(doors, ask)
        case 'job':
          return jobRead(doors, ask, most)
        case 'document share':
          return documentShareRead(doors, ask)
        case 'document download':
          return downloadRead(doors, ask)
        case 'link address':
          return linkRead(doors, ask)
        case 'gate looks':
          return gateLooksRead(doors, ask, most)
        case 'gate picture':
          return gatePictureRead(doors, ask)
        default:
          return null
      }
    },
  }
}

type Answer = Promise<string | { refused: string } | null>
const off = (what: string) => ({ refused: `this machine does not show ${what} to a device` })

/** A plain page, fitted to one frame: parts' rows from the end, long words cut, each counted. */
async function plainRead(doors: PageDoors, ask: PlaceReadAsk, most: number): Answer {
  const asked = plainAsked(ask)
  if (asked === null) return null
  if (doors.plain === undefined) return off('its settings and plain pages')
  const query = new URLSearchParams(asked.query)
  const from = query.get('from') ?? '0'
  if (!/^\d{1,9}$/.test(from)) return null
  const page = await doors.plain(asked.page, {
    at: query.get('at') ?? '',
    find: query.get('find') ?? '',
    from: Number(from),
  })
  return JSON.stringify(plainFitted(page, most))
}

/** A page in the protocol's words, every row checked and one that would not be costing itself. */
export function plainFitted(page: PlainPage, most: number): PlainSaid {
  let dropped = 0
  const rowOf = (row: PlainPage['parts'][number]['rows'][number]) => {
    const long = cut(row.long, 16_000)
    const out = {
      key: row.key,
      name: row.name,
      said: row.said,
      tone: row.tone,
      facts: row.facts.slice(0, 40),
      long: long.text,
      cut: long.cut,
      url: row.url,
      to: row.to,
      file: row.file,
      presses: row.presses.slice(0, 12).map(pressOf),
      ...(row.over === undefined ? {} : { over: row.over }),
      ...(row.changed === undefined ? {} : { changed: row.changed }),
      ...(row.edit === undefined ? {} : { edit: { ...row.edit, press: pressOf(row.edit.press) } }),
      ...(row.icon === undefined ? {} : { icon: row.icon }),
      ...(row.state === undefined ? {} : { state: row.state }),
      ...(row.switch === undefined ? {} : { switch: row.switch }),
    }
    const checked = PlainSaid.shape.parts.element.shape.rows.element.safeParse(out)
    if (checked.success) return checked.data
    dropped++
    return null
  }
  const parts = page.parts.slice(0, 60).map((part) => ({
    key: part.key,
    title: part.title,
    said: part.said,
    blocks: part.blocks.slice(0, 20).map((one) => ({ ...one, words: one.words.slice(0, 16_000) })),
    rows: part.rows
      .slice(0, PLAIN_READ_ROWS)
      .map(rowOf)
      .filter((one) => one !== null),
    presses: part.presses
      .slice(0, 12)
      .map(pressOf)
      .filter((one) => PlainSaid.shape.parts.element.shape.presses.element.safeParse(one).success),
    ...(part.marks === undefined ? {} : { marks: part.marks.slice(0, 8) }),
    ...(part.folded === undefined ? {} : { folded: part.folded }),
    ...(part.list === undefined ? {} : { list: part.list }),
  }))
  dropped += page.parts.slice(60).reduce((sum, part) => sum + part.rows.length, 0)
  let said: PlainSaid = {
    page: page.page,
    at: page.at,
    ...(page.name === undefined ? {} : { name: page.name.slice(0, 200) }),
    tabs: page.tabs.slice(0, 100),
    by: page.by.slice(0, 20),
    said: page.said,
    parts,
    next: page.next,
    why: page.why === null ? null : page.why.slice(0, 300),
    ...(page.chips === undefined ? {} : { chips: page.chips.slice(0, 20) }),
    ...(page.screens === undefined ? {} : { screens: page.screens.slice(0, 20) }),
    ...(page.up === undefined ? {} : { up: page.up }),
    dropped,
  }
  // Too big for a frame: the last rows go, counted, and the device reads on from `next`.
  while (framed(said) > most) {
    const last = [...said.parts].reverse().find((part) => part.rows.length > 0)
    if (last === undefined) break
    last.rows = last.rows.slice(0, -Math.max(1, Math.ceil(last.rows.length / 10)))
    said = { ...said, dropped: said.dropped + 1 }
  }
  const checked = PlainSaid.safeParse(said)
  if (checked.success) return checked.data
  return PlainSaid.parse({
    ...said,
    tabs: [],
    by: [],
    parts: [],
    chips: undefined,
    screens: undefined,
    up: undefined,
    why: 'that page could not be said to a device',
  })
}

/** A press as the protocol carries one: a page's own press (copy, test) is the page's alone. */
function pressOf(press: PlainPage['parts'][number]['presses'][number]) {
  return {
    verb: press.verb,
    words: press.words,
    about: press.about,
    was: press.was,
    typed: press.typed,
    asks: press.asks.slice(0, 20),
    sure: press.sure,
    off: press.off,
    tade: press.tade,
    to: press.to,
  }
}

/** The notes, newest first, as the window's NOTES and the Notes page list them. */
async function notesRead(doors: PageDoors, ask: PlaceReadAsk, most: number): Answer {
  const asked = notesAsked(ask)
  if (asked === null) return null
  if (doors.notes === undefined) return off('its notes')
  const { notes, projects } = doors.notes()
  const find = asked.find.trim().toLowerCase()
  const under = (scope: string | null) =>
    scope === asked.about || scope?.startsWith(`${asked.about}/`) === true
  const shown = notes
    .filter((one) => asked.about === '' || scopesOf(one).some(under))
    .filter(
      (one) => find === '' || `${one.summary ?? ''}\n${one.text}`.toLowerCase().includes(find),
    )
    .sort((a, b) => b.at.localeCompare(a.at))
  const rows = shown.slice(0, NOTES_READ_MOST).map((one) => {
    const text = cut(one.text, NOTE_READ_WORDS)
    return {
      key: noteKey(one),
      text: text.text,
      cut: text.cut,
      summary: one.summary === undefined ? null : one.summary.slice(0, 1_000),
      scopes: scopesOf(one).slice(0, 16),
      at: one.at.slice(0, 40),
      by: one.by.slice(0, 80),
      from: one.from === undefined ? null : one.from.slice(0, 300),
    }
  })
  let said: NotesSaid = {
    about: asked.about,
    projects: projects.slice(0, 200),
    notes: rows,
    more: shown.length - rows.length,
    why: null,
  }
  while (framed(said) > most && said.notes.length > 0)
    said = { ...said, notes: said.notes.slice(0, -1), more: said.more + 1 }
  return JSON.stringify(NotesSaid.parse(said))
}

/** The slash list where a message is written: Tade's, an agent's or a thread's. */
async function skillsRead(doors: PageDoors, ask: PlaceReadAsk): Answer {
  const asked = skillsAsked(ask)
  if (asked === null) return null
  if (doors.skills === undefined) return off('its skills')
  const got =
    asked.of === 'talk'
      ? await doors.skills.talk()
      : asked.of === 'agent'
        ? await doors.skills.agent(asked.task)
        : await doors.skills.thread(asked.thread)
  const said: SkillsSaid = {
    skills: got.skills.slice(0, SKILLS_READ_MOST).map((one) => ({
      word: one.word.slice(0, 200),
      name: one.name.slice(0, 200),
      about: one.about.slice(0, 1_000),
      from: one.from.slice(0, 200),
      off: one.off === null ? null : one.off.slice(0, 300),
    })),
    commands: got.commands
      .slice(0, SKILLS_READ_MOST)
      .map((one) => ({ word: one.word.slice(0, 200), about: one.about.slice(0, 1_000) })),
    why: got.why === null ? null : got.why.slice(0, 300),
  }
  return JSON.stringify(SkillsSaid.parse(said))
}

/** One call's whole answer, cut to a frame and counted. */
async function answerRead(doors: PageDoors, ask: PlaceReadAsk): Answer {
  const call = answerAsked(ask)
  if (call === null) return null
  if (doors.answer === undefined) return off('what its orchestrator’s calls answered')
  const got = await doors.answer(call)
  const text = got.text === null ? null : cut(got.text, ANSWER_READ_WORDS)
  const said: AnswerSaid = {
    call: got.call.slice(0, 200),
    says: got.says,
    text: text?.text ?? null,
    taken: got.taken,
    cut: text?.cut ?? 0,
  }
  return JSON.stringify(AnswerSaid.parse(said))
}

/** What was found in Tade's conversation, newest first. */
async function findRead(
  doors: PageDoors,
  ask: PlaceReadAsk,
  signal: AbortSignal,
  most: number,
): Answer {
  if (!chatFindAsked(ask)) return null
  if (doors.find === undefined) return off('a search of its conversation')
  const got = await doors.find(new URLSearchParams(ask.query), signal)
  let said: ChatFoundPageSaid = {
    found: got.found.slice(0, CHAT_READ_MOST).map((one) => ({
      id: one.id.slice(0, 80),
      at: one.at.slice(0, 40),
      kind: one.kind,
      said: one.said.slice(0, CHAT_LINE_WORDS),
      tool: one.tool === null ? null : one.tool.slice(0, 200),
      outcome: one.outcome,
      page: one.page === null ? null : one.page.slice(0, 200),
    })),
    pages: got.pages.slice(0, CHAT_READ_MOST).map((one) => one.slice(0, 200)),
    next: got.next === null ? null : got.next.slice(0, 200),
    to: got.to === null ? null : got.to.slice(0, 80),
    why: got.why,
  }
  // What did not fit is found again from `next`, which the oldest kept one is newer than.
  while (framed(said) > most && said.found.length > 1)
    said = { ...said, found: said.found.slice(0, -1) }
  return JSON.stringify(ChatFoundPageSaid.parse(said))
}

/** A stretch of the record, oldest first, cut from its oldest end to fit and counted. */
async function placeRead(
  doors: PageDoors,
  ask: PlaceReadAsk,
  signal: AbortSignal,
  most: number,
): Answer {
  if (!chatPageAsked(ask)) return null
  if (doors.place === undefined) return off('its conversation’s record')
  const got = await doors.place(new URLSearchParams(ask.query), signal)
  const rows = got.rows.map((row) => {
    const text = row.text === null ? null : cut(row.text.words, CHAT_LINE_WORDS)
    return {
      id: row.id.slice(0, 80),
      at: row.at.slice(0, 40),
      kind: row.kind,
      from: row.from === null ? null : row.from.slice(0, 200),
      text: text?.text ?? null,
      cut: (text?.cut ?? 0) + (row.text?.more === true ? 1 : 0),
      tool: row.tool === null ? null : row.tool.slice(0, 200),
      outcome: row.outcome,
      call:
        row.call === null
          ? null
          : {
              brief: row.call.brief === null ? null : row.call.brief.slice(0, 1_000),
              answered: row.call.answered,
              id: row.call.id === null ? null : row.call.id.slice(0, 200),
              preview:
                row.call.preview === undefined || row.call.preview === null
                  ? null
                  : row.call.preview.slice(0, 4_000),
            },
    }
  })
  const kept = rows.slice(-CHAT_READ_MOST)
  let said: ChatPlaceSaid = {
    rows: kept,
    older: got.older === null ? null : got.older.slice(0, 200),
    newer: got.newer === null ? null : got.newer.slice(0, 200),
    dropped: rows.length - kept.length,
    why: got.why,
  }
  while (framed(said) > most && said.rows.length > 0)
    said = { ...said, rows: said.rows.slice(1), dropped: said.dropped + 1 }
  return JSON.stringify(ChatPlaceSaid.parse(said))
}

/** What agents said, newest first. */
async function saidRead(doors: PageDoors, ask: PlaceReadAsk, signal: AbortSignal): Answer {
  if (!saidFindAsked(ask)) return null
  if (doors.said === undefined) return off('a search of what its agents said')
  const got = await doors.said(new URLSearchParams(ask.query), signal)
  const said: SaidFoundPageSaid = {
    found: got.found.slice(0, SAID_READ_MOST).map((one) => ({
      task: one.task.slice(0, 300),
      n: Math.max(0, one.n),
      at: one.at === null ? null : one.at.slice(0, 40),
      kind: one.kind,
      said: one.said.slice(0, 4_000),
    })),
    behind: Math.max(0, got.behind),
    why: got.why,
  }
  return JSON.stringify(SaidFoundPageSaid.parse(said))
}

/** The extensions' sections, as the side draws them, narrowed to a project where one was asked. */
async function listsRead(doors: PageDoors, ask: PlaceReadAsk, most: number): Answer {
  const asked = listsAsked(ask)
  if (asked === null) return null
  if (doors.lists === undefined) return off('its extensions’ sections')
  const here = (row: { project?: string }) =>
    asked.project === null || row.project === undefined || row.project === asked.project
  // Sections that could not be asked for are said in words, never a side with none on it.
  let held: readonly ListSectionView[]
  try {
    held = await doors.lists()
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error)
    return { refused: `its extensions’ sections could not be read now: ${why}`.slice(0, 300) }
  }
  const sections = held
    .slice(0, LISTS_READ_MOST)
    .map((section) => {
      const rows = section.rows.filter(here)
      const kept = rows.slice(0, LIST_ROWS_MOST).map((row) => ({
        id: row.id.slice(0, 300),
        title: row.title.slice(0, 1_000),
        ...(row.label === undefined ? {} : { label: row.label.slice(0, 80) }),
        ...(row.note === undefined ? {} : { note: row.note.slice(0, 300) }),
        ...(row.marks === undefined ? {} : { marks: marksOf(row.marks) }),
        ...(row.figures === undefined ? {} : { figures: marksOf(row.figures) }),
        ...(row.age === undefined
          ? {}
          : { age: { since: row.age.since, says: row.age.says.slice(0, 80) } }),
        ...(row.links === undefined
          ? {}
          : {
              links: row.links
                .slice(0, 8)
                .map((one) => ({ title: one.title.slice(0, 300), url: one.url.slice(0, 2_000) })),
            }),
        ...(row.task === undefined ? {} : { task: row.task.slice(0, 300) }),
        ...(row.project === undefined ? {} : { project: row.project.slice(0, 200) }),
      }))
      return {
        id: section.id.slice(0, 200),
        title: section.title.slice(0, 200),
        rows: kept,
        more: rows.length - kept.length,
        problem: section.problem === null ? null : section.problem.slice(0, 1_000),
        ...(section.goodAt === undefined ? {} : { goodAt: section.goodAt }),
      }
    })
    // A project with none of a section's rows has no heading either, as the side draws it.
    .filter((one) => one.rows.length > 0 || one.problem !== null)
  let said: ListsSaid = { sections, why: null }
  while (framed(said) > most) {
    const big = said.sections.reduce<(typeof sections)[number] | null>(
      (most, one) => (most === null || one.rows.length > most.rows.length ? one : most),
      null,
    )
    if (big === null || big.rows.length === 0) break
    big.rows = big.rows.slice(0, -1)
    big.more++
  }
  // Each row held to the schema: one that would not fit costs itself, never the section.
  said = {
    ...said,
    sections: said.sections.map((one) => {
      const rows = one.rows.filter(
        (row) => ListsSaid.shape.sections.element.shape.rows.element.safeParse(row).success,
      )
      return { ...one, rows, more: one.more + one.rows.length - rows.length }
    }),
  }
  return JSON.stringify(ListsSaid.parse(said))
}

const marksOf = (marks: readonly { text: string; tone?: 'quiet' | 'good' | 'warning' | 'bad' }[]) =>
  marks
    .slice(0, 12)
    .map((one) => ({ text: one.text.slice(0, 200), ...(one.tone ? { tone: one.tone } : {}) }))

/** The devices, as the AWAY screen lists them: a name, where from in words, and when. */
async function devicesRead(doors: PageDoors, ask: PlaceReadAsk, by: string): Answer {
  if (!hereAsked(ask)) return null
  if (doors.devices === undefined) return off('its devices')
  const all = doors.devices()
  const said: DevicesSaid = {
    devices: all.slice(0, DEVICES_READ_MOST).map((one) => ({
      id: one.id.slice(0, 64),
      label: one.label.slice(0, 200),
      from: one.from.slice(0, 200),
      pairedAt: new Date(one.pairedAt).toISOString(),
      live: one.live,
      you: one.id === by,
      readsOnly: one.readsOnly === undefined ? null : one.readsOnly.slice(0, 80),
    })),
    more: Math.max(0, all.length - DEVICES_READ_MOST),
    why: null,
  }
  return JSON.stringify(DevicesSaid.parse(said))
}

/** Settings › Shares: the switches and every live link, never a token. */
async function sharesRead(doors: PageDoors, ask: PlaceReadAsk, most: number): Answer {
  if (!hereAsked(ask)) return null
  if (doors.shares === undefined) return off('its share links')
  const got = await doors.shares()
  const rows = got.shares.slice(0, SHARES_READ_MOST).map((one) => ({
    id: one.id,
    title: one.title.slice(0, 1_000),
    project: one.project.slice(0, 200),
    task: one.task.slice(0, 300),
    document: one.document === null ? null : one.document.slice(0, 300),
    changes: one.changes,
    comments: one.comments,
    at: one.at,
    until: one.until,
    by: one.by.slice(0, 200),
    waiting: one.waiting.slice(0, 50).map((said) => ({
      id: said.id.slice(0, 40),
      at: new Date(said.at).toISOString(),
      name: said.name.slice(0, 200),
      passage: said.passage.slice(0, 2_000),
      words: said.words.slice(0, 4_000),
    })),
  }))
  let said: SharesSaid = {
    enabled: got.enabled,
    days: got.days,
    comments: got.comments,
    most: got.most,
    shares: rows,
    more: got.shares.length - rows.length,
    why: got.cannot === null ? null : got.cannot.slice(0, 300),
  }
  while (framed(said) > most && said.shares.length > 0)
    said = { ...said, shares: said.shares.slice(0, -1), more: said.more + 1 }
  return JSON.stringify(SharesSaid.parse(said))
}

/** Where a project may be opened from; none, said, where paths are not shown. */
async function rootsRead(doors: PageDoors, ask: PlaceReadAsk): Answer {
  if (!hereAsked(ask)) return null
  const got = doors.roots?.() ?? null
  const said: RootsSaid =
    got === null
      ? { roots: [], why: 'this machine opens no project from a device' }
      : {
          roots: got.roots
            .slice(0, 100)
            .map((one) => ({ at: one.at.slice(0, 2_000), documents: one.documents })),
          why: null,
        }
  return JSON.stringify(RootsSaid.parse(said))
}

/** What was said about one document: sent to its agent, and a reader's waiting on the person. */
async function commentsRead(doors: PageDoors, ask: PlaceReadAsk): Answer {
  const asked = commentsAsked(ask)
  if (asked === null) return null
  if (doors.comments === undefined) return off('the comments on its documents')
  const got = await doors.comments(asked.task, asked.name)
  const said: CommentsSaid = {
    task: asked.task,
    name: asked.name,
    sent: got.sent.slice(-100),
    waiting: got.waiting.slice(0, 100),
    why: null,
  }
  return JSON.stringify(CommentsSaid.parse(said))
}

/** Whether one document has a live link, and may have one: the newest first, and never a link. */
async function documentShareRead(doors: PageDoors, ask: PlaceReadAsk): Answer {
  const asked = documentShareAsked(ask)
  if (asked === null) return null
  if (doors.documentShare === undefined) return off('its share links')
  const got = await doors.documentShare({ task: asked.task, document: asked.name })
  const shares = got.shares.toSorted((a, b) => b.at.localeCompare(a.at))
  const said: DocumentShareSaid = {
    cannot: got.cannot === null ? null : got.cannot.slice(0, 300),
    days: got.days,
    comments: got.comments,
    shares: shares
      .slice(0, DOCUMENT_SHARES_MOST)
      .map(({ id, comments, at, until }) => ({ id, comments, at, until })),
    more: Math.max(0, shares.length - DOCUMENT_SHARES_MOST),
    // Only to a device that reads it, as the query then says (`shareAskOf`).
    ...(asked.picks ? { picks: got.picks?.slice(0, 100) ?? null } : {}),
  }
  return JSON.stringify(DocumentShareSaid.parse(said))
}

/** A part of a document's own bytes, as they are. */
async function downloadRead(doors: PageDoors, ask: PlaceReadAsk): Answer {
  const asked = documentDownloadAsked(ask)
  if (asked === null) return null
  if (doors.download === undefined) return off('its documents whole')
  const said = await doors.download(asked)
  return said === null ? null : JSON.stringify(DocumentDownloadSaid.parse(said))
}

/** Where a copied link goes, as the page's Copy link is told it (`you.link`). */
async function linkRead(doors: PageDoors, ask: PlaceReadAsk): Answer {
  if (!linkAddressAsked(ask)) return null
  if (doors.link === undefined) return off('where its links go')
  const at = doors.link()
  return JSON.stringify(LinkAddressSaid.parse({ base: at?.base ?? null, m: at?.m ?? null }))
}

/** How much of what a job printed is read first: less than a frame, since its escapes take room. */
const JOB_PART_FIRST = 40 * 1024
const JOB_PART_LEAST = 1024

/**
 * One background job opened, fitted to a frame by asking for a shorter part rather than cutting
 * one: where a part starts and the next begins stay what the file says, so none is lost between two.
 */
async function jobRead(doors: PageDoors, ask: PlaceReadAsk, most: number): Answer {
  const asked = jobOpenAsked(ask)
  if (asked === null) return null
  if (doors.job === undefined) return off('what its background jobs run')
  let words = JOB_WORDS_MOST
  for (let part = JOB_PART_FIRST; ; ) {
    const got = await doors.job(asked, part)
    if (got === null) return { refused: 'this job is not listed any more' }
    const command = got.command === null ? null : cut(got.command, words)
    const wanted = got.asked === null ? null : cut(got.asked, words)
    const said: JobSaid = {
      ...got,
      what: got.what.slice(0, 200),
      command: command?.text ?? null,
      asked: wanted?.text ?? null,
      cut: (command?.cut ?? 0) + (wanted?.cut ?? 0),
      cwd: got.cwd === null ? null : got.cwd.slice(0, 2_000),
      ended: got.ended === null ? null : { ...got.ended, said: got.ended.said.slice(0, 300) },
    }
    if (framed(said) <= most || (part === JOB_PART_LEAST && words < 1_000))
      return JSON.stringify(JobSaid.parse(said))
    // What it printed gives way first: there is always more of it to ask for.
    if (got.out !== null && part > JOB_PART_LEAST)
      part = Math.max(JOB_PART_LEAST, Math.floor(part / 2))
    else {
      part = JOB_PART_LEAST
      words = Math.floor(words / 2)
    }
  }
}

/**
 * What a gate is doing on a task, and one look whole where it was asked for. Its words are
 * halved until it fits a frame, and `cut` says so; a look and its points are never left out.
 */
async function gateLooksRead(doors: PageDoors, ask: PlaceReadAsk, most: number): Answer {
  const asked = gateLooksAsked(ask)
  if (asked === null) return null
  if (doors.gateLooks === undefined) return off('its checks of finished work')
  const said: GateLooksSaid = await doors.gateLooks.read(asked.task, asked.at)
  const { open } = said
  if (open === null || framed(said) <= most) return JSON.stringify(said)
  for (let words = 2_000; ; words = Math.floor(words / 2)) {
    const less: GateLooksSaid = {
      ...said,
      open: {
        ...open,
        asked: open.asked.slice(0, words),
        points: open.points.map((one) => ({ ...one, evidence: one.evidence.slice(0, words) })),
        cut: true,
      },
    }
    if (framed(less) <= most || words < 50) return JSON.stringify(less)
  }
}

/** One of a look's pictures, small or a piece of it, as an `attachment` read answers one. */
async function gatePictureRead(doors: PageDoors, ask: PlaceReadAsk): Answer {
  const asked = gatePictureAsked(ask)
  if (asked === null) return null
  if (doors.gateLooks === undefined) return off('its checks of finished work')
  const picture = await doors.gateLooks.picture(asked.task, asked.at, asked.file)
  if (picture === null) return JSON.stringify(gatePictureOf(asked, null))
  if (asked.size === 'whole') return JSON.stringify(gatePictureOf(asked, picture))
  const small = (await doors.small?.(picture)) ?? null
  // One that could not be made small enough for a frame is `unread`; it still opens whole.
  const fits = small !== null && small.bytes.length <= ATTACHMENT_PIECE
  return JSON.stringify(gatePictureOf(asked, fits ? small : null, 'unread'))
}
