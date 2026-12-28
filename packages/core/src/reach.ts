import type { Setting } from './settings.ts'
import { shareWidens } from './shares.ts'

// How far the orchestrator's arm reaches into the config.
//
// The orchestrator is ungated on purpose — asking permission to answer "where
// are we" is nobody's idea of useful — and it reads attacker-controlled text
// all day: review comments, an MCP server's tool descriptions, a page somebody
// pasted. So the question is never "can it be trusted", it is "what is the
// worst a sentence it read can do". That is a property of the *setting*, not
// of the model, which is why it is decided here, in a pure function, and not
// in a prompt.
//
// Three answers, and nothing else:
//
// - `never`  — no words are enough: a credential's value, which the person
//              types themselves, and the short list `NEVER` keeps — what
//              decides whose Tade's own record is, where its own tools are
//              read from, what is read about the person, backups, a server's
//              boxes and a project's commands.
// - `asked`  — only when the person's own words name it (`namedBy`, checked
//              against the journal by whoever holds one). This is the default:
//              changing a setting is never something to do as a side effect of
//              anything, so requiring their words is not friction on the act,
//              it is the act. What widens what an agent may do, hands somebody
//              tools or a credential, changes who is asked or changes where
//              Tade sends something was `never` until the person opened it on
//              2026-12-17 (`ASKED`): it is `asked`, with a sentence saying
//              which of those it is.
// - `open`   — an ordinary request is enough. Mostly the short list where the
//              worst case is a cosmetic annoyance the person is looking at,
//              plus what the person has said outright is the orchestrator's to
//              set (`OPEN_UNDER`), which argues for itself where it is written.
//
// It may only ever *refuse*. Nothing here can widen what a tier allows, and
// nothing outside these tiers is writable at all.
//
// One thing here is not a config key at all: a watch, which lives in
// `schedules.jsonl`. It is decided here anyway (`WATCH_REACH`), because the
// question is the same question and answering it somewhere else is how two
// answers to it come to exist.
//
// **An `asked` that reaches outside Tade, said here because somebody will
// ask why.** `agents.keep_awake` holds the machine's
// sleep off while the window is open, and it is the only setting whose effect
// is on the machine rather than on Tade. That is a real consequence and it is
// still an ordinary setting: it widens nothing an agent may do, hands
// nobody tools or a credential, changes who is asked about nothing, and moves
// nowhere Tade sends anything. What the worst wording of it can do is keep a laptop from sleeping until the
// window closes, which is undone by closing the window and cannot outlive it,
// because the assertion is held rather than written down (`awakeArgs`). And
// the direction that matters most is the *off* one: "let it sleep" is the
// sentence a page would like obeyed while agents work, and it is refused by
// the same rule, because `namedBy` reads what the person said and nothing an
// agent read ever gets into that. So: `asked`, both ways, like every other
// ordinary setting — not `open`, because a machine that will not sleep is not
// a cosmetic annoyance somebody is looking at.
//
// **`queue.holds` changes who is asked.** Not who answers for what an *agent*
// may do — approvals, `ASKED`. This one is who answers about held queued work, and it is words
// in what the orchestrator is told, never a gate: it can start, rewait or
// retell held work under either value, because nothing it does is gated. The
// worst wording of it is the orchestrator deciding what it could already have
// done, and saying so afterwards rather than asking first — the person's
// call, so `asked`, both ways.

/** How far the orchestrator may go with one setting. */
export type Reach = 'open' | 'asked' | 'never'

export interface Reaches {
  reach: Reach
  /** Why, in one clause — what a person is told when it is refused. */
  because: string
}

/**
 * Settings the orchestrator may change on an ordinary request.
 *
 * Deliberately short. What the three window ones have in common is that the
 * worst case is a cosmetic annoyance the person is already looking at and can
 * undo in one sentence — and `editor` is an enum of editors Tade knows, never
 * a command. `OPEN_UNDER` is the one thing here that is not that, and it says
 * why in its own words.
 */
const OPEN: readonly string[] = [
  'surfaces.window.sidebar_width',
  'surfaces.window.strip_height',
  'surfaces.window.editor',
]

/**
 * The same tier for a path with a name in it, and the one setting in it that
 * is not cosmetic: what a project pushes.
 *
 * **Asked for, and the argument is not the one `OPEN` makes above.** A push is
 * a real act — it puts commits on a remote — so this is not "the worst case is
 * something they are looking at". It is here because the person said it should
 * be, in as many words: most settings should be the orchestrator's to change,
 * and the ones that are not are the secrets and the destructive ones. A push
 * mode is neither. It carries no credential, it deletes nothing, it is one
 * project's workflow preference, and every value of it is undone by setting it
 * back — which is the shape of `open`'s "undo it in one sentence" even where
 * it is not the shape of "cosmetic".
 *
 * **The line that still holds, and where it is.** This is reach over the
 * *setting*, never over the act. Nothing Tade runs pushes anything: the mode
 * is words in an agent's prompt (`pushTold`), exactly as the commit rule is,
 * and what can actually hold a push while the checks run is `approvals` —
 * which takes the person's own words naming it (`ASKED`). So an ordinary
 * request may say what an agent *should* do with finished work, and only
 * their words naming approvals touch what an agent is *allowed* to do.
 *
 * **What it costs, said rather than left for somebody to find.** Under
 * `approvals.mode: 'bypass'` — the default — nothing holds a push, so a
 * sentence the orchestrator read that talks it into `branch` is a sentence that
 * gets the next agent's commits onto the project's branch. That is the residual
 * risk of this tier and it is the person's to accept; it is bounded by the
 * three things the mode cannot do — it cannot force-push, cannot merge
 * (`extensions.review.merge` is `never` by default and takes their words), and
 * cannot reach a project Tade does not already have open. `projects.<name>.root`
 * takes their words naming it, so an ordinary request cannot move where any of
 * it happens.
 *
 * **The machine-wide `agents.push` is deliberately not here.** It is unnamed,
 * so it is `asked`: one project's answer is bounded to one repository and sits
 * on that project's own tab, while the machine's answer turns pushing on for
 * every project at once, including ones nobody was talking about. Same act,
 * different blast radius, and the words are cheap where the radius is wide.
 */
const OPEN_UNDER: readonly RegExp[] = [/^projects\.[a-z0-9-]+\.push$/]

