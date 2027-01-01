import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { type KeptWork, keptDir } from '@tade/core'
import { ifMissing } from '@tade/harnesses-core'
import { git, lackedBy, parseStatusV2, resolveBase } from '@tade/status'
import { z } from 'zod'
import { type Git, rawGit, saveUnfinished } from './scratch-save.ts'

// What an agent has that main does not, kept before its worktree and branch go.
//
// A removal deletes the worktree, whatever is not committed in it, and the last
// ref to its commits. So before any of that: the commits get a ref git keeps
// and `branch -D` cannot reach (`refs/tade/kept/`, which no push of branches or
// tags takes), and every file git does not ignore goes into a patch in Tade's
// home, put back and compared before it counts (`scratch-save.ts`). **A copy
// that could not be made is a throw, and the removal takes nothing away.**
//
// Files are never put in the repository: what is not committed is as often a
// key as it is work, and the home is where nobody else reads it.
//
// One goes only once the project's base branch has all of it (`baseHas`), never
// by its age. What cannot be told is kept.

const REFS = 'refs/tade/kept'
/** One git command of a removal: its answer decides whether work is lost, so it is given time. */
const GIT_MS = 30_000
/** The most one copy's patches come to: `git apply` takes none past a gibibyte. */
const MOST_BYTES = 1000 * 1024 * 1024
const ABOUT = 'kept.json'
const FILES = 'files'

const About = z.object({
  task: z.string().nullable(),
  root: z.string(),
  branch: z.string(),
  at: z.string(),
  /** What the worktree was on, which the patch is against. Null where the worktree had gone. */
  head: z.string().nullable(),
  /** Where its branch was, where that was somewhere else. */
  other: z.string().nullable(),
  /** The patch of what was not committed, by its name in the copy. */
  patch: z.string().nullable(),
  files: z.number(),
  /** What `git status` said of the worktree, as a hash: what a removal that failed is held against. */
  looked: z.string(),
  commits: z.number(),
  bytes: z.number(),
})
type About = z.infer<typeof About>

/** One copy, and where it is. */
export interface KeptCopy extends About {
  id: string
  path: string
}

const copyAt = (home: string, task: string | null, id: string): string =>
  join(keptDir(home, task?.split('/')[0] ?? null), id)

const never = () => new AbortController().signal

export interface KeepAsk {
  home: string
  root: string
  worktree: string
  /** The branch that goes with it; empty where none does. */
  branch: string
  task?: string
}

/**
 * Keep what the base lacks of a worktree and its branch, or say there is
 * nothing. Throws where it could not be kept or could not be told.
 */
export async function keepWork(ask: KeepAsk, signal = never()): Promise<KeptCopy | null> {
  const there = existsSync(join(ask.worktree, '.git'))
  if (!there && !existsSync(ask.root)) return null
  const head = there ? await commitAt(ask.worktree, 'HEAD') : null
  const branch = ask.branch ? await commitAt(ask.root, `refs/heads/${ask.branch}`) : null
  const other = branch !== null && branch !== head ? branch : null
  const { files, looked } = there ? await unfinishedIn(ask.worktree) : { files: 0, looked: '' }
  const tips = [head, other].filter((one) => one !== null)
  const base = (await resolveBase(ask.root, GIT_MS))?.ref ?? 'HEAD'
  const commits = await lackedBy(ask.root, base, tips, { gitMs: GIT_MS })
  if (files === 0 && commits.length === 0) return null

  const task = ask.task ?? null
  const name = (task?.split('/').slice(1).join('-') ?? basename(ask.worktree)).replace(
    /[^A-Za-z0-9_-]+/g,
    '-',
  )
  const id = `${name}-${randomUUID().slice(0, 8)}`
  const path = copyAt(ask.home, task, id)
  await mkdir(path, { recursive: true, mode: 0o700 })
  try {
    // First, so what is saved as patches is only what no ref has.
    if (head) await keepRef(ask.root, `${REFS}/${id}/head`, head)
    if (other) await keepRef(ask.root, `${REFS}/${id}/branch`, other)
    const saved =
      files === 0
        ? null
        : await saveUnfinished({
            folder: await realpath(ask.worktree),
            to: join(path, FILES),
            root: ask.root,
            signal,
            most: MOST_BYTES,
          })
    const about: About = {
      task,
      root: ask.root,
      branch: ask.branch,
      at: new Date().toISOString(),
      head,
      other,
      patch: saved?.at ? await patchOf(saved.at, await realpath(ask.worktree)) : null,
      files: saved?.at ? files : 0,
      looked,
      commits: commits.length,
      bytes: saved?.bytes ?? 0,
    }
    // Only clones whose every commit is somewhere else, and nothing of its own.
    if (about.files === 0 && about.commits === 0) {
      await drop({ ...about, id, path })
      return null
    }
    await writeFile(join(path, ABOUT), `${JSON.stringify(about, null, 2)}\n`, { mode: 0o600 })
    return { ...about, id, path }
  } catch (err) {
    await drop({ root: ask.root, id, path }).catch((also: unknown) => {
      throw new Error(`${why(err)}; and what was begun of the copy is still there: ${why(also)}`)
    })
    throw err
  }
}

