import type { Readable } from 'node:stream'
import type { HouseLook } from '@tade/core'
import { z } from 'zod'
import { type Budget, textOf } from './page.ts'
import { type Said, SaidSchema } from './said.ts'

// The documents this machine's work produced, for a page: the list of them, one
// read whole in pieces, and a picture one of them shows.
//
// **Asked by task and name, never by path.** A name is compared with the ones
// the journal says were written, and only that file is read; a picture is a
// file in that task's own documents folder and nowhere else, links followed
// before it is asked (`web-documents.ts` in the window).
//
// What an agent wrote leaves with what an agent's work leaves with: keys out,
// paths shortened, characters that are not text taken out. Each piece is cleaned
// with what stands on either side of it (`cleanPiece`), so an edge is nowhere a
// key gets through. `document.ts` is another door: what another machine's
// orchestrator reads, as its owner.

/** How a document stands, as a row says it. */
export interface DocumentIn {
  task: string
  /** What it is called inside its task's documents folder. Never a path out of one. */
  name: string
  at: number
  state: 'written' | 'missing' | 'deleted' | 'gone'
  bytes: number | null
  /** AUTHORED by its agent: what it asked the person, and what it said it was. */
  asked: string
  summary: string
  /** Its title: as it was handed over, else as its file says it; absent where it says none. */
  title?: string | null
  /** Its task has finished, rather than waiting on the person. */
  finished: boolean
  /** Work made since that waits on its task: somebody acted on it. */
  followed: readonly string[]
  decided: { by: string; words: string; at: number; approved: boolean } | null
  /** In its task's documents folder and never handed over: read here, and nothing to decide. */
  loose?: boolean
  /** A folder of pictures said as its newest one: the folder's name, and how many. */
  set?: { name: string; pictures: number } | null
  /** A film's: the picture beside it with its name, and how many seconds it is. */
  poster?: string
  seconds?: number
}

export const DocumentRowSchema = z.strictObject({
  task: z.string(),
  name: z.string(),
  at: z.string(),
  state: z.enum(['written', 'missing', 'deleted', 'gone']),
  bytes: z.int().nonnegative().nullable(),
  asked: SaidSchema.nullable(),
  summary: SaidSchema.nullable(),
  /** Its title, where it has one. Absent from an older Tade. */
  title: SaidSchema.nullable().optional(),
  finished: z.boolean(),
  followed: z.array(z.string()),
  decided: z
    .strictObject({
      by: z.string(),
      words: SaidSchema.nullable(),
      at: z.string(),
      approved: z.boolean(),
    })
    .nullable(),
  /** A file beside the documents that nobody handed over. Absent for one that was. */
  loose: z.boolean().optional(),
  /** A folder of pictures, listed as its newest one. Absent for anything else. */
  set: z.strictObject({ name: z.string(), pictures: z.int().positive() }).optional(),
  /** A film's: the picture beside it with its name, and its whole seconds. Only among `files`. */
  poster: z.string().optional(),
  seconds: z.int().nonnegative().optional(),
  /** What deciding about it must still find true. Opaque, like a task's. */
  rev: z.string(),
})
export type DocumentRow = z.infer<typeof DocumentRowSchema>

/** What waits on the person in one project, as its row carries it. */
export const DocumentsOutSchema = z.strictObject({
  /** The undecided ones, newest first. */
  waiting: z.array(DocumentRowSchema),
  /** Undecided ones past those. */
  more: z.int().nonnegative(),
})
export type DocumentsOut = z.infer<typeof DocumentsOutSchema>

/** How many undecided documents a project's row carries: the list has them all. */
export const DOCUMENTS_WAITING = 40
/** How many one answer of the list carries. */
export const DOCUMENTS_PAGE = 100
/** How much of a document one piece reads, and looks at on either side of it, in bytes. */
export const DOCUMENT_PIECE = 48 * 1024
export const DOCUMENT_ASIDE = 16 * 1024
/** The most of a picture that is sent: base64 of it is still one answer a machine's link carries. */
export const DOCUMENT_PICTURE = 2_500_000
/** The longest `.html` document drawn as the page it is. */
export const DOCUMENT_HTML = 2_000_000

