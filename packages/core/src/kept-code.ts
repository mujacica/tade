import {
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  writeSync,
} from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// The code a running Tade goes on with, as it was when it started.
//
// Run from its repository, Tade's own files change under it: agents commit there, and edit
// before they commit. What is loaded stays loaded, but every thread it starts, its status
// process and every `import()` it has not reached yet read the disk as it is by then. On
// 2 January 2027 a commit changed both halves of the journal's thread: the window held the old
// one, each read started the new one, and for twenty minutes what came back was no list
// ("events is not iterable").
//
// So its source is read once, as it starts, into one file in the temp folder that has no name
// any more, and the window, its threads and its status process load from that (`serveKept`).
// Reading 1,750 files took about 90 ms, and loading from it gave all of that back (M-series, Node
// 26). The file goes when the last process holding it does, however that ends.
//
// Not kept: `node_modules`, files read rather than imported, and programs started on their own
// (the agent host, a lane, `tade` itself), which run what is on disk. An installed Tade
// changes only by being installed again, so it keeps nothing.

/** Folders nothing running imports from. */
const SKIPPED = new Set(['node_modules', 'test', 'scripts', 'samples'])

/** Where `serveKept` finds its table in the file. */
interface Table {
  at: number
  length: number
}

/** What is kept: each file's place, and where each package's own names lead. */
interface Index {
  files: Record<string, [at: number, length: number]>
  packages: Record<string, { dir: string; exports: Record<string, string> }>
}

/** The descriptor a forked child finds the file at: after its streams and its channel. */
const CHILD_FD = 4

let kept: { fd: number; table: Table } | null = null
let trouble: string | null = null

/**
 * Keep this Tade's source and load from it from here on. Where it could not, `keptTrouble` says
 * why and Tade runs off the disk.
 */
export function keepOwnCode(url: string = import.meta.url): void {
  // The published package's modules end in `.js`: a `.ts` is the repository's.
  if (kept !== null || !url.endsWith('.ts')) return
  try {
    const fd = unnamed()
    const table = write(fd, fileURLToPath(new URL('../../', url)))
    serveKept(registerHooks, readSync, fd, table)
    kept = { fd, table }
  } catch (err) {
    trouble = `Tade could not keep a copy of its own code (${err instanceof Error ? err.message : String(err)}), so reload it after its code changes.`
  }
}

/** Why this Tade has no copy of its own code, in words to say once; null where nothing went wrong. */
export function keptTrouble(): string | null {
  return trouble
}

/** What a `Worker` is started with, so that it runs the code this process does. */
export function keptThread(): { execArgv?: string[] } {
  return kept === null ? {} : { execArgv: flags(kept.fd, kept.table) }
}

/** The same for a child made by `fork`: its flags, and what follows `ipc` in its `stdio`. */
export function keptChild(): { flags: string[]; stdio: number[] } {
  return kept === null
    ? { flags: [], stdio: [] }
    : { flags: flags(CHILD_FD, kept.table), stdio: [kept.fd] }
}

/** `serveKept`, run before anything else there is. In the flag itself: a file could have changed. */
function flags(fd: number, table: Table): string[] {
  const code = `import { registerHooks } from 'node:module'
import { readSync } from 'node:fs'
;(${serveKept.toString()})(registerHooks, readSync, ${fd}, ${JSON.stringify(table)})`
  return ['--import', `data:text/javascript,${encodeURIComponent(code)}`]
}

/** An open file with no name: nothing to clean up, and nothing anybody else can change. */
function unnamed(): number {
  const dir = mkdtempSync(join(tmpdir(), 'tade-code-'))
  try {
    return openSync(join(dir, 'kept'), 'wx+', 0o600)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Every module under `root`, one after another, and then the table of them. */
function write(fd: number, root: string): Table {
  const index: Index = { files: {}, packages: {} }
  let at = 0
  const put = (bytes: Buffer) => {
    for (let done = 0; done < bytes.length; )
      done += writeSync(fd, bytes, done, bytes.length - done, at + done)
    at += bytes.length
  }
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (!SKIPPED.has(entry.name)) walk(path)
      } else if (/\.(ts|m?js)$/.test(entry.name)) {
        const bytes = readFileSync(path)
        index.files[pathToFileURL(path).href] = [at, bytes.length]
        put(bytes)
      } else if (entry.name === 'package.json') {
        const { name, exports } = JSON.parse(readFileSync(path, 'utf8'))
        if (name && exports)
          index.packages[name] = { dir: pathToFileURL(join(dir, '/')).href, exports }
      }
    }
  }
  walk(root)
  const table = Buffer.from(JSON.stringify(index))
  const where = { at, length: table.length }
  put(table)
  return where
}

/**
 * Load what is kept from the file, and everything else as ever.
 *
 * **Its own text is what a thread runs** (`flags`), so it may name nothing outside itself.
 */
function serveKept(
  hooks: typeof registerHooks,
  read: typeof readSync,
  fd: number,
  table: Table,
): void {
  const bytesAt = (at: number, length: number) => {
    const bytes = Buffer.alloc(length)
    for (let done = 0; done < length; ) {
      const got = read(fd, bytes, done, length - done, at + done)
      if (got === 0) throw new Error('the copy of its own code Tade keeps ends too soon')
      done += got
    }
    return bytes
  }
  const index: Index = JSON.parse(bytesAt(table.at, table.length).toString('utf8'))
  const files = new Map(Object.entries(index.files))
  const packages = new Map(Object.entries(index.packages))
  const format = (url: string) => (url.endsWith('.ts') ? 'module-typescript' : 'module')
  const named = (name: string, from: string | undefined): string | null => {
    if (files.has(name)) return name
    if (from === undefined || !files.has(from)) return null
    if (name.startsWith('.')) return new URL(name, from).href
    const [, whole = '', rest = ''] = /^(@[^/]+\/[^/]+)(?:\/(.+))?$/.exec(name) ?? []
    const one = packages.get(whole)
    if (one === undefined) return null
    const to =
      one.exports[rest === '' ? '.' : `./${rest}`] ?? one.exports['./*']?.replaceAll('*', rest)
    return to === undefined ? null : new URL(to, one.dir).href
  }
  hooks({
    resolve(name, context, next) {
      const url = named(name, context.parentURL)
      return url !== null && files.has(url)
        ? { url, format: format(url), shortCircuit: true }
        : next(name, context)
    },
    load(url, context, next) {
      const place = files.get(url)
      return place === undefined
        ? next(url, context)
        : { format: format(url), source: bytesAt(...place), shortCircuit: true }
    },
  })
}
