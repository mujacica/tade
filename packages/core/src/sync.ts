import { answersFor, type Grouped } from './groups.ts'

// Keeping a project's checkout in step with origin: when origin's branch
// moves, this machine fast-forwards its own copy of it — and only ever
// fast-forwards, and only when nobody's uncommitted work is in the way.
//
// **Origin is the one source.** It is where branch protection and review live.
// Another machine's branch is not one: machine links are gone (`gone.ts`), and
// a commit only another box has was never moved to unasked anyway, because
// fast-forwarding to it would hand that box this machine's commit hook and
// test runs.
//
// **The six rules**, each refusal naming its reason:
//   1. the target is origin's branch, where it has commits this branch has not;
//   2. fast-forward only: a branch here with commits origin's lacks has
//      diverged, and a shared checkout is never merged or rebased — the merge
//      is proposed, worked in a worktree of its own;
//   3. nobody is mid-commit: no `index.lock`, nothing staged — wait, and look
//      again;
//   4. nothing the target changes is uncommitted here — modified, staged,
//      untracked, or a file on disk git does not track where the target adds
//      one — and a refusal names every such path;
//   5. no checks run on the tree: the run lock is held across the move (the
//      window's, `wire/project-sync.ts`);
//   6. `git merge --ff-only` to the commit, never `git pull`, written down as
//      `project_synced`, and every agent in that checkout told: at once where it
//      is in a turn, and otherwise with the next thing it is told, so that a
//      push wakes nobody (`HeadMove`).
//
// A branch no worktree has checked out moves by its ref alone, which
// disturbs nobody: rules 1 and 2 are the whole of it. Nothing is ever rebased,
// forced or pushed: what `projects.<name>.push` says is an agent's to keep.
//
// Pure: facts in, a verdict and its sentences out. The git is status's
// `sync.ts`, the lock, the journal and the telling are the window's.

/** What `projects.<name>.sync` may say. */
export const PROJECT_SYNC = ['origin', 'ask', 'off'] as const
export type ProjectSync = (typeof PROJECT_SYNC)[number]

/**
 * Answers an older Tade took, which meant origin *or another machine*:
 * read as `origin` now, and said (`gone.ts`).
 */
export const SYNC_WAS = ['ff', 'merge'] as const

/** What a project that says nothing does: origin's branch moves this checkout by itself. */
export const SYNC_BY_DEFAULT: ProjectSync = 'origin'

/** Each answer, as the Settings row and the tool say it. */
export const SYNC_MEANS =
  "origin: fast-forwarded to origin's branch by itself whenever every safety rule passes, and a merge proposed when the two have parted; ask: the orchestrator is told it could move and moves it when you say so; off: never moved"

/** How a project keeps its branch in step: its own answer, its group's, or the default. */
export function syncFor(config: Grouped, project: string): ProjectSync {
  return answersFor(config, project).sync ?? SYNC_BY_DEFAULT
}

/** What origin is called in a sentence, a journal line and a merge's name. */
export const ORIGIN = 'origin'

/** What the branch is to move to. */
export type SyncTarget = { kind: 'none'; why: string } | { kind: 'one'; sha: string }

/** Whether `older` is `newer` or one of its ancestors: git's answer, asked before the rules run. */
export type Contains = (older: string, newer: string) => boolean

/** Rule 1: origin's branch, where it has anything this branch has not got. */
export function targetOf(head: string, origin: string | null, contains: Contains): SyncTarget {
  if (origin === null) return { kind: 'none', why: 'origin has not got this branch' }
  if (contains(origin, head)) return { kind: 'none', why: `it has everything ${ORIGIN} has` }
  return { kind: 'one', sha: origin }
}

/** Where the branch is checked out on this machine. */
export type CheckedOut =
  | { kind: 'checkout'; dir: string }
  | { kind: 'worktree'; dir: string; task: string | null }
  | { kind: 'nowhere' }

