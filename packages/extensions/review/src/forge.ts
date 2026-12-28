import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  agentProject,
  type ExtensionContext,
  type ProjectRef,
  type ToolContext,
  Unreachable,
} from '@tade/extensions-core'
import type { Forge, Review, ReviewRef } from '@tade/forges-core'
import { ForgeError } from '@tade/forges-core'
import { type ForgePlace, forgeAt, remoteAt } from '@tade/status'
import { attributed } from './attributed.ts'
import { sentTo } from './record.ts'
import { ACT_SETTINGS, aboutReview, type Bounds, DEFAULT_BOUNDS, type Grants } from './reviewing.ts'

// Finding the forge a project's work goes to, and asking it as little as
// possible.
//
// Everything anybody asks — the sidebar, the status bar, the brief, the
// tools, the watches — reads one poll. That is the `resources` extension's
// single `ps` applied to somebody else's API: a poll every minute at the most,
// two requests in it, and every reader sharing the answer. Nothing here is on
// a draw path.

/** How often the lists may be asked again, whoever is asking. */
export const POLL_MS = 60_000

/**
 * What rings each review watch, where a GitHub App's webhook — or one somebody
 * pointed here by hand — delivers to this machine (`ExtensionWatch.doorbell`):
 * the kinds of delivery that can change what its look
 * finds, matched on the project's own repository. A delivery only makes the
 * watch look now, which still reads the forge; the poll stays as the safety
 * net and slows to hourly while deliveries arrive. Mergeability has no event
 * at all, so a conflict that the base moving made is still the poll's.
 */
export const RINGS = {
  /** CI finishing: a check suite, a workflow run, a commit status. */
  checks: { source: 'github', events: ['check_suite', 'workflow_run', 'status'] },
  /** Somebody said something on a review, on its lines or as a review. */
  comments: {
    source: 'github',
    events: ['pull_request_review', 'pull_request_review_comment', 'issue_comment'],
  },
  /** A review opened, pushed to or retargeted, which is when its own head can start to conflict. */
  conflicts: { source: 'github', events: ['pull_request'] },
  /** A review opened, pushed to, reopened or marked ready: a head nothing has reviewed yet. */
  toReview: { source: 'github', events: ['pull_request'] },
  /**
   * A Tade review landing: its notes go up one at a time as line comments
   * (`Forge.note`), which GitHub delivers as `pull_request_review_comment`, and
   * a review submitted whole is `pull_request_review`.
   */
  reviewFix: { source: 'github', events: ['pull_request_review', 'pull_request_review_comment'] },
  /**
   * You asked for, or let off, a review. GitHub has no `review_requested`
   * event: it is an action of `pull_request` (with `review_request_removed`),
   * and a doorbell matches the event's name alone, so that is what rings.
   */
  requested: { source: 'github', events: ['pull_request'] },
  /**
   * A branch pushed. GitHub sends an App `push` only where it may read the
   * code, which the App `/connect` makes does not ask for, so this rings
   * through a webhook somebody pointed here by hand, and with the App alone a
   * push is still the poll's.
   */
  pushed: { source: 'github', events: ['push'] },
  /** A review merged or closed: an action of `pull_request`, which is what rings. */
  settled: { source: 'github', events: ['pull_request'] },
} as const

/**
 * A project's forge: `forgeAt`'s answer with the project on it.
 *
 * The resolution itself is `@tade/status`'s (`forgeAt`), because intake needs
 * the same two answers — where a project's work goes, and which sign-in
 * reaches it — and must not import this extension to get them. What is left
 * here is this extension's own: the settings it reads, the shared poll, the
 * filters and the tools.
 */
export type Where = ForgePlace & { project: ProjectRef }

