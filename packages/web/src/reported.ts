import type { ChatRow, ProjectRow, Snapshot, TaskRow } from './protocol.ts'

// What this machine says of itself as a place on a Tade Server's rail (the
// Away spike's R2, "the Server as hub"): `@tade/protocol`'s `PlaceReport`,
// read off this machine's own projection (`Away.own`), so every word and every
// answer about a state is the one the window and the away page draw —
// `deriveState`'s reason, `markOf`'s mark, the verbs each row says may be
// asked and why not — and the server derives none of it.
//
// **The server draws this machine's tile from it, and nothing else**: a phone
// that chooses this laptop on the server's rail sees what this says, and acts
// on it with the revisions it carries (each row's `rev`, the projection's
// `rev`), which this machine's own table checks when the act comes back down.
//
// **This machine's words, and only the ones a tile needs**: no path, no lane's
// bytes, no transcript — a title, a reason, a verb's why, and the newest of
// the person's conversation with its orchestrator, the very lines its own page
// would draw. And what each agent waits on, so the person can answer it there:
// the approval with its command **as `commandOut` already let it out to a
// page** (the row's own, never the raw summary), and what it put up in its
// lane with its options. Pure, like the projection it reads.
//
// The shape is `PlaceReport`'s, said again here because this package does not
// import the protocol: the window hands one to the other, and the compiler
// holds the two to one shape where it does (`@tade/cli`'s `linked-servers.ts`).

/** The newest lines of the conversation a report carries: `@tade/protocol`'s `TALK_MOST`. */
const TALK_MOST = 20

/** The most of one line's words: `@tade/protocol`'s `TALK_WORDS`. */
const TALK_WORDS = 1_000

/** A verb's name as the table spells one: nothing else crosses as a press. */
const VERB = /^[a-z][a-z-]{0,39}$/

/** One agent here, as a report carries it. */
export interface HereAgent {
  task: string
  title: string | null
  mark: TaskRow['mark']
  reason: string
  movedAt: string | null
  rev: string | null
  queued: boolean
  parked: boolean
  can: string[]
  cannot: { verb: string; why: string }[]
  /** What it waits on to be allowed: `@tade/protocol`'s `ReportApproval`. */
  approval: HereApproval | null
  /** What it put up in its lane: `@tade/protocol`'s `ReportAsked`. */
  asked: HereAsked | null
}

/** What an agent here waits on to be allowed, as a report carries it. */
export interface HereApproval {
  id: string
  tool: string
  command: string | null
  notShown: number
}

/** What an agent here put up in its own lane, as a report carries it. */
export interface HereAsked {
  id: string
  kind: 'permission' | 'question' | 'plan'
  says: string
  questions: {
    ask: string
    header: string | null
    many: boolean
    options: { label: string; detail: string | null }[]
  }[]
  pressable: boolean
  why: string | null
}

/** The most of a command a report shows: `@tade/protocol`'s `COMMAND_WORDS`. */
const COMMAND_WORDS = 2_000

/** The most questions and options: `@tade/protocol`'s `ASKS_MOST`. */
const ASKS_MOST = { questions: 8, options: 9 }

/** One project here, and the agents of it a report lists. */
export interface HereProject {
  name: string
  title: string | null
  rev: string | null
  can: string[]
  cannot: { verb: string; why: string }[]
  agents: HereAgent[]
  agentsMore: number
}

/** What this machine reports of itself: `@tade/protocol`'s `PlaceReport`. */
export interface HereReport {
  name: string
  rev: number | null
  inbox: number | null
  projects: HereProject[]
  projectsMore: number
  talk: { who: 'person' | 'tade'; text: string; cut: number; at: string }[]
  talkMore: number
}

const cut = (text: string, most: number): string =>
  text.length <= most ? text : text.slice(0, most)

function verbs(can: readonly { verb: string }[]): string[] {
  return can
    .map((one) => one.verb)
    .filter((verb) => VERB.test(verb))
    .slice(0, 64)
}

function refusals(cannot: readonly { verb: string; why: string }[]) {
  return cannot
    .filter((one) => VERB.test(one.verb))
    .slice(0, 64)
    .map((one) => ({ verb: one.verb, why: cut(one.why, 300) }))
}

/**
 * Whether a task is on this machine's tile: what is working, waiting on you,
 * failed, idle, queued or set aside — the window's rule for another machine's
 * agents (`listedThere`). Its history is this machine's own page's.
 */
export function listedHere(task: Pick<TaskRow, 'state' | 'mark' | 'parked'>): boolean {
  if (task.state === 'queued' || task.parked) return true
  return (
    task.mark === 'parked' ||
    task.mark === 'working' ||
    task.mark === 'needs-you' ||
    task.mark === 'failed' ||
    task.mark === 'idle'
  )
}

