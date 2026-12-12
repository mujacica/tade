import { constants } from 'node:fs'
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { producesPath, producesProblem, taskDocumentsDir } from '@tade/core'
import { readTaskFile } from './tasks.ts'

// What an agent in a box writes into Tade's home: the one document its task
// produces, at the path its prompt names (`producesPath`), and nothing else.
//
// Its prompt told it to write there, and its box cannot see that folder: a
// file its own tools write at that path stays in the box, where nothing brings
// it back — only its branch comes out (`boxed.ts`). So every boxed planning,
// audit or research task finished with its document lost, and the "a document
// was handed over" notice and `tade_documents` looked where nothing was.
//
// A tool for the same reason reading is one (`read-for-box.ts`): a call comes
// back here over its node's link, wherever the node is. Bounded harder than
// reading — one path, the task's own document, and a size cap — because this
// one changes Tade's home: it never writes through a link, never makes a
// folder outside the task's documents folder, and never touches another
// task's document.

/** The tool's name, as its boxed agent's harness registers it from the tool list. */
export const WRITE_FOR_BOX = 'tade_write'

/** The most a document written this way may come to, in bytes. A write-up, not a dump. */
export const WRITE_MOST = 1_000_000

/** The tool as a boxed agent's harness registers it (`ToolSpec`). */
export const WRITE_FOR_BOX_TOOL = {
  name: WRITE_FOR_BOX,
  label: 'Tade: write the document',
  description:
    "Write the document your task produces at the path you were given for it, in Tade's own folder that your box cannot see. That one path only. Each call replaces the whole document, unless append is true, which adds to its end: a long document goes in pieces of a few tens of thousands of characters, the first replacing and the rest appended.",
  parameters: {
    type: 'object',
    properties: {
      path: {
        type: 'string',
        description: 'The absolute path you were given for the document, as it was written.',
      },
      content: { type: 'string', description: 'The text to write.' },
      append: {
        type: 'boolean',
        description: 'Add to the end of what is there rather than replacing it.',
      },
    },
    required: ['path', 'content'],
    additionalProperties: false,
  },
} as const

/** One boxed agent's call, as the node hands it on. */
export interface WriteCall {
  task: string
  input: Record<string, unknown>
}

/**
 * Write the task's own document and say how big it now is — or a throw in
 * words the agent reads: a task that produces nothing, any other path, a
 * document past `WRITE_MOST`, or a link where the document should be.
 */
export async function writeForBox(home: string, call: WriteCall): Promise<string> {
  const asked = typeof call.input.path === 'string' ? call.input.path.trim() : ''
  if (typeof call.input.content !== 'string')
    throw new Error('pass content: the text of the document')
  const content = call.input.content
  const append = call.input.append === true
  const named = (await readTaskFile(home, call.task))?.produces?.trim()
  // Checked again here: the task file is somebody's to hand-edit.
  if (!named || producesProblem(named))
    throw new Error(
      'this task names no document it produces, so there is nothing to write here: anything else of yours stays in your box',
    )
  const target = producesPath(home, call.task, named)
  if (!asked || !isAbsolute(asked) || resolve(asked) !== target)
    throw new Error(`this writes only your task's document, at ${target}, and nothing else`)
  const folder = taskDocumentsDir(home, call.task)
  await mkdir(dirname(target), { recursive: true })
  // Where the folders really are, so a link among them cannot carry the
  // document somewhere else.
  const [root, parent] = await Promise.all([realpath(folder), realpath(dirname(target))])
  if (!within(root, parent))
    throw new Error(
      `${dirname(target)} leads out of your task's documents folder, so it is not written`,
    )
  const before = await lstat(target).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === 'ENOENT') return null
    throw new Error(`${target} could not be looked at: ${cause.message}`)
  })
  if (before && !before.isFile())
    throw new Error(`${target} is not a plain file, so it is not written over`)
  const adding = Buffer.byteLength(content, 'utf8')
  const total = (append ? (before?.size ?? 0) : 0) + adding
  if (total > WRITE_MOST)
    throw new Error(
      `that would make the document ${total} bytes, and it may be at most ${WRITE_MOST}: say it shorter`,
    )
  if (append) {
    // O_NOFOLLOW: a link put there since it was looked at is refused, not followed.
    const file = await open(
      target,
      constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW,
      0o644,
    )
    try {
      await file.writeFile(content, 'utf8')
    } finally {
      await file.close()
    }
  } else {
    // Whole or not at all, so whoever reads it meanwhile never reads half.
    const part = `${target}.${process.pid}.${Date.now()}.part`
    const file = await open(
      part,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o644,
    )
    try {
      await file.writeFile(content, 'utf8')
    } finally {
      await file.close()
    }
    try {
      await rename(part, target)
    } catch (cause) {
      await rm(part, { force: true }).catch((also: unknown) => {
        throw new AggregateError(
          [cause, also],
          `${String(cause)}; and ${part} could not be taken away again (${String(also)})`,
        )
      })
      throw cause
    }
  }
  return `${append ? 'Added to' : 'Wrote'} ${target}: it is ${total} bytes now.`
}

/** Whether `path` is `root` or inside it, by the names alone. */
function within(root: string, path: string): boolean {
  const inside = relative(root, path)
  return inside === '' || (inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside))
}
