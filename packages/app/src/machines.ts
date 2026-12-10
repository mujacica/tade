import type { AgentMark, MachineState, MachineWay } from '@tade/core'
import {
  AGENT_MARKS,
  MACHINE_WAYS,
  machineStateOf,
  printable,
  printableLines,
} from '@tade/core/pure'
import type { Held } from '@tade/remotes-core'
import { whereYouWere } from './layout.ts'
import type { MachineDetail } from './machine-there.ts'
import type { AppState } from './model.ts'

// The other machines' projects, as the window draws them.
//
// A remote's Tade sends its away view's projection over the link
// (`Remotes.held`, `wire/remotes.ts`), and this is the one place that reads it
// for the window: a pure fold from what each link holds to the machines, their
// projects and their agents, in the shapes the top row, the side and the Spend
// page draw.
//
// **Everything in a projection was written on another machine**, and the link
// reads one for its shape and not field by field (`readSnapshot`): a task's
// title, its reason, a project's name — any of it can be anything, escape
// sequences included. So nothing here is handed on as it came. Every string is
// read as a string or not at all, reduced to text by core's one rule
// (`printable`), and bounded; every mark is one this Tade knows or `stopped`.
// The drawing never sees the projection itself, so a remote can never write
// into this machine's terminal. `test/machines.test.ts` holds a title full of
// escapes to that.
//
// **A remote that stopped answering is drawn from what it last said**, with
// when that was (`asOf`), never as nothing: an empty list reads as "nothing is
// running there" about a machine whose agents are working perfectly well.

/** How a machine's link stands, in the one word the window draws it by. */
export type MachineLink = 'linking' | 'live' | 'down' | 'ended'

/** One agent there, as its row is drawn here. */
export interface RemoteAgent {
  /** The remote's own id for it: what tells two rows apart, never drawn. */
  id: string
  name: string
  title: string | null
  /** The mark the remote drew beside it (its `markOf`), or `stopped` for one this Tade does not know. */
  mark: AgentMark
  /** What its project's tab counts it as: its mark, or queued work's own two. */
  counts: AgentMark | 'queued'
  /** It is queued work there, waiting to start. */
  queued: boolean
  /**
   * What queued work there is told when it starts, how many characters of it
   * were not sent, and what it waits for, each with why — where that machine
   * said (a linked server's `look`). Absent is not said, never told nothing.
   */
  told?: { words: string; cut: number; after: readonly { task: string; why: string }[] }
  /** `deriveState`'s clause, in the remote's words. */
  reason: string
  /** When it last moved, in **this** machine's clock. Null where the remote did not say. */
  movedAt: number | null
  /**
   * What an act on it must still find true there (the row's `rev`), echoed as
   * `was` and never read. Null where the remote sent none, which no act can
   * be made without.
   */
  rev: string | null
  /**
   * The approval it is held on: the harness's id for it, which an answer names,
   * the tool's name, and the command it asks to run as that machine sent it —
   * paths already shortened there (`commandOut`), with how many characters it
   * did not send. `command` is null where it sent none: an older Tade.
   */
  approval: {
    id: string
    tool: string
    command: { text: string; notShown: number } | null
  } | null
  /** Whether somebody set it aside there. */
  parked: boolean
  /** Its own agent's lane, in the remote's one word: running, stopped and kept, or none. */
  lane: 'running' | 'stopped' | 'none'
  /** The verbs that machine says may be asked of it now (its `can`); nothing else is offered. */
  can: readonly string[]
  /** The ones it says may not, each with its sentence why, as text (its `cannot`). */
  cannot: readonly { verb: string; why: string }[]
  /** The harness and the model its last run was on, as its row says; null where it did not. */
  harness?: string | null
  model?: string | null
  /** What this window asked of it and that machine has not said it did (`starting.ts`), in a word. */
  starting?: string
}

export interface RemoteProject {
  name: string
  title: string | null
  agents: readonly RemoteAgent[]
  /** Tasks the remote holds and did not send, inside its own budget: said, never dropped. */
  more: number
  /**
   * The outside watches it says it looks with there (`ProjectRow.watching`), as
   * tokens; null where its Tade does not say, which is not *none*.
   */
  watching: readonly string[] | null
  /**
   * What an act on the whole project must still find true there (its row's
   * `rev`), echoed as `was` and never read. Null where it sent none — an older
   * Tade — which no act on it can be made without.
   */
  rev: string | null
  /** The verbs that machine says may be asked of the whole project now (its `can`). */
  can: readonly string[]
  /** The ones it says may not, each with its sentence why, as text (its `cannot`). */
  cannot: readonly { verb: string; why: string }[]
  /**
   * Its own checkout's checks, as a linked server's look says them: what the
   * required ones add up to, whether a run is going, and each one as it last
   * ran. Absent where its machine sends none this way — any other Tade, or a
   * server that has not answered a look or could not read them — which is not
   * *none*.
   */
  checks?: ProjectChecks
}

