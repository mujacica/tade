import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ROUTES, routeFor } from './routes.ts'
import { SHARED } from './shared.ts'

/** Every path answered with a document: the Desk's, pairing's and a reader's. */
const PAGES = [...ROUTES, ...SHARED]

// The browser's files: read into a map once, served from it for ever after.
//
// **There is no path arithmetic here, and that is the point.** The map is built
// by walking `src/assets/` at startup and keying each file by its served path;
// a request is a **lookup in that map**, so a request for
// `/assets/../../config.yaml` does not reach a filesystem call that has to
// refuse it — it reaches a `Map.get` that returns nothing. A traversal is not
// refused, it is unrepresentable.
//
// Read once rather than per request for the other half of the same reason: the
// window draws four times a second on one thread, and a route that reads a file
// is a route that can make it stop.
//
// **What is in the folder is the whole away view**: the shell, the design
// tokens, the screens' stylesheet, and the modules that draw them. Nothing in
// any of them reads or draws a projection of its own — every value on the page
// arrives from a route that needs a session — which is what makes serving all
// of it to anybody who can reach the port a safe thing to do.
//
// The rules, each held by `test/assets.test.ts`:
//
// - **No `.ts` file, ever.** `stage.ts` renames `.ts` to `.js` when it builds
//   the published tarball, so a `.ts` asset would be served under one name here
//   and another after publishing — a bug that appears only on somebody else's
//   machine.
// - **Every `src=` and `href=` resolves** to a file that is actually here.
// - **The string `innerHTML` appears nowhere**, nor `eval`, nor an inline
//   `<script>` or `style=`: the content policy has no `unsafe-inline`, so a
//   page that needed one would simply not work, and the test says so before a
//   browser does.
// - **No third-party file.** `pnpm notices` is generated from the lockfile and
//   cannot see a committed `.js`, so a vendored library would make the notices
//   file quietly untrue. The one there is, the PDF reader, is in `vendor/` with
//   its licence beside it, and is served from there (`VENDORED`).

/**
 * The one file in the folder that is **not** served as a file.
 *
 * It is read with everything else — one `readdir`, one set of etags, and the
 * shell's version is a hash over them — and it is answered at `/sw.js` with
 * that version in front of it (`installable.ts`). Named here rather than
 * there because it is a fact about this folder, and because the arrow between
 * the two files has to point one way: the thing that reads the folder may not
 * ask the thing that versions it what is in the folder.
 */
export const WORKER_FILE = 'sw.js'

/** Where it is served, which is the root, because that is its scope. */
export const WORKER_PATH = '/sw.js'

/** One file, ready to serve. */
export interface Asset {
  path: string
  bytes: Buffer
  type: string
  /** Strong, over the bytes. A weak one would make 304 a guess. */
  etag: string
}

/** Where the files are, relative to this file. */
export function assetsDir(): string {
  return folderIn(import.meta.url)
}

/**
 * The `assets/` folder beside a module, as a **path** and not as a URL's
 * pathname.
 *
 * Its own function so the conversion can be tested with a URL this machine
 * does not have, and `fileURLToPath` rather than `.pathname` because a URL
 * percent-encodes: installed under `~/Library/Application Support/…` or any
 * other folder with a space in it, `.pathname` hands back `…Application%20Sup…`
 * and every `readdir` of it misses. What made that worth a named function is
 * how it failed — `walk` answers a folder it cannot read with no files, so the
 * map came back empty, every page and every file was a `404`, and nothing
 * anywhere said why. It is the one bug in this package that appears only on
 * somebody else's machine, which is the same reason `.ts` is banned in
 * `assets/`.
 */
export function folderIn(url: string): string {
  return fileURLToPath(new URL('assets/', url))
}

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
  '.ico': 'image/vnd.microsoft.icon',
}

/**
 * The type for a file, or null for a kind of file this does not serve.
 *
 * An allow-list, so a file somebody drops in the folder is served as what it is
 * or not served at all. `application/octet-stream` as a fallback would be a
 * way of serving anything, which is the shape this is avoiding.
 */
export function typeOf(path: string): string | null {
  return TYPES[extname(path).toLowerCase()] ?? null
}

/**
 * A script or a sheet as it is sent: without the lines that are only a comment,
 * and without the indent. A third of what a phone would fetch is why the code is
 * as it is. The lines keep their numbers, so an error names the line it is on.
 *
 * Read by lines and not by the language, so one rule about what is written there:
 * no text over several lines that starts a line with a space or a comment's mark.
 * `test/lean.test.ts` reads each file both ways and holds them the same program.
 */
