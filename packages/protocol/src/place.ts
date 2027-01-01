import { z } from 'zod'
import type { Outcome } from './frames.ts'
import { GLANCE_MARKS } from './glance.ts'
import { MACHINE_LABELS_MOST, MachineLabel } from './machines.ts'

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
//
// **A look at one agent there goes down too** (`view`, answered `viewed`),
// only to a place whose hello said `views`, from a server whose welcome says
// it: a read, so no verb and no receipt — the laptop answers with its own
// away view's answer about that agent (its screen and its conversation,
// cleaned there by `cleanScreen` and `cleanText` before anything leaves it),
// fitted to a frame (`fitPlaceView`). Only the laptop's own person may ask,
// and its words are material: drawn as text, never as markup.
//
// **A read of its own halves goes down too** (`read`, answered `readed`),
// only to a place whose hello said `reads`: a name out of a closed table
// (`READS`) and its route's query, answered with the JSON that route answers
// a paired phone there, made and cleaned there and cut to a frame — so the
// server's desk draws an agent there with this machine's own work view.
//
// **What it shares is kept on its server, and read through it** (`shares` up,
// `share` down, answered `shared`), only between a place whose hello said
// `shares` and a server whose welcome says it: the laptop puts its live
// shares up whole — what each opens and its link's digest, never the token,
// which never leaves it — on every link and whenever one moves, in as many
// frames as it takes (`SHARES_PER_FRAME`). The server keeps them past the
// link, so a link at its address names something while the laptop sleeps,
// and holds them to the window's own rules again: `PLACE_SHARES_MOST` live,
// `PLACE_SHARE_DAYS_MOST` at the most. A reader there — whoever holds the
// link, or a person on the server it was shared with — reads the document
// and the change by one of a closed table of names (`SHARE_READS`), relayed
// down and answered by the laptop's own reader's door for that share alone,
// so **a share opens one thing, and nothing it reaches carries an agent's
// power**: no verb, no word to a model, no terminal. A reader's comment goes
// down the same way and waits in the laptop's Inbox.
//
// **Its person hands one to somebody on the server from the laptop too**
// (`pick` up, answered `people` down), only to a server whose welcome says
// `picks`: the server's people for that share — everybody using the server
// but the laptop's own person, and whom it is handed to — or one of them
// picked, by the very rules a pick on the server's desk is made by, so it
// shows in their Shared with you the same. Only ever one of that laptop's own
// shares, as its person: the server reads the person off the device.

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
   * What it waits on to be allowed: null for nothing. Sent only to a server
   * whose welcome says `tells` — an older one reads it as malformed — and
   * absent from any other.
   */
  approval: ReportApproval.nullable().optional(),
  /**
   * Nothing, read: what an older laptop said an agent put up in its lane to be
   * answered by its options. No harness puts anything up so, so it is taken and
   * ignored (`hub.ts` drops it), and nothing sends it.
   */
  asked: z.unknown().optional(),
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
  /**
   * What it is labelled with, worked out on it (`@tade/core`'s
   * `machine-labels.ts`): where work that needs one can go. Sent only to a
   * server whose welcome says `machines` — an older one reads it as
   * malformed — and absent from any other, which is not *none*.
   */
  labels: z.array(MachineLabel).max(MACHINE_LABELS_MOST).optional(),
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
  /** `by` names the device; `owner` attests that the server authenticated it as the owner's. */
  act(verb: string, body: unknown, by: string, ms?: number, owner?: true): Promise<Relayed>
  /**
   * The person's own words, relayed down to that Tade's orchestrator as theirs,
   * once per `key`: rejects as `act` does. Absent for a place whose hello did
   * not say `tells`, which takes no words from its server.
   */
  tell?(text: string, key: string, by: string, ms?: number): Promise<Relayed>
  /**
   * A look at one agent there (`view`): that laptop's own answer about it,
   * its screen and conversation cleaned there. `seen` is the conversation's
   * `rev` the asker holds. Rejects as `act` does. Absent for a place whose
   * hello did not say `views`, which is never asked for one.
   */
  view?(task: string, seen: string | null, by: string, ms?: number): Promise<Viewed>
  /**
   * One read of that laptop's own halves (`read`): the JSON its route answers,
   * made and cleaned there. Rejects as `act` does. Absent for a place whose
   * hello did not say `reads`, which is never asked one.
   */
  read?(ask: ReadAsk, by: string, ms?: number): Promise<Readed>
  /**
   * One read of one of that laptop's shares (`share`), for a reader at the
   * server: what its own reader's door answers for that share alone. Rejects
   * as `act` does. Absent for a place whose hello did not say `shares`.
   */
  share?(ask: ShareAsk, by: string, ms?: number): Promise<Readed>
}

