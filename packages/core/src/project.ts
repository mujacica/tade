import { OWN_SIGN_IN, signsInAs } from './borrows.ts'
import type { AgentWorkspace, Config, HarnessId } from './config.ts'
import { answersFor, type Grouped } from './groups.ts'
import { hasLinks, linkedTo } from './links.ts'
import type { TaskSize } from './task-size.ts'

export { signsInAs }

// What one project answers for itself, with the machine's answer under it.
//
// Tade was built for one project at a time, so every "how does this work here"
// was a setting on the machine. It is not: somebody running two repositories
// daily wants agents side by side in the one where work is sequential, and a
// worktree each in the one where two unrelated efforts run at once — and both
// are true in the same window at the same moment. So the question is asked of
// a project, never of the machine, and the machine's setting is what a project
// that has not answered gets.
//
// Between the two stands the project's group, where it is in one: `answersFor`
// (`groups.ts`) is a project's answers with its group's under them, and every
// resolver here starts from it.
//
// Pure, and a resolution rather than a merge: what a project leaves unset it
// does not half-inherit from the machine. `checksFor` is the same shape and lives with the rest
// of checks; anything else that becomes a project's own answer belongs here.

/**
 * Where a project's agents work: its own answer, or the machine's.
 *
 * Read wherever a task is about to be made, a plan is about to be checked, or
 * a tree is about to be read for what agents have changed in it. Never read to
 * ask where a task that already exists works — that is written in the task's
 * own file, and it stays true if somebody changes this setting underneath it.
 */
export function workspaceFor(config: Config, project: string | null): AgentWorkspace {
  return answersFor(config, project).workspace ?? config.agents.workspace
}

/**
 * Whether a project's finished agents close by themselves: its own answer, or
 * the machine's. Asked when one is about to be closed rather than when it
 * started, so changing it applies to agents already at work.
 */
export function closeWhenDoneFor(config: Config, project: string | null): boolean {
  const own = answersFor(config, project).close_when_done
  return own ? own === 'on' : config.agents.close_when_done
}

/**
 * Whether Tade's name stays out of what this project's work puts in a
 * repository, on a forge or in front of a model: its own answer, its group's or
 * the machine's. The one reader, whatever is about to be written. Asked as it is
 * written, never to ask how something already made was named: a branch says
 * that in its task file, and a commit in itself or in the record.
 */
export function noAttributionFor(
  config: Grouped & { agents: Pick<Config['agents'], 'no_attribution'> },
  project: string | null,
): boolean {
  const own = answersFor(config, project).no_attribution
  return own ? own === 'on' : config.agents.no_attribution
}

/**
 * The account a project's new agents of one harness run as: the project's own
 * answer, else the machine's (`workers.accounts`), else null — the harness's
 * own sign-in, what you would get running it yourself. The one reader:
 * starting an agent, the plan a start would spend and the Accounts page all
 * ask it, so none of them can disagree about whose sign-in a start uses.
 *
 * Only ever an account of that harness, whatever the file says: an account
 * belongs to one harness, and a name that is not one of its is the harness's
 * own sign-in rather than another harness's folder. Never read to ask what an
 * agent already working runs as — its task and its lane say that, and it
 * stays on it when somebody changes this underneath it.
 *
 * A project with links runs only on those, in their order, so this is the first
 * of them; which one a start takes is decided as it starts (`link-start.ts`).
 */
export function accountFor(
  config: Pick<Config, 'accounts' | 'projects' | 'groups' | 'workers'>,
  project: string | null,
  harness: string,
  sizeAccountChosen?: string,
): string | null {
  const signs = signsInAs(harness)
  const own = answersFor(config, project).accounts?.[signs as HarnessId]
  if (project && hasLinks(config, project)) {
    const [first] = linkedTo(config, project)
    if (first !== undefined) return first
  }
  const chosen = own ?? sizeAccountChosen ?? config.workers.accounts[signs as HarnessId]
  if (!chosen || isOwnSignIn(config, signs, chosen)) return null
  return isAccountOf(config, chosen, harness) ? chosen : null
}

/**
 * The account configured on one task size (`workers.sizes.<size>.account`), or
 * null for the harness's own sign-in; undefined when the size sets no account
 * of its own (so callers fall back to `accountFor`).
 */
export function sizeAccount(
  config: Config,
  size: TaskSize,
  harness: string,
): string | null | undefined {
  const chosen = config.workers.sizes[size]?.account
  if (chosen === undefined) return undefined
  if (isOwnSignIn(config, signsInAs(harness), chosen)) return null
  return isAccountOf(config, chosen, harness) ? chosen : null
}

/** Whether an added account is one this harness can run as: its own, or the one it borrows. */
export function isAccountOf(
  config: Pick<Config, 'accounts'>,
  name: string,
  harness: string,
): boolean {
  return config.accounts[name]?.harness === signsInAs(harness)
}

/**
 * What a harness's own sign-in is called (`workers.default_names`), or null
 * where nobody has named it. A label: it signs in where it always did.
 */
