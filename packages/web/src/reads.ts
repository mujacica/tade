import type { SaidPicture } from './handed.ts'
import type { PlaceReadAsk } from './places.ts'
import type { SentPictureWanted } from './sent-picture.ts'
import {
  noPiece,
  noWork,
  type WorkPageOut,
  type WorkWanted,
  workTextWanted,
  workWanted,
} from './work.ts'
import type { WebWorkFinding } from './work-find.ts'
import { noFound, workFindWanted } from './work-find.ts'

// A read of this machine's own halves, as a Tade Server relays one down for a
// device of the person's on its desk (`@tade/protocol`'s `read`): one of a
// closed table of names (`READS`) and its route's query, answered with the
// JSON **that route answers a paired phone here** — the same parsers, the same
// halves, cleaned by the same code — so the desk draws an agent of this
// machine with the very work view its own Desk draws (`agent-work.js`).
//
// **A name, never a path**: nothing here is routed, so a read reaches only
// what the table names, and a query its route would refuse is refused here.
//
// **One frame**: an answer is cut to `most` bytes of JSON as a page that
// held fewer events would be (`fitPage`) — the far end goes, and `earlier` or
// `next` says where to carry on — so a page is only ever shorter, never wrong.
// A piece of one long text is asked for in pieces that fit, which is what the
// view already does. Pure: no `node:` import, no clock.

/** The most of one piece of a long text a read carries, in characters: well inside a frame at four bytes each. */
export const READ_PIECE = 12 * 1024

/**
 * The documents agents wrote, as a read asks them (`tade/1`'s `documents` and
 * `document piece`): the window's half, out of the fold its own Away's
 * `/api/documents` answers with, cleaned there, each answer the protocol's own
 * JSON (`@tade/protocol`'s `documents.ts`) and fitted to `most` bytes there.
 */
export interface WebDocumentReads {
  /**
   * One page of one project's, those waiting on the person first; `loose`, the files beside them
   * after; `gallery`, the pictures too, a folder of many as one (`set`), as Away's gallery lists them.
   */
  list(
    project: string,
    from: number,
    most: number,
    loose: boolean,
    gallery?: boolean,
  ): Promise<string>
  /** One piece of one document's words, from `from` of its file, of the writing `file` names. */
  piece(
    task: string,
    name: string,
    from: number,
    file: string,
    most: number,
    /** Whether a file beside the documents is marked as one: an older device reads no such mark. */
    loose: boolean,
  ): Promise<string>
  /** One's small preview, as Away's `/api/documents/tile` answers a gallery tile (`document tile`). */
  tile?(task: string, name: string): Promise<string>
  /** A picture that is a document made small, as Away's `/api/documents/small` (`document small`). */
  small?(task: string, name: string): Promise<string>
  /** A film's or a PDF's own bytes from `from`, of the writing `file` names (`document file`). */
  file?(task: string, name: string, from: number, file: string): Promise<string>
  /** The captions beside a film from `from` on (`document captions`). */
  captions?(task: string, name: string, from: number): Promise<string>
  /** The versions kept of one from `from` on, newest first, in at most `most` (`document versions`). */
  versions?(task: string, name: string, from: number, most: number): Promise<string>
  /** One version's words, a piece as `piece` reads the document's own (`document version`). */
  version?(
    task: string,
    name: string,
    version: string,
    from: number,
    file: string,
    most: number,
  ): Promise<string>
  /** Everything one's task handed over, from the `from`th on, as Away's `/api/document/files` (`document files`). */
  files?(task: string, name: string, from: number, most: number): Promise<string>
}

/**
 * The machine's to-do list, as a read asks it (`tade/1`'s `todos`): the same
 * cleaned rows its Away's `/api/todos` answers with, said in the protocol's
 * JSON (`@tade/protocol`'s `todos.ts`) and fitted to `most` bytes there.
 */
export interface WebTodoReads {
  /**
   * One page of the whole machine's list, open first; `parts` with which part of it each row is
   * in, `work` with what came of each, its follow-ups and when it comes back, `kept` with what
   * removing each piece of that work kept, and `leftOut` with the closed-project rule and its count.
   */
  list(
    from: number,
    most: number,
    parts?: boolean,
    work?: boolean,
    kept?: boolean,
    leftOut?: boolean,
  ): Promise<string>
}

