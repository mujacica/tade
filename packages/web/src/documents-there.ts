import { MACHINE_NAMED } from '@tade/core'
import {
  type DocumentsKind,
  documentsWanted,
  noDocument,
  noDocuments,
  noPicture,
} from './documents.ts'
import type { WebWorkThere, WorkThereWhy } from './work-there.ts'
import { WORK_THERE_WHYS } from './work-there.ts'

// The documents of another machine's work, read there over the link this
// machine holds as its owner, by the routes a page there uses: that machine
// finds the file, bounds it and cleans it. `work-there.ts`'s rules, every one —
// only a machine this one links to, only for a person's device, nothing kept
// and nothing there changed. Deciding about one is not here: it is done there.

/** How many characters of an answer are passed on: a whole picture, in base64. */
const MOST = 4 * 1024 * 1024
const AT_ONCE = 8

const PATHS: Record<DocumentsKind, string> = {
  list: '/api/documents',
  piece: '/api/document/read',
  picture: '/api/document/picture',
}
const NONE: Record<DocumentsKind, (why: string) => object> = {
  list: noDocuments,
  piece: noDocument,
  picture: noPicture,
}

export class DocumentsThere {
  private going = 0

  /** The answer as JSON, or null for an ask that is not one. */
  async read(
    kind: DocumentsKind,
    machine: string,
    query: URLSearchParams,
    there: WebWorkThere | undefined,
    signal: AbortSignal,
  ): Promise<string | null> {
    const wanted = documentsWanted(kind, query)
    if (wanted === null || !MACHINE_NAMED.test(machine)) return null
    const no = (why: string) => JSON.stringify(NONE[kind](why))
    if (there === undefined) return no(WORK_THERE_WHYS['not linked'])
    if (this.going >= AT_ONCE) return no('busy')
    this.going += 1
    try {
      const says = new URLSearchParams()
      for (const [name, value] of Object.entries(wanted)) says.set(name, `${value}`)
      const got = await there.read(machine, `${PATHS[kind]}?${says}`, signal)
      if (typeof got === 'string') return no(WORK_THERE_WHYS[got as WorkThereWhy])
      if (got.status === 404) return no(WORK_THERE_WHYS.older)
      if (got.status !== 200 || !isAnswer(kind, got.body)) return no('unread')
      const json = JSON.stringify(got.body)
      return json.length > MOST ? no('unread') : json
    } finally {
      this.going -= 1
    }
  }
}

/** Whether it has the shape of what was asked for: everything the page reads is there. */
function isAnswer(kind: DocumentsKind, body: unknown): boolean {
  if (!isRecord(body)) return false
  if (body.why !== null && typeof body.why !== 'string') return false
  if (kind === 'list') {
    return Array.isArray(body.documents) && body.documents.every(isRow) && isCount(body.all)
  }
  if (kind === 'picture') {
    // Nothing but a picture's own kinds and base64 is ever put in a page's address for one.
    return (
      typeof body.type === 'string' &&
      /^(?:image\/(?:png|jpeg|gif|webp))?$/.test(body.type) &&
      typeof body.data === 'string' &&
      /^[A-Za-z0-9+/=]*$/.test(body.data)
    )
  }
  return (
    typeof body.words === 'string' &&
    typeof body.file === 'string' &&
    isCount(body.from) &&
    isCount(body.bytes) &&
    (body.next === null || isCount(body.next)) &&
    (body.row === null || isRow(body.row))
  )
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isCount = (value: unknown): boolean => typeof value === 'number' && value >= 0
const isSaid = (value: unknown): boolean =>
  value === null || (isRecord(value) && typeof value.words === 'string')

function isRow(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.task === 'string' &&
    typeof value.name === 'string' &&
    typeof value.at === 'string' &&
    typeof value.state === 'string' &&
    typeof value.rev === 'string' &&
    Array.isArray(value.followed) &&
    isSaid(value.asked) &&
    isSaid(value.summary) &&
    (value.decided === null ||
      (isRecord(value.decided) &&
        typeof value.decided.by === 'string' &&
        isSaid(value.decided.words)))
  )
}