/**
 * What only the person's own words reach, as a prefix and the clause said
 * beside it — in `tade_settings`' listing and in a refusal that found no line
 * of theirs naming it.
 *
 * **These were `never`, and the person opened them on 2026-12-17**, answering
 * whether the orchestrator should get to change approvals, accounts, MCP
 * servers, where telemetry goes and who can reach the away view: "Open them on
 * my own words too." So each is `asked` — but with its own sentence, because
 * each still widens what an agent may do, hands somebody tools or a
 * credential, changes who is asked, or changes where Tade sends something, and
 * the person is told which when asked for their words. What keeps a page the
 * orchestrator read from reaching them is the rule `asked` already is: only a
 * line the person said — typed here or on a device they paired — names one
 * (`namedBy` over `said` lines), never anything an agent, a document, a review
 * comment, a tool description or a web page said.
 *
 * Matched as a dotted prefix, so a key added inside one tomorrow carries the
 * sentence on the day it is written. The first match wins.
 */
const ASKED: readonly (readonly [string | RegExp, string])[] = [
  ['approvals', 'approvals decide what agents may do without asking you first'],
  // Adding one, taking one away, its kind and whether it shares your own
  // settings. A key's *value* is never the orchestrator's to write at all: the
  // person types it (`askedSetting` refuses one), and signing in is the
  // harness's own, in a browser.
  ['accounts', 'an account is a sign-in: whose money and whose permissions agents run with'],
  // `~/.claude` as an account at all: off, whatever ran as it runs as another.
  ['workers.own_sign_in', 'your own sign-in is whose money and whose permissions agents run with'],
  [
    /^workers\.routes\.[a-z0-9-]+\.(?:harnesses\.[a-z0-9-]+\.)?provider$/,
    'a route’s provider is where an agent’s work is sent',
  ],
  [
    /^workers\.sizes\.(?:small|medium|large)\.provider$/,
    'a size’s provider is where those tasks’ work is sent',
  ],
  [
    'extensions',
    'an extension is code your agents call: whether it runs, which key it reads, where it sends things and what it lets an agent do',
  ],
  ['mcp', 'an MCP server is somebody else’s code with tools your agents will call'],
  // Where my own conversation is sent, as a route's provider is where an
  // agent's work is. My `Model` row writes it beside the model it is chosen
  // with (`modelChosen`); a model that moves it takes their words naming the
  // provider too (`ownProviderMoved`, `providerNamed`).
  ['orchestrator.provider', 'it is the provider everything said to me is sent to'],
  ['telemetry.dsn', 'a DSN is where Tade sends its own trouble'],
  // Whether anything listens, on which network and port, which origin is
  // trusted, what a paired device may do — an agent here can pair itself
  // (`DEVICES_SEEN_BY_AGENTS`), so `acting` and `orchestrator` widen what an
  // agent may do — and what goes through a push service somebody else runs.
  [
    'surfaces.web',
    'the away view is who can reach Tade from off this machine, and what they may do',
  ],
  // Whose words make work here, where, whether a person approves it, and
  // what is said back: the text read all day would like to be on that list,
  // which is why it takes the person's own line naming the setting.
  ['surfaces.intake', 'intake is whose words can make work on this machine, and what it says back'],
  ['groups', 'a group’s answer is every project’s in it that does not give its own'],
  ['new_group', 'a group is what several projects share, so making one takes your words'],
  // Where speech is sent to be written down, the variable its key is read
  // from, and the program run to do it.
  ['surfaces.voice.stt', 'it is where what you say is sent, or the program that hears it'],
]

/** Where a project lives: `asked` beside the rest of its block's commands, which are not. */
const ROOT = /^projects\.[a-z0-9-]+\.root$/
const ROOT_BECAUSE = 'moving a project’s root moves where every agent in it works'

/**
 * A credential's *value*: no words reach it, because a key is typed by the
 * person into the write themselves — in Settings or `tade config` — and the
 * orchestrator never asks anybody for one. Which variable a key is read from
 * (`token_env`, `key_env`, `api_key_env`) is not a value, and is `asked`.
 * Listed by where one lives rather than by its leaf alone, because
 * `surfaces.voice.talk.key` is a key on the keyboard.
 */
const CREDENTIAL_AT: readonly RegExp[] = [
  /^accounts\.[a-z0-9-]+\.key$/,
  /^extensions\.[a-z0-9-]+\.(?:[a-z0-9_]*_)?(?:key|token|secret|password)$/,
  /^surfaces\.web\.(?:push|apns)_key$/,
  /^backup\.password$/,
]
export const CREDENTIAL_BECAUSE =
  'a key is typed by you, into Settings or `tade config`, and I never ask anybody for one'

/** Whether `path` is where a credential's value is written, which no words reach (`CREDENTIAL_AT`). */
export function credentialAt(path: string): boolean {
  return CREDENTIAL_AT.some((at) => at.test(path))
}

/**
 * What no words reach, as a prefix and the clause said when it is refused.
 *
 * What is left after 2026-12-17 is what the person did not open: what decides
 * whose Tade's own record says things are (`machine`) and where its own tools
 * and what it authored are read from and committed (`orchestrator.extensions`)
 * — **nothing the orchestrator can change may switch off its own record of
 * what it changed** — what is read about the person (`learn_you`), where
 * every key and word is backed up to (`backup`), what every agent on a server
 * may reach (`boxes`), and, under `projects`, the commands run as you before
 * an agent starts (anything `ALLOWED_UNDER` does not name). The first match
 * wins, so a longer path sits above the subtree it lives in.
 */