/** What the settings say, with the defaults the design settled on. */
export interface Settings {
  hostForges: Record<string, string>
  accounts: Record<string, string>
  tokenEnv: string | undefined
  include: string[]
  exclude: string[]
  who: 'mine' | 'waiting on you' | 'both'
  /**
   * Whether `review_open` opens a draft rather than a published review.
   *
   * **Off**, which is the person's own answer and a reversal of what this
   * used to do. An agent is told to push nothing it has not seen green and to
   * open the review once it has, so by the time there is one to open there is
   * nothing left for a draft to mean — and a draft is not in anybody's list of
   * things to look at, so work that finished reads as work still going on.
   * Somebody who wants the old behaviour writes `draft: true` here and gets it
   * for every review; an agent that genuinely is still arguing with the robots
   * passes `draft` to `review_open` for that one.
   */
  draft: boolean
  fix: string[]
  attempts: number
  merge: 'never' | 'when green and approved'
  brief: boolean
  body: string | undefined
  /**
   * What reviewing somebody's pull request is allowed to touch, per act.
   *
   * Read here with everything else so there is one reader of the settings,
   * rather than a second one beside the feature that needs it. Every list is
   * empty unless the config says otherwise, and `reviewing.ts` is what decides
   * what an entry means.
   */
  grants: Grants
  bounds: Bounds
}

export function settingsOf(ctx: ExtensionContext): Settings {
  const raw = ctx.settings
  const map = (key: string): Record<string, string> => {
    const value = raw[key]
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k.toLowerCase(),
        String(v),
      ]),
    )
  }
  const list = (key: string): string[] => {
    const value = raw[key]
    if (Array.isArray(value)) return value.map(String).filter(Boolean)
    if (typeof value === 'string' && value.trim()) {
      return value
        .split(',')
        .map((one) => one.trim())
        .filter(Boolean)
    }
    return []
  }
  const who = String(raw.who ?? 'both')
  const merge = String(raw.merge ?? 'never')
  const fix = list('fix')
  return {
    hostForges: map('hosts'),
    accounts: map('accounts'),
    tokenEnv: typeof raw.token_env === 'string' ? raw.token_env : undefined,
    include: list('include'),
    exclude: list('exclude'),
    who: who === 'mine' || who === 'waiting on you' ? who : 'both',
    draft: raw.draft === true,
    // What may be fixed without asking. Human review comments are not in it
    // by default: a person's comment usually contains a decision, not a defect.
    // A conflict is, because its watch is off until somebody turns it on.
    fix: fix.length > 0 ? fix : ['checks', 'bots', 'conflicts'],
    attempts: typeof raw.attempts === 'number' && raw.attempts > 0 ? raw.attempts : 2,
    merge: merge === 'when green and approved' ? merge : 'never',
    brief: raw.brief !== false,
    body: typeof raw.body === 'string' && raw.body.trim() ? raw.body.trim() : undefined,
    // One line per act rather than a fold with a cast on it: tsc names the one
    // somebody forgot if there is ever a fifth.
    grants: {
      review: list(ACT_SETTINGS.review.key),
      comment: list(ACT_SETTINGS.comment.key),
      fix: list(ACT_SETTINGS.fix.key),
      push: list(ACT_SETTINGS.push.key),
    },
    bounds: {
      rounds: typeof raw.rounds === 'number' && raw.rounds > 0 ? raw.rounds : DEFAULT_BOUNDS.rounds,
      cooldownMs:
        typeof raw.cooldown === 'number' && raw.cooldown > 0
          ? raw.cooldown * 60_000
          : DEFAULT_BOUNDS.cooldownMs,
      notes: typeof raw.notes === 'number' && raw.notes > 0 ? raw.notes : DEFAULT_BOUNDS.notes,
    },
  }
}

