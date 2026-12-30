import { stat } from 'node:fs/promises'
import { type GitSnapshot, located } from '@tade/core'
import { turnToStart } from '@tade/core/run'
import { ForgeError, repoOf } from '@tade/forges-core'
import { execa } from 'execa'
import { type ForgeChoice, forgeExec, forgeFor } from './forges.ts'
import { freshIndexFor, freshIndexProblem, refreshIndexOf } from './fresh-index.ts'
import type { GateKey, ProbeGate } from './gate.ts'
import { problemWith } from './processes.ts'

// Git is invoked directly. `--porcelain=v2` and `-z` are stable contracts;
// everything is NUL-delimited because paths contain spaces and newlines.

export const GIT_ENV = {
  // A probe runs alongside agents that are committing; never take the index lock.
  GIT_OPTIONAL_LOCKS: '0',
  GIT_TERMINAL_PROMPT: '0',
  LC_ALL: 'C',
}

export interface CmdResult {
  ok: boolean
  stdout: string
  stderr: string
  /** And what `problemWith` reads to say which of its three cases a failure was. */
  exitCode: number | undefined
  timedOut: boolean
  code?: string | undefined
}

/** How long one git call may take, unless its caller says otherwise. */
export const GIT_MS = 5_000

/**
 * How many git processes have been started, and how many ever ran at once.
 *
 * Two numbers and no behaviour: they are the instrument the probe test holds
 * the gate and the pool to, and the one thing that cannot be measured from
 * outside a window. A spawn is the most load-sensitive thing status does, so
 * "how many" is the figure to hold it to — never a stretch of wall clock,
 * which is a number about the machine the suite happened to run on.
 */
let started = 0
let running = 0
let peak = 0
/** And how many of each command (`status`, `diff`…), so a test can hold one of them to none. */
const commands = new Map<string, number>()

export function gitLoad(): {
  started: number
  peak: number
  commands: Readonly<Record<string, number>>
} {
  return { started, peak, commands: Object.fromEntries(commands) }
}

export function resetGitLoad(): void {
  started = 0
  running = 0
  peak = 0
  commands.clear()
}

export async function git(
  dir: string,
  args: string[],
  timeoutMs = GIT_MS,
  env: Readonly<Record<string, string>> = {},
): Promise<CmdResult> {
  started++
  commands.set(args[0] ?? '', (commands.get(args[0] ?? '') ?? 0) + 1)
  running++
  if (running > peak) peak = running
  try {
    if (args[0] !== 'status') return await run(dir, args, timeoutMs, env)
    // A status that ran out of time is, as often as not, an index far behind
    // its files, which a status with optional locks off never mends: it reads
    // a refreshed copy from then on, while the index stays as it is
    // (`fresh-index.ts`).
    const through = await freshIndexFor(dir)
    const r = await run(dir, args, timeoutMs, { ...env, ...through })
    if (r.timedOut) refreshIndexOf(dir, git)
    return r
  } finally {
    running--
  }
}

async function run(
  dir: string,
  args: string[],
  timeoutMs: number,
  env: Readonly<Record<string, string>>,
): Promise<CmdResult> {
  // In its own process group, so the terminal Tade runs in never takes git
  // for the program in front of it: Terminal.app retitles the window after
  // whatever is, and the window runs git every couple of seconds. From its
  // absolute path, or the child sits in Tade's group while PATH is searched
  // (`located`, in core's `run.ts`). One program to a pass of the event loop,
  // with every other Tade starts: these come by the dozen.
  await turnToStart()
  const r = await execa(located('git'), ['-C', dir, ...args], {
    reject: false,
    env: { ...GIT_ENV, ...env },
    timeout: timeoutMs,
    detached: true,
    stripFinalNewline: false,
  })
  return {
    ok: r.exitCode === 0,
    stdout: typeof r.stdout === 'string' ? r.stdout : '',
    stderr: typeof r.stderr === 'string' ? r.stderr.trim() : String(r.message),
    exitCode: r.exitCode,
    timedOut: r.timedOut === true,
    code: (r as { code?: string }).code,
  }
}

