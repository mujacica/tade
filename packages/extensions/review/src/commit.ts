import { type CheckRun, settled } from '@tade/checks-core'
import type { ExtensionContext, ProjectRef } from '@tade/extensions-core'
import { ForgeError } from '@tade/forges-core'
import { type Where, whereOf } from './forge.ts'
import {
  commitUnknownTo,
  couldNotReach,
  credentialRefused,
  gitWouldNotSay,
  noAccessFrom,
  nothingPushedYet,
  notSignedInAs,
} from './format.ts'

// What CI says about a commit that is sitting in a checkout here — and every
// honest reason it says nothing.
//
// **A local-only commit is never put to a forge.** A forge can only answer
// about work it has been given, so asking one about a commit that exists on
// this machine and nowhere else is a question with no true answer — and the
// answer it does give is a 404, which every reader above took for a look that
// went wrong. That is how `✗ Failing CI on the branch you are on could not
// look: github.com refused: No commit found for SHA: ce7b55f` came to be said
// about a repository where nothing at all was wrong, once per look, with a new
// sha in it every time somebody committed so that even saying it once could not
// hold. A local-only HEAD instead falls back to its upstream or the newest
// remote ancestor with runs; the local sha itself remains unasked.
//
// So git is asked first, and this is the **one** place that asks: every
// commit-addressed question about a forge goes through `ciOn`, and the only
// answer that carries a forge with it is `red` — the one case there is anything
// further to do about. A caller cannot reach past it to ask a forge about a
// commit whose sha only this machine has ever seen, because it is never handed
// the forge to ask with.
//
// The cases are told apart the way `problemWith` tells a process probe's apart
// (`packages/status/src/processes.ts`): not one answer but each of the real
// ones, because "could not look" and "nothing is wrong" are opposite facts and
// collapsing them is what makes a watch cry wolf all day.

/** Where the project's own checkout stands: the branch, its commit, and that commit's subject. */
export interface Standing {
  branch: string
  commit: string
  subject: string
}

/** The remote commit CI was asked about when the local HEAD was not pushed. */
export interface CiFallback {
  /** The commit whose checks were read, with its own subject. */
  at: Standing
  /** The remote ref at this commit, or null for an older ancestor. */
  ref: string | null
  /** Git's own abbreviated name for the commit. */
  short: string
  /** Commits reachable from local HEAD that no ref of origin reaches. */
  unpushed: number
}

/**
 * The branch a project is on, and the commit it is on. Null where there is no
 * branch to watch — a detached worktree, or a directory git knows nothing
 * about. Never throws: a project Tade cannot read git in is not a look that
 * went wrong.
 */
export async function standingOn(ctx: ExtensionContext, root: string): Promise<Standing | null> {
  const branch = (await git(ctx, root, ['rev-parse', '--abbrev-ref', 'HEAD'])).out
  // `HEAD` is what git answers for a detached worktree, which is what an
  // agent's own workspace looks like before its first commit: nobody's
  // branch, and nothing anybody could have pushed.
  if (!branch || branch === 'HEAD') return null
  const said = await git(ctx, root, ['log', '-1', '--format=%H%n%s'])
  const [commit, ...rest] = said.out.split('\n')
  if (!commit) return null
  return { branch, commit, subject: rest.join(' ').trim() }
}

/**
 * Every branch of a project that is checked out somewhere: its own checkout,
 * and each worktree beside it.
 *
 * **Why the worktrees and not only the root.** In `worktree` mode every agent
 * has a branch of its own, so the commit an agent pushed is never the one the
 * project's own checkout is on — a watch that looked at the root alone watched
 * CI on nobody's work but the person's. That was invisible while nothing
 * pushed; the moment a project is set to push it is the whole of what there is
 * to watch.
 *
 * **Everything is asked of the root.** Worktrees of one repository share its
 * object database and its remote-tracking refs, so `git worktree list` names
 * them and every question after that — the commit, its subject, whether it is
 * on `origin` — is answered without running git anywhere else. A worktree whose
 * directory has been removed and not pruned still answers here, which is right:
 * the branch and the commit are facts about the repository, not about the
 * directory.
 *
 * The project's own checkout is first, which is what lets a caller say "the
 * root's answer is the one a person is told about". Never throws: a directory
 * git knows nothing about is an empty list.
 */
