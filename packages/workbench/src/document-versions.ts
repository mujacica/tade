import { createHash, randomUUID } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import { copyFile, lstat, mkdir, readdir, realpath, rm, utimes } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import {
  type Compactable,
  type Config,
  type EventInput,
  isBelow,
  taskDir,
  taskDocumentsDir,
} from '@tade/core'
import { rename } from '@tade/core/rename'
import { producedDetail } from './tasks.ts'

// The versions of a document: a copy of it at each handoff.
//
// An agent writes its document over itself, so without one nobody can read what
// they answered last time, or see what an answer changed. A copy is made when
// the document is handed over (`document_ready`) and when its task finishes
// (`task_done`), and never while it is only being written.
//
// **Where**: `.versions/<its name>/<number>-<when>-<what>` in the task's own documents
// folder, so a project's folder, a backup and a deletion take them along. The
// dot keeps them out of every list of files beside a document (`looseIn`,
// `listDocuments`) and out of an agent's `ls`. **The files are the record of
// which there are**; the handoff's line only names its copy (`version`), which
// is what says why one was made.
//
// A copy is a clone where the disk can make one, so a film handed over three
// times takes its room once. Handed over again unchanged, it is the same copy.

/** The folder in a task's documents folder that its copies are in. */
export const VERSIONS_FOLDER = '.versions'

/**
 * What a copy is called: its number, when it was made, and the start of its contents' hash. The
 * number is in the name, so deleting the oldest never renames the rest.
 */
const COPY = /^(\d{1,9})-(\d{13})-[0-9a-f]{12}$/

/** What is kept of them, as the config says it. */
export type VersionsKept = Pick<Config['documents'], 'versions' | 'keep_versions'>

export interface DocumentVersion {
  id: string
  /** Which one it is, the first handed over being 1. */
  n: number
  path: string
  /** When it was handed over. */
  at: number
  bytes: number
  /** When the document itself was last written then: what tells it from the file there is now. */
  written: number
}

/** Where a document's copies are: by its name in its folder, the same wherever it was kept before. */
export function versionsFolder(home: string, task: string, path: string): string | null {
  for (const folder of [taskDocumentsDir(home, task), taskDir(home, task)]) {
    const name = relative(folder, path)
    if (name === '' || isAbsolute(name) || name.split(sep).includes('..')) continue
    return join(taskDocumentsDir(home, task), VERSIONS_FOLDER, name)
  }
  return null
}

/** The copies there are of one, newest first; none where it was never handed over. */
export async function versionsOf(
  home: string,
  task: string,
  path: string,
): Promise<DocumentVersion[]> {
  const folder = versionsFolder(home, task, path)
  if (folder === null || !(await isInside(home, task, folder))) return []
  const out: DocumentVersion[] = []
  for (const one of await readdir(folder, { withFileTypes: true })) {
    const [, n, at] = COPY.exec(one.name) ?? []
    if (at === undefined || !one.isFile()) continue
    const file = join(folder, one.name)
    const is = await lstat(file).catch(ifGone)
    if (is)
      out.push({
        id: one.name,
        n: Number(n),
        path: file,
        at: Number(at),
        bytes: is.size,
        written: is.mtimeMs,
      })
  }
  return out.sort((a, b) => b.n - a.n)
}

/**
 * Keep a copy of a document as it is now, and say which it is. Null where none
 * is kept: turned off, or what is there is a link and not a file.
 */
export async function keepVersion(
  home: string,
  task: string,
  path: string,
  kept: VersionsKept,
  now = Date.now(),
): Promise<string | null> {
  const folder = versionsFolder(home, task, path)
  if (!kept.versions || folder === null) return null
  const is = await lstat(path)
  if (!is.isFile()) return null
  await mkdir(folder, { recursive: true })
  if (!(await isInside(home, task, folder)))
    throw new Error(`${folder} leads out of the documents folder`)
  // Copied first and read after: what it is called is said of the copy, whatever is written meanwhile.
  const made = join(folder, `.${randomUUID()}`)
  try {
    await copyFile(path, made, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL)
    await utimes(made, is.atimeMs / 1000, is.mtimeMs / 1000)
    const what = (await hashOf(made)).slice(0, 12)
    const had = await versionsOf(home, task, path)
    if (had[0]?.id.endsWith(`-${what}`)) {
      // Written again with the same words: the same version, told from the file by its new time.
      await utimes(had[0].path, is.atimeMs / 1000, is.mtimeMs / 1000)
      return had[0].id
    }
    const id = `${(had[0]?.n ?? 0) + 1}-${String(Math.trunc(now)).padStart(13, '0')}-${what}`
    await rename(made, join(folder, id))
    if (kept.keep_versions > 0)
      for (const old of had.slice(kept.keep_versions - 1)) await rm(old.path, { force: true })
    return id
  } finally {
    await rm(made, { force: true })
  }
}

/** What handing one over needs beside the home. */
export interface HandingOver {
  home: string
  log: { append(input: EventInput): Promise<unknown> }
}

/**
 * What a handoff's line says of the document (`producedDetail`), with the copy
 * that was made of it. A copy that could not be made is a warning and never
 * stops the handoff: the document is there to read all the same.
 */
export async function handedOver(
  deps: HandingOver,
  task: string | null,
  kept: VersionsKept = { versions: true, keep_versions: 0 },
): Promise<Awaited<ReturnType<typeof producedDetail>> & { version?: string }> {
  const made = await producedDetail(deps.home, task)
  if (!task || !made.produces || made.missing) return made
  try {
    const version = await keepVersion(deps.home, task, made.produces, kept)
    return version === null ? made : { ...made, version }
  } catch (cause) {
    await deps.log.append({
      type: 'warning',
      task,
      detail: { message: `no version of ${made.produces} was kept: ${String(cause)}` },
    })
    return made
  }
}

/** How many copies, and their size. */
export interface VersionsTally {
  count: number
  bytes: number
}

const tallyOf = (all: readonly DocumentVersion[]): VersionsTally => ({
  count: all.length,
  bytes: all.reduce((sum, one) => sum + one.bytes, 0),
})

/** Delete every copy of one, and say how many went. */
export async function dropVersions(
  home: string,
  task: string,
  path: string,
): Promise<VersionsTally> {
  const gone = tallyOf(await versionsOf(home, task, path))
  const folder = versionsFolder(home, task, path)
  if (folder !== null && (await isInside(home, task, folder)))
    await rm(folder, { recursive: true, force: true })
  return gone
}

/** What a cleanup would take, each with the copies that go with it. */
export async function withVersions(
  home: string,
  taken: readonly Compactable[],
): Promise<Compactable[]> {
  return Promise.all(
    taken.map(async (one) => {
      const versions = tallyOf(await versionsOf(home, one.document.task, one.document.path))
      return versions.count === 0 ? one : { ...one, versions }
    }),
  )
}

/** Whether a folder is there and, every link in its way followed, still in its task's documents. */
async function isInside(home: string, task: string, folder: string): Promise<boolean> {
  const [root, real] = await Promise.all([
    realpath(taskDocumentsDir(home, task)).catch(ifGone),
    realpath(folder).catch(ifGone),
  ])
  return !!root && !!real && isBelow(real, root)
}

async function hashOf(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const part of createReadStream(path)) hash.update(part as Buffer)
  return hash.digest('hex')
}

function ifGone(err: NodeJS.ErrnoException): null {
  if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null
  throw err
}
