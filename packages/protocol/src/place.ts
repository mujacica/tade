import { z } from 'zod'
import type { Outcome } from './frames.ts'
import { GLANCE_MARKS } from './glance.ts'

// A local Tade as a place on its Tade Server's rail (the Away spike's R2,
// "the Server as hub"): what it tells the server of itself (`report`, up) and
// the verbs the server relays down to it (`act`, down).
//
// **The direction this reverses is decided** (16 Dec): a local Tade reaches a
// Server, and takes acts only from its owner's proven devices, relayed by a
// Server it linked itself. Only a device linked as `local` that offers itself
// (`hub` in its hello) is asked anything, and only by a server whose welcome
// says `hub` — so neither end ever sends a frame the other would read as
// malformed.
//
// **The machine that runs an act decides it.** The server carries a verb and
// its body as the device sent them, less `place`, and the laptop runs it
// through its own verb table, its own `was` check and its own receipts, as if
// its own away view had been asked. The server relays and never widens: what
// comes back is the laptop's answer, or a refusal in its words.
//
// **A laptop that sleeps is drawn from its last report**, with when that was,
// never as empty: the server keeps the newest one past the link (`asOf`).
//
// **Bounded to a frame** (`fitPlaceReport`), like a glance: what does not fit
// is cut from the end and counted, never dropped in silence.
//
// **Words for its orchestrator go down too** (`tell`, answered `told`), only
// to a place whose hello said `tells`, from a server whose welcome says it:
// the person's own words, typed on the server's desk on that laptop's screen
// and relayed as theirs — the same rule as the away view's composer, never an
// agent's. The laptop hands them over as its own away view hands a paired
// phone's (`WebAsking`), under its own receipts. It is a third table, not a
// verb: words for a model are not a target and the state it expects.

/** A revision a verb echoes as `was`: opaque, and only ever compared. */
const Rev = z.string().min(1).max(64)

/** An ISO date. */
const When = z.string().max(40)

/** A verb's name, as the away view's table spells one. */
const Verb = z.string().regex(/^[a-z][a-z-]{0,39}$/)

/** What may be asked of a thing there, and what may not with why: the laptop's own words. */
const Verbs = {
  can: z.array(Verb).max(64),
  cannot: z.array(z.strictObject({ verb: Verb, why: z.string().max(300) })).max(64),
}

/** The most lines of the person's conversation with that Tade one report carries, newest last. */
export const TALK_MOST = 20

/** The most of one line's words a report carries. */
export const TALK_WORDS = 1_000

/** The most agents of one project a report carries. */
export const AGENTS_MOST = 200

/** The most projects a report carries. */
export const PROJECTS_MOST = 100

/** The most of one command a report shows, as the laptop's `commandOut` cleaned it. */
export const COMMAND_WORDS = 2_000

/** The most questions and options one thing an agent put up carries: `@tade/core`'s `PICKS_MOST`. */
export const ASKS_MOST = { questions: 8, options: 9 } as const

/**
 * What an agent there waits on to be allowed: the approval's own id, the
 * tool's name and the command as the laptop let it out (`commandOut`), with
 * how many of its characters were not sent. An `answer` names the id.
 */
export const ReportApproval = z.strictObject({
  id: z.string().min(1).max(200),
  tool: z.string().max(80),
  command: z.string().max(COMMAND_WORDS).nullable(),
  notShown: z.int().nonnegative(),
})
export type ReportApproval = z.infer<typeof ReportApproval>

/**
 * What an agent there put up in its own lane: its harness's yes/no or a
 * question as a form, each option, and whether picking them answers it from
 * away (`reply`, which names `id` and the picks by their place).
 */
export const ReportAsked = z.strictObject({
  id: z.string().min(1).max(200),
  kind: z.enum(['permission', 'question', 'plan']),
  says: z.string().max(600),
  questions: z
    .array(
      z.strictObject({
        ask: z.string().max(600),
        header: z.string().max(80).nullable(),
        many: z.boolean(),
        options: z
          .array(
            z.strictObject({
              label: z.string().max(200),
              detail: z.string().max(300).nullable(),
            }),
          )
          .max(ASKS_MOST.options),
      }),
    )
    .max(ASKS_MOST.questions),
  pressable: z.boolean(),
  why: z.string().max(300).nullable(),
})
export type ReportAsked = z.infer<typeof ReportAsked>