/** A project's own checkout's checks there, as its machine said them (`RemoteProject.checks`). */
export interface ProjectChecks {
  rollup: 'pass' | 'fail' | 'unknown'
  running: boolean
  checks: readonly { id: string; required: boolean; state: string; at: number | null }[]
}

/**
 * What a machine's agents spent today by **its** clock, as its projection
 * adds up. Its orchestrator's own turns are not on any task there, so they
 * are not in it, and `partial` is a remote that held back some of its tasks.
 */
export interface MachineSpend {
  usd: number
  usdExact: number
  usdEstimated: number
  usdListed: number
  usdOnPlan: number
  tokens: number
  hasCost: boolean
  partial: boolean
}

export interface Machine {
  /** What it is called here: its `remotes.<name>`, which this machine's config gave it. */
  name: string
  link: MachineLink
  /** The revision of its projection what is held is of, which an act echoes. Null before one. */
  rev: number | null
  /** Why it is down or signed out, as text. Null while it is up. */
  said: string | null
  /** When what is held was last known to be current, in this machine's clock. Null before anything. */
  asOf: number | null
  /**
   * Since when it has said nothing though its link is up (`Held.busy`): its
   * Tade is running and too busy to answer, so what is drawn is as of then.
   * Null or absent while it is heard from.
   */
  busy?: number | null
  /** Whether it has ever said anything: rows to draw, link up or not. */
  heard: boolean
  projects: readonly RemoteProject[]
  spend: MachineSpend | null
  /**
   * Its conversation with its own orchestrator, as its projection carries it:
   * null where talking to it from another screen is off there, which is that
   * machine's `surfaces.web.orchestrator`, or before anything was heard.
   */
  talk: RemoteTalk | null
  /**
   * It said goodbye as it went — its Tade was closing — so it is down because
   * it closed, not lost without a word (`Held.bye`).
   */
  closed: boolean
  /**
   * The person's other machines as it has seen them (its projection's
   * `machines`): what the VPS knows of the Mac, of a second server, and of
   * this machine too. Read like everything it wrote; empty from an older Tade.
   */
  seen: readonly SeenThere[]
  /**
   * Everything else it said about itself and its work — findings, requests,
   * plans, warnings, check runs, documents, and what it is (`machine-there.ts`,
   * which folds it): kept, like the rest, as of when it was last heard.
   */
  detail: MachineDetail
}

/** One of the person's machines as another machine has seen it, as text. */
export interface SeenThere {
  name: string
  way: MachineWay
  state: MachineState
  /** Since when, in **this** machine's clock. Null where it did not say. */
  since: number | null
}

/** A machine that has said nothing beyond its projects, or nothing at all. */
export const NO_DETAIL: MachineDetail = {
  findings: [],
  settled: [],
  findingsMore: 0,
  requests: [],
  doors: [],
  plans: [],
  warnings: [],
  checks: [],
  produced: [],
  about: null,
  aboutSaid: null,
  records: null,
  recordsSaid: null,
  recordsLooking: false,
  cards: null,
  cardsSaid: null,
  connects: [],
}

/** One line of a machine's conversation with its orchestrator, as text. */
export interface RemoteLine {
  /** Its own place in that conversation: what tells two lines apart, never drawn. */
  id: string
  /** When, in **this** machine's clock. Null where it did not say. */
  at: number | null
  kind: (typeof KINDS)[number]
  /** Who asked: `you` there, or `device <id>`. Null for its own lines. */
  from: string | null
  /** The words, a line break kept where the remote had one. */
  text: string
  /** A tool's name: what this window draws of another machine's call, whatever that machine sent. */
  tool: string | null
  outcome: (typeof OUTCOMES)[number] | null
  streaming: boolean
  /**
   * The machine that machine says the line came from, where it folded it in
   * from another (`withThere`); null for its own. A name it chose, so never
   * drawn as anything but text, and never folded in again here.
   */
  there: string | null
  /** That machine read it back out of its record, so it may have been said on any machine. */
  read: boolean
  /** A tool's call id in the record, where that machine sent one. */
  call: string | null
  /** Its turn there has not begun, so nothing yet answers it; absent where it has. */
  waits?: boolean
  /** The key of the press that said it, where it carries one: only ever compared. */
  key?: string | null
}

