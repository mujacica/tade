import { resolve } from 'node:path'
import { z } from 'zod'
import { WebSurface } from './away.ts'
import { BackupConfigSchema } from './backup.ts'
import { OWN_SIGN_IN } from './borrows.ts'
import { BoxesConfigSchema } from './boxes.ts'
import { BudgetSchema } from './budget.ts'
import { BumpConfig } from './bump-config.ts'
import { CLOSE_IDLE_HOURS_DEFAULT } from './close-when-done.ts'
import {
  CONVERSATIONS_KEPT_BY_DEFAULT,
  CONVERSATIONS_KEPT_SAID,
  conversationsKept,
} from './conversations-kept.ts'
import { ACCOUNT_KINDS, endpointRefused, headerRefused } from './endpoint.ts'
import { GIVE_WAY_DEFAULT, GIVE_WAY_MAX } from './give-way.ts'
import { expandHome } from './home.ts'
import { INBOX_ATTENTION } from './inbox-attention.ts'
import { IntakeSurface } from './intake.ts'
import { MachineName } from './machine-name.ts'
import { NotesConfigSchema } from './memory.ts'
import {
  FOLLOW_UP_DEPTH_DEFAULT,
  PAUSE_AFTER_HOURS_DEFAULT,
  REPORT_AFTER_HOURS_DEFAULT,
} from './overrun.ts'
import { isFullPath } from './paths.ts'
import { PERSONALITIES } from './personality.ts'
import { PrepareConfigSchema } from './prepare.ts'
import { ModelPriceSchema } from './prices.ts'
import { PUSH_MODES } from './project.ts'
import { SHARE_DAYS, SHARE_DAYS_MOST } from './shares.ts'
import { PROJECT_SYNC } from './sync.ts'
import { TaskSize } from './task-size.ts'
import { TaskSource } from './task-source.ts'
import {
  DEFAULT_THINKING,
  THINKING_LEVELS,
  type ThinkingLevel,
  thinkingWithin,
} from './thinking.ts'
import { UNATTENDED_TURNS_DEFAULT } from './waits.ts'

export { DEFAULT_THINKING, THINKING_LEVELS, type ThinkingLevel, thinkingWithin }

// Schema for ~/.tade/config.yaml. Objects are strict so a typo'd key is named
// rather than silently ignored: `parseConfig` reads past it and names it, the
// file keeps it, and `tade config --check` fails on it.

// The drivers that exist. Names with no implementation behind them used to be
// listed here and validated clean, which reads as a promise.
// tmux was one; a config naming it is read as pty and said (`gone.ts`).
const DriverId = z.enum(['pty'])
/**
 * The harnesses an agent can run in: the registry in the workbench has one adapter for each. One:
 * Tade's own agent on Pi Durable. A config naming one that is gone is read as it (`gone.ts`).
 */
export const HARNESS_IDS = ['durable'] as const
export type HarnessId = (typeof HARNESS_IDS)[number]
const Harness = z.enum(HARNESS_IDS)
const RouteName = z.string().regex(/^[a-z0-9][a-z0-9-]*$/)

/**
 * The steps that may each run on a route of their own (design §12.2): `act`,
 * the agent that changes code; `plan`, an agent whose work is a document
 * rather than a change (`produces`); `research`, one that reads and
 * investigates (`research`, `investigate`); and `answer`, an `answer` task.
 * Each new one falls back to the role it was before it existed — research to
 * plan, answer to act (`ROLE_FALLS_BACK`) — so a config that sets neither runs
 * exactly as it did. The orchestrator's own route is `orchestrator.*`.
 * Knowledge and review have no role until something runs them, because a
 * role nothing reads would be a setting Tade accepts and ignores.
 */
export const ROUTE_ROLES = ['act', 'plan', 'research', 'answer'] as const

/** What a role reads where it names no route of its own: the role it was before it existed. */
export const ROLE_FALLS_BACK: Readonly<
  Partial<Record<(typeof ROUTE_ROLES)[number], (typeof ROUTE_ROLES)[number]>>
> = {
  research: 'plan',
  answer: 'act',
}

export type RouteRole = (typeof ROUTE_ROLES)[number]

/**
 * One way of running an agent. Model and provider are passed to the harness,
 * which owns credentials, so a subscription, an API key and a local endpoint
 * are all just different routes.
 */

export const WorkerRoute = z.strictObject({
  harness: Harness.default('durable'),
  /** Harness provider name, e.g. `anthropic`, `openrouter`, `ollama`. */
  provider: z.string().optional(),
  /** Model id; may be `provider/id`. */
  model: z.string().optional(),
  /** How hard new agents think: `DEFAULT_THINKING` when unset. */
  thinking: z.enum(THINKING_LEVELS).optional(),
  /**
   * A second model, spelled as `model` is, to move to when the first refuses
   * on content policy — and on nothing else: rate limits and outages are the
   * account-swap work's. Unset means no fallback. Whether it can be used at
   * all is the harness's to declare (`capabilities.refusalFallback`), and
   * where it applies only from the next turn, that is said in its `why`.
   */
  fallback: z.string().optional(),
  /**
   * What new agents start on in a harness other than the route's own. A model
   * chosen for a Claude Code agent is not one for pi's, and each harness names
   * its models its own way.
   */
  harnesses: z
    .partialRecord(
      Harness,
      z.strictObject({
        provider: z.string().optional(),
        model: z.string().optional(),
        thinking: z.enum(THINKING_LEVELS).optional(),
        fallback: z.string().optional(),
      }),
    )
    .optional(),
})
export type WorkerRoute = z.infer<typeof WorkerRoute>

/** What an account is called: a folder name, so nothing that needs quoting. */
export const AccountName = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/)
  .refine((name) => name !== 'default', "'default' is each harness's own sign-in")

/** What a project group is called in the file. */
const GroupName = z.string().regex(/^[a-z0-9][a-z0-9-]*$/)

/**
 * An account a harness can run as, beside its own default: a second sign-in
 * kept apart from the first, so agents on both can work at once.
 */
export const Account = z.strictObject({
  harness: Harness,
  /**
   * Signed in to a plan, in the harness's own sign-in; paid for with an API key Tade keeps; or an
   * OpenAI-compatible server of your own choosing (`endpoint.ts`), which its agents run on.
   */
  kind: z.enum(ACCOUNT_KINDS).default('subscription'),
  /**
   * Whose it is, as the harness names the provider: `anthropic`, `deepseek`,
   * `openrouter`. Left out, it is Claude's, which every account was before
   * there was a choice (`account-cards.ts`). Only Claude's can carry project
   * work today; another's is a key said so on its card.
   */
  provider: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]*$/)
    .optional(),
  /** Start it with your own settings, skills and plugins, rather than bare. */
  share: z.boolean().default(true),
  /**
   * For an `api-key` account: the key itself. The harness is given a command
   * that prints it rather than the key, so it is never in a launch line or in
   * anybody else's settings file — but it is here, in plain sight, where you
   * can check it against the one the console shows you. An `endpoint` has one
   * where its server wants one, sent as `Authorization: Bearer`.
   */
  key: z.string().optional(),
  /** For an `endpoint` account: where it is, up to what comes before `/chat/completions`. */
  endpoint: z
    .string()
    .trim()
    .superRefine((said, ctx) => {
      const why = endpointRefused(said)
      if (why) ctx.addIssue({ code: 'custom', message: why })
    })
    .optional(),
  /** And what is sent with every request to it, by name: credentials, as `key` is. */
  headers: z
    .record(z.string(), z.string())
    .superRefine((headers, ctx) => {
      for (const [name, value] of Object.entries(headers)) {
        const why = headerRefused(name, value)
        if (why) ctx.addIssue({ code: 'custom', path: [name], message: why })
      }
    })
    .optional(),
  /** What an `endpoint` runs where nothing names a model; where it has one alone, that one. */
  model: z.string().trim().min(1).optional(),
  /** What an `endpoint` has, for a server that does not list its models. */
  models: z.array(z.string().trim().min(1)).min(1).optional(),
  /**
   * The folder this account is, where the person already keeps one
   * (`~/.claude-work`): its sign-in, its CLAUDE.md, its skills and its plugins.
   * Theirs, so Tade never makes, links into, moves or removes anything in it.
   * Unset, it is one Tade makes under its home (`accountDir`), which is what
   * `share` is about.
   */
  folder: z
    .string()
    .trim()
    .regex(/^(?:\/|~\/)./, 'a folder is written whole: from / or from ~/')
    .optional(),
  /**
   * May see every project, whatever they link: for the orchestrator or a chat,
   * never in place of a link for an agent (`links.ts`). The person's alone to set.
   */
  every_project: z.boolean().optional(),
  /**
   * The company it belongs to, a project group by its name (`companies.ts`):
   * one or none. It then carries that company's projects, and those of no company that link it.
   */
  company: GroupName.optional(),
  /** A mark of who was signed in (`identityOf`) when it was given to its company, as a link keeps one. */
  who: z.string().min(1).optional(),
})
export type Account = z.infer<typeof Account>