/** How many files there are not committed, and a hash of all git said of them. */
async function unfinishedIn(worktree: string): Promise<{ files: number; looked: string }> {
  const args = ['status', '--porcelain=v2', '-z', '--untracked-files=all']
  const looked = await git(worktree, args, GIT_MS)
  if (!looked.ok) throw new Error(`git could not read its files: ${firstLine(looked.stderr)}`)
  return {
    files: parseStatusV2(looked.stdout).paths.length,
    looked: createHash('sha256').update(looked.stdout).digest('hex'),
  }
}

/**
 * Let go of a copy whose worktree could not be removed after all, where all of
 * it is still in the worktree: pressed again, another is made. Git may have
 * deleted some of it before it stopped, and then the copy stays: an edited file
 * it deleted is still one changed file, so a count would not show it. Says which.
 */
export async function letGoUnless(copy: KeptCopy, worktree: string): Promise<boolean> {
  const whole =
    existsSync(join(worktree, '.git')) &&
    (await commitAt(worktree, 'HEAD')) === copy.head &&
    (await unfinishedIn(worktree)).looked === copy.looked
  if (whole) await drop(copy)
  return !whole
}

/** What of a copy is not put back by itself: what was staged, and checkouts inside it. */
export async function besides(copy: KeptCopy): Promise<string[]> {
  const held = await readdir(join(copy.path, FILES)).catch(ifMissing([]))
  return held.filter((name) => name !== copy.patch && name !== 'saved.txt')
}

/** What a copy holds, as a removal says it. */
export const keptWork = ({ files, commits, bytes }: KeptCopy): KeptWork => ({
  files,
  commits,
  bytes,
})

/** A copy by its id, or null where there is none. Throws on one that cannot be read. */
export async function readKept(
  home: string,
  task: string | null,
  id: string,
): Promise<KeptCopy | null> {
  const path = copyAt(home, task, id)
  const text = await readFile(join(path, ABOUT), 'utf8').catch(ifMissing(null))
  return text === null ? null : { ...About.parse(JSON.parse(text)), id, path }
}

/** Every copy of one task's work, newest first. One that cannot be read never hides another. */
export async function copiesOf(home: string, task: string): Promise<KeptCopy[]> {
  const copies: KeptCopy[] = []
  let broken: unknown = null
  for (const id of await readdir(copyAt(home, task, '')).catch(ifMissing([]))) {
    try {
      const copy = await readKept(home, task, id)
      if (copy?.task === task) copies.push(copy)
    } catch (err) {
      broken = err
    }
  }
  if (copies.length === 0 && broken)
    throw new Error(`a copy there could not be read: ${why(broken)}`)
  return copies.sort((a, b) => b.at.localeCompare(a.at))
}

/** The newest copy of one task's work, or null. */
export const keptFor = async (home: string, task: string): Promise<KeptCopy | null> =>
  (await copiesOf(home, task))[0] ?? null

/** The commit a task brought back from a copy starts at, and the one beside it, where there are two. */
export async function startOf(copy: KeptCopy): Promise<{ from: string; beside: string | null }> {
  const { head, other, root } = copy
  if (head === null || other === null) {
    const from = head ?? other
    if (from === null) throw new Error('the copy names no commit to start from')
    return { from, beside: null }
  }
  if (await isIn(root, other, head)) return { from: head, beside: null }
  if (copy.patch === null && (await isIn(root, head, other))) return { from: other, beside: null }
  return { from: head, beside: other }
}

/** One file of a patch as it ends: its contents' id, or null where it was deleted. */
interface Ended {
  path: string
  blob: string | null
}

/** Put a copy's files into a checkout that is on its commit, whatever is at those paths now. */
export async function putBack(copy: KeptCopy, worktree: string): Promise<void> {
  await withPatch(copy, worktree, async (at, aside, ended) => {
    for (const one of ended)
      if (one.blob === null) await rm(join(worktree, one.path), { recursive: true, force: true })
    const written = ended.filter((one) => one.blob !== null).map((one) => one.path)
    if (written.length > 0)
      await at(['checkout-index', '-f', '-z', '--stdin'], [0], aside, `${written.join('\0')}\0`)
  })
}

/** See that a copy's files can be put back, before anything is made for them. */
export const provePatch = (copy: KeptCopy): Promise<void> =>
  withPatch(copy, copy.root, async () => {})