/** A machine's conversation with its orchestrator, and whether a message may be sent to it now. */
export interface RemoteTalk {
  /** Oldest first. */
  lines: readonly RemoteLine[]
  /** What a message must still find true there (`chatRev`), echoed as `was` and never read. */
  rev: string | null
  /** A turn is in flight there. */
  busy: boolean
  /** Whose turn it is, as text; null for none. */
  whose: string | null
  /** That machine says this one may send it a message: it was granted `ask`. */
  mine: boolean
  /** Lines it has and did not send, inside its own budget. */
  more: number
}

/** Every machine the window draws: this one's name in a sentence, and the remotes in config order. */
export interface Machines {
  /** `this Mac`, `this machine`. */
  here: string
  remotes: readonly Machine[]
}

/** Where you are standing when it is on another machine: the remote, and its project there. */
export interface Place {
  machine: string
  project: string
  /** The agent there you are looking at, by its task id there, or none. */
  agent?: string
  /**
   * The terminal here that is that agent (`remotes/<machine>/<n>`), drawn in
   * the pane in place of its screen read over the link (`laneThere`).
   */
  lane?: string
  /**
   * Another of that agent's lanes in front of the pane — the shell its pane
   * has a tab for — by its id there, and the terminal here that is it.
   */
  tab?: { there: string; lane: string }
}

/** How long a name may be here; a title or a reason, a little longer. */
const NAME_MOST = 80
const SAID_MOST = 240

/**
 * How far this machine's clock is ahead of the remote's, from a projection
 * that has just arrived: its `fresh.at` is the remote's moment and `heardAt`
 * ours, set together when the frame was applied. Null where it cannot be told.
 *
 * Asked only when the projection itself is new — a heartbeat moves `heardAt`
 * and leaves `fresh.at`, so asking then would be asking about two moments
 * that were never the same one (`Remotes.facts` keeps the answer by projection).
 */
export function skewOf(held: Held): number | null {
  const at = Date.parse(stringIn(objectIn(held.projection)?.fresh, 'at') ?? '')
  if (held.heardAt === null || !Number.isFinite(at)) return null
  return held.heardAt - at
}

/** A difference smaller than this is how long a frame was on its way, not a clock that moved. */
const CLOCK_MOVED_MS = 2_000

/**
 * The one difference between two clocks that is kept, and changed only when a
 * clock really moved. Every projection is measured with its own time on the
 * way in it, and every moment there is drawn by it: taken as measured, each
 * line of another machine's conversation had a new moment, and so a new id on
 * a page here, with every projection.
 */
export function steadySkew(kept: number | null, measured: number | null): number {
  if (kept === null || measured === null) return measured ?? kept ?? 0
  return Math.abs(measured - kept) < CLOCK_MOVED_MS ? kept : measured
}

/** One remote, as what its link holds says it is now. `skew` is `skewOf`'s answer, or 0. */
export function machineOf(held: Held, skew: number): Machine {
  const link = held.link
  const word: MachineLink =
    link.kind === 'live' || link.kind === 'down' || link.kind === 'ended' ? link.kind : 'linking'
  const said = link.kind === 'down' || link.kind === 'ended' ? text(link.said, SAID_MOST) : null
  const projection = objectIn(held.projection)
  return {
    name: held.remote,
    link: word,
    rev: numberIn(objectIn(projection?.fresh), 'rev'),
    said: said === '' ? null : said,
    asOf: held.heardAt,
    ...(link.kind === 'live' && held.busy !== null ? { busy: held.busy } : {}),
    heard: projection !== null,
    projects: projection === null ? [] : projectsIn(projection, skew),
    spend: projection === null ? null : spendIn(projection),
    talk: projection === null ? null : talkIn(projection, skew),
    closed: link.kind !== 'live' && held.bye === 'closed',
    seen: projection === null ? [] : seenIn(projection, skew),
    detail: NO_DETAIL,
  }
}

/** The machines another machine says it has seen, every name as text and every word one this Tade knows. */
function seenIn(projection: Record<string, unknown>, skew: number): SeenThere[] {
  return listIn(projection.machines)
    .slice(0, 32)
    .flatMap((row): SeenThere[] => {
      const name = text(row.name, NAME_MOST)
      const state = machineStateOf(row.state)
      const way = MACHINE_WAYS.find((one) => one === row.way)
      if (name === '' || state === null || way === undefined) return []
      const since = Date.parse(stringIn(row, 'since') ?? '')
      return [{ name, way, state, since: Number.isFinite(since) ? since + skew : null }]
    })
}

/** A remote no link here has opened yet, or that no link here can reach. */
export function unheard(name: string, said: string | null): Machine {
  return {
    name,
    link: said === null ? 'linking' : 'down',
    rev: null,
    said,
    asOf: null,
    heard: false,
    projects: [],
    spend: null,
    talk: null,
    closed: false,
    seen: [],
    detail: NO_DETAIL,
  }
}