/** What an account says that one of its kind cannot, or leaves out: the key and why, each. */
function endpointIssues(name: string, account: Account): [string, string][] {
  const theirs = ['endpoint', 'headers', 'model', 'models'] as const
  if (account.kind !== 'endpoint')
    return theirs.flatMap((key): [string, string][] =>
      account[key] === undefined
        ? []
        : [[key, `only an account of \`kind: endpoint\` has one, and "${name}" is not`]],
    )
  return [
    ...(account.endpoint === undefined
      ? [
          ['endpoint', `"${name}" is a custom endpoint and does not say where it is`] as [
            string,
            string,
          ],
        ]
      : []),
    ...(account.provider !== undefined
      ? [['provider', 'a custom endpoint is its own provider: leave this out'] as [string, string]]
      : []),
  ]
}

export { OWN_SIGN_IN }

const ProjectAccount = z.union([z.literal(OWN_SIGN_IN), AccountName])

/** When a thread tells the person a reply came: every reply, only when it asks, or never. */
export const THREAD_NOTIFY_CHOICES = ['all', 'asks', 'none'] as const

/**
 * What threads' own agents run on (`threadModelOf`, `thread-models.ts`): a
 * size (`medium`), a route's name or a model id, as a size row takes one; how
 * hard they think; and as whom. Each unset is the next one out — a thread's
 * own choice, its channel's, every thread's, then the `medium` size's.
 */
const ThreadModelConfig = {
  model: z.string().trim().min(1).max(120).optional(),
  thinking: z.enum(THINKING_LEVELS).optional(),
  account: ProjectAccount.optional(),
  notify: z.enum(THREAD_NOTIFY_CHOICES).optional(),
}

/**
 * How many quiet days archive a thread by itself (`threadArchiveDaysOf`); 0 is
 * never. A pinned thread and one with a question waiting are never archived,
 * and nothing is deleted.
 */
const ArchiveAfterDays = z.int().min(0).max(3650)

/** What nothing says: two weeks, as a quiet thread folds under Older (`QUIET_MS`). */
export const THREAD_ARCHIVE_DAYS = 14

/** One channel's own answers, by its minted id (`channel:<id>` without its kind): a rename never moves them. */
export const ChannelConfigSchema = z.strictObject({
  ...ThreadModelConfig,
  /** Its own quiet days, over every thread's; unset is as every thread. */
  archive_after_days: ArchiveAfterDays.optional(),
})
export type ChannelConfig = z.infer<typeof ChannelConfigSchema>

/** Every thread's answers, under each channel's (`threads`). */
export const ThreadsConfigSchema = z
  .strictObject({
    ...ThreadModelConfig,
    /**
     * What names a new thread from its first words (`threadTitlesOf`): a size
     * (`small`, unset), a route or a model; `off` keeps its first words.
     */
    titles: z.string().trim().min(1).max(120).optional(),
    /** Quiet days before a thread is archived by itself; 0 is never (`THREAD_ARCHIVE_DAYS`). */
    archive_after_days: ArchiveAfterDays.default(THREAD_ARCHIVE_DAYS),
  })
  .prefault({})

/**
 * When a link takes work (`link-rows.ts`): whenever it can run it, only while every link before
 * it for that work has used up its plan, or only when somebody names it.
 */
export const LINK_WHEN = ['always', 'full', 'asked'] as const
export type LinkWhen = (typeof LINK_WHEN)[number]

/** One account and model a project's work may go to (`link-rows.ts`), and who it was signed in as when linked. */
export const ProjectLink = z.strictObject({
  account: ProjectAccount,
  /** One model, or `opus` for the newest of that line the account has; every model it has where left out. */
  model: z
    .string()
    .trim()
    .regex(/^[\w./[\]-]+$/, 'a model by its id, like claude-opus-5-6, or a line of them, like opus')
    .refine((said) => !/(?:^|\/)default$/i.test(said), 'leave the model out for every model it has')
    .optional(),
  /** The sizes of work it is for; all of them where left out. */
  for: z.array(TaskSize).min(1).optional(),
  /**
   * When it takes work. Left out, the first link for a size of work always does, and a later
   * one never does by itself: a start says so rather than going there (`linkWhen`).
   */
  when: z.enum(LINK_WHEN).optional(),
  /** How hard it thinks; its route's, else `DEFAULT_THINKING`, where left out. */
  thinking: z.enum(THINKING_LEVELS).optional(),
  /** A mark of who was signed in (`identityOf`): somebody else there now is not who was linked. */
  who: z.string().min(1).optional(),
})
export type ProjectLink = z.infer<typeof ProjectLink>

/**
 * What a task of one size runs on, in object form: a model (or route name),
 * optional provider, optional thinking level, and optional account (sign-in) —
 * the same four fields the orchestrator has. A bare string under
 * `workers.sizes.<size>` is still accepted and read as `{ model: that }`.
 */
export const SizeConfig = z.strictObject({
  /** Model id (may be `provider/id`), or a route name in `workers.routes`. */
  model: z.string().trim().min(1).optional(),
  /** Harness provider name, e.g. `anthropic`, `openrouter`, `ollama`. */
  provider: z.string().trim().min(1).optional(),
  /** How hard tasks of this size think; unset falls back to the resolved route's thinking. */
  thinking: z.enum(THINKING_LEVELS).optional(),
  /**
   * Which of the harness's sign-ins tasks of this size run as: an account by
   * name, or `default` for the harness's own sign-in. Unset falls back to the
   * project's / machine's account row (`accountFor`).
   */
  account: ProjectAccount.optional(),
})
export type SizeConfig = z.infer<typeof SizeConfig>

/** A size entry in `workers.sizes`: a bare model/route string, or a `SizeConfig` object. */
export const SizeEntry = z.preprocess(
  (value) => (typeof value === 'string' ? { model: value } : value),
  SizeConfig,
)

/** Where agents do their work. */
export const AGENT_WORKSPACES = ['checkout', 'worktree'] as const
export type AgentWorkspace = (typeof AGENT_WORKSPACES)[number]

/** When an agent commits: everything when done, only its own files, as it goes, or never. */
/** A project's own answer to `agents.close_when_done`; unset follows it. */
export const CLOSE_WHEN_DONE = ['on', 'off'] as const

/** A project's own answer to `agents.no_attribution`; unset follows it. */
export const NO_ATTRIBUTION = ['on', 'off'] as const

/** What becomes of a linked project's agent reaching outside its project (`folders.ts`). */
export const OTHER_FOLDERS = ['report', 'block', 'off'] as const
export type OtherFolders = (typeof OTHER_FOLDERS)[number]

export const COMMIT_RULES = ['when-done', 'own-files', 'as-you-go', 'never'] as const
export type CommitRule = (typeof COMMIT_RULES)[number]

/**
 * When Tade runs a project's checks on its own, and what a red one does.
 *
 * `before` is written as *what Tade does unasked*, because that is all it can
 * honestly promise: with `approvals.mode: 'policy'` a push an agent makes is
 * held while the checks run, and with the default `bypass` nothing can be
 * held at all — the agent is told the rule and Tade records what happened.
 * A person typing `git push` in a terminal is nobody's to hold.
 */
export const ChecksConfigSchema = z.strictObject({
  /**
   * When Tade runs them unasked. `push` is the cheapest rule that catches what others would see;
   * `off` also stops the window's batched full run on HEAD (`batchRunsFor`), leaving it to CI.
   */
  before: z.enum(['off', 'commit', 'push', 'commit and push']).default('push'),
  /** What a failed required check does: hold it and hand back the tail, say so, or only write it down. */
  on_red: z.enum(['hold', 'tell', 'note']).default('hold'),
  /**
   * Who runs the full checks in a shared checkout: every agent, or the window once a batch on HEAD;
   * unset, batched where the project says how to run related tests (`batchedFor`).
   */
  full: z.enum(['per-task', 'batched']).optional(),
  /**
   * Run only these check ids; everything the project defines when empty. A
   * blunt narrowing, and not where the ACTIONS page writes what somebody said
   * about one check — that is `run_here`, which says the opposite of the
   * reading for the one check it names and goes on following the reading for
   * everything else, including whatever CI gains tomorrow.
   */
  only: z.array(z.string()).default([]),
  /**
   * Which of them Tade runs on *this* machine, by check id, over what the
   * project's own CI and commit hook say: `false` is one it does not run here,
   * `true` is one the reading gave up on and somebody wants anyway.
   *
   * Only what differs from the reading is written down, so a step added to CI
   * tomorrow is checked here tomorrow. Set from the ACTIONS page, and belongs
   * under `projects.<name>.checks` rather than here — a check id is one
   * project's own, and one written here applies to every project on the
   * machine.
   */
  run_here: z.record(z.string(), z.boolean()).default({}),
  /** How many of one run's checks may go side by side. One marked `alone` still runs by itself. */
  parallel: z.int().positive().default(2),
  /**
   * How many runs may hold this machine at once, across every project and
   * worktree — and a suite started from a shell waits for the same turn. The
   * machine's, so no project answers it (`ProjectConfigSchema.checks`).
   */
  suites: z.int().positive().default(1),
  /** Show what CI says about the same commit beside the local run. Inert without a forge. */
  ci: z.boolean().default(true),
})
export type ChecksConfig = z.infer<typeof ChecksConfigSchema>