/**
 * One task's newest commits, as a read asks them (`tade/1`'s `commits`): the
 * window's half, out of the very read its own Desk lists a task's commits
 * with, cleaned there, its answer the protocol's own JSON
 * (`@tade/protocol`'s `commits.ts`).
 */
export interface WebCommitReads {
  newest(task: string): Promise<string>
}

/**
 * One file's diff in a task's work as hunks, as a read asks them (`tade/1`'s
 * `hunks`): the window's half, out of the very diff its own side reads of the
 * file, cleaned there, its answer the protocol's own JSON (`@tade/protocol`'s
 * `hunks.ts`), bounded there.
 */
export interface WebHunkReads {
  /** `task` a task, or a project's own checkout by its name alone. */
  of(task: string, path: string, was: string | null): Promise<string>
}

/**
 * One file in a checkout from its top, as a read asks it (`tade/1`'s `file`,
 * `sides`): the window's half, out of the very read its own Desk opens a file
 * with, cleaned there, its answer the protocol's own JSON (`@tade/protocol`'s
 * `checkout.ts`), bounded there. `task` a task, or a project by its name.
 */
export interface WebFileReads {
  top(task: string, path: string): Promise<string>
}

/** Why a file is not read here, in a page's words: this Tade reads none. */
export const NO_FILE_READS = 'this Tade does not open a file for a device'

/**
 * The few settings a device draws, as a read asks them (`tade/1`'s
 * `settings`): the window's half, out of the rows its own Settings draws, each
 * with the revision its `set` takes, its answer the protocol's own JSON
 * (`@tade/protocol`'s `settings.ts`) — that file's closed list and nothing else.
 */
export interface WebSettingsReads {
  /** The list, and which transitions `device` — the one that asked — is told about. */
  said(device?: string): Promise<string>
}

/** The threads' reads by name: `tade/1`'s `THREAD_READS`, `THREAD_MODEL_READS`, `CHANNEL_READS` and `CATCH_UP_READS`, said again. */
export const THREAD_READ_NAMES = [
  'places',
  'threads',
  'thread',
  'thread search',
  'recent threads',
  'channel',
  'mentions',
  'unread threads',
  'catch up',
] as const
export type ThreadReadName = (typeof THREAD_READ_NAMES)[number]

/**
 * The threads, as a read asks them (`tade/1`'s `places`, `threads` and
 * `thread`): the window's half, out of the fold its Threads place draws,
 * cleaned there, each answer the protocol's own JSON (`@tade/protocol`'s
 * `threads.ts`), bounded there. The query is the half's to read and refuse.
 */
export interface WebThreadReads {
  read(name: ThreadReadName, query: string): Promise<string | null>
}

/**
 * A picture said with a message, as a read asks it (`tade/1`'s `attachment`): the window's
 * half, out of the very halves the page's two picture routes answer with — a file of the
 * orchestrator's conversation by its id (`/api/talk/file/:id`), or a picture sent to an agent
 * by where it was said (`…/work/picture/:id?record=`) — made small where `small` asks. Null
 * where there is none to send. Its answer is the protocol's `AttachmentSaid` (`attachments.ts`),
 * said again here because this package does not import the protocol.
 */
export interface WebAttachmentReads {
  said(id: string, signal: AbortSignal): Promise<SaidPicture | null>
  /** A file said in a thread that is no picture, by its 24 hex: read whole, to be saved and never drawn. */
  file?(id: string, signal: AbortSignal): Promise<{ bytes: Buffer } | null>
  sent(task: string, wanted: SentPictureWanted, signal: AbortSignal): Promise<SaidPicture | null>
  small(
    picture: SaidPicture,
  ): Promise<(SaidPicture & { width?: number | null; height?: number | null }) | null>
  /** Bytes as standard base64: the window's, so this file needs nothing of Node's. */
  base64(bytes: Uint8Array): string
  /** A read that failed, said where somebody reads it: the device is told only `unread`. */
  trouble(what: string, err: unknown): void
}

