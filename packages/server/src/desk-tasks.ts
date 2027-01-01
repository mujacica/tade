import { addressedBy, findingAbout } from '@tade/core/addresses'

// A task's own page on the desk (design §8.3, §8.4): `<origin>/desk/tasks/<project>/<task>`,
// the desk opened on that task's agent's conversation. A boxed commit names it
// as `Tade-Session:` (`server-github.ts`); the desk serves its page there and
// its script reads the task back out of the address the same way (`desk.js`).

/** Where a task's own page on the desk begins. */
const TASK_PAGE = '/desk/tasks/'

/**
 * A task's page on the desk served at `origin` — `<origin>/desk/tasks/<project>/<task>`,
 * each part of its id encoded — which opens that task's agent's conversation, and
 * which a boxed commit's `Tade-Session:` names (design §8.3, `server-github.ts`).
 */
export function taskOnDesk(origin: string, task: string): string {
  return `${origin.replace(/\/+$/, '')}${TASK_PAGE}${task.split('/').map(encodeURIComponent).join('/')}`
}

/**
 * The task a desk path names (`taskOnDesk`'s, as a browser asks for it), or null
 * where it names none: a project and a task, no part empty, `.` or `..`, and
 * no part that decodes to a slash and so would name another task.
 */
export function taskOfDeskPath(path: string): string | null {
  if (!path.startsWith(TASK_PAGE)) return null
  const parts = path.slice(TASK_PAGE.length).split('/')
  if (parts.length < 2) return null
  let decoded: string[]
  try {
    decoded = parts.map(decodeURIComponent)
  } catch (err) {
    // An address that is not percent-encoded names no task; anything else is ours.
    if (err instanceof URIError) return null
    throw err
  }
  if (decoded.some((part) => part === '' || part === '.' || part === '..' || /[/\\\0]/.test(part)))
    return null
  return decoded.join('/')
}

/** A place's id on the rail, as `@tade/web`'s `PLACE_ID` and the desk's `MACHINE_ID` spell one. */
const PLACE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

/**
 * Where an address (`@tade/core`'s `addresses.ts`, roam P1) leads on the desk,
 * or null where the path is not one: a task, a document or a finding about a
 * task to that task's page (`taskOnDesk`), an Inbox item to the Inbox, a
 * finding about a whole project to that project's screen. With `m` — a
 * linked laptop's id, which a link a laptop handed out names — to that
 * laptop on the rail, with its agent opened there (`a`, `rail-view.js`).
 *
 * **A document and a finding open their task, not themselves**: the desk reads
 * neither (it has no documents or findings screen), and a laptop's are on that
 * laptop, which the hub carries no reading of. The page they land on is the
 * task's, behind the desk's own sign-in, and nothing is read by the path here.
 */
export function deskOfAddress(path: string, machine: string | null): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(path)
  } catch (err) {
    if (err instanceof URIError) return null
    throw err
  }
  const of = addressedBy(decoded)
  if (of === null) return null
  const m = machine !== null && PLACE_ID.test(machine) && machine !== 'here' ? machine : null
  const desk = (asked: Record<string, string>): string => {
    const query = new URLSearchParams(asked)
    if (m !== null) query.set('m', m)
    const said = query.toString().replaceAll('%2F', '/')
    return said === '' ? '/' : `/?${said}`
  }
  if (of.kind === 'inbox') return desk({})
  if (of.kind === 'thread') return desk({ v: 'threads', at: of.key })
  const about = of.kind === 'finding' ? findingAbout(of.key) : { task: of.task, project: '' }
  if (about === null) return desk({})
  if (about.task === '') return desk({ v: 'project', name: about.project })
  return m === null ? taskOnDesk('', about.task) : desk({ a: about.task })
}

// The desk's history (`GET /v1/history`): the tasks the journal says are
// finished (`task_done`), newest first. Finished work is not drawn in a
// window's list of a linked server's work (`listedThere`), so this is where it
// is found again. Each is its newest `task_done` — the one `finishedFrom`
// keeps — and how it finished is said from the line's own `by` and `rule`,
// never worked out from anything else. Pure: lines in, a page out.

/** How many `task_done` lines one read of the journal takes, newest first. */
export const HISTORY_LINES = 20_000

/** How many finished tasks one answer carries at most. */
export const HISTORY_SHOWN = 500