// --- worktree list -----------------------------------------------------------

export interface WorktreeEntry {
  path: string
  head: string | null
  /** Short branch name (`tade/x`), or null when detached. */
  branch: string | null
  bare: boolean
  prunable: boolean
}

export function parseWorktreeList(stdout: string): WorktreeEntry[] {
  const out: WorktreeEntry[] = []
  let cur: WorktreeEntry | null = null
  for (const field of stdout.split('\0')) {
    if (field === '') {
      if (cur) out.push(cur)
      cur = null
      continue
    }
    const sp = field.indexOf(' ')
    const key = sp === -1 ? field : field.slice(0, sp)
    const val = sp === -1 ? '' : field.slice(sp + 1)
    if (key === 'worktree') {
      if (cur) out.push(cur)
      cur = { path: val, head: null, branch: null, bare: false, prunable: false }
    } else if (cur) {
      if (key === 'HEAD') cur.head = val
      else if (key === 'branch') cur.branch = val.replace(/^refs\/heads\//, '')
      else if (key === 'bare') cur.bare = true
      else if (key === 'prunable') cur.prunable = true
    }
  }
  if (cur) out.push(cur)
  return out
}

export async function listWorktrees(root: string): Promise<WorktreeEntry[] | { error: string }> {
  const r = await git(root, ['worktree', 'list', '--porcelain', '-z'])
  if (!r.ok) return { error: r.stderr || 'git worktree list failed' }
  return parseWorktreeList(r.stdout)
}

// --- status ------------------------------------------------------------------

export interface StatusV2 {
  oid: string | null
  head: string | null
  upstream: string | null
  ahead: number | null
  behind: number | null
  paths: string[]
  /**
   * Git's own two letters for each of `paths` (`XY`), by path: `??` for a file
   * it does not track. Built with `Object.fromEntries`, so a path called
   * `__proto__` is a path and not a prototype.
   */
  xy: Record<string, string>
}

export function parseStatusV2(stdout: string): StatusV2 {
  const s: StatusV2 = {
    oid: null,
    head: null,
    upstream: null,
    ahead: null,
    behind: null,
    paths: [],
    xy: {},
  }
  const codes: [string, string][] = []
  const changed = (path: string, xy: string) => {
    s.paths.push(path)
    codes.push([path, xy])
  }
  const parts = stdout.split('\0')
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    if (!p) continue
    if (p.startsWith('# ')) {
      const [key, ...rest] = p.slice(2).split(' ')
      const val = rest.join(' ')
      if (key === 'branch.oid') s.oid = val === '(initial)' ? null : val
      else if (key === 'branch.head') s.head = val === '(detached)' ? null : val
      else if (key === 'branch.upstream') s.upstream = val
      else if (key === 'branch.ab') {
        const m = /^\+(\d+) -(\d+)$/.exec(val)
        if (m) {
          s.ahead = Number(m[1])
          s.behind = Number(m[2])
        }
      }
      continue
    }
    const fields = p.split(' ')
    const xy = fields[1] ?? '..'
    switch (p[0]) {
      case '1':
        changed(fields.slice(8).join(' '), xy)
        break
      case '2':
        changed(fields.slice(9).join(' '), xy)
        i++ // the rename's original path is the next NUL field
        break
      case 'u':
        changed(fields.slice(10).join(' '), xy)
        break
      case '?':
        changed(p.slice(2), '??')
        break
    }
  }
  s.xy = Object.fromEntries(codes)
  return s
}

// --- base branch -------------------------------------------------------------

/** The base branch, and the commit it is on: `rev-parse` was already asked. */
export interface BaseRef {
  ref: string
  oid: string
}

/**
 * The branch tasks merge into: local default branch if present, else the
 * remote's — and what it points at, which `rev-parse --verify` prints and this
 * used to throw away. The gate needs it: a base that has moved is a different
 * answer about every worktree in the project, and it is free to know.
 */