/**
 * Settings' card pages, as a read asks them (`tade/1`'s `accounts` and `projects`, `cards`):
 * the window's half, out of the very halves its away view's `/api/accounts` and
 * `/api/projects` answer a look with, each with the revision their verbs take as `was`.
 * `projects` with `says=<call>` in its query is what a link or a group's change would do,
 * read first and changing nothing, as the page's `says` press is. Null where the query is
 * none it reads.
 */
export interface WebCardReads {
  read(name: 'accounts' | 'projects', query: string, device: string): Promise<string | null>
}

/**
 * One group of projects' own Settings page, as a read asks it (`tade/1`'s `group`, `groupPages`):
 * the window's half, out of the rows its own Settings draws for that group, each with the `was` its
 * `set` takes, cleaned there. Null for a query it does not read.
 */
export interface WebGroupReads {
  read(query: string): Promise<string | null>
}

/**
 * What a project's work has come to, as a read asks it (`tade/1`'s `tree`, `trees`): the window's
 * half, out of the very halves its away view's `/api/tree/:kind` answers a page with, said in the
 * protocol's words and fitted to a frame there. `task` names the tree, the query `kind=…` and the
 * route's rest. Null for a read it does not take.
 */
export interface WebTreeReads {
  read(task: string, query: string, most: number): Promise<string | null>
}

/** Why a tree is not read here: this Tade shows its reviews, checks and findings only on its page. */
export const NO_TREE_READS =
  'this Tade shows its reviews, checks and findings only on its Away page'

/**
 * What the agents used over a window, as a read asks it (`tade/1`'s `usage`): the window's half,
 * out of the Spend panel's own fold its away view's Usage page draws, said in the protocol's words.
 * The query is `window=…&by=…`. Null for a read it does not take.
 */
export interface WebUsageReads {
  read(query: string, most: number): Promise<string | null>
}

/**
 * The rest of what a device reads of this machine (`tade/1`'s `pages.ts`): its settings groups
 * and plain pages, notes, the slash list, a call's whole answer, Tade's conversation found and
 * paged, what agents said, the extensions' sections, the devices and shares, the roots a project
 * opens from, a document's comments and a background job opened — each out of the very half its away view's own route
 * answers a page with, said in the protocol's words and fitted to `most` there. `by` is the
 * device that asked. Null for a read it does not take; `refused` for one it will not answer now.
 */
export interface WebPageReads {
  read(
    ask: PlaceReadAsk,
    by: string,
    most: number,
    signal: AbortSignal,
  ): Promise<string | { refused: string } | null>
}

/** The reads `WebPageReads` answers: `@tade/protocol`'s `PAGE_READS`, held equal by a test. */
export const PAGE_READ_NAMES: ReadonlySet<PlaceReadAsk['name']> = new Set([
  'plain',
  'notes',
  'skills',
  'answer',
  'chat find',
  'chat page',
  'said find',
  'lists',
  'devices',
  'shares',
  'roots',
  'comments',
  'job',
  'document share',
  'document download',
  'link address',
  'gate looks',
  'gate picture',
] as const)

/** Why one of them is not read here: this Tade shows it only on its page. */
export const NO_PAGE_READS = 'this Tade shows that only on its Away page'

/** Why usage is not read here: this Tade shows it only on its page. */
export const NO_USAGE_READS = 'this Tade shows what its agents used only on its Away page'

/** Why a group's page is not read here: this Tade changes what a group shares only on its page. */
export const NO_GROUP_READS = 'this Tade changes what a group shares only on its Away page'

/** Why the card pages are not read here: this Tade shows its accounts and projects only on its page. */
export const NO_CARD_READS = 'this Tade shows its accounts and projects only on its Away page'

/** What a picture may be sent as: `handed.ts`'s `PICTURE_TYPES`, said again so this stays pure. */
const DRAWN = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
/** What a file that is no picture is sent as: to be saved, and never drawn. */
const SAVED = 'application/octet-stream'

/** The most of a whole picture one `attachment` read carries: `ATTACHMENT_PIECE`, said again. */
export const ATTACHMENT_PIECE_HERE = 40 * 1024

