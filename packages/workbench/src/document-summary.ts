import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
  checkOpeningSummary,
  isBelow,
  isPage,
  type OpeningSummaryCheck,
  pageTitle,
  taskDir,
  taskDocumentsDir,
} from '@tade/core'

const HEAD_BYTES = 8192
// A page's title can come after its styling.
const PAGE_HEAD_BYTES = 2_000_000

/** An HTML page that may be handed over: it is opened, never quoted, so it needs no summary. */
type PageCheck = { ok: true; summary: null; title: string | null }

/**
 * Snapshot the opening summary at handoff, before the Inbox can offer an
 * answer: a Markdown document's, and of an HTML page its title alone.
 */
export async function readExecutiveSummary(
  home: string,
  task: string,
  path: string,
): Promise<OpeningSummaryCheck | PageCheck> {
  const folder = [taskDocumentsDir(home, task), taskDir(home, task)].find((root) =>
    within(root, path),
  )
  if (!folder) {
    return {
      ok: false,
      problems: ['the document is outside its task folder, so Tade cannot read it'],
    }
  }
  const [root, parent] = await Promise.all([realpath(folder), realpath(dirname(path))])
  if (root !== parent && !within(root, parent)) {
    return {
      ok: false,
      problems: ['the document resolves outside its task folder, so Tade cannot read it'],
    }
  }
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await file.stat()
    if (!stat.isFile()) {
      return {
        ok: false,
        problems: ['the produced path is not a regular file, so Tade cannot read it'],
      }
    }
    const page = isPage(path)
    const head = Buffer.alloc(Math.min(stat.size, page ? PAGE_HEAD_BYTES : HEAD_BYTES))
    const { bytesRead } = await file.read(head, 0, head.length, 0)
    const text = head.toString('utf8', 0, bytesRead)
    return page
      ? { ok: true, summary: null, title: pageTitle(text) }
      : checkOpeningSummary(text, bytesRead === stat.size)
  } finally {
    await file.close()
  }
}

function within(folder: string, path: string): boolean {
  return isBelow(path, folder)
}