/** One agent there, as the laptop's own rows say it. */
export const ReportAgent = z.strictObject({
  /** Its task id there: what an act on it names. */
  task: z.string().min(3).max(300),
  title: z.string().max(300).nullable(),
  mark: z.enum(GLANCE_MARKS),
  /** `deriveState`'s clause there, never reworded. */
  reason: z.string().max(600),
  movedAt: When.nullable(),
  /** What an act on it must still find true there: its `was`. */
  rev: Rev.nullable(),
  /** Queued work there, waiting to start. */
  queued: z.boolean(),
  parked: z.boolean(),
  ...Verbs,
  /**
   * What it waits on to be allowed, and what it put up in its lane: null for
   * nothing. Sent only to a server whose welcome says `tells` — an older one
   * reads either as malformed — and absent from any other.
   */
  approval: ReportApproval.nullable().optional(),
  asked: ReportAsked.nullable().optional(),
})
export type ReportAgent = z.infer<typeof ReportAgent>

/** One project there, and the agents of it the laptop listed. */
export const ReportProject = z.strictObject({
  name: z.string().min(1).max(200),
  title: z.string().max(300).nullable(),
  rev: Rev.nullable(),
  ...Verbs,
  agents: z.array(ReportAgent).max(AGENTS_MOST),
  /** How many of its agents did not fit. */
  agentsMore: z.int().nonnegative(),
})
export type ReportProject = z.infer<typeof ReportProject>

/** One line of the person's conversation with that Tade: theirs, or its. */
export const ReportLine = z.strictObject({
  who: z.enum(['person', 'tade']),
  text: z.string().max(TALK_WORDS),
  /** How many of its characters were not sent. */
  cut: z.int().nonnegative(),
  at: When,
})
export type ReportLine = z.infer<typeof ReportLine>

/**
 * What a local Tade says of itself to its server, every time it moves and on
 * every link: its name, its Inbox, its projects and agents with what each may
 * be asked, and the newest of the person's conversation with it.
 */
export const PlaceReport = z.strictObject({
  /** What it calls itself: its host's name. */
  name: z.string().min(1).max(80),
  /** Its projection revision: what an act there echoes as `rev`. Null where it has none. */
  rev: z.int().nonnegative().nullable(),
  /** What waits on the person there, by the Inbox's rule. Null where it cannot count. */
  inbox: z.int().nonnegative().nullable(),
  projects: z.array(ReportProject).max(PROJECTS_MOST),
  projectsMore: z.int().nonnegative(),
  /** The newest of the person's conversation with its orchestrator, oldest first. */
  talk: z.array(ReportLine).max(TALK_MOST),
  /** How many lines older than the oldest in `talk` were not sent. */
  talkMore: z.int().nonnegative(),
})
export type PlaceReport = z.infer<typeof PlaceReport>

/**
 * How long a server waits on a laptop's answer to a verb it relayed. Past it
 * the act may have been done there, and is said to be not known — never not
 * done.
 */
export const RELAY_MS = 20_000

/** How often a laptop looks whether what it would report has moved. */
export const REPORT_EVERY_MS = 5_000

/** What a verb relayed down came to: the laptop's own answer, as an `acted` frame says it. */
export interface Relayed {
  outcome: Outcome | null
  again: boolean
  refused: string | null
}

/** Thrown by `PlaceSession.act` where the verb never reached the laptop: nothing can have been done. */
export class NotRelayed extends Error {
  constructor(why: string) {
    super(why)
    this.name = 'NotRelayed'
  }
}

/**
 * A local Tade as its server holds it while its socket is open: a verb
 * relayed down to it, answered as its own table answered it. Rejects with
 * `NotRelayed` where it never went, and with anything else where it went and
 * no answer came — the link dropped, or `ms` passed — which may have been done.
 */
