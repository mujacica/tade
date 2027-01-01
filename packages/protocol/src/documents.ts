import { z } from 'zod'
import { ATTACHMENT_PIECE, THUMB_BYTES } from './attachments.ts'

// The documents agents wrote, as `tade/1` reads them (`place.ts`'s `documents`
// and `document piece` reads, and `Glance.documents`): what waits on the
// person and what was decided, and one document's text a piece at a time —
// made by the machine that holds them, out of the very fold its own Away's
// `/api/documents` answers with (`documentsIn`, `waitingDocuments`), and
// cleaned there: keys out, paths shortened, before anything leaves it.
//
// **Asked by task and name, never by path**, as Away's own route is: a name is
// compared with the ones the journal says were written, and only that file is
// read. A text is read in pieces that fit one frame; `next` and `from` count
// bytes of the file, and `file` says which writing of it a piece is of, so a
// piece of another writing is said (`moved`) rather than joined onto the last.

/** An ISO date. */
const When = z.string().max(40)

/** A revision a verb echoes as `was`: opaque, and only ever compared. */
const Rev = z.string().min(1).max(64)

/** The most of what an agent asked about one, or said it was, one answer carries. */
export const DOCUMENT_WORDS = 2_000

/** The most documents one `documents` read answers: the rest are asked for `from` its `next`. */
export const DOCUMENTS_READ_PAGE = 40

/**
 * How much of a document's file one `document piece` read takes, in bytes:
 * inside a frame even where every byte is escaped twice over, as the read's
 * JSON rides in a frame as a string. A piece of text that would not fit is
 * asked again smaller, never cut in the middle of a line.
 */
export const DOCUMENT_READ_PIECE = 12 * 1024

/** How a document's file stands: there, never written, deleted by somebody, or gone with its task. */
export const DOCUMENT_STATES = ['written', 'missing', 'deleted', 'gone'] as const

/** One document, as the machine that holds it says it. */
export const DocumentSaid = z.strictObject({
  /** `<project>/<task>`: the task that wrote it. */
  task: z.string().min(3).max(300),
  /** What it is called inside its task's documents folder: what a piece and `decide` name. Never a path. */
  name: z.string().min(1).max(300),
  /** Its `# title`, where it opens with one and the file could be read; else null. */
  title: z.string().max(300).nullable(),
  /** When it was handed over, or its task finished. */
  at: When,
  state: z.enum(DOCUMENT_STATES),
  /** Its size when it was handed over, in bytes; null where nothing could look. */
  bytes: z.int().nonnegative().nullable(),
  /** It waits on the person, by the Inbox's own rule (`waitingDocuments`). */
  waiting: z.boolean(),
  /** What was decided about it, by whom (`you`, `Tade`, an agent) and when; null while nobody has. */
  decided: z.strictObject({ by: z.string().max(120), approved: z.boolean(), at: When }).nullable(),
  /** What its agent asked the person to decide, cleaned there; null where it asked nothing. */
  asked: z.string().max(DOCUMENT_WORDS).nullable(),
  /** What its agent said when its task finished, cleaned there; null where it said nothing. */
  summary: z.string().max(DOCUMENT_WORDS).nullable(),
  /** What `decide` echoes as `was`: which writing was read, and what was decided of it. */
  rev: Rev,
  /**
   * A file beside the documents that no agent handed over — a second page, a
   * script, a patch — listed after them: read only, never decided about or
   * deleted from a device. Absent for one that was. Only to a device whose
   * hello says `looseDocuments`: any other is listed none (`documentsAskOf`).
   */
  loose: z.literal(true).optional(),
  /**
   * A folder of pictures listed once, as its newest one: the folder's name and how many pictures
   * are in it, as Away's gallery tile says it. Only to a device whose hello says
   * `documentGallery`; absent for anything else.
   */
  set: z.strictObject({ name: z.string().max(300), pictures: z.int().positive() }).optional(),
})
export type DocumentSaid = z.infer<typeof DocumentSaid>

/**
 * A `documents` read's answer: one page of one project's, those waiting on
 * the person first and the newest first in each half, then the files beside
 * them (`loose`) for a device that reads those, with how many there are
 * and how many wait. One project, never every one, so a server answers only
 * for a project the person may read; a glance lists what waits everywhere. `why` says why there are none — not read yet, not read here — and
 * is null where the list is the answer, empty or not.
 */