/** What the forge is made with, from the settings. Credentials are read, used and dropped. */
function forgeOptions(ctx: ExtensionContext, cwd?: string) {
  const settings = settingsOf(ctx)
  return {
    exec: ctx.exec,
    fetch: ctx.fetch,
    // A token pasted into Tade reaches the forge as the variable it already
    // reads, and only where the environment has not set one: the forge asks
    // for a credential exactly as it did, and the environment still wins.
    env: withPastedToken(ctx, settings),
    accounts: settings.accounts,
    hostForges: settings.hostForges,
    // The GitHub App the person connected, where there is one: the reads about
    // a repository it is installed on are asked as it, and the rest as before.
    apps: ctx.apps?.() ?? [],
    ...(settings.tokenEnv ? { tokenEnv: settings.tokenEnv } : {}),
    ...(cwd ? { cwd } : {}),
    now: ctx.now,
  }
}

/**
 * The environment the forge is handed: yours, with a token pasted into Tade
 * put under the variable the forge reads — never over one that is already set.
 */
function withPastedToken(
  ctx: ExtensionContext,
  settings: Settings,
): Readonly<Record<string, string | undefined>> {
  const pasted = ctx.secret('token')
  if (!pasted || pasted.from.startsWith('$')) return ctx.env
  const variable = settings.tokenEnv ?? 'GITHUB_TOKEN'
  return { ...ctx.env, [variable]: pasted.value }
}

/** A project's remote, as git has it. Empty when it has none — not an error. */
export async function remoteOf(ctx: ExtensionContext, root: string): Promise<string> {
  return remoteAt(ctx.exec, root)
}

/**
 * The forge a project's work goes to, or why there is none. Never throws:
 * a project with no remote is a project Tade only reads git from.
 */
export async function whereOf(
  ctx: ExtensionContext,
  project: ProjectRef,
): Promise<Where | { problem: string }> {
  const place = await forgeAt(project.root, forgeOptions(ctx, project.root))
  if ('problem' in place) {
    // The project's name rather than its path: the path is this machine's and
    // the sentence is read by somebody who thinks in project names.
    return {
      problem: place.problem.startsWith(project.root)
        ? `${project.name} has no remote: there is nothing to push to`
        : place.problem,
    }
  }
  const forge = attributed(place.forge, ctx.home, project.noAttribution === true)
  return { project, ...place, forge }
}

/** Every project that has a forge, asked once. */
export async function everywhere(ctx: ExtensionContext): Promise<Where[]> {
  const out: Where[] = []
  for (const project of ctx.projects) {
    const found = await whereOf(ctx, project)
    if (!('problem' in found)) out.push(found)
  }
  return out
}

export interface Snapshot {
  at: number
  /**
   * What is ours and what waits on us, together, newest first.
   *
   * `project` is which project's work each one *is* — read off its repository,
   * matched against the projects' own. Null where no project open here is on
   * that repository, which `include` makes an ordinary case: a review Tade
   * cannot place is placed nowhere rather than somewhere wrong.
   */
  reviews: readonly (Review & { project: string | null })[]
  /** Why it could not be filled, said once rather than at every look. */
  problem: string | null
  /** The words of the first forge answering, for what a person reads. */
  words: Forge['words']
}

const NEUTRAL: Forge['words'] = {
  one: 'review',
  many: 'reviews',
  short: 'review',
  number: (n) => `#${n}`,
}

/**
 * The last poll, and the one going on, by who it was for (`polledFor`): the
 * window, the orchestrator and every watch share one, and an agent's is its own
 * project's — so neither is ever answered with the other's.
 */
const held = new Map<string, Snapshot>()
const asking = new Map<string, Promise<Snapshot>>()

function polledFor(ctx: ExtensionContext): string {
  return `${ctx.home}\0${agentProject(ctx) ?? ''}`
}

/** Forget what was read: the next asker polls. For tests, and after a write. */
export function forget(): void {
  held.clear()
  asking.clear()
}

/**
 * What is open, from one poll shared by everybody. Two requests per forge at
 * the most — one for what is ours, one for what waits on us — and never more
 * often than `POLL_MS`, whoever asks.
 */
