import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createGunzip, createGzip } from 'node:zlib'
import { rename } from '@tade/core/rename'
import type { ArchivedConversation } from '@tade/harnesses-core'
import { Store } from './store-read.ts'

// Where a durable agent's conversation is.
//
// One file per task, under Tade's run folder and never inside a project: the Pi Durable store
// (`<key>.sqlite`, with SQLite's own `-wal` and `-shm` beside it), which is the conversation
// itself — every entry, every running step — written by the agent host and by nothing else.
// Everything Tade reads of it is read there, beside that writer (`store-read.ts`,
// `store-history.ts`): no copy is kept.
//
// An older Tade kept one, `<key>.jsonl`, written in a record format of its own. Nothing reads it
// now; it goes with its task like the rest (`forgetConversation`).
//
// A removed task's store is archived rather than deleted (`archiveConversation`): one consistent
// copy, gzipped, in `archive/` beside the stores, so what its agent said can still be read
// (`readableStore`). The disk sweep lets go of archives by age and total size (`archivedIn`).

/** The harness's name, as tasks, routes and the journal say it. */
export const DURABLE = 'durable'

/** The conversation a task's agent talks in, as this harness names it. */
export function conversationKey(task: string): string {
  return `durable-${createHash('sha1').update(task).digest('hex').slice(0, 16)}`
}

export function storePath(runDir: string, task: string): string {
  return join(runDir, DURABLE, `${conversationKey(task)}.sqlite`)
}

/** Where an older Tade kept its copy: read by nothing, and taken with the task. */
export function recordPath(runDir: string, task: string): string {
  return join(runDir, DURABLE, `${conversationKey(task)}.jsonl`)
}

/** A first instruction no host has taken yet (`Untold`): gone once one has. */
export function untoldPath(runDir: string, task: string): string {
  return join(runDir, DURABLE, `${conversationKey(task)}.untold.json`)
}

/** Every file of a task's conversation: the store and SQLite's own, an old copy, words not told. */
export function conversationFiles(runDir: string, task: string): string[] {
  const store = storePath(runDir, task)
  return [store, `${store}-wal`, `${store}-shm`, recordPath(runDir, task), untoldPath(runDir, task)]
}

/** Where a removed task's conversation is kept, compressed. */
export function archiveDir(runDir: string): string {
  return join(runDir, DURABLE, 'archive')
}

export function archivePath(runDir: string, task: string): string {
  return join(archiveDir(runDir), `${conversationKey(task)}.sqlite.gz`)
}

/**
 * Keep a task's conversation past its task: one consistent copy of its store (`VACUUM INTO`, so
 * whatever is still in its `-wal` is in it), gzipped into the archive, and then every file of it
 * taken away as `forgetConversation` does. Whether there was one to keep. A copy that could not be
 * made throws with the store left where it was: nothing is deleted that was not kept.
 */
export async function archiveConversation(runDir: string, task: string): Promise<boolean> {
  const store = storePath(runDir, task)
  if (!(await exists(store))) return forgetConversation(runDir, task)
  const to = archivePath(runDir, task)
  await mkdir(archiveDir(runDir), { recursive: true })
  const copy = `${to}.${process.pid}.copy`
  const part = `${to}.${process.pid}.part`
  try {
    const one = new Store(store)
    try {
      one.db.exec(`VACUUM INTO '${copy.replaceAll("'", "''")}'`)
    } finally {
      one.close()
    }
    await pipeline(createReadStream(copy), createGzip(), createWriteStream(part))
    await rename(part, to)
  } finally {
    await rm(copy, { force: true })
    await rm(part, { force: true })
  }
  return forgetConversation(runDir, task)
}

/** Where a conversation a task was started fresh from is kept: beside the archive of removed ones. */
export function asideDir(runDir: string): string {
  return join(archiveDir(runDir), 'aside')
}

/**
 * Set a task's conversation aside so its next start opens a new store (`setAside`): one
 * consistent copy (`VACUUM INTO`, so what is still in its `-wal` is in it) kept whole in
 * `archive/aside/`, named by its key and the moment, and then its store taken away. Never
 * deleted unkept: a copy that could not be made throws with the store left where it was. The
 * name it was kept as; null where there was no store.
 */