/** Apply a copy's patch to an index and an object folder of their own, so the repository gets none of it. */
async function withPatch(
  copy: KeptCopy,
  where: string,
  then: (at: Git, aside: Record<string, string>, ended: readonly Ended[]) => Promise<void>,
): Promise<void> {
  if (copy.patch === null || copy.head === null) return
  const at = await rawGit(where, never())
  const objects = resolve(where, (await at(['rev-parse', '--git-path', 'objects'])).trim())
  const work = await mkdtemp(join(copy.path, '.back-'))
  try {
    const aside = {
      GIT_INDEX_FILE: join(work, 'index'),
      GIT_OBJECT_DIRECTORY: join(work, 'objects'),
      GIT_ALTERNATE_OBJECT_DIRECTORIES: objects,
    }
    await mkdir(join(work, 'objects'))
    await at(['read-tree', copy.head], [0], aside)
    const patch = join(copy.path, FILES, copy.patch)
    await at(['apply', '--cached', '--binary', '--whitespace=nowarn', patch], [0], aside)
    const raw = await at(
      ['diff-index', '--cached', '--raw', '-z', '--no-abbrev', '--no-renames', copy.head],
      [0],
      aside,
    )
    await then(at, aside, endedIn(raw))
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

/** `--raw -z`: `:<mode> <mode> <old> <new> <letter>`, then the path. */
function endedIn(raw: string): Ended[] {
  const fields = raw.split('\0')
  const ended: Ended[] = []
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const blob = fields[i]?.split(' ')[3] ?? ''
    ended.push({ path: fields[i + 1] ?? '', blob: /^0*$/.test(blob) ? null : blob })
  }
  return ended
}

/**
 * Whether the base has all of a copy: every commit, by the rule a removal is
 * asked about with, and every file as it was left, at some time since. What was
 * staged and then changed again, and a checkout inside it, are never found
 * there, so such a copy stays.
 */
export async function baseHas(copy: KeptCopy): Promise<boolean> {
  const base = (await resolveBase(copy.root, GIT_MS))?.ref
  if (!base) return false
  const tips = [copy.head, copy.other].filter((one) => one !== null)
  if ((await lackedBy(copy.root, base, tips, { gitMs: GIT_MS })).length > 0) return false
  if (copy.files === 0) return true
  if (copy.patch === null || (await besides(copy)).length > 0) return false
  let has = false
  await withPatch(copy, copy.root, async (at, _aside, ended) => {
    const log = ['log', '--raw', '-z', '--no-abbrev', '--no-renames', '--format=', base]
    const since = await at([...log, '--not', copy.head ?? '', '--'])
    const landed = new Set(endedIn(since).map((one) => `${one.blob} ${one.path}`))
    has = ended.every((one) => landed.has(`${one.blob} ${one.path}`))
  })
  return has
}

/** Delete a copy and the refs that held its commits. */
export async function drop(copy: Pick<KeptCopy, 'root' | 'id' | 'path'>): Promise<void> {
  await rm(copy.path, { recursive: true, force: true })
  for (const which of ['head', 'branch']) {
    const ref = `${REFS}/${copy.id}/${which}`
    const gone = await git(copy.root, ['update-ref', '-d', ref], GIT_MS)
    if (!gone.ok) throw new Error(`git could not delete ${ref}: ${firstLine(gone.stderr)}`)
  }
}

async function keepRef(root: string, ref: string, sha: string): Promise<void> {
  const made = await git(root, ['update-ref', ref, sha, ''], GIT_MS)
  if (!made.ok) throw new Error(`git could not keep its commits: ${firstLine(made.stderr)}`)
}

/** The commit something names, or null where there is none; a failed look throws. */
async function commitAt(dir: string, name: string): Promise<string | null> {
  const ran = await git(dir, ['rev-parse', '--verify', '--quiet', `${name}^{commit}`], GIT_MS)
  if (ran.ok) return ran.stdout.trim()
  // No repository has no commit to lose.
  if (ran.exitCode === 1 || /not a git repository/i.test(ran.stderr)) return null
  throw new Error(`git could not read ${name} in ${dir}: ${firstLine(ran.stderr)}`)
}

async function isIn(root: string, one: string, other: string): Promise<boolean> {
  const ran = await git(root, ['merge-base', '--is-ancestor', one, other], GIT_MS)
  if (ran.ok) return true
  if (ran.exitCode === 1) return false
  throw new Error(`git could not compare the commits kept: ${firstLine(ran.stderr)}`)
}

/** The worktree's own patch among those saved, named as `scratch-save.ts` names a folder's own checkout. */
async function patchOf(saved: string, worktree: string): Promise<string | null> {
  const own = `${basename(worktree)
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .slice(-100)}.patch`
  return (await readdir(saved)).includes(own) ? own : null
}

const firstLine = (text: string): string => text.trim().split('\n')[0] ?? ''
const why = (err: unknown): string => (err instanceof Error ? err.message : String(err))
