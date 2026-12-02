import { MACHINE_NAMED } from '@tade/core'
import { noPiece, noWork, workTextWanted, workWanted } from './work.ts'
import { noFound, workFindWanted } from './work-find.ts'

// The words and work of an agent on another machine, for this machine's page.
//
// **Read there, over the link this machine holds as its owner**, by the same
// routes a page there uses (`work.ts`), so that machine finds it, bounds it and
// cleans it. Nothing is kept here and nothing there is changed.
//
// Only a machine this one links to: one that links here cannot be asked
// anything. And only a person's device asks: another machine's link is refused,
// or it would read through this machine what it was never linked to.
//
// What comes back is another machine's, so it is looked at before it is passed
// on: whether it is the answer that was asked for, and how big it is.

/** Why there is nothing, as the page is told. The other reasons are that machine's own. */
export const WORK_THERE_WHYS = {
  /** It links here, or is not linked at all. */
  'not linked': 'this machine cannot ask that one',
  down: 'that machine is not answering',
  /** An older Tade there. */
  older: 'the Tade on that machine does not send this yet',
} as const
export type WorkThereWhy = keyof typeof WORK_THERE_WHYS

/** The window's half: one read of another machine's, over a link this one holds. */
export interface WebWorkThere {
  /**
   * What that machine answers to a `GET` of `path`; a reason where it cannot be
   * asked. Never a throw: a machine that is not there is an answer.
   */
  read(
    machine: string,
    path: string,
    signal: AbortSignal,
  ): Promise<{ status: number; body: unknown } | WorkThereWhy>
}

/** How many characters of another machine's answer are passed on: two of its own pages. */
export const THERE_MOST = 2 * 1024 * 1024
/** How many reads of other machines go on at once. */
const THERE_AT_ONCE = 8

type Kind = 'page' | 'piece' | 'find'

const EMPTY: Readonly<Record<Kind, object>> = {
  page: noWork('unread'),
  piece: noPiece('unread'),
  find: noFound('unread'),
}

export class WorkThere {
  private going = 0

  /**
   * The answer as JSON, or null for an ask that is not one. `query` is read by
   * the same rule as an ask here, and what goes there is made again from it.
   */
  async read(
    kind: Kind,
    params: Readonly<Record<string, string>>,
    query: URLSearchParams,
    there: WebWorkThere | undefined,
    signal: AbortSignal,
  ): Promise<string | null> {
    const path = pathFor(kind, params, query)
    const machine = params.machine ?? ''
    if (path === null || !MACHINE_NAMED.test(machine)) return null
    if (there === undefined) return no(kind, 'not linked')
    if (this.going >= THERE_AT_ONCE) return no(kind, 'busy')
    this.going += 1
    try {
      const got = await there.read(machine, path, signal)
      if (typeof got === 'string') return no(kind, got)
      if (got.status === 404) return no(kind, 'older')
      if (got.status !== 200 || !isAnswer(kind, got.body)) return no(kind, 'unread')
      const json = JSON.stringify(got.body)
      return json.length > THERE_MOST ? no(kind, 'unread') : json
    } finally {
      this.going -= 1
    }
  }
}

const no = (kind: Kind, why: WorkThereWhy | 'busy' | 'unread') =>
  JSON.stringify({ ...EMPTY[kind], why })

/** The path to ask for there: every part of it read and written again. */
function pathFor(
  kind: Kind,
  params: Readonly<Record<string, string>>,
  query: URLSearchParams,
): string | null {
  const { project = '', task = '', n = '' } = params
  const at = `/api/agent/${encodeURIComponent(project)}/${encodeURIComponent(task)}/work`
  const path = (part: string, says: Record<string, string | number | null>) => {
    const out = new URLSearchParams()
    for (const [name, value] of Object.entries(says)) if (value !== null) out.set(name, `${value}`)
    const said = out.toString()
    return `${at}${part}${said === '' ? '' : `?${said}`}`
  }
  if (kind === 'page') {
    const wanted = workWanted(query)
    return wanted === null ? null : path('', { ...wanted })
  }
  if (kind === 'piece') {
    const wanted = workTextWanted(n, query)
    if (wanted === null) return null
    const { n: number, ...rest } = wanted
    return path(`/at/${number}`, { ...rest })
  }
  const wanted = workFindWanted(query)
  if (wanted === null) return null
  const { words, ...rest } = wanted
  return path('/find', { q: words.join(' '), ...rest })
}

/** Whether it has the shape of what was asked for: everything the page reads is there. */
function isAnswer(kind: Kind, body: unknown): boolean {
  if (typeof body !== 'object' || body === null) return false
  const said = body as Record<string, unknown>
  if (typeof said.v !== 'number') return false
  if (said.why !== null && typeof said.why !== 'string') return false
  if (kind === 'piece') return typeof said.words === 'string' && typeof said.more === 'number'
  if (typeof said.record !== 'string') return false
  if (kind === 'find') return isList(said.found, (one) => typeof one.said === 'string')
  return typeof said.next === 'number' && isList(said.events, isEvent)
}

const isList = (value: unknown, is: (one: Record<string, unknown>) => boolean): boolean =>
  Array.isArray(value) &&
  value.every((one) => typeof one === 'object' && one !== null && is(one as never))

/** An event of a kind this Tade draws, with what drawing one of it needs. */
function isEvent(one: Record<string, unknown>): boolean {
  if (typeof one.n !== 'number') return false
  const text = (value: unknown) =>
    typeof value === 'object' &&
    value !== null &&
    'words' in value &&
    typeof value.words === 'string'
  const orNone = (value: unknown) => value === null || text(value)
  switch (one.kind) {
    case 'sent':
      return text(one.text) && Array.isArray(one.images)
    case 'call':
      return typeof one.tool === 'string' && text(one.input)
    case 'helper':
      return orNone(one.about) && orNone(one.text)
    case 'todo':
      return isList(one.items, (item) => orNone(item.text))
    case 'question':
      return (
        orNone(one.plan) &&
        isList(
          one.asks,
          (ask) =>
            text(ask.ask) &&
            isList(ask.options, (option) => text(option.label) && orNone(option.about)),
        )
      )
    case 'answered':
      return text(one.text) && isList(one.answers, (said) => text(said.ask) && text(said.answer))
    case 'turn':
      return orNone(one.text)
    case 'reply':
    case 'thought':
    case 'result':
    case 'progress':
    case 'note':
      return text(one.text)
    default:
      // A kind a newer Tade there has: the page leaves out what it does not know.
      return true
  }
}