export async function resolveBase(root: string, gitMs = GIT_MS): Promise<BaseRef | null> {
  const candidates: string[] = []
  const originHead = await git(
    root,
    ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'],
    gitMs,
  )
  if (originHead.ok) {
    const remote = originHead.stdout.trim()
    candidates.push(remote.replace(/^origin\//, ''), remote)
  }
  candidates.push('main', 'master', 'origin/main', 'origin/master')
  for (const ref of candidates) {
    const r = await git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], gitMs)
    if (r.ok) return { ref, oid: r.stdout.trim() }
  }
  return null
}

// --- snapshot ----------------------------------------------------------------

export interface GitProbeOptions {
  baseRef: string | null
  /**
   * What the base points at, from `resolveBase`. Only the gate reads it, and
   * without it a look at a worktree with a base is never gated: a base that
   * has moved is a different answer, and a gate that could not tell would go
   * on calling a branch unmerged after it was merged.
   */
  baseOid?: string | null | undefined
  /** Commit the task branched from (from task.yaml). */
  taskBase?: string | undefined
  /** The task's id, as its commits' `Tade-Task:` trailer names it. */
  task?: string | undefined
  /** Whose the commits with no trailer are, where Tade kept it (`readAttribution`). */
  recorded?: ReadonlyMap<string, string> | undefined
  /** Ask the forge what review this branch has. Off in tests: it is a network call. */
  pr: boolean
  /** How to reach a forge: which one serves which host, and which account. Defaults suffice. */
  forge?: Partial<ForgeChoice>
  /**
   * Reuse the last snapshot while nothing a `stat` can see has changed.
   * Whoever polls owns one; a one-shot look is given none (`gate.ts`).
   */
  gate?: ProbeGate | undefined
  /** The clock the caller keeps, which bounds how long a reuse may stand. */
  now?: number | undefined
  /**
   * What the agents working here said they wrote, as a mark (`touchedMark`):
   * part of the question, so a kept snapshot never stands past an agent's
   * edit in place, which no stat the gate takes can see.
   */
  touched?: string | undefined
  /** How long `git status` may take; `gitMs` unless said. */
  statusMs?: number | undefined
  /**
   * How long each git call of the look may take; `GIT_MS` unless said. A poll
   * keeps the default; a one-off look that decides something, such as the
   * sweep's before it removes a worktree, gives its own, so a loaded machine
   * is a slower answer rather than a different one.
   */
  gitMs?: number | undefined
}

export interface GitProbeResult {
  /**
   * What git says of the worktree. Null where the folder is not there — or
   * where git could not look and nothing ever could before, which `unread`
   * then says.
   */
  snapshot: GitSnapshot | null
  warnings: string[]
  /**
   * Why git could not read a worktree whose folder is there: it failed, or ran
   * out of time (`problemWith`). The snapshot is then the last look that could,
   * or null where there was none — and either way it is not a checkout that is
   * missing, which is what a null snapshot alone means.
   */
  unread?: string
}

/**
 * What the worktree's HEAD reflog calls a commit made there: written, amended,
 * picked across, or replayed by a rebase. Not `merge <x>: Fast-forward`, `reset`,
 * `checkout` or a rebase's start and finish, which move a branch onto commits
 * somebody else made.
 */
const MADE_HERE =
  /^(?:commit\b|cherry-pick\b|revert\b|am\b|rebase(?: -i)? \((?:pick|reword|edit|squash|fixup|continue)\))/

/**
 * Whether any commit between the task's base and HEAD is one the task made —
 * the question "merged" is really asking once HEAD is contained in the base.
 *
 * Ancestry cannot answer it. A branch the person fast-forwarded main onto and
 * a branch that fast-forwarded itself onto main look the same afterwards: every
 * commit past the task's base is in main either way. On 2026-12-07
 * tade/merge-main-9285be5 was finished as merged while its agent was still in
 * the middle of merging main in — its branch had fast-forwarded to a commit main
 * already had, with nothing of its own — and two tasks waiting on it started.
 *
 * So two things git kept say whose a commit is: its `Tade-Task:` trailer naming
 * this task, which survives a fetch from another machine, and the worktree's own
 * HEAD reflog, which records every commit made in it whether or not anybody
 * remembered the trailer. A commit the base brought in has neither. A reflog
 * that could not be read is a commit not shown to be the task's — the rule then
 * waits for somebody to say, rather than finishing work nobody did.
 */