// `.partial()` leaves a field's default inside its optional wrapper, so a
// project naming only `before` would still fill every other field and
// `checksFor` would spread those defaults over the machine's answers.
const ProjectChecksConfigSchema = ChecksConfigSchema.omit({ suites: true }).extend({
  before: ChecksConfigSchema.shape.before.unwrap().optional(),
  on_red: ChecksConfigSchema.shape.on_red.unwrap().optional(),
  only: ChecksConfigSchema.shape.only.unwrap().optional(),
  run_here: ChecksConfigSchema.shape.run_here.unwrap().optional(),
  parallel: ChecksConfigSchema.shape.parallel.unwrap().optional(),
  ci: ChecksConfigSchema.shape.ci.unwrap().optional(),
})

export const ProjectConfigSchema = z.strictObject({
  /**
   * Where the project's checkout is, absolute once read: `~/vrolta` in the
   * file is the home's `vrolta` to every reader. Expanded here, the one place
   * the root is read, because a reader that forgot ran git in a literal `~`
   * — the queue's start-time look did, and held work in that project was
   * never let go. The file keeps what was written (`writeSetting` edits the
   * document, never this value).
   */
  root: z.string().min(1).transform(expandHome),
  /**
   * What to call it on screen, where that is not its name.
   *
   * **Its name is its id, and renaming is a label rather than an id.** The
   * name is in every task id (`tade/manage-projects`), in the `Tade-Task:`
   * trailer of every commit those agents made, in the folder each task keeps
   * its files in (`<home>/projects/<name>/tasks/`), and in every line of the
   * journal ever written about any of them. Nothing of that is Tade's to
   * rewrite: a trailer is on somebody else's machine the moment it is pushed, and the
   * journal is append-only on purpose. So a rename that changed the id would
   * orphan every task in it — which is worse than no rename at all — and this
   * is the whole of what one does instead: the tabs and the headings say this,
   * and every id stays exactly where it was.
   */
  title: z.string().min(1).optional(),
  brief: z.string().optional(),
  /** The group whose answers stand under this project's own (`groups.ts`): one, or none. */
  group: GroupName.optional(),
  /**
   * Where this project's agents work, over `agents.workspace`. A repository
   * whose agents work on one thing at a time wants `checkout`; two unrelated
   * efforts in one repository want a `worktree` each — and on a machine with
   * both, both are true at once, which is why the answer is a project's and
   * not the machine's. A worktree's lanes get a stable `PORT` of their own;
   * agents sharing a checkout get no per-task `PORT`. Unset is the machine's
   * answer, so a config written before this key existed means exactly what it meant.
   */
  workspace: z.enum(AGENT_WORKSPACES).optional(),
  /** What reaches this project's remote, over `agents.push`; resolved by `pushFor`, which says where it cannot hold. */
  push: z.enum(PUSH_MODES).optional(),
  /** Names a route in `workers.routes`. */
  worker: RouteName.optional(),
  /**
   * At most this many agents at once, which the queue waits under and a start
   * a person asks for goes past; as many as you start unless set.
   */
  max_parallel: z.int().positive().optional(),
  /** Whether this project's finished agents close by themselves, over `agents.close_when_done`. */
  close_when_done: z.enum(CLOSE_WHEN_DONE).optional(),
  /** When this project's long work is reported, paused and asked about, over the `agents` keys of the same name. */
  report_after_hours: z.number().min(0).max(720).optional(),
  pause_after_hours: z.number().min(0).max(720).optional(),
  follow_up_depth: z.int().min(0).max(100).optional(),
  /** Whether Tade's name stays out of this project's repository and forge, over `agents.no_attribution`. */
  no_attribution: z.enum(NO_ATTRIBUTION).optional(),
  /**
   * How to check the work, for a project whose CI and commit hook cannot be
   * read. Everything else reads its checks out of what the project already
   * says — its workflows and its hook — so this is the whole of what anybody
   * writes down, and it is one line here rather than a file Tade puts in
   * somebody's repository.
   */
  test_command: z.string().min(1).optional(),
  /** What this project may spend in a day, beside what the machine may (`budget.ts`). */
  budget: BudgetSchema.optional(),
  /** This project's own answer to any of the `checks` settings but `suites`, which is the machine's. */
  checks: ProjectChecksConfigSchema.optional(),
  /** What a new worktree is given before its agent starts, over what the project says (`prepare.ts`). */
  prepare: PrepareConfigSchema.optional(),
  /**
   * Whether this checkout is kept in step with origin (`sync.ts`):
   * fast-forwarded by itself when every rule passes, asked first, or never.
   * This checkout's own answer, so never carried. `ff` and `merge`, which an
   * older Tade took, are read as `origin` and said (`gone.ts`).
   */
  sync: z.enum(PROJECT_SYNC).optional(),
  /**
   * Which account this project's new agents run as, by harness, over
   * `workers.accounts`: a personal repository on your own sign-in and a
   * company one on the company's, both at once on one machine. Read through
   * `accountFor`; an agent already working keeps the one it started as.
   */
  accounts: z.partialRecord(Harness, ProjectAccount).optional(),
  /**
   * The accounts and models this project's work may go to, in the order they
   * are tried (`link-rows.ts`). Written, it goes to no other, and each account
   * carries only projects that link it (`links.ts`). A list rather than a map,
   * so it is written whole.
   */
  links: z.array(ProjectLink).optional(),
  /**
   * How a start chooses among links that can run: the first of them, or
   * `evenly`, the least used plan among those with the first one's model.
   */
  share: z.enum(['in-order', 'evenly']).optional(),
  /**
   * What the agents of a project with links are given beside the fixed list
   * (`given.ts`), each by name: variables of the environment, connections
   * (`linear`, `notion`), notes about everything, by when each was taken, and
   * folders outside the project, by path.
   */
  allow: z
    .strictObject({
      env: z
        .array(
          z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'a variable is named, without its value'),
        )
        .optional(),
      connections: z.array(z.string().min(1)).optional(),
      notes: z.array(z.string().min(1)).optional(),
      folders: z
        .array(z.string().regex(/^(?:\/|~\/)/, 'a folder is a whole path, from / or ~/'))
        .optional(),
    })
    .optional(),
  /**
   * What becomes of the agents of a project with links reaching for other
   * projects' folders, Tade's own files, other accounts' or the shell's
   * startup files (`folders.ts`): `report` unless set, which stops nothing.
   * On macOS alone.
   */
  other_folders: z.enum(OTHER_FOLDERS).optional(),
  /**
   * One folder this project's builds share (`shared-builds.ts`): each
   * declared tool builds in its own folder under it (`BUILD_TOOLS` —
   * `xcodebuild -derivedDataPath`, `CARGO_TARGET_DIR`), Xcode's behind a
   * lock Tade holds, and one nobody built in for a day is swept. Absolute or
   * under `~`, kept as written and expanded where it is read.
   */
  builds: z
    .strictObject({
      shared: z
        .string()
        .min(1)
        .refine((path) => isFullPath(path) || path === '~' || path.startsWith('~/'), {
          message: 'a shared build folder is a full path, or one under ~',
        })
        .optional(),
    })
    .optional(),
})

/**
 * What several projects share, set once (`groups.ts`): every setting a project can
 * answer for itself but what is only ever one project's — where it is, what it is
 * called, its brief, and which of its own checks run here, since a check id is read out
 * of one repository. Made out of the project's schema, so a setting a project gains is
 * one a group can answer on the same day. A budget or `max_parallel` here is each
 * project's own default, never a total between them.
 */