/** The most of the words one `tell` carries: the away view's own `ASK_BOUND`. */
export const TELL_MOST = 4_000

/** The most rows of an agent's screen one look carries: the away view's own `SCREEN.lines`. */
export const VIEW_LINES = 40

/** The most of one screen row a look carries: the away view's own `SCREEN.width`. */
export const VIEW_WIDTH = 240

/** The most turns of an agent's conversation one look carries, newest last. */
export const VIEW_TURNS = 40

/** The most of one turn's words a look carries. */
export const VIEW_WORDS = 4_000

/** How long a server waits on a laptop's answer to a look: a read, so never long. */
export const VIEW_MS = 10_000

/** Why a look carries no screen, in a word: the away view's own `SCREEN_WHY`. */
export const VIEW_SCREEN_WHY = ['no agent', 'not read yet', 'could not read', 'not here'] as const

/** Why a look carries no conversation: the away view's own `CONVERSATION_WHY`. */
export const VIEW_TALK_WHY = ['not read yet', 'could not read'] as const

/**
 * One turn of an agent's conversation there, as that laptop let it out:
 * what it was sent, what it replied, or a tool it called with one line of
 * what it was handed. Its words cleaned there, and whether they go on.
 */
export const ViewTurn = z.strictObject({
  id: z.string().max(200),
  at: When.nullable(),
  kind: z.enum(['sent', 'reply', 'tool']),
  text: z.string().max(VIEW_WORDS).nullable(),
  tool: z.string().max(80).nullable(),
  brief: z.string().max(300).nullable(),
  outcome: z.enum(['ok', 'failed', 'none', 'unknown']).nullable(),
  /** Whether its words go on past these: cut there, or to fit here. */
  more: z.boolean(),
})
export type ViewTurn = z.infer<typeof ViewTurn>

/**
 * One agent there, looked at: the newest rows of its screen and the newest
 * turns of its conversation, each as its own away view would answer a page
 * of its own (`AgentOut`) — cleaned there — and counted where cut.
 */
export const PlaceView = z.strictObject({
  /** Its task id there, as it was asked for. */
  task: z.string().min(1).max(300),
  /** Whether that task is there at all. False is everything below empty. */
  here: z.boolean(),
  screen: z
    .strictObject({
      lines: z.array(z.string().max(VIEW_WIDTH)).max(VIEW_LINES),
      /** When that laptop read it. */
      at: When,
      /** Rows above these that are not here. */
      above: z.int().nonnegative(),
      /** Rows cut at the width. */
      cut: z.int().nonnegative(),
      /** How many things were taken out there. A count, never what. */
      taken: z.int().nonnegative(),
    })
    .nullable(),
  /** Why there is no screen. Null where there is one. */
  why: z.enum(VIEW_SCREEN_WHY).nullable(),
  conversation: z
    .strictObject({
      /** What a look sends again as `seen`, to be sent the turns only when they moved. */
      rev: z.string().max(200),
      /** Oldest first; null where the asker said it holds this `rev`. */
      turns: z.array(ViewTurn).max(VIEW_TURNS).nullable(),
      /** How many turns before the first here were not sent: older than its newest, or cut to fit. */
      more: z.int().nonnegative(),
      /** Whether its record holds turns before those that laptop had at hand. */
      earlier: z.boolean(),
      /** How many things were taken out there. A count, never what. */
      taken: z.int().nonnegative(),
    })
    .nullable(),
  /** Why there is no conversation. Null where there is one. */
  unread: z.enum(VIEW_TALK_WHY).nullable(),
})
export type PlaceView = z.infer<typeof PlaceView>

/** What a look at an agent there came to: that laptop's answer, or why there is none, in words. */
export interface Viewed {
  agent: PlaceView | null
  refused: string | null
}

/**
 * A look cut to fit `most` bytes as JSON, and to the schema's caps: each
 * turn's words to the cap and then to a tenth, then the oldest turns, then
 * the top rows of the screen — each counted, never more than it says.
 */
