import { stat } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import type {
  Arm,
  Config,
  Document,
  Effort,
  Note,
  TadeEvent,
  ThinkingLevel,
  Unsubscribe,
} from '@tade/core'
import {
  accountModelsDir,
  byOf,
  cameFromAway,
  changedFrom,
  conversationsNewestFirst,
  extensionsRoot,
  FIRST_CONVERSATION,
  failedAnswer,
  folderTrouble,
  type Holding,
  heardIn,
  heldIn,
  LOCAL,
  noAttributionFor,
  noteKey,
  notesToSay,
  onOwnSignIn,
  orchestratorAccount,
  orchestratorRoute,
  orchestratorUnsaid,
  ownOffSays,
  ownSignInOn,
  readFreshStarts,
  TADE,
  THEIR_WORDS,
  unheardNotes,
  wentQuiet,
  whoOf,
  wordsHeading,
} from '@tade/core'
import type { Told } from '@tade/core/telling'
import {
  type HarnessModels,
  type HistoryAsk,
  type HistoryPage,
  invocable,
  modelsOffered,
  NO_HISTORY,
  offer,
  type SkillSaid,
  type SkillsHere,
  skillOwner,
  type ToolAnswer,
  type WorkerAdapter,
  type WorkerCapabilities,
  type WorkerExtras,
  type WorkerImage,
  type WorkerModel,
} from '@tade/harnesses-core'
import { harnessAccount } from '@tade/workbench/accounts'
import { HARNESS_ADAPTERS } from '@tade/workbench/harnesses'
import { enabledTools } from './extensions.ts'
import { TOOLS_MCP, TOOLS_SERVER, toolEnv, writeToolServer } from './launch.ts'
import { modelNamed, startingModel } from './model.ts'
import { canBeArmed } from './origin.ts'
import { tellingOf } from './told.ts'

// Re-exported, so a file split for size is not a rename of everybody's
// imports: both are what a harness is handed at launch, and `launch.ts` is
// where they are written.
export { TOOLS_MCP, writeToolServer }

// The thing you talk to. An agent like any other, except that its tools are
// Tade's own and nobody supervises it: it is the interface, not the work.

export const TOOLS_EXTENSION = fileURLToPath(new URL('./tools-extension.ts', import.meta.url))

export const ORCHESTRATOR_RUN = 'orchestrator'
/** Its first conversation; each fresh one after it is named from it (`nextConversation`, `@tade/core`'s `fresh.ts`). */
export const ORCHESTRATOR_TASK = FIRST_CONVERSATION
export interface OrchestratorOptions {
  /** Tade's state directory, passed through to the tools. */
  home: string
  /** The `ToolHost` socket its tools call back through. */
  socket: string
  /** Where the orchestrator's own session files live. */
  runDir: string
  /** Working directory for the session. */
  cwd?: string
  config?: Config
  /**
   * Which of its conversations it talks in (`currentConversation`): the first
   * unless it has gone on fresh. Its harness's session is named from this.
   */
  session?: string
  /**
   * What the conversation before this one wrote to carry over, framed
   * (`carriedMessage`): said above the first thing said to it, before the
   * briefing, where this conversation has not begun yet — and never where it
   * has, since it holds it already.
   */
  carried?: string | null
  /**
   * What you have told Tade, as it started. Said in its conversation rather
   * than in its instructions (`notesToSay`), each once: the ones it has not
   * heard go above the next thing said to it.
   */
  notes?: readonly Note[]
  /**
   * Every note as it is now, asked before each thing said to it: a note
   * taken while it runs reaches it with the next message, and one it heard
   * that was retired or taken back is said to stand no longer. Without it,
   * `notes` as it started.
   */
  recall?: () => readonly Note[]
  /**
   * The journal's newest `orchestrator_heard`: which notes its conversation
   * has heard, so a start says none of them again (`heardIn`).
   */
  heardBefore?: readonly TadeEvent[]
  /** Which notes its conversation has heard now, whole, to be written down as `orchestrator_heard`. */
  onHeard?: (notes: readonly string[]) => void
  /** Supplied so the same facts always compose the same prompt. */
  now?: number
  /**
   * Whose "you" profile it reads (`youProfilePath`), on a Tade Server: a user
   * other than its owner. None is the home's one person.
   */
  person?: string
  model?: WorkerModel
  /**
   * What extensions add: the tools it may call (run by the window), what it is
   * told about them, and harness-native pieces they ship.
   */
  extensions?: { prompt: string; extras: WorkerExtras }
  /**
   * The journal, for the briefing it opens with: what happened while it was
   * not running, so a conversation that carries on knows the world moved.
   * Passed in rather than read here, so composing stays a pure function of
   * facts; without it the briefing is only what the queue says.
   */
  journal?: readonly TadeEvent[]
  /** Every document tasks produced, out of the whole history (`BriefingInput.documents`). */
  documents?: readonly Document[]
  /**
   * What is queued and scheduled, in the queue's own words — the same answer
   * `tade_queue` gives. Only a window has a queue, so only a window has this.
   */
  queue?: string
  /**
   * The changes that span repositories, as the window folded them out of the
   * task files. Passed in for the same reason the queue is: it is a fold of
   * what is on disk now, and composing a briefing stays pure.
   */
  efforts?: readonly Effort[]
  /** Extra pi arguments. Tests use this to inject a scripted model. */
  args?: string[]
  env?: NodeJS.ProcessEnv
  /**
   * `false`: none of its harness's own tools — no shell, no files — and only
   * Tade's (`WorkerSpec.ownTools`). A server's orchestrator runs so (design
   * §4.2): it reads code only by starting an agent. Refused, with the
   * harness's own reason, on a harness that cannot.
   */
  ownTools?: false
  /** Which orchestrator it is (`core/src/orchestrators.ts`); Tade's unless said. `config` is then the one it may know of (`configFor`). */
  id?: string
  /** What it is called and whose it is, in its own instructions; none where it is the one for every project. */
  whose?: string
  /** Something is kept from it, so it has no command line and is offered no shell (`toolsTold`). */
  apart?: boolean
  /** Whether a line may be told to it, where something is kept from it: asked of each lesson. */
  tells?: (line: string) => boolean
  /** A Tade Server's orchestrator: it alone is offered the tools that read intake. */
  intake?: true
  /**
   * Start with none of the self-written extensions loaded. This is the way
   * back when one of them is what broke, so it must not depend on any of them.
   */
  safe?: boolean
  /**
   * The window is closing. A start still under way is stopped where it is —
   * its harness shut down under it — rather than finished and then stopped,
   * which was a quit that waited seconds for a model nobody would talk to.
   */
  signal?: AbortSignal
  /**
   * What each of its own turns cost. The orchestrator is a model like any
   * agent, and spend that is not recorded is spend the window cannot show.
   */
  onUsage?: (usage: OrchestratorUsage) => void
  /** Something that went wrong but did not stop it: never swallowed. */
  onWarning?: (message: string) => void
  /**
   * Its harness started it without Tade's own tools: their server did not
   * connect (`server_down`). Whoever started it decides what happens next —
   * starting it again, a bounded number of times — and answers with the
   * sentence that says so, which goes after the one saying what is missing.
   */
  onToolsMissing?: () => string
  /**
   * The journal's lines about what its conversation was told
   * (`TOLD_EVENTS`), read for that alone: a briefing's two thousand lines
   * can be a morning's, and what the conversation holds may be older.
   */
  toldBefore?: readonly TadeEvent[]
  /** The harness, when not the registry's: for tests, with a scripted one. */
  adapter?: WorkerAdapter
  /**
   * The orchestrator this one is started in place of, stopped: its
   * conversation is carried from the sign-in that one ran as, where this one
   * runs as another (`orchestrator.account`).
   */
  after?: Orchestrator
  /**
   * The sign-in it runs as, where that is not `orchestrator.account`: where a
   * plan that ran low sent that sign-in's work (`workers.swap`), null being
   * its harness's own. Absent, the config's.
   */
  account?: string | null
}

export interface OrchestratorUsage {
  model: string | null
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  tokens: number
  usd: number
  /** Which harness it is talking in, so its spend is filed like an agent's. */
  harness: string
  /**
   * Whether that money was priced or guessed, as the harness declares it. The
   * same word an agent's turn is written down with — the orchestrator spends
   * real money and belongs in the same total, which may never add an exact
   * dollar to an estimated one without saying which it did.
   */
  priced: 'exact' | 'estimate' | 'none'
}

/**
 * Everything the orchestrator does that a person should be able to watch: what
 * it is saying as it says it, which tool it reached for with what, how that
 * went, and — the part that used to vanish — that it failed, and why.
 */
export type OrchestratorEvent =
  | { type: 'delta'; text: string }
  | { type: 'message'; text: string }
  /** It is writing a call to this tool, its words before it whole; null where it began again. */
  | { type: 'writing'; tool: string | null }
  | { type: 'tool'; id: string; tool: string; input: unknown }
  | { type: 'tool_done'; id: string; ok: boolean; text: string }
  /**
   * The turn ended on a tool call having said nothing after it: the silence
   * that reads as thinking. Carries the tool it ended on, because that is the
   * only true thing a surface can say about it. Sent before `idle`, so
   * whatever stops drawing a spinner on `idle` has the reason already.
   */
  | { type: 'quiet'; tool: string }
  | { type: 'idle' }
  /** Its conversation was summarised, asked or by its harness: what was put to it may be gone from it. */
  | { type: 'compacted' }
  | { type: 'failed'; reason: string }
  /** A turn the model could not finish — a refused request — while the harness keeps running. */
  | { type: 'error'; reason: string }
  /** Something wrong with it that is not a turn's — tools it was started without — in Tade's words. */
  | { type: 'problem'; text: string }
  | { type: 'exited'; code: number | null }

