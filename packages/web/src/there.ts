import { posix } from 'node:path'
import { Readable } from 'node:stream'
import { type AgentMenuOut, type MenuStanding, menuFor } from './agent-menu.ts'
import { answerOut, type CallAnswer } from './answered.ts'
import {
  DOCUMENT_HTML,
  DOCUMENT_PICTURE,
  DOCUMENT_WHYS,
  DOCUMENTS_PAGE,
  type DocumentFile,
  type DocumentPiece,
  type DocumentRow,
  type DocumentsPage,
  type DocumentsWanted,
  documentKind,
  noDocument,
  noDocuments,
  noFiles,
  noPicture,
  noTile,
  noVersions,
  pictureType,
  type WebDocuments,
} from './documents.ts'
import { NO_PLACE, NOT_FOUND } from './finding.ts'
import type { SaidPicture } from './handed.ts'
import { BUDGET, textOf } from './page.ts'
import type { PlacePeek, PlacePeekAsk, PlacePeeked, PlaceReadAsk, PlaceReaded } from './places.ts'
import { type PlainPage, plainNone, type WebPlain } from './plain.ts'
import { type ChatPlace, type ChatRow, type FoundPage, PROTOCOL_VERSION } from './protocol.ts'
import {
  type ChangedFile,
  NOTHING,
  noTreePiece,
  TREE_PAGES,
  TREE_WHYS,
  type TreeAnswers,
  type TreeHead,
  type TreeKind,
  type TreePiece,
  type TreeWanted,
  type WebTrees,
} from './trees.ts'

// Another place's documents, trees and plain screens, for a page that has that
// place chosen on the rail (`?m=`): the same halves the window gives for this
// machine, made of what the place answers through the rail's one door
// (`PlaceSource.read`, and `peek` for what no read says).
//
// **Nothing here is ever this machine's.** What a place does not send is said in
// words, its own where it gave any, and never answered out of this one.

/** The door to one place: its name as its tile has it, and the two ways of asking it. */
export interface PlaceDoor {
  name: string
  /** The projects its tile lists: what a list of every document is made over. */
  projects: readonly string[]
  /** Never throws: what went wrong is `not`, in words. */
  read(ask: PlaceReadAsk): Promise<PlaceReaded>
  peek(ask: PlacePeekAsk): Promise<PlacePeeked>
  /** How long between two looks at what that place has not read yet. */
  wait?: number
}

/** Another place's documents. `small` is its own read, and `said` is why it last sent no file. */
export interface DocumentsThere extends WebDocuments {
  small(task: string, name: string): Promise<SaidPicture | null>
  said(): string
}

export interface There {
  documents: DocumentsThere
  trees: WebTrees
  plain: WebPlain
  menu(task: string, standing: MenuStanding): Promise<AgentMenuOut>
  find(query: URLSearchParams): Promise<FoundPage>
  page(query: URLSearchParams): Promise<ChatPlace>
  answer(call: string): Promise<CallAnswer>
}

/** What a place sent, its fields read as its protocol has them, or why there is none. */
// biome-ignore lint/suspicious/noExplicitAny: another Tade's answer, checked where it was carried (`READS`)
type Sent = any
type Asked = (
  name: PlaceReadAsk['name'],
  task: string,
  query?: Record<string, string | number | undefined>,
) => Promise<Sent | string>

/** How many pages of one list are read before it is said to be too long. */
const PAGES_MOST = 100
/** How many parts of one piece, or of one file to edit, are joined. */
const PARTS_MOST = 64
/** How many of its projects a place is asked about at once. */
const AT_ONCE = 4
/** How often a checkout that place has not read yet is looked at again, and how many times. */
const LOOK_MS = 300
const LOOKS_MOST = 5