export const DocumentsSaid = z.strictObject({
  documents: z.array(DocumentSaid).max(DOCUMENTS_READ_PAGE),
  /** How many there are in what was asked, and how many of them wait on the person. */
  all: z.int().nonnegative(),
  waiting: z.int().nonnegative(),
  /** Where this page starts, as it was asked. */
  from: z.int().nonnegative(),
  /** Where the next page starts; null at the end. */
  next: z.int().nonnegative().nullable(),
  why: z.string().max(300).nullable(),
})
export type DocumentsSaid = z.infer<typeof DocumentsSaid>

/**
 * A `document piece` read's answer: the document as it stands, and one piece
 * of its words from `from`, ending at a blank line where one is near the end,
 * else at a line's end. `next` is where the next piece starts (null at its
 * end); `file` is sent again with it. `why` says why there are no words —
 * `none`, `moved`, `gone`, `not text` and the rest of Away's own words — with
 * `document` still saying how it stands where it is one.
 */
export const DocumentPieceSaid = z.strictObject({
  document: DocumentSaid.nullable(),
  words: z.string(),
  from: z.int().nonnegative(),
  next: z.int().nonnegative().nullable(),
  /** The file's size now, in bytes. */
  bytes: z.int().nonnegative(),
  /** Which writing of the file the piece is of: what the next piece is asked with. */
  file: z.string().max(64),
  why: z.string().max(300).nullable(),
})
export type DocumentPieceSaid = z.infer<typeof DocumentPieceSaid>

/**
 * A documents read's query as its own Tade is asked it: with `loose=1` for a
 * device whose hello said `looseDocuments`, so the files beside the documents
 * are listed, paged, counted and marked for that device alone; and a `documents`
 * read with `gallery=1` for a device whose hello said `documentGallery`, so the
 * pictures are listed too, a folder of many as one (`set`). A device never says
 * either itself: what it wrote there is taken out, so an older one is answered as ever.
 */
export function documentsAskOf<Ask extends { name: string; query: string }>(
  ask: Ask,
  reads: boolean,
  gallery = false,
): Ask {
  const query = new URLSearchParams(ask.query)
  const listed = gallery && ask.name === 'documents'
  if (!reads && !listed && !query.has('loose') && !query.has('gallery')) return ask
  query.delete('loose')
  query.delete('gallery')
  if (reads) query.set('loose', '1')
  if (listed) query.set('gallery', '1')
  return { ...ask, query: query.toString() }
}

/** The most words a `document tile` answer carries: Away's `DOCUMENT_TILE`. */
export const DOCUMENT_TILE_WORDS = 900

/** The most pictures a `document tile` answer names: as many as a tile draws. */
export const DOCUMENT_TILE_PICTURES = 4

/**
 * A `document tile` read's answer (`documentGallery`): what a small preview of one draws, as
 * Away's `/api/documents/tile` answers it. For words, its first ones, cleaned, with an `.html`
 * one's tags out. For a picture, the names of the newest pictures in its folder, each read as a
 * `document small`. `why` says why there is neither.
 */
export const DocumentTileSaid = z.strictObject({
  words: z.string().max(DOCUMENT_TILE_WORDS),
  pictures: z.array(z.string().min(1).max(300)).max(DOCUMENT_TILE_PICTURES),
  why: z.string().max(300).nullable(),
})
export type DocumentTileSaid = z.infer<typeof DocumentTileSaid>

/**
 * A `document small` read's answer (`documentGallery`): a picture that is a document, made small
 * on the machine that holds it, as Away's `/api/documents/small` answers a gallery tile. At most
 * `THUMB_BYTES` as standard base64, in one frame. `why` says why there is none.
 */
export const DocumentSmallSaid = z.strictObject({
  /** `image/png`, `image/jpeg`, `image/gif` or `image/webp`; null where there is none. */
  type: z.string().max(40).nullable(),
  bytes: z.int().nonnegative(),
  data: z.string().max(Math.ceil((THUMB_BYTES * 4) / 3) + 4),
  width: z.int().positive().nullable(),
  height: z.int().positive().nullable(),
  why: z.string().max(300).nullable(),
})
export type DocumentSmallSaid = z.infer<typeof DocumentSmallSaid>

/** The most bytes of a film or a PDF one `document file` read carries: base64 of it fits a frame. */
export const DOCUMENT_FILE_PIECE = ATTACHMENT_PIECE

/**
 * A `document file` read's answer (`documentFiles`): a film's or a PDF's own bytes from `from` on,
 * `DOCUMENT_FILE_PIECE` of them at most, so a device's player asks for the part it is at and never
 * for the whole. `file` says which writing of it they are of, and is sent with the next: a piece of
 * another writing is said in `why` rather than joined onto the last. Anything else has words, which
 * a `document piece` reads cleaned, and is refused here.
 */