export async function setConversationAside(
  runDir: string,
  task: string,
  now = Date.now(),
): Promise<string | null> {
  const store = storePath(runDir, task)
  if (!(await exists(store))) return null
  await mkdir(asideDir(runDir), { recursive: true })
  const to = join(asideDir(runDir), `${conversationKey(task)}.${now}.sqlite`)
  const part = `${to}.${process.pid}.part`
  try {
    const one = new Store(store)
    try {
      one.db.exec(`VACUUM INTO '${part.replaceAll("'", "''")}'`)
    } finally {
      one.close()
    }
    await rename(part, to)
  } finally {
    await rm(part, { force: true })
  }
  await Promise.all(conversationFiles(runDir, task).map((path) => rm(path, { force: true })))
  return to
}

/** Where archives are kept decompressed while they are read: Tade's own, never the system's temp. */
export function openedDir(runDir: string): string {
  return join(archiveDir(runDir), 'open')
}

/**
 * The store a task's conversation can be read from: its own while there is one, else its archive
 * decompressed into `open/` beside it (kept while the archive is unchanged, so reading it again is
 * not decompressing it again). Every copy whose archive has gone or changed since is taken away
 * here, so the sweep letting go of an archive lets go of its copy at the next read. Null where
 * there is neither.
 */
export async function readableStore(runDir: string, task: string): Promise<string | null> {
  const store = storePath(runDir, task)
  if (await exists(store)) return store
  const archived = await stat(archivePath(runDir, task)).catch(missing)
  const dir = openedDir(runDir)
  const open =
    archived === null
      ? null
      : join(dir, `${conversationKey(task)}.${Math.round(archived.mtimeMs)}.sqlite`)
  await dropStaleOpened(runDir, open)
  if (open === null) return null
  if (await exists(open)) return open
  await mkdir(dir, { recursive: true })
  const part = `${open}.${process.pid}.part`
  try {
    await pipeline(
      createReadStream(archivePath(runDir, task)),
      createGunzip(),
      createWriteStream(part),
    )
    await rename(part, open)
  } finally {
    await rm(part, { force: true })
  }
  return open
}

/** Each decompressed copy but `keep` whose archive is gone or was written again since. */
async function dropStaleOpened(runDir: string, keep: string | null): Promise<void> {
  const dir = openedDir(runDir)
  const names = await readdir(dir).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return [] as string[]
    throw err
  })
  for (const name of names) {
    const path = join(dir, name)
    if (path === keep || name.endsWith('.part')) continue
    const [key, at] = name.split('.')
    const archived = await stat(join(archiveDir(runDir), `${key}.sqlite.gz`)).catch(missing)
    if (archived !== null && `${Math.round(archived.mtimeMs)}` === at) continue
    await rm(path, { force: true })
  }
}

/** Every archived conversation, by its key, with its size and when it was archived. */
export async function archivedIn(runDir: string): Promise<ArchivedConversation[]> {
  const dir = archiveDir(runDir)
  const names = await readdir(dir).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return [] as string[]
    throw err
  })
  const out: ArchivedConversation[] = []
  for (const name of names) {
    if (!name.endsWith('.sqlite.gz')) continue
    const there = await stat(join(dir, name)).catch(missing)
    if (there === null) continue
    out.push({
      key: name.slice(0, -'.sqlite.gz'.length),
      path: join(dir, name),
      bytes: there.size,
      at: there.mtimeMs,
    })
  }
  return out
}

function missing(err: NodeJS.ErrnoException): null {
  if (err.code === 'ENOENT') return null
  throw err
}

async function exists(path: string): Promise<boolean> {
  return (await stat(path).catch(missing)) !== null
}

/**
 * Take a task's conversation away with its task: Tade wrote all of it, so it is Tade's to take.
 * Whether there was one: its store.
 */
export async function forgetConversation(runDir: string, task: string): Promise<boolean> {
  const store = storePath(runDir, task)
  const had = await stat(store).then(
    () => true,
    (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return false
      throw err
    },
  )
  await Promise.all(conversationFiles(runDir, task).map((path) => rm(path, { force: true })))
  return had
}