/** Why the threads are not read here, in a page's words: this Tade keeps none it shows. */
export const NO_THREAD_READS = 'this Tade does not show its threads to a device'

/**
 * What `GET /api/threads` asks, out of its query: `of` names the read
 * (`THREAD_READ_NAMES`) and the
 * rest is that read's own query, read
 * and refused by the half as a `tade/1` read's is. Null for any other `of`.
 */
export function threadsWanted(query: URLSearchParams): {
  name: ThreadReadName
  query: string
} | null {
  const of = THREAD_READ_NAMES.find((one) => one === query.get('of'))
  if (of === undefined) return null
  if (query.getAll('of').length > 1) return null
  const rest = new URLSearchParams(query)
  rest.delete('of')
  return { name: of, query: rest.toString() }
}

/** Why the settings are not read here, in a page's words: this Tade reads none. */
export const NO_SETTINGS_READS = 'this Tade does not say its settings to a device'

/** Why a file's diff is not read here as hunks, in a page's words: this Tade reads none. */
export const NO_HUNK_READS = 'this Tade does not read a file’s diff'

/** Why a task's commits are not read here, in a page's words: this Tade reads none. */
export const NO_COMMIT_READS = 'this Tade does not read a task’s commits'

/** A project's name, as a `documents` read names one in `task`. */
const PROJECT = /^[a-z0-9][a-z0-9-]{0,199}$/
/** A task's id, as a `document piece` read names one. */
const TASK = /^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9._-]*$/
/** A task, or a project's own checkout by its name alone: what `hunks`, `commits` and `file` name (`sides`). */
const CHECKOUT = /^[a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9._-]*)?$/
/** A whole number in a query, as `/api/documents` and the `todos` read take one. */
const WHOLE = /^\d{1,12}$/
/** A version's id, as `keepVersion` makes one: which, when and a hash. */
const VERSION = /^\d+-\d+-[0-9a-f]+$/

/** Why the documents are not read here, in a page's words: this Tade reads none. */
export const NO_DOCUMENT_READS = 'this Tade does not read documents'

/** Why a document's small preview is not read here: this Tade draws no gallery for a device. */
export const NO_DOCUMENT_GALLERY_READS = 'this Tade draws no small preview of a document'

/** Why what a task handed over is not listed here. */
const NO_HANDED_OVER_READS = 'this machine lists no files beside a document'

/** Why a film or a PDF is not sent: this Tade reads none of their bytes for a device. */
export const NO_DOCUMENT_FILE_READS = 'this Tade sends no film or PDF'

/** Why no version is read: this Tade reads none of them for a device. */
export const NO_DOCUMENT_VERSION_READS = 'this Tade reads no versions of a document'

/** Why the to-do list is not read here: this Tade reads none, or keeps one journal for several people. */
export const NO_TODO_READS = 'this Tade does not read its to-do list to a device'

/** What a read came to here: the route's JSON, or why it was not one. */
export type ReadHere = { body: string; refused: null } | { body: null; refused: string }

const malformed: ReadHere = { body: null, refused: 'that read was not one this machine answers' }

/**
 * How many bytes a text is once it rides in a frame: as UTF-8, and escaped as
 * a JSON string, since the frame carries it as one.
 */
const bytes = (text: string) => new TextEncoder().encode(JSON.stringify(text)).length

/**
 * Answer one read with this machine's own work half — or its documents half,
 * for a read of the documents agents wrote — cut to `most` bytes.
 */