export function fitPlaceView(view: PlaceView, most: number): PlaceView {
  const size = (one: PlaceView) => new TextEncoder().encode(JSON.stringify(one)).length
  const cutTurn = (turn: ViewTurn, words: number): ViewTurn => {
    if (turn.text === null || turn.text.length <= words) return turn
    return { ...turn, text: turn.text.slice(0, words), more: true }
  }
  const screen =
    view.screen === null
      ? null
      : (() => {
          const rows = view.screen.lines
          const kept = rows.slice(-VIEW_LINES)
          let cut = view.screen.cut
          const lines = kept.map((line) => {
            if (line.length <= VIEW_WIDTH) return line
            cut++
            return line.slice(0, VIEW_WIDTH)
          })
          return {
            ...view.screen,
            lines,
            above: view.screen.above + rows.length - kept.length,
            cut,
          }
        })()
  const talk = view.conversation
  let out: PlaceView = {
    ...view,
    screen,
    conversation:
      talk === null || talk.turns === null
        ? talk
        : {
            ...talk,
            turns: talk.turns.slice(-VIEW_TURNS).map((one) => cutTurn(one, VIEW_WORDS)),
            more: talk.more + Math.max(0, talk.turns.length - VIEW_TURNS),
          },
  }
  const turns = () => out.conversation?.turns ?? null
  const withTurns = (next: ViewTurn[], dropped: number): PlaceView => ({
    ...out,
    conversation:
      out.conversation === null
        ? null
        : { ...out.conversation, turns: next, more: out.conversation.more + dropped },
  })
  if (size(out) > most && turns() !== null)
    out = withTurns(
      (turns() ?? []).map((one) => cutTurn(one, VIEW_WORDS / 10)),
      0,
    )
  while (size(out) > most && (turns()?.length ?? 0) > 0)
    out = withTurns((turns() ?? []).slice(1), 1)
  while (size(out) > most && out.screen !== null && out.screen.lines.length > 0)
    out = {
      ...out,
      screen: { ...out.screen, lines: out.screen.lines.slice(1), above: out.screen.above + 1 },
    }
  return out
}

/**
 * The reads a place answers by name (`read`, answered `readed`): the halves
 * behind its own away view's routes, as a closed table rather than a path a
 * router would follow (spike C). Each takes the query its route takes, and
 * answers with the JSON its route answers — made there by the same code, so
 * an agent of another machine is drawn by the very view this machine's own
 * is. An agent's own events (`…/work`), a piece of one long text of one
 * (`…/work/at/N`), and what is found in them (`…/work/find`); and the
 * documents agents wrote (`documents.ts`): which there are, `task` naming
 * one project and the query `from=N` (`documents`), and one's
 * words a piece at a time, `task` its task and the query `name=…&from=N&file=…`
 * as `/api/documents/piece` takes it (`document piece`), and to a device whose
 * hello says `documentGallery` a small preview of one, the query `name=…`
 * (`document tile`), and a picture one is made small, the same query
 * (`document small`), and to one whose hello says `documentFiles` a film's or a PDF's own bytes,
 * the query `name=…&from=N&file=…` (`document file`), and a film's captions, `name=…&from=N`
 * (`document captions`), and to one whose hello says `documentVersions` the versions kept of one,
 * `name=…&from=N` (`document versions`), and one's words, `name=…&version=…&from=N&file=…`
 * (`document version`),
 * and to one whose hello says `handedOver` everything its task handed over,
 * `name=…&from=N` (`document files`); and the machine's
 * to-do list (`todos.ts`), `task` `here` and the query `from=N` (`todos`),
 * to a device whose hello says `todos`; one task's
 * newest commits, `task` its task and nothing in the query (`commits`);
 * one file's diff in a task's work as hunks, `task` its task and the query
 * `path=…`, with `&was=…` for what a renamed file was called (`hunks`); and
 * the few settings a device draws, `task` `here` and nothing in the query
 * (`settings`, `settings.ts`); and the threads (`threads.ts`): the places,
 * `task` `here` and nothing in the query (`places`), the threads in one channel,
 * the query `channel=…[&q=…]` (`threads`), and one thread's lines, the query
 * `thread=…` (`thread`); and, to a device whose hello says `threadModels`, what
 * was said in them, the query `q=…[&channel=…]` (`thread search`), and the
 * threads the person was last active in, nothing in the query (`recent threads`);
 * and, to a device whose hello says `channelStream`, a channel's messages, the
 * query `channel=…[&before=…]` (`channel`), and who may be asked there, the query
 * `channel=…` or `thread=…` with `[&q=…]` (`mentions`).
 */