function projectsIn(projection: Record<string, unknown>, skew: number): RemoteProject[] {
  // What its queue holds is its queued work: the window there's own answer
  // (a task file's `start`, never started), sent beside the rows.
  const inQueue = new Set<string>()
  const paused = new Set<string>()
  for (const row of listIn(projection.queue)) {
    const task = stringIn(row, 'task')
    if (task === null) continue
    inQueue.add(task)
    if (stringIn(objectIn(row.state), 'kind') === 'paused') paused.add(task)
  }
  type Named = Omit<RemoteProject, 'name' | 'agents'> & { agents: RemoteAgent[] }
  const byName = new Map<string, Named>()
  const named = (name: string): Named => {
    const already = byName.get(name)
    if (already) return already
    const made: Named = {
      title: null,
      agents: [],
      more: 0,
      watching: null,
      rev: null,
      can: [] as string[],
      cannot: [] as { verb: string; why: string }[],
    }
    byName.set(name, made)
    return made
  }
  for (const row of listIn(projection.projects)) {
    // A closed project there is a row so a phone can open it again; it has
    // nothing in it to draw here.
    if (row.open === false) continue
    const name = text(row.name, NAME_MOST)
    if (name === '') continue
    const one = named(name)
    one.title = saidIn(row.title, NAME_MOST)
    // Echoed and compared there, never drawn, as an agent's is.
    one.rev = tokenIn(row, 'rev')
    one.can = verbsIn(row.can)
    one.cannot = cannotIn(row.cannot)
    const counts = objectIn(row.counts)
    const total = numberIn(counts, 'tasks')
    const shown = numberIn(counts, 'shown')
    if (total !== null && shown !== null) one.more = Math.max(0, total - shown)
    // A watch's id is a token or it is nothing: it is compared, never drawn as it came.
    if (Array.isArray(row.watching)) {
      one.watching = row.watching.flatMap((watch) =>
        typeof watch === 'string' && /^[a-z0-9][a-z0-9._-]{0,99}$/.test(watch) ? [watch] : [],
      )
    }
  }
  for (const row of listIn(projection.tasks)) {
    const id = stringIn(row, 'id')
    const project = text(row.project, NAME_MOST)
    if (id === null || project === '') continue
    const agent = agentOf(row, id, { queued: inQueue.has(id), paused: paused.has(id) }, skew)
    if (agent !== null) named(project).agents.push(agent)
  }
  return [...byName].map(([name, one]) => ({ name, ...one }))
}

function agentOf(
  row: Record<string, unknown>,
  id: string,
  queue: { queued: boolean; paused: boolean },
  skew: number,
): RemoteAgent | null {
  const name = text(row.name, NAME_MOST)
  if (name === '') return null
  const raw = stringIn(row, 'mark')
  const mark: AgentMark = AGENT_MARKS.find((one) => one === raw) ?? 'stopped'
  const paused = queue.paused
  // In its queue, or `queued` by status where an older Tade sent no queue. Not
  // by state alone: parked queued work is `parked` to `deriveState`, and read
  // that way it was an agent whenever this projection was newer than the
  // side's answer and queued work again when the answer came (`newerOf`).
  const queued = queue.queued || row.state === 'queued'
  const moved = Date.parse(stringIn(row, 'movedAt') ?? '')
  return {
    id: printable(id),
    name,
    title: saidIn(row.title, NAME_MOST),
    mark,
    // The local tab's rule (`projectMark`, `view/top.ts`): queued work that
    // wants a decision is a decision, set aside is parked, and the rest has
    // not started.
    counts: !queued || mark === 'needs-you' ? mark : paused ? 'parked' : 'queued',
    queued,
    reason: text(row.reason, SAID_MOST),
    movedAt: Number.isFinite(moved) ? moved + skew : null,
    // Echoed and compared there, never drawn: kept only where it is the short
    // token the protocol says it is, so an act carries nothing else back.
    rev: tokenIn(row, 'rev'),
    approval: approvalIn(row.approval),
    parked: row.parked === true,
    lane: LANES.find((one) => one === row.lane) ?? 'none',
    can: verbsIn(row.can),
    cannot: cannotIn(row.cannot),
    harness: text(row.harness, NAME_MOST) || null,
    model: text(row.model, NAME_MOST) || null,
  }
}

/** The verbs a row says may not be asked of it, each with its sentence why, as text. */
function cannotIn(value: unknown): { verb: string; why: string }[] {
  return listIn(value).flatMap((no) => {
    const verb = tokenIn(no, 'verb')
    const why = text(no.why, SAID_MOST)
    return verb === null ? [] : [{ verb, why: why === '' ? 'it says not now' : why }]
  })
}