export async function readHere(
  ask: PlaceReadAsk,
  work: WebWorkFinding | undefined,
  signal: AbortSignal,
  most: number,
  documents?: WebDocumentReads,
  commits?: WebCommitReads,
  hunks?: WebHunkReads,
  settings?: WebSettingsReads,
  /** The device that asked, where one did: whose own choices a `settings` read says. */
  by?: string,
  threads?: WebThreadReads,
  attachments?: WebAttachmentReads,
  cards?: WebCardReads,
  files?: WebFileReads,
  groups?: WebGroupReads,
  trees?: WebTreeReads,
  usage?: WebUsageReads,
  pages?: WebPageReads,
  todos?: WebTodoReads,
): Promise<ReadHere> {
  const query = new URLSearchParams(ask.query)
  if (PAGE_READ_NAMES.has(ask.name)) {
    // The rest of the machine's own (`pages.ts`): the half reads the query and refuses what it would.
    if (ask.task.length > 300 || !/^[\w./-]+$/.test(ask.task)) return malformed
    if (!pages) return { body: null, refused: NO_PAGE_READS }
    const body = await pages.read(ask, by ?? '', most, signal)
    if (body === null) return malformed
    if (typeof body !== 'string') return { body: null, refused: body.refused.slice(0, 300) }
    return bytes(body) <= most
      ? { body, refused: null }
      : { body: null, refused: 'that is too long to carry to a device' }
  }
  if (ask.name === 'tree') {
    // A tree by its name; the half reads the kind and the route's query, and refuses what it would.
    if (ask.n !== null || !CHECKOUT.test(ask.task) || ask.task.length > 300) return malformed
    if (!trees) return { body: null, refused: NO_TREE_READS }
    const body = await trees.read(ask.task, ask.query, most)
    if (body === null) return malformed
    return bytes(body) <= most
      ? { body, refused: null }
      : { body: null, refused: 'that is too long to carry to a device' }
  }
  if (ask.name === 'usage') {
    // The machine's own; the half reads its window and grouping.
    if (ask.task !== 'here' || ask.n !== null) return malformed
    if (!usage) return { body: null, refused: NO_USAGE_READS }
    const body = await usage.read(ask.query, most)
    if (body === null) return malformed
    return bytes(body) <= most
      ? { body, refused: null }
      : { body: null, refused: 'what the agents used is too long to carry to a device' }
  }
  if (ask.name === 'group') {
    // The machine's own; the half reads its query (`id=…`) and refuses one it does not know.
    if (ask.task !== 'here' || ask.n !== null) return malformed
    if (!groups) return { body: null, refused: NO_GROUP_READS }
    const body = await groups.read(ask.query)
    if (body === null) return malformed
    return bytes(body) <= most
      ? { body, refused: null }
      : { body: null, refused: 'that group’s page is too long to carry to a device' }
  }
  if (ask.name === 'accounts' || ask.name === 'projects') {
    // The machine's own; the half reads its query and refuses one it does not know.
    if (ask.task !== 'here' || ask.n !== null) return malformed
    if (!cards) return { body: null, refused: NO_CARD_READS }
    const body = await cards.read(ask.name, ask.query, by ?? '')
    if (body === null) return malformed
    return bytes(body) <= most
      ? { body, refused: null }
      : { body: null, refused: 'that page is too long to carry to a device' }
  }
  const threaded = THREAD_READ_NAMES.find((one) => one === ask.name)
  if (threaded !== undefined) {
    // The machine's own, and a query its half reads; one it would not answer is malformed.
    if (ask.task !== 'here' || ask.n !== null) return malformed
    if (!threads) return { body: null, refused: NO_THREAD_READS }
    const body = await threads.read(threaded, ask.query)
    return body === null ? malformed : { body, refused: null }
  }
  if (ask.name === 'attachment') return readAttachment(ask, attachments, signal)
  if (ask.name === 'settings') {
    // The machine, and nothing of the query: the list is the whole of what it answers.
    if (ask.task !== 'here' || ask.query !== '' || ask.n !== null) return malformed
    if (!settings) return { body: null, refused: NO_SETTINGS_READS }
    return { body: await settings.said(by), refused: null }
  }
  if (ask.name === 'hunks') {
    // A task, a path inside its tree, and what it was called where it was renamed: nothing else.
    const path = query.get('path') ?? ''
    const was = query.get('was')
    if (
      !CHECKOUT.test(ask.task) ||
      ask.task.length > 200 ||
      path === '' ||
      path.length > 1_000 ||
      (was !== null && (was === '' || was.length > 1_000)) ||
      [...query.keys()].some((key) => key !== 'path' && key !== 'was') ||
      query.getAll('path').length > 1 ||
      query.getAll('was').length > 1
    )
      return malformed
    if (!hunks) return { body: null, refused: NO_HUNK_READS }
    return { body: await hunks.of(ask.task, path, was), refused: null }
  }
  if (ask.name === 'commits') {
    // A task, and nothing of the query: the newest are the whole of what it answers.
    if (!CHECKOUT.test(ask.task) || ask.task.length > 200 || ask.query !== '') return malformed
    if (!commits) return { body: null, refused: NO_COMMIT_READS }
    return { body: await commits.newest(ask.task), refused: null }
  }
  if (ask.name === 'file') {
    // A task or a project, and a path inside its tree: nothing else.
    const path = query.get('path') ?? ''
    if (
      !CHECKOUT.test(ask.task) ||
      ask.task.length > 200 ||
      ask.n !== null ||
      path === '' ||
      path.length > 1_000 ||
      [...query.keys()].some((key) => key !== 'path') ||
      query.getAll('path').length > 1
    )
      return malformed
    if (!files) return { body: null, refused: NO_FILE_READS }
    return { body: await files.top(ask.task, path), refused: null }
  }
  if (ask.name === 'todos') {
    // The machine's whole list, a page from `from`, each row's part where `parts=1` asks it,
    // what came of each where `work=1` does, what its removal kept where `kept=1` does, and the
    // closed-project count where `leftOut=1` does.
    const from = query.get('from') ?? '0'
    const parts = query.getAll('parts')
    const work = query.getAll('work')
    const kept = query.getAll('kept')
    const leftOut = query.getAll('leftOut')
    const once = (said: string[]) => said.length === 0 || (said.length === 1 && said[0] === '1')
    if (
      ask.task !== 'here' ||
      ask.n !== null ||
      !WHOLE.test(from) ||
      [...query.keys()].some(
        (key) => !['from', 'parts', 'work', 'kept', 'leftOut'].includes(key),
      ) ||
      query.getAll('from').length > 1 ||
      !once(parts) ||
      !once(work) ||
      !once(kept) ||
      !once(leftOut)
    )
      return malformed
    if (!todos) return { body: null, refused: NO_TODO_READS }
    const body = await todos.list(
      Number(from),
      most,
      parts.length === 1,
      work.length === 1,
      kept.length === 1,
      leftOut.length === 1,
    )
    return { body, refused: null }
  }
  if (
    ask.name === 'documents' ||
    ask.name === 'document piece' ||
    ask.name === 'document tile' ||
    ask.name === 'document small' ||
    ask.name === 'document file' ||
    ask.name === 'document captions' ||
    ask.name === 'document versions' ||
    ask.name === 'document version' ||
    ask.name === 'document files'
  )
    return readDocuments(ask, query, documents, most)
  if (ask.name === 'work') {
    const wanted = workWanted(query)
    if (wanted === null) return malformed
    const body = work ? await work.page(ask.task, wanted, signal) : JSON.stringify(noWork('off'))
    return { body: fitPage(body, wanted, most), refused: null }
  }
  if (ask.name === 'work text') {
    const wanted = workTextWanted(String(ask.n ?? ''), query)
    if (wanted === null) return malformed
    if (!work) return { body: JSON.stringify(noPiece('off')), refused: null }
    const body = await work.piece(ask.task, wanted, signal)
    return { body: fitPiece(body, wanted.from), refused: null }
  }
  if (ask.name === 'work find') {
    const wanted = workFindWanted(query)
    if (wanted === null) return malformed
    const body = work ? await work.find(ask.task, wanted, signal) : JSON.stringify(noFound('off'))
    return bytes(body) <= most
      ? { body, refused: null }
      : { body: null, refused: 'what was found is too long to carry; search for more words' }
  }
  return malformed
}