/** What one look found, for the rules to read. */
export interface SyncFacts {
  project: string
  /** The branch kept in step: the checkout's, or the base where the checkout is on none. Null: neither. */
  branch: string | null
  at: CheckedOut
  /** The commit the branch is on here. */
  head: string | null
  target: SyncTarget
  /** Rule 2: the branch here is the target or one of its ancestors. */
  forward: boolean
  /** Where the branch here and origin's parted: the commit both have. Null unless they have. */
  fork: string | null
  /** Commits here origin lacks, and commits origin has that are not here. */
  ahead: number
  behind: number
  /** What moving would change: each path, and whether the target adds it. */
  incoming: readonly { path: string; added: boolean }[]
  /** Every uncommitted path in the checkout: modified, staged, untracked, unmerged. */
  dirty: readonly string[]
  /** What is staged there now. */
  staged: readonly string[]
  /** Paths the target adds that are on disk here and git does not track — untracked or ignored. */
  inTheWay: readonly string[]
  /** Somebody holds the checkout's `index.lock`. */
  committing: boolean
}

/** What the rules decided. */
export type SyncVerdict =
  /** Nothing to do, and why. */
  | { kind: 'still'; why: string }
  /** Not now: look again soon. */
  | { kind: 'wait'; why: string }
  /** Never while it stands: uncommitted work is in the way, every path named. */
  | { kind: 'refused'; why: string; paths: readonly string[] }
  /** The branch here and origin's have parted: a merge, proposed, never made here. */
  | {
      kind: 'diverged'
      why: string
      target: string
      fork: string | null
      ahead: number
      behind: number
    }
  /** It would move, and the project says to ask first. */
  | { kind: 'ask'; why: string; target: string; behind: number }
  /** Move it: by its ref where nothing has it checked out, else a fast-forward in the checkout. */
  | { kind: 'move'; target: string; behind: number; byRef: boolean }

/** How many paths one refusal names before the rest are counted. */
export const PATHS_NAMED = 20

/**
 * The rules over one look. `mode` is the project's answer — or `origin` where
 * the person asked for it now. `at` is where that is written, the project's or its
 * group's (`answeredAt`), as the sentence names it.
 */
export function syncVerdict(
  facts: SyncFacts,
  mode: ProjectSync,
  at = `projects.${facts.project}.sync`,
): SyncVerdict {
  const { project, branch } = facts
  if (mode === 'off') return { kind: 'still', why: `${at} is off` }
  if (branch === null || facts.head === null) {
    return {
      kind: 'still',
      why: `${project}'s checkout is on no branch, and it has no base branch`,
    }
  }
  if (facts.at.kind === 'worktree') {
    const whose = facts.at.task ? `${facts.at.task}'s worktree` : facts.at.dir
    return {
      kind: 'still',
      why: `${branch} is checked out in ${whose}, which is not Tade's to move`,
    }
  }
  const target = facts.target
  if (target.kind === 'none') return { kind: 'still', why: `${branch} is in step: ${target.why}` }
  const theirs = originSays(branch)
  if (!facts.forward) {
    return {
      kind: 'diverged',
      why: `${branch} here has ${commits(facts.ahead)} ${theirs} lacks, and ${theirs} has ${commits(facts.behind)} it lacks: a shared checkout is never merged or rebased by Tade, so the merge is proposed, to be worked in a worktree of its own`,
      target: target.sha,
      fork: facts.fork,
      ahead: facts.ahead,
      behind: facts.behind,
    }
  }
  const moving = { target: target.sha, behind: facts.behind }
  const asks = mode === 'ask'
  const asking = (): SyncVerdict => ({
    kind: 'ask',
    why: `${theirs} is ${commits(facts.behind)} ahead of ${branch} here and fast-forwards cleanly, but ${at} is ask, so nothing moved`,
    ...moving,
  })
  if (facts.at.kind === 'nowhere') {
    return asks ? asking() : { kind: 'move', ...moving, byRef: true }
  }
  const dir = facts.at.dir
  if (facts.committing) {
    return { kind: 'wait', why: `somebody is committing in ${dir} (its index.lock is held)` }
  }
  if (facts.staged.length > 0) {
    return {
      kind: 'wait',
      why: `${files(facts.staged.length)} staged in ${dir} — ${named(facts.staged)} — so somebody is mid-commit`,
    }
  }
  const dirty = new Set(facts.dirty)
  const inTheWay = new Set(facts.inTheWay)
  const paths = facts.incoming
    .map((one) => one.path)
    .filter((path) => dirty.has(path) || inTheWay.has(path))
  if (paths.length > 0) {
    return {
      kind: 'refused',
      why: `${theirs} changes ${files(paths.length)} that ${paths.length === 1 ? 'is' : 'are'} uncommitted in ${dir}: ${named(paths)}. Nobody's uncommitted work is touched, so ${branch} stays where it is until ${paths.length === 1 ? 'it is' : 'they are'} committed or put away`,
      paths,
    }
  }
  if (asks) return asking()
  return { kind: 'move', ...moving, byRef: false }
}