/** The verbs a row says may be asked of it, by name: a token each, or nothing. */
function verbsIn(value: unknown): string[] {
  return listIn(value).flatMap((one) => {
    const verb = tokenIn(one, 'verb')
    return verb === null ? [] : [verb]
  })
}

/** Its own agent's lane, in the words the protocol has for one. */
const LANES = ['running', 'stopped', 'none'] as const

/** How much of a command one card here holds: the most that machine sends one (`budget.material`). */
const COMMAND_MOST = 8_000

/**
 * An approval as a row carries one: an id to echo, a tool's name to draw as
 * text, and the command it asks to run. The command is read **whole**
 * (`printableLines`'s `'whole'`, as the card at that machine reads its own):
 * every character kept, one that is not text a mark rather than taken out with
 * whatever it hid, its own line breaks kept, because a line break in a command
 * is a second command. Past the bound it is cut and the rest counted, never
 * dropped in silence.
 */
function approvalIn(value: unknown): RemoteAgent['approval'] {
  const approval = objectIn(value)
  const id = stringIn(approval, 'id')
  const tool = text(approval?.tool, NAME_MOST)
  if (id === null || id === '' || id.length > 200 || !/^[\x21-\x7e]+$/.test(id)) return null
  return { id, tool: tool === '' ? 'a tool' : tool, command: commandIn(approval?.command) }
}

/** The command an approval asks about, as that machine sent it: whole, bounded, and what it did not send. */
function commandIn(value: unknown): { text: string; notShown: number } | null {
  const command = objectIn(value)
  const said = stringIn(command, 'text')
  if (said === null) return null
  const points = [...printableLines(said, 'whole')]
  const sent = numberIn(command, 'notShown')
  const notShown = sent === null ? 0 : Math.max(0, Math.floor(sent))
  if (points.length <= COMMAND_MOST) return { text: points.join(''), notShown }
  const over = points.slice(COMMAND_MOST).filter((one) => one !== '\n').length
  return { text: points.slice(0, COMMAND_MOST).join(''), notShown: notShown + over }
}

/** A short token the protocol echoes or names a verb by: printable, no spaces, bounded. Null otherwise. */
function tokenIn(value: unknown, key: string): string | null {
  const field = stringIn(value, key)
  return field !== null && /^[\x21-\x7e]{1,64}$/.test(field) ? field : null
}

function spendIn(projection: Record<string, unknown>): MachineSpend {
  const total: MachineSpend = {
    usd: 0,
    usdExact: 0,
    usdEstimated: 0,
    usdListed: 0,
    usdOnPlan: 0,
    tokens: 0,
    hasCost: false,
    partial: (numberIn(objectIn(objectIn(projection.pages)?.tasks), 'omitted') ?? 0) > 0,
  }
  for (const row of listIn(projection.tasks)) {
    const spend = objectIn(row.spend)
    if (spend === null) continue
    total.usd += numberIn(spend, 'usd') ?? 0
    total.usdExact += numberIn(spend, 'usdExact') ?? 0
    total.usdEstimated += numberIn(spend, 'usdEstimated') ?? 0
    total.usdListed += numberIn(spend, 'usdListed') ?? 0
    total.usdOnPlan += numberIn(spend, 'usdOnPlan') ?? 0
    total.tokens += numberIn(spend, 'tokens') ?? 0
    total.hasCost ||= spend.hasCost === true
  }
  return total
}

// ── Its conversation with its orchestrator ───────────────────────────────────

/** How long one line of a conversation may be here: a reply, not a book. */
const LINE_MOST = 8_000
const KINDS = ['asked', 'reply', 'own', 'routed', 'tool', 'tade', 'problem'] as const
const OUTCOMES = ['running', 'ok', 'failed', 'unknown'] as const

/**
 * Its conversation, out of `you.talk` and the `chat` rows: null where `talk`
 * is, which is talking from away turned off there. Every line reduced to text
 * a line at a time, so a reply keeps its paragraphs and loses everything else
 * a terminal would read as an instruction; oldest first, by when and then by
 * its own id, because the protocol sends a page in no order of its own.
 */
export function talkIn(projection: Record<string, unknown>, skew: number): RemoteTalk | null {
  const talk = objectIn(objectIn(projection.you)?.talk)
  if (talk === null) return null
  const lines = linesIn(listIn(projection.chat), skew)
  const whose = text(talk.whose, NAME_MOST)
  return {
    lines,
    rev: tokenIn(talk, 'rev'),
    busy: talk.busy === true,
    whose: whose === '' ? null : whose,
    mine: talk.mine === true,
    more: numberIn(objectIn(objectIn(projection.pages)?.chat), 'omitted') ?? 0,
  }
}