async function madeAny(
  worktree: string,
  taskBase: string,
  task: string | undefined,
  gitMs: number,
  recorded: ReadonlyMap<string, string> | undefined,
): Promise<boolean> {
  const range = await git(
    worktree,
    [
      'log',
      '--format=%H%x00%(trailers:key=Tade-Task,valueonly,separator=%x2C)',
      'HEAD',
      `^${taskBase}`,
    ],
    gitMs,
  )
  if (!range.ok) return false
  const shas = new Set<string>()
  for (const line of range.stdout.split('\n')) {
    const [sha, trailers] = line.split('\0')
    if (!sha) continue
    if (task && trailers?.split(',').some((one) => one.trim() === task)) return true
    if (task && !trailers?.trim() && recorded?.get(sha) === task) return true
    shas.add(sha)
  }
  if (shas.size === 0) return false
  const log = await git(worktree, ['log', '-g', '--format=%H%x00%gs', 'HEAD'], gitMs)
  if (!log.ok) return false
  return log.stdout.split('\n').some((line) => {
    const [sha, subject] = line.split('\0')
    return sha !== undefined && shas.has(sha) && MADE_HERE.test(subject ?? '')
  })
}

/**
 * Whether the branch has a commit of its own that the base lacks, other than a
 * merge: one whose only new commits merged the base in has done nothing a
 * squash merge could have taken.
 */
async function ownWorkAhead(
  worktree: string,
  baseRef: string,
  taskBase: string,
  gitMs: number,
): Promise<boolean> {
  const count = await git(
    worktree,
    ['rev-list', '--count', '--no-merges', 'HEAD', `^${baseRef}`, `^${taskBase}`],
    gitMs,
  )
  return count.ok && Number(count.stdout.trim()) > 0
}

/**
 * Whether merging a branch into the base would change nothing, which is what a
 * branch that was squash-merged looks like: its commits are nowhere in the
 * base, but everything they did is.
 *
 * Kept by the two commits it was asked about, because it is a whole three-way
 * merge and the probe runs every couple of seconds; the same two commits can
 * only ever give the same answer. Needs a git that can merge without a
 * worktree (2.38); an older one simply never sees a squash merge.
 */
const merges = new Map<string, boolean>()
const MERGES_KEPT = 500

async function givesNothing(
  worktree: string,
  baseRef: string,
  head: string,
  gitMs: number,
): Promise<boolean> {
  const base = await git(worktree, ['rev-parse', `${baseRef}^{tree}`], gitMs)
  if (!base.ok) return false
  const baseTree = base.stdout.trim()
  const key = `${worktree}\u0000${head}\u0000${baseTree}`
  const known = merges.get(key)
  if (known !== undefined) return known
  const merged = await git(
    worktree,
    ['merge-tree', '--write-tree', baseRef, head],
    Math.max(20_000, gitMs),
  )
  // Conflicts mean there is certainly something left; so does a git too old for this.
  const answer = merged.ok && merged.stdout.split('\n')[0]?.trim() === baseTree
  if (merges.size >= MERGES_KEPT) {
    const oldest = merges.keys().next().value
    if (oldest !== undefined) merges.delete(oldest)
  }
  merges.set(key, answer)
  return answer
}

/**
 * The key this look would be kept under, or null when it must not be gated at
 * all: no gate, a review being asked for — a forge answers differently without
 * the worktree moving at all — a base whose commit the caller did not say, or
 * a worktree whose signature could not be read, which is a worktree to look
 * at rather than one to answer from memory.
 */
async function gateKey(worktree: string, opts: GitProbeOptions): Promise<GateKey | null> {
  if (!opts.gate || opts.pr) return null
  if (opts.baseRef !== null && !opts.baseOid) return null
  const seen = await opts.gate.seen(worktree)
  if (seen === null) return null
  return {
    worktree,
    asked: `${opts.baseRef ?? ''}\u0000${opts.baseOid ?? ''}\u0000${opts.taskBase ?? ''}\u0000${opts.touched ?? ''}`,
    seen,
    now: opts.now ?? Date.now(),
  }
}