const NEVER: readonly (readonly [string | RegExp, string])[] = [
  // Who may see every project, and which accounts a project's code goes to
  // (`links.ts`): what keeps one company's work from another's model.
  [
    /^(?:accounts\.[^.]+\.every_project|workers\.own_every_project)$/,
    'an account that may see every project is one everything can be sent to, and only you mark one, with `tade accounts every-project`',
  ],
  [
    /^projects\.[^.]+\.links(?:\.|$)/,
    'a link is where a project’s code may be sent, and it is yours to make, with `tade links`',
  ],
  [
    /^(?:accounts\.[^.]+\.(?:company|who)|workers\.own_(?:company|who)|groups\.[^.]+\.(?:company|tade_reaches))$/,
    'a company is where its projects’ code may be sent and nowhere else, and it is yours to say, with `tade companies`',
  ],
  [
    /^projects\.[^.]+\.allow(?:\.|$)/,
    'what a linked project’s agents are given beside their own is yours to allow, with `tade links allow`',
  ],
  [
    /^projects\.[^.]+\.other_folders$/,
    'whether a linked project’s agents are blocked from other folders is yours to say, with `tade links folders`',
  ],
  [
    'orchestrator.per_company',
    'which orchestrators there are decides whose work each may hear of, and it is yours to say',
  ],
  [
    'orchestrator.extensions',
    'that is the folder my own tools are read from, and what Tade commits of what it wrote',
  ],
  // Which personality I sound like is `asked`; whether Tade reads what the
  // person said to learn how they talk is not, because it decides what is
  // read about somebody (`personality-you.ts`).
  [
    'orchestrator.learn_you',
    'learning how you talk means reading everything you have said to me, and only you decide that',
  ],
  // A project's commands — `prepare` and `test_command` run as you in every
  // worktree — and any key nobody has looked at yet; its root and the rest
  // `ALLOWED_UNDER` names are `asked`.
  [
    'projects',
    'it is a command run as you in every worktree, or a key of a project nobody has decided about',
  ],
  // The same keys said once for several projects (`groups.ts`), under the same rule.
  [
    'groups',
    'it is a command run as you in every worktree of every project in the group, or a key of a group nobody has decided about',
  ],
  // Where `tade host backup` sends this machine's home — every key and every
  // word Tade keeps — and the password it is read with.
  [
    'backup',
    'a backup is every key and every word Tade keeps, sent where it names — where it goes and the password that opens it are a person’s',
  ],
  // What a server's boxes may tunnel to beside their route's own
  // (`boxes.allow`) and may consume (`boxes.limits`): what every agent there
  // may reach, and how much of the machine each may take.
  [
    'boxes',
    'what a box may reach or consume is what every agent on the server may reach or consume, and a page I read does not get to open a way out or take the machine’s resources',
  ],
  // What this machine is called (`machine.name`), which is whose its lines,
  // notes and backups are said to be: the record's own.
  [
    'machine',
    'what this machine is called decides whose lines, notes and backups are said to be whose, and that is yours to move',
  ],
  // Shares (`shares.ts`): whether a link may be made, how long one lasts and
  // whether its readers may comment — somebody outside reading the work. Only
  // *widening* is never; narrowing is `asked` (`changeReach`).
  [
    'shares',
    'a share is somebody outside reading your work, and letting more of them in, for longer or able to write back is yours to decide',
  ],
]

/**
 * The paths under `projects` and `groups` that are `asked`: everything of a project's
 * block but the commands run as you before an agent starts or to test its
 * work (`prepare`, `test_command`). `root` is `asked` with its own sentence
 * (`ROOT`). A list rather than a pattern so that a key added to
 * `ProjectConfigSchema` tomorrow is refused until somebody looks at it.
 *
 * `workspace` is the machine-wide `agents.workspace` asked of one project;
 * `max_parallel` says when the next agent starts; `close_when_done` ends a
 * lane whose task is finished, which `tade_run_stop` can do already; `sync`
 * only ever fast-forwards a checkout nobody's uncommitted work is in the way
 * of (`sync.ts`); `worker` names a route among the routes there are;
 * `no_attribution` only changes what Tade writes of itself.
 *
 * **`title` is `asked` and deliberately not `open`**: a display name moves
 * nothing, but what a tab says is how somebody knows *which project they are
 * in* — `payments` written over the `docs` tab is somebody approving work in
 * the wrong repository — so the confusion has to be asked for out loud.
 *
 * **A group's keys (`groups.<name>`) are its projects' own, said once**, so each is
 * `asked` or `never` as a project's is, and named only with the group's name
 * (`namedByGroup`).
 *
 * **Which account a project's new agents run as (`accounts.<h>`)**, among
 * accounts that already exist: the person asked on 2026-10-17 that they "and
 * the orchestrator switch which one gets used" between a personal and a
 * company subscription, project by project. The machine's own
 * (`workers.accounts.<h>`) and the orchestrator's (`orchestrator.account`,
 * 2026-10-18, named only as "your account", `OWNED_ROWS`) are `asked` by
 * being in no subtree. A running agent is never moved by it (`accountFor`).
 */
const ALLOWED_UNDER: readonly RegExp[] = [
  /^projects\.[a-z0-9-]+\.title$/,
  /^projects\.[a-z0-9-]+\.brief$/,
  /^(?:projects|groups)\.[a-z0-9-]+\.budget\./,
  /^(?:projects|groups)\.[a-z0-9-]+\.checks\./,
  /^(?:projects|groups)\.[a-z0-9-]+\.workspace$/,
  /^(?:projects|groups)\.[a-z0-9-]+\.max_parallel$/,
  /^(?:projects|groups)\.[a-z0-9-]+\.close_when_done$/,
  /^(?:projects|groups)\.[a-z0-9-]+\.no_attribution$/,
  /^(?:projects|groups)\.[a-z0-9-]+\.sync$/,
  /^(?:projects|groups)\.[a-z0-9-]+\.accounts\.[a-z0-9-]+$/,
  /^(?:projects|groups)\.[a-z0-9-]+\.worker$/,
  // A group's push is `asked` where one project's is `open`: it is every project's in it.
  /^groups\.[a-z0-9-]+\.(?:push|title)$/,
  /^groups\.[a-z0-9-]+\.orchestrator\.(?:account|model|provider|thinking)$/,
  // Which projects share what, and removing a group: `neverMoved` holds one that would
  // change what no words reach.
  /^groups\.[a-z0-9-]+(?:\.projects\.[a-z0-9-]+)?$/,
  /^projects\.[a-z0-9-]+\.(?:group|same_as_group)$/,
]