export function ownSignInName(config: Pick<Config, 'workers'>, harness: string): string | null {
  return config.workers.default_names[signsInAs(harness) as HarnessId] ?? null
}

/**
 * The own sign-in's name where a line about something that ran or is used is
 * labelled: only while the own sign-in is on. Turned off, it is no account, so
 * its old label must not appear beside a real one — `@personal, @pickleball`
 * for one plan, where `pickleball` was only the off sign-in's name. Rules that
 * decide what a name means (`isOwnSignIn`) still read `ownSignInName`.
 */
export function ownSignInLabel(config: Pick<Config, 'workers'>, harness: string): string | null {
  return config.workers.own_sign_in ? ownSignInName(config, harness) : null
}

/**
 * Whether a name chosen for one harness means its own sign-in: `default`, or
 * the name somebody gave it — so `workers.accounts.claude-code: work`, a
 * project's, the orchestrator's and one agent's move all mean the same thing
 * by it. The schema refuses an added account of that harness with the same
 * name, so this is never two sign-ins.
 */
export function isOwnSignIn(
  config: Pick<Config, 'workers'>,
  harness: string,
  name: string,
): boolean {
  return name === OWN_SIGN_IN || name === ownSignInName(config, harness)
}

/**
 * A name somebody chose for one harness, as the account it is: null for its
 * own sign-in by either of its names, the name for any other. Whether that
 * one is an account of the harness is still the caller's to say.
 */
export function signInChosen(config: Config, harness: string, name: string | null): string | null {
  return name === null || isOwnSignIn(config, harness, name) ? null : name
}

/**
 * The account the orchestrator runs as (`orchestrator.account`), or null for
 * its harness's own sign-in. The one reader: its launch, the history the window
 * reads before it is up, the Settings row and the Accounts page all ask it.
 * Only ever an account of the orchestrator's harness, as `accountFor` holds.
 */
export function orchestratorAccount(config: Config): string | null {
  const chosen = config.orchestrator.account
  if (!chosen || isOwnSignIn(config, config.orchestrator.harness, chosen)) return null
  return config.accounts[chosen]?.harness === config.orchestrator.harness ? chosen : null
}

/** Who runs as one sign-in when nobody chose otherwise. */
export interface SignInUse {
  /** New agents of its harness, in every project that does not say otherwise. */
  newAgents: boolean
  /** The projects whose own answer, or their group's, is this sign-in, by name. */
  projects: string[]
  /**
   * The orchestrator runs as it (`orchestratorAccount`). Only ever present as
   * true: absent is either not it, or a gatherer that did not say.
   */
  orchestrator?: true
}

/** Who runs as one sign-in — `account` null for the harness's own — by the machine's and each project's answer. */
export function signInUse(config: Config, harness: string, account: string | null): SignInUse {
  const projects = Object.keys(config.projects)
    .filter(
      (name) =>
        answersFor(config, name).accounts?.[harness as HarnessId] !== undefined ||
        hasLinks(config, name),
    )
    .filter((name) =>
      hasLinks(config, name)
        ? linkedTo(config, name).includes(account)
        : accountFor(config, name, harness) === account,
    )
  const orchestrator =
    config.orchestrator.harness === harness && orchestratorAccount(config) === account
  return {
    newAgents: accountFor(config, null, harness) === account,
    projects,
    ...(orchestrator ? { orchestrator: true as const } : {}),
  }
}

/**
 * What each project is called on screen, by its name — and only the ones that
 * have been given a name of their own.
 *
 * Every project is in `Config.projects` and most of them are called what they
 * are called, so this is a map of the exceptions rather than of everything: a
 * reader falls back to the name (`shownProject`), which is the same answer a
 * config written before this key existed gives.
 */
export function titlesOf(config: Config): Record<string, string> {
  const titles: Record<string, string> = {}
  for (const [name, project] of Object.entries(config.projects))
    if (project.title) titles[name] = project.title
  return titles
}

/**
 * What an agent does with its work once it is committed and green.
 *
 * Three answers, and they are the three the person asked for: nothing reaches
 * the remote, the branch it is on is pushed, or its own branch is pushed and a
 * review is opened on it.
 *
 * It lives here rather than beside the schema because a value only means
 * anything against `workspaceFor`: `branch-and-review` needs a branch of the
 * agent's own, which is what `worktree` is, and in `checkout` there is none to
 * open a review for. That pairing is resolved once, in `pushFor`, and said —
 * and it is also why there is no one default (`pushDefault`).
 */
export const PUSH_MODES = ['never', 'branch', 'branch-and-review'] as const
export type PushMode = (typeof PUSH_MODES)[number]

