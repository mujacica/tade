import { createHash } from 'node:crypto'
import { type Asker, runProgram, type TadeEvent } from '@tade/core'
import { CLONE_URL, type Take } from '@tade/web'

// A running task handed to another machine of the person's,
// the parts of it that are git and words: what its agent is told, how
// this window tells that the work is on origin, what the agent on the other
// machine is told it is carrying on, and which hand-overs the journal says are
// still in flight (`handOversOpen`). The flow — asking first, waiting, handing
// over, stopping, picking one up again — is `moves.ts`'s.
//
// **The agent commits and pushes; Tade looks.** What is the agent's to commit
// is the agent's to say — in a shared checkout most of all, where uncommitted
// work is nobody's — so it is told to, and this window only reads whether it
// happened: the branch on origin is where its work is, and nothing it holds is
// left behind. In a worktree that is the branch at the worktree's head with
// nothing uncommitted. In the shared checkout it is the branch in this
// checkout's history with every commit carrying this task's `Tade-Task:`
// trailer on it; what is uncommitted there is nobody's and stays here, and the
// sentence the agent is told says so.
//
// **Pushed with this machine's credentials, fetched with the other's.** The
// agent here pushes as it always does; the machine there fetches the branch
// with its own key (`web-take.ts`), never this one's — the link forwards no
// agent (`NO_AGENT`).

/** How long one look at origin may take. */
const LOOK_MS = 20_000

/** Where the work is, and what it is pushed as. */
export interface HandedFrom {
  task: string
  machine: string
  /** The branch it is pushed to on origin, and begun on there. */
  branch: string
  /** Where its agent works: its worktree, or the project's shared checkout. */
  cwd: string
  workspace: 'checkout' | 'worktree'
}

/** What the agent here is told: commit what is its own, push, and stop starting things. */
export function handSays(from: HandedFrom): string {
  const commit =
    from.workspace === 'checkout'
      ? 'Commit what is yours now — each file by its path, as you always do in this shared checkout; what you leave uncommitted stays here'
      : 'Commit everything you have now'
  return [
    `This task is being handed to the machine called ${from.machine}, where the work carries on from your branch.`,
    `${commit}, then push it with \`git push origin HEAD:refs/heads/${from.branch}\` and say when it is pushed.`,
    `Start nothing new after that: once it is on origin, Tade stops you here, and an agent on ${from.machine} begins on that branch with this task's words and context.`,
    'Your conversation does not move with it.',
  ].join(' ')
}

/**
 * What the agent here is told once more where it was opened again part way
 * through being handed over: the same request, never anything new.
 */
export function handAgainSays(from: HandedFrom): string {
  return `Tade closed before you had finished what you were asked here, and you were opened again where you left off. ${handSays(from)}`
}

/** What the agent there is told first: where it begins, and that nothing of the conversation came. */
export function carryOnSays(from: { machine: string; branch: string }): string {
  return [
    `This task was handed to this machine from ${from.machine}, where an agent worked on it and was stopped once its work was committed and pushed to \`${from.branch}\`; your worktree begins there.`,
    'Its conversation did not come with it: read the task’s context file first — what it says under "Handed over" is where things stood — and then carry on.',
    `Push your work with \`git push origin HEAD:refs/heads/${from.branch}\`, so the same branch carries on.`,
  ].join(' ')
}

/** What is added to the context file there: where things stood, and what the first agent was told. */
export function handedNote(from: {
  machine: string
  task: string
  branch: string
  head: string
  told: string
}): string {
  const told = from.told.trim()
  return [
    '## Handed over',
    '',
    `From ${from.machine}, where this was ${from.task}. Its agent there committed and pushed its work to \`${from.branch}\` at \`${from.head.slice(0, 12)}\` and was stopped; its conversation stayed there.`,
    ...(told === ''
      ? []
      : [
          '',
          'What that agent was first told:',
          '',
          ...told.split('\n').map((line) => `> ${line}`),
        ]),
  ].join('\n')
}