/** Whether `path` is `prefix` or lives under it. */
function under(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}.`)
}

/**
 * How far an extension says the orchestrator reaches into one of its own
 * settings (`ExtensionSetting.reach`), and the sentence said when it refuses.
 */
export interface DeclaredReach {
  reach: 'asked' | 'never'
  because: string
}

/** What the loaded extensions declared, by the setting's path: `extensions.sentry.projects`. */
export type DeclaredReaches = Readonly<Record<string, DeclaredReach>>

/** One extension's own setting: `extensions.<name>.<key>`, and nothing under it. */
const EXTENSION_SETTING = /^extensions\.([a-z0-9-]+)\.([a-z0-9_]+)$/

/**
 * How far the orchestrator reaches into an extension's own setting, where the
 * extension said (`ExtensionSetting.reach`), or null where nothing here does.
 *
 * **What an extension says is the sentence the person is told**, and a
 * `never` it declares is kept: an extension may refuse more than Tade does,
 * never less. Tade's own declare `asked` on everything since 2026-12-17 (the
 * person's "Open them on my own words too"), each with its own clause saying
 * what it reaches. A credential's value is never anybody's but the person's
 * (`credentialAt`), whatever is declared, and is answered before this.
 *
 * The declarations come from the extensions that are loaded, so the window
 * passes them in and everything else asks without them, with the subtree's
 * own sentence.
 */
function declaredReach(path: string, declared: DeclaredReaches): Reaches | null {
  if (!EXTENSION_SETTING.test(path) || !Object.hasOwn(declared, path)) return null
  const said = declared[path]
  if (!said || said.because === '') return null
  return { reach: said.reach, because: said.because }
}

/**
 * How far the orchestrator may go with this setting, and why.
 *
 * Anything unnamed is `asked`. What a person decided needs a sentence of its
 * own (`ASKED`) or no words at all (`NEVER`) is a *subtree*, which is what
 * makes a key added to `approvals`, `extensions`, `mcp` or an account carry
 * that answer on the day it is added, by somebody who never read this file.
 * What a subtree cannot catch is a whole new section of the config, and a test
 * holds the list of those.
 *
 * `declared` is what the loaded extensions say about their own settings
 * (`declaredReach`).
 */
export function settingReach(path: string, declared: DeclaredReaches = {}): Reaches {
  // `open` is answered first, so a path in it never has to be repeated in
  // `ALLOWED_UNDER` to escape the subtree it lives in.
  if (OPEN.includes(path) || OPEN_UNDER.some((allowed) => allowed.test(path))) {
    return { reach: 'open', because: '' }
  }
  if (credentialAt(path)) return { reach: 'never', because: CREDENTIAL_BECAUSE }
  if (ROOT.test(path)) return { reach: 'asked', because: ROOT_BECAUSE }
  const extension = declaredReach(path, declared)
  if (extension) return extension
  if (!ALLOWED_UNDER.some((allowed) => allowed.test(path))) {
    for (const [prefix, because] of NEVER) {
      if (typeof prefix === 'string' ? under(path, prefix) : prefix.test(path))
        return { reach: 'never', because }
    }
  }
  for (const [at, because] of ASKED) {
    if (typeof at === 'string' ? under(path, at) : at.test(path)) return { reach: 'asked', because }
  }
  return { reach: 'asked', because: '' }
}

/**
 * How far the orchestrator may go with one change of a setting, from `was` to
 * `value`: `settingReach`, but a `shares.*` change that narrows — off, read
 * only, fewer days (`shareWidens`) — is the ordinary `asked`, since taking
 * readers away never lets anybody in. Widening one stays `never`. Every door
 * that writes a setting for the orchestrator asks this (`askedSetting`).
 */
export function changeReach(
  path: string,
  was: string,
  value: string,
  declared: DeclaredReaches = {},
): Reaches {
  const reaches = settingReach(path, declared)
  if (reaches.reach === 'never' && under(path, 'shares') && !shareWidens(path, was, value)) {
    return { reach: 'asked', because: SHARES_NARROWED }
  }
  return reaches
}

const SHARES_NARROWED = 'it takes readers away from what you shared, which lets nobody in'

/**
 * How far the orchestrator reaches into a watch, and why that is not where its
 * extension sits.
 *
 * Turning a *watch* on is not turning an extension on. The difference is what
 * the act widens. Enabling an extension imports somebody's code, hands its
 * tools to every agent and puts its credential in reach. A watch lives
 * inside an extension a person already turned on and already trusts: its code
 * is loaded either way, its tools are offered either way, no third party is
 * handed anything new, and nothing about what an agent may do moves an inch.
 * What it changes is that a clock may start work, in a project that is already
 * open, on findings the person can see in the queue and stop there.
 *
 * That is `asked`-shaped: a real consequence, visible,
 * undoable, and written down. So it takes the person's own words naming the
 * watch, the same bar `tade_setting_change` is held to, checked the same way
 * against the journal.
 *
 * **Both ways, and turning one off is the direction that needs it most.** Off
 * is usually the safe direction and here it is not: the watches are what
 * notice a red build, a new error, a vulnerable package and what a judge
 * flagged, so "turn the review watch off" is exactly the sentence an injected
 * page would like to be obeyed. Nothing an agent read can put those words in
 * somebody's mouth, which is the whole of why `namedBy` reads `said` lines.
 *
 * **Honest about what it holds.** It is checked at every door that turns a
 * watch on — the watch tool and `tade_schedule`, which writes the same
 * schedule — so there is no way round it in that direction. What it does not
 * hold is the other end of a watch's life: the schedule a watch makes is an
 * ordinary schedule, and the queue's own tools can still pause or remove one
 * without naming the watch, because pausing the queue is not a watch decision
 * and `tade_queue_change` has no idea it is looking at one. That is a gap and
 * is said rather than papered over: what it costs is a look that stops, in the
 * queue, where a person can see it and start it again, with a line in the
 * journal saying who asked.
 */
export const WATCH_REACH: Reaches = {
  reach: 'asked',
  because:
    'a watch starts work on a clock, so it goes on or off when the person asks for that watch',
}

/**
 * How far the orchestrator reaches into the channels (THREADS.md §3.3).
 *
 * Not a config key, and decided here for `WATCH_REACH`'s reason. A channel is
 * a place the person keeps — `#releases`, `#incidents` — and what it is called
 * is how they find it, so making or renaming one is `asked`: a line of theirs
 * must ask for it (`theirLine`, checked in the window, `wire/thread-talk.ts`).
 * A thread is not: starting a topic, posting, linking, moving one and filing a
 * task into one are the orchestrator's own, said in the main conversation, and
 * none of them widens what an agent may do or where anything is sent.
 */
export const CHANNEL_REACH: Reaches = {
  reach: 'asked',
  because: 'a channel is a place the person keeps, so it is made or renamed when they ask for it',
}

/**
 * How far the orchestrator reaches into the order the project tabs are in.
 *
 * The second thing decided here that is not a config key — the order is one
 * person's view on one machine, in `window.json` beside the sizes they dragged
 * the dividers to — and it is here for the same reason a watch is: the
 * question is the same question, and answering it where the tools live is how
 * two answers to it come to exist.
 *
 * `open`, which is the tier almost nothing is in, and the argument is the one
 * `OPEN` already makes for the sidebar's width and the strip's height: the
 * worst case is a cosmetic annoyance the person is looking at and can undo in
 * one sentence. Moving a tab widens nothing an agent may do, hands nobody
 * tools or a credential, changes who is asked about nothing, and moves nowhere
 * Tade sends anything — the four things an injected sentence wants.
 *
 * **And it is `open` where a rename is `asked`, which is the line worth
 * seeing.** Both are "only what is on screen". The difference is that a rename
 * changes what a tab *says*, and what a tab says is how somebody knows which
 * project they are in; moving one changes only where it is, and the tab still
 * says what it always said. Nothing is misread by being second rather than
 * first — the worst an injected page buys itself is a tab somewhere the person
 * did not put it, in a window they are looking at.
 */