export const READS = [
  'work',
  'work text',
  'work find',
  'documents',
  'document piece',
  'document tile',
  'document small',
  'document file',
  'document captions',
  'document versions',
  'document version',
  'document files',
  'todos',
  'commits',
  'hunks',
  'settings',
  'places',
  'threads',
  'thread',
  'attachment',
  'thread search',
  'recent threads',
  'channel',
  'mentions',
  'unread threads',
  'catch up',
  'accounts',
  'projects',
  'file',
  'group',
  'menu',
  'tree',
  'usage',
  'shells',
  'shell lines',
  // The rest of what a device reads of the machine (`pages.ts`), each behind its own capability.
  'plain',
  'notes',
  'skills',
  'answer',
  'chat find',
  'chat page',
  'said find',
  'lists',
  'devices',
  'shares',
  'roots',
  'comments',
  'job',
  // A document shared, downloaded whole, and where a copied link goes (`pages.ts`).
  'document share',
  'document download',
  'link address',
  // What a gate is doing on a task and what each of its looks came to, and one of its pictures (`gate-looks.ts`).
  'gate looks',
  'gate picture',
] as const
export type ReadName = (typeof READS)[number]

/**
 * The reads of `pages.ts`, each by the capability a welcome says it under: a server answers each
 * of its own place (`here`) to any device but a node, and refuses it in words where it says none.
 */
export const PAGE_READS = {
  plain: 'plainPages',
  notes: 'notes',
  skills: 'skills',
  answer: 'answers',
  'chat find': 'chatFind',
  'chat page': 'chatFind',
  'said find': 'saidFind',
  lists: 'lists',
  devices: 'devices',
  shares: 'devices',
  roots: 'roots',
  comments: 'docComments',
  job: 'jobOpen',
  'document share': 'documentShares',
  'document download': 'documentDownloads',
  'link address': 'linkAddress',
  'gate looks': 'gateLooks',
  'gate picture': 'gateLooks',
} as const satisfies Partial<Record<ReadName, string>>
export type PageRead = keyof typeof PAGE_READS
export type PageCap = (typeof PAGE_READS)[PageRead]

/**
 * The act that makes a document's share link or takes one back (`pages.ts`'s `ShareAct`): taken
 * only where the welcome says `documentShares`, and the one act answered with `made`. Its presses on
 * a link already made, `set` and `people`, are taken only where it says `shareEdits` too.
 */
export const SHARE_VERB = 'share'

/** The capabilities `PAGE_READS` are said under, each once. */
export const PAGE_CAPS: readonly PageCap[] = [...new Set(Object.values(PAGE_READS))]

/** Whether a read is one of `pages.ts`'s, and so gated by its capability. */
export const isPageRead = (name: string): name is PageRead => Object.hasOwn(PAGE_READS, name)

/** The reads of the documents agents wrote, which a welcome's `documents` says a server answers of its own. */
export const DOCUMENT_READS: readonly ReadName[] = [
  'documents',
  'document piece',
  'document tile',
  'document small',
  'document file',
  'document captions',
  'document versions',
  'document version',
  'document files',
]

/** The gallery's reads of one document (`documentGallery`): a small preview of it, and a picture made small. */
export const DOCUMENT_GALLERY_READS: readonly ReadName[] = ['document tile', 'document small']

/** The reads a player asks (`documentFiles`): a film's or a PDF's own bytes, and a film's captions. */
export const DOCUMENT_FILE_READS: readonly ReadName[] = ['document file', 'document captions']

/** The reads of what a document was (`documentVersions`): the versions kept of it, and one's words. */
export const DOCUMENT_VERSION_READS: readonly ReadName[] = ['document versions', 'document version']

/** The machine's to-do list (`todos.ts`), which a welcome's `todos` says a server answers of its own. */
export const TODOS_READS: readonly ReadName[] = ['todos']

/**
 * One task's newest commits (`commits.ts`), `task` its task and an empty
 * query: what a welcome's `commits` says a server answers of its own.
 */
export const COMMIT_READS: readonly ReadName[] = ['commits']

