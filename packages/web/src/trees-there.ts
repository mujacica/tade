import { MACHINE_NAMED } from '@tade/core'
import { isTreeKind, NOTHING, type TreeKind, treeWanted } from './trees.ts'
import type { WebWorkThere, WorkThereWhy } from './work-there.ts'
import { WORK_THERE_WHYS } from './work-there.ts'

// The same of another machine's projects (`trees.ts`), read there over the link
// this machine holds as its owner, by the route a page there uses: that machine
// finds the tree, bounds what it reads and cleans it. `work-there.ts`'s rules,
// every one — only a machine this one links to, only for a person's device,
// nothing kept and nothing there changed. Running a check, overruling one and
// merging are not here: they are done there.

/** How many characters of an answer are passed on: a page of long conversations. */
const MOST = 4 * 1024 * 1024
const AT_ONCE = 8

export class TreesThere {
  private going = 0

  /** The answer as JSON, or null for an ask that is not one. */
  async read(
    kind: string,
    machine: string,
    query: URLSearchParams,
    there: WebWorkThere | undefined,
    signal: AbortSignal,
  ): Promise<string | null> {
    if (!isTreeKind(kind) || !MACHINE_NAMED.test(machine)) return null
    const wanted = treeWanted(kind, query)
    if (wanted === null) return null
    const no = (why: string) => JSON.stringify(NOTHING[kind](why))
    if (there === undefined) return no(WORK_THERE_WHYS['not linked'])
    if (this.going >= AT_ONCE) return no('busy')
    this.going += 1
    try {
      const says = new URLSearchParams()
      for (const [name, value] of Object.entries(wanted)) {
        if (value !== null && value !== '') says.set(name, `${value}`)
      }
      const got = await there.read(machine, `/api/tree/${kind}?${says}`, signal)
      if (typeof got === 'string') return no(WORK_THERE_WHYS[got as WorkThereWhy])
      if (got.status === 404) return no(WORK_THERE_WHYS.older)
      const body = isRecord(got.body) ? { ...SINCE[kind], ...got.body } : got.body
      if (got.status !== 200 || !sameShape(NOTHING[kind](null), body, kind)) return no('unread')
      const json = JSON.stringify(body)
      return json.length > MOST ? no('unread') : json
    } finally {
      this.going -= 1
    }
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Which of a kind's parts may be null, and which is a list of what. */
const NULLABLE = new Set(['tree', 'commit', 'review', 'next', 'before', 'bytes', 'remarks', 'why'])
/** What a kind did not always have, as a machine with an older Tade is read: nobody looked. */
const SINCE: Partial<Record<TreeKind, object>> = {
  review: { saying: NOTHING.review(null).saying, remarks: null, older: false },
}
const RECORDS = new Set(['running', 'overruled', 'read'])

/** Whether it has every part the page reads, each of the kind it reads it as. */
function sameShape(model: object, body: unknown, kind: TreeKind): body is Record<string, unknown> {
  if (!isRecord(body)) return false
  if (body.why !== null && typeof body.why !== 'string') return false
  return Object.entries(model).every(([name, value]) => {
    const got = body[name]
    if (got === null) return NULLABLE.has(name) || RECORDS.has(name)
    if (RECORDS.has(name) || name === 'tree' || name === 'commit' || name === 'review') {
      return isRecord(got)
    }
    if (name === 'next' || name === 'before' || name === 'bytes') return isCount(got)
    if (Array.isArray(value))
      return Array.isArray(got) && got.every((one) => isRow(one, kind, name))
    if (value === null) return typeof got === 'string'
    return typeof got === typeof value && (typeof got !== 'number' || isCount(got))
  })
}

const isCount = (value: unknown): boolean =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0

/** What every row of each list must have as words for a page to draw it. */
const ROWS: Record<string, readonly string[]> = {
  files: ['path', 'was', 'what'],
  commits: ['sha', 'subject', 'task', 'at'],
  checks: ['state'],
  reviews: ['title', 'url', 'state'],
  verdicts: ['by', 'kind'],
  threads: ['id', 'path'],
  remarks: ['id', 'by', 'at', 'body'],
  findings: ['key', 'asked', 'file', 'task', 'at'],
  entries: ['name', 'what'],
}

function isRow(value: unknown, kind: TreeKind, list: string): boolean {
  if (list === 'unread') return typeof value === 'string'
  if (!isRecord(value)) return false
  if (!(ROWS[list] ?? []).every((name) => typeof value[name] === 'string')) return false
  if (kind === 'checks' && list === 'checks') {
    return (
      ['id', 'title', 'run', 'log', 'skip', 'summary', 'by', 'at', 'since', 'commit'].every(
        (name) => typeof value[name] === 'string',
      ) && isStrings(value.failing)
    )
  }
  if (list === 'findings') return isAccount(value.account) && isSince(value.verdict, 'was')
  if (list === 'reviews') return typeof value.said === 'string'
  if (list === 'threads') {
    return (
      Array.isArray(value.comments) &&
      value.comments.every(
        (one) => isRecord(one) && typeof one.body === 'string' && typeof one.by === 'string',
      )
    )
  }
  return true
}

/** What its agent answered, or a verdict on it: none yet, or its words and when. */
const isSince = (value: unknown, word: string): boolean =>
  value === null ||
  (isRecord(value) && typeof value[word] === 'string' && typeof value.at === 'string')
const isAccount = (value: unknown): boolean =>
  isSince(value, 'did') && (value === null || (isRecord(value) && typeof value.said === 'string'))

const isStrings = (value: unknown): boolean =>
  Array.isArray(value) && value.every((one) => typeof one === 'string')
