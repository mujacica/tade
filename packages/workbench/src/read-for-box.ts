import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { documentsDir, taskDir } from '@tade/core'

// What an agent in a box reads of Tade's home: its task's own folder — its
// context file and attachments — and its project's documents, where what the
// other tasks wrote up is kept.
//
// Its prompt names both by their paths here (`composeAgentPrompt`), and its
// box sees none of them: a box is shown the folders its node made for it and
// nothing else (`SandboxSpec.shared`), and its node may not be on this machine
// at all. So a phase whose context said "the design is at …" sent its agent
// to a file it could not open, and it stopped and asked.
//
// A tool rather than a mount, because a mount is only possible where the node
// and the server share a disk; a call comes back here over the node's link
// as every tool of Tade's does (`answerAgentTool`), and reads what is here
// now rather than what was copied at its start. Read-only, and bounded to
// those two folders after links are followed, so a link in one cannot reach
// past it.

/** The tool's name, as its boxed agent's harness registers it from the tool list. */
export const READ_FOR_BOX = 'tade_read'

/** The most of a file one answer carries: under what one `called` frame holds (`CALLED_MOST`). */
export const READ_MOST = 40_000

/** The tool as a boxed agent's harness registers it (`ToolSpec`). */
export const READ_FOR_BOX_TOOL = {
  name: READ_FOR_BOX,
  label: 'Tade: read',
  description:
    "Read a file or list a folder of Tade's that your box cannot see: your task's context file and attachments, and the project's documents folder, at the paths you were given for them. Read-only, and only those. A long file comes in pieces: call again with the offset it says.",
  parameters: {
    type: 'object',
    properties: {
      path: {
        type: 'string',
        description: 'The absolute path, as you were given it.',
      },
      offset: {
        type: 'integer',
        minimum: 1,
        description: 'The line to start at, counting from 1. Leave it out to start at the top.',
      },
    },
    required: ['path'],
    additionalProperties: false,
  },
} as const

/** One boxed agent's call, as the node hands it on. */
export interface ReadCall {
  task: string
  input: Record<string, unknown>
}

/**
 * A file's text from `offset` on, as much as one answer carries and saying
 * where to go on from, or a folder's names — or a throw in words the agent
 * reads: no path, a path outside what it may read, or nothing there.
 */
export async function readForBox(home: string, call: ReadCall): Promise<string> {
  const asked = typeof call.input.path === 'string' ? call.input.path.trim() : ''
  if (!asked || !isAbsolute(asked))
    throw new Error('pass path: the absolute path you were given, as it was written')
  const offset =
    typeof call.input.offset === 'number' ? Math.max(1, Math.floor(call.input.offset)) : 1
  const project = call.task.split('/')[0] ?? ''
  const named = [taskDir(home, call.task), documentsDir(home, project)]
  // A folder not made yet holds nothing to read; any other failure to look is said.
  const roots = await Promise.all(
    named.map((dir) =>
      realpath(dir).catch((cause: NodeJS.ErrnoException) => {
        if (cause.code === 'ENOENT') return null
        throw new Error(`${dir} could not be looked in: ${cause.message}`)
      }),
    ),
  )
  const outside = new Error(
    `${asked} is not your task's folder or the project's documents, which are all this reads: anything else of yours is in your box`,
  )
  // By its name first, so whether something outside them exists is never said;
  // then where it really is, so a link inside them cannot reach past them.
  if (![...named, ...roots].some((root) => root !== null && within(root, asked))) throw outside
  const real = await realpath(asked).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === 'ENOENT') throw new Error(`nothing is at ${asked}`)
    throw new Error(`${asked} could not be read: ${cause.message}`)
  })
  if (!roots.some((root) => root !== null && within(root, real))) throw outside
  const found = await stat(real)
  if (!found.isDirectory() && !found.isFile())
    throw new Error(`${asked} is neither a file nor a folder, so there is nothing to read in it`)
  if (found.isDirectory()) {
    const entries = await readdir(real, { withFileTypes: true })
    const names = entries
      .map((one) => (one.isDirectory() ? `${one.name}/` : one.name))
      .sort((a, b) => a.localeCompare(b))
    return names.length > 0 ? names.join('\n') : `${asked} is empty`
  }
  const lines = (await readFile(real, 'utf8')).split('\n')
  if (offset > lines.length)
    throw new Error(`${asked} has ${lines.length} lines, so there is nothing from line ${offset}`)
  let text = ''
  let at = offset - 1
  for (; at < lines.length; at++) {
    const next = `${text}${at === offset - 1 ? '' : '\n'}${lines[at]}`
    if (next.length > READ_MOST && at > offset - 1) break
    text = next.length > READ_MOST ? next.slice(0, READ_MOST) : next
  }
  return at < lines.length
    ? `${text}\n\n[lines ${offset}–${at} of ${lines.length}: call again with offset ${at + 1} for the rest]`
    : text
}

/** Whether `path` is `root` or inside it, by the names alone. */
function within(root: string, path: string): boolean {
  const inside = relative(resolve(root), resolve(path))
  return inside === '' || (inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside))
}