export const DocumentFileSaid = z.strictObject({
  /** `video/mp4` or `application/pdf`; null where there is none. */
  type: z.string().max(40).nullable(),
  from: z.int().nonnegative(),
  /** How many bytes the whole file is. */
  bytes: z.int().nonnegative(),
  /** This piece, as standard base64; empty past the end, and where there is none. */
  data: z.string().max(Math.ceil((DOCUMENT_FILE_PIECE * 4) / 3) + 4),
  file: z.string().max(64),
  why: z.string().max(300).nullable(),
})
export type DocumentFileSaid = z.infer<typeof DocumentFileSaid>

/** The most of a film's captions one `document captions` read carries, in characters. */
export const DOCUMENT_CAPTIONS_PIECE = 12 * 1024

/**
 * A `document captions` read's answer (`documentFiles`): the captions in the file beside a film, as
 * WebVTT, cleaned, from `from` on. `next` is where the rest starts, null at its end. A film with
 * none is empty `words` with no `why`.
 */
export const DocumentCaptionsSaid = z.strictObject({
  words: z.string().max(DOCUMENT_CAPTIONS_PIECE),
  from: z.int().nonnegative(),
  next: z.int().nonnegative().nullable(),
  why: z.string().max(300).nullable(),
})
export type DocumentCaptionsSaid = z.infer<typeof DocumentCaptionsSaid>

/** The most versions one `document versions` read lists. */
export const DOCUMENT_VERSIONS_PAGE = 40

/** One version of a document: what it was when it was handed over, and what was said of it then. */
export const DocumentVersionSaid = z.strictObject({
  /** What a `document version` read of it is asked with. */
  id: z.string().min(1).max(120),
  /** Which one it is, the first handed over being 1; the oldest may be gone. */
  n: z.int().positive(),
  at: z.iso.datetime(),
  bytes: z.int().nonnegative(),
  /** AUTHORED by its agent: what it asked or said as it handed this one over. */
  said: z.string().max(DOCUMENT_WORDS).nullable(),
})
export type DocumentVersionSaid = z.infer<typeof DocumentVersionSaid>

/**
 * A `document versions` read's answer (`documentVersions`): one page of the versions kept of one
 * document, newest first. One nobody handed over has none, which is an answer with no `why`. What
 * each was is read with `document version`, whose answer is a piece as `document piece`'s is
 * (`DocumentPieceSaid`): two read whole are what a device compares.
 */
export const DocumentVersionsSaid = z.strictObject({
  versions: z.array(DocumentVersionSaid).max(DOCUMENT_VERSIONS_PAGE),
  /** How many there are. */
  all: z.int().nonnegative(),
  /** The newest is the document as it is now: nothing was written since. */
  now: z.boolean(),
  /** Whether an open document is read again by itself when it is written (`documents.refresh`). */
  refresh: z.boolean(),
  from: z.int().nonnegative(),
  next: z.int().nonnegative().nullable(),
  why: z.string().max(300).nullable(),
})
export type DocumentVersionsSaid = z.infer<typeof DocumentVersionsSaid>

/** The most files one `document files` read answers: the rest are asked for `from` its `next`. */
export const DOCUMENT_HANDED_PAGE = 40

/**
 * One file a document's task handed over, or left beside its documents: `DocumentSaid`, always with
 * its `loose` and `set`, and what only a card of files says of one.
 */
export const DocumentHanded = DocumentSaid.extend({
  /** A film's own poster, by its name in the same task: read small with `document small`. Absent where it has none. */
  poster: z.string().min(1).max(300).optional(),
  /** How long a film plays, in whole seconds, as its file says. Absent where it does not. */
  seconds: z.int().nonnegative().optional(),
  /** What something was made from, such as an archive: drawn apart and last. */
  source: z.literal(true).optional(),
})
export type DocumentHanded = z.infer<typeof DocumentHanded>

/**
 * A `document files` read's answer (`handedOver`): everything the task that wrote one document
 * handed over, in the order a card draws it, as Away's `/api/document/files` answers it: the
 * document asked about first, then the rest, then the sources. `all` counts every one and `sources`
 * how many of those are sources. A film's poster and captions are never rows of their own.
 */
export const DocumentFilesSaid = z.strictObject({
  files: z.array(DocumentHanded).max(DOCUMENT_HANDED_PAGE),
  all: z.int().nonnegative(),
  sources: z.int().nonnegative(),
  from: z.int().nonnegative(),
  next: z.int().nonnegative().nullable(),
  why: z.string().max(300).nullable(),
})
export type DocumentFilesSaid = z.infer<typeof DocumentFilesSaid>