/** Lines of another machine's conversation, as its projection or its older page carries them, oldest first. */
export function linesIn(rows: readonly Record<string, unknown>[], skew: number): RemoteLine[] {
  const lines = rows.flatMap((row): RemoteLine[] => {
    const id = tokenIn(row, 'id') ?? stringIn(row, 'id')
    const kind = KINDS.find((one) => one === row.kind)
    if (id === null || id.length > 200 || kind === undefined) return []
    const at = Date.parse(stringIn(row, 'at') ?? '')
    const from = text(row.from, NAME_MOST)
    const tool = text(row.tool, NAME_MOST)
    const there = typeof row.there === 'string' ? text(row.there, NAME_MOST) : ''
    return [
      {
        id,
        at: Number.isFinite(at) ? at + skew : null,
        kind,
        from: from === '' ? null : from,
        text: paragraphs(objectIn(row.text)?.words, LINE_MOST),
        tool: tool === '' ? null : tool,
        outcome: OUTCOMES.find((one) => one === row.outcome) ?? null,
        streaming: row.streaming === true,
        there: there === '' ? null : there,
        read: row.read === true,
        call: tokenIn(objectIn(row.call), 'id'),
        ...(row.waits === true ? { waits: true } : {}),
        ...(typeof row.key === 'string' && /^[\w-]{8,64}$/.test(row.key) ? { key: row.key } : {}),
      },
    ]
  })
  lines.sort((one, other) => (one.at ?? 0) - (other.at ?? 0) || (one.id < other.id ? -1 : 1))
  return lines
}

/** The rows of an older page of a conversation (`/api/chat`), read like everything another machine wrote. */
export function pageIn(
  body: unknown,
  skew: number,
): { lines: RemoteLine[]; earlier: boolean; unread: boolean } | null {
  const page = objectIn(body)
  if (page === null || !Array.isArray(page.rows)) return null
  return {
    lines: linesIn(listIn(page.rows), skew),
    earlier: page.earlier === true,
    unread: page.why === 'unread',
  }
}

/** Free text whose line breaks are its own: each line reduced to text, the breaks kept, bounded. */
function paragraphs(value: unknown, most: number): string {
  if (typeof value !== 'string') return ''
  const kept = printableLines(value).trim()
  const points = [...kept]
  return points.length <= most ? kept : `${points.slice(0, most - 1).join('')}…`
}

// ── What was missed there ────────────────────────────────────────────────────

/** One thing that happened there, as the card draws it. */
export interface MissedRow {
  task: string
  /** When, in this machine's clock. Null where it did not say. */
  at: number | null
  said: string
}

/** One list on the card: its rows, and how many more there were. */
export interface MissedList {
  rows: readonly MissedRow[]
  more: number
}

/**
 * "Since you were here": what a machine says happened from the last moment
 * it counted the person present (`/api/since`), read
 * once when its link came back.
 */
export interface Missed {
  machine: string
  /** The moment it is since, in this machine's clock. */
  since: number
  finished: MissedList
  waiting: MissedList
  documents: MissedList
  held: MissedList
  proposed: MissedList
  spend: { usd: number; tokens: number; hasCost: boolean } | null
}

/**
 * What a machine answered `/api/since`, read like everything else it wrote:
 * every string as text, bounded, its moments moved into this clock. Null
 * where there is nothing to catch up on — it has never counted anybody
 * present, or nothing on it happened — and where the answer is not one.
 */
export function missedOf(machine: string, answer: unknown, skew: number): Missed | null {
  const body = objectIn(answer)
  const since = Date.parse(stringIn(body, 'since') ?? '')
  if (body === null || !Number.isFinite(since)) return null
  const list = (key: string): MissedList => {
    const one = objectIn(body[key])
    return {
      rows: listIn(one?.rows)
        .slice(0, 20)
        .flatMap((row) => {
          const task = text(row.task, NAME_MOST)
          if (task === '') return []
          const at = Date.parse(stringIn(row, 'at') ?? '')
          return [
            { task, at: Number.isFinite(at) ? at + skew : null, said: text(row.said, SAID_MOST) },
          ]
        }),
      more: numberIn(one, 'more') ?? 0,
    }
  }
  const spent = objectIn(body.spend)
  const usd = numberIn(spent, 'usd')
  const tokens = numberIn(spent, 'tokens')
  const missed: Missed = {
    machine,
    since: since + skew,
    finished: list('finished'),
    waiting: list('waiting'),
    documents: list('documents'),
    held: list('held'),
    proposed: list('proposed'),
    spend:
      usd === null || tokens === null ? null : { usd, tokens, hasCost: spent?.hasCost === true },
  }
  const lists = [missed.finished, missed.waiting, missed.documents, missed.held, missed.proposed]
  const anything = lists.some((one) => one.rows.length > 0 || one.more > 0)
  return anything || missed.spend !== null ? missed : null
}