/**
 * A read of a picture said with a message: `id`, `size` (`thumb` or `whole`), `from` for a piece
 * of a whole one, and `record` for an agent's — the protocol's `attachmentWanted`, said again —
 * and nothing else of the query. A file of the conversation, or one a thread's line names by its
 * 24 hex, is `here`'s; a picture sent to an agent is its task's, by `<n>-<at>` in the record it names.
 */
async function readAttachment(
  ask: PlaceReadAsk,
  half: WebAttachmentReads | undefined,
  signal: AbortSignal,
): Promise<ReadHere> {
  const query = new URLSearchParams(ask.query)
  const known = new Set(['id', 'size', 'from', 'record'])
  if ([...query.keys()].some((key) => !known.has(key) || query.getAll(key).length > 1))
    return malformed
  const id = query.get('id') ?? ''
  const size = query.get('size') ?? 'thumb'
  const from = query.get('from') ?? '0'
  const record = query.get('record')
  const agents = ask.task !== 'here'
  // A conversation's file by its line, or one handed over for words in a thread (24 hex).
  const said = /^(?:\d{1,15}-\d{1,6}-\d{1,4}|[0-9a-f]{24})$/.test(id)
  const sent =
    agents && /^\d{1,15}-\d{1,3}$/.test(id) && /^[\w-]{1,64}$/.test(record ?? '')
      ? { record: record as string, n: Number(id.split('-')[0]), at: Number(id.split('-')[1]) }
      : null
  if (
    ask.n !== null ||
    (size !== 'thumb' && size !== 'whole') ||
    !WHOLE.test(from) ||
    (size === 'thumb' && from !== '0') ||
    (agents
      ? !TASK.test(ask.task) || ask.task.length > 200 || sent === null
      : !said || record !== null)
  )
    return malformed
  const at = Number(from)
  const none = (why: 'gone' | 'off' | 'unread') =>
    JSON.stringify({
      id,
      size,
      type: null,
      from: at,
      bytes: 0,
      data: '',
      width: null,
      height: null,
      why,
    })
  if (!half) return { body: none('off'), refused: null }
  try {
    const whole = agents
      ? await half.sent(ask.task, sent as SentPictureWanted, signal)
      : await half.said(id, signal)
    const drawn = whole === null ? null : size === 'thumb' ? await half.small(whole) : whole
    const file =
      whole === null && size === 'whole' && /^[0-9a-f]{24}$/.test(id)
        ? ((await half.file?.(id, signal)) ?? null)
        : null
    const picture = file === null ? drawn : { type: SAVED, bytes: file.bytes }
    if (picture === null || !(file !== null || DRAWN.has(picture.type)))
      return { body: none('gone'), refused: null }
    const piece = picture.bytes.subarray(at, at + ATTACHMENT_PIECE_HERE)
    const sized = picture as { width?: number | null; height?: number | null }
    return {
      body: JSON.stringify({
        id,
        size,
        type: picture.type,
        from: Math.min(at, picture.bytes.length),
        bytes: picture.bytes.length,
        data: half.base64(piece),
        width: sized.width ?? null,
        height: sized.height ?? null,
        why: null,
      }),
      refused: null,
    }
  } catch (err) {
    // A read the device gave up on is not trouble; anything else is said, and the device told `unread`.
    if (!signal.aborted)
      half.trouble(agents ? `a picture sent to ${ask.task}` : `picture ${id}`, err)
    return { body: none('unread'), refused: null }
  }
}