/** A hand-over the journal says was asked and has not ended: what the next window picks up. */
export interface HandOverAsked {
  task: string
  machine: string
  /** Its project there. */
  there: string
  branch: string
  /** Who asked: the keyboard, the orchestrator, or a device by its id (`byOf`). */
  by: Asker
  /** When its agent was told, as the journal wrote it down. */
  at: number
  /** Its id, which the machine there knows it by once taken; null where an older window wrote none. */
  id: string | null
  /** The commit its agent was told at (`pushedPast`); null where an older window wrote none. */
  head: string | null
  /** What a screen showed of what goes (`sentMark`); null where no screen did. */
  shown: string | null
}

/**
 * A word that moves with anything a hand-over sends but the commit it begins
 * at, which is the one its agent pushes.
 */
export function sentMark(take: Take): string {
  const { begins, handOver: _id, context, ...rest } = take
  const head = begins?.head.slice(0, 12) ?? ''
  const same = {
    ...rest,
    branch: begins?.branch,
    context: context.replace(`at \`${head}\` and was stopped`, ''),
  }
  return createHash('sha256').update(JSON.stringify(same)).digest('hex').slice(0, 40)
}

/** A move that was asked for and never answered: to which machine, and by which id. */
export interface MoveUnsure {
  machine: string
  /** What that machine knows it by, where it took it; empty where that is not known. */
  id: string
}

/**
 * The tasks nobody knows whether they moved, as the journal tells it: the last
 * line about moving one says `unsure`. Asked for again, moved or removed, it is
 * the later line's answer.
 */
export function movesUnsure(lines: readonly TadeEvent[]): Map<string, MoveUnsure> {
  const open = new Map<string, MoveUnsure>()
  for (const line of lines) {
    if (line.task === null) continue
    open.delete(line.task)
    const { to, unsure } = line.detail
    if (line.type !== 'task_handing' || typeof to !== 'string' || typeof unsure !== 'string') {
      continue
    }
    open.set(line.task, { machine: to, id: unsure })
  }
  return open
}

/**
 * The hand-overs still in flight, as the journal tells it: each `task_handing`
 * that asked and has not been ended since — by a let-go line of its own, by
 * `task_moved`, or by the task being removed. Lines in the order written; one
 * in a shape this does not read opens nothing.
 */
export function handOversOpen(lines: readonly TadeEvent[]): HandOverAsked[] {
  const open = new Map<string, HandOverAsked>()
  for (const line of lines) {
    const task = line.task
    if (task === null) continue
    open.delete(task)
    if (line.type !== 'task_handing' || 'ended' in line.detail) continue
    const { to, there, branch, by } = line.detail
    const at = Date.parse(line.ts)
    if (typeof to !== 'string' || typeof there !== 'string' || typeof branch !== 'string') continue
    if (!askerOf(by) || Number.isNaN(at)) continue
    const id = typeof line.detail.id === 'string' ? line.detail.id : null
    const head = typeof line.detail.head === 'string' ? line.detail.head : null
    const shown = typeof line.detail.shown === 'string' ? line.detail.shown : null
    open.set(task, { task, machine: to, there, branch, by, at, id, head, shown })
  }
  return [...open.values()]
}

async function git(cwd: string, args: readonly string[]) {
  return runProgram('git', ['-C', cwd, ...args], {
    timeoutMs: LOOK_MS,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  })
}

/** git's last line, as the reason a look could not answer. */
function said(ran: { stderr: string; stdout: string; timedOut: boolean }): string {
  if (ran.timedOut) return `git did not answer within ${LOOK_MS / 1000}s`
  const lines = `${ran.stderr}\n${ran.stdout}`.split('\n').map((line) => line.trim())
  return lines.filter((line) => line !== '').at(-1) ?? 'git said nothing'
}

/**
 * Whether the work is on origin, and at which commit: the head to begin on
 * there, or what is not done yet, in a sentence.
 */
