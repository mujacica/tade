import { threadKind } from './threads.ts'
// An address for everything (roam P1): a task, a document, an Inbox item, a
// finding and a thread each have a path that opens it, the same on this machine's away view
// and on a Tade Server's desk —
//
//   /t/<project>/<task>   /d/<project>/<task>/<name>   /i/<inbox key>   /f/<finding key>
//   /c/<thread key>, a conversation in a channel, opened at its first unread line
//
// — so Copy link, a notification and the orchestrator's messages all hand out
// one shape. **A path names, it never decides**: what answers it is the page
// those listeners already serve, behind the doors they already have (no login
// on this machine's own door, the passkey elsewhere), and a name that is not
// there opens the page with nothing in it, the same bytes either way.
//
// Each part is percent-encoded, so a document under a folder, an Inbox key and
// a finding key — all of which may hold `/` and `:` — are one part of the path
// on the wire; a listener decodes the whole path before it reads it
// (`addressedBy`), which is unambiguous because a task is always two parts and
// the last thing named takes the rest.
//
// Pure: no `node:` import, so the window's drawing, the away view and the
// server all read it.

/** What an address names. */
export type Addressed =
  | { kind: 'task'; task: string }
  | { kind: 'document'; task: string; name: string }
  | { kind: 'inbox'; key: string }
  | { kind: 'finding'; key: string }
  | { kind: 'thread'; key: string }

/** The first part of each kind's path: one letter, because a link is read and pasted. */
export const ADDRESS_LETTERS = {
  task: 't',
  document: 'd',
  inbox: 'i',
  finding: 'f',
  thread: 'c',
} as const

/** A task's id, as a path: each of its two parts encoded. */
const taskPath = (task: string): string => task.split('/').map(encodeURIComponent).join('/')

/** The path an address is at, from `/`. */
export function addressPath(of: Addressed): string {
  switch (of.kind) {
    case 'task':
      return `/t/${taskPath(of.task)}`
    case 'document':
      return `/d/${taskPath(of.task)}/${encodeURIComponent(of.name)}`
    case 'inbox':
      return `/i/${encodeURIComponent(of.key)}`
    case 'finding':
      return `/f/${encodeURIComponent(of.key)}`
    case 'thread':
      return `/c/${encodeURIComponent(of.key)}`
  }
}

/**
 * The link somebody is handed: `base` (an origin, a trailing `/` or none) and
 * the path, and — where the place that holds it is not the one at `base` — the
 * machine it is on as `?m=`, as a Server's desk names a linked laptop.
 */
export function linkTo(base: string, of: Addressed, machine: string | null = null): string {
  const at = machine === null || machine === '' ? '' : `?m=${encodeURIComponent(machine)}`
  return `${base.replace(/\/+$/, '')}${addressPath(of)}${at}`
}

/** One part of a name that is a name: not empty, not `.` or `..`, nothing a path would read. */
const part = (one: string): boolean =>
  one !== '' && one !== '.' && one !== '..' && !/[\\\0]/.test(one)

/**
 * What a path names, read after the listener decoded it (`pathOf`), or null
 * where it is not an address. A task is two parts; a document is a task and
 * the rest of the path, which may be under a folder; an Inbox key and a
 * finding key are the rest of the path whatever is in it.
 */
export function addressedBy(path: string): Addressed | null {
  const [empty, letter, ...rest] = path.split('/')
  if (empty !== '' || rest.length === 0) return null
  if (letter === 't' || letter === 'd') {
    const [project = '', name = '', ...more] = rest
    if (!part(project) || !part(name)) return null
    const task = `${project}/${name}`
    if (letter === 't') return more.length === 0 ? { kind: 'task', task } : null
    return more.length > 0 && more.every(part)
      ? { kind: 'document', task, name: more.join('/') }
      : null
  }
  const key = rest.join('/')
  if (key === '' || /[\0\r\n]/.test(key)) return null
  if (letter === 'i') return { kind: 'inbox', key }
  if (letter === 'f') return { kind: 'finding', key }
  if (letter === 'c') return threadKind(key) === null ? null : { kind: 'thread', key }
  return null
}

/**
 * Whose a finding is, out of its key (`<change>:<question>@<mark>`, the
 * judge's `findingKey`): the project, and the task where the change is one
 * task's — `project/task` — or `''` where it is a project's checkout
 * (`project:branch`). Null where the key is not one.
 */
export function findingAbout(key: string): { project: string; task: string } | null {
  const at = key.lastIndexOf(':')
  if (at <= 0) return null
  const unit = key.slice(0, at)
  const colon = unit.indexOf(':')
  if (colon > 0) return { project: unit.slice(0, colon), task: '' }
  const [project = '', name = '', ...more] = unit.split('/')
  if (!part(project) || !part(name) || more.length > 0) return null
  return { project, task: unit }
}

/**
 * The address of something that waits on the person (`Waiting`): a document's
 * is the document's own, named as its task's documents name it (`nameOf`),
 * because its key carries a path on this machine's disk, which no link may;
 * everything else is the Inbox item, by its key.
 */
export function waitingAddressed(
  item: { key: string; kind: string; task: string | null },
  nameOf: (task: string, path: string) => string,
): Addressed {
  if (item.kind === 'document' && item.task !== null) {
    const prefix = `doc:${item.task}:`
    const path = item.key.startsWith(prefix) ? item.key.slice(prefix.length) : ''
    const name = path === '' ? '' : nameOf(item.task, path)
    if (name !== '') return { kind: 'document', task: item.task, name }
    return { kind: 'task', task: item.task }
  }
  return { kind: 'inbox', key: item.key }
}