/** The skills a harness finds for these projects, its account and Tade, or why there are none. */
async function skillsOn(
  adapter: WorkerAdapter,
  projects: Readonly<Record<string, string>>,
  taken: Iterable<string>,
  account: string | null,
  /** What one not started yet would be handed; absent, what this one was launched with. */
  handed?: readonly string[],
): Promise<SkillsHere> {
  if (!adapter.skills) return { skills: [], why: `${adapter.id} takes no skill by name` }
  const names = new Map(Object.entries(projects).map(([name, root]) => [root, name]))
  const found = await adapter.skills(ORCHESTRATOR_RUN, [...names.keys()], handed)
  const owner = (one: (typeof found)[number]) =>
    skillOwner(one, (cwd) => names.get(cwd) ?? cwd, account)
  if (found.length > 0) return { skills: invocable(found, owner, taken), why: null }
  const of = [...names.values()]
  const looked =
    of.length === 0 ? 'it has no projects, and neither' : `none in ${of.join(', ')}, and neither`
  return { skills: [], why: `${looked} its account nor Tade has one` }
}

/**
 * The adapter of the harness the orchestrator talks through, on `account` —
 * the one the config names (`orchestratorAccount`) unless another is asked
 * for, null being the harness's own sign-in — or null for a harness Tade has
 * none of.
 */
function adapterFor(
  opts: Pick<
    OrchestratorOptions,
    'config' | 'home' | 'runDir' | 'args' | 'env' | 'adapter' | 'account'
  >,
  account: string | null = runsAs(opts),
): WorkerAdapter | null {
  if (opts.adapter) return opts.adapter
  const route = opts.config ? orchestratorRoute(opts.config) : null
  const make = HARNESS_ADAPTERS[route?.harness ?? 'durable']
  return (
    make?.({
      runDir: opts.runDir,
      // Its folder under Tade's home, as an agent's is (`harnessAccount`).
      ...(account && opts.config
        ? { account: harnessAccount(opts.config, opts.home, account) }
        : {}),
      socketDir: opts.runDir,
      modelsDir: accountModelsDir(opts.home),
      approvals: 'bypass',
      // Tade's own interface: gating its tool calls on an approval would mean
      // asking permission to answer "where are we".
      //
      // **And the gate on a turn from away is not this.** It is a `tool_call`
      // hook inside Tade's own tools extension, asking the `ToolHost` at the
      // call (`origin/allow`) — so it needs no approval mode, no supervision
      // channel, and nothing about a local turn changes. It had to be there
      // rather than here for a mechanical reason as well: the supervision
      // extension and the tools extension both register this run's extension
      // tools, and pi refuses to start on the collision.
      supervised: false,
      ...(opts.args ? { args: [...opts.args] } : {}),
      // The environment its harness runs in, so the adapter looks for the
      // conversation where the process it starts keeps it.
      ...(opts.env ? { env: opts.env } : {}),
    }) ?? null
  )
}

/** The sign-in it runs as: the one it was handed (`account`), else the config's. */
function runsAs(opts: Pick<OrchestratorOptions, 'config' | 'account'>): string | null {
  if (opts.account !== undefined) return opts.account
  return opts.config ? orchestratorAccount(opts.config) : null
}

/**
 * Why it may not start as the sign-in it would, or null: the own one while that
 * is off, or a folder of the person's that is not there. Never another instead.
 */
function accountUnusable(opts: Pick<OrchestratorOptions, 'config' | 'account' | 'home' | 'id'>) {
  const { config } = opts
  if (!config) return null
  const name = runsAs(opts)
  // A company's is asked of the whole config, before this is ever reached (`orchestratorUnset`).
  const unsaid = name === null && (opts.id ?? TADE) === TADE ? orchestratorUnsaid(config) : null
  if (unsaid) return unsaid
  if (!ownSignInOn(config) && onOwnSignIn(config, name))
    return ownOffSays(
      'the orchestrator',
      name,
      'choose its account in Settings › Accounts, “Use for the orchestrator”',
    )
  const trouble = name ? folderTrouble(config, opts.home, name) : null
  return trouble ? `the orchestrator runs as ${name}: ${trouble}` : null
}

/**
 * When a copy of a conversation last had anything in it, by its newest item
 * as its harness keeps it: null where this sign-in holds none, and before
 * everything where it holds one nothing in it can be read off.
 */
async function lastSaid(adapter: WorkerAdapter, session: string, cwd: string) {
  const { items } = await adapter.history(session, cwd, { limit: 1 })
  const at = items.at(-1)?.at
  if (at !== undefined) return at
  return (await adapter.hasConversation(session, cwd)) ? Number.NEGATIVE_INFINITY : null
}

/**
 * The sign-in of its harness holding the newest copy of a conversation: `first`
 * (the one it runs as), its harness's own, then each account of it, a tie
 * going to the earlier. A swap or a change of account leaves a copy behind on
 * the sign-in it left, and only the one it went on talking in has what was said
 * since — so the newest is the conversation, whichever sign-in the config
 * names. Null where, among several, none holds one; a record that could not be
 * read throws.
 */
async function newestCopy(
  opts: Pick<
    OrchestratorOptions,
    'config' | 'home' | 'runDir' | 'args' | 'env' | 'adapter' | 'account'
  >,
  session: string,
  cwd: string,
  first: WorkerAdapter,
  made: (name: string | null) => WorkerAdapter | null = (name) => adapterFor(opts, name),
): Promise<WorkerAdapter | null> {
  const copies = [first]
  const config = opts.config
  if (config && first.capabilities.accounts) {
    const harness = config.orchestrator.harness
    const names = [
      null,
      ...Object.keys(config.accounts).filter((name) => config.accounts[name]?.harness === harness),
    ].filter((name) => name !== runsAs(opts))
    for (const name of names) {
      const there = made(name)
      if (there && !copies.includes(there)) copies.push(there)
    }
  }
  // One sign-in has nothing to compare: it is read as it is.
  if (copies.length === 1) return first
  let newest: { adapter: WorkerAdapter; at: number } | null = null
  for (const adapter of copies) {
    const at = await lastSaid(adapter, session, cwd)
    if (at !== null && (!newest || at > newest.at)) newest = { adapter, at }
  }
  return newest?.adapter ?? null
}

/**
 * Its conversation brought to the sign-in it is about to run as, so a change
 * of account goes on rather than introducing it again: from the one it ran as
 * until now (`from`, the orchestrator this one takes over from), which holds
 * the newest of it — or, started with none to hand over from, from whichever
 * sign-in of its harness holds the newest copy (`newestCopy`), which is a
 * change made while Tade was closed. A copy there already is kept only where
 * it is that newest: one left behind by an earlier move lacks what was said
 * since. A copy over a copy: the one carried from is the conversation as it
 * stands. Never throws, since what could not be carried is a conversation
 * started there.
 */
export async function carryHere(
  opts: Pick<
    OrchestratorOptions,
    'config' | 'home' | 'runDir' | 'args' | 'env' | 'adapter' | 'onWarning' | 'session' | 'account'
  >,
  to: WorkerAdapter,
  cwd: string,
  from?: WorkerAdapter,
): Promise<void> {
  const session = opts.session ?? ORCHESTRATOR_TASK
  try {
    if (from) {
      await from.carryConversation(session, cwd, to)
      return
    }
    const config = opts.config
    if (!config || !to.capabilities.accounts) return
    const newest = await newestCopy(opts, session, cwd, to)
    if (newest && newest !== to) await newest.carryConversation(session, cwd, to)
  } catch (err) {
    // Said, because what follows is a conversation started there without it.
    opts.onWarning?.(
      `its conversation could not be carried to the sign-in it runs as now, so it may start there without it: ${err instanceof Error ? err.message : String(err)}`,
    )
  }
}

/**
 * The conversations it has talked in, newest first (`conversations.jsonl`),
 * read again at each ask: a few lines, written once a week at most.
 */
async function conversationsOf(
  opts: Pick<OrchestratorOptions, 'runDir'> & BeforeIt,
): Promise<{ runDir: string; session: string }[]> {
  const all = await Promise.all(
    [opts.runDir, ...(opts.before ?? [])].map(async (runDir) =>
      conversationsNewestFirst(await readFreshStarts(dirname(runDir), basename(runDir))).map(
        (session) => ({ runDir, session }),
      ),
    ),
  )
  return all.flat()
}

/** The folders of conversations from before its own, read back after it (`orchestratorFolders`). */
interface BeforeIt {
  before?: readonly string[]
}

/** Where a page of its history ends, across its conversations: which one, and the harness's own place in it. */
interface Across {
  /** How many conversations back from the newest. */
  back: number
  /** The page of that conversation before which, or null for its newest. */
  before: string | null
}

/** How a place across conversations begins, as `JSON.stringify` writes one. */
const ACROSS_MARK = '{"back":'

function acrossOf(earlier: string | null | undefined): Across {
  if (!earlier) return { back: 0, before: null }
  // A place from before fresh conversations is the newest conversation's own;
  // one of these is only ever what `orchestratorHistory` wrote, so it parses.
  if (!earlier.startsWith(ACROSS_MARK)) return { back: 0, before: earlier }
  const read = JSON.parse(earlier) as Partial<Across>
  return {
    back: typeof read.back === 'number' && read.back >= 0 ? read.back : 0,
    before: typeof read.before === 'string' ? read.before : null,
  }
}

/**
 * Which sign-in to read a conversation of its out of, asked again at each read
 * (`newestCopy`): a swap moves it while the window is open, and the copy on the
 * sign-in the config names may be one it left. Each sign-in's adapter is made
 * once.
 */
function newestCopies(
  opts: Pick<OrchestratorOptions, 'config' | 'home' | 'env'>,
): (at: { runDir: string; session: string }, cwd: string) => Promise<WorkerAdapter | null> {
  const made = new Map<string, WorkerAdapter | null>()
  return async ({ runDir, session }, cwd) => {
    const of = { ...opts, runDir }
    const adapter = (name: string | null) => {
      const key = `${runDir}\0${name ?? ''}`
      if (!made.has(key)) made.set(key, adapterFor(of, name))
      return made.get(key) ?? null
    }
    const first = adapter(runsAs(of))
    return first ? await newestCopy(of, session, cwd, first, adapter) : null
  }
}

/**
 * The conversation so far, a page at a time, as its harness kept it — and,
 * past the beginning of the one it talks in now, the ones before it, which are
 * kept and read the same way.
 *
 * For a window that draws the conversation itself: the conversation comes back
 * by itself when the orchestrator starts (its store is named, never "the newest"), but what was
 * on screen does not, so a window reopened showed an empty strip in front of a
 * model that remembered everything. Read through the harness's adapter —
 * whatever touches a harness's records asks its adapter — and without the
 * model running, so it is there before the orchestrator is, and when it never
 * starts at all.
 */