// ── An agent's screen there ──────────────────────────────────────────────────

/**
 * The screen of an agent on another machine, as its away view last answered
 * (`/api/agent/<project>/<task>`): read only while somebody here looks at it.
 */
export interface RemoteScreen {
  /** Its task there: what the answer was asked about. */
  task: string
  /** Its newest rows, oldest first, as text. Empty where `why` says. */
  lines: readonly string[]
  /** When that machine read them, in **this** machine's clock. Null where it did not say. */
  at: number | null
  /** Rows above these it did not send: a screen is sent, never its scrollback. */
  above: number
  /** Why there are no rows, in this window's words. Null where there are. */
  why: string | null
}

/** The most rows of one screen kept, and the widest a row is kept: the protocol's own bound, again. */
const SCREEN_MOST = { lines: 60, width: 240 }

/** What the away view says for having no rows to send (`SCREEN_WHY`), as this window says it. */
const SCREEN_SAYS: Readonly<Record<string, string>> = {
  'not granted': 'this machine may not read its screen there',
  'no agent': 'no agent is running there',
  'not read yet': 'reading its screen…',
  'could not read': 'its screen could not be read there',
  'not here': 'it is not on that machine any more',
}

/**
 * One answer about an agent there, read as a screen: every row reduced to
 * text (`printable` — an agent prints whatever it printed, escapes and all,
 * and that machine's cleaning is that machine's), bounded, and moved into
 * this clock by `skew`. Anything not shaped like an answer is a screen
 * that says so, never a throw.
 */
export function screenOf(task: string, answer: unknown, skew: number): RemoteScreen {
  const body = objectIn(answer)
  const screen = objectIn(body?.screen)
  if (screen === null) {
    const why = stringIn(body, 'why')
    return {
      task,
      lines: [],
      at: null,
      above: 0,
      why: (why === null ? null : SCREEN_SAYS[why]) ?? 'that machine answered with no screen',
    }
  }
  const rows = Array.isArray(screen.lines) ? screen.lines : []
  const lines = rows
    .slice(-SCREEN_MOST.lines)
    .map((row) => (typeof row === 'string' ? cut(printable(row), SCREEN_MOST.width) : ''))
  const at = Date.parse(stringIn(screen, 'at') ?? '')
  return {
    task,
    lines,
    at: Number.isFinite(at) ? at + skew : null,
    above: (numberIn(screen, 'above') ?? 0) + Math.max(0, rows.length - SCREEN_MOST.lines),
    why: null,
  }
}

/** A row cut to so many code points, its trailing blanks gone and its indent kept. */
function cut(row: string, most: number): string {
  const points = [...row]
  return (points.length <= most ? row : points.slice(0, most).join('')).trimEnd()
}

// ── Reading what another machine wrote ───────────────────────────────────────

