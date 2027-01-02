import { isBelow } from '@tade/core'
import { z } from 'zod'
import type { SaidPicture } from './handed.ts'

// A file the person's own device opens from a path it was shown (Amir, 22 Dec:
// "Yes show file paths. And make them clickable etc for the docs I can read").
//
// **The one route that takes a path**, and only where paths are shown at all
// (`pathsShown`, a local Tade's listener: every device on it is the person's
// own). What is asked is a path as the page was shown it (`~/x/y.md`, or
// absolute); what is read is decided by the window (`web-opened.ts`), which
// resolves every link first and answers only a file inside one of the places
// it says (`OpenRoot`): an open project's checkout, a task's worktree, or a
// project's documents in Tade's home. Anything else — a way out with `..`, a
// link that leads out, a key's file — is `refused`, and the page leaves the
// path as plain text where it can tell already (`sensitive`, `opensAt`).
//
// Pure: no `node:` import.

/** One place a path may be opened under, as the page is shown it. */
export interface OpenRoot {
  /** The path as the page sees it: `~/tade`, `~/.tade/projects`. */
  at: string
  /** Only `<project>/documents/…` under it: Tade's home holds keys too. */
  documents: boolean
}

/** What a page is told about opening files: where, and whether at all. */
export interface OpenRoots {
  roots: OpenRoot[]
}

/** Why there is nothing to show of a file, in the words a page says. */
export const OPENED_WHYS = {
  off: 'this Tade does not open files',
  refused: 'Away does not open that file',
  none: 'there is no such file',
  moved: 'it was written again',
  'not text': 'it is not text',
  'long line': 'one line of it is too long to read here',
  'too big': 'it is too big to send',
  unread: 'it could not be read',
} as const
export type OpenedWhy = keyof typeof OPENED_WHYS

/** One piece of a file, as `DocumentPiece` is one of a document. */
export interface OpenedPiece {
  /** The path as asked, so a page knows which answer it is. */
  path: string
  /** How to draw it. */
  kind: 'markdown' | 'text' | 'picture'
  /** A Tade document the journal knows of: the page opens it in its own view. */
  doc: { task: string; name: string } | null
  words: string
  from: number
  next: number | null
  bytes: number
  file: string
  why: OpenedWhy | null
  /** The language its lines were coloured as, where the machine coloured them. */
  language?: string | null
  /** Each of its lines' colours, one for one: `[from, to, kind, …]` (`@tade/protocol`'s `spans.ts`). */
  spans?: number[][]
}

export const noOpened = (path: string, why: OpenedWhy): OpenedPiece => ({
  path,
  kind: 'text',
  doc: null,
  words: '',
  from: 0,
  next: null,
  bytes: 0,
  file: '',
  why,
})

/** A path as a page may ask: no NUL, no backslash, `~/` or absolute, and bounded. */
const Asked = z
  .string()
  .min(2)
  .max(1_024)
  .refine((path) => !/[\\\0]/.test(path) && (path.startsWith('/') || path.startsWith('~/')))
const Whole = z.string().regex(/^\d{1,12}$/)

const PieceWanted = z.strictObject({
  path: Asked,
  from: Whole.default('0'),
  file: z.string().max(64).default(''),
})
const PictureWanted = z.strictObject({ path: Asked })

export interface OpenedWanted {
  piece: { path: string; from: number; file: string }
  picture: { path: string }
  page: { path: string }
}

/** What a request's query asks for, or null where it is not the shape of one. */
export function openedWanted<K extends keyof OpenedWanted>(
  kind: K,
  query: URLSearchParams,
): OpenedWanted[K] | null {
  const read = (kind === 'piece' ? PieceWanted : PictureWanted).safeParse(Object.fromEntries(query))
  if (!read.success) return null
  const { from, ...rest } = read.data as { from?: string }
  return (from === undefined ? rest : { ...rest, from: Number(from) }) as OpenedWanted[K]
}

/** The window's half. Reads only; refuses rather than throws. */
export interface WebOpened {
  roots(): OpenRoots
  piece(wanted: OpenedWanted['piece']): Promise<OpenedPiece>
  picture(wanted: OpenedWanted['picture']): Promise<SaidPicture | null>
  /** An HTML file whole, as it is drawn walled off; null where it is not one that opens. */
  page(wanted: OpenedWanted['page']): Promise<string | null>
}

/**
 * Names that are never opened, wherever they are: a key's file, an
 * environment, a credential store, git's own folder (a remote's address can
 * carry a token). Asked of every name on the way, before and after links are
 * followed. `assets/next/file-links.js` keeps a copy, held equal by a test.
 */
export const SENSITIVE: readonly RegExp[] = [
  /^\.env(\..*)?$/i,
  /\.env$/i,
  /^env$/i,
  /^\.(ssh|gnupg|aws|azure|kube|docker|git)$/i,
  /^\.(netrc|npmrc|pypirc|pgpass|git-credentials)$/i,
  /^id_[a-z0-9]+(\.pub)?$/i,
  /\.(pem|key|p12|pfx|jks|keystore|kdbx|asc|gpg)$/i,
  /^credentials?(\..*)?$/i,
  /^secrets?(\..*)?$/i,
  /^config\.yaml$/i,
]

/** Whether any name in a path is one never opened. */
export function sensitive(path: string): boolean {
  return path
    .split('/')
    .filter((one) => one !== '')
    .some((name) => SENSITIVE.some((rule) => rule.test(name)))
}

/** Words a picture is by its name, of the four kinds a page draws. */
export const isPictureName = (path: string): boolean => /\.(png|jpe?g|gif|webp)$/i.test(path)

/** Words read as markdown by their name. */
export const isMarkdownName = (path: string): boolean => /\.(md|markdown|mdx)$/i.test(path)

/**
 * The root a path is under, as the page was shown both, or null: inside it,
 * never climbing out with `..`, never a sensitive name, and under Tade's home
 * only a project's documents.
 */
export function opensAt(path: string, roots: readonly OpenRoot[]): OpenRoot | null {
  if (sensitive(path)) return null
  const names = path.split('/')
  if (names.some((one) => one === '..' || one === '.')) return null
  let best: OpenRoot | null = null
  for (const root of roots) {
    const at = root.at.replace(/\/+$/, '')
    if (!isBelow(path, at, 'posix') || path.length === at.length + 1) continue
    if (root.documents) {
      const rest = path.slice(at.length + 1).split('/')
      if (rest.length < 3 || rest[1] !== 'documents') continue
    }
    if (best === null || at.length > best.at.length) best = root
  }
  return best
}