/** What an act on a document assumes: which writing of it was read, and what was decided of it. */
export function documentRev(one: { at: number; decided: { approved: boolean } | null }): string {
  const decided = one.decided === null ? 'u' : one.decided.approved ? 'a' : 'd'
  return `d${Math.max(0, Math.trunc(one.at)).toString(36)}.${decided}`
}

export function documentRow(one: DocumentIn, budget: Pick<Budget, 'text'>): DocumentRow {
  return {
    task: one.task,
    name: one.name,
    at: new Date(one.at).toISOString(),
    state: one.state,
    bytes: one.bytes,
    asked: said(one.asked, budget),
    summary: said(one.summary, budget),
    // Only where it has one: a row that has none is as it always was.
    ...(one.title ? { title: said(one.title, budget) } : {}),
    finished: one.finished,
    followed: [...one.followed],
    decided:
      one.decided === null
        ? null
        : {
            by: one.decided.by,
            words: said(one.decided.words, budget),
            at: new Date(one.decided.at).toISOString(),
            approved: one.decided.approved,
          },
    ...(one.loose === true ? { loose: true } : {}),
    ...(one.set ? { set: one.set } : {}),
    ...(one.poster === undefined ? {} : { poster: one.poster }),
    ...(one.seconds === undefined ? {} : { seconds: one.seconds }),
    rev: documentRev(one),
  }
}

const said = (text: string, budget: Pick<Budget, 'text'>): Said | null => textOf(text, budget.text)

/** Why there is nothing, in the words a page says. */
export const DOCUMENT_WHYS = {
  early: 'Tade has not read them yet',
  off: 'this Tade does not read documents',
  none: 'there is no such document',
  deleted: 'its file was deleted',
  missing: 'its file was never written',
  gone: 'its file is gone',
  /** It was written again while it was being read. */
  moved: 'it was written again',
  'not text': 'it is not text',
  'long line': 'one line of it is too long to read here',
  'too big': 'the picture is too big to send',
  'too long': 'it is too long to draw as a page',
  unread: 'it could not be read',
  'no version': 'that version is not kept any more',
  busy: 'too much is being read at once',
} as const
export type DocumentWhy = keyof typeof DOCUMENT_WHYS

/** The kinds a list can be narrowed to, by a file's name. */
export const DOCUMENT_KINDS = ['text', 'pictures', 'tables', 'pages', 'videos'] as const
export type DocumentKind = (typeof DOCUMENT_KINDS)[number]
/** What a list is narrowed to: everything, what waits on the person, or one kind. */
export const DOCUMENT_ONLY = ['all', 'decide', ...DOCUMENT_KINDS] as const
export type DocumentOnly = (typeof DOCUMENT_ONLY)[number]

export const PICTURE_NAME = /\.(png|jpe?g|gif|webp|svg|ico|heic)$/i
/** A film the page plays (`document film`). */
export const FILM_NAME = /\.(mp4|m4v)$/i
export const PDF_NAME = /\.pdf$/i
const TEXT_NAME =
  /(^|\/)[^./]+$|\.(md|markdown|mdx|txt|log|jsonl?|ya?ml|toml|xml|[cm]?[jt]sx?|py|rb|rs|go|java|kt|swift|c|h|cpp|sh|zsh|sql|css|patch|diff|tsv|ini|conf|env)$/i

/** What kind a file is by its name; null for one the page only names. */
export function documentKind(name: string): DocumentKind | null {
  if (PICTURE_NAME.test(name)) return 'pictures'
  if (/\.csv$/i.test(name)) return 'tables'
  if (/\.(html?|pdf)$/i.test(name)) return 'pages'
  if (FILM_NAME.test(name)) return 'videos'
  return TEXT_NAME.test(name) ? 'text' : null
}

/** What something was made from, or data and code beside it: listed apart, and last. */
const SOURCE_NAME =
  /(^|\/)(sources?|src)\/|\.scenes\/|\.(zip|tar|t?gz|bz2|xz|7z|rar|jsonl?|ya?ml|toml|xml|[cm]?[jt]sx?|py|rb|rs|go|java|kt|swift|c|h|cpp|sh|zsh|sql|css|patch|diff|ini|conf|env|log|vtt|srt)$/i
export const isSource = (name: string): boolean => SOURCE_NAME.test(name)