/**
 * The approval a row says it waits on, as a page is sent it: the command is
 * `commandOut`'s already, and what does not fit is counted in `notShown` — so
 * a command cut here is never one the server's desk may allow.
 */
function approvalOf(approval: TaskRow['approval']): HereApproval | null {
  if (approval === null || approval.id === '') return null
  const command = approval.command
  const text = command === null ? null : cut(command.text, COMMAND_WORDS)
  return {
    id: cut(approval.id, 200),
    tool: cut(approval.tool, 80),
    command: text,
    notShown:
      command === null ? 0 : command.notShown + Math.max(0, command.text.length - COMMAND_WORDS),
  }
}

/** What a row says its agent put up in its lane, as a report carries it. */
function askedOf(inLane: TaskRow['inLane']): HereAsked | null {
  if (inLane === undefined || inLane.id === '') return null
  const questions = inLane.questions.slice(0, ASKS_MOST.questions)
  return {
    id: cut(inLane.id, 200),
    kind: inLane.kind,
    says: cut(inLane.says, 600),
    questions: questions.map((one) => ({
      ask: cut(one.ask, 600),
      header: one.header === null ? null : cut(one.header, 80),
      many: one.many,
      options: one.options.slice(0, ASKS_MOST.options).map((option) => ({
        label: cut(option.label, 200),
        detail: option.detail === null ? null : cut(option.detail, 300),
      })),
    })),
    // What was cut could not be picked from here: said so rather than offered.
    pressable:
      inLane.pressable &&
      inLane.questions.length <= ASKS_MOST.questions &&
      inLane.questions.every((one) => one.options.length <= ASKS_MOST.options),
    why: inLane.why === null ? null : cut(inLane.why, 300),
  }
}

function agentOf(task: TaskRow): HereAgent {
  return {
    task: cut(task.id, 300),
    title: task.title === null ? null : cut(task.title.words, 300),
    mark: task.mark,
    reason: cut(task.reason, 600),
    movedAt: task.movedAt,
    rev: task.rev === '' ? null : cut(task.rev, 64),
    queued: task.state === 'queued',
    parked: task.parked,
    can: verbs(task.can),
    cannot: refusals(task.cannot),
    approval: approvalOf(task.approval),
    asked: askedOf(task.inLane),
  }
}

function projectOf(project: ProjectRow, tasks: readonly TaskRow[]): HereProject {
  const agents = tasks.filter((task) => task.project === project.name && listedHere(task))
  return {
    name: cut(project.name, 200),
    title: project.title === null ? null : cut(project.title.words, 300),
    rev: project.rev === '' ? null : cut(project.rev, 64),
    can: verbs(project.can),
    cannot: refusals(project.cannot),
    agents: agents.map(agentOf),
    agentsMore: 0,
  }
}

/** One line of the person's conversation with this machine's orchestrator, as a tile draws it. */
function lineOf(row: ChatRow): HereReport['talk'][number] | null {
  // Theirs, and its answers in its own words: never a tool's line, a routing or a suggestion.
  const who =
    row.kind === 'asked' ? 'person' : row.kind === 'reply' || row.kind === 'own' ? 'tade' : null
  const words = row.text?.words ?? ''
  if (who === null || words.trim() === '' || row.streaming) return null
  const text = cut(words, TALK_WORDS)
  return { who, text, cut: words.length - text.length + (row.text?.more ? 1 : 0), at: row.at }
}

/**
 * The Inbox's count for a tile: what asks and what failed, by the marks the
 * rows carry — the rule every tile on every rail is counted by
 * (`@tade/web`'s `inboxThere`), so two tiles are never counted by two rules.
 */
export function inboxOf(tasks: readonly Pick<TaskRow, 'mark'>[]): number {
  let n = 0
  for (const task of tasks) if (task.mark === 'needs-you' || task.mark === 'failed') n++
  return n
}

/** What this machine says of itself, out of its own whole projection. */
export function hereReport(snapshot: Snapshot, name: string): HereReport {
  const open = snapshot.projects.filter((project) => project.open)
  const lines = snapshot.chat.map(lineOf).filter((one) => one !== null)
  const talk = lines.slice(-TALK_MOST)
  return {
    name: cut(name.trim() === '' ? 'this Tade' : name, 80),
    rev: snapshot.fresh.rev,
    inbox: inboxOf(snapshot.tasks),
    projects: open.map((project) => projectOf(project, snapshot.tasks)),
    projectsMore: 0,
    talk,
    talkMore: lines.length - talk.length,
  }
}