export async function pushedTo(from: HandedFrom): Promise<{ head: string } | { not: string }> {
  const remote = await git(from.cwd, [
    'ls-remote',
    '--exit-code',
    'origin',
    `refs/heads/${from.branch}`,
  ])
  // `--exit-code` says 2 for a ref that is not there, which is "not yet".
  if (remote.code === 2) return { not: `nothing is on origin at ${from.branch} yet` }
  if (remote.code !== 0) return { not: `origin could not be asked: ${said(remote)}` }
  const head = remote.stdout.trim().split(/\s+/)[0] ?? ''
  if (!/^[0-9a-f]{40,64}$/.test(head))
    return { not: `origin answered ${from.branch} with no commit` }
  if (from.workspace === 'worktree') {
    const here = await git(from.cwd, ['rev-parse', 'HEAD'])
    if (here.code !== 0) return { not: `its worktree has no head to read: ${said(here)}` }
    if (here.stdout.trim() !== head) {
      return {
        not: `origin has ${from.branch} at ${head.slice(0, 12)}, and its worktree is at ${here.stdout.trim().slice(0, 12)}`,
      }
    }
    const status = await git(from.cwd, [
      'status',
      '--porcelain=v2',
      '-z',
      '--untracked-files=normal',
    ])
    if (status.code !== 0) return { not: `its worktree could not be read: ${said(status)}` }
    if (status.stdout !== '') return { not: 'its worktree has changes it has not committed' }
    return { head }
  }
  // The shared checkout: on origin, in this history, and every commit of its own on it.
  const ours = await git(from.cwd, ['merge-base', '--is-ancestor', head, 'HEAD'])
  if (ours.code !== 0) {
    return {
      not: `${from.branch} on origin is not this checkout's history: it was pushed from somewhere else`,
    }
  }
  const missing = await git(from.cwd, [
    'log',
    '--format=%H',
    '--fixed-strings',
    `--grep=Tade-Task: ${from.task}`,
    `${head}..HEAD`,
  ])
  if (missing.code !== 0) return { not: `its commits could not be read: ${said(missing)}` }
  const left = missing.stdout.split('\n').filter((line) => line.trim() !== '').length
  if (left > 0) {
    return {
      not: `${left} of its commits ${left === 1 ? 'is' : 'are'} not on ${from.branch} on origin yet`,
    }
  }
  return { head }
}

/**
 * Whether what origin has (`head`, from `pushedTo`, so it is here to read) is
 * past the commit the agent was told at: something pushed since it was told,
 * which answers it whether or not a turn ending was heard. Not where nothing
 * was written down (`told` null), nor at that commit itself — already pushed
 * before it was told, which says nothing about whether it has heard — nor
 * where origin's is not after it, as a rebase is not: those wait for a turn to
 * end instead.
 */
export async function pushedPast(cwd: string, told: string | null, head: string): Promise<boolean> {
  if (told === null || told === head) return false
  return (await git(cwd, ['merge-base', '--is-ancestor', told, head])).code === 0
}

/** The branch a worktree is on, or null where it is on none. */
export async function branchAt(cwd: string): Promise<string | null> {
  const on = await git(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  return on.code === 0 && on.stdout.trim() !== '' ? on.stdout.trim() : null
}

/**
 * The URL another machine clones this checkout's repository from: its
 * `origin`, with any credential in it taken out — a token in an https remote
 * is this machine's, and the other clones with its own — or null where there
 * is none, or it is not one another machine could clone from (`CLONE_URL`).
 */
export async function cloneUrlAt(root: string): Promise<string | null> {
  const got = await git(root, ['remote', 'get-url', 'origin'])
  if (got.code !== 0) return null
  const url = withoutCredential(got.stdout.trim())
  return CLONE_URL.test(url) ? url : null
}

/** A remote URL with the user and password of an https or ssh URL taken out; `git@host:path` as it is. */
export function withoutCredential(url: string): string {
  if (!/^(?:https|ssh):\/\//.test(url)) return url
  // Not a URL `URL` reads is answered as nothing a clone could use.
  if (!URL.canParse(url)) return ''
  const parsed = new URL(url)
  // ssh's user is who to log in as, not a secret; https's is a token's place.
  if (parsed.protocol === 'https:') parsed.username = ''
  parsed.password = ''
  return parsed.toString()
}

/** The project half of a task's id. */
export function projectOf(task: string): string {
  return task.slice(0, Math.max(0, task.indexOf('/')))
}

/** Whether a line's `by` is one an asker writes: `you`, `orchestrator`, or `device <id>`. */
function askerOf(by: unknown): by is Asker {
  return (
    by === 'you' ||
    by === 'orchestrator' ||
    (typeof by === 'string' && /^device [0-9a-f]{16}$/.test(by))
  )
}