export function placeThere(door: PlaceDoor): There {
  const ask: Asked = async (name, task, query = {}) => {
    const given = Object.entries(query).filter(([, value]) => value !== undefined)
    const said = new URLSearchParams(given.map(([key, value]) => [key, String(value)]))
    const readed = await door.read({ name, task, n: null, query: said.toString() })
    if (readed.kind === 'not') return readed.said
    try {
      const body: unknown = JSON.parse(readed.body)
      if (typeof body === 'object' && body !== null) return body
    } catch (err) {
      // JSON that is not any is the place's to answer for: said below, as any other odd answer is.
      if (!(err instanceof SyntaxError)) throw err
    }
    return `what ${door.name} sent could not be read`
  }
  return {
    documents: documentsThere(door, ask),
    trees: treesThere(door, ask),
    plain: plainThere(door, ask),
    async menu(task, standing) {
      const sent = await ask('menu', task)
      if (typeof sent === 'string') return { task, here: true, items: [], why: sent }
      // A dev server there has no address on this machine.
      const items = menuFor(sent.items, standing).filter(
        ({ act }) => act.kind !== 'page' || act.does !== 'preview',
      )
      return { task, here: sent.here, items, why: sent.why }
    },
    async find(query) {
      const sent = await ask('chat find', 'here', {
        q: query.get('q') ?? '',
        before: query.get('before') ?? '',
        from: query.get('from') ?? undefined,
      })
      return typeof sent === 'string' ? NOT_FOUND('unread') : { v: PROTOCOL_VERSION, ...sent }
    },
    async page(query) {
      const page = query.get('page') ?? ''
      const around = query.get('around') ?? undefined
      const sent = await ask('chat page', 'here', { page, around })
      if (typeof sent === 'string') return NO_PLACE('unread')
      const rows: ChatRow[] = sent.rows.map(chatRow)
      const { older, newer, why, dropped } = sent
      if (dropped > 0) {
        const text = `${dropped} earlier lines here were too much to send from ${door.name}`
        const line = { id: `dropped:${page}`, at: rows[0]?.at ?? '', kind: 'tade', from: null }
        rows.unshift(
          chatRow({ ...line, text, cut: 0, tool: null, outcome: null, call: null } as Sent),
        )
      }
      return { v: PROTOCOL_VERSION, rows, older, newer, why }
    },
    async answer(call) {
      const sent = await ask('answer', 'here', { call })
      if (typeof sent === 'string') return answerOut(call, 'unread')
      const rest = sent.cut > 0 ? `\n… ${sent.cut} more characters, read at ${door.name}` : ''
      const text = sent.text === null ? null : `${sent.text}${rest}`
      return { v: PROTOCOL_VERSION, call, says: sent.says, text, taken: sent.taken }
    },
  }
}

/** A why as this page's own word for it, where it is one: a place sends the sentence. */
function whyIn(said: string | null, words: Readonly<Record<string, string>>): string | null {
  return Object.keys(words).find((key) => words[key] === said) ?? said
}

// --- the conversation --------------------------------------------------------------

function chatRow(one: Sent): ChatRow {
  return {
    id: one.id,
    at: one.at,
    kind: one.kind,
    from: one.from,
    text: one.text === null ? null : { words: one.text, more: one.cut > 0 },
    tool: one.tool,
    outcome: one.outcome === 'none' ? null : one.outcome,
    call: one.call === null ? null : { ...one.call, input: null, answer: null },
    streaming: false,
    ask: null,
    read: true,
  }
}

// --- plain screens ----------------------------------------------------------------

function plainThere(door: PlaceDoor, ask: Asked): WebPlain {
  return {
    async read(page, { at, find, from }) {
      const sent = await ask('plain', page, { at, find, from })
      if (typeof sent === 'string') return plainNone(page, sent)
      const { dropped, ...rest } = sent
      if (dropped === 0) return rest as PlainPage
      const left = `Not all of it fits in what ${door.name} sends at once.`
      return { ...rest, said: [rest.said, left].filter(Boolean).join(' ') } as PlainPage
    },
  }
}

// --- documents --------------------------------------------------------------------

const said = (text: string | null) => textOf(text, BUDGET.text)
const docWhy = (why: string | null) => whyIn(why, DOCUMENT_WHYS)