export function orchestratorHistory(
  opts: Pick<OrchestratorOptions, 'config' | 'home' | 'runDir' | 'env' | 'cwd'> & BeforeIt,
): (ask: HistoryAsk) => Promise<HistoryPage> {
  const copyOf = newestCopies(opts)
  return async (ask) => {
    const cwd = opts.cwd ?? process.cwd()
    const conversations = await conversationsOf(opts)
    let { back, before } = acrossOf(ask.before)
    for (;;) {
      const at = conversations[back]
      if (!at) return NO_HISTORY
      // A record that could not be read throws, and the window says so.
      const adapter = await copyOf(at, cwd)
      const page = adapter
        ? await adapter.history(at.session, cwd, { limit: ask.limit, before })
        : NO_HISTORY
      const older = back + 1 < conversations.length
      if (page.items.length === 0 && page.earlier === null && older) {
        back += 1
        before = null
        continue
      }
      const earlier =
        page.earlier !== null
          ? JSON.stringify({ back, before: page.earlier })
          : older
            ? JSON.stringify({ back: back + 1, before: null })
            : null
      return { items: page.items, earlier }
    }
  }
}

/**
 * The whole of what one of its calls answered, out of the same record
 * (`WorkerAdapter.callAnswer`), asked the way `orchestratorHistory` is.
 */
export function orchestratorAnswer(
  opts: Pick<OrchestratorOptions, 'config' | 'home' | 'runDir' | 'env' | 'cwd'> & BeforeIt,
): (call: string) => Promise<ToolAnswer | null> {
  const copyOf = newestCopies(opts)
  return async (call) => {
    const cwd = opts.cwd ?? process.cwd()
    for (const at of await conversationsOf(opts)) {
      const adapter = await copyOf(at, cwd)
      const answer = adapter ? await adapter.callAnswer(at.session, cwd, call) : null
      if (answer) return answer
    }
    return null
  }
}

/**
 * One message of the person's that no reply has come after yet: their words
 * as they said them, when, and from which device of theirs (null for this
 * keyboard). `spokenSince` is set by the first words the conversation says
 * after them, and an `idle` with it set is the reply having come.
 */
export interface Unanswered {
  words: string
  at: number
  device: string | null
  spokenSince: boolean
  /**
   * Whole messages still to pass before one can be a reply: one, for words
   * steered in while the model was already writing — that message was begun
   * before it read them.
   */
  skip?: number
}

/** The clock of a moment, as a person reads it: `10:47`. */
function clockAt(at: number): string {
  return new Date(at).toTimeString().slice(0, 5)
}

/**
 * The person's unanswered words, said again after its conversation was
 * summarised: verbatim, oldest first, and above whatever goes with them, so a
 * summary can never be where the last of them went.
 */
export function unansweredSays(
  list: readonly Pick<Unanswered, 'words' | 'at' | 'device'>[],
): string {
  return [
    'Still unanswered — the person said these to you and no reply of yours has come after them. Your conversation was summarised since, so here they are again in their own words, oldest first: answer or act on each.',
    ...list.map(
      (one) =>
        `- ${clockAt(one.at)}${one.device ? ` from their device ${one.device}` : ''}: "${one.words}"`,
    ),
  ].join('\n')
}

/** What Tade told it while it was on a turn or the person's words went first, as the one message it goes as. */
export function heldSays(texts: readonly string[]): string {
  if (texts.length === 1) return texts[0] ?? ''
  return [
    `Tade held these ${texts.length} messages back while you were on a turn, and sends them together now:`,
    ...texts,
  ].join('\n\n— — —\n\n')
}

/** What a reminder of the person's unanswered words carries under it: nothing new of Tade's. */
const REMINDED = 'Nothing else is new: Tade is only saying their words again.'

/** How words from away are sent, where not as a paired device's are. */
export interface FromAway {
  /** The whole message as it goes, made as its turn begins; Tade's line above the words and their heading unless given. */
  message?: () => string
  /** Waited for once its turn is this one's, before any word is sent: a throw sends none. */
  ready?: () => Promise<void>
  /** Told where it waited for a turn and then could not be sent. */
  unsent?: (err: unknown) => void
  /** The skill the words call, which goes to the model under them (`WorkerAdapter.prompt`). */
  skill?: SkillSaid
}

/** How words that are a turn of their own are sent (`Orchestrator.askAlone`). */
export interface Alone {
  /** The skill the words call, which goes to the model under them. */
  skill?: SkillSaid | undefined
  /** Told as their turn begins, which may be long after they were handed over. */
  began?: () => void
  /** Whether they may begin here, asked as their turn comes: false leaves them unsent (`NotAsked`). */
  may?: () => boolean
}

/** Words that never reached the model: nothing of them was done, so they may be asked again as they are. */
export class NotAsked extends Error {}

export class Orchestrator {
  private readonly adapter: WorkerAdapter
  private readonly messageListeners = new Set<(text: string) => void>()
  private readonly toolListeners = new Set<(tool: string) => void>()
  private readonly idleListeners = new Set<() => void>()
  private readonly eventListeners = new Set<(event: OrchestratorEvent) => void>()
  private readonly errorListeners = new Set<(reason: string) => void>()
  /** Why it stopped, once it has: asking it anything after that cannot work. */
  private gone: string | null = null
  /**
   * The tool this turn reached for last with nothing said since, or null while
   * words are the last thing it produced.
   *
   * The whole of catching a turn that goes quiet, and it has to be a fold of
   * the signals as they arrive: by the time `idle` says the turn is over there
   * is nothing left to look at, and a harness that reports a turn's shape
   * afterwards is a harness we would be inventing.
   */
  private quietOn: string | null = null
  /**
   * The arm the turn in flight runs under, or null between turns.
   *
   * **One at a time, and held from the prompt until `idle`.** That window is
   * deliberately wider than the remote turn's own tool calls, and the
   * direction it errs in is the whole point: a call Tade cannot attribute to a
   * turn is judged against the *narrower* arm, so the worst that happens is
   * the person at the keyboard being refused something for a few seconds —
   * said out loud, with escape as the way out — rather than a stranger's words
   * reaching a tool after their turn was supposed to be over.
   *
   * Released on `idle`, which the harness sends when there is no turn in
   * flight *and* nothing queued, and never on `abort` alone: clearing it the
   * moment a stop is asked for would re-widen the host while a tool call from
   * the dying turn is still in the air.
   */
  private leased: Arm | null = null
  /**
   * Whether anything is in flight, folded from the signals rather than asked.
   *
   * A prompt sent mid-turn is *steered into that turn* by every harness here,
   * so "is it busy" cannot be read after the fact — and a remote message
   * steered into a local turn would be a stranger's words inside a turn whose
   * arm is the person's. So a remote ask made while this is true waits for
   * the turn to be over (`behind`) and is a turn of its own, rather than
   * being steered into somebody else's question or refused.
   */
  private working = false
  /** Why this harness cannot run a remote turn, or null when it can. */
  private unarmable: string | null = null
  /** How full its context is, as its harness last said: a percentage. */
  private full: number | null = null
  /** A compaction or a hand-over in flight, settled however it ends: what is said meanwhile waits for it. */
  private compacting: Promise<void> | null = null
  /** What it was told at launch, and what of it its conversation holds: set once it has started. */
  private holding: Holding | null = null
  /** The last of a device's words waiting for the turn before them to be over (`behind`). */
  private waiting: Promise<void> | null = null
  /**
   * The words the turn in flight is about, where it is a turn of their own
   * (`askAlone`): nothing said elsewhere is steered or queued into it, because
   * everything it says is filed as the answer to them. Null for any other turn.
   */
  private apart: { heard: Unanswered | null } | null = null
  /** Whoever is waiting for the turn in flight to be over: `idle`, a compaction's end, or the harness gone. */
  private freed: Array<() => void> = []
  /**
   * Where things stood as it started (`composeBriefing`), waiting for the first
   * thing said to it after: said there, at the end of the conversation, and
   * never in its instructions, which head every request (`told.ts`).
   */
  private briefing: string | null = null
  /**
   * What the conversation before this one carried over (`carried`), waiting
   * like the briefing for the first thing said to it, and above it.
   */
  private carried: string | null = null
  /** Which of its conversations it talks in (`session`). */
  private conversation: string = ORCHESTRATOR_TASK
  /** The sign-in it was started as (`account`, else `orchestrator.account`). */
  private runningAs: string | null = null
  /** Where its session is, for its harness to find the record. */
  private cwd = process.cwd()
  /** Every note as it is now (`recall`). */
  private recall: () => readonly Note[] = () => []
  /** The notes its conversation has heard, by `noteKey`. */
  private heard: readonly string[] = []
  /** What was last written down of that (`onHeard`). */
  private written: readonly string[] = []
  /** Every note it has been seen to have, so one taken back can be named. */
  private known = new Map<string, Note>()
  /** When it started: its own notes since are in its conversation already (`unheardNotes`). */
  private since = 0
  private onHeard: ((notes: readonly string[]) => void) | null = null
  /**
   * The person's words not answered yet (`Unanswered`): kept verbatim until a
   * turn that heard them has said something and ended, and said again after
   * every compaction until then. A summary folded three of them away on
   * 26 December, and nothing ever acted on them.
   */
  private unanswered: Unanswered[] = []
  /** The turn in flight has heard words of the person's (`forPerson`): let go as it ends. */
  private onTheirs = false
  /** A compaction happened since the unanswered words were last said in full: the next prompt says them. */
  private unansweredOwed = false
  /** A reminder of them is on its way (`remindUnanswered`), so two compactions send one. */
  private reminding = false
  /** How many of the person's messages are waiting to be said: Tade's own wait behind them (`held`). */
  private personWaiting = 0
  /** What Tade has to tell it, until it is free (`freeToTell`): sent then as one message. */
  private held: Told[] = []
  /** That message is being made, or is on its way. */
  private flushing = false

  private constructor(adapter: WorkerAdapter) {
    this.adapter = adapter
  }

  /** What the harness it runs in can be asked to do: what a surface offers for it. */
  get capabilities(): WorkerCapabilities {
    return this.adapter.capabilities
  }