/** One finished task, as the desk draws it. */
export interface FinishedTask {
  task: string
  project: string
  /** The second half of its id: what a person calls it. */
  name: string
  /** When the journal recorded it finished. */
  at: string
  /** Who finished it, as the line says: `agent`, `you`, `orchestrator`, `rule`, `device …`; null where it says none. */
  by: string | null
  /** The task's done rule, where its rule finished it. */
  rule: string | null
  /** How it finished, in words. */
  how: string
  /** The first line of what was done, as whoever finished it said; '' where nobody did. */
  summary: string
}

/** What the history is asked for: projects (none is all), and words a task's name holds. */
export interface HistoryAsk {
  only: readonly string[]
  find: string
  /** At most this many; `HISTORY_SHOWN` where unsaid. */
  limit?: number
}

export interface History {
  finished: FinishedTask[]
  /** Every project with finished work, by name: what the filter offers. */
  projects: string[]
  /** Finished tasks the filter and the words left out. */
  outside: number
  /** Finished tasks that matched past `limit`. */
  more: number
  /** The read stopped at `HISTORY_LINES`: anything older was not read, so counts are a floor. */
  partial: boolean
}

/** A `task_done` line as the history reads it: what the journal's own event carries. */
export interface DoneLine {
  task: string | null
  ts: string
  detail: Record<string, unknown>
}

/** The lines about a task in a project `sees` lets its reader see now: no other is listed to them. */
export function seenIn(lines: readonly DoneLine[], sees: (project: string) => boolean): DoneLine[] {
  return lines.filter((line) => {
    const slash = line.task?.indexOf('/') ?? -1
    return slash > 0 && sees(line.task!.slice(0, slash))
  })
}

/** How a task finished, in words, from its line's `by` and `rule`. */
export function howFinished(by: string | null, rule: string | null): string {
  if (by === 'agent') return 'its agent said so'
  if (by === 'you') return 'you marked it'
  if (by === 'orchestrator') return 'the orchestrator marked it'
  if (by === 'rule') return rule ? `its rule was met (${rule})` : 'its rule was met'
  if (by?.startsWith('device ')) return 'you marked it, from a device'
  return 'not said'
}

const firstLine = (words: string): string =>
  words
    .split('\n')
    .map((one) => one.trim())
    .find((one) => one !== '') ?? ''

/**
 * The finished tasks in `lines`, each once, at its newest `task_done`, inside
 * `ask`'s projects and with its words in its name (case aside), and what was
 * left out, counted.
 */
export function historyOf(
  lines: readonly DoneLine[],
  ask: HistoryAsk,
  read = HISTORY_LINES,
): History {
  // Each task at its newest line by time, whatever order the lines came in.
  const newest = new Map<string, FinishedTask>()
  for (const line of lines) {
    const task = line.task
    if (!task?.includes('/')) continue
    const kept = newest.get(task)
    if (kept !== undefined && kept.at >= line.ts) continue
    const by = typeof line.detail.by === 'string' ? line.detail.by : null
    const rule = typeof line.detail.rule === 'string' ? line.detail.rule : null
    newest.set(task, {
      task,
      project: task.slice(0, task.indexOf('/')),
      name: task.slice(task.indexOf('/') + 1),
      at: line.ts,
      by,
      rule,
      how: howFinished(by, rule),
      summary: typeof line.detail.summary === 'string' ? firstLine(line.detail.summary) : '',
    })
  }
  const all = [...newest.values()]
  // Newest first whatever order the lines came in; a tie keeps theirs.
  all.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
  const find = ask.find.trim().toLowerCase()
  const matched = all.filter(
    (one) =>
      (ask.only.length === 0 || ask.only.includes(one.project)) &&
      (find === '' || one.name.toLowerCase().includes(find)),
  )
  const limit = Math.max(0, ask.limit ?? HISTORY_SHOWN)
  return {
    finished: matched.slice(0, limit),
    projects: [...new Set(all.map((one) => one.project))].sort(),
    outside: all.length - matched.length,
    more: Math.max(0, matched.length - limit),
    partial: lines.length >= read,
  }
}

/** What `GET /v1/history`'s address asks: `?p=a,b` projects, `?q=` words, `?n=` how many. */
export function historyAskOf(query: URLSearchParams): HistoryAsk {
  const only = (query.get('p') ?? '')
    .split(',')
    .map((one) => one.trim())
    .filter((one, at, all) => one !== '' && all.indexOf(one) === at)
  const n = Number.parseInt(query.get('n') ?? '', 10)
  return {
    only,
    find: (query.get('q') ?? '').slice(0, 200),
    limit: Number.isFinite(n) && n > 0 ? Math.min(n, HISTORY_SHOWN) : HISTORY_SHOWN,
  }
}