export async function snapshot(ctx: ExtensionContext, keepMs = POLL_MS): Promise<Snapshot> {
  const who = polledFor(ctx)
  const fresh = held.get(who)
  if (fresh && ctx.now() - fresh.at <= keepMs) return fresh
  const going = asking.get(who)
  if (going) return going
  const polling = poll(ctx).finally(() => {
    if (asking.get(who) === polling) asking.delete(who)
  })
  asking.set(who, polling)
  return polling
}

async function poll(ctx: ExtensionContext): Promise<Snapshot> {
  const settings = settingsOf(ctx)
  const found: (Review & { project: string | null })[] = []
  const problems: string[] = []
  let words: Forge['words'] = NEUTRAL
  const everyone = await everywhere(ctx)
  // Which project a review is on is its **repository**, matched against the
  // projects' own — never whose turn it was to ask. With `include` set every
  // project asks about every repository in it, and the poll keeps the first
  // answer for a URL, so "whose turn it was" named whichever project happened
  // to be iterated first: every review in the account came back as that one's,
  // and the sidebar drew all of them in every project.
  // The first project on a repository keeps it, the way the dedupe below keeps
  // the first answer for a URL: two projects that are checkouts of one
  // repository are work in both, and a row says one project, so the choice is
  // made in one place and the same way every poll rather than by map order.
  const whose = new Map<string, string>()
  for (const one of everyone) if (!whose.has(one.repo)) whose.set(one.repo, one.project.name)
  for (const where of everyone) {
    words = where.forge.words
    // `include` is every project's: an agent's poll asks about its own repository.
    const repos =
      settings.include.length > 0 && agentProject(ctx) === null ? settings.include : [where.repo]
    try {
      const asked: Review[] = []
      if (settings.who !== 'waiting on you') {
        asked.push(...(await where.forge.reviews({ who: 'mine', repos, limit: 30 })).items)
      }
      if (settings.who !== 'mine' && where.forge.capabilities.assigned) {
        asked.push(
          ...(await where.forge.reviews({ who: 'waiting on you', repos, limit: 30 })).items,
        )
      }
      for (const review of asked) {
        if (excluded(review.ref.repo, settings.exclude)) continue
        if (found.some((one) => one.url === review.url)) continue
        found.push({ ...review, project: whose.get(review.ref.repo) ?? null })
      }
    } catch (err) {
      problems.push(
        err instanceof ForgeError
          ? `${where.repo}: ${err.message}`
          : `${where.repo}: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }
  const snapshot: Snapshot = {
    at: ctx.now(),
    reviews: found.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    problem: problems.length > 0 ? problems.join('; ') : null,
    words,
  }
  held.set(polledFor(ctx), snapshot)
  return snapshot
}

function excluded(repo: string, globs: readonly string[]): boolean {
  return globs.some((glob) =>
    new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(repo),
  )
}

/**
 * A review as somebody said it: `acme/api#412`, a URL, or `#412` where there
 * is only one repository to mean. Throws with what it would have accepted.
 */
export function refFrom(said: string, only: Where | null): ReviewRef {
  const text = said.trim()
  const url = /https?:\/\/([^/]+)\/([^/]+\/[^/]+)\/(?:pull|pulls|merge_requests)\/(\d+)/.exec(text)
  if (url?.[1] && url[2] && url[3]) {
    return { host: url[1], repo: url[2], number: Number(url[3]) }
  }
  const full = /^([^/\s]+\/[^#\s]+)#(\d+)$/.exec(text)
  if (full?.[1] && full[2]) {
    return {
      host: only?.host ?? '',
      repo: full[1],
      number: Number(full[2]),
    }
  }
  const number = /^#?(\d+)$/.exec(text)
  if (number?.[1] && only) {
    return { host: only.host, repo: only.repo, number: Number(number[1]) }
  }
  throw new Error(
    `"${said}" is not a review: say it as owner/repo#412, as its URL${only ? ', or as #412' : ''}`,
  )
}

/**
 * A look's failure as something the scheduler's reach can read: nothing having
 * come back is `Unreachable` and names the host, and everything the forge
 * actually answered — a 401, a 404, a rate limit, a 500 — stays what it was.
 * One endpoint being down is never the machine being offline.
 *
 * The host is `where.host` and never the remote's own text: an SSH alias is a
 * name for this machine, and handing `github.com-ammujacic` to something that
 * is about to ask whether this machine has a network would answer no about a
 * machine that is fine.
 */
export function asLookFailed(err: unknown, where: Where): unknown {
  return err instanceof ForgeError && err.trouble === 'network'
    ? new Unreachable(where.host, err.message)
    : err
}

/**
 * Whether this machine has anything to sign in with. Files and the
 * environment only: this runs before the window opens, and must never be a
 * request.
 */
export function credentialProblem(ctx: ExtensionContext): string | null {
  const settings = settingsOf(ctx)
  const names = settings.tokenEnv ? [settings.tokenEnv] : ['GITHUB_TOKEN', 'GH_TOKEN']
  if (names.some((name) => (ctx.env[name] ?? '').trim() !== '')) return null
  if (ctx.secret('token')) return null
  // An app that can work as itself where nobody signs in — a server's — is
  // something to ask as: what it may not do is refused, in words, per call.
  if (ctx.apps?.().some((one) => one.slug)) return null
  const path = ctx.env.PATH ?? ''
  const found = path
    .split(':')
    .filter(Boolean)
    .some((dir) => existsSync(join(dir, 'gh')))
  return found
    ? null
    : `install the GitHub CLI and run \`gh auth login\`, or set $${names[0]} to a token`
}

/**
 * Where a tool works: an agent's own project, or the one it was told.
 *
 * Here rather than beside the tools because it is the same question as
 * `whereOf` — which forge serves the work in front of us — asked from a tool's
 * input instead of from a project.
 *
 * An agent's project only as it is configured here, and refused otherwise:
 * its own folder is never taken for the project's root, because `whereOf`
 * runs git there, and a folder no project lists — a box's clone — has a
 * `.git/config` somebody else wrote.
 */
export async function workingIn(input: Record<string, unknown>, ctx: ToolContext): Promise<Where> {
  const named = input.project ? String(input.project) : null
  const caller = ctx.caller
  const project: ProjectRef = ctx.project(
    !named && caller.kind === 'agent' ? caller.project : named,
  )
  const where = await whereOf(ctx, project)
  if ('problem' in where) throw new Error(where.problem)
  return where
}

/** The review a tool was asked about, and the forge that serves it. */
export async function located(
  input: Record<string, unknown>,
  ctx: ToolContext,
): Promise<{ where: Where; ref: ReviewRef }> {
  const said = String(input.review ?? '')
  const all = await everywhere(ctx)
  if (all.length === 0) {
    throw new Error(
      'no project here has a forge: add a remote, or say which project with `project`',
    )
  }
  const first = input.project ? await workingIn(input, ctx) : null
  const ref = refFrom(said, first ?? (all.length === 1 ? (all[0] ?? null) : null))
  const where = first ?? all.find((one) => one.repo === ref.repo) ?? all[0]
  if (!where) throw new Error(`nothing here serves ${ref.repo}`)
  const named = { ...ref, host: ref.host || hostOfRemote(where) }
  // The sign-in reads every repository it can see; an agent's is its project's,
  // and the one review a watch sent it to.
  if (agentProject(ctx) !== null && !isOn(where, ref) && !(await sentTo(ctx, aboutReview(named)))) {
    throw new Error('there is no such review in this project')
  }
  return { where, ref: named }
}

/** Whether a review is on a project's own repository: the host as well, where it was said. */
export function isOn(where: Where, ref: ReviewRef): boolean {
  return (
    ref.repo.toLowerCase() === where.repo.toLowerCase() &&
    (ref.host === '' || ref.host.toLowerCase() === where.host.toLowerCase())
  )
}

function hostOfRemote(where: Where): string {
  return /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?([^/:]+)/.exec(where.remote)?.[1] ?? ''
}