  static async start(opts: OrchestratorOptions): Promise<Orchestrator> {
    const route = opts.config ? orchestratorRoute(opts.config) : null
    const harness = route?.harness ?? 'durable'
    const adapter = adapterFor(opts)
    if (!adapter) {
      throw new Error(
        `no harness called ${harness}: Tade runs ${Object.keys(HARNESS_ADAPTERS).join(', ')}`,
      )
    }
    const unusable = accountUnusable(opts)
    if (unusable) throw new Error(unusable)
    // Drawn by Tade rather than drawing itself: a harness that cannot be run
    // that way can run agents, and says so rather than starting something
    // nobody can see.
    if (!adapter.capabilities.headless) {
      throw new Error(
        `${harness} ${adapter.capabilities.why.headless ?? 'cannot be the one you talk to'}: it runs agents`,
      )
    }
    // Whether a narrowed turn could be run at all. Said to a device that asks
    // rather than at start-up: every paired device is the person's own, and
    // is answered by every harness, so on most machines nothing is refused.
    const armed = canBeArmed(adapter.capabilities)

    // The exact model, settled before anything starts and among what this
    // harness offers: a name it cannot place makes it exit before it reads a
    // word, which looked like an orchestrator that never answered.
    const named = modelNamed(route)
    const placed = opts.model || !named ? null : await adapter.resolveModel(named)
    // A model said for another account is none of a custom endpoint's: it runs what that one says.
    const found =
      adapter.ownModelsOnly && placed && !placed.ok
        ? { ok: false as const, reason: placed.reason }
        : placed
    const starting = startingModel(opts.model, named, found, harness)
    if (starting.warning) opts.onWarning?.(starting.warning)
    const model = starting.model
    const trouble = await adapter.accountTrouble?.(model)
    if (trouble) throw new Error(`the orchestrator runs as ${runsAs(opts)}: ${trouble}`)

    // Tade's own tools always load. The ones it wrote for itself load after
    // them, so a self-written tool can never shadow `status` or `approve` —
    // and only the ones somebody turned on load at all.
    const written = opts.safe
      ? []
      : enabledTools(
          extensionsRoot(opts.home, opts.config?.orchestrator.extensions),
          opts.config?.extensions ?? {},
        )

    // What it missed, and what it is: composed once, and fingerprinted so a
    // harness that pins what it was first told can be brought up to date.
    const since = Date.now()
    const { instructions, briefing, told } = tellingOf({ ...opts, written })
    // Whether there is a conversation to come back to, asked before starting
    // one: a new one holds whatever this launch says, pinned or not.
    const cwd = opts.cwd ?? process.cwd()
    const session = opts.session ?? ORCHESTRATOR_TASK
    await carryHere(opts, adapter, cwd, opts.after?.adapter)
    const going = await adapter.hasConversation(session, cwd).catch(() => true)

    // Tade's own tools, given to this harness the way it takes them: modules
    // it loads, or an MCP server it starts. Asked of the harness rather than
    // decided here, so a harness that speaks neither is told about, not
    // handed something it will ignore.
    const mine: WorkerExtras = { ...opts.extensions?.extras }
    if (adapter.capabilities.nativeExtensions) {
      // Tade's own load first, so a tool it wrote for itself can never shadow
      // `status` or `approve` — and only the ones somebody turned on load.
      mine.extensions = [TOOLS_EXTENSION, ...written, ...(mine.extensions ?? [])]
    } else if (adapter.capabilities.mcp) {
      mine.mcp = [...(mine.mcp ?? []), writeToolServer(opts)]
      if (written.length > 0) {
        opts.onWarning?.(
          `${harness} loads no extension modules, so the ${written.length} tool${written.length === 1 ? '' : 's'} Tade wrote for itself did not load`,
        )
      }
    } else {
      throw new Error(
        `${harness} cannot be given Tade's own tools: it takes neither an extension nor an MCP server`,
      )
    }
    if (instructions) mine.instructions = instructions
    // It is nobody's project, so the machine's answer is its.
    if (opts.config && noAttributionFor(opts.config, null)) mine.plain = true

    const orchestrator = new Orchestrator(adapter)
    orchestrator.runningAs = runsAs(opts)
    orchestrator.briefing = briefing
    orchestrator.conversation = session
    orchestrator.cwd = cwd
    // Only a conversation not begun yet is told what the one before carried:
    // one that has begun holds it already.
    orchestrator.carried = going ? null : (opts.carried ?? null)
    // The notes it has heard, unless this is a conversation of its own: a new
    // one has heard nothing, whatever the journal says.
    const notes = opts.notes ?? []
    orchestrator.recall = opts.recall ?? (() => notes)
    orchestrator.heard = going ? heardIn(opts.heardBefore ?? []) : []
    orchestrator.written = going ? orchestrator.heard : heardIn(opts.heardBefore ?? [])
    orchestrator.since = since
    orchestrator.onHeard = opts.onHeard ?? null
    // What the person said to the one this takes over from and was never
    // answered: said again, verbatim, with the first thing said to this one.
    orchestrator.unanswered = (opts.after?.unansweredWords ?? []).map((one) => ({
      ...one,
      spokenSince: false,
    }))
    orchestrator.unansweredOwed = orchestrator.unanswered.length > 0
    // And what Tade held back behind their words there: sent here once nothing goes first.
    orchestrator.held = [...(opts.after?.heldBack ?? [])]
    for (const note of notes) orchestrator.known.set(noteKey(note), note)
    // Taken out of the options, which nothing below may hold on to: they name
    // the orchestrator this one is started after and the journals it was told
    // of, and a listener that kept them kept every one before it too — half a
    // gigabyte a start, on the hub this was found on.
    const { onToolsMissing, onWarning, onUsage, signal: closing } = opts
    orchestrator.unarmable = armed.ok ? null : armed.why
    const emit = (event: OrchestratorEvent) => {
      for (const listener of orchestrator.eventListeners) listener(event)
    }
    adapter.onSignal(ORCHESTRATOR_RUN, (signal) => {
      // Whether this turn has anything left unsaid, folded as the signals
      // arrive. Only real words count: an empty final message is exactly how
      // a turn ends up saying nothing, so reading one as speech would hide
      // the case this exists to catch. And a turn that ended for a reason
      // already said — you stopped it, the model could not finish it — is not
      // a turn that went quiet: reporting those as silence would blame the
      // model for what you did, or say one failure twice. A mid-turn
      // `problem` is neither, because pi carries on after one and the turn
      // can still end on a tool call with nothing said.
      if (signal.type === 'tool_call') orchestrator.quietOn = signal.tool
      else if (
        (signal.type === 'message' || signal.type === 'message_delta') &&
        signal.text.trim() !== ''
      ) {
        orchestrator.quietOn = null
        if (signal.type === 'message') orchestrator.spoke()
      } else if (signal.type === 'turn_done' && signal.status !== 'ok') {
        orchestrator.quietOn = null
      }
      if (signal.type === 'message') {
        for (const listener of orchestrator.messageListeners) listener(signal.text)
        emit({ type: 'message', text: signal.text })
      } else if (signal.type === 'message_delta') {
        emit({ type: 'delta', text: signal.text })
      } else if (signal.type === 'writing') {
        emit({ type: 'writing', tool: signal.tool })
      } else if (signal.type === 'tool_call') {
        for (const listener of orchestrator.toolListeners) listener(signal.tool)
        emit({ type: 'tool', id: signal.callId, tool: signal.tool, input: signal.input })
      } else if (signal.type === 'tool_result') {
        emit({ type: 'tool_done', id: signal.callId, ok: signal.ok, text: signal.summary })
      } else if (
        (signal.type === 'turn_done' && signal.status === 'error') ||
        signal.type === 'problem'
      ) {
        const reason =
          signal.type === 'problem' ? signal.text : (signal.reason ?? 'the model returned an error')
        for (const listener of orchestrator.errorListeners) listener(reason)
        emit({ type: 'error', reason })
      } else if (signal.type === 'server_down') {
        // A conversation without its tools looks exactly like one that has
        // them until the model reaches for one, and then like a model that
        // cannot do what it is asked. So said, in words.
        const ours = signal.server === TOOLS_SERVER
        const missing = ours
          ? `Tade's own tools did not connect (${harness} says their server ${signal.why}), so this conversation is running without them: no tade_status, no tade_run_start, nothing of Tade's.`
          : `The tool server ${signal.server} did not connect (${harness} says it ${signal.why}), so its tools are missing from this conversation.`
        const next = ours ? onToolsMissing?.() : undefined
        emit({ type: 'problem', text: next ? `${missing} ${next}` : missing })
        // And written down — which is where Tade's own trouble is reported
        // from — for Tade's own server alone. Any other is the account's: a
        // server in the person's own Claude Code config is theirs to fix, and
        // its name is theirs too (TADE-7).
        if (ours) {
          onWarning?.(
            `its tools server did not connect (${signal.why}), so it started without Tade's own tools`,
          )
        }
      } else if (signal.type === 'idle') {
        // The turn is over: nothing in flight and nothing queued, which is the
        // one moment the lease can be let go without re-widening the host
        // while a call from the turn is still in the air.
        orchestrator.leased = null
        orchestrator.apart = null
        orchestrator.onTheirs = false
        orchestrator.working = false
        // Nothing is queued at an `idle`, so every word of theirs said before it
        // was heard: one this turn spoke after is answered.
        orchestrator.unanswered = orchestrator.unanswered.filter((one) => !one.spokenSince)
        if (orchestrator.unanswered.length === 0) orchestrator.unansweredOwed = false
        // The turn is over, so this is the last moment anything can notice it
        // ended on a tool call and said nothing. Said before `idle`, because
        // `idle` is what stops the spinner and the reason has to be on screen
        // by then rather than a frame later.
        const quiet = orchestrator.quietOn
        orchestrator.quietOn = null
        if (quiet) emit({ type: 'quiet', tool: quiet })
        for (const listener of orchestrator.idleListeners) listener()
        emit({ type: 'idle' })
        orchestrator.free()
        orchestrator.flushHeld()
      } else if (signal.type === 'failed') {
        orchestrator.leased = null
        orchestrator.apart = null
        orchestrator.onTheirs = false
        orchestrator.working = false
        orchestrator.gone = signal.error
        emit({ type: 'failed', reason: signal.error })
        orchestrator.free()
      } else if (signal.type === 'exited') {
        orchestrator.leased = null
        orchestrator.apart = null
        orchestrator.onTheirs = false
        orchestrator.working = false
        orchestrator.gone ??=
          signal.code === 0 ? 'it stopped' : `it exited with code ${signal.code}`
        emit({ type: 'exited', code: signal.code })
        // Anyone waiting for it to finish a turn would wait forever.
        for (const listener of orchestrator.idleListeners) listener()
        orchestrator.free()
      } else if (signal.type === 'turn_started') {
        // A turn it is on that nobody here asked for: one its harness took up again by itself
        // after it was cut off — a durable conversation carries on from its last step. Busy
        // until its `idle`, so nothing compacts across it or narrows into it.
        orchestrator.working = true
      } else if (signal.type === 'context') {
        orchestrator.full = signal.percent ?? orchestrator.full
      } else if (signal.type === 'compacted') {
        // Its harness summarised it, asked or by itself — the second only it
        // sees. A summary holds no note in the words it was said, so each is
        // said again with the next message, as after `compact()`.
        orchestrator.heard = []
        orchestrator.heardSaid()
        // One `compact()` asked for says so itself, once it is over.
        if (orchestrator.compacting === null) {
          orchestrator.summarised()
          emit({ type: 'compacted' })
        }
      } else if (signal.type === 'usage') {
        const { type: _type, run: _run, at: _at, ...usage } = signal
        onUsage?.({
          ...usage,
          harness: adapter.id,
          priced: adapter.capabilities.spend.usd,
        })
      }
    })

    // Shut down under the start if the window closes meanwhile: the harness's
    // process goes, so the start settles at once rather than finishing first.
    const stopped = () => new Error('the window closed while the orchestrator was starting')
    if (closing?.aborted) throw stopped()
    if (opts.ownTools === false && !adapter.capabilities.withoutOwnTools)
      throw new Error(
        `${adapter.id} ${offer(adapter.capabilities, 'withoutOwnTools', 'none').note ?? 'cannot run without its own tools'}`,
      )
    const stopping = () => void adapter.shutdown().catch(() => {})
    closing?.addEventListener('abort', stopping, { once: true })
    await adapter
      .start({
        run: ORCHESTRATOR_RUN,
        task: session,
        cwd,
        prompt: '',
        // The orchestrator's model setting is for this conversation, not a default
        // for new agents. Pass it on resume too, so a restart takes the saved choice.
        ...(model ? { model } : {}),
        // How hard it thinks, from its first turn: chosen like an agent's, and
        // Tade's default (`DEFAULT_THINKING`) when nobody has.
        ...(route?.thinking ? { thinking: route.thinking } : {}),
        extras: mine,
        // What its tools need to find their way back to Tade, whichever harness
        // they are loaded into.
        env: toolEnv(opts),
        ...(opts.ownTools === false ? { ownTools: false as const } : {}),
        orchestrator: opts.id ?? TADE,
      })
      .finally(() => closing?.removeEventListener('abort', stopping))
    // Closed just as it came up, before anything could shut it down.
    if (opts.signal?.aborted) {
      await adapter.shutdown().catch(() => {})
      throw stopped()
    }
    // A harness that refused to start — a model it could not resolve, most
    // often — has already said why, and that is the answer to give.
    if (orchestrator.gone) throw new Error(orchestrator.gone)
    // Read after it started: a harness may only know whether it pins once it
    // has looked at what the binary here takes.
    const held = going && adapter.capabilities.pins ? heldIn(opts.toldBefore ?? []) : told
    orchestrator.holding = { told, stale: changedFrom(held, told), known: held !== null }
    orchestrator.flushHeld()
    return orchestrator
  }