export interface PlaceSession {
  readonly device: string
  /** `by` is the server's device that asked: who pressed it, for the laptop's own record. */
  act(verb: string, body: unknown, by: string, ms?: number): Promise<Relayed>
  /**
   * The person's own words, relayed down to that Tade's orchestrator as theirs,
   * once per `key`: rejects as `act` does. Absent for a place whose hello did
   * not say `tells`, which takes no words from its server.
   */
  tell?(text: string, key: string, by: string, ms?: number): Promise<Relayed>
}

/** The most of the words one `tell` carries: the away view's own `ASK_BOUND`. */
export const TELL_MOST = 4_000

/** What a local Tade says to its server unasked, while it is linked as a place. */
export interface PlaceUplink {
  report(report: PlaceReport): void
  /**
   * Whether the server's welcome says `tells`: it relays words down and reads
   * what an agent waits on in a report. Where not, a report goes without it
   * (`withoutWaiting`).
   */
  readonly tells?: boolean
}

/** What a local Tade does as a place on its server's rail. */
export interface PlaceHandler {
  /**
   * Linked, and welcomed as a place: told every time, so it reports itself
   * again from the start on a new socket.
   */
  linked?(up: PlaceUplink): void
  /**
   * A verb its server relayed, by its own table, `was` check and receipts:
   * the answer, or a refusal in its words. `by` names the server's device
   * that pressed it.
   */
  act(verb: string, body: unknown, by: string): Promise<Relayed>
  /**
   * The person's words for its orchestrator, which its server relayed: handed
   * over as its own away view hands a paired phone's, once per `key`, and
   * answered as an act is. With one, the hello says `tells`.
   */
  tell?(text: string, key: string, by: string): Promise<Relayed>
}

/**
 * A report as a server whose welcome does not say `tells` reads one: every
 * agent without what it waits on, which that server would read as malformed.
 * Plain, so the desk's browser and the client may use it without zod.
 */
export function withoutWaiting(report: PlaceReport): PlaceReport {
  return {
    ...report,
    projects: report.projects.map((project) => ({
      ...project,
      agents: project.agents.map(({ approval: _a, asked: _b, ...agent }) => agent),
    })),
  }
}

/**
 * A report cut to fit `most` bytes as JSON, and to the schema's caps: each
 * line's words to a tenth first, then the oldest lines, then the last agents
 * of the fullest project, then the last projects — each counted, never more
 * than it says.
 */
export function fitPlaceReport(report: PlaceReport, most: number): PlaceReport {
  const size = (one: PlaceReport) => new TextEncoder().encode(JSON.stringify(one)).length
  const projects = report.projects.slice(0, PROJECTS_MOST).map((one) => ({
    ...one,
    agents: one.agents.slice(0, AGENTS_MOST),
    agentsMore: one.agentsMore + Math.max(0, one.agents.length - AGENTS_MOST),
  }))
  let out: PlaceReport = {
    ...report,
    projects,
    projectsMore: report.projectsMore + Math.max(0, report.projects.length - PROJECTS_MOST),
    talk: report.talk.slice(-TALK_MOST).map((one) => cutLine(one, TALK_WORDS)),
    talkMore: report.talkMore + Math.max(0, report.talk.length - TALK_MOST),
  }
  if (size(out) > most) out = { ...out, talk: out.talk.map((one) => cutLine(one, TALK_WORDS / 10)) }
  while (size(out) > most && out.talk.length > 0)
    out = { ...out, talk: out.talk.slice(1), talkMore: out.talkMore + 1 }
  while (size(out) > most) {
    let fullest = -1
    out.projects.forEach((one, i) => {
      if (
        one.agents.length > 0 &&
        (fullest < 0 || one.agents.length > (out.projects[fullest]?.agents.length ?? 0))
      )
        fullest = i
    })
    if (fullest >= 0) {
      out = {
        ...out,
        projects: out.projects.map((one, i) =>
          i === fullest
            ? { ...one, agents: one.agents.slice(0, -1), agentsMore: one.agentsMore + 1 }
            : one,
        ),
      }
      continue
    }
    if (out.projects.length === 0) break
    out = { ...out, projects: out.projects.slice(0, -1), projectsMore: out.projectsMore + 1 }
  }
  return out
}

function cutLine(line: ReportLine, most: number): ReportLine {
  if (line.text.length <= most) return line
  return { ...line, text: line.text.slice(0, most), cut: line.cut + line.text.length - most }
}