export async function probeGit(worktree: string, opts: GitProbeOptions): Promise<GitProbeResult> {
  const key = await gateKey(worktree, opts)
  const kept = key && opts.gate ? opts.gate.reuse(key) : null
  // A copy of the warnings, because what it said is kept and a caller that
  // pushed into the list would be editing the next answer as well as its own.
  if (kept) return { snapshot: kept.snapshot, warnings: [...kept.warnings] }
  const looked = await lookAtGit(worktree, opts)
  // Only an answer is kept, never a failed look: a probe that could not look
  // says what is wrong with the worktree, and the gate must never stand in
  // front of that. It says it again next beat, for one spawn.
  if (opts.gate && looked.snapshot) {
    const answer = { snapshot: looked.snapshot, warnings: looked.warnings }
    if (key) opts.gate.keep(key, answer)
    opts.gate.remember(worktree, answer)
  }
  // A look git could not answer degrades to the last one that could, said
  // beside it. On 2026-10-21 a commit that moved 1,008 files into Git LFS had
  // `git status` running LFS's clean filter over every one of them past its
  // budget, and the null that came back was read as the checkout being gone:
  // every task in vrolta `failed: checkout missing`, and every queued task
  // waiting on them held.
  const last = looked.unread !== undefined ? opts.gate?.last(worktree) : null
  if (last) {
    return {
      snapshot: last.snapshot,
      warnings: [
        ...last.warnings,
        ...looked.warnings.map((w) => `${w}; this is the last look that could`),
      ],
      unread: looked.unread,
    }
  }
  return looked
}

/**
 * Whether the folder git was asked about is not there, which is the one thing
 * a failed `git status` may be read as absence on. Anything else that stops a
 * `stat` — a permission, a disk — is a look that could not be made.
 */
async function gone(worktree: string): Promise<boolean> {
  try {
    return !(await stat(worktree)).isDirectory()
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    return code === 'ENOENT' || code === 'ENOTDIR'
  }
}