  /** Which harness it talks through. */
  get harness(): string {
    return this.adapter.id
  }

  /**
   * A turn readied, where it is not one already under way that others' words
   * may go into. What was waiting for the turn before it (`waiting`) goes
   * first, so nothing said here meanwhile is steered into theirs, and a turn
   * that is one thread's own (`apart`) is waited out. It takes its place in
   * that same line, so what is asked after it waits behind it: whoever called
   * hands the place on (what this answers) once it has said it is working.
   */
  private async opened(): Promise<() => void> {
    if (this.working && this.apart === null) return () => {}
    const ahead = this.waiting
    let pass: () => void = () => {}
    this.inLine(
      new Promise<void>((resolve) => {
        pass = resolve
      }),
    )
    if (ahead) await Promise.allSettled([ahead])
    while (this.apart !== null && !this.gone) await this.turnOver()
    return pass
  }

  /** The last place in the line of what waits for its turn (`waiting`). */
  private inLine(going: Promise<void>): void {
    this.waiting = going
    void going.finally(() => {
      if (this.waiting === going) this.waiting = null
    })
  }

  /**
   * A prompt with Tade's own words above it: what the conversation before
   * carried over and the briefing, where this is the first thing said since it
   * started, then the notes it has not heard. Above
   * the prompt, so none is ever read as the person's — their words are under
   * their own heading in `text`.
   */
  private framing(text: string, told: readonly (string | null)[]): string {
    return [...told]
      .filter((part) => part)
      .concat(text)
      .join('\n\n')
  }

  /**
   * The notes it has not heard and the ones it heard that no longer stand
   * (`notesToSay`), and what it has heard once they are said.
   */
  private notesNow(): { text: string | null; heard: readonly string[] } {
    const notes = this.recall()
    for (const note of notes) this.known.set(noteKey(note), note)
    const unheard = new Set(unheardNotes(notes, this.since))
    return notesToSay({
      notes,
      heard: this.heard,
      own: (note) => !unheard.has(note),
      known: this.known,
    })
  }

  /** What its conversation has heard, written down where that changed. */
  private heardSaid(): void {
    const heard = this.heard
    const written = this.written
    if (heard.length === written.length && heard.every((key, at) => key === written[at])) return
    this.written = heard
    this.onHeard?.(heard)
  }

  /**
   * Hand its harness a prompt, framed (`framing`). The briefing goes with the
   * first one, and the notes it has not heard with whichever one comes next;
   * each is kept for the next where the harness never took it.
   */
  private async say(
    text: string,
    images: readonly WorkerImage[],
    opts?: { whenBusy?: 'steer' | 'queue'; skill?: SkillSaid },
  ): Promise<void> {
    const briefing = this.briefing
    const carried = this.carried
    this.briefing = null
    this.carried = null
    const owing = this.owing()
    const owed = this.unansweredOwed && owing.length > 0 ? unansweredSays(owing) : null
    // In a turn that is one thread's own the others' stay owed, to the next that is not.
    this.unansweredOwed &&= owing.length < this.unanswered.length
    const before = this.heard
    const notes = this.notesNow()
    // Taken as heard before it is sent, so a prompt said meanwhile does not
    // say the same notes again.
    this.heard = notes.heard
    try {
      await this.adapter.prompt(
        ORCHESTRATOR_RUN,
        this.framing(text, [carried, briefing, owed, notes.text]),
        images,
        opts,
      )
    } catch (error) {
      this.briefing ??= briefing
      this.carried ??= carried
      if (owed) this.unansweredOwed = true
      if (this.heard === notes.heard) this.heard = before
      throw error
    }
    this.heardSaid()
  }

  /** The turn in flight is over, however it ended: whoever waited for it (`turnOver`) goes on. */
  private free(): void {
    const waited = this.freed
    this.freed = []
    for (const go of waited) go()
  }

  /** Something it did, to everyone listening. */
  private emitEvent(event: OrchestratorEvent): void {
    for (const listener of this.eventListeners) listener(event)
  }

  /**
   * The person's own words, kept verbatim until a reply has come after them
   * (`unanswered`). Out of the message as it went: under their heading where
   * Tade's own lines are above them, and whole where nothing is.
   */
  private heardFromPerson(
    message: string,
    device: string | null,
    midTurn: boolean,
  ): Unanswered | null {
    const heading = `${THEIR_WORDS}\n`
    const at = message.lastIndexOf(heading)
    const words = (at >= 0 ? message.slice(at + heading.length) : message).trim()
    if (!words) return null
    // Steered into a turn whose model is writing rather than waiting on a tool:
    // the message it is on was begun before it read these.
    const skip = midTurn && this.quietOn === null ? 1 : 0
    const one: Unanswered = { words, at: Date.now(), device, spokenSince: false, skip }
    this.unanswered.push(one)
    this.onTheirs = true
    return one
  }

  /**
   * Whether the turn in flight is on the person's own words, here or from a device of theirs: what
   * it makes is work they asked for (`theirs`). A schedule's turn, or one on an agent's news, is not.
   */
  get forPerson(): boolean {
    return this.working && this.onTheirs
  }

  /** The unanswered words the turn in flight may be told again: its own alone, where it is `apart`. */
  private owing(): readonly Unanswered[] {
    const apart = this.apart
    return apart === null ? this.unanswered : this.unanswered.filter((one) => one === apart.heard)
  }

  /** Words that never reached it are nobody's to answer. */
  private unheard(one: Unanswered | null): void {
    if (one) this.unanswered = this.unanswered.filter((each) => each !== one)
  }

  /** It said a whole message: a reply to the person's words it had read. */
  private spoke(): void {
    for (const one of this.owing() as Unanswered[]) {
      if ((one.skip ?? 0) > 0) one.skip = (one.skip ?? 0) - 1
      else one.spokenSince = true
    }
  }

  /** What Tade has to tell it and has not sent, for the one taking over (`after`). */
  get heldBack(): readonly Told[] {
    return this.held
  }

  /** The person's unanswered words, as `Orchestrator.start` hands them to the one taking over (`after`). */
  get unansweredWords(): readonly Pick<Unanswered, 'words' | 'at' | 'device'>[] {
    return this.unanswered.map(({ words, at, device }) => ({ words, at, device }))
  }

  /**
   * Whether the person's words go first: some wait to be said, or were said
   * into the turn in flight and nothing has been said back yet. What Tade
   * tells it meanwhile is held (`held`) and sent after them as one message —
   * told as follow-ups, each kept the turn going, and a device's words waiting
   * for its `idle` waited behind all of them.
   */
  private get personFirst(): boolean {
    return (
      this.personWaiting > 0 || (this.working && this.unanswered.some((one) => !one.spokenSince))
    )
  }

