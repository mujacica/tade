import { readFile, writeFile } from 'node:fs/promises'
import { rename } from '@tade/core/rename'
import { parse as parseYaml, stringify } from 'yaml'

// What is being written to each task file, so two writes are not one.
//
// **A read-modify-write of a whole YAML file is not one operation**, and two
// of them in flight at once is the second one writing a document built from
// the world before the first — which loses a field with no conflict, no error
// and nothing in the journal saying so. The window is single-threaded and
// holds the home lock, so serialising here is enough to make the read and the
// write of one file one act.
//
// **What it is not**: a lock against another process. Nothing stops a second
// program from writing a task file, and nothing here pretends to — what makes
// that safe in practice is that the window is the lock holder, and what makes
// it *visible* is that a park says what state it expected and is refused when
// the file disagrees (`setParked`).
//
// Keyed by path and dropped as soon as nothing is queued on it, so the map is
// bounded by what is in flight rather than by how many tasks have ever been
// written.
const writing = new Map<string, Promise<unknown>>()

/** One thing at a time, per file. */
export function aloneOn<T>(path: string, work: () => Promise<T>): Promise<T> {
  const before = writing.get(path) ?? Promise.resolve()
  // `then(work, work)` so that one caller's failure is not every later
  // caller's: a queue that stopped at the first rejection would turn one bad
  // write into a task file nothing could change again.
  const mine = before.then(work, work)
  const held = mine.then(
    () => undefined,
    (error) => {
      // `mine` hands the rejection to its own caller; only the queue goes on here.
      void error
      return undefined
    },
  )
  writing.set(path, held)
  void held.then(() => {
    if (writing.get(path) === held) writing.delete(path)
  })
  return mine
}

/**
 * Write a task file whole: aside, then moved over it. Only writes are under
 * `aloneOn`, so a read can land in the middle of one — and a file read while
 * it was being rewritten in place read as empty, which is no task at all.
 */
export async function rewriteTaskFile(path: string, file: unknown): Promise<void> {
  const aside = `${path}.${process.pid}-${++rewrites}.tmp`
  await writeFile(aside, stringify(file))
  await rename(aside, path)
}
let rewrites = 0

export async function updateTaskFile(
  path: string,
  change: (file: Record<string, unknown>) => void,
): Promise<void> {
  await aloneOn(path, async () => {
    const file = (parseYaml(await readFile(path, 'utf8')) ?? {}) as Record<string, unknown>
    change(file)
    await rewriteTaskFile(path, file)
  })
}