/** A read of the documents agents wrote: only what its route would take, and nothing else of the query. */
async function readDocuments(
  ask: PlaceReadAsk,
  query: URLSearchParams,
  documents: WebDocumentReads | undefined,
  most: number,
): Promise<ReadHere> {
  const given = new Set(query.keys())
  const from = query.get('from') ?? '0'
  if (!WHOLE.test(from)) return malformed
  // The socket's words for a device that reads their mark, or draws the gallery (`documentsAskOf`),
  // never a device's own.
  const loose = query.get('loose') === '1'
  given.delete('loose')
  if (ask.name === 'documents') {
    const gallery = query.get('gallery') === '1'
    given.delete('gallery')
    if (!PROJECT.test(ask.task) || [...given].some((key) => key !== 'from')) return malformed
    if (!documents) return { body: null, refused: NO_DOCUMENT_READS }
    return {
      body: await documents.list(ask.task, Number(from), most, loose, gallery),
      refused: null,
    }
  }
  const name = query.get('name') ?? ''
  const file = query.get('file') ?? ''
  const version = query.get('version')
  const named = name.split('/')
  if (
    !TASK.test(ask.task) ||
    ask.task.length > 200 ||
    name.length === 0 ||
    name.length > 300 ||
    /[\\\0]/.test(name) ||
    !named.every((part) => part !== '' && part !== '.' && part !== '..') ||
    file.length > 64 ||
    ((ask.name === 'document tile' || ask.name === 'document small') && query.has('from')) ||
    (!['document piece', 'document file', 'document version'].includes(ask.name) &&
      query.has('file')) ||
    // Only the read of a version names one, and it always does.
    (ask.name === 'document version') !== (version !== null) ||
    (version !== null && !VERSION.test(version)) ||
    [...given].some((key) => !['name', 'from', 'file', 'version'].includes(key))
  )
    return malformed
  if (!documents) return { body: null, refused: NO_DOCUMENT_READS }
  if (ask.name === 'document tile' || ask.name === 'document small') {
    const read = ask.name === 'document tile' ? documents.tile : documents.small
    if (read === undefined) return { body: null, refused: NO_DOCUMENT_GALLERY_READS }
    const body = await read.call(documents, ask.task, name)
    return bytes(body) <= most
      ? { body, refused: null }
      : { body: null, refused: 'that preview is too long to carry to a device' }
  }
  if (ask.name === 'document file' || ask.name === 'document captions') {
    const body =
      ask.name === 'document file'
        ? await documents.file?.(ask.task, name, Number(from), file)
        : await documents.captions?.(ask.task, name, Number(from))
    if (body === undefined) return { body: null, refused: NO_DOCUMENT_FILE_READS }
    return bytes(body) <= most
      ? { body, refused: null }
      : { body: null, refused: 'that part is too long to carry to a device' }
  }
  if (ask.name === 'document versions' || ask.name === 'document version') {
    const body =
      ask.name === 'document versions'
        ? await documents.versions?.(ask.task, name, Number(from), most)
        : await documents.version?.(ask.task, name, version ?? '', Number(from), file, most)
    return body === undefined
      ? { body: null, refused: NO_DOCUMENT_VERSION_READS }
      : { body, refused: null }
  }
  if (ask.name === 'document files') {
    const body = await documents.files?.(ask.task, name, Number(from), most)
    return body === undefined
      ? { body: null, refused: NO_HANDED_OVER_READS }
      : { body, refused: null }
  }
  return {
    body: await documents.piece(ask.task, name, Number(from), file, most, loose),
    refused: null,
  }
}