  /**
   * Whether what Tade has to tell it may go now: no turn in flight, none of the person's words
   * ahead of it. **Never into a turn**: a harness takes what is queued behind one a turn at a
   * time, so ten messages were ten turns, the last read half an hour after it was true.
   */
  private get freeToTell(): boolean {
    return (
      !this.working &&
      !this.personFirst &&
      !this.reminding &&
      this.compacting === null &&
      this.gone === null
    )
  }

  /** What Tade held, sent as one message once it may be (`freeToTell`). */
  private flushHeld(): void {
    if (this.held.length === 0 || this.flushing || !this.freeToTell) return
    void this.sendHeld().catch((err: unknown) =>
      // Never dropped: kept, and sent at the next chance, which an `idle` is.
      this.emitEvent({
        type: 'problem',
        text: `What Tade held back could not be sent yet, and is kept for the next chance: ${err instanceof Error ? err.message : String(err)}`,
      }),
    )
  }

  /** `flushHeld`'s sending. What could not be sent is held again, and thrown. */
  private async sendHeld(): Promise<void> {
    // The person's words a summary swallowed are said on their own first, never above Tade's.
    if (this.unansweredOwed && this.owing().length > 0) return this.summarised()
    this.flushing = true
    let went = false
    try {
      // Looked at before its place in the line is taken, so nobody waits behind the looking.
      await Promise.all(this.held.map((one) => (typeof one === 'string' ? null : one.ready())))
      const pass = await this.opened()
      const sending = this.held
      let texts: string[] = []
      try {
        // Somebody spoke meanwhile: still held, and looked at again after them.
        if (!this.freeToTell) return
        this.held = []
        texts = sending.flatMap((one) => (typeof one === 'string' ? one : (one.take() ?? [])))
        if (texts.length > 0) this.working = true
      } catch (err) {
        this.held = [...sending, ...this.held]
        throw err
      } finally {
        pass()
      }
      const over = (sent: boolean) => {
        for (const one of sending) if (typeof one !== 'string') one.settled(sent)
      }
      if (texts.length > 0) {
        try {
          await this.say(heldSays(texts), [], { whenBusy: 'queue' })
        } catch (err) {
          // Never started, so no `idle` will end it.
          this.working = false
          this.held = [...sending, ...this.held.filter((one) => !sending.includes(one))]
          over(false)
          this.free()
          throw err
        }
      }
      over(true)
      went = true
    } finally {
      this.flushing = false
      // Told while this was going, or its turn was over before the sending was.
      if (went) this.flushHeld()
    }
  }

  /**
   * Its conversation was summarised: the person's unanswered words are said
   * again, verbatim — steered into the turn in flight, or as a turn of their
   * own — once any compaction is over. Never throws: a reminder that could not
   * be sent is said where the conversation is drawn, and the words stay owed.
   */
  private summarised(): void {
    if (this.unanswered.length === 0) return
    this.unansweredOwed = true
    if (this.reminding) return
    this.reminding = true
    void this.remind()
      .catch((err: unknown) =>
        this.emitEvent({
          type: 'error',
          reason: `the person's unanswered words could not be said to it again after its conversation was summarised: ${err instanceof Error ? err.message : String(err)}`,
        }),
      )
      .finally(() => {
        this.reminding = false
        // What Tade held behind them, unless they are still to be said: the next chance tries again.
        if (!this.unansweredOwed) this.flushHeld()
      })
  }

  private async remind(): Promise<void> {
    await this.afterCompacting()
    // Said already, with whatever went to it meanwhile.
    if (!this.unansweredOwed || this.owing().length === 0) return
    // Never into a narrowed device's turn: said after it, as a turn of their own.
    while (this.leased?.how === 'remote' && !this.gone) await this.turnOver()
    if (this.gone) throw new Error(`The orchestrator is not running: ${this.gone}`)
    if (!this.unansweredOwed || this.owing().length === 0) return
    const was = this.working
    this.working = true
    this.onTheirs = true
    try {
      await this.say(REMINDED, [], was ? { whenBusy: 'steer' } : undefined)
    } catch (err) {
      this.working = was
      if (!was) this.free()
      throw err
    }
  }

  /** Settled the next time the turn in flight is over (`free`). */
  private turnOver(): Promise<void> {
    return new Promise((resolve) => this.freed.push(resolve))
  }

  /** What its conversation was told, and what of it the conversation does not hold. */
  get told(): Holding | null {
    return this.holding
  }

  /** How full its context is, as a percentage its harness last said: null before it has. */
  get context(): number | null {
    return this.full
  }

  /** Which of its conversations it talks in. */
  get session(): string {
    return this.conversation
  }

  /**
   * How large its record is, in bytes: what every start of its harness reads
   * whole. Null where its harness keeps no record Tade can name
   * (`conversation` on the adapter), or none yet — not measured is neither
   * small nor large.
   */
  async recordBytes(): Promise<number | null> {
    const replica = this.adapter.conversation
    if (!replica) return null
    const path = await replica.recordFor(this.conversation, this.cwd)
    const found = await stat(path).catch((err: unknown) => {
      // None yet is not measured; anything else is a look that failed, and says so.
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw err
    })
    return found?.isFile() ? found.size : null
  }