async function lookAtGit(worktree: string, opts: GitProbeOptions): Promise<GitProbeResult> {
  const warnings: string[] = []
  const gitMs = opts.gitMs ?? GIT_MS
  const statusMs = opts.statusMs ?? gitMs
  const st = await git(
    worktree,
    ['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all'],
    statusMs,
  )
  if (!st.ok) {
    // Not there, or there and unreadable: two answers, because only the
    // first may be read as a checkout that is missing (`deriveState`).
    if (await gone(worktree)) {
      return {
        snapshot: null,
        warnings: [`${worktree}: git status failed: ${firstLine(st.stderr)}`],
      }
    }
    const why = problemWith('git', st, statusMs) ?? 'git status failed'
    const copy = freshIndexProblem(worktree)
    return {
      snapshot: null,
      warnings: [`${worktree}: could not look: ${why}${copy ? `; ${copy}` : ''}`],
      unread: why,
    }
  }
  const status = parseStatusV2(st.stdout)

  let headSubject: string | null = null
  let headTime: number | null = null
  if (status.oid) {
    const log = await git(worktree, ['log', '-1', '--format=%H%x00%ct%x00%s'], gitMs)
    if (log.ok) {
      const [, ct, subject] = log.stdout.replace(/\n$/, '').split('\0')
      headTime = ct ? Number(ct) * 1000 : null
      headSubject = subject ?? null
    }
  }

  let ahead: number | null = null
  let behind: number | null = null
  let mergedIntoBase = false
  let landed = false
  const onBase = opts.baseRef !== null && status.head === opts.baseRef.replace(/^origin\//, '')
  if (opts.baseRef && status.oid && !onBase) {
    // `git status --branch` has already counted this when the branch's
    // upstream *is* the base: `branch.ab` is ahead and behind of the upstream,
    // which is the same pair of numbers rev-list would print. One spawn fewer,
    // for free, and only where the answer is already in hand — a branch
    // tracking its own remote is a different question and still asks it.
    if (status.upstream === opts.baseRef && status.ahead !== null) {
      ahead = status.ahead
      behind = status.behind
    } else {
      const rl = await git(
        worktree,
        ['rev-list', '--left-right', '--count', `HEAD...${opts.baseRef}`],
        gitMs,
      )
      const m = /^(\d+)\s+(\d+)/.exec(rl.stdout)
      if (m) {
        ahead = Number(m[1])
        behind = Number(m[2])
      } else {
        warnings.push(`${worktree}: could not compare with ${opts.baseRef}`)
      }
    }
    if (opts.taskBase && !status.oid.startsWith(opts.taskBase)) {
      // Contained in the base is the count: HEAD is an ancestor of the base
      // exactly when the base has every commit HEAD has, which is `ahead` of
      // nought. `merge-base --is-ancestor` asks the same question and costs
      // another spawn, so it is only asked when the count could not be had.
      const contained =
        ahead !== null
          ? ahead === 0
          : (await git(worktree, ['merge-base', '--is-ancestor', 'HEAD', opts.baseRef], gitMs)).ok
      // Contained is not merged: a branch fast-forwarded onto the base is
      // contained and has made nothing (`madeAny`).
      mergedIntoBase =
        contained && (await madeAny(worktree, opts.taskBase, opts.task, gitMs, opts.recorded))
      // A squash merge puts the work in the base under a commit of its own, so
      // there is no ancestry to follow: ask whether anything is left to merge —
      // of a branch with work of its own, since one that has only merged the
      // base in has nothing left to merge either.
      if (
        !contained &&
        (ahead ?? 0) > 0 &&
        (await ownWorkAhead(worktree, opts.baseRef, opts.taskBase, gitMs))
      ) {
        // Files uncommitted beside it may be an agent's next piece of work, so that is said
        // apart (`landed`): merged only once its agent is stopped (`deriveState`).
        const merged = await givesNothing(worktree, opts.baseRef, status.oid, gitMs)
        if (status.paths.length === 0) mergedIntoBase = merged
        else landed = merged
      }
    }
  }

  let pr: GitSnapshot['pr'] = null
  if (opts.pr && status.head) pr = await probeReview(worktree, status.head, opts.forge ?? {})

  return {
    snapshot: {
      branch: status.head,
      head: status.oid,
      headSubject,
      headTime,
      dirty: [...status.paths].sort(),
      // In the order `dirty` is, so the same tree is the same JSON.
      xy: Object.fromEntries(
        Object.entries(status.xy).sort(([one], [other]) =>
          one < other ? -1 : one > other ? 1 : 0,
        ),
      ),
      ahead,
      behind,
      baseRef: opts.baseRef,
      mergedIntoBase,
      ...(landed ? { landed } : {}),
      // Porcelain v2 omits branch.ab when the configured upstream no longer exists.
      upstreamGone: status.upstream !== null && status.ahead === null,
      pr,
    },
    warnings,
  }
}

/**
 * The review this branch is out for, as whatever forge serves its remote
 * says. The one narrow question status asks a forge, on every poll, with the
 * window closed: a branch with no review is `null`, and so is a forge that
 * cannot be reached, is not signed in to, or is rate limiting us — status
 * never throws, and a task whose review state we could not read is a task we
 * say nothing about rather than one we call merged.
 */
async function probeReview(
  worktree: string,
  branch: string,
  choice: Partial<ForgeChoice>,
): Promise<GitSnapshot['pr']> {
  const origin = await git(worktree, ['config', '--get', 'remote.origin.url'])
  const remote = origin.stdout.trim()
  if (!origin.ok || !remote) return null
  const repo = repoOf(remote)
  if (!repo) return null
  const forge = forgeFor(remote, { exec: forgeExec, cwd: worktree, ...choice })
  if (!forge) return null
  try {
    const review = await forge.reviewOf(repo, branch)
    return review ? { state: review.state, url: review.url } : null
  } catch (err) {
    // Nothing here is worth a warning on every poll: the extension says once
    // that it cannot reach the forge, and this degrades to "no review".
    if (err instanceof ForgeError) return null
    return null
  }
}

function firstLine(s: string): string {
  return s.split('\n')[0] ?? ''
}
