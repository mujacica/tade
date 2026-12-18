// The server desk's Records, put in words out of what `GET /v1/records` and
// `/v1/records/chain` answer (`desk-records.ts`): the audit's filters and the
// address of a page of it, when and who each line says, the chain, Keeping,
// and an export as the file a browser saves.
//
// **Nothing here decides what happened or who may do what.** Each line is the
// server's (`whatOf`, `audit.ts`), with who did it already named by the
// server; whether somebody may be erased is the server's sentence
// (`erasable`). This only says those in the words of a row.
//
// Pure: no DOM, no clock, no import (`test/desk-records.test.ts`). Whatever
// needs the time now is handed it.

/** The audit's filters, in the order the chips are drawn: the server's `AUDIT_KINDS`, and everything. */
export const RECORD_KINDS = [
  ['all', 'Everything'],
  ['people', 'People'],
  ['grants', 'Grants'],
  ['intake', 'Intake'],
  ['devices', 'Devices'],
  ['settings', 'Settings'],
  ['nodes', 'Nodes'],
  ['refused', 'Refused'],
]

/** The days Keeping offers on its segment, and what each is called. */
export const KEEP_CHOICES = [
  [30, '30 d'],
  [90, '90 d'],
  [365, '1 y'],
]

/** The address of a page of the audit: one kind, or everything, before a line's number where asked. */
export function recordsPath(kind, before) {
  const query = new URLSearchParams()
  if (kind && kind !== 'all') query.set('kind', kind)
  if (before !== null && before !== undefined) query.set('before', String(before))
  const asked = query.toString()
  return asked === '' ? '/v1/records' : `/v1/records?${asked}`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAY_MS = 24 * 60 * 60_000
const two = (n) => String(n).padStart(2, '0')

/**
 * When a line was written, as the audit's first column says it, in this
 * browser's own day: `09:51` today, `yest.` yesterday, `2 Dec` this year and
 * `2 Dec 2025` before. The moment itself where it is none.
 */
export function whenSaid(at, now) {
  const when = new Date(at)
  if (Number.isNaN(when.getTime())) return String(at ?? '')
  const today = new Date(now)
  const sameDay = (a, b) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  if (sameDay(when, today)) return `${two(when.getHours())}:${two(when.getMinutes())}`
  if (sameDay(when, new Date(now - DAY_MS))) return 'yest.'
  const day = `${when.getDate()} ${MONTHS[when.getMonth()]}`
  return when.getFullYear() === today.getFullYear() ? day : `${day} ${when.getFullYear()}`
}

/**
 * Who a line says did it: `You`, a person by name, or what the line says
 * caused it — the server itself, an integration, a node.
 */
export function whoSaid(line) {
  if (line.yours) return 'You'
  const actor = String(line.actor ?? '')
  if (line.who !== actor) return line.who
  if (actor === 'system' || actor === '') return 'server'
  if (actor.startsWith('integration:')) return `intake · ${actor.slice('integration:'.length)}`
  if (actor.startsWith('node:')) return `node ${actor.slice('node:'.length)}`
  return actor
}

/** What a line says happened, and about whom where it was about somebody else and does not say so already. */
export const whatSaid = (line) =>
  line.whom && !line.what.startsWith(line.whom) ? `${line.whom} · ${line.what}` : line.what

/** The chain as its pill says it; null while it is being walked. */
export function chainSaid(chain) {
  if (chain === null || chain === undefined) return null
  if (chain.why) return { word: 'Chain not walked', tone: 'fail', line: chain.why }
  const segments = `${chain.segments} ${chain.segments === 1 ? 'segment' : 'segments'}`
  if (chain.intact) return { word: `Chain intact · ${segments}`, tone: 'done', line: null }
  const first = chain.wrong[0]
  return {
    word: `Chain broken · ${chain.wrong.length} of ${segments}`,
    tone: 'fail',
    line: first ? `Segment ${first.segment}: ${first.why}` : null,
  }
}

/** Keeping in a line: how long a finished task's words stay, and that the audit stays. */
export function keepSaid(keeping) {
  if (keeping.days === null) return `Not read · ${keeping.fallback} unless the setting says`
  return `Deleted ${keeping.days} ${keeping.days === 1 ? 'day' : 'days'} after a task finishes · the audit is kept`
}

/** The newest sweep that let anything go, in a line; null where none has. */
export function sweptSaid(swept, now) {
  if (swept === null || swept === undefined) return null
  const tasks = `${swept.tasks} finished ${swept.tasks === 1 ? 'task’s' : 'tasks’'} words`
  const when = whenSaid(swept.at, now)
  const said = when === 'yest.' ? 'yesterday' : when.includes(':') ? `at ${when}` : `on ${when}`
  return `Last let go of ${tasks} ${said}, kept ${swept.days} days`
}

/** The segment pressed for Keeping: its days where one of the choices is them, none otherwise. */
export const keepPressed = (keeping) =>
  KEEP_CHOICES.find(([days]) => days === keeping.days)?.[0] ?? null

/** Whom Erase may name: somebody taken off, whom the server says the signed-in person may erase. */
export const erasableOf = (people) => people.filter((one) => one.off && one.erase === null)

/** A person as a picker says them: their name and role, taken off where they are; a nameless owner as `owner`. */
export const personSaid = (person) =>
  `${person.name ? `${person.name} · ${person.role}` : person.role === 'owner' ? `owner (${person.id})` : `${person.id} · ${person.role}`}${person.off ? ' · taken off' : ''}`

/** Why Erase names nobody, in words. */
export function nobodySaid(records) {
  if (records.mode !== 'team') return 'A personal server has one user, its owner'
  return records.people.some((one) => one.off) ? 'Nobody you may erase' : 'Nobody taken off'
}

/** An export as the file a browser saves: its name and its text. */
export function exportFile(answer, now) {
  const day = new Date(now)
  const stamp = Number.isNaN(day.getTime())
    ? 'now'
    : `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`
  return {
    name: `tade-export-${answer.user}-${stamp}.json`,
    text: `${JSON.stringify(answer, null, 2)}\n`,
  }
}

/** A list of names as a sentence says them: `a`, `a and b`, `a, b and c`. */
const listed = (names) =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

/**
 * One row of Who may read what, in words (`knowledge-access.ts`'s rule): who,
 * which projects' notes and tasks, which repositories and whose GitHub rights
 * decide them, and the team's documents.
 */
export function readsSaid(row) {
  const who = row.name ?? (row.role === 'owner' ? 'owner' : row.id)
  if (row.all !== null)
    return {
      who,
      projects: 'Every project',
      repos: 'Every repository the server holds',
      documents: 'Yes',
      why: row.all,
    }
  const logins = row.github.map((login) => `GitHub · ${login}`)
  return {
    who,
    projects:
      row.projects.length === 0
        ? 'None'
        : row.not.length === 0
          ? 'Every project'
          : listed(row.projects),
    repos:
      logins.length === 0
        ? 'None: no GitHub account linked'
        : `What ${listed(logins)} may read on GitHub${row.not.length > 0 ? `, but not ${listed(row.not)}’s` : ''}`,
    documents: row.documents ? 'Yes, as everybody using the server' : 'No',
    why:
      row.not.length > 0
        ? `${listed(row.not)} ${row.not.length === 1 ? 'is' : 'are'} restricted, and ${who} is not named`
        : null,
  }
}