  /**
   * Ask it for what carries over into a fresh conversation (`handOverAsk`), as
   * a turn of its own between turns, and answer the last thing it said in it:
   * the summary, without whatever it said before reaching for a tool. Throws
   * where it was busy, stopped, failed the turn, said nothing, or had not
   * finished within `timeoutMs` — none of which is a summary to start from.
   */
  async handOver(ask: string, timeoutMs: number): Promise<string> {
    if (this.gone) throw new Error(`The orchestrator is not running: ${this.gone}`)
    if (this.working) {
      throw new Error('the orchestrator is answering, and hands over only between turns')
    }
    await this.afterCompacting()
    // What is said meanwhile waits for it, as for a compaction, rather than
    // being steered into the summary.
    let handed: () => void = () => {}
    this.compacting = new Promise<void>((resolve) => {
      handed = resolve
    })
    let carried = false
    const said: string[] = []
    const failed: string[] = []
    const offMessage = this.onMessage((text) => {
      if (text.trim() !== '') said.push(text)
    })
    const offError = this.onError((reason) => failed.push(reason))
    let offIdle: Unsubscribe = () => {}
    const over = new Promise<void>((resolve) => {
      offIdle = this.onIdle(resolve)
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => resolve('late'), timeoutMs)
      timer.unref?.()
    })
    try {
      const pass = await this.opened()
      this.working = true
      pass()
      try {
        await this.say(ask, [], { whenBusy: 'queue' })
      } catch (err) {
        // Never started, so no `idle` will end it.
        this.working = false
        this.free()
        throw err
      }
      if ((await Promise.race([over.then(() => 'over' as const), late])) === 'late') {
        throw new Error(`it had not written one after ${Math.round(timeoutMs / 60_000)} minutes`)
      }
      if (this.gone) throw new Error(`it stopped: ${this.gone}`)
      if (failed.length > 0) throw new Error(`it could not: ${failed.at(-1)}`)
      const summary = said.at(-1)?.trim()
      if (!summary) throw new Error('it said nothing')
      carried = true
      return summary
    } finally {
      this.compacting = null
      handed()
      // A thread's words that waited for it have a turn now (`askAlone`).
      if (!this.inFlight) this.free()
      // One that wrote it is about to be stopped, and hands on what is held (`heldBack`).
      if (!carried) this.flushHeld()
      clearTimeout(timer)
      offIdle()
      offError()
      offMessage()
    }
  }

  /**
   * Summarise its conversation so far, keeping its session: the same id, the
   * same conversation, only shorter — and, where its harness pins what it was
   * first told, told what this launch said. Between turns only, which is the
   * caller's to choose; a turn in flight is refused rather than cut across.
   *
   * Busy while it runs, so a phone is told *still answering* rather than
   * steering a stranger's words into it — and what you say meanwhile waits
   * for it (`afterCompacting`).
   */
  async compact(): Promise<void> {
    if (this.gone) throw new Error(`The orchestrator is not running: ${this.gone}`)
    if (this.working)
      throw new Error('the orchestrator is answering, and compacts only between turns')
    // A compaction writes to its conversation like a turn does.
    const pass = await this.opened()
    this.working = true
    pass()
    // How full it was is about the conversation before the summary, and a
    // harness may say nothing new until its next turn ends (Pi Durable): kept,
    // it reads as still full and is compacted again on every beat. Not said is
    // null — put back only if the compaction failed and nothing was said since.
    const before = this.full
    this.full = null
    const compacting = (async () => {
      try {
        await this.adapter.compact(ORCHESTRATOR_RUN).catch((err: unknown) => {
          this.full ??= before
          throw err
        })
        if (this.holding) this.holding = { ...this.holding, stale: [], known: true }
        // A summary holds no note in the words it was said: each is said
        // again with the next message.
        this.heard = []
        this.heardSaid()
        // Nor the person's words in theirs, nor what was put to it: the first
        // is said again here, the second by whoever put it (`compacted`).
        this.summarised()
        this.emitEvent({ type: 'compacted' })
      } finally {
        this.working = false
        this.compacting = null
        this.free()
        // No `idle` ends a compaction, so what was told meanwhile goes now.
        this.flushHeld()
      }
    })()
    this.compacting = compacting
    await compacting
  }

  /**
   * Once a compaction in flight is over, however it ended: whoever asked for
   * it says how. Something said meanwhile and handed over at once reached the
   * harness behind the `/compact`, and the end of the compaction was taken
   * for the end of its answer — which read as an answer of nothing. How it
   * failed is not lost here: `compact()` throws it to whoever asked for it.
   */
  private async afterCompacting(): Promise<void> {
    while (this.compacting) await Promise.allSettled([this.compacting])
    if (this.gone) throw new Error(`The orchestrator is not running: ${this.gone}`)
  }

  /**
   * Say something, with pictures if there are any. Replies arrive through `onMessage`. `skill`:
   * the one the words call (`Orchestrator.skills`), which goes to the model under them. `began`:
   * told as they go, after any turn that is a thread's own (`askAlone`).
   */
  async ask(
    text: string,
    images: readonly WorkerImage[] = [],
    opts: { skill?: SkillSaid; began?: () => void } = {},
  ): Promise<void> {
    if (this.gone) throw new Error(`The orchestrator is not running: ${this.gone}`)
    // The person's words: mid-turn they are steered into the turn, which its
    // harness reads at its next step, and what Tade tells it meanwhile waits
    // behind them (`personFirst`).
    this.personWaiting += 1
    try {
      await this.afterCompacting()
      const pass = await this.opened()
      // Kept before it is sent, so a reply quicker than the send is counted.
      const was = this.working
      const heard = this.heardFromPerson(text, null, was)
      this.working = true
      pass()
      opts.began?.()
      try {
        await this.say(text, images, opts.skill ? { skill: opts.skill } : undefined)
      } catch (err) {
        this.unheard(heard)
        // Never started, so no `idle` will end it, and everything Tade holds would wait for one.
        if (!was) {
          this.working = false
          this.free()
        }
        throw err
      }
    } finally {
      this.personWaiting -= 1
      this.flushHeld()
    }
  }

  /**
   * Say something as a turn of its own, and wait for all it says back: what a
   * thread asks, whose answer is filed there. After whatever is in flight and
   * whatever came before it, and nothing said meanwhile goes into it — two
   * questions steered into one turn were each filed the same words, in two
   * threads. **No time limit**: an answer that takes an hour is filed in an
   * hour. `text` is made as its turn begins, so what it says of now is so.
   *
   * Throws `NotAsked` where the words never reached the model, and any other
   * error, in words, where a turn began and nothing was answered.
   */
  async askAlone(
    text: () => string | Promise<string>,
    images: readonly WorkerImage[] = [],
    opts: Alone = {},
  ): Promise<string> {
    if (this.gone) throw new NotAsked(`The orchestrator is not running: ${this.gone}`)
    const ahead = this.waiting
    this.personWaiting += 1
    let waited = true
    const over = () => {
      if (!waited) return
      waited = false
      this.personWaiting -= 1
      this.flushHeld()
    }
    const going = (async () => {
      if (ahead) await Promise.allSettled([ahead])
      while ((this.inFlight || this.compacting !== null) && !this.gone) await this.turnOver()
      if (this.gone) throw new NotAsked(`The orchestrator is not running: ${this.gone}`)
      if (opts.may?.() === false) throw new NotAsked('the orchestrator is starting again')
      return this.alone(text, images, opts, over)
    })()
    // The turn and not only its sending: whoever is behind it waits until it is over.
    this.inLine(Promise.allSettled([going]).then(() => {}))
    try {
      return await going
    } finally {
      over()
    }
  }

  /** One turn that is these words' own, from its prompt to its end (`askAlone`). */
  private async alone(
    make: () => string | Promise<string>,
    images: readonly WorkerImage[],
    opts: Alone,
    sent: () => void,
  ): Promise<string> {
    const said: string[] = []
    const errors: string[] = []
    const quiet: string[] = []
    const offs = [
      this.onMessage((part) => {
        if (part.trim() !== '') said.push(part.trim())
      }),
      this.onError((reason) => errors.push(reason)),
      this.onEvent((event) => {
        if (event.type === 'quiet') quiet.push(event.tool)
      }),
    ]
    const over = this.turnOver()
    this.working = true
    let heard: Unanswered | null = null
    this.apart = { heard }
    try {
      opts.began?.()
      try {
        const text = await make()
        heard = this.heardFromPerson(text, null, false)
        this.apart = { heard }
        await this.say(text, images, opts.skill ? { skill: opts.skill } : undefined)
      } catch (err) {
        // Never started, so no `idle` will end it.
        this.apart = null
        this.working = false
        this.free()
        throw new NotAsked(err instanceof Error ? err.message : String(err))
      }
      sent()
      await over
      if (said.length > 0) return said.join('\n\n')
      if (this.gone) throw new Error(`it stopped: ${this.gone}`)
      const reason = errors.at(-1)
      if (reason !== undefined) throw new Error(reason)
      const ended = quiet.at(-1)
      throw new Error(
        ended === undefined
          ? 'it was stopped before it said anything'
          : `it ran ${ended} and ended without saying anything`,
      )
    } finally {
      // Whoever asked says what became of them, so they are never owed to another turn.
      this.unheard(heard)
      for (const off of offs) off()
    }
  }

  /**
   * How far the turn in flight reaches: what the `ToolHost` asks at every
   * call, and the window's own answer to *whose turn is this*.
   *
   * `LOCAL` between turns, which is the honest answer and not a permissive
   * one: there is no turn to narrow, and anything calling the host outside one
   * is the window's own child doing what the window asked.
   */
  get arm(): Arm {
    return this.leased ?? LOCAL
  }

  /** The sign-in it was started as, null being its harness's own: what a swap compares against. */
  get signIn(): string | null {
    return this.runningAs
  }

  /** Whether a turn is in flight, so a surface can say *still answering* rather than guessing. */
  get busy(): boolean {
    return this.working
  }

  /**
   * Why this harness cannot answer a device whose turn is narrowed, or null
   * when it can.
   *
   * Read by whatever offers the capability, so a phone is told *this harness
   * cannot be narrowed* rather than being answered by a conversation nothing
   * was holding back. Never a silent unrestricted run: `askFrom` refuses a
   * narrowed turn on the same answer. An owner's turn is never narrowed, so
   * this is nothing to one.
   */
  get unarmed(): string | null {
    return this.unarmable
  }

  /**
   * Say something a paired device asked, under an arm that narrows what the
   * turn may reach.
   *
   * Three refusals before anything is sent, and each is a sentence rather than
   * a dropped message:
   *
   * 1. **not running** — nothing to say it to;
   * 2. **this harness cannot be narrowed** (`canBeArmed`) and the turn is a
   *    narrowed one, which must never become a silent unrestricted run. An
   *    owner's turn — the person's own device, or a machine link — is answered
   *    by every gate as the keyboard's, so it needs no narrowing and is run on
   *    any harness;
   * 3. **a local arm asked for** — the one caller is the away view's own door,
   *    and the local path is `ask`.
   *
   * The pictures that came with the words go with them, as at the keyboard.
   *
   * Nothing waits for the answer. The reply streams through `onEvent` like any
   * other turn, and the lease is let go on `idle`.
   *
   * **A turn in flight is not a refusal** — this machine's own, an earlier
   * device's, or another machine's holding the conversation. A prompt sent
   * mid-turn is *steered into that turn* by every harness here, which would
   * put a device's words inside somebody else's question and its arm, so they
   * are never sent into it: they wait for it to be over and are a turn of
   * their own (`behind`), after any device's words that came before them, and
   * ahead of anything typed here once that turn is over. They are taken at
   * once rather than held in the request, because a phone's request kept open
   * for minutes is one it gives up on — and its line is in the transcript
   * already.
   */
  async askFrom(
    text: string,
    arm: Arm,
    images: readonly WorkerImage[] = [],
    began?: () => void,
    as: FromAway = {},
  ): Promise<void> {
    if (this.gone) throw new Error(`The orchestrator is not running: ${this.gone}`)
    if (this.unarmable && arm.how === 'remote') {
      throw new Error(
        `Tade cannot answer a paired device here: ${this.adapter.id} ${this.unarmable}`,
      )
    }
    if (arm.how === 'local') throw new Error('a turn asked for from away is never a local arm')
    if (this.steerable(arm)) return this.steerFrom(text, arm, images, began, as)
    if (this.inFlight || this.waiting) return this.queued(text, arm, images, began, as)
    try {
      await this.sendFrom(text, arm, images, began, as)
    } catch (err) {
      // The turn never started, so no `idle` will close it: whatever a device
      // said while the prompt was in the air, waiting on `turnOver`, goes now
      // rather than at some later idle.
      this.free()
      throw err
    }
  }

  /** A turn of this machine's is in flight, or a device's lease is still held. */
  private get inFlight(): boolean {
    return this.leased !== null || this.working
  }

  /**
   * Whether a device's words may go into the turn in flight rather than wait
   * for it to be over: the person's own (`theirs`), into a turn that is not a
   * compaction and not a narrowed device's, with nothing of a device's
   * waiting ahead of them. Their reach is the keyboard's, so a turn of the
   * keyboard's or of Tade's own reaches no further for having them in it —
   * and waiting for its `idle` was how they waited behind ten minutes of
   * someone else's tool calls on 26 December.
   */
  private steerable(arm: Arm): boolean {
    return (
      arm.how === 'owner' &&
      arm.theirs === true &&
      this.working &&
      this.apart === null &&
      this.compacting === null &&
      this.waiting === null &&
      this.leased?.how !== 'remote'
    )
  }

  /**
   * The person's own words from a device, steered into the turn in flight:
   * its harness hands them to the model at its next step, ahead of anything
   * queued after the turn, the way `tade_steer` reaches an agent. The lease
   * stays the turn's: the device reaches what the keyboard does.
   */
  private async steerFrom(
    text: string,
    arm: Arm,
    images: readonly WorkerImage[],
    began: (() => void) | undefined,
    as: FromAway,
  ): Promise<void> {
    this.personWaiting += 1
    const was = this.working
    let heard: Unanswered | null = null
    try {
      began?.()
      await as.ready?.()
      heard = this.heardFromPerson(text, arm.how === 'local' ? null : arm.device, this.working)
      this.working = true
      await this.say(
        as.message?.() ?? [cameFromAway(arm), '', wordsHeading(arm), text].join('\n'),
        images,
        { whenBusy: 'steer', ...(as.skill ? { skill: as.skill } : {}) },
      )
    } catch (err) {
      this.unheard(heard)
      this.working = was
      throw err
    } finally {
      this.personWaiting -= 1
      this.flushHeld()
    }
  }

  /** A device's words put behind the ones already waiting (`waiting`). */
  private queued(
    text: string,
    arm: Arm,
    images: readonly WorkerImage[],
    began: (() => void) | undefined,
    as: FromAway,
  ): void {
    const ahead = this.waiting
    const theirs = arm.how === 'owner' && arm.theirs === true
    if (theirs) this.personWaiting += 1
    const going = (async () => {
      try {
        if (ahead) await Promise.allSettled([ahead])
        await this.behind(text, arm, images, began, as)
      } finally {
        if (theirs) {
          this.personWaiting -= 1
          this.flushHeld()
        }
      }
    })()
    this.inLine(going)
  }

  /**
   * A device's words, sent as a turn of their own once the turn before them
   * is over — this machine's or an earlier device's. Never throws: whoever
   * asked has had their answer, so a send that fails is said where the
   * conversation is drawn.
   */
  private async behind(
    text: string,
    arm: Arm,
    images: readonly WorkerImage[],
    began: (() => void) | undefined,
    as: FromAway,
  ): Promise<void> {
    try {
      while (this.inFlight && !this.gone) await this.turnOver()
      if (this.gone) throw new Error(`The orchestrator is not running: ${this.gone}`)
      await this.sendFrom(text, arm, images, began, as)
    } catch (err) {
      as.unsent?.(err)
      const reason = `what ${byOf(whoOf(arm))} said waited for the turn before it and could not be sent: ${err instanceof Error ? err.message : String(err)}`
      for (const listener of this.eventListeners) listener({ type: 'error', reason })
      for (const listener of this.eventListeners) listener({ type: 'idle' })
    }
  }

  /** A device's words into a turn of their own, under their arm. */
  private async sendFrom(
    text: string,
    arm: Arm,
    images: readonly WorkerImage[],
    began: (() => void) | undefined,
    as: FromAway,
  ): Promise<void> {
    if (this.leased !== null || this.working) {
      throw new Error('Tade is still answering the last thing it was asked')
    }
    // **Set before the prompt is sent, and that order is the whole of it.** A
    // lease taken after the harness has the message is a window in which the
    // turn's first tool call is judged as the person's.
    this.leased = arm
    this.working = true
    began?.()
    try {
      await as.ready?.()
      const heard =
        arm.how === 'owner' && arm.theirs === true
          ? this.heardFromPerson(text, arm.device, false)
          : null
      try {
        await this.say(
          as.message?.() ?? [cameFromAway(arm), '', wordsHeading(arm), text].join('\n'),
          images,
          as.skill ? { skill: as.skill } : undefined,
        )
      } catch (err) {
        this.unheard(heard)
        throw err
      }
    } catch (error) {
      // It never started, so nothing is in flight and the host must not stay
      // narrowed: a lease nothing will ever release is an orchestrator whose
      // own tools are refused until Tade is restarted.
      this.leased = null
      this.working = false
      this.free()
      this.flushHeld()
      throw error
    }
  }

  /**
   * Say something that is not an interruption: a turn of its own when it is
   * free, and held until it is when it is not (`freeToTell`), with everything
   * else told meanwhile, as one message. What Tade tells it unasked arrives
   * this way, so it never cuts across what you asked. Settles once it is sent
   * or held: whoever told it is not kept waiting on somebody else's turn.
   */
  async tell(told: Told): Promise<void> {
    if (this.gone) throw new Error(`The orchestrator is not running: ${this.gone}`)
    if (typeof told === 'string' || !this.held.includes(told)) this.held.push(told)
    if (this.flushing || !this.freeToTell) return
    try {
      await this.sendHeld()
    } catch (err) {
      // Whoever told it hears that, and keeps it.
      const at = this.held.indexOf(told)
      if (at >= 0) this.held.splice(at, 1)
      throw err
    }
  }

  /**
   * What it could run on, as its own harness offers them — never another
   * harness's: its model is resolved by the harness it talks through, and an
   * empty answer comes back with that harness's own words for why.
   */
  models(): Promise<HarnessModels> {
    return modelsOffered(this.adapter)
  }

  /**
   * The skills a person may invoke by name here: those of `projects`, a root by name — the ones
   * this orchestrator holds, and no other — of the account it runs as, and what it was handed.
   * `taken` are the window's own commands, which are never a skill's.
   */
  async skills(
    projects: Readonly<Record<string, string>>,
    taken: Iterable<string>,
  ): Promise<SkillsHere> {
    return skillsOn(this.adapter, projects, taken, this.runningAs)
  }

  /**
   * The same before it has started, starting nothing: they are files its harness reads, so
   * opening a list costs no process and no turn. `opts` is what it would start on.
   */
  static async skillsBefore(
    opts: Pick<
      OrchestratorOptions,
      'config' | 'home' | 'runDir' | 'env' | 'adapter' | 'account' | 'extensions'
    >,
    projects: Readonly<Record<string, string>>,
    taken: Iterable<string>,
  ): Promise<SkillsHere> {
    const adapter = adapterFor(opts)
    if (!adapter) return { skills: [], why: 'Tade has no harness of the name it is set to run on' }
    const handed = opts.extensions?.extras.skills ?? []
    return skillsOn(adapter, projects, taken, runsAs(opts), handed)
  }

  /** A model said the way people say it, among its harness's. Throws what to ask. */
  async resolveModel(said: string): Promise<{ provider: string; id: string }> {
    const found = await this.adapter.resolveModel(said)
    if (!found.ok) throw new Error(found.reason)
    return { provider: found.provider, id: found.id }
  }

  /** Why it is not running, or null while it is. */
  get stopped(): string | null {
    return this.gone
  }

  /** The model it is actually thinking with, as the harness reports it. */
  model(): Promise<WorkerModel | null> {
    return this.adapter.modelOf(ORCHESTRATOR_RUN)
  }

  /**
   * Stop the turn it is on, and nothing else.
   *
   * Interrupting is not stopping: the process stays up, its session id does
   * not change, and the next thing you say carries on the same conversation —
   * which is the whole difference between this and `stop()`. What it managed
   * to say before you cut it off is already in the conversation and stays
   * there, so it knows what it was doing when you interrupted it.
   *
   * Whether its harness can do this mid-turn is declared (`capabilities.abort`)
   * and read through `offer()`; a harness that cannot says so rather than
   * being asked and quietly doing nothing.
   */
  async interrupt(): Promise<void> {
    if (this.gone) throw new Error(`The orchestrator is not running: ${this.gone}`)
    await this.adapter.abort(ORCHESTRATOR_RUN)
  }

  /**
   * How hard it thinks, from its next reply on. Asked of the process it is
   * already in — unlike a model, which it is restarted on — so the
   * conversation carries on mid-sentence.
   */
  async setThinking(level: ThinkingLevel): Promise<void> {
    if (this.gone) throw new Error(`The orchestrator is not running: ${this.gone}`)
    await this.adapter.setThinking(ORCHESTRATOR_RUN, level)
  }

  /**
   * Say something and wait for the answer, for surfaces that speak in turns.
   *
   * Bounded on purpose: a surface that waits forever on a thinking agent is a
   * surface that has hung, and saying so is better than looking broken.
   */
  async askFor(
    text: string,
    timeoutMs = 120_000,
    images: readonly WorkerImage[] = [],
    opts: { skill?: SkillSaid; began?: () => void } = {},
  ): Promise<string> {
    // Listened for only once a compaction is over: whatever it does is not
    // this answer, and its end is not this answer's end. The person's words
    // all the while, so nothing of Tade's goes ahead of them (`personFirst`).
    this.personWaiting += 1
    try {
      await this.afterCompacting()
    } finally {
      this.personWaiting -= 1
    }
    const parts: string[] = []
    const errors: string[] = []
    // The tool a turn that said nothing ended on. A list, like the two above,
    // so what the callback does is push rather than assign: a captured `let`
    // narrows to its initial value at the read and the answer is lost.
    const quiet: string[] = []
    const offs: Unsubscribe[] = []
    const settled = new Promise<void>((resolve) => {
      // Listened for only as its words go: what a thread's own turn says before that is the
      // thread's answer, and its end is not this one's.
      opts = {
        ...opts,
        began: () => {
          offs.push(
            this.onMessage((part) => parts.push(part)),
            this.onError((reason) => errors.push(reason)),
            this.onEvent((event) => {
              if (event.type === 'quiet') quiet.push(event.tool)
            }),
            this.onIdle(resolve),
          )
        },
      }
    })
    try {
      await this.ask(text, images, opts)
      const timer = new Promise<'slow'>((resolve) => {
        const handle = setTimeout(() => resolve('slow'), timeoutMs)
        handle.unref?.()
      })
      if ((await Promise.race([settled.then(() => 'done' as const), timer])) === 'slow') {
        return parts.join(' ').trim() || 'Still thinking about that one.'
      }
      if (this.gone && parts.length === 0) return `The orchestrator stopped: ${this.gone}`
      // Said as a sentence, never a provider's code and a model id (`failedAnswer`): a surface
      // that speaks in turns is somebody listening, not the window's transcript.
      if (parts.length === 0 && errors.length > 0) return failedAnswer(errors.at(-1) ?? '')
      const answer = parts.join(' ').trim()
      // The one thing a surface that speaks in turns must never be handed is
      // an empty string, which it can only read as "still thinking" and say
      // nothing at all about — which is how a quiet turn reached a voice as
      // literal silence, with the window's own line about it sitting on a
      // screen nobody was looking at. Only in place of an empty answer:
      // whatever it did say before reaching for the tool has already been
      // said out loud, and saying it twice is its own bug.
      const ended = quiet.at(-1)
      if (answer === '' && ended) return wentQuiet(ended)
      return answer
    } finally {
      for (const off of offs) off()
    }
  }

  onMessage(listener: (text: string) => void): Unsubscribe {
    this.messageListeners.add(listener)
    return () => this.messageListeners.delete(listener)
  }

  /** Fires when a turn ends in an error the model could not get past. */
  onError(listener: (reason: string) => void): Unsubscribe {
    this.errorListeners.add(listener)
    return () => this.errorListeners.delete(listener)
  }

  /** Which tool it reached for, so a surface can show its working. */
  onTool(listener: (tool: string) => void): Unsubscribe {
    this.toolListeners.add(listener)
    return () => this.toolListeners.delete(listener)
  }

  /** Everything it does, as it does it. */
  onEvent(listener: (event: OrchestratorEvent) => void): Unsubscribe {
    this.eventListeners.add(listener)
    return () => this.eventListeners.delete(listener)
  }

  /** Fires when it has finished and is waiting on you. */
  onIdle(listener: () => void): Unsubscribe {
    this.idleListeners.add(listener)
    return () => this.idleListeners.delete(listener)
  }

  async stop(): Promise<void> {
    await this.adapter.shutdown()
    // Whoever waits for a turn of it would wait forever, whether or not its harness said it ended.
    this.gone ??= 'it was stopped'
    this.free()
  }
}
