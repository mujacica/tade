import { constants } from 'node:fs'
import { type FileHandle, open, realpath } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import {
  type Document,
  documentsDir,
  isBelow,
  isFullPath,
  isPage,
  taskDocumentsDir,
  under,
  withTilde,
} from '@tade/core'
import {
  cleanPiece,
  DOCUMENT_ASIDE,
  DOCUMENT_HTML,
  DOCUMENT_PICTURE,
  DOCUMENT_PIECE,
  homeShortened,
  isMarkdownName,
  isPictureName,
  noOpened,
  type OpenedPiece,
  type OpenRoot,
  pictureType,
  pieceEnd,
  type SaidPicture,
  sensitive,
  type WebOpened,
} from '@tade/web'
import { colouredText } from './web-coloured.ts'

// The window's half of a file opened from a path the person's own device was
// shown (`@tade/web`'s `opened.ts`). **Only ever a read, and only of a file
// inside a place the window says**: an open project's checkout, a task's
// worktree, or a project's documents folder in Tade's home — never the rest of
// Tade's home, which holds the config and its keys.
//
// **Every link is followed before anything is decided.** The path is made
// absolute (`~/` is the home folder), then `realpath`ed, and it has to be inside
// one of the places, each `realpath`ed too; then no name on the way, before or
// after, may be a sensitive one (`sensitive`: `.env`, a key, `.ssh`, `.git`…);
// then it is opened with `O_NOFOLLOW`, so a link put in its place after the look
// is not followed either. What is read is cleaned of keys as a document is
// (`cleanPiece`), in bounded pieces.

export interface OpenedHeld {
  /** The home folder, which a page is shown as `~`. */
  home: string
  /** Tade's own home. */
  tade: string
  /** The checkouts of the projects that are open, and the worktrees of their tasks. */
  places(): readonly string[]
  /** The projects whose documents may be read: every one in the config. */
  projects(): readonly string[]
  /** The documents the journal knows of, to open one in its own view; null before they are read. */
  documents(): readonly Document[] | null
  known(): readonly string[]
  /** A file that could not be read, said at the machine. */
  trouble(err: Error): void
}

const isInside = (folder: string, path: string): boolean => isBelow(path, folder)

/** A path as a page sees it: the home folder `~`. */
const shownAs = (home: string, path: string): string => withTilde(path, home)

/** The places, as the page is shown them. Documents first: a project's folder under the home is not its documents. */
export function rootsOf(held: Pick<OpenedHeld, 'home' | 'tade' | 'places'>): OpenRoot[] {
  const tade = { at: shownAs(held.home, join(held.tade, 'projects')), documents: true }
  const places = held.places().filter((one) => one.startsWith('/') && one.length > 1)
  return [tade, ...places.map((one) => ({ at: shownAs(held.home, one), documents: false }))]
}

/** The real places, each `realpath`ed, with whether only documents may be read there. */
async function realRoots(held: OpenedHeld): Promise<{ at: string; documents: boolean }[]> {
  const asked = [
    ...held
      .projects()
      .map((project) => ({ at: documentsDir(held.tade, project), documents: true })),
    ...held.places().map((at) => ({ at, documents: false })),
  ]
  const real = await Promise.all(
    asked.map(async (one) => {
      try {
        return { at: await realpath(one.at), documents: one.documents }
      } catch (err) {
        // A place not made yet (a project with no documents) opens nothing; anything else is said.
        if (isGone(err)) return null
        throw err
      }
    }),
  )
  return real.filter((one) => one !== null)
}

/**
 * Where a path asked for really is, or null where it may not be opened: outside
 * every place once links are followed, under a sensitive name either way, or
 * not there at all.
 */
export async function allowedPath(held: OpenedHeld, asked: string): Promise<string | null> {
  if (/[\\\0]/.test(asked)) return null
  const absolute = asked.startsWith('~/') ? join(held.home, asked.slice(2)) : asked
  if (!isFullPath(absolute)) return null
  const lexical = resolve(absolute)
  if (sensitive(lexical)) return null
  let real: string
  try {
    real = await realpath(lexical)
  } catch (err) {
    if (isGone(err)) return null
    throw err
  }
  if (sensitive(real)) return null
  for (const root of await realRoots(held)) {
    if (!isInside(root.at, real)) continue
    // Inside a project's documents: a task's folder, never the folder itself.
    if (root.documents && relative(root.at, real).split(sep).length < 2) continue
    return real
  }
  return null
}