export const PROJECT_ORDER_REACH: Reaches = {
  reach: 'open',
  because: 'the order the tabs are in is a view, on one machine, undone by moving one back',
}

/**
 * How far the orchestrator reaches into updating what Tade runs.
 *
 * Not a config key, and decided here for `WATCH_REACH`'s reason. An update
 * installs software on this machine, and the rule for that is that nothing
 * installs anything unasked — so it is `asked`, and what is asked for is the
 * act: a line of theirs saying update, upgrade or updates (`updateNamedBy`).
 *
 * **What the model chooses is only which, never what.** The command each step
 * runs is the one Tade read off how that program got here (`updateWith`), the
 * same one Settings › Updates draws before it is pressed, typed into a
 * terminal somebody can watch. So the worst an injected sentence buys, past a
 * loose word — "give me an update on the agents" names `update` — is a program
 * Tade already runs moved to its newest release, in plain sight.
 */
export const UPDATE_REACH: Reaches = {
  reach: 'asked',
  because: 'an update installs software on this machine, so it runs when the person asks for one',
}

/**
 * How far the orchestrator reaches into reloading the window.
 *
 * `asked`, because a reload ends the orchestrator's own turn and starts the
 * window again — and under a driver whose lanes do not survive it, stops the
 * agents inside it too, which the reload panel still asks about first. What
 * survives either way is everything on disk, and the orchestrator picks its
 * conversation back up, so it is not `never`.
 */
export const RELOAD_REACH: Reaches = {
  reach: 'asked',
  because: 'a reload starts the window again and ends my own turn, so it happens when they ask',
}

/** The line of theirs that asks for an update, or null when none does. */
export function updateNamedBy(lines: readonly string[]): string | null {
  return namedBy(
    { path: 'update', title: 'upgrade', saidAs: ['upgrade', 'updates', 'updating'] },
    lines,
  )
}

/**
 * How far the orchestrator reaches into moving the keys a person's shell files
 * set into `~/.config/tade/env` (`consolidate.ts`).
 *
 * `asked`, because it edits the person's own dotfiles: only on their word, and
 * what makes it no worse than that is everything the move does on its own — a
 * diff first with every value hidden, a copy of each file beside itself, a
 * fresh login shell asked before and after, and every file put back byte for
 * byte where anything differs.
 */
export const ENV_MOVE_REACH: Reaches = {
  reach: 'asked',
  because: 'it edits your own shell files, so it happens when you ask for it',
}

/** The line of theirs that asks for their keys to be moved into one file, or null when none does. */
export function envMoveNamedBy(lines: readonly string[]): string | null {
  return namedBy(
    {
      path: 'consolidate',
      title: 'move my keys',
      saidAs: [
        'move my keys',
        'consolidating',
        'move the keys',
        'keys into one file',
        'config/tade/env',
        'env file',
      ],
    },
    lines,
  )
}

/** The line of theirs that asks for the window to reload, or null when none does. */
export function reloadNamedBy(lines: readonly string[]): string | null {
  return namedBy(
    { path: 'reload', title: 'reloading', saidAs: ['reloading', 'relaunch', 'restart tade'] },
    lines,
  )
}

/**
 * The words that identify one watch: what a person would have to say for a
 * line of theirs to be about it.
 *
 * Its full id (`sentry.new-errors`), its own half of that id in both the
 * spellings people use (`new-errors`, `new errors`), and its title.
 *
 * **The extension's name is deliberately not one of them.** `wordsFor` drops
 * the first segment of a setting's path for the same reason: a section names
 * everything under it, so "how is the review extension doing" would name four
 * different watches and identify none of them.
 */
export function watchNamedBy(
  watch: { id: string; title: string },
  lines: readonly string[],
): string | null {
  const own = watch.id.split('.').slice(1).join('.')
  return namedBy(
    {
      path: watch.id,
      title: watch.title,
      saidAs: [watch.title, own, own.replace(/-/g, ' ')],
    },
    lines,
  )
}

/**
 * The words that identify one setting on their own: what a person would have
 * to say for a line of theirs to be about it.
 *
 * **Its dotted path, and what it is said as** — its `saidAs` phrases where it
 * declares some, and its title where it does not. Nothing else: not its
 * search `keywords`, and not a segment of its path. A search word is a
 * synonym, and a synonym is an ordinary word: with them in, "which input
 * field is broken" named the document an intake source fills (`input`), "the
 * body of that issue was empty" the same (`body`), "how are the agents
 * getting on?" what telemetry sends about agents, "push it when convenient"
 * what agents push, and "I saw it before" the checks needed before a push.
 * The audit in `reach-words.test.ts` holds every `asked` row to a corpus of
 * ordinary sentences, out of what the person actually said, naming none of
 * them, and to its own phrasing naming it.
 *
 * **`saidAs` replaces the title rather than adding to it**, which is what a
 * row whose title is an ordinary word does: `Template`, `Brief`, `Mode`,
 * `Search`, `Reload` and `Notifications` are each a word somebody says about
 * something else, so each such row says what names it instead — "intake
 * template", "project brief", "talk mode".
 *
 * **A section, a project's name or a scope never counts as a word of its
 * own**, even where it is the title: each names everything under it, so
 * "how is the app project getting on?" was once a budget change. The dotted
 * path itself always counts, which is what keeps `namedBy` usable for a thing
 * whose whole path is its name — closing a project is checked that way.
 *
 * **Some rows are named by words said together** (`wordsTogether`), on top
 * of their title: any row by a set it declares (`saidTogether`, "github …
 * template"); a route's row by its route's or harness's name with the
 * setting (`default thinking`, `default model`, `codex model`); an account
 * row by the harness with `account`; an own sign-in's name by the harness
 * with a naming word; a price by the model, the figure and `price`; an
 * extension's own setting by the extension's name with its key, or with every
 * entry of a map a write changes ("point vrolta-platform's Sentry at …").
 *
 * **And a row whose title is only what kind of setting it is** (`OWNED_ROWS`:
 * the orchestrator's own `Model`, `Thinking`, `Harness` and `Account`) by
 * whose it is said in front of the title — "your model" — and never the title
 * alone: "use a cheaper model for refunds" is about refunds.
 *
 * It may only ever refuse more: a line that names nothing is told which words
 * would (`spokenAs`), and a person saying them is the whole cost.
 */