/** Origin's copy of a branch, as a sentence names it: `origin's main`. */
export function originSays(branch: string): string {
  return `${ORIGIN}'s ${branch}`
}

function commits(n: number): string {
  return n === 1 ? '1 commit' : `${n} commits`
}

function files(n: number): string {
  return n === 1 ? '1 file' : `${n} files`
}

/** The paths, every one up to `PATHS_NAMED`, the rest counted. */
export function named(paths: readonly string[]): string {
  const shown = paths.slice(0, PATHS_NAMED).join(', ')
  const more = paths.length - PATHS_NAMED
  return more > 0 ? `${shown} and ${more} more` : shown
}

/** How many changed files a tell and the journal name before the rest are counted. */
export const FILES_TOLD = 50

/** A commit as a sentence names it. */
export function shortSha(sha: string): string {
  return sha.slice(0, 7)
}

/** A checkout's HEAD moved under its agents: between which commits, and every file that changed. */
export interface HeadMove {
  branch: string
  was: string
  now: string
  files: readonly string[]
}

/** Two moves an agent was told neither of, as one: first HEAD to last, each file once. */
export function movesAsOne(first: HeadMove, then: HeadMove): HeadMove {
  return {
    branch: then.branch,
    was: first.was,
    now: then.now,
    files: [...new Set([...first.files, ...then.files])],
  }
}

/**
 * What every agent working in the checkout is told when its HEAD moved under
 * it: the same class of news as another agent's commit, said so it reads
 * again before it edits.
 */
export function syncToldSays(req: HeadMove): string {
  const shown = req.files.slice(0, FILES_TOLD)
  const more = req.files.length - shown.length
  const changed =
    req.files.length === 0
      ? 'No file changed.'
      : `These files changed: ${shown.join(', ')}${more > 0 ? ` and ${more} more` : ''}.`
  return `HEAD moved from ${shortSha(req.was)} to ${shortSha(req.now)}: Tade fast-forwarded ${req.branch} in this checkout to ${originSays(req.branch)}. ${changed} Read a file again before you edit it — what you read before this may be out of date. Your own uncommitted changes were not touched.`
}

/** How a move held for an agent opens, and what parts it from the words it goes before. */
const HELD_FIRST = 'First, from Tade: '
const HELD_THEN = '\n\nWhat you are told now:\n\n'

/**
 * Words for an agent, under a move that was held for it. Parted by name: the
 * words may be a bare "B", answering what it asked.
 */
export function withMove(move: HeadMove, words: string): string {
  return `${HELD_FIRST}${syncToldSays(move)}${HELD_THEN}${words}`
}

/** What was said, without the move `withMove` put above it. */
export function withoutMove(words: string): string {
  if (!words.startsWith(HELD_FIRST)) return words
  const at = words.indexOf(HELD_THEN)
  return at < 0 ? words : words.slice(at + HELD_THEN.length)
}

/** How many of the agents that hear later the news names before the rest are counted. */
const LATER_NAMED = 5

/** What the orchestrator hears of a move: the news, with who was told and who hears later. */
export function syncedNews(req: {
  project: string
  branch: string
  was: string
  now: string
  files: number
  told: readonly string[]
  /** Not at work, so not woken: each hears with the next thing it is told. */
  later: readonly string[]
  byRef: boolean
}): string {
  const told = req.byRef
    ? 'nothing had it checked out, so only the branch moved'
    : req.told.length === 0
      ? 'no agent was working in that checkout'
      : `${namesSaid(req.told)} ${req.told.length === 1 ? 'was' : 'were'} told to read again before editing`
  const later =
    req.later.length === 0
      ? ''
      : `; ${laterSaid(req.later)} not woken, and ${req.later.length === 1 ? 'hears' : 'hear'} it with the next thing ${req.later.length === 1 ? 'it is' : 'they are'} told`
  return `${req.project}'s ${req.branch} was fast-forwarded from ${shortSha(req.was)} to ${shortSha(req.now)}, to ${originSays(req.branch)} (${files(req.files)} changed); ${told}${later}.`
}

/** Who hears later, with its verb: a checkout may have dozens of finished agents. */
function laterSaid(tasks: readonly string[]): string {
  const more = tasks.length - LATER_NAMED
  if (more > 0) return `${tasks.slice(0, LATER_NAMED).join(', ')} and ${more} more were`
  return `${namesSaid(tasks)} ${tasks.length === 1 ? 'was' : 'were'}`
}

