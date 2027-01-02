import { constants } from 'node:fs'
import { type FileHandle, lstat, open, readdir, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import {
  type Config,
  DOCUMENT_EVENTS,
  type Document,
  documentsDir,
  documentsIn,
  groupTitle,
  type HouseLook,
  houseLook,
  houseStyleOf,
  isBelow,
  membersOf,
  orchestratorFor,
  orchestratorName,
  orchestratorsOf,
  perCompany,
  slashed,
  type TadeEvent,
  type Triage,
  taskDir,
  taskDocumentsDir,
  waitingDocuments,
} from '@tade/core'
import {
  BUDGET,
  captionsOf,
  cleanPiece,
  cleanText,
  DOCUMENT_ASIDE,
  DOCUMENT_HTML,
  DOCUMENT_PICTURE,
  DOCUMENT_PIECE,
  DOCUMENT_TILE,
  DOCUMENT_TILE_READ,
  DOCUMENT_TITLE,
  DOCUMENTS_PAGE,
  type DocumentIn,
  type DocumentPiece,
  type DocumentRow,
  type DocumentScope,
  documentKind,
  documentRow,
  FILM_NAME,
  isSource,
  noDocument,
  noDocuments,
  noFiles,
  noPicture,
  noTile,
  noVersions,
  PDF_NAME,
  PICTURE_NAME,
  type Places,
  pictureType,
  pieceEnd,
  shortenPaths,
  versionRow,
  type WebDocuments,
} from '@tade/web'
import { type DocumentVersion, versionsOf } from '@tade/workbench'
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
const DOCUMENT_LINES: ReadonlySet<string> = new Set(DOCUMENT_EVENTS)

/** Every document, as the journal's lines say, folded once for one list of them. */
export function documentsHeld(events: readonly TadeEvent[]): Document[] {
  const kept = FOLDED.get(events)
  if (kept && kept.size <= events.length) {
    // Most of what the queue hears says nothing of a document.
    let at = kept.size
    while (at < events.length && !DOCUMENT_LINES.has(events[at]?.type ?? '')) at++
    kept.size = at
    if (at === events.length) return kept.all
  }
  const all = documentsIn(events)
  FOLDED.set(events, { size: events.length, all })
  return all
}

/**
 * Every document as the window lists it, once its lines have been read: what the Inbox's card, a
 * press on it and `tade_documents` all answer from, so none disagrees. Null with nothing held.
 */
export async function documentsListed(
  live: { listsRead: Promise<void>; queueFacts(): { events: readonly TadeEvent[] } } | null,
): Promise<readonly Document[] | null> {
  if (!live) return null
  await live.listsRead
  return documentsHeld(live.queueFacts().events)
}

/** What a press on a document somebody has decided about already is told. */
export function alreadyDecided(triage: Triage, now: number): string {
  return `Already decided ${dayOn(Date.parse(triage.at), now)}${triage.approved ? ': it was approved' : ''}.`
}

/** The day something happened, inside a sentence: `today`, `on 25 December`. */
export function dayOn(at: number, now: number): string {
  if (!Number.isFinite(at)) return 'before'
  const day = new Date(at)
  if (day.toDateString() === new Date(now).toDateString()) return 'today'
  const far = Math.abs(now - at) > 300 * 24 * 60 * 60_000
  return `on ${day.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(far ? { year: 'numeric' } : {}) })}`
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
  return looseUnder(documentsDir(home, project), project, null, had, LOOSE_MOST)
}

/** The files under one folder: a project's documents, or one task's where `of` names it. */
async function looseUnder(
  root: string,
  project: string,
  of: string | null,
  had: ReadonlySet<string>,
  most: number,
): Promise<Document[]> {
  const out: Document[] = []
  const into = async (folder: string, task: string | null, deep: number): Promise<void> => {
    const entries = await readdir(folder, { withFileTypes: true }).catch((err: unknown) => {
      // No document was ever written there, or the folder went while it was read.
      if (isGone(err)) return []
      throw err
    })
    for (const one of entries) {
      const path = join(folder, one.name)
      if (one.name.startsWith('.') || out.length >= most) continue
      // The pages and pictures a film is made from are not documents: the film is.
      if (one.isDirectory() && one.name.endsWith('.scenes')) continue
      if (one.isDirectory() && deep < LOOSE_DEEP)
        await into(path, task ?? `${project}/${one.name}`, deep + 1)
      else if (one.isFile() && task !== null && !had.has(path)) {
        const found = await looseAt(task, path)
        if (found !== null) out.push(found)
      }
    }
  }
  await into(root, of, of === null ? 0 : 1)
  return out
}

/** What one task handed over, and what its folder has beside it. */
export interface HandedOver {
  one: Document
  set: PictureSet | null
  /** A film's: the picture beside it with its name. */
  poster: Document | null
}

/** Films first, then what is read whole, then the pictures: what somebody opens before the rest. */
const IN_TURN = ['videos', 'pages', 'text', 'tables', 'pictures'] as const

/**
 * Everything one task handed over, `first` in front, with what it wrote beside them in its own
 * documents folder: a film's picture and captions are part of it and no files of their own, a
 * folder of pictures is one, and what they were made from is apart. All of it, however many: a
 * folder that is a link is not the task's, and nothing in it is listed.
 */
export async function handedOver(
  home: string,
  known: readonly Document[],
  task: string,
  first: string,
): Promise<{ files: HandedOver[]; sources: Document[] }> {
  const told = known
    .filter((one) => one.task === task && one.state !== 'deleted' && one.state !== 'gone')
    .sort((a, b) => b.at.localeCompare(a.at) || a.path.localeCompare(b.path))
  const folder = taskDocumentsDir(home, task)
  const is = await lstat(folder).catch((err: unknown) => {
    if (isGone(err)) return null
    throw err
  })
  const had = new Set(told.map((one) => one.path))
  const project = task.slice(0, task.indexOf('/'))
  const beside = is?.isDirectory()
    ? await looseUnder(folder, project, task, had, Number.POSITIVE_INFINITY)
    : []
  const films = [...told, ...beside].filter((one) => FILM_NAME.test(one.path))
  const stems = new Set(films.map((one) => one.path.replace(FILM_NAME, '')))
  const partOf = (path: string) => {
    const stem = path.replace(/(\.captions)?\.(jpe?g|png|webp|vtt|srt)$/i, '')
    return stem !== path && stems.has(stem)
  }
  const own = beside.filter((one) => !partOf(one.path))
  const sourced = (one: Document) => isSource(documentName(home, one))
  // What somebody is asked about is never put apart, whatever it is.
  const apart = (one: Document) => sourced(one) && documentName(home, one) !== first
  const sets = inSets(
    home,
    own
      .filter((one) => !apart(one))
      .sort((a, b) => b.at.localeCompare(a.at) || a.path.localeCompare(b.path)),
  )
  // One with no viewer here comes after everything that has one.
  const turn = (one: Document) => {
    const kind = documentKind(one.path)
    return kind === null ? IN_TURN.length : IN_TURN.indexOf(kind)
  }
  const row = (one: Document, set: PictureSet | null): HandedOver => {
    const stem = FILM_NAME.test(one.path) ? one.path.replace(FILM_NAME, '') : null
    const poster =
      beside.find(
        (each) =>
          PICTURE_NAME.test(each.path) &&
          partOf(each.path) &&
          stem !== null &&
          each.path.replace(PICTURE_NAME, '') === stem,
      ) ?? null
    return { one, set, poster }
  }
  const files = [
    ...told.filter((one) => !apart(one)).map((one) => row(one, null)),
    ...[...sets].sort(([a], [b]) => turn(a) - turn(b)).map(([one, set]) => row(one, set)),
  ]
  const asked = files.filter(({ one }) => documentName(home, one) === first)
  return {
    files: [...asked, ...files.filter((one) => !asked.includes(one))],
    sources: [...told, ...own].filter(apart).sort((a, b) => a.path.localeCompare(b.path)),
  }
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
      const inside = slashed(relative(taskDocumentsDir(home, one.task), folder))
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
  // A page is read for its title alone, however long its first line is.
  const got = HTML.test(one.path)
    ? { before: '', piece: (await startOf(one.path, PAGE_READS[0] as number)).text, after: '' }
    : await pieceOf(one.path, 0, '')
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
    // Nor one a folder that is a link leads to.
    if (file === null || !(await isOwn(held.home, file))) return 'none'
    loose.add(file)
    return file
  }
  /**
   * What one is called by its own file, where nothing was recorded of it: read once for each writing
   * of it. Only a page or Markdown has one; anything else goes by its name.
   */
  const titles = new Map<string, { of: string; title: string | null }>()
  const lengths = new Map<string, { of: string; seconds: number | null }>()
  const titled = async (one: Document): Promise<void> => {
    const of = `${one.at} ${one.bytes}`
    if (one.documentTitle || one.state !== 'written' || titles.get(one.path)?.of === of) return
    if (!HTML.test(one.path) && !MARKDOWN.test(one.path)) return
    try {
      const title = (await isOwn(held.home, one)) ? await titleIn(one.path) : null
      titles.set(one.path, { of, title })
    } catch (err) {
      // Asked again the next time it is listed, and listed by its name until then.
      if (!isGone(err)) unread(one.task, err)
    }
  }
  const allTitled = async (ones: readonly Document[]): Promise<void> => {
    const left = ones.values()
    const some = async () => {
      for (const one of left) await titled(one)
    }
    await Promise.all(Array.from({ length: TITLES_AT_ONCE }, some))
  }
  const titleOf = (one: Document): string | null => {
    const title = one.documentTitle || titles.get(one.path)?.title
    return title ? cleanText(title, held.known()).text.slice(0, DOCUMENT_TITLE) : null
  }
  const rowOf = (one: Document, set: PictureSet | null = null): DocumentRow =>
    documentRow(
      {
        ...documentIn(held.home, one, held.known()),
        ...(titleOf(one) === null ? {} : { title: titleOf(one) }),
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
  /** How long a film is, by its own file, read once for each writing of it; null where it does not say. */
  const secondsOf = async (one: Document): Promise<number | null> => {
    if (!FILM_NAME.test(one.path) || one.state !== 'written') return null
    const of = `${one.at} ${one.bytes}`
    const was = lengths.get(one.path)
    if (was?.of === of) return was.seconds
    try {
      const seconds = (await isOwn(held.home, one)) ? await filmSeconds(one.path) : null
      lengths.set(one.path, { of, seconds })
      return seconds
    } catch (err) {
      if (!isGone(err)) unread(one.task, err)
      return null
    }
  }
  const unread = (task: string, err: unknown) =>
    held.trouble(task, err instanceof Error ? err : new Error(String(err)))

  /** The file to read of one: its own, or a version's (`document-versions.ts`); null where that is not kept. */
  const fileOf = async (one: Document, version: string | undefined): Promise<Document | null> => {
    if (!version) return one
    const kept = (await versionsOf(held.home, one.task, one.path)).find((v) => v.id === version)
    return kept === undefined ? null : { ...one, path: kept.path }
  }

  /** A document's file, open to be sent and how long it is; null where it is not one to be read. */
  const wholeOf = async (task: string, name: string, version?: string) => {
    const told = await found(task, name)
    if (typeof told === 'string' || told.state !== 'written') return null
    try {
      const one = await fileOf(told, version)
      if (one === null || !(await isOwn(held.home, one))) return null
      const handle = await opened(one.path)
      try {
        const stat = await fileIn(handle)
        return { handle, size: stat.size, file: writingOf(stat) }
      } catch (err) {
        await handle.close().catch((also: unknown) => unread(task, also))
        throw err
      }
    } catch (err) {
      if (!isGone(err)) unread(task, err)
      return null
    }
  }

  return {
    async list({ from, of, by = 'waiting', only = 'all', q = '' }) {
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
      const wanted = q.toLowerCase().split(/\s+/).filter(Boolean)
      if (wanted.length > 0) await allTitled(narrowed)
      // Only in what a row says of one, cleaned: what was taken out of it is not found either.
      const has = (one: Document): boolean => {
        const { name, asked, summary } = documentIn(held.home, one, held.known())
        const said = [titleOf(one), sets.get(one)?.name, name, one.task, asked, summary]
          .join('\n')
          .toLowerCase()
        return wanted.every((word) => said.includes(word))
      }
      const found = wanted.length === 0 ? narrowed : narrowed.filter(has)
      const listed =
        by === 'date'
          ? found.sort((a, b) => b.at.localeCompare(a.at) || a.path.localeCompare(b.path))
          : found
      const page = listed.slice(from, from + DOCUMENTS_PAGE)
      await allTitled(page)
      return {
        ...noDocuments(null),
        documents: page.map((one) => rowOf(one, sets.get(one))),
        all: listed.length,
        waiting: waiting.size,
        from,
        scopes,
      }
    },

    async files({ task, name }) {
      const every = all()
      if (every === null) return noFiles('early')
      const one = await found(task, name)
      if (typeof one === 'string') return noFiles(one)
      try {
        const got = await handedOver(held.home, every, task, name)
        for (const each of [...got.files.map((file) => file.one), ...got.sources])
          if (!every.includes(each)) loose.add(each)
        await allTitled(got.files.map((file) => file.one))
        const long = await Promise.all(got.files.map((file) => secondsOf(file.one)))
        return {
          files: got.files.map((file, n) => ({
            ...rowOf(file.one, file.set),
            ...(file.poster === null ? {} : { poster: documentName(held.home, file.poster) }),
            ...(long[n] == null ? {} : { seconds: long[n] }),
          })),
          sources: got.sources.map((each) => rowOf(each)),
          why: null,
        }
      } catch (err) {
        unread(task, err)
        return noFiles('unread')
      }
    },

    async piece({ task, name, from, file, most, version, words }) {
      const one = await found(task, name)
      if (typeof one === 'string') return noDocument(one)
      await titled(one)
      const row = rowOf(one)
      if (one.state !== 'written') return noDocument(one.state, row)
      try {
        const its = await fileOf(one, version)
        if (its === null) return noDocument('no version', row)
        if (!(await isOwn(held.home, its))) return noDocument('gone', row)
        if (words === '1' && HTML.test(name)) {
          const read = await readWhole(its.path, DOCUMENT_HTML)
          if (read === null) return noDocument('too long', row)
          const all = { before: '', piece: wordsOf(read.toString('utf8')).trim(), after: '' }
          const said = shortenPaths(cleanPiece(all, held.known()).text, held.places(task))
          return { ...noDocument(null, row), words: said, bytes: read.length }
        }
        // With the first words and out of their room, so an answer is no longer than it was. Only
        // for a page: a device's frame is measured by who asks for `most`.
        let house = from === 0 && most === undefined ? await houseFor(task) : null
        const room = DOCUMENT_PIECE - (house === null ? 0 : JSON.stringify(house).length)
        let got = await pieceOf(its.path, from, file, most ?? room)
        if (got === 'long line' && house !== null) {
          // The words before the look of them.
          house = null
          got = await pieceOf(its.path, from, file)
        }
        // Which writing it is goes with what has no words too: it is how a page sees it written again.
        if (typeof got === 'string')
          return {
            ...noDocument(got, row),
            file: got === 'moved' ? '' : writingOf(await lstat(its.path)),
          }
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

    async picture({ task, name, src, version }) {
      const one = await found(task, name)
      if (typeof one === 'string' || one.state !== 'written') return noPicture('none')
      try {
        // A version of a picture is asked for by its own name; one a version shows is the file there is now.
        const its = plain(src) === basename(name) ? await fileOf(one, version) : one
        if (its === null) return noPicture('no version')
        const path =
          its === one
            ? await pictureAt(held.home, one, src)
            : (await isOwn(held.home, its))
              ? its.path
              : null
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

    async html({ task, name, version }) {
      const one = await found(task, name)
      if (typeof one === 'string') return { html: '', why: one }
      if (one.state !== 'written') return { html: '', why: one.state }
      // An `.svg` can carry a script: it is drawn in the same closed frame, never as a picture.
      if (!HTML.test(name) && !/\.svg$/i.test(name)) return { html: '', why: 'none' }
      try {
        const its = await fileOf(one, version)
        if (its === null) return { html: '', why: 'no version' }
        if (!(await isOwn(held.home, its))) return { html: '', why: 'gone' }
        const read = await readWhole(its.path, DOCUMENT_HTML)
        if (read === null) return { html: '', why: 'too long' }
        const { text, taken } = cleanPiece(
          { before: '', piece: read.toString('utf8'), after: '' },
          held.known(),
        )
        // One with something shaped like a key in it runs nothing: what was missed could be sent out.
        const scripts = !held.config().documents.scripts ? 'off' : taken > 0 ? 'keys' : 'on'
        return { html: shortenPaths(text, held.places(task)), why: null, scripts }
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
        const got = HTML.test(name)
          ? await pageWords(one.path)
          : await pieceOf(one.path, 0, '', DOCUMENT_TILE_READ)
        if (typeof got === 'string') return noTile(got)
        const { text } = cleanPiece(got, held.known())
        const said = shortenPaths(text, held.places(task))
        return { ...noTile(null), words: said.trimStart().slice(0, DOCUMENT_TILE) }
      } catch (err) {
        if (isGone(err)) return noTile('gone')
        unread(task, err)
        return noTile('unread')
      }
    },

    async file({ task, name, version }) {
      const got = await wholeOf(task, name, version)
      if (got === null) return null
      const { handle, size } = got
      // No more than it said it was, where it is written on while it is sent.
      const read =
        size === 0
          ? Readable.from([])
          : handle.createReadStream({ start: 0, end: size - 1, autoClose: true })
      if (size === 0) await handle.close()
      return { name: name.split('/').at(-1) ?? name, bytes: size, read }
    },

    async ranged({ task, name, version, any }) {
      if (any !== true && !FILM_NAME.test(name) && !PDF_NAME.test(name)) return null
      const got = await wholeOf(task, name, version)
      if (got === null) return null
      const { handle, size, file } = got
      return {
        bytes: size,
        file,
        read: (from, to) => handle.createReadStream({ start: from, end: to, autoClose: true }),
        close: () => handle.close(),
        failed: (err) => unread(task, err),
      }
    },

    async versions({ task, name }) {
      const one = await found(task, name)
      if (typeof one === 'string') return noVersions(one)
      if (one.state !== 'written') return noVersions(one.state)
      const { refresh } = held.config().documents
      try {
        const all = await versionsOf(held.home, task, one.path)
        const is = await lstat(one.path)
        const same = (kept: DocumentVersion | undefined) =>
          // A copy's own time is set from the file's, to about a millisecond.
          kept?.bytes === is.size && Math.abs(kept.written - is.mtimeMs) < 2
        const said = saidOf(held.events() ?? [], task)
        return {
          versions: all.map(({ id, n, at, bytes }) =>
            versionRow(
              { id, n, at, bytes, said: cleanText(said.get(id) ?? '', held.known()).text },
              BUDGET,
            ),
          ),
          now: same(all[0]),
          refresh,
          why: null,
        }
      } catch (err) {
        if (isGone(err)) return noVersions('gone')
        unread(task, err)
        return { ...noVersions('unread'), refresh }
      }
    },

    async captions({ task, name }) {
      const one = FILM_NAME.test(name) ? await found(task, name) : 'none'
      if (typeof one === 'string' || one.state !== 'written') return null
      for (const ending of ['.vtt', '.captions.vtt', '.srt']) {
        try {
          if (!(await isOwn(held.home, one))) return null
          const read = await readWhole(one.path.replace(FILM_NAME, ending), DOCUMENT_HTML)
          if (read === null) continue
          const piece = captionsOf(read.toString('utf8'))
          const { text } = cleanPiece({ before: '', piece, after: '' }, held.known())
          return shortenPaths(text, held.places(task))
        } catch (err) {
          if (!isGone(err)) unread(task, err)
        }
      }
      return null
    },
  }
}

/** What its agent asked, or said, as it handed each version over: by the line that names its copy. */
function saidOf(events: readonly TadeEvent[], task: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const { task: whose, type, detail } of events) {
    if (whose !== task || (type !== 'document_ready' && type !== 'task_done')) continue
    const words = detail.asked || detail.summary
    if (typeof detail.version === 'string' && typeof words === 'string')
      out.set(detail.version, words)
  }
  return out
}

/** How many files are read for their titles at once. */
const TITLES_AT_ONCE = 16
/** How much of a page is read for its first words, more where that much says too few: styling comes first. */
const PAGE_READS = [64 * 1024, 512 * 1024, DOCUMENT_HTML]

/** The first of a file, no more than `most` of it. */
async function startOf(path: string, most: number): Promise<{ text: string; whole: boolean }> {
  const handle = await opened(path)
  try {
    const { size } = await fileIn(handle)
    const buffer = Buffer.alloc(Math.min(size, most))
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    return { text: buffer.toString('utf8', 0, bytesRead), whole: size <= most }
  } finally {
    await handle.close()
  }
}

/** A page's first words as a piece of it, with what follows them, so no key is cut in two. */
async function pageWords(path: string): Promise<Pick<Read, 'before' | 'piece' | 'after'>> {
  let words = ''
  for (const most of PAGE_READS) {
    const { text, whole } = await startOf(path, most)
    words = wordsOf(text).trimStart()
    if (whole || words.length > DOCUMENT_TILE + DOCUMENT_ASIDE) break
  }
  const end = words.indexOf('\n', DOCUMENT_TILE) + 1 || words.length
  return {
    before: '',
    piece: words.slice(0, end),
    after: words.slice(end, end + DOCUMENT_ASIDE),
  }
}

/**
 * How long an `.mp4` is, by its `mvhd` box: only the boxes' heads are read on the way to it, so
 * however long the film is this is a few small reads. Null where the file says none.
 */
async function filmSeconds(path: string): Promise<number | null> {
  const handle = await opened(path)
  try {
    const { size } = await fileIn(handle)
    const head = Buffer.alloc(16)
    let end = size
    // A file of nothing but empty boxes is no film.
    for (let at = 0, looks = 0; at + 8 <= end && looks < 200; looks++) {
      const { bytesRead } = await handle.read(head, 0, 16, at)
      if (bytesRead < 8) return null
      const said = head.readUInt32BE(0)
      const wide = said === 1 && bytesRead === 16
      const long = wide ? Number(head.readBigUInt64BE(8)) : said === 0 ? end - at : said
      const type = head.toString('latin1', 4, 8)
      if (long < 8) return null
      if (type === 'moov') {
        end = Math.min(end, at + long)
        at += wide ? 16 : 8
        continue
      }
      if (type === 'mvhd') {
        const box = Buffer.alloc(32)
        const got = await handle.read(box, 0, 32, at + 8)
        if (got.bytesRead < 32) return null
        const later = box[0] === 1
        const scale = box.readUInt32BE(later ? 20 : 12)
        const units = later ? Number(box.readBigUInt64BE(24)) : box.readUInt32BE(16)
        return scale === 0 ? null : Math.round(units / scale)
      }
      at += long
    }
    return null
  } finally {
    await handle.close()
  }
}

/** What a file says it is called: a page's `<title>`, else its first heading; Markdown's `# title`. */
async function titleIn(path: string): Promise<string | null> {
  if (HTML.test(path)) {
    const { text } = await startOf(path, PAGE_READS[0] as number)
    const said = [/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i, /<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i]
    const words = said.map((one) => wordsOf(one.exec(text)?.[1] ?? ''))
    return words.map(onOneLine).find((one) => one !== '') ?? null
  }
  const got = await pieceOf(path, 0, '', DOCUMENT_TILE_READ)
  if (typeof got === 'string') return null
  const body = got.piece.replace(/^\uFEFF?---\r?\n[\s\S]*?\n---\r?\n/, '')
  // Only where it opens with it: a `#` further down may be a comment in code.
  const head = /^\s*#[ \t]+(.+)/.exec(body)?.[1] ?? ''
  return onOneLine(head.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`]+/g, '')) || null
}

const onOneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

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
    .replace(/&#(\d{1,6}|x[\da-f]{1,5});/gi, (said, code: string) => letterOf(code) ?? said)
    .replace(/&([a-z]+);/gi, (said, name: string) => NAMED[name] ?? said)
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
}

/** The names a page writes its own marks by, beside the four above. */
const NAMED: Readonly<Record<string, string>> = {
  quot: '"',
  apos: "'",
  middot: '·',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  rarr: '→',
  larr: '←',
  times: '×',
}

function letterOf(code: string): string | null {
  const at = /^x/i.test(code) ? Number.parseInt(code.slice(1), 16) : Number(code)
  return at >= 32 && at <= 0x10ffff && !(at >= 0xd800 && at <= 0xdfff)
    ? String.fromCodePoint(at)
    : null
}

/** What is drawn as a page rather than read as words. */
export const HTML = /\.html?$/i
const MARKDOWN = /\.(md|markdown|mdx)$/i

/** Which writing of a file this is. */
const writingOf = ({ ino, size, mtimeMs }: { ino: number; size: number; mtimeMs: number }) =>
  `${ino}.${size}.${Math.trunc(mtimeMs)}`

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
    const stat = await fileIn(handle)
    const { size } = stat
    const which = writingOf(stat)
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
    // The task's folder is a folder: a link in its place leads to somebody else's files.
    if ((await lstat(folder)).isSymbolicLink()) return false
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

const isInside = (folder: string, path: string): boolean => isBelow(path, folder)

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