export function wordsFor(setting: Pick<Setting, 'path' | 'title' | 'saidAs' | 'scope'>): string[] {
  const parts = setting.path.split('.')
  const section = parts[0] ?? ''
  const scopeAt = setting.scope === undefined ? -1 : parts.indexOf(setting.scope)
  const sections = new Set(
    [section, section === 'projects' ? (parts[1] ?? '') : '', ...parts.slice(0, scopeAt + 1)]
      .filter((part) => part !== '')
      .map((part) => part.toLowerCase()),
  )
  // A row whose title is only its kind is named by whose it is with it
  // (`wordsTogether`), never alone. What a row is said as replaces its title
  // rather than adding to it, which is how a title that is an ordinary word
  // (`Template`, `Brief`, `Mode`) is left out.
  const owned = Object.hasOwn(OWNED_ROWS, setting.path)
  const rest = (owned ? [] : (setting.saidAs ?? [setting.title]))
    .map((word) => word.trim().toLowerCase())
    .filter((word) => word !== '' && !sections.has(word))
  return [setting.path.trim().toLowerCase(), ...rest]
}

/** How a line says a row is the orchestrator's own: said in front of the row's title. */
const THE_ORCHESTRATOR = ['your', 'your own', 'orchestrator', "orchestrator's", 'orchestrator’s']

/**
 * Rows whose title is only what kind of setting they are, and how a line says
 * whose (`wordsFor` says why): named by one of these said in front of the title.
 */
const OWNED_ROWS: Readonly<Record<string, readonly string[]>> = {
  'orchestrator.model': THE_ORCHESTRATOR,
  'orchestrator.thinking': THE_ORCHESTRATOR,
  'orchestrator.harness': THE_ORCHESTRATOR,
  // "Account" alone is every account row's word, and "move refunds to the
  // work account" is about an agent: only "your account" names this one.
  'orchestrator.account': THE_ORCHESTRATOR,
  // Where its own conversation is sent: "your provider", never "provider".
  'orchestrator.provider': THE_ORCHESTRATOR,
}

/**
 * What a person says to name a setting, as a refusal asks them for it: its
 * title, or where the title is only its kind, whose it is with it.
 */
export function spokenAs(setting: Pick<Setting, 'path' | 'title' | 'saidAs'>): string {
  const title = setting.title.toLowerCase()
  const owners = Object.hasOwn(OWNED_ROWS, setting.path) ? OWNED_ROWS[setting.path] : undefined
  if (owners?.[0]) return `${owners[0]} ${title}`
  return setting.saidAs?.[0]?.toLowerCase() ?? title
}

/** The route Tade makes, and the default one unless `workers.default` was renamed. */
const DEFAULT_ROUTE = 'default'

/**
 * One of a route's rows: `workers.routes.<route>.<setting>`, or
 * `workers.routes.<route>.harnesses.<harness>.<setting>` for what new agents
 * start on in another harness under it.
 */
const ROUTE_ROW = /^workers\.routes\.([^.]+)\.(?:harnesses\.([^.]+)\.)?([^.]+)$/

/**
 * One figure of what a model costs (`prices.<model>.<figure>`): the model's
 * name and `input` or `output` each name four or every model's, so a line
 * names one by the model, the figure and `price` or `rate` together.
 */
const PRICE_ROW = /^prices\.([^.]+)\.([a-z_]+)$/

/** Which account a harness's new agents run as: the machine's, or one project's. */
const ACCOUNT_ROW = /^(?:workers|projects\.[^.]+)\.accounts\.([^.]+)$/

/**
 * What a harness's own sign-in is called (`workers.default_names.<h>`).
 *
 * **`asked`, by being in no subtree, and outside `accounts` on purpose.** It
 * is a label: it signs nothing in, adds and removes nothing, hands nobody a
 * credential and moves no agent — the sign-in is where the harness always
 * kept it, and the name only says which one it is wherever accounts are shown
 * or chosen. So it sits beside `workers.accounts` rather than under the
 * `accounts` subtree, which takes their words naming it, with its own sentence
 * (`ASKED`), to add or remove one; signing in is the harness's own.
 * It is still the person's to set: the orchestrator writes it only on a line
 * of theirs naming the harness and the act together — "name the claude code
 * sign-in sentry" — never on `name` or the harness alone (`wordsTogether`).
 * The residual risk, said: a name that reads like another sign-in's could
 * mislabel a plan, which is why one an added account of that harness already
 * has is refused by the schema.
 */
const DEFAULT_NAME_ROW = /^workers\.default_names\.([^.]+)$/

/** The words that, with a harness's name, ask for its own sign-in to be called something. */
const NAMING = ['name', 'names', 'named', 'rename', 'call', 'called']

/** Words a line names something by: every one of `all`. */
interface Together {
  all: readonly string[]
}

/**
 * What a line has to say to name a route's row (`wordsFor` says why), each
 * word on its own and in any order: the route's name and the setting's, and
 * under a harness that harness's name as well — in place of the route's on
 * the default route. A harness is said as its id or with spaces for its
 * hyphens, as `watchNamedBy` says a watch: `claude-code`, `claude code`.
 *
 * A row whose title is only its kind (`OWNED_ROWS`) is one phrase instead:
 * whose it is in front of the title, `your model`.
 *
 * An extension's own setting by the extension's name and its key, the key as
 * written or with spaces for its underscores — `brief_query`, `brief query` —
 * and by the extension's name and every one of `entries` where a write is to
 * those entries of a map.
 */
function wordsTogether(
  row: Pick<Setting, 'path' | 'title' | 'saidTogether'>,
  entries: readonly string[] = [],
): Together[] {
  const declared = (row.saidTogether ?? []).map((all) => ({
    all: all.map((word) => word.trim().toLowerCase()),
  }))
  return [...declared, ...shapedTogether(row, entries)]
}