/** A document as its place says it, as this page's row. What it does not send is left empty. */
function rowThere(one: Sent): DocumentRow {
  return {
    task: one.task,
    name: one.name,
    at: one.at,
    state: one.state,
    bytes: one.bytes,
    asked: said(one.asked),
    summary: said(one.summary),
    ...(one.title ? { title: said(one.title) } : {}),
    finished: !one.waiting && one.decided === null,
    followed: [],
    decided: one.decided === null ? null : { ...one.decided, words: null },
    ...(one.loose ? { loose: true } : {}),
    ...(one.set ? { set: one.set } : {}),
    ...(one.poster === undefined ? {} : { poster: one.poster }),
    ...(one.seconds === undefined ? {} : { seconds: one.seconds }),
    rev: one.rev,
  }
}

function documentsThere(door: PlaceDoor, ask: Asked): DocumentsThere {
  let refused = ''

  /** Every page of one list of that place's, joined; or why not. */
  async function pagesOf(
    name: 'documents' | 'document files' | 'document versions',
    task: string,
    query: Record<string, string>,
    rows: string,
  ): Promise<{ rows: Sent[]; last: Sent } | string> {
    const all: Sent[] = []
    let from = 0
    for (let n = 0; n < PAGES_MOST; n++) {
      const sent = await ask(name, task, { ...query, from })
      if (typeof sent === 'string') return sent
      if (sent.why !== null) return docWhy(sent.why) ?? ''
      all.push(...sent[rows])
      if (sent.next === null) return { rows: all, last: sent }
      from = sent.next
    }
    return `there are more of them on ${door.name} than can be read from here`
  }

  async function piece(wanted: DocumentsWanted['piece']): Promise<DocumentPiece> {
    const { task, name, from, file, version, words } = wanted
    if (words === '1') return noDocument(`${door.name} does not send its words without its tags`)
    const older = version ? { version } : {}
    const sent = await ask(version ? 'document version' : 'document piece', task, {
      name,
      from,
      ...(file === '' ? {} : { file }),
      ...older,
    })
    if (typeof sent === 'string') return noDocument(sent)
    const { document, why, ...rest } = sent
    return { ...rest, row: document === null ? null : rowThere(document), why: docWhy(why) }
  }

  /** One part of a file's own bytes, or why not. */
  async function part(
    kind: 'document file' | 'document download',
    of: { task: string; name: string },
    from: number,
    file: string,
  ): Promise<{ data: Buffer; bytes: number; file: string } | string> {
    const marked = file === '' ? {} : { file }
    const sent = await ask(kind, of.task, { name: of.name, from, ...marked })
    if (typeof sent === 'string') return sent
    if (sent.why !== null) return docWhy(sent.why) ?? ''
    return { data: Buffer.from(sent.data, 'base64'), bytes: sent.bytes, file: sent.file }
  }

  /** A file's bytes from `from` to `to`, a part at a time as they are taken; throws where it stops short. */
  async function* bytesOf(
    kind: 'document file' | 'document download',
    of: { task: string; name: string },
    file: string,
    from: number,
    to: number,
    first?: Buffer,
  ): AsyncGenerator<Buffer> {
    let at = from
    let have = first
    while (at <= to) {
      if (have === undefined) {
        const got = await part(kind, of, at, file)
        if (typeof got === 'string') throw new Error(`${door.name}: ${got}`)
        have = got.data
      }
      if (have.length === 0) throw new Error(`${door.name} sent less of it than there is`)
      yield have.subarray(0, to - at + 1)
      at += have.length
      have = undefined
    }
  }

  async function opened(
    kind: 'document file' | 'document download',
    of: { task: string; name: string; version?: string | undefined },
  ) {
    if (of.version) {
      refused = `${door.name} sends an older version’s words, never its file`
      return null
    }
    const first = await part(kind, of, 0, '')
    if (typeof first !== 'string') return first
    refused = `${door.name}: ${DOCUMENT_WHYS[first as keyof typeof DOCUMENT_WHYS] ?? first}`
    return null
  }

  /** The projects a list is of, or null for a group: a place sends none of its own. */
  const projectsOf = (of: string): readonly string[] | null =>
    of === '' ? door.projects : of.startsWith('p:') ? [of.slice(2)] : null

  async function list(wanted: DocumentsWanted['list']): Promise<DocumentsPage> {
    const { from, of, by = 'waiting', only = 'all', q = '' } = wanted
    const projects = projectsOf(of)
    if (projects === null) {
      return noDocuments(`${door.name} does not list its documents by a group of projects`)
    }
    const [one] = projects
    if (one !== undefined && projects.length === 1 && by === 'waiting' && only === 'all' && !q) {
      return inOrder(one, from)
    }
    const all: Sent[] = []
    for (let n = 0; n < projects.length; n += AT_ONCE) {
      const some = projects.slice(n, n + AT_ONCE)
      const got = await Promise.all(some.map((name) => pagesOf('documents', name, {}, 'documents')))
      for (const each of got) {
        if (typeof each === 'string') return noDocuments(each)
        all.push(...each.rows)
      }
    }
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    const kept = all.filter((doc) => {
      if (only === 'decide' ? !doc.waiting : only !== 'all' && documentKind(doc.name) !== only) {
        return false
      }
      const texts = [doc.title, doc.set?.name, doc.name, doc.task, doc.asked, doc.summary]
      const text = texts.filter(Boolean).join('\n').toLowerCase()
      return words.every((word) => text.includes(word))
    })
    const path = (doc: Sent) => `${doc.task}/${doc.name}`
    kept.sort(
      (a, b) =>
        (by === 'date' ? 0 : Number(b.waiting) - Number(a.waiting)) ||
        Date.parse(b.at) - Date.parse(a.at) ||
        path(a).localeCompare(path(b)),
    )
    return {
      documents: kept.slice(from, from + DOCUMENTS_PAGE).map(rowThere),
      all: kept.length,
      waiting: kept.filter((doc) => doc.waiting).length,
      from,
      scopes: [],
      why: null,
    }
  }

  /** One project's, in the order that place lists them in: only as many as one page here has. */
  async function inOrder(project: string, from: number): Promise<DocumentsPage> {
    const documents: DocumentRow[] = []
    for (let at = from; ; ) {
      const sent = await ask('documents', project, { from: at })
      if (typeof sent === 'string') return noDocuments(sent)
      if (sent.why !== null) return noDocuments(docWhy(sent.why))
      documents.push(...sent.documents.map(rowThere))
      if (sent.next === null || documents.length >= DOCUMENTS_PAGE) {
        const { all, waiting } = sent
        const shown = documents.slice(0, DOCUMENTS_PAGE)
        return { documents: shown, all, waiting, from, scopes: [], why: null }
      }
      at = sent.next
    }
  }

  return {
    said: () => refused,
    list,
    piece,

    async picture({ task, name, src, version }) {
      // A picture a document shows is beside it, under its own task: no way out of that folder.
      let beside: string
      try {
        beside = posix.join(posix.dirname(name), decodeURIComponent(src))
      } catch (err) {
        if (!(err instanceof URIError)) throw err
        return noPicture('none')
      }
      if (/^(\/|\.\.(\/|$)|[a-z][a-z0-9+.-]*:)/i.test(src) || beside.startsWith('..')) {
        return noPicture('none')
      }
      const of = { task, name: beside }
      const its = beside === name ? { version } : {}
      const got = await opened('document download', { ...of, ...its })
      if (got === null) return noPicture(refused)
      if (got.bytes > DOCUMENT_PICTURE) return noPicture('too big')
      const type = pictureType(got.data)
      if (type === null) return noPicture('none')
      const parts: Buffer[] = []
      const last = got.bytes - 1
      try {
        const all = bytesOf('document download', of, got.file, 0, last, got.data)
        for await (const each of all) parts.push(each)
      } catch (err) {
        return noPicture(err instanceof Error ? err.message : String(err))
      }
      return { type, data: Buffer.concat(parts).toString('base64'), why: null }
    },

    // Its words as that place cleaned them, joined: its bytes as they are would carry what a
    // document drawn here is always sent without.
    async html({ task, name, version }) {
      const none = (why: string | null) => ({ html: '', why })
      if (!/\.(html?|svg)$/i.test(name)) return none('none')
      const pieces: string[] = []
      let file = ''
      for (let from = 0; ; ) {
        const got = await piece({ task, name, from, file, version })
        if (got.why !== null) return none(got.why)
        if (got.bytes > DOCUMENT_HTML) return none('too long')
        pieces.push(got.words)
        file = got.file
        if (got.next === null) return { html: pieces.join(''), why: null, scripts: 'off' }
        if (got.next <= from) return none('unread')
        from = got.next
      }
    },

    async tile({ task, name }) {
      const sent = await ask('document tile', task, { name })
      if (typeof sent === 'string') return noTile(sent)
      return { words: sent.words, pictures: sent.pictures, why: docWhy(sent.why) }
    },

    async small(task, name) {
      const sent = await ask('document small', task, { name })
      if (typeof sent === 'string' || sent.why !== null || sent.type === null) return null
      const bytes = Buffer.from(sent.data, 'base64')
      const type = pictureType(bytes)
      return type === null ? null : { type, bytes }
    },

    async files({ task, name }) {
      const got = await pagesOf('document files', task, { name }, 'files')
      if (typeof got === 'string') return noFiles(got)
      return {
        files: got.rows.filter((one) => one.source !== true).map(rowThere),
        sources: got.rows.filter((one) => one.source === true).map(rowThere),
        why: null,
      }
    },

    async file(wanted): Promise<DocumentFile | null> {
      const got = await opened('document download', wanted)
      if (got === null) return null
      const last = got.bytes - 1
      const all = bytesOf('document download', wanted, got.file, 0, last, got.data)
      const name = wanted.name.split('/').at(-1) ?? wanted.name
      return { name, bytes: got.bytes, read: Readable.from(all) }
    },

    async ranged(wanted) {
      const got = await opened('document file', wanted)
      if (got === null) return null
      return {
        bytes: got.bytes,
        file: got.file,
        read: (from, to) =>
          Readable.from(
            bytesOf('document file', wanted, got.file, from, to, from === 0 ? got.data : undefined),
          ),
        close: async () => {},
        // That place wrote down what went wrong in it; the player is told it stopped.
        failed: () => {},
      }
    },

    async captions({ task, name }) {
      const words: string[] = []
      for (let from = 0; ; ) {
        const sent = await ask('document captions', task, { name, from })
        if (typeof sent === 'string' || sent.why !== null) return null
        words.push(sent.words)
        if (sent.next === null || sent.next <= from) break
        from = sent.next
      }
      return words.join('') || null
    },

    async versions({ task, name }) {
      const got = await pagesOf('document versions', task, { name }, 'versions')
      if (typeof got === 'string') return noVersions(got)
      const versions = got.rows.map((one) => ({ ...one, said: said(one.said) }))
      return { versions, now: got.last.now, refresh: got.last.refresh, why: null }
    },
  }
}