/** What one task handed over and wrote beside it, for the card of what is about it (`document files`). */
export interface DocumentFiles {
  /** The one that was asked about first, then the others handed over, then what is beside them. */
  files: DocumentRow[]
  /** What they were made from: apart, and last. */
  sources: DocumentRow[]
  why: DocumentWhy | string | null
}
export const noFiles = (why: DocumentFiles['why']): DocumentFiles => ({
  files: [],
  sources: [],
  why,
})

/** One answer of the list: undecided first, newest first in each half; newest first where asked `by` date. */
export interface DocumentsPage {
  documents: DocumentRow[]
  /** How many there are, and how many of them nobody has decided about. */
  all: number
  waiting: number
  from: number
  /** The orchestrators and groups whose documents can be listed apart. */
  scopes: DocumentScope[]
  why: DocumentWhy | string | null
}

/** An orchestrator's projects, or a group's, by its id. */
export interface DocumentScope {
  id: string
  name: string
  projects: string[]
}

/** One piece of a document. `from`, `next` and `bytes` count bytes of its file. */
export interface DocumentPiece {
  row: DocumentRow | null
  words: string
  from: number
  /** Where the next piece starts; null at its end. */
  next: number | null
  bytes: number
  /** Which writing of the file this is of: a piece of another is `moved`. */
  file: string
  why: DocumentWhy | string | null
  /** Its project's house style, with a document's first words; absent where that is Tade's own. */
  house?: HouseLook
}

/** A picture a document shows, as a page's own data. */
export interface DocumentPicture {
  type: string
  data: string
  why: DocumentWhy | string | null
}

/**
 * What a small preview of one draws: its first words, cleaned and with an `.html` one's tags out,
 * and for a picture the names of every one in its folder, newest first. A picture's own is its
 * route (`document small`), so the list never carries one.
 */
export interface DocumentTile {
  words: string
  pictures: string[]
  why: DocumentWhy | string | null
}

/** The most words a small preview has, and the most of a file read for them or for its title. */
export const DOCUMENT_TILE = 900
export const DOCUMENT_TILE_READ = 4 * 1024
/** The longest title a row says. */
export const DOCUMENT_TITLE = 300

/** A document's own bytes, to be saved or read by the page's PDF reader: never cleaned, and never held whole. */
export interface DocumentFile {
  name: string
  bytes: number
  read: Readable
}

/**
 * A film or a PDF, open to be read from anywhere in it and never held whole. `read` is asked once, and ends
 * what was opened; `close` is for one that is not read after all.
 */
export interface DocumentFilm {
  bytes: number
  /** Which writing of the file this is, so the rest of one is never joined onto another. */
  file: string
  /** Its bytes from `from` to `to`, both included. */
  read(from: number, to: number): Readable
  close(): Promise<void>
  /** Write down that reading it failed: whoever asked is told only that it could not be read. */
  failed(err: unknown): void
}

/**
 * The bytes a `Range` asks for of `size`, both ends included; `whole` where it asks for none this
 * answers (several at once, or words that are no range, are answered with all of it, as HTTP has
 * it), and null where it starts past the end.
 */
export function rangeOf(
  said: string | undefined,
  size: number,
): { from: number; to: number } | 'whole' | null {
  const [, first, last] = /^bytes=(\d{0,15})-(\d{0,15})$/.exec(said ?? '') ?? []
  if (first === undefined || last === undefined || (first === '' && last === '')) return 'whole'
  // The last so many: `bytes=-500`.
  const from = first === '' ? Math.max(0, size - Number(last)) : Number(first)
  const to = first === '' || last === '' ? size - 1 : Math.min(Number(last), size - 1)
  if (first !== '' && last !== '' && Number(last) < Number(first)) return 'whole'
  return from > to ? null : { from, to }
}

/** A film's captions as WebVTT, whichever of the two kinds of file they came in. */
export function captionsOf(words: string): string {
  const text = words.replace(/^\uFEFF/, '').trimStart()
  if (/^WEBVTT(\s|$)/.test(text)) return text
  return `WEBVTT\n\n${text.replace(/(\d{2}:\d{2}),(\d{3})/g, '$1.$2')}`
}

/** An `.html` document, whole and cleaned, for the frame it is drawn in (`headers.ts`'s `FRAMED_CSP`). */
export interface DocumentHtml {
  html: string
  why: DocumentWhy | string | null
  /** Whether its own scripts run where it is opened, and why not. Absent is off. */
  scripts?: 'on' | 'off' | 'keys'
}