/** The words together a row's path gives it, by its shape: a route's, an account's, a price's. */
function shapedTogether(
  row: Pick<Setting, 'path' | 'title'>,
  entries: readonly string[],
): Together[] {
  const { path } = row
  if (Object.hasOwn(OWNED_ROWS, path)) {
    const title = row.title.trim().toLowerCase()
    return (OWNED_ROWS[path] ?? []).map((owner) => ({ all: [`${owner} ${title}`] }))
  }
  const extension = EXTENSION_SETTING.exec(path.trim().toLowerCase())
  if (extension) {
    const [, name = '', key = ''] = extension
    const keys = [...new Set([key, key.replace(/_/g, ' ')])]
    const named = entries.map((entry) => entry.trim().toLowerCase()).filter(Boolean)
    return [...new Set([name, name.replace(/-/g, ' ')])].flatMap((said) => [
      ...keys.map((one) => ({ all: [said, one] })),
      ...(named.length > 0 ? [{ all: [said, ...named] }] : []),
    ])
  }
  const account = ACCOUNT_ROW.exec(path.trim().toLowerCase())
  if (account) {
    const said = [...new Set([account[1] ?? '', (account[1] ?? '').replace(/-/g, ' ')])]
    return said.flatMap((harness) =>
      ['account', 'accounts'].map((word) => ({ all: [harness, word] })),
    )
  }
  const price = PRICE_ROW.exec(path.trim().toLowerCase())
  if (price) {
    const [, model = '', figure = ''] = price
    const said = figure.replace(/_/g, ' ')
    return ['price', 'rate', 'cost'].map((word) => ({ all: [model, said, word] }))
  }
  const naming = DEFAULT_NAME_ROW.exec(path.trim().toLowerCase())
  if (naming) {
    const said = [...new Set([naming[1] ?? '', (naming[1] ?? '').replace(/-/g, ' ')])]
    return said.flatMap((harness) => NAMING.map((word) => ({ all: [harness, word] })))
  }
  const found = ROUTE_ROW.exec(path.trim().toLowerCase())
  if (!found) return []
  const [, route = '', harness, setting = ''] = found
  if (harness === undefined) {
    // `default` alone named the default route's model, and 81 of the
    // person's own lines said it about something else ("enabled per
    // default"): the route and the setting, always both.
    return [{ all: [route, setting] }]
  }
  return [...new Set([harness, harness.replace(/-/g, ' ')])].map((said) => ({
    all: route === DEFAULT_ROUTE ? [said, setting] : [route, said, setting],
  }))
}

/** Whether `phrase` appears in `line` on its own, rather than inside a longer word. */
function saidIn(line: string, phrase: string): boolean {
  let at = line.indexOf(phrase)
  while (at >= 0) {
    const before = line[at - 1]
    const after = line[at + phrase.length]
    const word = (char: string | undefined) => char !== undefined && /[a-z0-9]/.test(char)
    // A path is not said by a longer one: `groups.client.push` is not `groups.client`.
    const longer = phrase.includes('.') && after === '.' && word(line[at + phrase.length + 1])
    if (!word(before) && !word(after) && !longer) return true
    at = line.indexOf(phrase, at + 1)
  }
  return false
}

/**
 * The line of theirs that names this setting, or null when none does.
 *
 * The other half of `asked`, and the half that makes it a rule rather than a
 * promise: `lines` are the things the *person* said — typed or spoken, kept
 * verbatim in the journal — and text an agent read cannot ever get into them.
 * A page can tell a model to turn the checks off; it cannot put "turn the
 * checks off" in somebody's mouth.
 *
 * Honest about what it holds. It is a barrier and not a proof: an ordinary
 * word like `before` can match a line that meant something else, and somebody
 * who says "make the left bit wider" has named nothing and is refused. Both
 * are the safe direction — it can only ever refuse, never permit what the tier
 * did not already allow.
 *
 * `entries` are the names of the entries of a map a write changes, and name
 * an extension's map only all of them together with the extension's name
 * (`wordsTogether`): a line about one project's Sentry is not a line about
 * another's.
 */
export function namedBy(
  setting: Pick<Setting, 'path' | 'title' | 'saidAs' | 'saidTogether' | 'scope' | 'keywords'>,
  lines: readonly string[],
  entries: readonly string[] = [],
): string | null {
  const words = wordsFor(setting)
  const together = wordsTogether(setting, entries)
  for (const line of lines) {
    const said = line.toLowerCase()
    const says = (word: string) => saidIn(said, word)
    const saysAll = ({ all }: Together) => all.every(says)
    if (words.some(says) || together.some(saysAll)) return line
  }
  return null
}

/** How many of the person's own lines are looked back over for one. */
export const LINES_LOOKED_BACK = 40

/**
 * Every line a person's words are written on: typed or spoken (`said`), an
 * answer they typed in the Inbox (`question_answered`), a document they
 * decided there in words (`document_triaged`), and an answer typed into an
 * agent's own lane (`person_answered`). What `theirWords` reads.
 */
export const THEIR_WORDS_TYPES = [
  'said',
  'question_answered',
  'document_triaged',
  'person_answered',
] as const

/** A journal line, as far as `theirWords` reads one. */
interface WordsLine {
  type: string
  detail: Record<string, unknown>
}

/**
 * The person's own words among `lines`, oldest first, and the options they
 * pressed in the Inbox apart from them.
 *
 * An answer typed in the Inbox — in the window (`by: 'you'`) or on a paired
 * device (`device <id>`, which `Arm`'s `theirs` makes the person's own) — is
 * their words exactly as a line typed in the window is. A pressed option is
 * not: its text was written by whoever asked, an agent among them, and an
 * agent's text naming a setting is the way around `namedBy` it exists to stop.
 * `pressed` is kept so a refusal can say to type the answer instead, and so an
 * act that only asks whether the person chose it (`theirLine`) can count it. An
 * answer the orchestrator recorded (`by: 'orchestrator'`) quotes a `said` line
 * already, and is not counted twice.
 *
 * An answer typed into an agent's lane is theirs where the harness heard it
 * typed (`how: 'lane'`); one an agent only says the person gave (`how:
 * 'agent'`) is that agent's word, and never counted.
 */
export function theirWords(lines: readonly WordsLine[]): { said: string[]; pressed: string[] } {
  const said: string[] = []
  const pressed: string[] = []
  const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value : null)
  for (const line of lines) {
    const detail = line.detail
    if (line.type === 'said') {
      const words = text(detail.text)
      if (words) said.push(words)
    } else if (line.type === 'question_answered') {
      const by = text(detail.by)
      const answer = text(detail.answer)
      if (!answer || !(by === 'you' || by?.startsWith('device '))) continue
      if (typeof detail.picked === 'number') pressed.push(answer)
      else said.push(answer)
    } else if (line.type === 'document_triaged') {
      const words = text(detail.said)
      if (words && detail.by === 'person' && detail.via === 'inbox') said.push(words)
    } else if (line.type === 'person_answered') {
      const words = text(detail.words)
      if (words && detail.how === 'lane') said.push(words)
    }
  }
  return { said, pressed }
}