export function lean(text: string): string {
  let within = false
  return text
    .split('\n')
    .map((line) => {
      const said = line.trim()
      if (within) {
        within = !said.endsWith('*/')
        return ''
      }
      if (said.startsWith('//')) return ''
      if (said.startsWith('/*')) {
        within = !said.endsWith('*/')
        return ''
      }
      return said
    })
    .join('\n')
}

/**
 * The PDF reader (`vendor/pdfjs`), by the path each file is served at. Fetched the first time
 * somebody opens a PDF (`next/doc-pdf.js`), so no part of what is kept on a phone (`shellOf`).
 */
export const VENDORED: Readonly<Record<string, string>> = {
  'vendor/pdf.min.mjs': 'pdfjs/pdf.min.mjs',
  'vendor/pdf.worker.min.mjs': 'pdfjs/pdf.worker.min.mjs',
}

const LEAN = /\.(?:js|css)$/

/** Every file under `assets/`, keyed by the path it is served at, as it is sent. */
export async function readAssets(dir = assetsDir()): Promise<Map<string, Asset>> {
  const names = (await walk(dir)).filter((name) => typeOf(name) !== null)
  // **All of them at once.** One after another is several turns of a busy
  // thread for each file in turn: 139 files were 5 to 6 s on a hub.
  const read = await Promise.all(names.map((name) => readFile(join(dir, name))))
  const out = new Map<string, Asset>()
  for (const [n, name] of names.entries()) {
    const type = typeOf(name)
    const held = read[n]
    if (type === null || held === undefined) continue
    const bytes = LEAN.test(name) ? Buffer.from(lean(held.toString('utf8')), 'utf8') : held
    out.set(name, { path: name, bytes, type, etag: etagOf(bytes) })
  }
  if (dir === assetsDir())
    for (const [name, at] of Object.entries(VENDORED)) {
      const bytes = await readFile(fileURLToPath(new URL(`../vendor/${at}`, import.meta.url)))
      out.set(name, { path: name, bytes, type: TYPES['.js'] ?? '', etag: etagOf(bytes) })
    }
  return out
}

async function walk(dir: string, prefix = ''): Promise<string[]> {
  const out: string[] = []
  try {
    for (const entry of await readdir(join(dir, prefix), { withFileTypes: true })) {
      const at = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      if (entry.isDirectory()) out.push(...(await walk(dir, at)))
      else if (entry.isFile()) out.push(at)
    }
  } catch {
    // A folder that is not there is a folder with no files in it. The one
    // caller reads this once at startup and the test that every `src=`
    // resolves is what turns a missing folder into a failure somebody sees.
    return []
  }
  return out
}

/** A strong `ETag` over the bytes. Quoted, as the header wants it. */
export function etagOf(bytes: Buffer): string {
  return `"${createHash('sha256').update(bytes).digest('base64url').slice(0, 27)}"`
}

/**
 * The asset a request path is for, or null.
 *
 * **Which path is which document** is asked of the route table rather than
 * listed again here: two lists of the same thing is a link that `404`s on the
 * day somebody adds one to only one of them. Everything else under `/assets/` is looked up by the rest of its path —
 * a lookup, not a join.
 *
 * A document path carries a project or a task name in it and **nothing here
 * reads one**: the answer is the same bytes whatever the name was, so a deep
 * link to a project that is not there is not a way of finding out that it is
 * not there.
 */
export function assetFor(path: string, assets: ReadonlyMap<string, Asset>): Asset | null {
  const route = routeFor('GET', path, PAGES)?.route
  if (route?.page !== undefined) return assets.get(route.page) ?? null
  if (!path.startsWith('/assets/')) return null
  const name = path.slice('/assets/'.length)
  // **The worker is in the map and is not a file.** It is read with everything
  // else — one `readdir`, one set of etags, and the version is a hash over
  // them — and it is served at `/sw.js` with its version pasted in front of
  // it. A worker's URL decides its scope, so one fetched here would have the
  // scope `/assets/` and could never control the page; and the source without
  // its prelude caches nothing while looking exactly like the real thing. Two
  // ways to register the same script, one of them silently useless, is not a
  // thing to leave lying in the folder.
  if (name === WORKER_FILE) return null
  return assets.get(name) ?? null
}

/**
 * Whether a request's `If-None-Match` already has this version.
 *
 * Handles the list form and `*`, because a browser may send either and a
 * comparison against the whole header would answer "no" to a cache that was
 * perfectly up to date — a page that revalidates and always re-downloads,
 * which looks like nothing at all going wrong.
 */
export function matchesEtag(header: string | null, etag: string): boolean {
  if (header === null) return false
  if (header.trim() === '*') return true
  return header
    .split(',')
    .map((one) => one.trim().replace(/^W\//, ''))
    .includes(etag)
}