export async function standingEverywhere(ctx: ExtensionContext, root: string): Promise<Standing[]> {
  const here = await standingOn(ctx, root)
  const listed = await git(ctx, root, ['worktree', 'list', '--porcelain'])
  const branches: string[] = []
  for (const line of listed.out.split('\n')) {
    const branch = /^branch refs\/heads\/(.+)$/.exec(line.trim())?.[1]
    // A detached worktree has no `branch` line at all, which is an agent that
    // has not committed yet: nobody's branch, and nothing anybody could push.
    if (branch && branch !== here?.branch && !branches.includes(branch)) branches.push(branch)
  }
  const rest: Standing[] = []
  for (const branch of branches) {
    const one = await standingAt(ctx, root, branch)
    if (one) rest.push(one)
  }
  return here ? [here, ...rest] : rest
}

/** Where one named branch of the repository stands. Null where git knows no such branch. */
export async function standingAt(
  ctx: ExtensionContext,
  root: string,
  branch: string,
): Promise<Standing | null> {
  return await standingAtRef(ctx, root, branch, `refs/heads/${branch}`)
}

/**
 * Where one named branch stands as it was pushed: `origin/<branch>`, or the
 * local branch where origin has none here. A push from a detached HEAD
 * (`git push origin HEAD:<branch>`) moves the first and not the second.
 */
export async function pushedAt(
  ctx: ExtensionContext,
  root: string,
  branch: string,
): Promise<Standing | null> {
  return (
    (await standingAtRef(ctx, root, branch, `refs/remotes/origin/${branch}`)) ??
    (await standingAt(ctx, root, branch))
  )
}

async function standingAtRef(
  ctx: ExtensionContext,
  root: string,
  branch: string,
  ref: string,
): Promise<Standing | null> {
  const said = await git(ctx, root, ['log', '-1', '--format=%H%n%s', ref])
  const [commit, ...subject] = said.out.split('\n')
  return said.ok && commit ? { branch, commit, subject: subject.join(' ').trim() } : null
}

/** Whether a commit here is on `origin`, as the refs this checkout holds have it. */
export interface Pushed {
  /** A ref of `origin` here has this commit. */
  on: boolean
  /** `origin/<branch>` exists at all, which is a different sentence from being behind it. */
  branchThere: boolean
  /** Why git would not say. Null when it said. */
  problem: string | null
}

/**
 * Whether a commit is on the remote, asked of this checkout's own refs.
 *
 * `rev-list -1 <commit> --not --remotes=origin` prints the commit when no ref
 * of `origin` reaches it and nothing when one does — one walk, no network, and
 * no fetch: a watch that looked at somebody's remote every ten minutes would be
 * spending their quota to answer a question git already knows.
 *
 * What that costs is a push made from another machine and not fetched here,
 * which reads as "not pushed" until something fetches. That is why the sentence
 * a person is given names the checkout's refs as where it looked rather than
 * claiming the push never happened.
 */
export async function onRemote(
  ctx: ExtensionContext,
  root: string,
  here: Standing,
): Promise<Pushed> {
  const asked = await git(ctx, root, ['rev-list', '-1', here.commit, '--not', '--remotes=origin'])
  if (!asked.ok) return { on: false, branchThere: false, problem: asked.said }
  if (asked.out === '') return { on: true, branchThere: true, problem: null }
  const branch = await git(ctx, root, [
    'rev-parse',
    '--verify',
    '--quiet',
    `refs/remotes/origin/${here.branch}`,
  ])
  return { on: false, branchThere: branch.ok && branch.out !== '', problem: null }
}

/** What CI said about a commit, once it has finished saying it. Pure: the rule, with nothing asked. */
export type Ran =
  /** Something failed and everything has settled. The only answer worth acting on. */
  | { kind: 'red'; runs: readonly CheckRun[] }
  | { kind: 'passed' }
  | { kind: 'running' }
  | { kind: 'nothing ran' }

/**
 * What CI can say about one commit of a checkout here, and every honest reason
 * it cannot.
 *
 * `red` is the only answer anybody acts on, and the only one carrying the forge
 * it was got from. Of the rest, four are quiet facts about a branch nothing is
 * wrong with — `passed`, `running`, `nothing ran`, `not pushed` — and the ones
 * with a `said` that `cannotLook` names are a look that went wrong, which is
 * said once and not every ten minutes for as long as it stays wrong. Two of
 * those are told apart by whether anything came back — `unreachable` and
 * `would not answer` — because only the first could be this machine having no
 * network, and a forge answering a 500 must never read as one.
 */