/** Whether a document's scripts run on this door: `away` is one it cannot be given an address on. */
export interface DocumentScripts {
  scripts: 'on' | 'off' | 'keys' | 'away'
}

/** One copy of a document, kept when it was handed over (`document-versions.ts`). */
export interface DocumentVersionRow {
  /** What a read of it is asked with. */
  id: string
  /** Which one it is, the first being 1; the oldest may be gone. */
  n: number
  at: string
  bytes: number
  /** AUTHORED by its agent: what it asked or said as it handed this one over. */
  said: Said | null
}

export const versionRow = (
  one: { id: string; n: number; at: number; bytes: number; said: string },
  budget: Pick<Budget, 'text'>,
): DocumentVersionRow => ({
  id: one.id,
  n: one.n,
  at: new Date(one.at).toISOString(),
  bytes: one.bytes,
  said: said(one.said, budget),
})

/** The versions of one, newest first. */
export interface DocumentVersions {
  versions: DocumentVersionRow[]
  /** The newest is the file as it is now: nothing was written since. */
  now: boolean
  /** An open document is read again by itself (`documents.refresh`). */
  refresh: boolean
  why: DocumentWhy | string | null
}

export const noVersions = (why: DocumentVersions['why']): DocumentVersions => ({
  versions: [],
  now: false,
  refresh: true,
  why,
})
export const noDocuments = (why: DocumentsPage['why']): DocumentsPage => ({
  documents: [],
  all: 0,
  waiting: 0,
  from: 0,
  scopes: [],
  why,
})
export const noDocument = (
  why: DocumentPiece['why'],
  row: DocumentRow | null = null,
): DocumentPiece => ({ row, words: '', from: 0, next: null, bytes: 0, file: '', why })
export const noTile = (why: DocumentTile['why']): DocumentTile => ({ words: '', pictures: [], why })
export const noPicture = (why: DocumentPicture['why']): DocumentPicture => ({
  type: '',
  data: '',
  why,
})

const ID = z
  .string()
  .max(200)
  .regex(/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9._-]*$/)
/** A name, which may be under a folder of the task's and never climbs out of one. */
const Name = z
  .string()
  .min(1)
  .max(300)
  .refine((name) => !/[\\\0]/.test(name) && name.split('/').every(named))
const named = (part: string): boolean => part !== '' && part !== '.' && part !== '..'
const Whole = z.string().regex(/^\d{1,12}$/)

/** One of its versions, by its id; empty is the document as it is now. */
const Version = z
  .string()
  .max(64)
  .regex(/^(\d[\da-f-]*)?$/)
  .optional()

export const DocumentAsked = z.strictObject({ task: ID, name: Name, version: Version })
export type DocumentAsked = z.infer<typeof DocumentAsked>

/** Whose: a scope's id, `p:` and one project's name, or nothing for every one. */
const Of = z.string().max(200).default('')

const ListWanted = z.strictObject({
  from: Whole.default('0'),
  of: Of,
  by: z.enum(['waiting', 'date']).default('waiting'),
  only: z.enum(DOCUMENT_ONLY).default('all'),
  /** Words each of which its title, its name, its task or what was said of it has. */
  q: z.string().max(200).default(''),
})
const PieceWanted = z.strictObject({
  task: ID,
  name: Name,
  from: Whole.default('0'),
  file: z.string().max(64).default(''),
  version: Version,
  words: z.literal('1').optional(),
})
const PictureWanted = z.strictObject({
  task: ID,
  name: Name,
  src: z.string().min(1).max(500),
  version: Version,
})

export type DocumentsKind =
  | 'list'
  | 'piece'
  | 'picture'
  | 'html'
  | 'tile'
  | 'file'
  | 'film'
  | 'captions'
  | 'versions'
  | 'files'