/** The document at this path, to open it in its own view: one handed over, or one beside it. */
function documentAt(
  held: OpenedHeld,
  real: string,
  realTade: string,
): { task: string; name: string } | null {
  for (const one of held.documents() ?? []) {
    if (one.state !== 'written') continue
    const folder = taskDocumentsDir(held.tade, one.task)
    const below = under(one.path, held.tade)
    const path = below === null ? null : join(realTade, below)
    if (one.path !== real && path !== real) continue
    const inside = relative(folder, one.path)
    if (inside === '' || inside.startsWith('..')) continue
    return { task: one.task, name: inside.split(sep).join('/') }
  }
  // A page, a film or a PDF written beside one is drawn there too, by its type.
  const rest = relative(join(realTade, 'projects'), real).split(sep)
  const [project = '', folder, task = '', ...name] = rest
  if (folder !== 'documents' || name.length === 0 || !held.projects().includes(project)) return null
  if ([task, ...name].some((part) => part.startsWith('.'))) return null
  return { task: `${project}/${task}`, name: name.join('/') }
}

export function openedFor(held: OpenedHeld): WebOpened {
  const unread = (path: string, err: unknown) => {
    held.trouble(
      new Error(
        `the away view could not read ${shownAs(held.home, path)}: ${err instanceof Error ? err.message : String(err)}`,
      ),
    )
    return noOpened(path, 'unread')
  }
  return {
    roots: () => ({ roots: rootsOf(held) }),

    async piece({ path, from, file }): Promise<OpenedPiece> {
      const real = await allowedPath(held, path).catch((err: unknown) => {
        unread(path, err)
        return null
      })
      if (real === null) return noOpened(path, 'refused')
      if (isPictureName(real)) return { ...noOpened(path, 'not text'), kind: 'picture', why: null }
      try {
        const doc = documentAt(held, real, await realpath(held.tade))
        const got = await pieceOf(real, from, file)
        if (typeof got === 'string') return { ...noOpened(path, got), doc }
        const { text } = cleanPiece(got, held.known())
        const said: OpenedPiece = {
          path,
          kind: isMarkdownName(real) ? 'markdown' : 'text',
          doc,
          words: homeShortened(text, held.home),
          ...got.at,
          why: null,
        }
        // Code as the TUI colours it; markdown is drawn as markdown, and keeps its words alone.
        return said.kind === 'text' ? colouredText(said, real) : said
      } catch (err) {
        if (isGone(err)) return noOpened(path, 'none')
        return unread(path, err)
      }
    },

    async page({ path }): Promise<string | null> {
      const real = await allowedPath(held, path).catch((err: unknown) => {
        unread(path, err)
        return null
      })
      if (real === null || !isPage(real)) return null
      try {
        const read = await readWhole(real, DOCUMENT_HTML)
        if (read === null) return null
        const all = { before: '', piece: read.toString('utf8'), after: '' }
        return homeShortened(cleanPiece(all, held.known()).text, held.home)
      } catch (err) {
        if (!isGone(err)) unread(path, err)
        return null
      }
    },

    async picture({ path }): Promise<SaidPicture | null> {
      const real = await allowedPath(held, path).catch((err: unknown) => {
        unread(path, err)
        return null
      })
      if (real === null || !isPictureName(real)) return null
      try {
        const bytes = await readWhole(real, DOCUMENT_PICTURE)
        if (bytes === null) return null
        const type = pictureType(bytes)
        return type === null ? null : { type, bytes }
      } catch (err) {
        if (!isGone(err)) unread(path, err)
        return null
      }
    },
  }
}

/** Never what a link put in its place leads to, and never waited on, as a pipe would be. */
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
  at: Pick<OpenedPiece, 'from' | 'next' | 'bytes' | 'file'>
}

/** One piece of a file and what stands either side of it, as a document is read (`web-documents.ts`). */
async function pieceOf(
  path: string,
  from: number,
  file: string,
): Promise<Read | 'moved' | 'not text' | 'long line'> {
  const handle = await opened(path)
  try {
    const { size, mtimeMs, ino } = await fileIn(handle)
    const which = `${ino}.${size}.${Math.trunc(mtimeMs)}`
    if (file !== '' && file !== which) return 'moved'
    const start = Math.min(from, size)
    const first = Math.max(0, start - DOCUMENT_ASIDE)
    const length = Math.min(size, start + DOCUMENT_PIECE + DOCUMENT_ASIDE) - first
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await handle.read(buffer, 0, length, first)
    const bytes = buffer.subarray(0, bytesRead)
    if (bytes.includes(0)) return 'not text'
    const mine = bytes.subarray(start - first)
    const last = start + mine.length >= size && mine.length <= DOCUMENT_PIECE
    const room = mine.subarray(
      0,
      last ? mine.length : mine.subarray(0, DOCUMENT_PIECE).lastIndexOf(0x0a) + 1,
    )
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
