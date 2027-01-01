import { constants } from 'node:fs'
import { type FileHandle, lstat, open, readdir, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import {
  type Config,
  type Document,
  documentsDir,
  documentsIn,
  groupTitle,
  type HouseLook,
  houseLook,
  houseStyleOf,
  membersOf,
  orchestratorFor,
  orchestratorName,
  orchestratorsOf,
  perCompany,
  type TadeEvent,
  taskDir,
  taskDocumentsDir,
  waitingDocuments,
} from '@tade/core'
import {
  BUDGET,
  cleanPiece,
  cleanText,
  DOCUMENT_ASIDE,
  DOCUMENT_HTML,
  DOCUMENT_PICTURE,
  DOCUMENT_PIECE,
  DOCUMENT_TILE,
  DOCUMENT_TILE_READ,
  DOCUMENTS_PAGE,
  type DocumentIn,
  type DocumentPiece,
  type DocumentRow,
  type DocumentScope,
  documentKind,
  documentRow,
  noDocument,
  noDocuments,
  noPicture,
  noTile,
  PICTURE_NAME,
  type Places,
  pictureType,
  pieceEnd,
  shortenPaths,
  type WebDocuments,
} from '@tade/web'
import { bySaid } from '../away-desk.ts'

// The window's half of the documents a page reads (`@tade/web`'s
// `documents.ts`): which there are, out of the journal's own lines the window
// holds, and one file read a bounded piece at a time. A picture is asked for by
// what the document wrote, and only a file inside that task's documents folder
// is ever opened, every link in its way followed first.

export interface DocumentsHeld {
  home: string
  /** The journal's lines a fold of the documents reads; null before the window has read them. */
  events(): readonly TadeEvent[] | null
  known(): readonly string[]
  /** The projects, and whose each is. */
  config(): Config
  places(task: string): Places
  now(): number
  /** A file that could not be read, said at the machine. */
  trouble(task: string, err: Error): void
}

/** The folds kept, by the list they were made from: it is read on every beat and by every page. */
const FOLDED = new WeakMap<readonly TadeEvent[], { size: number; all: Document[] }>()

/** Every document, as the journal's lines say, folded once for one list of them. */
export function documentsHeld(events: readonly TadeEvent[]): Document[] {
  const kept = FOLDED.get(events)
  if (kept?.size === events.length) return kept.all
  const all = documentsIn(events)
  FOLDED.set(events, { size: events.length, all })
  return all
}

/** Whose documents can be listed apart: each orchestrator's where there are several, then every other group's. */
export function documentScopes(config: Config): DocumentScope[] {
  const projects = Object.keys(config.projects)
  const several = perCompany(config) ? orchestratorsOf(config) : []
  return [
    ...several.map((id) => ({
      id,
      name: orchestratorName(config, id),
      projects: projects.filter((one) => orchestratorFor(config, one) === id),
    })),
    ...Object.keys(config.groups)
      .filter((id) => !several.includes(id))
      .map((id) => ({
        id,
        name: groupTitle(config, id),
        projects: projects.filter((one) => membersOf(config, id).includes(one)),
      })),
  ]
}

/** The projects `of` names: a scope's id, `p:` and a project; null is every one, and none for a scope that is gone. */
export function projectsOf(scopes: readonly DocumentScope[], of: string): string[] | null {
  if (of === '') return null
  if (of.startsWith('p:')) return [of.slice(2)]
  return scopes.find((one) => one.id === of)?.projects ?? []
}

/** From how many pictures in one folder they are listed as the folder, once, and not one by one. */
export const SET_FROM = 4
/** How many files of one project are looked at, and how far down. */
const LOOSE_MOST = 500
const LOOSE_DEEP = 4

/**
 * The files in these projects' documents folders that no agent handed over, as documents: a second
 * page, a picture, a script or a patch written beside one. No link is followed and no hidden file is one.
 */
export async function looseFiles(
  home: string,
  projects: readonly string[],
  known: readonly Pick<Document, 'path'>[],
): Promise<Document[]> {
  const had = new Set(known.map((one) => one.path))
  const all = await Promise.all(projects.map((project) => looseIn(home, project, had)))
  return all.flat().sort((a, b) => b.at.localeCompare(a.at) || a.path.localeCompare(b.path))
}

async function looseIn(home: string, project: string, had: ReadonlySet<string>) {
  const out: Document[] = []
  const root = documentsDir(home, project)
  const into = async (folder: string, task: string | null, deep: number): Promise<void> => {
    const entries = await readdir(folder, { withFileTypes: true }).catch((err: unknown) => {
      // No document was ever written there, or the folder went while it was read.
      if (isGone(err)) return []
      throw err
    })
    for (const one of entries) {
      const path = join(folder, one.name)
      if (one.name.startsWith('.') || out.length >= LOOSE_MOST) continue
      if (one.isDirectory() && deep < LOOSE_DEEP)
        await into(path, task ?? `${project}/${one.name}`, deep + 1)
      else if (one.isFile() && task !== null && !had.has(path)) {
        const found = await looseAt(task, path)
        if (found !== null) out.push(found)
      }
    }
  }
  await into(root, null, 0)
  return out
}

/** The pictures of one folder, listed once: the newest stands for them, and is what opens. */
export interface PictureSet {
  name: string
  pictures: Document[]
}

/** Files newest first, each folder of many pictures as its newest one, with what it stands for. */
export function inSets(home: string, files: readonly Document[]): Map<Document, PictureSet | null> {
  const folders = new Map<string, Document[]>()
  for (const one of files) {
    if (!PICTURE_NAME.test(one.path)) continue
    const folder = dirname(one.path)
    folders.set(folder, [...(folders.get(folder) ?? []), one])
  }
  const out = new Map<Document, PictureSet | null>()
  for (const one of files) {
    const folder = dirname(one.path)
    const its = PICTURE_NAME.test(one.path) ? (folders.get(folder) ?? []) : []
    if (its.length < SET_FROM) out.set(one, null)
    else if (its[0] === one) {
      // One beside the documents is the task's own folder, and has its name.
      const inside = relative(taskDocumentsDir(home, one.task), folder)
      out.set(one, { name: inside === '' ? taskName(one.task) : inside, pictures: its })
    }
  }
  return out
}

const taskName = (task: string): string => task.slice(task.indexOf('/') + 1)

/** One such file as a document nobody handed over; null where it is not there. */
async function looseAt(task: string, path: string): Promise<Document | null> {
  // Never what a link in its place leads to.
  const is = await lstat(path).catch((err: unknown) => {
    if (isGone(err)) return null
    throw err
  })
  if (is === null || !is.isFile()) return null
  return {
    task,
    path,
    state: 'written',
    summary: '',
    at: is.mtime.toISOString(),
    asked: '',
    finished: true,
    removedAt: null,
    missing: false,
    bytes: is.size,
    followed: [],
    reused: false,
    triaged: null,
    deleted: null,
  }
}

/**
 * A bounded piece of a document for the Inbox's local brief. The same folder
 * and no-follow checks as the document reader apply; the bytes stay here and
 * only the short brief made from them is drawn or projected. A read error goes
 * to the caller, which says it; an expected unreadable shape uses the metadata
 * fallback instead.
 */
export async function readDocumentBrief(
  home: string,
  one: Document,
  known: readonly string[] = [],
): Promise<string | null> {
  if (one.state !== 'written') return null
  if (!(await isOwn(home, one))) return null
  const got = await pieceOf(one.path, 0, '')
  if (typeof got === 'string') return null
  const { text } = cleanPiece(got, known)
  return shortenPaths(text, { work: null, tade: home, home: homedir() })
}

/** What one is called inside its task's folder; its file's own name where it is in another. */
export function documentName(home: string, one: Pick<Document, 'task' | 'path'>): string {
  const inside = relative(taskDocumentsDir(home, one.task), one.path)
  if (inside === '' || isAbsolute(inside) || inside.split(sep).includes('..')) {
    return basename(one.path)
  }
  return inside.split(sep).join('/')
}

export function documentIn(home: string, one: Document, known: readonly string[]): DocumentIn {
  const clean = (text: string): string => cleanText(text, known).text
  return {
    task: one.task,
    name: documentName(home, one),
    at: Date.parse(one.at) || 0,
    state: one.state,
    bytes: one.bytes,
    asked: clean(one.asked),
    summary: clean(one.summary),
    ...(one.documentTitle === undefined ? {} : { title: clean(one.documentTitle) }),
    finished: one.finished,
    followed: one.followed,
    decided:
      one.triaged === null
        ? null
        : {
            by: bySaid(one.triaged.by === 'person' ? 'you' : one.triaged.by),
            words: clean(one.triaged.decided),
            at: Date.parse(one.triaged.at) || 0,
            approved: one.triaged.approved,
          },
  }
}

/** Undecided first, then newest first. */
function inOrder(all: readonly Document[], waiting: ReadonlySet<Document>): Document[] {
  return [...all].sort(
    (a, b) =>
      Number(waiting.has(b)) - Number(waiting.has(a)) ||
      b.at.localeCompare(a.at) ||
      a.path.localeCompare(b.path),
  )
}

export function documentsFor(held: DocumentsHeld): WebDocuments {
  const all = (): Document[] | null => {
    const events = held.events()
    return events === null ? null : documentsHeld(events)
  }
  const loose = new WeakSet<Document>()
  const found = async (task: string, name: string): Promise<Document | 'early' | 'none'> => {
    const every = all()
    if (every === null) return 'early'
    const told = every.findLast((one) => one.task === task && documentName(held.home, one) === name)
    if (told !== undefined) return told
    // Beside the documents and never handed over: only in a project there is, and never a hidden one.
    if (!Object.hasOwn(held.config().projects, task.split('/')[0] ?? '')) return 'none'
    if (name.split('/').some((part) => part.startsWith('.'))) return 'none'
    const file = await looseAt(task, join(taskDocumentsDir(held.home, task), name))
    if (file === null) return 'none'
    loose.add(file)
    return file
  }
  const rowOf = (one: Document, set: PictureSet | null = null): DocumentRow =>
    documentRow(
      {
        ...documentIn(held.home, one, held.known()),
        ...(loose.has(one) ? { loose: true } : {}),
        ...(set === null ? {} : { set: { name: set.name, pictures: set.pictures.length } }),
      },
      BUDGET,
    )
  /** Its project's own look, or null for Tade's; one that cannot be read is said and not drawn. */
  const houseFor = async (task: string): Promise<HouseLook | null> => {
    const project = task.split('/')[0] ?? ''
    try {
      const { style, own, problem } = await houseStyleOf(held.home, project)
      if (problem !== null) held.trouble(task, new Error(`${project}'s house style: ${problem}`))
      return own ? houseLook(style) : null
    } catch (err) {
      held.trouble(task, err instanceof Error ? err : new Error(String(err)))
      return null
    }
  }
  /** The pictures in one's folder, newest first: what a set of them is, by name. */
  const beside = async (one: Document): Promise<string[]> => {
    const folder = dirname(one.path)
    const entries = await readdir(folder, { withFileTypes: true })
    const names = entries.filter(
      (each) => each.isFile() && !each.name.startsWith('.') && PICTURE_NAME.test(each.name),
    )
    const files = await Promise.all(
      names.slice(0, LOOSE_MOST).map((each) => looseAt(one.task, join(folder, each.name))),
    )
    return files
      .filter((each) => each !== null)
      .sort((a, b) => b.at.localeCompare(a.at) || a.path.localeCompare(b.path))
      .map((each) => documentName(held.home, each))
  }
  const unread = (task: string, err: unknown) =>
    held.trouble(task, err instanceof Error ? err : new Error(String(err)))

  return {
    async list({ from, of, by = 'waiting', only = 'all' }) {
      const told = all()
      if (told === null) return noDocuments('early')
      const config = held.config()
      const scopes = documentScopes(config)
      const its = projectsOf(scopes, of)
      const mine = (one: Document) => its === null || its.includes(one.task.split('/')[0] ?? '')
      const every = told.filter(mine)
      const waiting = new Set(waitingDocuments(every, held.now()))
      const projects = Object.keys(config.projects).filter(
        (one) => its === null || its.includes(one),
      )
      const files = await looseFiles(held.home, projects, told).catch((err: unknown) => {
        unread('the documents folders', err)
        return []
      })
      for (const one of files) loose.add(one)
      const sets = inSets(held.home, files)
      const narrowed = [...inOrder(every, waiting), ...sets.keys()].filter((one) =>
        only === 'all'
          ? true
          : only === 'decide'
            ? waiting.has(one)
            : documentKind(one.path) === only,
      )
      const listed =
        by === 'date'
          ? narrowed.sort((a, b) => b.at.localeCompare(a.at) || a.path.localeCompare(b.path))
          : narrowed
      return {
        ...noDocuments(null),
        documents: listed
          .slice(from, from + DOCUMENTS_PAGE)
          .map((one) => rowOf(one, sets.get(one))),
        all: listed.length,
        waiting: waiting.size,
        from,
        scopes,
      }
    },

    async piece({ task, name, from, file, most }) {
      const one = await found(task, name)
      if (typeof one === 'string') return noDocument(one)
      const row = rowOf(one)
      if (one.state !== 'written') return noDocument(one.state, row)
      try {
        if (!(await isOwn(held.home, one))) return noDocument('gone', row)
        // With the first words and out of their room, so an answer is no longer than it was. Only
        // for a page: a device's frame is measured by who asks for `most`.
        let house = from === 0 && most === undefined ? await houseFor(task) : null
        const room = DOCUMENT_PIECE - (house === null ? 0 : JSON.stringify(house).length)
        let got = await pieceOf(one.path, from, file, most ?? room)
        if (got === 'long line' && house !== null) {
          // The words before the look of them.
          house = null
          got = await pieceOf(one.path, from, file)
        }
        if (typeof got === 'string') return noDocument(got, row)
        const { text } = cleanPiece(got, held.known())
        return {
          ...got.at,
          row,
          words: shortenPaths(text, held.places(task)),
          why: null,
          ...(house === null ? {} : { house }),
        }
      } catch (err) {
        if (isGone(err)) return noDocument('gone', row)
        unread(task, err)
        return noDocument('unread', row)
      }
    },

    async picture({ task, name, src }) {
      const one = await found(task, name)
      if (typeof one === 'string' || one.state !== 'written') return noPicture('none')
      try {
        const path = await pictureAt(held.home, one, src)
        if (path === null) return noPicture('none')
        const read = await readWhole(path, DOCUMENT_PICTURE)
        if (read === null) return noPicture('too big')
        const type = pictureType(read)
        if (type === null) return noPicture('none')
        return { type, data: read.toString('base64'), why: null }
      } catch (err) {
        if (isGone(err)) return noPicture('gone')
        unread(task, err)
        return noPicture('unread')
      }
    },

    async html({ task, name }) {
      const one = await found(task, name)
      if (typeof one === 'string') return { html: '', why: one }
      if (one.state !== 'written') return { html: '', why: one.state }
      // An `.svg` can carry a script: it is drawn in the same closed frame, never as a picture.
      if (!HTML.test(name) && !/\.svg$/i.test(name)) return { html: '', why: 'none' }
      try {
        if (!(await isOwn(held.home, one))) return { html: '', why: 'gone' }
        const read = await readWhole(one.path, DOCUMENT_HTML)
        if (read === null) return { html: '', why: 'too long' }
        const { text } = cleanPiece(
          { before: '', piece: read.toString('utf8'), after: '' },
          held.known(),
        )
        return { html: shortenPaths(text, held.places(task)), why: null }
      } catch (err) {
        if (isGone(err)) return { html: '', why: 'gone' }
        unread(task, err)
        return { html: '', why: 'unread' }
      }
    },

    async tile({ task, name }) {
      const one = await found(task, name)
      if (typeof one === 'string') return noTile(one)
      if (one.state !== 'written') return noTile(one.state)
      try {
        if (!(await isOwn(held.home, one))) return noTile('gone')
        if (PICTURE_NAME.test(name)) return { ...noTile(null), pictures: await beside(one) }
        const got = await pieceOf(one.path, 0, '', DOCUMENT_TILE_READ)
        if (typeof got === 'string') return noTile(got)
        const { text } = cleanPiece(got, held.known())
        const said = shortenPaths(HTML.test(name) ? wordsOf(text) : text, held.places(task))
        return { ...noTile(null), words: said.trimStart().slice(0, DOCUMENT_TILE) }
      } catch (err) {
        if (isGone(err)) return noTile('gone')
        unread(task, err)
        return noTile('unread')
      }
    },

    async file({ task, name }) {
      const one = await found(task, name)
      if (typeof one === 'string' || one.state !== 'written') return null
      try {
        if (!(await isOwn(held.home, one))) return null
        const handle = await opened(one.path)
        try {
          const { size } = await fileIn(handle)
          // No more than it said it was, where it is written on while it is sent.
          const read =
            size === 0
              ? Readable.from([])
              : handle.createReadStream({ start: 0, end: size - 1, autoClose: true })
          if (size === 0) await handle.close()
          return { name: name.split('/').at(-1) ?? name, bytes: size, read }
        } catch (err) {
          await handle.close().catch((also: unknown) => unread(task, also))
          throw err
        }
      } catch (err) {
        if (!isGone(err)) unread(task, err)
        return null
      }
    },
  }
}

/** What an `.html` page says at its start, for its small preview: no tag, script or style of it. */
function wordsOf(html: string): string {
  return html
    .replace(/<(script|style|head)\b[\s\S]*?(<\/\1\s*>|$)/gi, ' ')
    .replace(/<!--[\s\S]*?(-->|$)/g, ' ')
    .replace(/<\/(p|div|h[1-6]|li|tr|table|section|header)\s*>|<br\b[^>]*>/gi, '\n')
    .replace(/<[^>]*(>|$)/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
}

/** What is drawn as a page rather than read as words. */
export const HTML = /\.html?$/i

/**
 * A file, and never what a link in its place leads to: an agent writes these,
 * and what it links to is not its document. Never waited on, as a pipe would be.
 */
function opened(path: string): Promise<FileHandle> {
  return open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
}

async function fileIn(handle: FileHandle) {
  const stat = await handle.stat()
  if (!stat.isFile()) throw Object.assign(new Error('it is not a file'), { code: 'EISDIR' })
  return stat
}

const isGone = (err: unknown): boolean => {
  const code = (err as NodeJS.ErrnoException).code
  return code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR' || code === 'ELOOP'
}

interface Read {
  before: string
  piece: string
  after: string
  at: Pick<DocumentPiece, 'from' | 'next' | 'bytes' | 'file'>
}

/**
 * One piece of a file, from `from` to a place it may end, and what stands on
 * either side of it, each ending at a line's end. Never more of the file than
 * that, however long it is.
 */
async function pieceOf(
  path: string,
  from: number,
  file: string,
  most = DOCUMENT_PIECE,
): Promise<Read | 'moved' | 'not text' | 'long line'> {
  const handle = await opened(path)
  try {
    const { size, mtimeMs, ino } = await fileIn(handle)
    const which = `${ino}.${size}.${Math.trunc(mtimeMs)}`
    if (file !== '' && file !== which) return 'moved'
    const start = Math.min(from, size)
    const first = Math.max(0, start - DOCUMENT_ASIDE)
    const length = Math.min(size, start + most + DOCUMENT_ASIDE) - first
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await handle.read(buffer, 0, length, first)
    const bytes = buffer.subarray(0, bytesRead)
    if (bytes.includes(0)) return 'not text'
    const mine = bytes.subarray(start - first)
    const last = start + mine.length >= size && mine.length <= most
    const room = mine.subarray(0, last ? mine.length : lineEnd(mine, most))
    // A line longer than a piece: nothing of it can be shown without cutting a key in two.
    if (room.length === 0 && mine.length > 0) return 'long line'
    const text = room.toString('utf8')
    const piece = last ? text : text.slice(0, pieceEnd(text) ?? text.length)
    const took = last ? mine.length : Buffer.byteLength(piece)
    const next = start + took
    return {
      before: bytes.subarray(0, start - first).toString('utf8'),
      piece,
      after: mine.subarray(took).toString('utf8'),
      at: { from: start, next: next < size ? next : null, bytes: size, file: which },
    }
  } finally {
    await handle.close()
  }
}

/** Just past the last line's end in the first `most` bytes; 0 where there is none. */
function lineEnd(bytes: Buffer, most: number): number {
  return bytes.subarray(0, most).lastIndexOf(0x0a) + 1
}

/**
 * Whether a document's folder is still one of its task's own, every link in its
 * way followed. Tade looked when it was handed over, and a link can be made after.
 */
async function isOwn(home: string, one: Document): Promise<boolean> {
  const real = await realpath(dirname(one.path))
  for (const folder of [taskDocumentsDir(home, one.task), taskDir(home, one.task)]) {
    if (!isInside(folder, one.path)) continue
    const root = await realpath(folder)
    return real === root || isInside(root, real)
  }
  return false
}

/**
 * Where a picture a document shows is, or null where it is not one of its
 * task's own: an address, a path from the root, a way out of the folder, or a
 * link that leads out of it.
 */
async function pictureAt(home: string, one: Document, src: string): Promise<string | null> {
  const said = plain(src)
  if (said === null || isAbsolute(said) || /^[a-z][a-z0-9+.-]*:/i.test(said)) return null
  if (/[\\\0]/.test(said)) return null
  const folder = taskDocumentsDir(home, one.task)
  const at = resolve(dirname(one.path), said)
  if (!isInside(folder, at)) return null
  const [root, real] = await Promise.all([realpath(folder), realpath(at)])
  return isInside(root, real) ? real : null
}

/** An address as it is written in markdown, without what comes after `?` or `#`. */
function plain(src: string): string | null {
  try {
    return decodeURIComponent(src.replace(/[?#].*$/s, ''))
  } catch (err) {
    // A `%` that is no escape: it names no file.
    if (err instanceof URIError) return null
    throw err
  }
}

const isInside = (folder: string, path: string): boolean => path.startsWith(join(folder, sep))

/** A whole file of at most `most` bytes; null where it is longer. */
async function readWhole(path: string, most: number): Promise<Buffer | null> {
  const handle = await opened(path)
  try {
    const { size } = await fileIn(handle)
    if (size > most) return null
    const buffer = Buffer.alloc(size)
    const { bytesRead } = await handle.read(buffer, 0, size, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}