/**
 * What a project that has said nothing does with finished work, which is a
 * different answer in each workspace.
 *
 * **Asked for in as many words**, and the reason it is a table rather than one
 * value: a worktree is a branch of the agent's own, nobody else is on it, and
 * work that sits there finished and unpushed is work nobody can see — so the
 * end of a worktree task is a branch pushed and a review opened on it. A
 * shared checkout has no such branch, every agent is on the one the project is
 * on, and a push there carries everybody's commits — so it stays `never`, and
 * pushing goes on being a person's.
 *
 * The two halves are the same rule read twice: **the default may only ever put
 * an agent's own work where somebody can read it, never anybody else's.** That
 * is what keeps this from being a resolver that answers with more than was
 * asked for — the one wrong answer `pushFor` has always refused is a shared
 * branch pushed by default, and this cannot reach one.
 *
 * Unset is a real state, which is the whole reason `agents.push` carries no
 * schema default: "nobody said" and "somebody said `never`" have to be two
 * different answers, or a person's deliberate refusal is indistinguishable
 * from a file written before any of this existed.
 */
const PUSH_DEFAULTS: Readonly<Record<AgentWorkspace, PushMode>> = {
  checkout: 'never',
  worktree: 'branch-and-review',
}

/** What finished work does where nobody has said: `PUSH_DEFAULTS`, read. */
export function pushDefault(workspace: AgentWorkspace): PushMode {
  return PUSH_DEFAULTS[workspace]
}

/**
 * Both defaults in one clause, for wherever there is room to say the whole
 * rule: the sentence beside the machine's own row, read on the Settings page
 * and in the orchestrator's listing of the same row. Where there is room for
 * one word instead — the field itself, `tade config`'s padded listing — that
 * word is `pushDefault`'s, and this is what explains it.
 */
export const PUSH_BY_DEFAULT = 'branch-and-review in a worktree, never in a shared checkout'

/** What reaches the remote in a project, and why that is not what was asked for. */
export interface Pushes {
  /** What actually happens. */
  mode: PushMode
  /** What the config asked for, where that is not what happens; null when it is. */
  asked: PushMode | null
  /** Why they differ, in one sentence a person can act on; null when they do not. */
  problem: string | null
}

/**
 * Why a project cannot open a review for work its agents did, and the two ways
 * out of it.
 *
 * One sentence, written once, because it is read in three places somebody is
 * deciding: the Settings row where the mode is set, `tade_settings` where the
 * orchestrator reads the same row, and `tade config --check` for a file
 * somebody wrote by hand.
 */
export function pushNeedsABranch(project: string): string {
  return `${project} is set to push a branch and open a review on it, and its agents all work in its own checkout on the branch it is on — so none of them has a branch of its own to open one for, and nothing is pushed. Give ${project} a worktree each, or have it push the branch they are on instead.`
}

/**
 * What reaches the remote for one task: the project's own answer, or the
 * machine's, resolved against where that task actually works.
 *
 * The workspace is a parameter rather than read here, and that is the whole
 * care in this function: a task keeps the workspace it was made with
 * (`TaskFile.workspace`), so asking the config where an agent works would push
 * a review-opening agent into a shared checkout the moment somebody changed
 * the setting under it. Callers about to make a task pass `workspaceFor`;
 * callers about an existing one pass what its file says.
 *
 * Three readings, narrowest first: what this project said, then what the
 * machine said, then `pushDefault` for the workspace in front of us. A value
 * anybody wrote wins over the default in both directions — `push: never` on a
 * project whose agents get a worktree each is a deliberate refusal and is kept
 * as one.
 *
 * Pure, total, and the one pairing that cannot hold resolves to `never` with
 * the reason, never to a push nobody asked for. Pushing straight to a shared
 * branch when somebody asked for a review is the one wrong answer here — it is
 * more on the remote than they asked for, not less — and no default can reach
 * it, because the `checkout` default is `never`.
 *
 * Nothing here pushes anything. The mode is words in an agent's prompt
 * (`pushTold`), said to an agent as it starts, so changing what this answers
 * reaches the next agent and never a branch somebody finished with last week.
 */
export function pushFor(config: Config, project: string | null, workspace: AgentWorkspace): Pushes {
  const said = answersFor(config, project).push ?? config.agents.push
  const asked = said ?? pushDefault(workspace)
  if (asked === 'branch-and-review' && workspace === 'checkout') {
    return { mode: 'never', asked, problem: pushNeedsABranch(project ?? 'this project') }
  }
  return { mode: asked, asked: null, problem: null }
}

/**
 * Every project whose push mode cannot mean what it says, as sentences.
 *
 * Read where a config is loaded, so a file somebody wrote by hand is told
 * rather than quietly doing nothing — a setting Tade accepts and ignores is
 * worse than one it does not have. A warning and never an issue: refusing the
 * file would take away everything else they wrote in it, and the answer this
 * resolves to is the safe one either way.
 */
export function pushProblems(config: Config, boxed = false): string[] {
  return Object.keys(config.projects).flatMap((name) => {
    // A boxed agent works on a branch of its own in its box whatever the
    // project says (`Workbench.agentPrompt`), so on a server whose agents are
    // boxed no project's agents share a checkout, and saying they do is false.
    const workspace = boxed ? 'worktree' : workspaceFor(config, name)
    const problem = pushFor(config, name, workspace).problem
    return problem ? [problem] : []
  })
}