type CiAnswer =
  | { kind: 'red'; runs: readonly CheckRun[]; where: Where }
  | { kind: 'passed' }
  | { kind: 'running' }
  | { kind: 'nothing ran' }
  /** It is here and nowhere else yet. Nothing has run on it because nothing could. */
  | { kind: 'not pushed'; said: string }
  /** No remote, or no forge that serves the one there is: a decision, not a fault. */
  | { kind: 'no forge'; said: string }
  /** The forge would not say who we are. */
  | { kind: 'no credential'; said: string }
  /**
   * Signed in, and this sign-in cannot see the repository. The wrong-account
   * answer: a second GitHub account's repository, reached over an SSH alias,
   * asked about as whoever this machine signed in last. It is told apart from
   * `unknown commit` because they are opposite facts — one is a repository
   * that is fine and a credential that is not, the other is a branch pointing
   * somewhere it should not.
   */
  | { kind: 'no access'; said: string }
  /**
   * Nothing came back at all. The one answer that may be about this machine
   * rather than about that host, so it is the one that names the host: the
   * scheduler's reach asks about it before anything concludes anything.
   */
  | { kind: 'unreachable'; host: string; said: string }
  /** It answered, and the answer was trouble: a 5xx, a rate limit, something it did not explain. */
  | { kind: 'would not answer'; said: string }
  /** A ref of origin here has it and the forge has never heard of it. */
  | { kind: 'unknown commit'; said: string }
  /** Nobody here could answer: git refused, or this forge cannot answer about a commit. */
  | { kind: 'cannot tell'; said: string }

export type CommitCi = CiAnswer & { fallback?: CiFallback }

/** The answers that are a look that went wrong rather than a fact about the branch. */
const CANNOT_LOOK = [
  'no credential',
  'no access',
  'unreachable',
  'would not answer',
  'unknown commit',
  'cannot tell',
] as const satisfies readonly CommitCi['kind'][]

/** One of those, which always has a sentence: it is the only thing it has to give. */
export type CannotLook = Extract<CommitCi, { kind: (typeof CANNOT_LOOK)[number] }>

/**
 * Whether an answer is a look that went wrong. These are the ones worth a
 * person's attention and the only ones that become a watch's `problem`; the
 * rest are facts about a branch that nothing is wrong with.
 */
export function cannotLook(ci: CommitCi): ci is CannotLook {
  return (CANNOT_LOOK as readonly string[]).includes(ci.kind)
}

/** What this answer would tell a person, or null where there is nothing worth saying. */
export function saidOf(ci: CommitCi): string | null {
  return 'said' in ci ? ci.said : null
}

/**
 * What ran, once it has finished running.
 *
 * Nothing having run, something still running and everything passing are three
 * different facts and none of them is a failure — acting while a run is still
 * going is how an agent gets started on a check that a retry was about to turn
 * green.
 */
export function whatRan(runs: readonly CheckRun[]): Ran {
  if (runs.length === 0) return { kind: 'nothing ran' }
  if (runs.some((run) => !settled(run.state))) return { kind: 'running' }
  const failed = runs.filter((run) => run.state === 'failed' || run.state === 'timed out')
  return failed.length > 0 ? { kind: 'red', runs: failed } : { kind: 'passed' }
}

/**
 * What CI says about the commit a checkout is on, or about the newest remote
 * commit behind a local-only HEAD: git first, the forge only about a commit
 * git says is on origin.
 *
 * The one reader. Anything that would ask a forge about a commit read out of a
 * checkout asks this instead, and gets the forge back only in the one answer
 * that has something to do with it.
 */
export async function ciOn(
  ctx: ExtensionContext,
  project: ProjectRef,
  here: Standing,
): Promise<CommitCi> {
  const where = await whereOf(ctx, project)
  // A project with no remote is one Tade only reads git from, and somebody
  // decided that on purpose: a standing watch says nothing about it rather
  // than complaining about it every ten minutes.
  if ('problem' in where) return { kind: 'no forge', said: where.problem }
  if (!where.forge.capabilities.commitChecks) {
    return {
      kind: 'cannot tell',
      said: `${where.forge.id} cannot say what ran on a commit with no review`,
    }
  }
  const pushed = await onRemote(ctx, project.root, here)
  if (pushed.problem) {
    return { kind: 'cannot tell', said: gitWouldNotSay(here.commit, pushed.problem) }
  }
  if (!pushed.on) {
    return await ciOnNotPushed(ctx, project, where, here, pushed.branchThere)
  }
  return await asked(where, here)
}