// --- trees ------------------------------------------------------------------------

const treeWhy = (why: string | null) => whyIn(why, TREE_WHYS)

/** git's letter for a change, as this page names it: a peek marks a conflict `!` too. */
const WHAT: Readonly<Record<string, ChangedFile['what']>> = {
  A: 'added',
  D: 'removed',
  M: 'changed',
  R: 'renamed',
  U: 'conflict',
  '!': 'conflict',
  '?': 'new',
}

type Of<K extends TreeKind> = TreeWanted<K>
type Trees = { [K in TreeKind]: (wanted: Of<K>) => Promise<TreeAnswers[K]> }

function treesThere(door: PlaceDoor, ask: Asked): WebTrees {
  /** One kind asked as its route is, less the tree, which the read's own task says. */
  const asked = (kind: TreeKind, wanted: object, more: Record<string, string | number> = {}) => {
    const { project, task, ...rest } = wanted as { project: string; task?: string }
    const given = Object.entries(rest).filter(([, value]) => value !== '' && value !== null)
    return ask('tree', task || project, { kind, ...Object.fromEntries(given), ...more })
  }

  /** One whose answer is the page's own, as that place shaped it. */
  const as =
    <K extends TreeKind>(kind: K) =>
    async (wanted: Of<K>): Promise<TreeAnswers[K]> => {
      const sent = await asked(kind, wanted)
      if (typeof sent === 'string') return NOTHING[kind](sent)
      return { ...sent, why: treeWhy(sent.why) }
    }

  /** A piece of a log or a patch: that place's, which comes in as many frames as it takes. */
  const pieced =
    (kind: 'log' | 'patch') =>
    async (wanted: Of<'log'> | Of<'patch'>): Promise<TreePiece> => {
      const words: string[] = []
      let first: Sent = null
      let skip = 0
      for (let n = 0; n < PARTS_MOST; n++) {
        const more: Record<string, string | number> = skip === 0 ? {} : { skip }
        if (first !== null && first.mark !== '') more.mark = first.mark
        const sent = await asked(kind, wanted, more)
        if (typeof sent === 'string') return noTreePiece(sent)
        first ??= sent
        const why = treeWhy(sent.why)
        // One whose end moved on meanwhile is another piece: never joined to this.
        if (sent.from !== first.from) return noTreePiece('moved')
        if (why !== null && n > 0) return noTreePiece(why)
        words.push(sent.words)
        if (sent.cut > 0) words.push(`… ${sent.cut} more characters, read at ${door.name}\n`)
        if (sent.next === null || sent.next.skip === 0) {
          const { from, before, bytes } = first
          const next = sent.next === null ? null : sent.next.from
          const { mark: of, going } = sent
          return { words: words.join(''), from, next, before, bytes, mark: of, going, why }
        }
        if (sent.next.skip <= skip) return noTreePiece('unread')
        skip = sent.next.skip
      }
      return noTreePiece('unread')
    }

  /** Its checkout as it is, looked at again while that place has not read it. */
  async function looked(
    of: { project: string; task: string },
    open: readonly string[] | null,
    read: (peek: PlacePeek) => boolean,
  ): Promise<PlacePeek | string> {
    for (let n = 1; ; n++) {
      const got = await door.peek({ project: of.project, task: of.task || null, open })
      if (got.kind === 'not') return got.said
      if (n >= LOOKS_MOST || got.peek.unread !== null || read(got.peek)) return got.peek
      await new Promise((resolve) => setTimeout(resolve, door.wait ?? LOOK_MS))
    }
  }

  const trees: Trees = {
    reviews: as('reviews'),
    review: as('review'),
    checks: as('checks'),
    findings: as('findings'),
    commit: as('commit'),
    log: pieced('log'),
    patch: pieced('patch'),

    async source(wanted) {
      const lines: string[] = []
      const spans: number[][] = []
      let coloured = true
      let was = ''
      for (let from = 0, n = 0; n < PARTS_MOST; n++) {
        const sent = await asked('source', wanted, { from, ...(was === '' ? {} : { was }) })
        if (typeof sent === 'string') return NOTHING.source(sent)
        const { path, crlf, bytes } = sent
        if (sent.why !== null) return { ...NOTHING.source(treeWhy(sent.why)), path, bytes }
        was = sent.was
        lines.push(...sent.lines)
        if (sent.spans === undefined) coloured = false
        else spans.push(...sent.spans)
        if (sent.next === null) {
          const colours = coloured ? { language: sent.language, spans } : {}
          return { path, text: lines.join('\n'), blob: was, crlf, bytes, why: null, ...colours }
        }
        if (sent.next <= from) break
        from = sent.next
      }
      return NOTHING.source('unread')
    },

    async commits({ project, task, from }) {
      // Its newest alone are sent, and nothing past them.
      if (from > 0) return { ...NOTHING.commits(`${door.name} sends no older commits`), from }
      const sent = await ask('commits', task || project)
      if (typeof sent === 'string') return NOTHING.commits(sent)
      const commits = sent.commits.map((one: Sent) => ({
        sha: one.sha,
        at: one.at,
        subject: one.subject,
        task: '',
        files: null,
        added: null,
        removed: null,
      }))
      const newest = `only the newest ${commits.length} are sent from ${door.name}`
      const why = treeWhy(sent.why) ?? (sent.more ? newest : null)
      return { tree: null, commits, from: 0, next: null, why }
    },

    async diff({ project, task, sha, path, was }) {
      if (sha !== '') {
        return noTreePiece(`${door.name} does not send what one commit changed in a file`)
      }
      const named = was === '' ? {} : { was }
      const sent = await ask('hunks', task || project, { path, ...named })
      if (typeof sent === 'string') return noTreePiece(sent)
      if (sent.why !== null) return noTreePiece(treeWhy(sent.why))
      if (sent.binary) return noTreePiece('binary')
      const lines: string[] = []
      const spans: number[][] = []
      let coloured = false
      for (const hunk of sent.hunks) {
        lines.push(hunk.header)
        spans.push([])
        for (const line of hunk.lines) {
          const sign = { add: '+', del: '-', same: ' ' }[line.kind as 'add' | 'del' | 'same']
          const words = line.text ?? '(not sent: it holds what looks like a key)'
          lines.push(`${sign}${words}${line.cut ? ` … ${line.cut} more characters` : ''}`)
          spans.push(line.spans ?? [])
          if (line.spans !== undefined) coloured = true
        }
      }
      return {
        ...noTreePiece(sent.more ? `only its start is sent from ${door.name}` : null),
        words: lines.map((line) => `${line}\n`).join(''),
        ...(coloured ? { language: sent.language ?? null, spans } : {}),
      }
    },

    async file({ project, task, path }) {
      const sent = await ask('file', task || project, { path })
      if (typeof sent === 'string') return noTreePiece(sent)
      if (sent.why !== null) return noTreePiece(treeWhy(sent.why))
      if (sent.binary) return noTreePiece('binary')
      const colours = sent.spans ? { language: sent.language ?? null, spans: sent.spans } : {}
      return {
        ...noTreePiece(sent.more ? `only its start is sent from ${door.name}` : null),
        words: sent.lines.map((line: string) => `${line}\n`).join(''),
        bytes: sent.bytes,
        ...colours,
      }
    },

    async changes({ project, task, from }) {
      const peek = await looked({ project, task }, null, (one) => one.changes !== null)
      if (typeof peek === 'string') return NOTHING.changes(peek)
      const tree: TreeHead | null = peek.where && {
        project,
        task,
        shared: task !== '' && peek.where.worktree === null,
        branch: peek.where.branch ?? '',
        base: peek.base ?? '',
        head: '',
      }
      // As it is here: what is not committed in a checkout others share is nobody's.
      if (tree?.shared) return { ...NOTHING.changes(null), tree }
      if (peek.changes === null) return { ...NOTHING.changes(peek.unread ?? 'early'), tree }
      const total = (of: 'added' | 'removed') =>
        (peek.changes ?? []).reduce((sum, one) => sum + (one[of] ?? 0), 0)
      const sent = peek.changes.length
      return {
        tree,
        files: peek.changes.slice(from, from + TREE_PAGES.files).map((one) => ({
          path: one.path,
          was: '',
          what: WHAT[one.mark[0] ?? ''] ?? 'changed',
          added: one.added,
          removed: one.removed,
        })),
        all: sent,
        added: total('added'),
        removed: total('removed'),
        from,
        why:
          peek.changesMore > 0
            ? `only ${sent} of ${sent + peek.changesMore} are sent from ${door.name}`
            : null,
      }
    },

    async folder({ project, task, path, from }) {
      const parts = path === '' ? [] : path.split('/')
      // A folder is listed only under the ones it is in, each opened.
      const open = parts.map((_, n) => parts.slice(0, n + 1).join('/'))
      const inside = (peek: PlacePeek) =>
        (peek.files ?? []).filter((one) => posix.dirname(one.path) === (path || '.'))
      const peek = await looked({ project, task }, open, (one) =>
        path === '' ? one.files !== null : inside(one).length > 0,
      )
      if (typeof peek === 'string') return { ...NOTHING.folder(peek), path }
      if (peek.files === null) return { ...NOTHING.folder(peek.unread ?? 'early'), path }
      const entries = inside(peek)
      if (entries.length === 0 && (path !== '' || peek.unread !== null)) {
        const unsure = `it is empty, or ${door.name} has not read it yet`
        return { ...NOTHING.folder(peek.unread ?? unsure), path }
      }
      return {
        path,
        entries: entries.slice(from, from + TREE_PAGES.folder).map((one) => ({
          name: one.name,
          what: one.folder ? ('folder' as const) : ('file' as const),
          size: null,
        })),
        all: entries.length,
        from,
        why: peek.filesMore > 0 ? `not all of them are sent from ${door.name}` : null,
      }
    },
  }
  return { read: (kind, wanted) => trees[kind](wanted) }
}
