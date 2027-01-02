import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
  checkOpeningSummary,
  isBelow,
  type OpeningSummaryCheck,
  taskDir,
  taskDocumentsDir,
} from '@tade/core'

const HEAD_BYTES = 8192
// The document page's whole-HTML bound: styling and icon sprites can come before its opening.
const HTML_HEAD_BYTES = 2_000_000
const HTML = /\.html?$/i

/** Snapshot the opening summary at handoff, before the Inbox can offer an answer. */
export async function readExecutiveSummary(
  home: string,
  task: string,
  path: string,
): Promise<OpeningSummaryCheck> {
  const folder = [taskDocumentsDir(home, task), taskDir(home, task)].find((root) =>
    within(root, path),
  )
  if (!folder) {
    return {
      ok: false,
      problems: [
        'the document is outside its task folder, so Tade cannot read its opening ## Summary',
      ],
    }
  }
  const [root, parent] = await Promise.all([realpath(folder), realpath(dirname(path))])
  if (root !== parent && !within(root, parent)) {
    return {
      ok: false,
      problems: [
        'the document resolves outside its task folder, so Tade cannot read its opening ## Summary',
      ],
    }
  }
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await file.stat()
    if (!stat.isFile()) {
      return {
        ok: false,
        problems: [
          'the produced path is not a regular file, so Tade cannot read its opening ## Summary',
        ],
      }
    }
    const html = HTML.test(path)
    const head = Buffer.alloc(Math.min(stat.size, html ? HTML_HEAD_BYTES : HEAD_BYTES))
    const { bytesRead } = await file.read(head, 0, head.length, 0)
    return checkOpeningSummary(
      head.toString('utf8', 0, bytesRead),
      bytesRead === stat.size,
      html ? 'html' : 'markdown',
    )
  } finally {
    await file.close()
  }
}

function within(folder: string, path: string): boolean {
  return isBelow(path, folder)
}