/** Ask the forge about a commit git has already said is on origin. */
async function asked(where: Where, here: Standing): Promise<CommitCi> {
  try {
    const ran = whatRan(await where.forge.checksOn(where.repo, here.commit))
    return ran.kind === 'red' ? { ...ran, where } : ran
  } catch (err) {
    return await trouble(err, where, here)
  }
}

interface Candidate {
  at: Standing
  ref: string | null
  short: string
}

type CandidateRead = { candidate: Candidate } | { problem: string }

/**
 * CI on the newest remote commit when the checkout's HEAD is local-only.
 *
 * The upstream is the first candidate, including when it is not an ancestor
 * of a diverged local branch. If it has not run anything, older remote
 * ancestors are tried newest-first: a local-only commit is never a candidate,
 * so the old unknown-SHA question cannot come back through this path. The
 * first commit with any runs decides the answer; an empty answer moves on,
 * while running, green and red all stop the walk.
 */
async function ciOnNotPushed(
  ctx: ExtensionContext,
  project: ProjectRef,
  where: Where,
  here: Standing,
  branchThere: boolean,
): Promise<CommitCi> {
  const counted = await git(ctx, project.root, [
    'rev-list',
    '--count',
    here.commit,
    '--not',
    '--remotes=origin',
  ])
  if (!counted.ok) {
    return { kind: 'cannot tell', said: gitWouldNotSay(here.commit, counted.said) }
  }
  // The first read and this count are separate walks. A push or fetch between
  // them can make the first say local-only and this say every commit is on
  // origin. Zero is that newer answer, not a parse failure: ask about HEAD
  // itself rather than falling back to an older remote commit. Check the
  // literal so an empty answer does not become zero through Number('').
  if (counted.out === '0') return await asked(where, here)
  const unpushed = Number(counted.out)
  if (!Number.isInteger(unpushed) || unpushed < 1) {
    return {
      kind: 'cannot tell',
      said: gitWouldNotSay(here.commit, `git returned no usable commit count: ${counted.out}`),
    }
  }

  const upstreamRead = await readUpstream(ctx, project.root, here)
  if (upstreamRead && 'problem' in upstreamRead) {
    return { kind: 'cannot tell', said: gitWouldNotSay(here.commit, upstreamRead.problem) }
  }
  const upstream = upstreamRead && 'candidate' in upstreamRead ? upstreamRead.candidate : null
  if (upstream) {
    const result = await asked(where, upstream.at)
    if (result.kind !== 'nothing ran') return withFallback(result, upstream, unpushed)
  }

  const ancestors = await remoteAncestors(ctx, project.root, here)
  if ('problem' in ancestors) {
    return { kind: 'cannot tell', said: gitWouldNotSay(here.commit, ancestors.problem) }
  }
  for (const candidate of ancestors.candidates) {
    if (candidate.at.commit === upstream?.at.commit) continue
    const result = await asked(where, candidate.at)
    if (result.kind !== 'nothing ran') {
      return withFallback(result, candidate, unpushed)
    }
  }
  return { kind: 'not pushed', said: nothingPushedYet(here.branch, branchThere) }
}

/** Add the remote commit and the local-only count to a CI answer. */
function withFallback(result: CommitCi, candidate: Candidate, unpushed: number): CommitCi {
  return { ...result, fallback: { ...candidate, unpushed } }
}

/** The branch's tracking ref, or origin/<branch> where it has no tracking ref. */
async function readUpstream(
  ctx: ExtensionContext,
  root: string,
  here: Standing,
): Promise<CandidateRead | null> {
  const tracked = await git(ctx, root, [
    'for-each-ref',
    '--format=%(upstream:short)',
    `refs/heads/${here.branch}`,
  ])
  const ref =
    tracked.ok && tracked.out.startsWith('origin/') ? tracked.out : `origin/${here.branch}`
  const resolved = await git(ctx, root, ['rev-parse', '--verify', '--quiet', `refs/remotes/${ref}`])
  if (!resolved.ok || resolved.out === '') return null
  return await readCandidate(ctx, root, here.branch, ref, resolved.out)
}