export interface DocumentsWanted {
  list: { from: number; of: string; by?: 'waiting' | 'date'; only?: DocumentOnly; q?: string }
  /**
   * `most`, where set, is the bytes of the file one piece takes in place of
   * `DOCUMENT_PIECE`: what a read that must fit a frame asks (`tade/1`'s
   * `document piece`). A request never sets it: its query is parsed without it.
   */
  piece: {
    task: string
    name: string
    from: number
    file: string
    most?: number
    version?: string | undefined
    /** An `.html` one's words with its tags out, whole: what two versions of it are compared by. */
    words?: '1' | undefined
  }
  picture: { task: string; name: string; src: string; version?: string | undefined }
  html: { task: string; name: string; version?: string | undefined; notes?: string; run?: string }
  tile: { task: string; name: string }
  file: { task: string; name: string; version?: string | undefined }
  /**
   * `any`, where set, is a document of any kind rather than a film or a PDF: what `tade/1`'s
   * `document download` asks. A request never sets it: its query is parsed without it.
   */
  film: { task: string; name: string; version?: string | undefined; any?: boolean }
  captions: { task: string; name: string }
  versions: { task: string; name: string }
  files: { task: string; name: string }
}

/** What a request's query asks for, or null where it asks for nothing there is. */
export function documentsWanted<K extends DocumentsKind>(
  kind: K,
  query: URLSearchParams,
): DocumentsWanted[K] | null {
  const given = Object.fromEntries(query)
  const read = {
    list: ListWanted,
    piece: PieceWanted,
    picture: PictureWanted,
    html: DocumentAsked.extend({
      notes: z.literal('1').optional(),
      run: z.literal('1').optional(),
    }),
    tile: DocumentAsked,
    file: DocumentAsked,
    film: DocumentAsked,
    captions: DocumentAsked,
    versions: DocumentAsked,
    files: DocumentAsked,
  }[kind].safeParse(given)
  if (!read.success) return null
  const { from, ...rest } = read.data as { from?: string }
  return (from === undefined ? rest : { ...rest, from: Number(from) }) as DocumentsWanted[K]
}

/** The window's half. None of it writes anything, and none of it throws for a file that is not there. */
export interface WebDocuments {
  list(wanted: DocumentsWanted['list']): Promise<DocumentsPage>
  piece(wanted: DocumentsWanted['piece']): Promise<DocumentPiece>
  picture(wanted: DocumentsWanted['picture']): Promise<DocumentPicture>
  html(wanted: DocumentsWanted['html']): Promise<DocumentHtml>
  tile(wanted: DocumentsWanted['tile']): Promise<DocumentTile>
  /** What was handed over with one, it first: its task's own documents folder, and no link out of it. */
  files(wanted: DocumentsWanted['files']): Promise<DocumentFiles>
  /** Null where there is no such file to read. */
  file(wanted: DocumentsWanted['file']): Promise<DocumentFile | null>
  /** A film or a PDF, or a document of `any` kind, read from anywhere in it; null where there is no such one. */
  ranged(wanted: DocumentsWanted['film']): Promise<DocumentFilm | null>
  /** The captions in the file beside a film, as WebVTT (`captionsOf`); null where there is none. */
  captions(wanted: DocumentsWanted['captions']): Promise<string | null>
  versions(wanted: DocumentsWanted['versions']): Promise<DocumentVersions>
}

/**
 * Where a piece ends: at a blank line outside a code block, as late in it as
 * there is one, so each piece is drawn by itself; else at a line's end. Null
 * where it holds no line's end at all.
 */
export function pieceEnd(text: string): number | null {
  let fence: string | null = null
  let blank = 0
  let line = 0
  for (let at = 0; at < text.length; ) {
    const end = text.indexOf('\n', at)
    if (end < 0) break
    const row = text.slice(at, end)
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(row)?.[1] ?? null
    if (mark !== null) {
      if (fence === null) fence = mark
      else if (mark[0] === fence[0] && mark.length >= fence.length) fence = null
    }
    line = end + 1
    if (fence === null && row.trim() === '') blank = line
    at = line
  }
  // Far up is no place to end one: a table longer than half of it is cut at a row.
  if (blank > text.length / 2) return blank
  return line > 0 ? line : null
}

/** What a picture's first bytes say it is, of the four kinds a page draws; null for anything else. */
export function pictureType(bytes: Uint8Array): string | null {
  const starts = (...want: number[]) => want.every((one, at) => bytes[at] === one)
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png'
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'image/gif'
  const word = String.fromCharCode(...bytes.subarray(0, 4), ...bytes.subarray(8, 12))
  return word === 'RIFFWEBP' ? 'image/webp' : null
}