/**
 * One file's diff as hunks (`hunks.ts`), `task` its task and the query
 * `path=…[&was=…]`: what a welcome's `hunks` says a server answers of its own.
 */
export const HUNK_READS: readonly ReadName[] = ['hunks']

/**
 * The few settings a device draws (`settings.ts`), each with the `was` its `set`
 * takes, `task` `here` and an empty query: what a welcome's `settings` says a
 * server answers of its own.
 */
export const SETTINGS_READS: readonly ReadName[] = ['settings']

/**
 * The places, the threads in one and one thread's lines (`threads.ts`), `task`
 * `here`: what a welcome's `threads` says a server answers of its own.
 */
export const THREAD_READS: readonly ReadName[] = ['places', 'threads', 'thread']

/**
 * What was said in the threads, and the threads the person was last active in
 * (`threads.ts`'s `ThreadSearchSaid`, `RecentThreadsSaid`), `task` `here`:
 * answered by a server whose welcome says `threads` to a device whose hello
 * says `threadModels`, and refused in words to any other.
 */
export const THREAD_MODEL_READS: readonly ReadName[] = ['thread search', 'recent threads']

/**
 * A channel's messages and who may be asked in it (`threads.ts`'s `ChannelSaid`, `MentionsSaid`),
 * `task` `here`: answered by a server whose welcome says `channelStream` to a device whose hello
 * says it, and refused in words to any other.
 */
export const CHANNEL_READS: readonly ReadName[] = ['channel', 'mentions']

/**
 * What is new across every channel, and one thread's card of it (`threads.ts`'s
 * `UnreadThreadsSaid`, `CatchUpSaid`), `task` `here`: answered by a server whose welcome says
 * `catchUp` to a device whose hello says it, and refused in words to any other.
 */
export const CATCH_UP_READS: readonly ReadName[] = ['unread threads', 'catch up']

/**
 * Settings' card pages (`cards`): the accounts and the projects with their
 * groups, `task` `here` and an empty query, each the JSON its away view's own
 * route answers a look with: what a welcome's `cards` says a server answers of its own.
 */
export const CARD_READS: readonly ReadName[] = ['accounts', 'projects']

/**
 * A file in a checkout, from its top (`checkout.ts`): `task` a task or a
 * project's own checkout by its name, the query `path=…`. What a welcome's
 * `sides` says a server answers of its own, with `hunks` and `commits` of a
 * project's checkout by its name.
 */
export const FILE_READS: readonly ReadName[] = ['file']

/**
 * One group of projects' own Settings page (`groups.ts`), `task` `here` and the query `id=…`
 * (empty for the new-group row): what a welcome's `groupPages` says a server answers of its own.
 */
export const GROUP_READS: readonly ReadName[] = ['group']

/**
 * One agent's menu as its window builds it (`menus.ts`), `task` the agent's task and an empty
 * query: what a welcome's `menus` says a server answers of its own.
 */
export const MENU_READS: readonly ReadName[] = ['menu']

/**
 * What a project's work has come to (`trees.ts`): its reviews, one review, what one changes in a
 * file, a tree's checks, one check's log, the findings and one commit — `task` the tree (a project,
 * or `project/name`) and the query `kind=…` and the route's own rest: what a welcome's `trees`
 * says a server answers of its own.
 */
export const TREE_READS: readonly ReadName[] = ['tree']

/**
 * What the agents used and what it cost over a window, grouped (`usage.ts`), `task` `here` and the
 * query `window=…&by=…`: what a welcome's `usage` says a server answers of its own.
 */
export const USAGE_READS: readonly ReadName[] = ['usage']

/**
 * The machine's terminals (`shells.ts`): which there are, `task` `here` and an empty query
 * (`shells`), and lines further back in one, `task` `here` and the query `id=…&since=…&before=…`
 * (`shell lines`): what a welcome's `shells` says a server answers of its own.
 */
export const SHELL_READS: readonly ReadName[] = ['shells', 'shell lines']

/** A picture said with a message, made small or whole (`attachments.ts`): its own Tade answers it. */
export const ATTACHMENT_READS: readonly ReadName[] = ['attachment']

/** The most of a read's query: a route's, which is short. */
export const READ_QUERY_MOST = 600

/**
 * The most of a read's answer, in bytes as it rides in a frame (UTF-8, and
 * escaped as a JSON string): a frame's `MAX_FRAME` less the frame around it.
 * A place cuts its answer to it (`@tade/web`'s `reads.ts`), and refuses one
 * it could not. The schema's own cap is in characters, which is never more.
 */