/** Read a commit's own identity and subject, never the local HEAD's subject. */
async function readCandidate(
  ctx: ExtensionContext,
  root: string,
  branch: string,
  ref: string | null,
  commit: string,
): Promise<CandidateRead> {
  const said = await git(ctx, root, ['log', '-1', '--format=%H%n%h%n%s', commit])
  if (!said.ok) return { problem: said.said }
  const [full, short, ...rest] = said.out.split('\n')
  if (!full || !short) return { problem: 'git log returned no commit' }
  return {
    candidate: {
      at: { branch, commit: full, subject: rest.join(' ').trim() },
      ref,
      short,
    },
  }
}

/** Remote-reachable ancestors of HEAD, newest first, with local-only commits removed. */
async function remoteAncestors(
  ctx: ExtensionContext,
  root: string,
  here: Standing,
): Promise<{ candidates: Candidate[] } | { problem: string }> {
  const localOnly = await git(ctx, root, [
    'rev-list',
    '--topo-order',
    here.commit,
    '--not',
    '--remotes=origin',
  ])
  if (!localOnly.ok) return { problem: localOnly.said }
  // One history read, rather than a child process for every ancestor. The
  // subject is last so a tab in it cannot shift the commit columns.
  const all = await git(ctx, root, ['log', '--topo-order', '--format=%H%x09%h%x09%s', here.commit])
  if (!all.ok) return { problem: all.said }
  const excluded = new Set(localOnly.out.split('\n').filter(Boolean))
  const candidates: Candidate[] = []
  for (const line of all.out.split('\n')) {
    const [full, short, ...subject] = line.split('\t')
    if (!full || !short || excluded.has(full)) continue
    candidates.push({
      at: { branch: here.branch, commit: full, subject: subject.join('\t').trim() },
      ref: null,
      short,
    })
  }
  return { candidates }
}

/** What a forge refusing to answer about a commit means, told apart by what it declared. */
async function trouble(err: unknown, where: Where, here: Standing): Promise<CommitCi> {
  const host = where.host || where.forge.id
  const said = err instanceof Error ? err.message : String(err)
  if (err instanceof ForgeError) {
    // A repository this sign-in cannot see and a repository that is not there
    // are the same 404, and GitHub means it that way: it hides what you may
    // not see rather than refusing it. Which it is, is one question to the
    // forge — asked only now that the ordinary look has already gone wrong, so
    // a project where nothing is wrong never pays for it.
    if (err.trouble === 'auth' || err.trouble === 'missing') {
      const seen = await where.forge.access(where.repo)
      if (seen.kind === 'no access') {
        return { kind: 'no access', said: noAccessFrom(seen.account, where.repo, host) }
      }
      if (seen.kind === 'not signed in') {
        return { kind: 'no credential', said: notSignedInAs(seen.account, where.repo, seen.said) }
      }
    }
    if (err.trouble === 'auth') {
      return { kind: 'no credential', said: credentialRefused(where.repo, said) }
    }
    // Pushed, and the forge has never heard of it. Not "not pushed" — git says
    // it is there — so the thing to look at is whether this is the repository
    // that branch goes to at all: a fork, a mirror, a second remote.
    if (err.trouble === 'missing') {
      return { kind: 'unknown commit', said: commitUnknownTo(host, where.repo, here.commit) }
    }
    // Nothing came back at all, which is the only trouble here that could be
    // about this machine rather than about that host. It is still only a
    // *could*: what decides is the scheduler's reach, which asks about this
    // host before it concludes anything, so a forge having a bad afternoon
    // never reads as an outage.
    if (err.trouble === 'network') {
      return { kind: 'unreachable', host, said: couldNotReach(host, said) }
    }
  }
  return { kind: 'would not answer', said: couldNotReach(host, said) }
}

/** Git, with its answer trimmed and its failure kept. Never throws: a failure is a sentence. */
async function git(
  ctx: ExtensionContext,
  root: string,
  args: readonly string[],
): Promise<{ ok: boolean; out: string; said: string }> {
  const ran = await ctx.exec('git', ['-C', root, ...args], { timeoutMs: 10_000 })
  return {
    ok: ran.code === 0,
    out: ran.stdout.trim(),
    said: ran.stderr.trim().split('\n')[0] ?? `git exited ${ran.code}`,
  }
}