export const GroupConfigSchema = ProjectConfigSchema.omit({
  root: true,
  brief: true,
  group: true,
  links: true,
  share: true,
  allow: true,
  other_folders: true,
  builds: true,
}).extend({
  /** What to call it on screen, where that is not its name: renaming changes this alone. */
  title: z.string().min(1).optional(),
  /** The person marked it as a company: its projects go to its accounts alone (`companies.ts`). */
  company: z.boolean().optional(),
  /** Tade may hear of this company too, beside its own orchestrator (`orchestrators.ts`). Off unless the person says. */
  tade_reaches: z.boolean().optional(),
  /** What this company's own orchestrator runs on: one account of the company's, and a model. */
  orchestrator: z
    .strictObject({
      account: ProjectAccount.optional(),
      model: z.string().min(1).optional(),
      provider: z.string().min(1).optional(),
      thinking: z.enum(THINKING_LEVELS).optional(),
      /** As `orchestrator.when_full`, among this company's accounts. */
      when_full: z.array(ProjectAccount).min(1).optional(),
    })
    .optional(),
  checks: ProjectChecksConfigSchema.omit({ run_here: true }).optional(),
})
export type GroupConfig = z.infer<typeof GroupConfigSchema>

/**
 * The ways Tade can talk to a server, as a declaration names them.
 *
 * One list: the schema refuses anything else, and `tade mcp add` offers
 * exactly these — because a second copy of it somewhere would be the thing
 * that accepts a word the config then refuses to load. Which of them is
 * actually implemented is `MCP_TRANSPORTS` in the broker, which is a
 * different question: a name nothing implements yet is a server said to be
 * unreachable, not a config that will not load.
 */
export const MCP_TRANSPORT_NAMES = ['stdio', 'http', 'sse'] as const

/**
 * How a server's credential reaches it, as the schema and `tade mcp add`
 * both read them: one list, so the CLI never offers a word the config would
 * refuse to load. `oauth` is a hosted server whose only sign-in is a browser
 * flow — the credential is an access token somebody signed in for.
 */
export const MCP_AUTH_KINDS = ['none', 'env', 'bearer', 'header', 'oauth'] as const

/**
 * One MCP server, as a person declares it.
 *
 * Strict, because the schema is the only reader: a typo has to be an error at
 * `tade config --check` and never a setting silently ignored. What is left
 * out the catalogue fills in — `packages/mcp/core/src/catalogue.ts` ships the
 * ones Tade knows about, listed and off — and whether the merged declaration
 * can actually work is `declared()`'s to say, in words, because the catalogue
 * is code and the schema cannot see it.
 */
const McpServerSchema = z.strictObject({
  /**
   * Whether this server is on. Off for every one of them, the popular ones
   * included: a server is somebody else's code with tools your agents will
   * call. It connects the next time Tade starts; turning it off is at once.
   */
  enabled: z.boolean().optional(),
  /**
   * How Tade talks to it: `stdio` starts a program and talks over its pipes,
   * `http` and `sse` reach one that is already running, here or somewhere else.
   */
  transport: z.enum(MCP_TRANSPORT_NAMES).optional(),
  /**
   * The program Tade starts, for a `stdio` server. Tade never installs it:
   * one that is not there is listed as needing setting up, with the line to run.
   */
  command: z.string().min(1).optional(),
  /** What that program is started with. `${project}` is the project's root. */
  args: z.array(z.string()).optional(),
  /** Where an `http` or `sse` server answers. */
  url: z.string().min(1).optional(),
  /**
   * Environment the started program gets. Never a credential: those are kept
   * where credentials are kept and are never written here.
   */
  env: z.record(z.string(), z.string()).optional(),
  /** Headers sent with every request. Never a credential, for the same reason. */
  header: z.record(z.string(), z.string()).optional(),
  /**
   * How its credential reaches it: as an environment variable of the program
   * Tade starts, as `Authorization: Bearer`, as a header you name, or — for a
   * hosted server — as an OAuth access token somebody signed in for in their
   * browser (`oauth`; the sign-in is authorization code with PKCE, and the
   * token is kept where this Tade keeps every key).
   */
  auth: z.enum(MCP_AUTH_KINDS).optional(),
  /** The variable or header the credential goes in, for `env` and `header`. */
  auth_name: z.string().min(1).optional(),
  /**
   * The word before the credential in the `Authorization` header, for
   * `bearer`, when the vendor names its own scheme rather than `Bearer`
   * (Sentry's hosted MCP server takes `Sentry-Bearer`). Unset means `Bearer`.
   */
  auth_scheme: z.string().min(1).optional(),
  /**
   * The environment variable your key is already in, when it is not the one
   * Tade looks in. Whatever is set there wins over what you pasted.
   */
  key_env: z.string().min(1).optional(),
  /**
   * Offer only these of its tools to your agents, by the name Tade gives
   * them. Empty offers all — which is what a server you trust gets and one
   * you are trying does not.
   */
  tools: z.array(z.string()).optional(),
  /**
   * One of it for this window, or one per project, started in that project's
   * own directory. Never one per agent: that is a process per agent, and a
   * third party's handle on a worktree Tade's gate cannot see into.
   */
  scope: z.enum(['window', 'project']).optional(),
  /** What you turned it on for, in a line. The popular ones come with their own words. */
  about: z.string().optional(),
})

/** Whether a pattern compiles, so a typo is caught at `--check` time. */
function isPattern(source: string): boolean {
  try {
    new RegExp(source)
    return true
  } catch {
    return false
  }
}

/** The editors Tade knows how to open a file at a line in. */
export const EDITORS = [
  'code',
  'cursor',
  'windsurf',
  'zed',
  'idea',
  'subl',
  'nvim',
  'vim',
  'emacs',
  'system',
] as const
export type EditorName = (typeof EDITORS)[number]

/** How often the window asks what is current, and how long each answer stands. */
export const UPDATE_CHECKS = ['daily', 'weekly', 'never'] as const
export type UpdateCheck = (typeof UPDATE_CHECKS)[number]

/** How long an answer about what is current stands before the window asks again. Null is never. */
export function updateCheckEvery(check: UpdateCheck): number | null {
  if (check === 'never') return null
  return (check === 'weekly' ? 7 : 1) * 24 * 60 * 60 * 1000
}

/** Who answers when queued work is held: the person, asked by the orchestrator, or the orchestrator. */
export const QUEUE_HOLDS = ['ask', 'orchestrator'] as const
export type QueueHolds = (typeof QUEUE_HOLDS)[number]