export const READ_MOST = 56 * 1024

/** How long a server waits on a place's answer to a read: a read, so never long. */
export const READ_MS = 15_000

/** One read asked of a place: its name in `READS`, and its route's query. */
export const ReadAsk = z.strictObject({
  name: z.enum(READS),
  task: z.string().min(1).max(300),
  /** Where a read names one event, its number (`work text`). */
  n: z.int().min(0).max(Number.MAX_SAFE_INTEGER).nullable(),
  query: z.string().max(READ_QUERY_MOST),
})
export type ReadAsk = z.infer<typeof ReadAsk>

/** What a read came to: the JSON a place's own route answers, or why there is none, in words. */
export interface Readed {
  body: string | null
  refused: string | null
}

/** The most live shares a place keeps on its server: the window's own `SHARES_MOST`. */
export const PLACE_SHARES_MOST = 200

/** How long a share lasts where nothing says, in days: the window's own `SHARE_DAYS`. */
export const PLACE_SHARE_DAYS = 7

/** The longest a share may last, in days: the window's own `SHARE_DAYS_MOST`. */
export const PLACE_SHARE_DAYS_MOST = 30

/** The most shares one `shares` frame carries: a place's whole list is as many frames as it takes. */
export const SHARES_PER_FRAME = 50

/** A share's id, as the window's store mints one. */
const ShareId = z.string().regex(/^[0-9a-f]{16}$/)

/**
 * One live share of a place's, as its server keeps it: what it opens, who may
 * comment, how long it lasts, and the sha256 of its link's token — never the
 * token, which never leaves the place that made it.
 */
export const PlaceShare = z.strictObject({
  id: ShareId,
  /** The sha256 of its link's token, hex: what a reader's token is looked up by. */
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  /** `<project>/<task>`, as every surface names a task. */
  task: z.string().regex(/^[a-z0-9][a-z0-9-]{0,199}\/[a-z0-9][a-z0-9._-]{0,199}$/),
  /** A document's name inside its task's folder, or null where none is shared. */
  document: z.string().min(1).max(300).nullable(),
  changes: z.boolean(),
  /** Whether its readers may comment. */
  comments: z.boolean(),
  at: When,
  until: When,
})
export type PlaceShare = z.infer<typeof PlaceShare>

/**
 * What a reader at the server may ask of one share, by name: the reader's
 * door's own routes (`@tade/web`'s `shared.ts`) less the one the server
 * answers from what it keeps (what the share is). Nothing names a task, a
 * document or a path outside the share: the place answers for the share alone.
 */
export const SHARE_READS = [
  'shared document',
  'shared changes',
  'shared diff',
  'shared comment',
] as const
export type ShareReadName = (typeof SHARE_READS)[number]

/** The most of a reader's name, and of a comment and its passage: the window's own. */
export const SHARE_NAME_MOST = 60
export const SHARE_COMMENT_MOST = 4_000

/** One read of a share asked of the place that made it, relayed down for a reader. */
export const ShareAsk = z.strictObject({
  share: ShareId,
  name: z.enum(SHARE_READS),
  /** The route's query, as the reader's page sent it. */
  query: z.string().max(READ_QUERY_MOST),
  /** What a reader said (`shared comment`); null for every read. */
  comment: z
    .strictObject({
      name: z.string().max(SHARE_NAME_MOST),
      passage: z.string().max(SHARE_COMMENT_MOST),
      words: z.string().min(1).max(SHARE_COMMENT_MOST),
    })
    .nullable(),
})
export type ShareAsk = z.infer<typeof ShareAsk>

/** How long a server waits on a place's answer to a reader: a read, so never long. */
export const SHARE_MS = 15_000

/**
 * The words a place refuses a reader's read with where its reader's door
 * refused it (`@tade/web`'s `carrySharedThere`): no such share live there, a
 * read-only one, too many comments waiting, or an ask it could not read. Any
 * other words are the place's trouble, said as they came.
 */
export const SHARE_REFUSED = ['no_such', 'locked', 'slow_down', 'malformed'] as const

/**
 * Who a read of a share is for, as the server says it down: `link` for
 * whoever holds the link, or the id of the person on the server it was shared
 * with. Material for the place's own record, never a device it trusts.
 */
