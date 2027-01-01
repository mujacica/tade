import { existsSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { readAttribution, taskOfCommit } from '@tade/core'
import type { ExtensionContext } from '@tade/extensions-core'

// What one task changed, read out of git: its commits wherever they are, the
// tree that has them, the files, and the lines it added to them.
//
// An agent told to work in the project's checkout may still commit in a
// worktree it made for itself, detached, which nothing in the journal names:
// twenty-odd finished tasks were let go as "it changed no UI" around New Year
// 2027 because only the checkout's HEAD was read. So its commits are looked
// for over every ref and every worktree's HEAD (`git log --all`), by their
// `Tade-Task:` trailer or Tade's own record — never guessed, and never
// somebody else's that happen to sit between its base and HEAD.

type Ctx = Pick<ExtensionContext, 'exec' | 'home'>

/** Where a task's work is, and which commits are it. */
export interface Work {
  /** Newest first. */
  commits: string[]
  /** The tree that has the newest of them, or null where none does any more. */
  root: string | null
  /** Whether that tree is anything but the task's own worktree. */
  shared: boolean
  /** The task had a worktree of its own, and it is not there now. */
  gone: boolean
}

/** One commit: `same` is what a rebase leaves alone, so a commit and its copy are known as one. */
interface Commit {
  sha: string
  same: string
  at: number
  says: string
}

const SHOWN = '%H%x09%at%x09%ct%x09%(trailers:key=Tade-Task,valueonly,separator=%x2C)%x09%s'

/** Commits `git log` lists, or null where git could not (a base it no longer has). */
async function listed(ctx: Ctx, root: string, args: readonly string[]): Promise<Commit[] | null> {
  const ran = await ctx.exec('git', ['log', `--format=${SHOWN}`, ...args], {
    cwd: root,
    timeoutMs: 30_000,
    maxBuffer: 8 * 1024 * 1024,
  })
  if (ran.code !== 0) return null
  return ran.stdout.split('\n').flatMap((line) => {
    const [sha = '', authored = '', at = '', says = '', ...subject] = line.split('\t')
    if (!/^[0-9a-f]{40}$/.test(sha)) return []
    return [{ sha, same: `${authored} ${subject.join('\t')}`, at: Number(at), says }]
  })
}

/** The task's commits and the tree to look at. Throws where git cannot be asked. */
export async function workOf(
  ctx: Ctx,
  project: string,
  task: string,
  ask: { worktree: string | null; base: string | null },
): Promise<Work> {
  const top = await realpath(project)
  const own =
    ask.worktree && existsSync(ask.worktree) && (await realpath(ask.worktree)) !== top
      ? ask.worktree
      : null
  const gone = ask.worktree !== null && !existsSync(ask.worktree)
  const { commits: recorded } = await readAttribution(ctx.home)
  const found = new Map<string, Commit>()
  // One whose own trailer names other work is that work's, whatever its message quotes.
  const take = (some: readonly Commit[]) => {
    for (const one of some) {
      const whose = taskOfCommit(one.sha, one.says, recorded)
      if (whose === null || whose.split(',').some((name) => name.trim() === task)) {
        found.set(one.sha, one)
      }
    }
  }
  // A whole line of the message, so `shop/plans` is never `shop/plans-page`.
  const trailer = `^Tade-Task: *${task.replace(/[.[\]*^$\\]/g, '\\$&')}[[:space:]]*$`
  const signed = ['--all', `--grep=${trailer}`]
  const since = ask.base ? await listed(ctx, project, [...signed, '--not', ask.base]) : null
  const all = since ?? (await listed(ctx, project, signed))
  if (all === null) throw new Error(`git could not list ${task}'s commits`)
  take(all)
  // And those Tade recorded as its, where nothing in them may say so.
  const noted = [...recorded].filter(([, whose]) => whose === task).map(([sha]) => sha)
  if (noted.length > 0) {
    take((await listed(ctx, project, ['--no-walk', '--ignore-missing', ...noted])) ?? [])
  }
  // A branch of its own is its work whether or not a commit says so: less what it took in of
  // others', by merging or by moving onto where the project is now.
  if (own && ask.base) {
    const head = await ctx.exec('git', ['rev-parse', 'HEAD'], { cwd: project, timeoutMs: 30_000 })
    const range = [`${ask.base}..HEAD`, '--first-parent']
    const ahead = await listed(ctx, own, [...range, '--not', head.stdout.trim()])
    if (ahead === null) throw new Error(`git could not list ${task}'s commits in ${own}`)
    take(ahead)
    // Merged already, and saying nothing of whose they are: what it began from is all there is.
    if (found.size === 0) take((await listed(ctx, own, range)) ?? [])
  }
  const commits = [...found.values()].sort((a, b) => b.at - a.at)
  const newest = commits[0]
  if (!newest) return { commits: [], root: own ?? (gone ? null : project), shared: !own, gone }
  const copies = commits.filter((one) => one.same === newest.same).map((one) => one.sha)
  const root = await treeWith(ctx, project, copies, own)
  // A commit and its rebased copies are one change.
  const once = commits.filter((one, at) => commits.findIndex((b) => b.same === one.same) === at)
  return { commits: once.map((one) => one.sha), root, shared: root !== own, gone }
}

/**
 * The worktree whose HEAD has one of these commits: the task's own where it
 * does, else the one with the fewest commits made after it, which is where it
 * was made rather than somewhere that took it in since.
 */
async function treeWith(
  ctx: Ctx,
  project: string,
  copies: readonly string[],
  own: string | null,
): Promise<string | null> {
  const git = (cwd: string, ...args: string[]) => ctx.exec('git', args, { cwd, timeoutMs: 30_000 })
  const after = async (tree: string): Promise<number> => {
    let least = Number.POSITIVE_INFINITY
    for (const sha of copies) {
      if ((await git(tree, 'merge-base', '--is-ancestor', sha, 'HEAD')).code !== 0) continue
      const counted = await git(tree, 'rev-list', '--count', `${sha}..HEAD`)
      if (counted.code === 0) least = Math.min(least, Number(counted.stdout.trim()))
    }
    return least
  }
  if (own && Number.isFinite(await after(own))) return own
  const trees = await git(project, 'worktree', 'list', '--porcelain', '-z')
  if (trees.code !== 0) throw new Error(`git could not list worktrees: ${trees.stderr.trim()}`)
  // A project may be a folder inside its repository: the same folder in the other tree.
  const inside = (await git(project, 'rev-parse', '--show-prefix')).stdout.trim()
  const top = await realpath(project)
  let best: { root: string; after: number } | null = null
  for (const line of trees.stdout.split('\0')) {
    if (!line.startsWith('worktree ')) continue
    const at = join(line.slice('worktree '.length), inside)
    if (!existsSync(at)) continue
    const count = await after(at)
    if (!Number.isFinite(count) || (best && best.after <= count)) continue
    best = { root: (await realpath(at)) === top ? project : at, after: count }
  }
  return best?.root ?? null
}

/** The files some commits changed, each once, as paths from the repository root. */
export async function changedFiles(
  ctx: Ctx,
  root: string,
  task: string,
  commits: readonly string[],
): Promise<string[]> {
  if (commits.length === 0) return []
  const ran = await ctx.exec(
    'git',
    ['show', '--name-only', '--format=', '--no-renames', '-z', ...commits],
    { cwd: root, timeoutMs: 30_000, maxBuffer: 8 * 1024 * 1024 },
  )
  if (ran.code !== 0)
    throw new Error(`git could not say what ${task} changed: ${ran.stderr.trim()}`)
  return [
    ...new Set(
      ran.stdout
        .split('\0')
        .map((one) => one.trim())
        .filter(Boolean),
    ),
  ]
}

/** The lines some commits added to some files, at most `most` characters of them. */
export async function addedLines(
  ctx: Ctx,
  root: string,
  task: string,
  commits: readonly string[],
  files: readonly string[],
  most = 16_000,
): Promise<string> {
  if (files.length === 0 || commits.length === 0) return ''
  const ran = await ctx.exec(
    'git',
    ['show', '--format=', '--unified=0', '--no-color', ...commits, '--', ...files],
    { cwd: root, timeoutMs: 30_000, maxBuffer: 8 * 1024 * 1024 },
  )
  if (ran.code !== 0) throw new Error(`git could not show what ${task} added: ${ran.stderr.trim()}`)
  const added = ran.stdout
    .split('\n')
    .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
    .map((line) => line.slice(1))
    .join('\n')
  return added.slice(0, most)
}