export function objectIn(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

/** The objects in a list, and nothing else that was in it. */
export function listIn(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((one) => {
    const row = objectIn(one)
    return row === null ? [] : [row]
  })
}

/** A string field as it was sent — for an id or a moment, which are never drawn as themselves. */
export function stringIn(value: unknown, key: string): string | null {
  const field = objectIn(value)?.[key]
  return typeof field === 'string' ? field : null
}

export function numberIn(value: Record<string, unknown> | null, key: string): number | null {
  const field = value?.[key]
  return typeof field === 'number' && Number.isFinite(field) && field >= 0 ? field : null
}

/** A string to draw: text only, trimmed, bounded. Anything that is not a string is nothing. */
export function text(value: unknown, most: number): string {
  if (typeof value !== 'string') return ''
  const plain = printable(value).trim()
  const points = [...plain]
  return points.length <= most ? plain : `${points.slice(0, most - 1).join('')}…`
}

/** Free text the away protocol sends as `{ words, more }` (`said.ts`), to draw, or null. */
export function saidIn(value: unknown, most: number): string | null {
  const said = objectIn(value)
  const words = text(said?.words, most)
  if (words === '') return null
  return said?.more === true && !words.endsWith('…') ? `${words}…` : words
}

// ── Standing there ───────────────────────────────────────────────────────────

/**
 * Stand in a project on another machine: the side lists its agents and the
 * pane says how it stands. Where you were here is kept, as leaving any project
 * keeps it (`whereYouWere`), and nothing here is in front — the keyboard goes
 * to the line you talk to Tade on, as in a project with no agents.
 */
export function goElsewhere(state: AppState, place: Place): AppState {
  return {
    ...state,
    spots: whereYouWere(state),
    elsewhere: place,
    focused: null,
    chose: true,
    paneScroll: 0,
    scroll: 0,
    across: 0,
    showingPlan: false,
    plans: null,
    schedule: null,
  }
}

/**
 * The project on another machine in front of you, or null where it is this
 * machine's. An agent here in front is always in front — one that asked for
 * you and was raised, say — so standing elsewhere is never a second focus.
 */
export function elsewhereOf(state: AppState): Place | null {
  return state.focused === null ? state.elsewhere : null
}

/** A machine's link in the words its heading says it with, and the shorter ones for a narrow side. */
export function linkWords(
  machine: Machine,
  clock: (at: number) => string,
): { note: string; brief: string } {
  if (machine.link === 'live' && machine.busy != null) {
    const at = clock(machine.busy)
    return { note: `◌ ${machine.name} · busy · as of ${at}`, brief: `◌ busy ${at}` }
  }
  if (machine.link === 'live') return { note: `on ${machine.name}`, brief: machine.name }
  if (machine.link === 'ended')
    return { note: `✕ ${machine.name} · signed out`, brief: '✕ signed out' }
  if (machine.link === 'down' && machine.closed && machine.asOf !== null) {
    const at = clock(machine.asOf)
    return { note: `○ ${machine.name} · closed · as of ${at}`, brief: `○ closed ${at}` }
  }
  if (machine.link === 'down' && machine.asOf !== null) {
    const at = clock(machine.asOf)
    return { note: `○ ${machine.name} · as of ${at}`, brief: `○ as of ${at}` }
  }
  if (machine.link === 'down') return { note: `○ ${machine.name} · down`, brief: '○ down' }
  return { note: `${machine.name} · linking…`, brief: 'linking…' }
}

/**
 * The mark a machine wears where its name is drawn: nothing while it is up,
 * because there is nothing to say; `◌` while it is first linking or too busy
 * to say anything, `○` down
 * and `✕` signed out — each a shape of its own, for the reason every mark is.
 */
export function machineMark(machine: Machine): string {
  if (machine.link === 'live') return machine.busy == null ? '' : '◌'
  if (machine.link === 'linking') return '◌'
  return machine.link === 'down' ? '○' : '✕'
}

/**
 * Whether its away view is up: listening, over a link that is up — what it
 * last said it is (`/api/machine`'s `away`), or for an older Tade that says
 * nothing of it, whether its public name answers. Null where neither says.
 */
export function awayOn(machine: Machine): boolean | null {
  if (machine.link !== 'live') return false
  const about = machine.detail.about
  return about?.away?.on ?? about?.public?.up ?? null
}

/**
 * How long ago an agent there last moved: from now while the link is up, and
 * from the moment it was last heard from while it is not — a row of ages that
 * kept counting with nothing behind them would be guessing.
 */
export function ageThere(agent: RemoteAgent, machine: Machine, now: number): number | null {
  if (agent.movedAt === null) return null
  const at = machine.link === 'live' && machine.busy == null ? now : (machine.asOf ?? now)
  return Math.max(0, at - agent.movedAt)
}

/** The machine and project a place names, as the frame has them now, or null where either has gone. */
export function placeIn(
  machines: Machines | undefined,
  place: Place,
): { machine: Machine; project: RemoteProject | null } | null {
  const machine = machines?.remotes.find((one) => one.name === place.machine)
  if (machine === undefined) return null
  return { machine, project: machine.projects.find((one) => one.name === place.project) ?? null }
}

/**
 * The machines one piece of queued work here may be started on instead: those
 * the frame says hold its project's repository and are linked now
 * (`startsOn`), and only for work that can leave — not parked, which is a
 * decision still to be made here; waiting on nothing, and nothing here waiting
 * on it, which this card leaves to the move asked for by name. The window
 * asks all of it again at the press (`wire/moves.ts`), with a sentence for each.
 */
export function startsOnFor(
  state: AppState,
  startsOn: Readonly<Record<string, readonly string[]>> | undefined,
  task: string,
  startsAgain?: Readonly<Record<string, string>>,
): readonly string[] {
  const pane = state.panes.find((one) => one.task === task)
  const queued = pane?.queued
  if (pane === undefined || !queued) return []
  // Sent once with no answer: that machine alone, which is asked whether it has it.
  const again = startsAgain?.[task]
  if (again !== undefined) return (startsOn?.[pane.project] ?? []).filter((one) => one === again)
  if (queued.state.kind === 'paused' && queued.state.parked) return []
  if (queued.after.length > 0) return []
  if (state.panes.some((one) => one.queued?.after.some((dep) => dep.task === task))) return []
  return startsOn?.[pane.project] ?? []
}
