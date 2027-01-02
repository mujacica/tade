import type { DeclaredReach, Door, Holds, Routing } from '@tade/core'
import type { Advice, AdviseRequest } from './advise.ts'
import type { DescribeRequest, Section } from './describe.ts'
import type { Hold, HoldRequest } from './hold.ts'
import type { ExtensionWatch } from './watch.ts'

// The TadeExtension port: something Tade can do that it was not built
// knowing about — check a project's dependencies, read its errors in Sentry.
//
// An extension is harness-neutral. It declares tools as plain JSON Schema and
// runs them in the window's own process, and each harness is handed them in
// its own terms: pi as registered tools that call back to Tade, a harness
// that speaks MCP as a server. What only a harness can do — a pi skill, a pi
// extension with its own UI — an extension ships alongside, by harness id, and
// it is loaded there as the harness's own. Nothing here names a harness's
// private vocabulary except those keys.

/** A JSON Schema object, which is what every harness's tool parameters are underneath. */
export type JsonSchema = Record<string, unknown>

/** Somewhere a result points: an issue, a trace, a changelog. Clickable wherever it is shown. */
export interface Link {
  title: string
  url: string
}

/** A project Tade has been told about. */
export interface ProjectRef {
  name: string
  /** Absolute. */
  root: string
  /** How its work is checked, when the config says. */
  test?: string
  /** Tade's name stays out of what is put in its repository and on its forge (`noAttributionFor`). */
  noAttribution?: boolean
}

/**
 * Who asked for a tool: the orchestrator, an agent working somewhere, you,
 * from the window — or a watch of Tade's own looking on a clock (`mcp.poll`),
 * for a project, which may call only a brokered server's tools and of those
 * only what its catalogue says only reads (`pollProblem`).
 *
 * `pressed` is a person's button on a task, in the window or the away view: run
 * where that task's agent works and answered to the person, who sees every
 * project (`agentProject`). An agent's own call never has it.
 */
export type Caller =
  /**
   * `projects` are all it may hear of, where something is kept from it: each call is then
   * about one of them, which the host settles as `project` and holds it to (`scope.ts`).
   */
  | { kind: 'orchestrator'; projects?: readonly string[]; project?: string }
  | { kind: 'agent'; task: string; project: string; cwd: string; pressed?: true }
  | { kind: 'you' }
  | { kind: 'watch'; watch: string; project: string }

/** Who a tool is offered to. */
export type Audience = 'orchestrator' | 'agent'

/** What an extension's icon is of, for any surface to draw in its own set: never a picture of its own. */
export type ExtensionIcon =
  | 'check'
  | 'package'
  | 'eye'
  | 'thought'
  | 'diff'
  | 'alert'
  | 'usage'
  | 'globe'
  | 'inbox'
  | 'file'
  | 'forward'

/** One setting an extension reads from `extensions.<name>` in the config. */
export interface ExtensionSetting {
  key: string
  /** What it means, in a sentence: shown wherever the setting is. */
  means: string
  /**
   * `secret` is a credential — an API key, a token. It is a setting like any
   * other and is written into `config.yaml`, which `0600` keeps from other
   * people — and any agent you run can read it too: agents run as you, and
   * nothing sandboxes them (`KEYS_AND_AGENTS`), so a key kept out of the file
   * is one exported as its variable instead. What marks it is that it is
   * drawn in its own field, that an environment variable wins over it, and
   * that you read it with `ctx.secret` rather than out of `ctx.settings`, so
   * the two can never disagree about which is live.
   */
  kind: 'string' | 'boolean' | 'number' | 'list' | 'map' | 'secret'
  /** For a `boolean`: what it is where nothing is set, so a switch can be drawn as it stands. */
  unset?: boolean
  /**
   * For a `secret`: the environment variable it has always been read from,
   * or several, in order. Whatever is set there wins over what was pasted, so
   * a machine that works today goes on working exactly as it does.
   */
  env?: string | readonly string[]
  /**
   * For a `secret`: the setting somebody names a different environment
   * variable in (`key_env`), for an extension that offers one.
   */
  envFrom?: string
  /**
   * How far the orchestrator reaches into it (`settingReach`, `declaredReach`),
   * and the sentence the person is told when their words are asked for:
   * `asked` changes it when a line of theirs names it, and `never` refuses it
   * whatever they say. Since 2026-12-17 every setting is `asked` unless the
   * extension says otherwise — the person opened these to their own words —
   * so what matters most here is the sentence: where it sends anything, who it
   * reads as, what an agent or a watch may do on its own. A `secret`'s value is
   * never the orchestrator's, whatever is said here (`credentialAt`).
   */
  reach?: DeclaredReach
}

/** A credential, and where it came from — the place, never a second copy of the value. */
export interface SecretFound {
  value: string
  /** How to say where it came from: `$TYPESAFE_API_KEY`, `config.yaml`. */
  from: string
}

/** What a tool answers: words for whoever asked, and where they point. */
export interface ToolAnswer {
  /** Markdown, for a model or a person to read. */
  text: string
  /** The answer in a sentence, for saying out loud; the first line of the text when not given. */
  said?: string
  links?: readonly Link[]
  /** The same answer as data, for a caller that is a program. */
  data?: unknown
  /** Why a list's data is incomplete or stale. A tool failure itself throws. */
  problem?: string
}