export const ConfigSchema = z
  .strictObject({
    workspace: z
      .strictObject({
        driver: DriverId.default('pty'),
        /**
         * Where lanes go when the driver above cannot be provided. Reported
         * loudly when it happens. Set it to the same value as `driver` to
         * refuse instead.
         */
        fallback: DriverId.default('pty'),
      })
      .prefault({}),
    /** What each driver is made with, by its name in the workbench's registry. Read on open. */
    drivers: z
      .strictObject({
        pty: z
          .strictObject({
            /**
             * Lines each lane keeps to scroll back through. Every line is memory
             * for as long as the lane lives, in every lane, and fewer is history
             * nobody gets back — so lowering it is a person's call, and it
             * stays where it always was. Capped at ten times that, past which
             * thirteen full lanes stop being a cost and start being the machine.
             */
            scrollback: z.int().positive().max(100_000).default(10_000),
          })
          .prefault({}),
      })
      .prefault({}),
    orchestrator: z
      .strictObject({
        harness: Harness.default('durable'),
        // The harness renders either its own terminal UI or a machine protocol,
        // never both; Tade renders the orchestrator itself so the window and a
        // phone can share one session.
        provider: z.string().optional(),
        model: z.string().optional(),
        /** How hard it thinks before it answers; `DEFAULT_THINKING` when unset. */
        thinking: z.enum(THINKING_LEVELS).optional(),
        /**
         * Which of its harness's accounts it runs as, so a plan that has run out
         * is not the one you talk through: `default` is the harness's own sign-in,
         * which is also what leaving it out means while there is no other
         * (`accountUnsaid`). Read through `orchestratorAccount`.
         */
        account: ProjectAccount.optional(),
        /**
         * The accounts it goes on as, in order, while its own has used up its
         * plan, and back once there is room again (`orchestratorOn`). Left out,
         * it stays where it is.
         */
        when_full: z.array(ProjectAccount).min(1).optional(),
        /**
         * One orchestrator for each company rather than one for every project
         * (`orchestrators.ts`). Unset is one. Only the person changes it.
         */
        per_company: z.boolean().optional(),
        /** Where its own tools and extensions are read from; `extensions` in the home when unset (`extensionsRoot`). */
        extensions: z.string().optional(),
        /** How full its context may get, in percent, before Tade compacts it between turns; 0 never. */
        compact_at: z.int().min(0).max(100).default(80),
        /**
         * How it sounds: its wording and humour, never what it does
         * (`PERSONALITY_RULE`). Vanilla adds nothing to its instructions.
         */
        personality: z.enum(PERSONALITIES).default('vanilla'),
        /**
         * Whether Tade counts how you talk out of what you said to it, for the
         * `you` personality (`personality-you.ts`). Off unless you turn it on,
         * never the orchestrator's to turn on, and off deletes what was kept.
         */
        learn_you: z.boolean().default(false),
        /**
         * Work it leaves running so its turn can end (`tade_background`,
         * `@tade/core`'s `jobs.ts`): how many at once, and how long a command
         * may run before it is stopped.
         */
        background: z
          .strictObject({
            most: z.int().min(1).max(16).default(4),
            limit_minutes: z.int().min(1).max(1440).default(30),
          })
          .prefault({}),
      })
      .prefault({}),
    workers: z
      .strictObject({
        /** Which route to use when a project doesn't name one. */
        default: RouteName.default('default'),
        // prefault, not default: the fallback is an input to parse, so the
        // built-in route picks up the harness default like any other route.
        routes: z.record(RouteName, WorkerRoute).prefault({ default: {} }),
        /**
         * Which route each step runs on, by role (design §12.2), between a
         * project's own route and the default: `act: deep` puts every agent
         * that changes code on `deep` unless its project names another.
         */
        roles: z.partialRecord(z.enum(ROUTE_ROLES), RouteName).default({}),
        /**
         * What a task runs on by the size whoever made it chose, between the
         * project's own route and the role's: a model, spelled as a route's
         * model is (`small: openrouter/mistralai/mistral-5-flash`), a route's
         * name (`small: flash`), which wins where it is one, or an object with
         * `model`, `thinking`, `provider` and `account`. A size is chosen for
         * one task; a role is inferred from its kind, so size wins.
         */
        sizes: z.partialRecord(TaskSize, SizeEntry).default({}),
        bump: BumpConfig,
        /**
         * Which route work runs on by where it came from: `slack: sonnet` puts
         * whatever Slack started on `sonnet`, whatever its kind. Between the
         * project's own route and the size; empty is by kind of work.
         */
        sources: z.partialRecord(TaskSource, RouteName).default({}),
        /**
         * Which account new agents of each harness run as, in every project that
         * does not say: `default` is the harness's own sign-in, which is also what
         * leaving it out means while there is no other account. Once there is,
         * leaving it out is no answer and nothing starts on a guess (`accountUnsaid`).
         */
        accounts: z.partialRecord(Harness, ProjectAccount).default({}),
        /**
         * What each harness's own sign-in is called, where you have given it a
         * name: `claude-code: work`. A label and nothing more — it signs in
         * where it always did (`~/.claude`, `CODEX_HOME`), and the folder is
         * the harness's. The name works wherever an account is chosen, and
         * means the own sign-in there (`isOwnSignIn`); one an added account of
         * the same harness already has is refused, since one name is one
         * sign-in.
         */
        default_names: z.partialRecord(Harness, AccountName).default({}),
        /**
         * Whether the harness's own sign-in (`~/.claude`, or the
         * `CLAUDE_CONFIG_DIR` Tade was started with) is an account at all. Off,
         * it is listed and offered nowhere and nothing runs as it
         * (`own-sign-in.ts`); its folder and its sign-in are left as they are.
         */
        own_sign_in: z.boolean().default(true),
        /** The own sign-in may see every project, as `accounts.<name>.every_project` says of an added one. */
        own_every_project: z.boolean().optional(),
        /** The company the own sign-in belongs to, as `accounts.<name>.company` says of an added one. */
        own_company: GroupName.optional(),
        /** And who was signed in to it then (`accounts.<name>.who`). */
        own_who: z.string().min(1).optional(),
        /**
         * Moving work off a plan about to run out, to another signed-in
         * account of the same harness with room (`swap.ts`): new agents at
         * once, running ones and the orchestrator as each finishes its turn,
         * conversations carried. Off by default (2026-12-29: "make sure auto
         * swap is off per default"): which sign-in agents run as is whose money
         * and whose permissions, so the person turns it on; an explicit `true`
         * still works. Only ever to the accounts they named in `to`. A project with
         * links says for itself (`when`), and so does the orchestrator (`when_full`).
         */
        swap: z
          .strictObject({
            enabled: z.boolean().default(false),
            /** How full a window may get, in percent, before its work moves. */
            at: z.number().int().min(50).max(100).default(90),
            /** Whether work comes back once the window that moved it resets. */
            back: z.boolean().default(true),
            /** The accounts it may move work to. None named, it moves nothing. */
            to: z.array(ProjectAccount).default([]),
          })
          .prefault({}),
      })
      .prefault({}),
    /** Accounts beyond each harness's own sign-in, by name. */
    accounts: z.record(AccountName, Account).default({}),
    approvals: z
      .strictObject({
        // Default: never interrupt. Tade still classifies and records every
        // tool call, so the journal stays honest even when nothing is gated.
        mode: z.enum(['bypass', 'policy']).default('bypass'),
        /** Tools that never ask, when mode is `policy`. */
        auto_allow: z.array(z.string()).default([]),
        /**
         * Your own rules, for the things only you know are dangerous here.
         * They can only make Tade stricter — there is no `auto` to write, and
         * where one disagrees with a built-in the stricter wins. Loosening is
         * `auto_allow`, which names exact tools on purpose.
         */
        rules: z
          .array(
            z.strictObject({
              /** A regular expression, matched against the command. */
              match: z.string().min(1).refine(isPattern, 'not a usable regular expression'),
              tier: z.enum(['soft', 'hard']),
              /** One clause to say out loud. */
              reason: z.string().optional(),
            }),
          )
          .default([]),
      })
      .prefault({}),
    // Only keys that drive something. A setting Tade accepts and ignores is
    // worse than one it doesn't have, because it reads like a promise.
    surfaces: z
      .strictObject({
        /** The box `ctrl+k` opens, and what it is allowed to know. */
        search: z
          .strictObject({
            /**
             * Whether what is happening — what each agent is doing, what it was
             * asked for in their own words, what queued work waits on, your
             * notes — is put in front of whoever reads a sentence typed into
             * search.
             *
             * On, because without it the question is "which of these names did
             * you mean" and the answer to "the agent on test coverage" is not a
             * name. Off, search is what it always was: letters matched against
             * what Tade has, which never leaves the machine — and the letters
             * still read what is happening either way, because matching it here
             * sends nothing anywhere.
             *
             * Said where somebody is deciding, not only here: on the field
             * where the key that would read it is pasted, and in the README.
             */
            context: z.boolean().default(true),
          })
          .prefault({}),
        /**
         * The away view: Tade's own pages, served from this machine to a device
         * you paired, so "is anything waiting for me" has an answer from a
         * phone. Its keys are in `away.ts`, beside the sentences that have to
         * be said about each of them, and `surfaceOf` (`@tade/web`'s
         * `surface.ts`) is the one reader.
         */
        web: WebSurface,
        intake: IntakeSurface,
        /**
         * How the window is divided. Sizes are wishes: a sidebar wider than
         * the terminal leaves nothing to watch, so they are fitted rather than
         * obeyed. Which pane you were on is remembered separately, in
         * `<home>/window.json`, because that is the part people notice.
         */
        window: z
          .strictObject({
            sidebar_width: z.int().positive().optional(),
            strip_height: z.int().positive().optional(),
            /**
             * Where a file opens when you click it. Unset means: the editor
             * whose terminal Tade is running in, then $VISUAL or $EDITOR,
             * then whatever the system opens that kind of file with.
             */
            editor: z.enum(EDITORS).optional(),
            /**
             * How often the window asks what is current — the npm registry,
             * Homebrew, Tade's own git remote — and puts a chip in the strip
             * when something can move forward. `never` asks nothing on a
             * clock; Settings › Updates still asks when its button is pressed.
             */
            check_updates: z.enum(UPDATE_CHECKS).default('daily'),
            /**
             * A `tade serve` run from Tade's repository reloads onto a commit
             * checked out there that changes its code (`follow-commit.ts`). An
             * installed Tade, and a window with a screen, never do.
             */
            reload_on_commit: z.boolean().default(true),
            /**
             * A desktop notification when an agent starts wanting you while
             * the window is behind something else — once per wait, and only
             * where the terminal is known to show one (`notifies`, Ghostty).
             */
            notify: z.boolean().default(true),
            /**
             * How the Inbox asks for your eye when something starts waiting
             * on you (`inboxAttention`): `full` pulses its tile, reminds you
             * now and then while it goes unseen, and rings — a desktop
             * notification, or the terminal's bell; `quiet` only pulses;
             * `off` leaves the tile steady.
             */
            inbox_attention: z.enum(INBOX_ATTENTION).default('full'),
            /**
             * Less motion: what moves only to look alive — the mark turning on
             * an empty pane — holds still. A terminal has no system setting to
             * ask, so it is asked here. Spinners still turn: they say work is
             * going on.
             */
            reduce_motion: z.boolean().default(false),
            /**
             * The keys the window keeps for itself, by what they do. Anything
             * not here goes to the agent or terminal you are typing at, and
             * while one has the keyboard only `leader`, talking and `search`
             * reach Tade — `search` not in a full-screen program. A key
             * with shift, or ctrl with a digit or m, reaches Tade only where
             * the terminal speaks the Kitty keyboard protocol.
             */
            keys: z
              .strictObject({
                search: z.string().min(1).default('ctrl+k'),
                next_agent: z.string().min(1).default('tab'),
                previous_agent: z.string().min(1).default('shift+tab'),
                orchestrator: z.string().min(1).default('ctrl+/'),
                next_waiting: z.string().min(1).default('ctrl+q'),
                new_agent: z.string().min(1).default('ctrl+n'),
                new_terminal: z.string().min(1).default('ctrl+t'),
                /** A new thread, in the Threads place. */
                new_thread: z.string().min(1).default('ctrl+shift+t'),
                /** The Threads place; pi's newline while something is on the line. */
                threads_tab: z.string().min(1).default('ctrl+j'),
                /** In Threads, the thread before and after it with something unread. */
                previous_unread_thread: z.string().min(1).default('alt+up'),
                next_unread_thread: z.string().min(1).default('alt+down'),
                open_project: z.string().min(1).default('ctrl+o'),
                extensions: z.string().min(1).default('ctrl+shift+e'),
                settings: z.string().min(1).default('ctrl+,'),
                fill_bottom: z.string().min(1).default('ctrl+shift+f'),
                keys_sheet: z.string().min(1).default('f1'),
                plans: z.string().min(1).default('ctrl+shift+p'),
                reload: z.string().min(1).default('ctrl+shift+r'),
                approve: z.string().min(1).default('a'),
                deny: z.string().min(1).default('d'),
                /**
                 * In a terminal or an agent with the keyboard every key is its
                 * program's; this one, then any key here, is the window's — and
                 * then `search` is the program's where it would have been Search.
                 * Pressed twice, the lane gets it.
                 */
                leader: z.string().min(1).default('ctrl+]'),
                /** Held with 1–9: the agent in that place in the sidebar. `off` for none. */
                agent_by_number: z.string().min(1).default('ctrl'),
                /** Held with 1–9: the project in that place along the top. `off` for none. */
                project_by_number: z.string().min(1).default('ctrl+shift'),
              })
              .prefault({}),
          })
          .prefault({}),
      })
      .prefault({}),
    /** How agents work in a project, and what they are told about committing. */
    agents: z
      .strictObject({
        /**
         * `checkout`: every agent works in the project's own checkout, on the
         * branch it is on, at the same time, with no per-task `PORT`.
         * `worktree`: each gets a git worktree and branch of its own, and its
         * lanes share a stable `PORT` picked for that task.
         *
         * The answer for a project that has not given its own
         * (`projects.<name>.workspace`), which is what `workspaceFor` reads.
         */
        workspace: z.enum(AGENT_WORKSPACES).default('checkout'),
        /** When agents commit, and what. */
        commit: z.enum(COMMIT_RULES).default('own-files'),
        /**
         * What they do with it once it is green, for a project that has not
         * said (`pushFor`).
         *
         * **No default here, deliberately**, which is the one place this key
         * differs from its neighbours: what "nothing set" means depends on
         * where the agents work (`pushDefault`), and a schema default would
         * make a person's `never` and a file that never mentioned pushing the
         * same answer. The resolution is `pushFor`'s and nowhere else's.
         */
        push: z.enum(PUSH_MODES).optional(),
        /** Anything else every agent should be told, in your words. */
        instructions: z.string().optional(),
        /**
         * Close an agent's lane by itself once its task is finished and its
         * turn has ended, for a project that has not said
         * (`closeWhenDoneFor`). The rule is `core/src/closing.ts`.
         *
         * Off by default: each one costs the orchestrator a turn, because
         * what the agent reported has to reach it before the lane goes.
         */
        close_when_done: z.boolean().default(false),
        /**
         * How large an agent's conversation gets, in tokens, before it is
         * summarised; 0 leaves it to the harness, which waits for the model's
         * window to fill. A size and not a share of the window, since every
         * request reads the conversation again whatever the window holds.
         */
        compact_tokens: z.int().min(0).default(200_000),
        /**
         * Hours an agent may do nothing before its lane closes, whether or not
         * it ever said it was done: 0 is never. On by default, because an agent
         * nobody finishes has no other end and each holds its processes for
         * good. What holds one open is `idleWaitsOn` (`close-when-done.ts`).
         */
        close_idle_hours: z.number().min(0).max(720).default(CLOSE_IDLE_HOURS_DEFAULT),
        /**
         * Hours an agent may work on one task before the person is told, and
         * before it is paused for them (`overrun.ts`, where the defaults are
         * argued), for a project that has not said (`overrunLimitsFor`). Work,
         * not time passed; 0 is never.
         */
        report_after_hours: z.number().min(0).max(720).default(REPORT_AFTER_HOURS_DEFAULT),
        pause_after_hours: z.number().min(0).max(720).default(PAUSE_AFTER_HOURS_DEFAULT),
        /** How deep follow-ups start follow-ups before the person is asked (`followUpDepthFor`); 0 is no limit. */
        follow_up_depth: z.int().min(0).max(100).default(FOLLOW_UP_DEPTH_DEFAULT),
        /**
         * Keep Tade's name out of what reaches a repository, a forge or a model
         * (`own-words.ts`, the durable harness's `plain.ts`), for a project that
         * has not said (`noAttributionFor`, the one reader).
         * Whose work is whose is then kept in Tade's own home
         * (`attribution.ts`, `TaskFile.branch`).
         *
         * Off by default: a trailer survives a push to a machine that has
         * never heard of this one, which nothing kept here can.
         */
        no_attribution: z.boolean().default(false),
        /**
         * Hold the machine awake while Tade is open, so a sleep never takes
         * the agents' turns down with it (`KEEP_AWAKE_MEANS`, `sleep.ts`).
         *
         * Off by default, and that is the decision rather than the absence of
         * one: an anti-sleep hold is somebody deciding their laptop should not
         * sleep, not a thing to turn on for them because it suits the agents.
         * Off, the other half still holds — an agent a sleep cut off is told
         * to carry on when the machine wakes.
         */
        keep_awake: z.boolean().default(false),
        /**
         * Start agents and check runs this many `nice` steps below the
         * window, with a utility QoS clamp on macOS and best-effort `ionice`
         * on Linux, so a keystroke — and the window's own `git` and `ps` — do
         * not wait behind a `tsc`. 0 is off. On by default: Tade first is what
         * was asked for, and agents and suites sit at one level, so a suite's
         * timeouts still compare like with like. `priority.ts` carries the
         * rest of the argument.
         */
        give_way: z.number().int().min(0).max(GIVE_WAY_MAX).default(GIVE_WAY_DEFAULT),
        /**
         * How many times in a row an agent that waits (`tade_wait`) is woken
         * by itself with nobody in between. Past it the wake is put to the
         * person in the Inbox instead, so wait, wake, wait cannot run all
         * night on nobody's say (`waits.ts`). 0 is no cap.
         */
        unattended_turns: z.number().int().min(0).max(100).default(UNATTENDED_TURNS_DEFAULT),
      })
      .prefault({}),
    /**
     * Where Tade's own trouble goes: its crashes, the warnings it writes down,
     * what its agents spent. Nothing is sent until a DSN is set, and what is
     * sent is the shape of what happened — never your code, what you said, or
     * what an agent wrote. It is your own Sentry project, so the Sentry
     * extension can watch it and hand its own bugs to an agent.
     */
    telemetry: z
      .strictObject({
        /**
         * The Sentry project to send to, as a DSN. Empty — the default — sends
         * nothing at all (it is the one switch: there is no reporter to choose),
         * and `$TADE_TELEMETRY_DSN` is what is used then: this
         * is the setting, the variable is the fallback under it, so a DSN
         * typed into Settings is never a setting Tade accepts and ignores.
         *
         * An ordinary string and not a credential. A DSN is an ingest
         * endpoint — it is published in the JavaScript of every page Sentry
         * watches, and grants only the right to send events to one project —
         * so it lives here, in the file, where it can be read back and
         * checked. Sentry's auth token is the credential, and is not here.
         */
        dsn: z.string().default(''),
        /** Crashes, and the warnings Tade writes down, as issues to fix. */
        errors: z.boolean().default(true),
        /** What happened around them — tasks, runs, the queue — as logs. */
        logs: z.boolean().default(true),
        /** Tokens, money and how many agents are running, as metrics. */
        metrics: z.boolean().default(true),
        /**
         * How much of what Tade itself does is timed, from 0 to 1: opening the
         * window, a slow look at the tasks. Agents' turns are timed whatever
         * this says, because there are few of them and each one matters.
         */
        traces: z.number().min(0).max(1).default(0.1),
        /**
         * Time what agents do as the work of a model — turns, the tools they
         * call, what they cost — which is what Sentry draws its agent
         * monitoring from.
         */
        agents: z.boolean().default(true),
        // Which Tade this is, in Sentry's environment filter, is `machine.name`.
      })
      .prefault({}),
    /**
     * What the journal keeps.
     *
     * `events.jsonl` is the truth and everything folds over all of it, so what
     * it costs to read is what everything costs. Almost all of it is a byte
     * count per lane — a sample of output that still sits in the lane's
     * scrollback, that nothing reads back, and that was 86% of the lines of a
     * 54 MB journal after eleven days. As much of that as fits is kept, newest
     * first, and the rest is dropped; nothing else ever is, because nothing
     * else can be asked again.
     */
    journal: z
      .strictObject({
        /**
         * How big `events.jsonl` may get. Under it, nothing is read and
         * nothing is written: the whole check is one `stat` on open. Over it,
         * the next window open drops the oldest sampled byte counts until it
         * fits again — and only those, because a commit, a check run, a turn's
         * cost and everything else are the only record there is of themselves.
         */
        max_mb: z.int().positive().default(16),
      })
      .prefault({}),
    /**
     * What the documents folder keeps.
     *
     * A document a task produced outlives its task, so something has to say
     * when one is not needed any more — and it is never a clock alone. On
     * every open, a document somebody decided about at least this long ago,
     * whose follow-up has all finished, is deleted and the deletion written to
     * the journal (`documentsToCompact`). One nobody decided about is kept
     * however old it gets: only a person deletes that.
     */
    documents: z
      .strictObject({
        keep_days: z.int().positive().default(30),
        /** Keep a copy of a document each time it is handed over (`document-versions.ts`). */
        versions: z.boolean().default(true),
        /** How many copies of one are kept, the newest; 0 is every one. */
        keep_versions: z.int().nonnegative().default(0),
        /** A document open in the away view is read again by itself once it is written again. */
        refresh: z.boolean().default(true),
        /** An `.html` one's own scripts run when it is opened in the away view (`document-run.ts`). */
        scripts: z.boolean().default(true),
      })
      .prefault({}),
    /**
     * Shares: a task's document or change handed to somebody outside by a link
     * (`shares.ts`). On, read and comment, a week: the person asked for it to
     * be one press that is never annoying. Read where a share is made and at
     * every reader's request; widening any of it is a person's alone
     * (`changeReach`).
     */
    shares: z
      .strictObject({
        /** Whether a link may be made, and whether one made before still opens anything. */
        enabled: z.boolean().default(true),
        /** How long a new link lasts, in days: one at least, `SHARE_DAYS_MOST` at the most. */
        days: z.int().min(1).max(SHARE_DAYS_MOST).default(SHARE_DAYS),
        /** Whether a new link lets its readers comment; read-only is one toggle on it. */
        comments: z.boolean().default(true),
      })
      .prefault({}),
    /**
     * What Tade takes off the disk after agents that are done, and when it
     * says the disk is running out (`@tade/workbench`'s `sweep.ts`, the
     * window's `wire/disk.ts`). Every pass writes what went in the journal
     * (`disk_swept`), and nothing a live agent has, a document nobody decided
     * about or a person's own repository is ever in it.
     */
    disk: z
      .strictObject({
        /**
         * Say so when the disk under Tade's home or a project has less free
         * than this, or than 5% of it where that is more (`LOW_SHARE`).
         */
        warn_below_gb: z.number().positive().default(50),
        /**
         * Raise an Inbox item when one agent's own folders — where it works,
         * its scratch and build folders — grew more than this since it began
         * (`disk-ledger.ts`); 0 never. A soft cap: nothing is stopped.
         */
        agent_soft_gb: z.number().min(0).default(10),
        /**
         * How long a batch tree nothing ran in, a removed task's worktree and
         * the patches saved off a removed agent are kept.
         */
        keep_days: z.int().positive().default(30),
        /** The most saved patches kept in one folder, the newest first, past a day old. */
        keep_saved: z.int().positive().default(20),
      })
      .prefault({}),
    /**
     * On a Tade Server, how long a finished task's words are kept: its
     * agent's transcript and conversation and its thread, deleted this many
     * days after `task_done`, and the journal says so (`retention_swept`,
     * `@tade/server`'s `retention.ts`). The journal's own lines hold no words
     * and are kept. Local Tade keeps no transcripts of its own, and reads
     * nothing here.
     */
    transcripts: z.strictObject({ keep_days: z.int().positive().default(90) }).prefault({}),
    /**
     * What becomes of a removed task's agent conversation here, as one answer
     * (`conversationsKept`): `30 days, 10 GB` keeps it compressed in its
     * harness's archive folder in Tade's home (`forgetRecord`), so what an
     * agent said can still be read after its task is gone, and the disk sweep
     * lets go of it past those days since it was archived, or oldest first
     * while the archive is over those gigabytes, each with a
     * `conversation_pruned` line; either may be left out. `delete` takes it
     * away with its task; `keep` keeps every one. The orchestrator's and a
     * chat's are never a removed task's. It was five keys
     * (`CONVERSATIONS_KEPT`, `gone.ts`).
     */
    conversations: z
      .strictObject({
        keep: z
          .string()
          .default(CONVERSATIONS_KEPT_BY_DEFAULT)
          .refine((said) => conversationsKept(said) !== null, {
            message: CONVERSATIONS_KEPT_SAID,
          }),
      })
      .prefault({}),
    /** How long a note about work that is gone is still told to anybody (`notesToRetire`). */
    notes: NotesConfigSchema,
    /**
     * Who decides about held queued work. Words in what the orchestrator is
     * told — its prompt and each hold (`heldMessage`) — and never a gate: what
     * it may do to the queue is the same either way. The orchestrator unless
     * somebody says otherwise, because the person asked for that on every
     * machine: a hold put to them was a hold they had already said was not
     * theirs, and `ask` is there for whoever wants it back.
     */
    queue: z
      .strictObject({
        holds: z.enum(QUEUE_HOLDS).default('orchestrator'),
        /** Whether work a schedule or a watch made waits on a nearly full plan, as outside work does (`planTooTight`). */
        hold_scheduled: z.boolean().default(true),
      })
      .prefault({}),
    /** What this machine may spend in a day, every project together (`budget.ts`): no amount until somebody writes one. */
    budget: BudgetSchema.prefault({}),
    /** When a project's own checks run, and what a red one does. */
    checks: ChecksConfigSchema.prefault({}),
    /**
     * What a model costs per million tokens, for anybody on a rate Tade does
     * not ship. Read only where the harness that spent it prices nothing, keyed
     * by the model's own name with no routing in front of it, and never
     * fetched — `core/src/prices.ts` is the table, its date and the reasoning.
     */
    prices: z.record(z.string().min(1), ModelPriceSchema).default({}),
    projects: z.record(z.string().regex(/^[a-z0-9][a-z0-9-]*$/), ProjectConfigSchema).default({}),
    /** Settings several projects share, by the name each project's `group` says. */
    groups: z.record(GroupName, GroupConfigSchema).default({}),
    /** What every thread's own agent runs on, and when a thread tells you it replied (`thread-models.ts`). */
    threads: ThreadsConfigSchema,
    /**
     * Each channel's own answers, by its id, over every thread's. A channel
     * that is gone is read past: what it said is nobody's (`threadModelOf`).
     */
    channels: z
      .record(z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/), ChannelConfigSchema)
      .default({}),
    /** This machine. */
    machine: z
      .strictObject({
        /**
         * What this machine is called where Tade names it (`machineLabel`,
         * `machine-name.ts`): never its host name, which reached a public
         * forge that way once. Unset, the kind of machine it is.
         */
        name: MachineName.optional(),
      })
      .prefault({}),
    /** Where `tade host backup` keeps this machine's Tade, and its password (`backup.ts`). */
    backup: BackupConfigSchema,
    /** What a Tade Server's boxes may reach beside their route's own (`boxes.ts`). */
    boxes: BoxesConfigSchema,
    /**
     * The MCP servers this machine is set up to reach, by name. One that
     * somebody turns on becomes an extension whose tools are that server's
     * tools, and every harness and the orchestrator are handed those the way
     * they are already handed Tade's own — so there is one table, one
     * namespace and one gate, and no harness is given a config of its own.
     *
     * Everything here is off until a person says otherwise, the ones the
     * catalogue ships included: a server is somebody else's code with tools
     * your agents will call, so an agent may propose one and the orchestrator
     * turns one on only on the person's own words naming it.
     */
    mcp: z
      .strictObject({
        servers: z
          .record(z.string().regex(/^[a-z0-9][a-z0-9-]{0,15}$/), McpServerSchema)
          .default({}),
        /**
         * Tools held by a Tade Server, lent to your linked machines
         * (`@tade/protocol`'s `lent.ts`). On a server: the servers turned on
         * there are lent to the agents of your machines linked to it, the
         * sign-in kept there for you and nowhere else. On a linked machine:
         * its agents are offered the tools a server it is linked to lends,
         * where none of its own servers has that name. Both ends must say yes;
         * off on either, nothing changes. Read at every call.
         */
        server_held: z.boolean().default(false),
      })
      .prefault({}),
    /**
     * Settings for each extension, by its name. Which keys mean something is
     * the extension's to say, so they are checked against what it declares
     * when it loads — a key it does not read is reported, never silently kept.
     * `enabled: false` turns one off.
     */
    extensions: z
      .record(
        z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
        z.looseObject({ enabled: z.boolean().optional() }),
      )
      .default({}),
  })
  // A route name that doesn't exist is a typo that would otherwise surface as a
  // failed spawn much later, so catch it at `tade config --check` time.
  .superRefine((config, ctx) => {
    const routes = Object.keys(config.workers.routes)
    const single = routes.length === 1
    if (!routes.includes(config.workers.default) && !single) {
      ctx.addIssue({
        code: 'custom',
        path: ['workers', 'default'],
        message: `unknown route "${config.workers.default}" (have: ${routes.join(', ') || 'none'})`,
      })
    }
    // An account named for a harness is one of that harness's: the machine's
    // choice and each project's, and a project's may also be its own sign-in.
    // The name somebody gave a harness's own sign-in is that sign-in too.
    const accountIssue = (harness: string, name: string | undefined): string | null => {
      const own = config.workers.default_names[harness as HarnessId]
      if (name === OWN_SIGN_IN || (name !== undefined && name === own)) return null
      const account = name ? config.accounts[name] : undefined
      if (!account) {
        const have = [...(own ? [own] : []), ...Object.keys(config.accounts)]
        return `no account called "${name}" (have: ${have.join(', ') || 'none'})`
      }
      return account.harness === harness
        ? null
        : `"${name}" is a ${account.harness} account, not ${harness}'s`
    }
    // One name is one sign-in: a harness's own may not be called what one
    // added beside it already is, or choosing it would mean either.
    for (const [harness, name] of Object.entries(config.workers.default_names)) {
      if (name && config.accounts[name]?.harness === harness)
        ctx.addIssue({
          code: 'custom',
          path: ['workers', 'default_names', harness],
          message: `"${name}" is already a ${harness} account added beside its own sign-in: call the own sign-in something else, or remove that account first`,
        })
    }
    // One folder is one sign-in. By what is written here; by where each really
    // is as it is set and before an agent starts (`folderTaken`).
    const folders = new Map<string, string>()
    for (const [name, account] of Object.entries(config.accounts)) {
      for (const [key, message] of endpointIssues(name, account))
        ctx.addIssue({ code: 'custom', path: ['accounts', name, key], message })
      if (account.folder === undefined) continue
      const at = resolve(expandHome(account.folder))
      const other = folders.get(at)
      if (other !== undefined || account.kind !== 'subscription')
        ctx.addIssue({
          code: 'custom',
          path: ['accounts', name, 'folder'],
          message:
            other !== undefined
              ? `"${other}" already has the folder ${account.folder}: one folder is one account`
              : account.kind === 'endpoint'
                ? `"${name}" is a custom endpoint, which has no folder of its own`
                : `"${name}" is paid for with an API key, which has no folder of its own`,
        })
      folders.set(at, name)
    }
    for (const [harness, name] of Object.entries(config.workers.accounts)) {
      const message = accountIssue(harness, name)
      if (message) ctx.addIssue({ code: 'custom', path: ['workers', 'accounts', harness], message })
    }
    if (config.orchestrator.account !== undefined) {
      const message = accountIssue(config.orchestrator.harness, config.orchestrator.account)
      if (message) ctx.addIssue({ code: 'custom', path: ['orchestrator', 'account'], message })
    }
    const listed = (path: (string | number)[], names: readonly string[] | undefined) => {
      for (const [at, name] of (names ?? []).entries()) {
        const message = accountIssue('durable', name)
        if (message) ctx.addIssue({ code: 'custom', path: [...path, at], message })
      }
    }
    listed(['orchestrator', 'when_full'], config.orchestrator.when_full)
    listed(['workers', 'swap', 'to'], config.workers.swap.to)
    for (const [name, { orchestrator }] of Object.entries(config.groups))
      listed(['groups', name, 'orchestrator', 'when_full'], orchestrator?.when_full)
    for (const [role, route] of Object.entries(config.workers.roles)) {
      if (route && !routes.includes(route)) {
        ctx.addIssue({
          code: 'custom',
          path: ['workers', 'roles', role],
          message: `unknown route "${route}" (have: ${routes.join(', ') || 'none'})`,
        })
      }
    }
    // A size names a route or a model (`sizeModel`): anything that is no
    // route's name is a model, which only the harness can say is unknown.
    // Its account, when set, must be an account of the size's route's harness.
    for (const [size, entry] of Object.entries(config.workers.sizes)) {
      if (!entry?.account) continue
      const routeName =
        entry.model && routes.includes(entry.model) ? entry.model : config.workers.default
      const harness =
        config.workers.routes[routeName]?.harness ??
        Object.values(config.workers.routes)[0]?.harness ??
        'durable'
      const message = accountIssue(harness, entry.account)
      if (message)
        ctx.addIssue({ code: 'custom', path: ['workers', 'sizes', size, 'account'], message })
    }
    // A thread's account is one of the harness its model runs on: a route by name, else the default.
    const threadAccount = (
      where: (string | number)[],
      one: { model?: string | undefined; account?: string | undefined },
    ) => {
      if (!one.account) return
      const routeName = one.model && routes.includes(one.model) ? one.model : config.workers.default
      const harness =
        config.workers.routes[routeName]?.harness ??
        Object.values(config.workers.routes)[0]?.harness ??
        'durable'
      const message = accountIssue(harness, one.account)
      if (message) ctx.addIssue({ code: 'custom', path: [...where, 'account'], message })
    }
    threadAccount(['threads'], config.threads)
    for (const [id, one] of Object.entries(config.channels)) threadAccount(['channels', id], one)
    // A group names a route and accounts as a project does, and is held to the same.
    for (const [section, entries] of [
      ['projects', config.projects],
      ['groups', config.groups],
    ] as const)
      for (const [name, one] of Object.entries(entries)) {
        if (one.worker && !routes.includes(one.worker)) {
          ctx.addIssue({
            code: 'custom',
            path: [section, name, 'worker'],
            message: `unknown route "${one.worker}" (have: ${routes.join(', ') || 'none'})`,
          })
        }
        for (const [harness, account] of Object.entries<string>(one.accounts ?? {})) {
          const message = accountIssue(harness, account)
          if (message)
            ctx.addIssue({ code: 'custom', path: [section, name, 'accounts', harness], message })
        }
      }
    for (const [name, { group, links }] of Object.entries(config.projects) as [
      string,
      ProjectConfig,
    ][]) {
      if (group !== undefined && !Object.hasOwn(config.groups, group)) {
        ctx.addIssue({
          code: 'custom',
          path: ['projects', name, 'group'],
          message: `unknown group "${group}" (have: ${Object.keys(config.groups).join(', ') || 'none'})`,
        })
      }
      for (const [at, link] of (links ?? []).entries()) {
        const message = accountIssue('durable', link.account)
        if (message)
          ctx.addIssue({
            code: 'custom',
            path: ['projects', name, 'links', at, 'account'],
            message,
          })
      }
    }
  })

type Parsed = z.infer<typeof ConfigSchema>
export type ProjectConfig = z.infer<typeof ProjectConfigSchema>
/**
 * The config as everything reads it. **A project is typed without what its group can
 * answer**, so reading `config.projects[name].push` does not compile: `answersFor`
 * (`groups.ts`) is the one place that says what a project answers.
 */
export type Config = Omit<Parsed, 'projects'> & {
  projects: Record<
    string,
    Pick<
      ProjectConfig,
      | 'root'
      | 'title'
      | 'brief'
      | 'group'
      | 'links'
      | 'share'
      | 'allow'
      | 'other_folders'
      | 'builds'
    >
  >
}