/**
 * A page cut to `most` bytes by its far end: from the oldest side where
 * it was the newest or read back (`earlier` moves up to the first kept), from
 * the newest side where it was read on (`next` moves down to the last kept,
 * with `more`). Every page that fits is handed back as it came.
 */
export function fitPage(body: string, wanted: WorkWanted, most: number): string {
  if (bytes(body) <= most) return body
  const page = JSON.parse(body) as WorkPageOut
  const forth = wanted.after !== null
  let events = page.events
  const size = (kept: typeof events) => bytes(JSON.stringify({ ...page, events: kept }))
  while (events.length > 1 && size(events) > most)
    events = forth ? events.slice(0, Math.ceil(events.length / 2)) : events.slice(events.length / 2)
  // One event alone past a frame: said rather than sent, as a too-long event is here.
  if (size(events) > most) events = []
  const first = events[0]?.n
  const last = events.at(-1)?.n
  const out: WorkPageOut = forth
    ? { ...page, events, next: last ?? page.next, more: true }
    : { ...page, events, earlier: first === undefined ? page.earlier : first }
  return JSON.stringify(out)
}

/** A piece of a long text cut to `READ_PIECE` characters, its `more` counting what is left. */
function fitPiece(body: string, from: number): string {
  const piece = JSON.parse(body) as { words?: string; more?: number; from?: number }
  if (typeof piece.words !== 'string' || piece.words.length <= READ_PIECE) return body
  let cut = READ_PIECE
  const last = piece.words.charCodeAt(cut - 1)
  if (last >= 0xd800 && last <= 0xdbff) cut -= 1
  const left = piece.words.length - cut
  return JSON.stringify({
    ...piece,
    from: piece.from ?? from,
    words: piece.words.slice(0, cut),
    more: (piece.more ?? 0) + left,
  })
}