export const SHARE_BY_LINK = 'link'

/** The most people one `people` frame names: the rest are counted (`PlacePeople.more`). */
export const PLACE_PEOPLE_MOST = 100

/** How long a place waits on its server's people: a look, so never long. */
export const PICK_MS = 15_000

/** A person on the server, as it names one. */
const PersonId = z.string().regex(/^u_[a-z0-9]{1,32}$/)

// A name is one line on a screen: no control character at all.
// biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is refused.
const ONE_LINE = /^[^\0-\x1f\x7f]+$/
const PersonName = z.string().min(1).max(SHARE_NAME_MOST).regex(ONE_LINE)

/**
 * What a place asks of its server about one of its own shares (`pick`): who it
 * is handed to and who it may be (`to` null), or that person picked for it —
 * exactly as its owner's pick on the server's desk, by the server's own rules.
 */
export const PickAsk = z.strictObject({ share: ShareId, to: PersonId.nullable() })
export type PickAsk = z.infer<typeof PickAsk>

/**
 * The server's people, as a place's `pick` is answered (`people`): everybody
 * using the server but the place's own person, by id and name, the first
 * `PLACE_PEOPLE_MOST` and how many more; whom that share is handed to now and
 * until when; and what a pick came to, in the server's words.
 */
export const PlacePeople = z.strictObject({
  people: z.array(z.strictObject({ id: PersonId, name: PersonName })).max(PLACE_PEOPLE_MOST),
  more: z.int().nonnegative(),
  given: z
    .array(z.strictObject({ to: PersonId, name: PersonName, until: When }))
    .max(PLACE_PEOPLE_MOST),
  said: z.string().min(1).max(300).nullable(),
})
export type PlacePeople = z.infer<typeof PlacePeople>

/** What a local Tade says to its server unasked, while it is linked as a place. */
export interface PlaceUplink {
  report(report: PlaceReport): void
  /**
   * Its live shares, whole, put on the server: present only where the
   * server's welcome says `shares`, which keeps them and relays a reader's
   * read of one down. Sent again on every link, and whenever one moves.
   */
  shares?(shares: readonly PlaceShare[]): void
  /**
   * The server's people for one of its own shares, or one of them picked for
   * it (`pick`, answered `people`): present only where the server's welcome
   * says `picks`. Rejects with the server's words, or past `ms`.
   */
  picks?(ask: PickAsk, ms?: number): Promise<PlacePeople>
  /**
   * Whether the server's welcome says `tells`: it relays words down and reads
   * what an agent waits on in a report. Where not, a report goes without it
   * (`withoutWaiting`).
   */
  readonly tells?: boolean
  /**
   * Whether the server's welcome says `machines`: it reads a report's
   * `labels`. Where not, a report goes without them (`withoutLabels`).
   */
  readonly machines?: boolean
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
   * that pressed it; only the server's attestation `owner` grants owner authority.
   */
  act(verb: string, body: unknown, by: string, owner?: true): Promise<Relayed>
  /**
   * The person's words for its orchestrator, which its server relayed: handed
   * over as its own away view hands a paired phone's, once per `key`, and
   * answered as an act is. With one, the hello says `tells`.
   */
  tell?(text: string, key: string, by: string): Promise<Relayed>
  /**
   * A look at one of its agents its server relayed for the person (`view`):
   * its own away view's answer about that agent, cleaned here. A read: no
   * receipt and nothing done. With one, the hello says `views`.
   */
  view?(task: string, seen: string | null, by: string): Promise<Viewed>
  /**
   * One read of its own away view's halves its server relayed for the person
   * (`read`): the JSON its route would answer a paired phone, made and cleaned
   * here and cut to a frame. Nothing done or kept. With one, the hello says `reads`.
   */
  read?(ask: ReadAsk, by: string): Promise<Readed>
  /**
   * One read of one of its own shares its server relayed down for a reader
   * (`share`): what its own reader's door answers for that share alone, as
   * JSON cut to a frame, or why not. `by` is `SHARE_BY_LINK` or the person on
   * the server it was shared with. With one, the hello says `shares`.
   */
  share?(ask: ShareAsk, by: string): Promise<Readed>
}

/** A report as a server whose welcome does not say `machines` reads one: without its labels. */
export function withoutLabels(report: PlaceReport): PlaceReport {
  const { labels: _labels, ...rest } = report
  return rest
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
