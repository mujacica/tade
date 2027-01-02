import { lstat, realpath } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import {
  type AskedDocument,
  type EventInput,
  isBelow,
  TaskId,
  taskDocumentsDir,
  taskFolder,
} from '@tade/core'
import { readExecutiveSummary } from './document-summary.ts'
import { producedDetail } from './tasks.ts'

// Which document a question is about, where its asker only wrote where it is:
// found as it is asked, so its Inbox item opens it in one press rather than
// drawing a path. On 2 Jan 2027 a mock was asked about before its task had
// finished, so no line in the journal had named it, and the person got the path
// to type out by hand.
//
// Only ever a file inside that task's own documents folder, whatever the words
// say: an agent's words choose which of its documents, never another place.

/**
 * The document of `task`'s its words name — by where it is, or the one it was
 * made to write by its name alone — while it is there. With no task, the task is the one the words
 * name. Null for none; one that is there and could not be looked at throws, which is not none.
 */
export async function askedDocument(
  home: string,
  asker: string | null,
  words: string,
): Promise<AskedDocument | null> {
  // A question of nobody's task is about whichever task's its words say where it is.
  const task = asker ?? taskNamed(words)
  if (!task) return null
  const folder = taskDocumentsDir(home, task)
  const made = await producedDetail(home, task)
  const names = namedIn(words, task)
  if (made.produces && words.includes(basename(made.produces))) names.push(made.produces)
  for (const name of names) {
    const path = name === made.produces ? name : join(folder, name)
    if (!isBelow(path, folder) || !(await isOwnFile(folder, path))) continue
    const read = await readExecutiveSummary(home, task, path)
    const title = read.ok ? read.title : null
    return { task, path, ...(title ? { title } : {}) }
  }
  return null
}

/**
 * `askedDocument` for a question about to be written down. A look that failed is said in the
 * journal and the question goes out without its document: it is never what stops it being asked.
 */
export async function documentAsked(
  log: { append(input: EventInput): Promise<unknown> },
  home: string,
  asker: string | null,
  words: string,
): Promise<AskedDocument | null> {
  try {
    return await askedDocument(home, asker, words)
  } catch (cause) {
    const why = cause instanceof Error ? cause.message : String(cause)
    await log.append({
      type: 'warning',
      ...(asker ? { task: asker } : {}),
      detail: { message: `Could not look for the document a question names: ${why}` },
    })
    return null
  }
}

/** The task whose documents folder some words name a file in, or null: a name no task has is none. */
function taskNamed(words: string): string | null {
  const at = /\/projects\/([^\s/]+)\/documents\/([^\s/]+)\//.exec(words.replaceAll('\\', '/'))
  return at ? (TaskId.safeParse(`${at[1]}/${at[2]}`).data ?? null) : null
}

/** What some words name in a task's documents folder, each by its name there. */
function namedIn(words: string, task: string): string[] {
  const at = `/documents/${taskFolder(task)}/`
  return words
    .replaceAll('\\', '/')
    .split(at)
    .slice(1)
    .map((rest) => (/^[^\s"'`()<>]+/.exec(rest)?.[0] ?? '').replace(/[.,;:!?\]*_]+$/, ''))
    .filter((name) => name !== '' && !name.split('/').some((part) => part.startsWith('.')))
}

/** What the disk says of a path that is nowhere: words can name anything. */
const NOT_THERE = new Set(['ENOENT', 'ENOTDIR', 'ENAMETOOLONG'])

/** A plain file in the folder itself, and no link in its way out of it. */
async function isOwnFile(folder: string, path: string): Promise<boolean> {
  try {
    if (!(await lstat(path)).isFile() || (await lstat(folder)).isSymbolicLink()) return false
    const [root, real] = await Promise.all([realpath(folder), realpath(dirname(path))])
    return real === root || isBelow(real, root)
  } catch (cause) {
    if (NOT_THERE.has((cause as NodeJS.ErrnoException).code ?? '')) return false
    throw cause
  }
}