export interface ExtensionTool {
  /** Starts with the extension's name and an underscore: `sentry_issues`. */
  name: string
  /** Written for the model that chooses it: when to use it, and what comes back. */
  description: string
  /**
   * What a person calls it, where that is not its name in words: an MCP server's own `title`
   * for its tool. Drawn beside its server's name wherever a call is shown; never handed to a model.
   */
  title?: string
  /** The MCP server it is brokered from, where it is one: drawn as whose the tool is. */
  server?: string
  parameters: JsonSchema
  /** Who may call it. */
  for: readonly Audience[]
  /**
   * Its `project` input may name something of an outside service's as well as a
   * project here, so an agent's is left to the tool: it answers only what
   * `agentProject` allows, and refuses the rest as `NO_SUCH_PROJECT`.
   */
  placesProject?: boolean
  /**
   * How long a call may go on before it is stopped and given up on, for a tool
   * that bounds its own work and needs more than the ten minutes every other
   * tool gets. An agent's side waits only so long (`TOOL_CALL_MS`), so it stays
   * below that.
   */
  deadlineMs?: number
  run(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolAnswer>
}

/** A button in the window, a line in ctrl+k, a `tade extensions run`: one tool with its input. */
export interface ExtensionAction {
  id: string
  /** What it does, as a button says it: "Check dependencies". */
  title: string
  /** The verb its press says beside its title, where `Run` is not it: `Update`, `Show`. */
  press?: string
  /** What pressing it does, in a plain line. */
  about?: string
  tool: string
  input?: Record<string, unknown>
  /** It works on a project, which is the one you are in. */
  project?: boolean
  /**
   * What someone says to run it straight away, matched against the whole
   * utterance: "how much is Tade using". Heard this way it needs no model,
   * so keep them narrow — anything looser belongs to the orchestrator.
   */
  heard?: readonly RegExp[]
}

/** One thing worth hearing in the brief, and what to ask about it. */
export interface BriefItem {
  /** A clause, said as part of a sentence: "Sentry has 3 new issues in checkout". */
  said: string
  /** What to ask the orchestrator, offered as a suggestion: "Look at them and say which to fix". */
  ask?: string
  links?: readonly Link[]
}

/**
 * One finding a judge raised about one agent's change, and what became of it:
 * what the agent said, and that somebody decided. Never the verdict's own
 * sentence — that cites somebody's code and belongs to the calibration — and a
 * probability is carried to be shown as one, never to order or count anything.
 */
export interface JudgeFinding {
  /** Stable for ever: the same question about the same change is one finding. */
  key: string
  /** The question's own id. */
  question: string
  /** The question in its own words, where its judge says them. */
  asked?: string
  project: string
  /** The tasks whose work the change was. */
  tasks: readonly string[]
  /** When the reading that raised it was made. */
  at: number
  probability: number
  /** The file it was highest about, repository-relative. */
  file: string
  /** Whether the newest reading of that change still raises it. */
  stillThere: boolean
  /** What the agent whose change it was said: testimony, never a verdict. */
  account: { did: 'fixed' | 'not real'; said: string; at: string } | null
  /** That somebody judged it, and which way. */
  verdict: { was: 'confirmed' | 'false positive'; at: string } | null
}

/**
 * One reading of a change by a judge, whatever it raised: so a change nobody
 * read is told from one that was read and raised nothing.
 */
export interface JudgeReading {
  project: string
  /** The tasks whose work the change was. */
  tasks: readonly string[]
  at: number
  /** The commit it read up to. */
  head: string
  files: number
  /** What it left out, in its own words; null where it read all of it. */
  part: string | null
}

/** Something on screen an extension knows how to open: a Sentry short id, say. */
export interface Linker {
  /** A regular expression, as source; every match is a link. */
  pattern: string
  /** The address, with `$&` for what matched. */
  url: string
}

/** What harness-native pieces go along with an extension, by harness id. */
export interface HarnessPieces {
  /** Native extension modules, relative to the extension's folder. */
  extensions?: readonly string[]
  /** Skill folders or files, relative to the extension's folder. */
  skills?: readonly string[]
  /** In place of `skills` where the project keeps Tade's name out (`ProjectRef.noAttribution`). */
  plainSkills?: readonly string[]
}

/** One thing to fill in while setting an extension up: a key under `extensions.<name>`. */
export interface SetupField {
  key: string
  label: string
  /** A sentence under the field: what it is for, where to find it. */
  help?: string
  placeholder?: string
  /**
   * `text` is one value; `list` is values separated by commas; `map` is
   * names each with a value, like which Sentry project each of yours reports
   * to, filled in a row each; `flag` is on or off; `secret` is a credential, shown as
   * itself so it can be checked — declare it as a `secret` setting too.
   */
  kind: 'text' | 'list' | 'map' | 'flag' | 'secret'
  /**
   * For a `map`: what its names are. `projects` is Tade's projects, so a
   * surface offers the open ones as rows to add; unset, a name is whatever is
   * typed (a host, say).
   */
  keys?: 'projects'
  /** For a `map`: whether one name may have several values (`web=web-app+web-edge`). */
  several?: boolean
  /** Values to offer, looked up when asked: the organizations a token can see. */
  choices?(ctx: ExtensionContext): Promise<readonly string[]>
}

/**
 * How to set an extension up, in the window: what it needs in words, the
 * settings to fill in — a key among them, as a `secret` field — and where to
 * go for what has to be got somewhere else.
 */
export interface ExtensionSetup {
  /** Steps, in markdown, in the order to take them. */
  guide: readonly string[]
  fields?: readonly SetupField[]
  links?: readonly Link[]
}

/**
 * The one command that puts on this machine what an extension is missing, for
 * a button beside its setup. Never run behind anybody's back: the window types
 * it into a terminal put in front of somebody, as an update is.
 */
export interface ExtensionInstall {
  /** As the button says it: "Install Playwright". */
  title: string
  /** Exactly what is typed, shown before it is pressed. */
  command: string
}

/**
 * A tool call an agent is held at, offered for a second reading.
 *
 * Tade has already made up its own mind about it — `decided` is what its rules
 * say, and they are pure, table-tested and the thing that actually answers.
 * This is asked beside them, about the commands nobody wrote a rule for.
 */
export interface CautionRequest {
  project: string
  /** The task whose agent asked, where there is one. */
  task: string | null
  /** Where that agent works. Everything outside it is somebody else's. */
  worktree: string
  /** The tool it called, in its harness's words. */
  tool: string
  /** The command, where the call is one; null when it is not. */
  command: string | null
  input: Readonly<Record<string, unknown>>
  /** What Tade made of it on its own, before anybody else read it. */
  decided: { tier: 'auto' | 'soft' | 'hard'; rule: string; reason: string }
  /** Dropped when the answer is no longer wanted: an agent is waiting on this. */
  signal: AbortSignal
}

/**
 * What a second reading adds, or null for nothing to add.
 *
 * It may only ever be stricter than what Tade decided: there is no `auto` to
 * answer with, nothing here allows anything, and an answer that is not
 * stricter changes nothing at all. `reason` is one clause a person reads —
 * whatever produced it, what reaches them is a sentence somebody wrote.
 */
export interface CautionAnswer {
  tier: 'soft' | 'hard'
  reason: string
  /** What answered, and which version of it: kept with the record. */
  version?: string
}

/**
 * A sentence somebody typed into search, and the things it could have meant.
 *
 * Every choice is something the window already has in its list: this asks
 * which of them was meant, never what else could be done. Nothing that comes
 * back is run — it is shown, and the person still chooses.
 */
export interface MeantRequest {
  /** What they typed, exactly as they typed it. */
  said: string
  /**
   * What it could be: the words the person would see, and what is happening
   * about each — what an agent is doing, what it was asked for, what queued
   * work waits on.
   *
   * `about` is the half that makes a sentence answerable: "the agent on test
   * coverage" is in nobody's name. It is also the half that leaves the
   * machine, so the window bounds how much of it there is and a person decides
   * whether any of it is offered at all (`surfaces.search.context`) — with it
   * off, every choice arrives with none, which is a question worth asking and
   * a narrower one.
   */
  choices: readonly { id: string; label: string; detail?: string; about?: string }[]
  /** Dropped when the answer is no longer wanted: somebody is watching the box. */
  signal: AbortSignal
}

/** What an open window can do for an extension that nothing else can. */
/**
 * What one agent has been doing lately, as the window watched it happen: the
 * tools it ran and how its turns ended. A reading, not a record — it goes back
 * as far as the window has been open and no further, and nothing here is in
 * the journal.
 */
export interface AgentDoing {
  task: string
  project: string
  /** When the run started. */
  startedAt: number
  /** Whether it is mid-turn, as it last said. */
  turn: 'running' | 'idle' | 'unknown'
  /** The last tools it ran, oldest first. */
  did: readonly { at: number; tool: string; about: string; ok: boolean | null }[]
  /**
   * How its last turns ended, oldest first, and whether each got anywhere — a
   * file written, or a call that had failed before working — where the window
   * saw the whole turn (`moved`).
   */
  ends: readonly { at: number; status: 'ok' | 'error' | 'aborted'; moved?: boolean }[]
}

/** A sign-in something is run as: `account` null for the harness's own, `folder` where it is kept. */
export interface SignIn {
  account: string | null
  /** Null for the harness's own, which is wherever Tade's environment says. */
  folder: string | null
  /** What it runs on where that is not a Claude plan: `an API key` (`notClaudePlan`). */
  notClaude?: string
  /** Asked about a project linked to accounts: whether this is one of them. */
  linked?: boolean
}

/** Who a model about to be told something runs as, where whoever starts it says (`SignIn`). */
export type RunsAs = Pick<SignIn, 'account' | 'notClaude'>

export interface ExtensionWorkbench {
  /**
   * Put an agent to work on something — in the project's checkout or a
   * worktree of its own, as the person has Tade set up: the context written
   * where it will read it, the links kept with the task, and `prepare` given
   * the directory it will work in before it starts, for changes it should
   * begin from.
   */
  startAgent(request: {
    project: string
    title: string
    prompt: string
    context?: string
    links?: readonly Link[]
    prepare?: (worktree: string) => Promise<void>
    /** Who asked for it. Filled in by Tade with the extension's name; an extension's own is replaced. */
    by?: string
    /** A tree nobody else is in, whatever the project says. See `WatchAgent.alone`. */
    alone?: boolean
  }): Promise<{ task: string; worktree: string }>
  /** Tade's own process: the window. */
  readonly pid: number
  /**
   * What Tade is running: every lane, with the task it belongs to and its
   * process. `lost` is one that was running when Tade last closed and that the
   * window opens again where it left off — not there yet, and not gone either.
   * Only one it will open is marked (`Agents.forExtensions`): a lost lane the
   * window leaves shut is gone, however long the registry keeps it.
   */
  lanes(): readonly {
    id: string
    task: string
    kind: string
    pid: number | null
    alive: boolean
    lost?: boolean
  }[]
  /**
   * What each agent has been doing lately. For reading whether an agent is
   * getting anywhere; there is nothing here to act with, and acting on what it
   * says is somebody else's — a person's, or the orchestrator's.
   */
  agents(): readonly AgentDoing[]
  /**
   * A task's work brought to the project's own repository where it is not
   * there already: a boxed agent's branch fetched out of its box, as it is
   * after every turn (design §6.2). Nothing to do for an agent on this
   * machine, whose branch is already in the repository, and a window with no
   * boxes may leave it out. What could not be brought is written down as a
   * warning, never thrown, and said: null where it was brought back or there
   * was nothing to bring, and otherwise why not — and then the repository's
   * branch is not the agent's work, so nothing may push or read it as that.
   */
  bringBack?(task: string): Promise<string | null>
  /**
   * The tasks in a project whose rule is `settled` — finished when the review
   * each opened is merged or closed — and that have not finished yet: what a
   * look at a forge is for, and none is a look that spends nothing.
   */
  settling?(project: string): Promise<readonly string[]>
  /**
   * The tasks in a project that opened a review nobody has said settled yet, each with its
   * branch, whatever finishes them: that one merged is said on the person's to-do list.
   */
  reviewing?(project: string): Promise<readonly { task: string; branch: string }[]>
  /**
   * That a forge said a task's review was merged or closed, written down once
   * (`review_settled`). A fact and nothing more: the task's own rule is what
   * finishes it, in the window, as every rule does.
   */
  settled?(
    task: string,
    review: { state: 'merged' | 'closed'; url: string; number?: number },
  ): Promise<void>
  /**
   * That a task's review was opened, written down once its forge has made it (`review_opened`):
   * what the thread its work was asked for in says. A window with no journal may leave it out.
   */
  opened?(
    task: string,
    review: { url: string; number: number; title: string; branch: string },
  ): Promise<void>
  /**
   * The tasks in a project waiting on CI (`tade_wait` for `ci`) whose wait is
   * still open: each with the wait's id and the branch its work is on — null
   * where it works in the project's own checkout, on whatever that is on.
   * None is a look that spends nothing.
   */
  ciWaiting?(project: string): Promise<readonly CiWaiting[]>
  /**
   * That a forge said CI on a waiting task's commit finished, written down once
   * per wait (`ci_settled`): what wakes the wait. A fact and nothing more.
   */
  ciSettled?(task: string, ci: CiSettled): Promise<void>
  /**
   * A way to run a line in a task's box, in its checkout, through the node
   * that holds it: how a tool does for an agent in a box what it would do in
   * the agent's folder here — run the project's own checks — without the
   * box's code ever running outside it. Null where no box here holds the task;
   * a window with no boxes may leave it out.
   */
  inBox?(task: string): Promise<BoxShell | null>
  /** Whether its agents work in boxes (a Tade Server): their code is never run outside one. */
  boxes?(): boolean
  /**
   * Say a few words to a task's agent where it is running, as Tade's own and
   * never the person's: false where no agent is there to read them. Material
   * for the agent, never an order; a window with no agents may leave it out.
   */
  tell?(task: string, words: string): Promise<boolean>
  /**
   * Leave a command running for a task's agent and answer at once: work of
   * minutes its turn need not wait on. It is drawn and stopped as every
   * background job is, its last printed line is what the agent's live message
   * says, it goes on while Tade is closed, and the agent is told how it ended
   * and the end of what it printed. One at a time for a task: throws where one
   * runs already. `minutes` is when it is stopped; no limit where left out. A
   * window that holds no jobs may leave it out.
   */
  startJob?(
    task: string,
    job: { what: string; command: string; cwd: string; minutes?: number },
  ): Promise<{ id: string }>
  /** End what a task's agent left running; false where nothing is. */
  stopJob?(task: string): Promise<boolean>
  /**
   * The sign-in a task's agent runs as; with no task, the one a project's new
   * agents would; with neither, the orchestrator's. For a tool that does
   * something as whoever asked. Throws, in words that say what to do, where it
   * cannot be used from here. A window with no accounts may leave it out.
   */
  signIn?(about: { task?: string; project?: string }): Promise<SignIn>
  /**
   * The files each agent's harness said it wrote while this window watched, by
   * task, as whole paths or paths from where it works: what names whose an
   * uncommitted file in a shared checkout is, since git cannot. Evidence only —
   * a file nobody is listed against is nobody Tade can say, never nobody's. A
   * window with no agents may leave it out.
   */
  wrote?(): ReadonlyMap<string, readonly { path: string; at: number }[]>
  /**
   * Write down that Tade made an agent's commit past a shared checkout's red
   * commit hook, because the hook passed on exactly that commit's tree
   * (`commit_let_through`): the commit, the paths, the sentence it carries, and
   * whose files the checkout is red over. A window with no journal may leave it out.
   */
  letThrough?(
    task: string,
    said: {
      project: string
      sha: string
      paths: readonly string[]
      sentence: string
      run: string
      breaking: readonly { path: string; tasks: readonly string[] }[]
      told: readonly string[]
    },
  ): Promise<void>
  /**
   * Put a question in the person's Inbox (`question_asked`, `by: tade`): an
   * id that stays the same for the same thing, so asking twice is one item.
   * Their answer goes to the orchestrator, never back to the extension, so
   * nothing an extension asks can act on the answer by itself.
   */
  ask?(question: {
    id: string
    task: string | null
    question: string
    options: readonly string[]
    /**
     * The Inbox item it is about, by its key (`blocked:<task>`), so the two are
     * one item: a gate's red verdict and the stop it holds the task at.
     */
    about?: string
  }): Promise<void>
  /**
   * Say where a finished task stands with a gate this extension keeps on it
   * (`@tade/core`'s `gate.ts`), on the task's own journal lines: a look begun,
   * or what it came to. Only ever a hold — while it checks, and while its
   * verdict is red and nobody has settled it, the task does not count as
   * finished — and filled in with the extension's name by Tade. A window with
   * no journal may leave it out.
   */
  gate?(task: string, said: GateSaid): Promise<void>
  /**
   * Put a finished task's agent back to work with these words, as Tade's: its
   * own agent, opened again on its own conversation where the task is still
   * there. Where the task was removed, a new one is made from its record —
   * what it was asked, its branch where that is still there, these words —
   * and started, its name the old one's with `-again`. An agent still running
   * on it is told the words instead (`steered`), never refused. Answers which
   * task it is now. A window with no agents may leave it out.
   */
  sendBack?(
    task: string,
    words: string,
  ): Promise<{ task: string; again: boolean; steered?: boolean }>
  /**
   * This machine's Tade as a device would read it now, copied once and never
   * updated: the glance its Away says, where each project stands, and the
   * newest journal lines its streams carry, each already shaped as `tade/1`
   * sends it (`@tade/protocol`'s `Glance`, `ProjectStanding`, `Item`) and
   * cleaned as Away cleans them. What a gate serves an app it looks at, so
   * the app is judged against the person's real work rather than a fixture.
   * A window with no Away may leave it out.
   */
  frozen?(): Promise<FrozenTade>
}

/** A copy of this machine's Tade as `tade/1` says it (`ExtensionWorkbench.frozen`); read against the protocol's schemas by whoever serves it. */
export interface FrozenTade {
  /** When it was copied. */
  at: number
  /** What waits on the person and how each queue stands, or why it could not be said. */
  glance: unknown
  /** Where each project stands past its tasks, by name, or why not. */
  standings: Readonly<Record<string, unknown>>
  /** The newest lines its streams carry, oldest first, as items. */
  lines: readonly unknown[]
}

/** What a gate says about one finished task (`ExtensionWorkbench.gate`). */
export type GateSaid =
  | {
      kind: 'checking'
      run: string
      /** Why it looks, in a clause: "it changed 3 UI files". */
      why: string
      /** When the look stops holding if it never ends: a window that closed under it. */
      until: number
      /** Filled in by Tade with the extension's name; anything given is replaced. */
      gate?: string
    }
  | {
      kind: 'judged'
      run: string
      /** The check row's state: only `failed` holds the task. */
      state: string
      summary: string
      /** Each point that wants somebody, a short line each. */
      points: readonly string[]
      /** Where the shots and the whole verdict are, outside the task's folder; null for none. */
      shots: string | null
      /** Who settles a red: unsaid, the person. */
      decides?: 'orchestrator' | 'person'
      gate?: string
    }
  | {
      /** The orchestrator passed a red that was its to decide on to the person. */
      kind: 'passed'
      run: string
      why: string
      gate?: string
    }
  | {
      /** Its red verdict overruled, or the task sent back: it holds no more. */
      kind: 'settled'
      run: string
      how: 'overruled' | 'sent back'
      /** The words of whoever decided. */
      said: string
      /** Whose decision it was: an agent's never is. */
      decided: 'orchestrator' | 'person'
      /** Who carried it out: `orchestrator`, `you`. */
      by: string
      /** What the orchestrator looked at before it overruled. */
      looked?: string
      gate?: string
    }

/** One task waiting on CI, as `ExtensionWorkbench.ciWaiting` answers. */
export interface CiWaiting {
  task: string
  /** The wait's id, which the line it leads to names. */
  wait: string
  /** The branch its work is on, or null for the project's own checkout. */
  branch: string | null
}

/** What a forge said CI on one commit came to, once it finished. */
export interface CiSettled {
  wait: string
  state: 'passed' | 'failed'
  commit: string
  branch: string
  /** The checks that did not pass. */
  failed: readonly string[]
}

/** A task's box, as a tool may run a line in it (`ExtensionWorkbench.inBox`). */
export interface BoxShell {
  /** Where its lines run, as a record names it. */
  readonly host: string
  /** Its checkout, as a path in the box: what a line's `cwd` is under. */
  readonly root: string
  /** Whether a line's `signal` stops it in the box, with what it started there. Unsaid is no. */
  readonly stops?: boolean
  /** A line run to its end by a shell in the box, and how it ended. Throws only where the box cannot be asked. */
  run(
    line: string,
    options: {
      cwd?: string
      ms: number
      env?: Readonly<Record<string, string>>
      signal?: AbortSignal
    },
  ): Promise<{ code: number | null; timedOut: boolean; output: string; cut: number }>
}

/** A short word or figure with its own colour: the only painted thing a row has. */
export interface RowMark {
  text: string
  tone?: 'quiet' | 'good' | 'warning' | 'bad'
}

/**
 * A row an extension keeps in the window: what it is, how it is going, and
 * where clicking it goes. The window draws it and knows nothing else about
 * it — which is what keeps the sidebar from having to learn what a forge is.
 *
 * It is drawn as **two rows**, which is what every other item down the side
 * is: the name and what it *is* on the first, the figures it *counts* on the
 * second. One row made the two fight for the same columns, and the name lost —
 * `#418  …     draft ✗ checks` is what a review looked like in a side twenty-
 * eight columns wide. Which half a thing goes in is the whole of the contract:
 * `marks` say what it is and whether it wants somebody, `figures` say what it
 * adds up to.
 */
export interface ListRow {
  /** Stable, so the cursor stays on the same row across polls. */
  id: string
  title: string
  /**
   * What it is called on its own, in front of the title: `#412`. Kept apart
   * from the title so nothing has to split a drawn string back up to find it —
   * which is what the ACTIONS page used to do, on two spaces.
   */
  label?: string
  /** A few words to the right: a repository, a branch, a time. */
  note?: string
  /** Short marks, drawn in order on the first row: `draft`, `merged`, `you`. */
  marks?: readonly RowMark[]
  /**
   * The figures under it, drawn in order on the second row: what the checks
   * came to, what the verdicts came to, what is blocking it. Never a sentence
   * — this is two rows of marks and figures, not a paragraph.
   */
  figures?: readonly RowMark[]
  /**
   * How long it has been whatever it is, as the moment it began and the word
   * for what that is: `{ since, says: 'open' }` is drawn `3h open`.
   *
   * The moment, never the figure: the window draws four times a second and a
   * list is polled once a minute, so an elapsed time worked out at the poll is
   * a minute stale every time it is read.
   */
  age?: { since: number; says: string }
  links?: readonly Link[]
  /** What a click runs, if anything: one of the extension's own tools. */
  opens?: { tool: string; input?: Record<string, unknown> }
  /** The Tade task this row is about, when it is about one. */
  task?: string
  /**
   * The project whose work it is, so the window draws it down that project's
   * side and nowhere else. The extension's answer, because only it can say:
   * it polls everything at once, and which project a thing belongs to is a
   * fact about the thing, not about which list it came back in.
   *
   * Absent is **"nobody here can say"**, and such a row is drawn in every
   * project rather than in none — a row hidden everywhere is a row nobody can
   * find, which is worse than one in the wrong place.
   */
  project?: string
}

/**
 * One row in full, for the window to put in front of somebody: what it is,
 * what it adds up to, and where it goes.
 *
 * It is asked for when a row is **clicked** and never on a poll, because in
 * full is what costs — a review's checks and its verdicts are their own
 * requests. So the list stays one cheap poll and the detail is an act.
 *
 * The window knows nothing about what is in one: a heading, marks, groups of
 * marks, label-and-value facts, and links. A forge, an issue tracker and a
 * dependency all describe themselves in that and the window draws all three
 * the same way.
 */
export interface RowSummary {
  /** What it is called, in full: the heading of the window it opens in. */
  title: string
  /** Under the heading: what it is, and whether it wants somebody. */
  marks?: readonly RowMark[]
  /**
   * Named sets of marks, each its own small heading: the checks that ran, the
   * verdicts given. A group with nothing in it says so rather than going —
   * "nothing has run" is an answer, and an absent heading is not.
   */
  groups?: readonly { label: string; marks: readonly RowMark[]; note?: string }[]
  /** Label and value, in order: the branches, the task, who wrote it. */
  facts?: readonly { label: string; value: string; tone?: RowMark['tone'] }[]
  links?: readonly Link[]
}

/**
 * A section an extension keeps in the sidebar: cheap, cached, and never on
 * the draw path. A section with nothing in it and nothing wrong is not drawn
 * at all — an empty heading is a row of nothing.
 */
export interface ExtensionList {
  /** Its name in the extension: `mine`. In the window it is `<extension>.<id>`. */
  id: string
  /** The section's heading: `REVIEWS`. */
  title: string
  /** How often it may be asked again, at the most: `60s`. The window never asks faster. */
  every: string
  /** How long one ask may take before the last good rows are kept, with the problem. */
  timeoutMs?: number
  /** Filters the section offers, the first being the default. */
  filters?: readonly { id: string; title: string }[]
  /**
   * Rows, from the extension's own cache. A thrown reason is a failed ask: the
   * host keeps the last good rows beside it rather than replacing them.
   */
  rows(ctx: WindowContext, filter: string): Promise<readonly ListRow[]>
  /**
   * One of those rows in full, by its `id`, for the window that opens when it
   * is clicked. Asked on the click and never on the poll, so it may cost a
   * request; `null` is "there is nothing more to say about this one", and the
   * click then does what it always did — runs the row's `opens`.
   *
   * A section that offers none is clicked exactly as it was before this
   * existed.
   */
  summary?(ctx: WindowContext, id: string): Promise<RowSummary | null>
}

/** A tab an extension's view offers, the first being the default. */
export interface ViewTab {
  /** Its own name for it: `overview`. Handed back as `ViewAt.tab`. */
  id: string
  /** What the tab is called on the page. */
  title: string
}

/**
 * Where a view is being read: which tab, and how far back.
 *
 * The window decides what a day is and hands the moment over, because there is
 * one idea of a day in Tade (`sinceOf`) and an extension inventing a second one
 * is how a page comes to disagree with the Spend panel about what happened this
 * morning. An extension that declares no tabs and no window is given the first
 * tab of none and a `since` of zero, which is every page written before this
 * existed, unchanged.
 */
export interface ViewAt {
  /** The tab chosen, out of `viewTabs`, or empty where it offers none. */
  tab: string
  /** Only what happened at or after this. Zero means everything there has ever been. */
  since: number
  /** Which range that is, in the window's own words: `today`, `window`, `week`, `month`, `all`. */
  window: string
}

/** A few words an extension keeps in the window's status bar, clicked for its view. */
export interface StatusItem {
  text: string
  tone?: 'quiet' | 'warning' | 'bad'
}

/** What an extension asks with the window open: everything, and the window itself. */
export interface WindowContext extends ExtensionContext {
  tade: ExtensionWorkbench
}

export interface ExecResult {
  code: number
  stdout: string
  stderr: string
}

export interface ExtensionContext {
  /** Its own name. */
  extension: string
  /** What `extensions.<name>` says in the config, as written. */
  settings: Readonly<Record<string, unknown>>
  /** The projects open here — for a tool an agent called, its own and no other (`scope.ts`). */
  projects: readonly ProjectRef[]
  /** Read the current model routing, including inherited defaults, without writing settings. */
  routing?(): Routing | undefined
  /**
   * A project by name, or the only one there is. Throws, in words a model can
   * act on, when there is no such project or it has to be said which.
   */
  project(name?: string | null): ProjectRef
  /**
   * Every project's root, whoever is calling: for finding a credential that is
   * already in one of them, and for keeping a path on this machine out of what
   * is posted. Never to be said — an agent's `projects` is its own alone
   * (`scope.ts`). Optional, so a context made by hand for a test has none.
   */
  roots?(): readonly string[]
  env: Readonly<Record<string, string | undefined>>
  /**
   * A credential this extension declared as a `secret` setting: from the
   * environment when it is set there — the variables the setting declared,
   * and the one its `envFrom` setting names — otherwise the setting itself,
   * out of `config.yaml`. Read it here and never out of `ctx.settings`: this
   * is the one place that knows the environment wins.
   */
  secret(key: string): SecretFound | null
  /**
   * The apps the person made on a forge and connected here — today the GitHub
   * App that Connect GitHub makes (`@tade/core`'s `forge-apps.ts`) — each its
   * host, id and private key, for a forge to read the repositories it is
   * installed on as (`ForgeOptions.app`, through `forgeAt`'s `apps`). The same
   * for every extension, read out of the config at each ask with the
   * environment winning; empty where none is connected. Optional, so a
   * context made by hand for a test asks as the person, as it always did.
   */
  apps?(): readonly { host: string; id: string; key: string; slug?: string }[]
  /**
   * Whether another of Tade's own extensions is on, and what its settings say
   * now, its secrets left out: for one that uses another as a library and has
   * to hear that the person turned it off. Null for a name that is none of
   * Tade's own. Optional, so a context made by hand for a test has none.
   */
  beside?(name: string): { on: boolean; settings: Readonly<Record<string, unknown>> } | null
  fetch: typeof fetch
  /**
   * The door for anything sent to a model or another service that keeps or
   * learns from what it is given (`core/src/outside-door.ts`): `pass` just
   * before each send, saying who receives it and which projects are in it. It
   * throws where a project is linked to accounts and this is not one, and
   * passes everything while no project has links. `makeJudge` asks it for you.
   * `fetch` and `exec` do not: what goes out on those is yours to ask about.
   */
  outside: Door
  /**
   * What words written for a task, or by its agent, may have in them: its own
   * project, and with `every` any there is, because who wrote them had heard
   * of any. What to pass on to `outside` beside a project's own files.
   */
  holds(task: string): Promise<Holds>
  /**
   * Run a program. Never throws: a failure is its code and what it said.
   * `maxBuffer` is the bytes of each output kept; past it the program is
   * stopped and that is said, so a caller that asks for a bounded answer gets
   * one rather than 64 MB of somebody's generated file.
   */
  exec(
    command: string,
    args: readonly string[],
    options?: {
      cwd?: string
      timeoutMs?: number
      maxBuffer?: number
      /**
       * Variables put over Tade's own environment for this one program: how a
       * credential is handed to git for one push without being on its command
       * line, which anybody on the machine can read. Undefined takes one away.
       */
      env?: Readonly<Record<string, string | undefined>>
      /** Told each piece of its output as it comes, either stream: what a long program is doing now. */
      onOutput?: (text: string) => void
    },
  ): Promise<ExecResult>
  /** Tade's home. */
  home: string
  now(): number
}

export interface ToolContext extends ExtensionContext {
  caller: Caller
  /** Say how it is going, while it works. */
  progress(text: string): void
  signal: AbortSignal
  /** What only an open window can do. Null when there is none — a question asked from the CLI. */
  tade: ExtensionWorkbench | null
  /**
   * Set where an agent calls while any project here is linked to accounts
   * (`core/src/given.ts`): what the tool answers goes to that agent's account.
   * `own` is whether its own project is linked, `knows` whether it may be told
   * what is another project's, and `connection` whether a connection is on for it.
   */
  linked?: {
    own: boolean
    knows(project: string): boolean
    connection(name: string): boolean
  }
  /**
   * Ask every extension whether an act should wait (`hold.ts`): the first
   * sentence that holds it, or null, and what could not be asked — said, never
   * dropped. A tool that opens a review asks before it does.
   */
  holding?(
    request: Omit<HoldRequest, 'signal'>,
  ): Promise<{ wait: string | null; problems: readonly string[] }>
  /** Whether any extension here adds sections to a review's description (`describe.ts`). */
  describes?: boolean
}

/** A file an agent just wrote (`TadeExtension.wrote`). */
export interface WroteChange {
  project: string
  task: string
  /** Where the agent works. */
  cwd: string
  /** As its tool named it: whole, or from `cwd`. */
  path: string
  boxed: boolean
}

export interface TadeExtension {
  /**
   * Its tools answer out of one sign-in for the whole machine and cannot tell
   * which project what they read is about. So agents of a project linked to
   * accounts are offered none of them until the person turns it on for that
   * project, as with an MCP server (`connectionGiven`).
   */
  connection?: true
  /** Lowercase with dashes. Its settings live under this key; its tools start with it. */
  name: string
  title: string
  /** What it is for, in a sentence. */
  description: string
  /**
   * What it does for a person in a few plain words, for a row of a list: no
   * tool names, under 30 characters so it fits beside its state. The first of `description` where absent.
   */
  summary?: string
  /** The line icon its row wears (`ExtensionIcon`); the puzzle piece where absent. */
  icon?: ExtensionIcon
  /**
   * How it is actually used, for a person: a handful of lines, each one way it
   * is reached for, in the order somebody would meet them. Written for the
   * Extensions page rather than for a model — `orchestrator()` and `agents()`
   * are what the models are told — because a page that says only what an
   * extension *is* leaves everybody believing it does whatever its one watch
   * does. A workflow is not a feature list: say what somebody is doing when
   * this happens, and what it gets them.
   *
   * **One short line each**, under about 80 characters, because these are read
   * as a list and a list of paragraphs is a list nobody finishes. The caveat,
   * the second clause and the aside belong in the tool's own description,
   * where whoever is choosing it reads them.
   */
  workflow?: readonly string[]
  /**
   * One of Tade's own that is off until somebody turns it on, as one of yours
   * is: for one that spends the person's plan or money each time it runs. None does today.
   */
  offByDefault?: boolean
  /** Its own folder, for the harness pieces it ships. */
  root?: string
  settings?: readonly ExtensionSetting[]
  /**
   * Whether it can work here, and if not, what to do about it: a token to set,
   * a program to install. Null when it can. Never throws.
   */
  ready?(ctx: ExtensionContext): Promise<string | null> | string | null
  /**
   * Where what `ready()` says is missing is a program a command installs: that
   * command, offered as a button while it needs setting up. Null when what is
   * missing is not something a command fixes. Files looked at, never the network.
   */
  install?(ctx: ExtensionContext): ExtensionInstall | null
  /**
   * The connections its tools reach, by name, for one that holds its own calls
   * to what a project allows (`ctx.linked.connection`) instead of being a single
   * `connection` itself: what a person may then allow by name. What is known
   * now, read from its own files and never the network.
   */
  connections?(ctx: ExtensionContext): readonly string[]
  /**
   * Whether a linked project's agents read those before one is allowed by name, as the account
   * they run on: allowing one then lets them change things through it. Said to the person.
   */
  readsUnallowed?(ctx: ExtensionContext): boolean
  tools?: readonly ExtensionTool[]
  actions?: readonly ExtensionAction[]
  /** Work it can watch for, on a clock. Offered; nothing is watched until someone turns one on. */
  watches?: readonly ExtensionWatch[]
  /** Sections it keeps in the window's sidebar, asked for on their own clock. */
  lists?: readonly ExtensionList[]
  /**
   * A second reading of a tool call an agent is held at, for what the approval
   * rules do not name. It runs with an agent waiting, so it is given a
   * deadline and missing it is today's answer arriving on time — never an
   * error, and never a hold of its own.
   */
  caution?(ctx: ExtensionContext, request: CautionRequest): Promise<CautionAnswer | null>
  /** What should happen before an act reaches anybody — a review opened, an agent started (`hold.ts`). Only ever a wait. */
  hold?(ctx: ExtensionContext, request: HoldRequest): Promise<Hold | null>
  /**
   * A section it adds to the description of a review Tade opened, asked after
   * it is open and again after each push (`describe.ts`). Null adds nothing
   * and leaves what is there.
   */
  describe?(ctx: ExtensionContext, request: DescribeRequest): Promise<Section | null>
  /**
   * What it would say about an act that has already happened — a plan kept,
   * queued work held — as lines beside the answer (`advise.ts`). Never a
   * refusal, never a wait: it runs after the act, under a short deadline, and
   * late is said rather than waited for.
   */
  advise?(ctx: ExtensionContext, request: AdviseRequest): Promise<Advice | null>
  /**
   * Which of the things in front of somebody they meant, when the letters they
   * typed matched none of them. Answered with ids from `choices` and nothing
   * else — an id that was not offered is dropped — best first, and an empty
   * list where none of them was meant. Somebody is watching the box, so it is
   * given a deadline and a late answer is never shown.
   */
  meant?(ctx: ExtensionContext, request: MeantRequest): Promise<readonly string[]>
  /**
   * The findings a judge it runs has raised, read out of its own record — never
   * by asking a model, because the window asks on a clock. It is how
   * the window and a paired phone read findings without knowing whose they are.
   */
  findings?(ctx: ExtensionContext): Promise<readonly JudgeFinding[]>
  /** The readings its judge has made, out of the same record — never by asking. */
  readings?(ctx: ExtensionContext): Promise<readonly JudgeReading[]>
  /** What belongs in the brief, when anything does. */
  brief?(ctx: ExtensionContext): Promise<readonly BriefItem[]>
  /** Told to the orchestrator: when to reach for this, and how. `as` is who it runs as, where that is known. */
  orchestrator?(ctx: ExtensionContext, as?: RunsAs): string
  /**
   * Told to every agent working in a project: what it has, and how to use it
   * there. `agent.boxed` is an agent in a box, whose checkout is not one of
   * the project's here, so a tool that reads or writes its files refuses it.
   * `agent.as` is who it runs as, where that is known.
   */
  agents?(
    ctx: ExtensionContext,
    project: ProjectRef,
    agent: { boxed: boolean; as?: RunsAs },
  ): string | null
  /**
   * Told to one agent, once, when it first writes a file this has something to
   * say about: for a line only some work needs, which `agents` would put in
   * front of every agent. Asked by path after each write, so it reads nothing
   * and answers by rule; a file written by a shell command is not seen.
   */
  wrote?(ctx: ExtensionContext, change: WroteChange): string | null
  /** Text on screen that should open somewhere. */
  linkers?(ctx: ExtensionContext): readonly Linker[]
  /** How to set it up, and what can be changed about it, in the window. */
  setup?(ctx: ExtensionContext): ExtensionSetup
  /**
   * A few words for the status bar, asked every few seconds while the window
   * is open. It must be cheap: it runs whether or not anyone looks.
   */
  status?(ctx: WindowContext): Promise<StatusItem | null>
  /**
   * Tabs its view offers, the first being the default. None is one page, which
   * is what every view was before this.
   */
  viewTabs?: readonly ViewTab[]
  /**
   * Whether its view is about a window of time somebody can change — today,
   * this window, seven days — drawn by the window as the Spend panel's is. A
   * view that is about *now* (what Tade is using this minute) declares nothing
   * and is handed a `since` of zero.
   */
  viewWindowed?: boolean
  /** What its status opens: a document, in markdown, asked for when shown and again while it is open. */
  view?(ctx: WindowContext, at: ViewAt): Promise<string>
  harness?: Readonly<Record<string, HarnessPieces>>
}