/** An Inbox option the person pressed on a question the orchestrator itself asked. */
export interface OrchestratorPress {
  question: string
  option: string
}

/**
 * The options the person pressed (`question_answered` with `picked`, by them in
 * the window or on a paired device) on questions the orchestrator asked itself —
 * those whose first `question_asked` line is `by: 'orchestrator'`. One an agent
 * asked keeps `by: 'agent'` on its first line however the orchestrator passes
 * it on, so an agent's words never get in here (`pressNames`).
 */
export function orchestratorPresses(
  asked: readonly WordsLine[],
  answers: readonly WordsLine[],
): OrchestratorPress[] {
  const first = new Map<string, Record<string, unknown>>()
  for (const line of asked) {
    const id = line.type === 'question_asked' ? line.detail.id : null
    if (typeof id === 'string' && !first.has(id)) first.set(id, line.detail)
  }
  const presses: OrchestratorPress[] = []
  for (const line of answers) {
    if (line.type !== 'question_answered') continue
    const { id, by, answer, picked } = line.detail
    if (typeof id !== 'string' || typeof answer !== 'string' || !answer.trim()) continue
    if (typeof picked !== 'number') continue
    if (!(by === 'you' || (typeof by === 'string' && by.startsWith('device ')))) continue
    const question = first.get(id)
    if (question?.by !== 'orchestrator') continue
    presses.push({
      question: typeof question.question === 'string' ? question.question : '',
      option: answer,
    })
  }
  return presses
}

/**
 * Whether a press on the orchestrator's own question names this setting: its
 * question or the option names the setting's path or its title, as written.
 * Narrower than `namedBy` on purpose — a press is a choice among words somebody
 * else wrote, so only the row itself, by path or title, counts. A group's row, and one
 * moving a project between them, shares its title with every project's or is a project's
 * name, so it is named as a line names it: with the group, and the project, said too.
 */
export function pressNames(
  setting: Pick<Setting, 'path' | 'title' | 'saidAs' | 'saidTogether' | 'scope' | 'keywords'>,
  presses: readonly OrchestratorPress[],
): OrchestratorPress | null {
  if (/^groups\.|^projects\.[^.]+\.(?:group|same_as_group)$/.test(setting.path))
    return presses.find((press) => namedBy(setting, [`${press.question} ${press.option}`])) ?? null
  const names = [setting.path, setting.title]
    .map((one) => one.trim().toLowerCase())
    .filter((one) => one !== '')
  return (
    presses.find((press) =>
      [press.question, press.option].some((text) =>
        names.some((name) => saidIn(text.toLowerCase(), name)),
      ),
    ) ?? null
  )
}

/**
 * Whether an answer says yes, no, or neither (THREADS-FLOW.md §3.4): what the
 * orchestrator's one question about a channel — "make #disk for this? (yes ·
 * put it in #tade-here · no)" — is answered with. `#tade-here` is a no to the
 * channel, whatever else it says. Null for anything else, which answers nothing.
 */
export function saysYes(answer: string): boolean | null {
  const said = answer.trim().toLowerCase()
  if (said.includes('tade-here')) return false
  if (/^(no|nope|nah|don'?t|do not|not now|never)\b/.test(said)) return false
  if (/^(yes|yeah|yep|yup|sure|ok|okay|go ahead|do it|please|make it|sounds good)\b/.test(said))
    return true
  return null
}

/** The person's answer to the orchestrator's own question about making a channel. */
export interface ChannelAnswer {
  /** The question's id, as `tade_ask` gave it. */
  id: string
  /** Their words, or the option they pressed. */
  answer: string
  /** Yes, no, or an answer that is neither (`saysYes`). */
  yes: boolean | null
}

/**
 * How the person answered the orchestrator's newest question that names the
 * channel `#<name>` (or its id), out of `lines` in journal order — its
 * `question_asked`, `question_answered` and `said` lines. Null where it never
 * asked, or they have not answered.
 *
 * This is how `CHANNEL_REACH` reads a "yes" (THREADS-FLOW.md §3.4): a bare yes
 * names no channel, so it is theirs only as an answer to a question that did.
 * An answer is one of theirs on that question — typed or pressed, in the window
 * or on a paired device, or recorded by the orchestrator with their own line
 * (`said`, checked when it was written) — or a `said` line after the question
 * that is a yes or a no, before the orchestrator asked anything else, which a
 * bare yes would answer instead; any other line is about something else. A question an
 * agent asked never counts, however it was passed on: its words are not the
 * orchestrator's proposal.
 */
export function channelAnswer(
  name: string,
  id: string,
  lines: readonly WordsLine[],
): ChannelAnswer | null {
  const names = [...new Set([name, id].map((one) => `#${one.trim().toLowerCase()}`))].filter(
    (one) => one !== '#',
  )
  const text = (value: unknown) => (typeof value === 'string' ? value : '')
  const naming = (detail: Record<string, unknown>) => {
    const options = Array.isArray(detail.options) ? detail.options.map(text) : []
    const words = [text(detail.question), ...options].join('\n').toLowerCase()
    return names.some((one) => saidIn(words, one))
  }
  let at = -1
  for (let n = lines.length - 1; n >= 0 && at < 0; n--) {
    const line = lines[n]
    if (line?.type === 'question_asked' && line.detail.by === 'orchestrator' && naming(line.detail))
      at = n
  }
  const asked = lines[at]?.detail
  if (!asked) return null
  const qid = text(asked.id)
  const options = Array.isArray(asked.options) ? asked.options.map(text) : []
  let typed = true
  for (const line of lines.slice(at + 1)) {
    const detail = line.detail
    if (line.type === 'question_answered' && detail.id === qid) {
      const by = text(detail.by)
      const theirs = by === 'you' || by.startsWith('device ')
      const answer = theirs ? text(detail.answer) : by === 'orchestrator' ? text(detail.said) : ''
      if (answer.trim() === '') continue
      const option = typeof detail.picked === 'number' ? options[detail.picked] : undefined
      return { id: qid, answer, yes: saysYes(option ?? answer) }
    }
    if (line.type === 'question_asked' && detail.by === 'orchestrator') typed = false
    if (line.type === 'said' && typed) {
      const answer = text(detail.text)
      const yes = saysYes(answer)
      if (yes !== null) return { id: qid, answer, yes }
    }
  }
  return null
}