/** Names as one: `a`, `a and b`, `a, b and c`. */
function namesSaid(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

/**
 * What a task proposed to merge a parted branch is called, before its target:
 * one name per branch. The slug is the worktree's branch, and git's own merge
 * message names the branch merged into. One merge of a branch at a time.
 */
export function mergeSlugStem(branch: string): string {
  const plain = `merge-${branch}`
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/-$/, '')
  return plain.slice(0, 55).replace(/-$/, '')
}

/**
 * What a merge of a branch from origin was called before 0.4.3
 * (`merge-origin-main`), so one still open under that name counts as open
 * (`openMerge`): read, never made again.
 */
export function formerMergeStem(branch: string): string {
  return mergeSlugStem(`${ORIGIN}-${branch}`)
}

/** The one message a parted-branch merge is committed with. */
export function mergeMessage(branch: string): string {
  return `Merge ${originSays(branch)} into ${branch}`
}

/**
 * The work a parted branch becomes: made parked, for the orchestrator to decide.
 *
 * **Merged in a worktree, put on the branch here, and that branch pushed** —
 * what a person does by hand, and nothing else. On the branch here first,
 * because only local main is pushed to main (`main-push.ts`). Never a review, whatever `projects.<name>.push`
 * says: a review of a branch against its own copy on origin is noise. Where
 * the project says agents `never` push, the merge is made and handed to the
 * person with the line that pushes it.
 */
export function mergeProposal(req: {
  project: string
  branch: string
  head: string
  target: string
  ahead: number
  behind: number
  /** Whether agents here may push at all (`pushFor` is not `never`). */
  pushes: boolean
}): { slug: string; title: string; prompt: string; context: string } {
  const { branch, head, target } = req
  const theirs = originSays(branch)
  const ref = `${ORIGIN}/${branch}`
  const merge = `git merge --no-ff -m ${JSON.stringify(mergeMessage(branch))} ${ref}`
  const land = `git merge --ff-only <the merge's commit>`
  const offer = req.pushes
    ? `Then put the merge on ${branch} here: in the project's own checkout, where it is on ${branch}, run \`${land}\`; where nothing has ${branch} checked out, run \`git fetch . HEAD:${branch}\` in your worktree. Neither touches anybody's uncommitted work: if git refuses because ${branch} here moved, merge it into yours and try again; if uncommitted files are in the way, stop and say which. Then push that branch — \`git push origin ${branch}\` — and nothing else: that is the whole of offering it, whatever this project says about finished work. Never push the merge from your worktree. If origin's ${branch} moved meanwhile, fetch it, merge it the same way, put that on ${branch} here and push again; never force-push.`
    : `This project says agents never push, so push nothing: say in your last message the merge's commit and the lines that offer it, \`git merge --ff-only <commit>\` in the checkout on ${branch} and then \`git push origin ${branch}\`, for the person to run.`
  return {
    slug: `${mergeSlugStem(branch)}-${shortSha(target)}`,
    title: `Merge ${theirs} into ${branch} here`,
    prompt: [
      `${req.project}'s ${branch} on this machine and ${theirs} have parted: ${branch} here has ${commits(req.ahead)} ${theirs} lacks, and ${theirs} has ${commits(req.behind)} this machine lacks. Tade only ever fast-forwards a branch, so it moved nothing.`,
      `In your own worktree, which starts from ${branch} as it is here (${shortSha(head)}), merge ${theirs} (${shortSha(target)}) with \`${merge}\`, resolve what conflicts, and run the checks. ${offer}`,
      `Never open a review or a pull request for this merge, and never push this worktree's own branch: two copies of one branch are brought together by a merge on ${branch}, not offered for review.`,
    ].join('\n\n'),
    context: [
      `## Keeping ${branch} in step`,
      '',
      `- Here: ${branch} at ${head}.`,
      `- ${theirs}: ${target}. Its commits are already in this repository's objects, so \`git merge ${ref}\` works in your worktree; \`git log --oneline ${shortSha(head)}..${shortSha(target)}\` lists them.`,
      '- Nothing was merged or rebased in the shared checkout, and nothing there is yours to change but to fast-forward its branch to your merge: your worktree is.',
    ].join('\n'),
  }
}
