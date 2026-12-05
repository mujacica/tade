import { readdir, readFile, stat } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { type BaseRef, listWorktrees, resolveBase, type WorktreeEntry } from './git.ts'

// What lets a poll skip a project's own git questions while nothing they
// answer has moved: `git worktree list`, `symbolic-ref` of the remote's HEAD
// and one to five `rev-parse`s for the base. They were asked every beat with
// no gate at all — 87 of the 107 git programs one idle minute of a window
// started on 4 Dec 2026 — for an answer that is a function of a handful of
// files git writes by rename:
//
// - the checkout's `HEAD`, and `packed-refs`, where a fetch or a `pack-refs`
//   puts every ref;
// - the loose ref of every name the base could be (`main`, `master`, the
//   remote's HEAD and what it names), which is what a commit on the base moves;
// - `worktrees/`, a folder made or taken away with each worktree, and each
//   one's own `HEAD` and `gitdir`, which a switch of branch and a move rewrite;
// - each worktree's folder, whose going is what `prunable` says;
// - `reftable/tables.list`, for a repository that keeps its refs that way.
//
// A stat of each is a signature, and an answer is handed back while the
// signature reads exactly as it did when the answer was had — the same rule as
// `gate.ts`, asked of the project rather than of a worktree. What a stat
// cannot see (an object store something rewrote under the same names) is
// bounded by `PROJECT_MS`. A question git could not answer is never held: it
// is asked again next beat, and says what is wrong again.

/** How long a project's answer stands when nothing a stat sees has moved. */
export const PROJECT_MS = 60_000

/** A project's own git answers: its worktrees, and the base its tasks merge into. */
export interface ProjectLook {
  list: WorktreeEntry[] | { error: string }
  base: BaseRef | null
}

interface Held {
  seen: string
  at: number
  look: ProjectLook
  /** What the files to stat were worked out from: the base's names, and each worktree's folder. */
  names: string[]
  paths: string[]
}

export interface ProjectGate {
  look(root: string, now: number): Promise<ProjectLook>
}

/** Where a checkout keeps its `HEAD`, and where its refs and worktrees are: read once, as `gate.ts` does. */
interface Dirs {
  git: string
  common: string
}

async function dirsOf(root: string): Promise<Dirs | null> {
  try {
    const dot = join(root, '.git')
    const s = await stat(dot)
    if (s.isDirectory()) return { git: dot, common: dot }
    const found = /^gitdir:\s*(.+)$/m.exec(await readFile(dot, 'utf8'))
    if (!found) return null
    const raw = found[1]!.trim()
    const git = isAbsolute(raw) ? raw : resolve(root, raw)
    // A worktree's own folder names its repository's; a main checkout's has no such file.
    const common = (
      await readFile(join(git, 'commondir'), 'utf8').catch((err: unknown) => {
        if (missing(err)) return ''
        throw err
      })
    ).trim()
    return { git, common: common === '' ? git : isAbsolute(common) ? common : resolve(git, common) }
  } catch (err) {
    // Not a checkout this can read: nothing is held, and git, asked, says why.
    if (missing(err)) return null
    throw err
  }
}

/** A path that is not there, or not ours to read: for git to say what is wrong with. */
function missing(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException).code
  return code === 'ENOENT' || code === 'ENOTDIR' || code === 'EACCES'
}

/** The loose ref each name the base could be would be kept in. */
function refFiles(common: string, names: readonly string[]): string[] {
  return names.map((name) =>
    name.startsWith('origin/')
      ? join(common, 'refs', 'remotes', name)
      : join(common, 'refs', 'heads', name),
  )
}

/** The names `resolveBase` tries, and those the remote's HEAD adds. */
function namesOf(base: BaseRef | null): string[] {
  const names = ['main', 'master', 'origin/main', 'origin/master']
  if (base && !names.includes(base.ref)) {
    const plain = base.ref.replace(/^origin\//, '')
    names.push(plain, `origin/${plain}`)
  }
  return names
}

/**
 * One path's marks, as `gate.ts` takes them: inode, size and both times to
 * the nanosecond, because git writes these by rename. A path that is not
 * there is a mark of its own.
 */
async function marks(path: string): Promise<string> {
  try {
    const s = await stat(path, { bigint: true })
    return `${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`
  } catch (err) {
    // Why it would not stat is its mark: a path that came back reads differently.
    return `!${(err as NodeJS.ErrnoException).code ?? String(err)}`
  }
}

async function seenOf(
  dirs: Dirs,
  names: readonly string[],
  paths: readonly string[],
): Promise<string> {
  const linked = join(dirs.common, 'worktrees')
  // A repository that never had a linked worktree has no folder for them.
  const each = await readdir(linked).catch((err: unknown) => {
    if (missing(err)) return [] as string[]
    throw err
  })
  const files = [
    join(dirs.git, 'HEAD'),
    join(dirs.common, 'packed-refs'),
    join(dirs.common, 'refs', 'remotes', 'origin', 'HEAD'),
    join(dirs.common, 'reftable', 'tables.list'),
    linked,
    ...each.sort().flatMap((one) => [join(linked, one, 'HEAD'), join(linked, one, 'gitdir')]),
    ...refFiles(dirs.common, names),
    ...paths,
  ]
  return (await Promise.all(files.map(marks))).join('|')
}

/** The look with nothing held: both questions asked, as a one-shot `tade status` asks them. */
export async function askProject(root: string): Promise<ProjectLook> {
  const list = await listWorktrees(root)
  if ('error' in list) return { list, base: null }
  return { list, base: await resolveBase(root) }
}

/** A gate of its own, held by whoever polls (`Held`, beside the worktree gate). */
export function newProjectGate(opts: { holdMs?: number } = {}): ProjectGate {
  const holdMs = opts.holdMs ?? PROJECT_MS
  const held = new Map<string, Held>()
  const dirs = new Map<string, Dirs>()
  return {
    async look(root, now) {
      const known = dirs.get(root) ?? (await dirsOf(root))
      if (known === null) return askProject(root)
      dirs.set(root, known)
      const was = held.get(root)
      const names = was?.names ?? namesOf(null)
      const paths = was?.paths ?? []
      // Taken before asking, so whatever moves while git answers moves the
      // signature away from the answer and is asked about next beat.
      const seen = await seenOf(known, names, paths)
      if (was && was.seen === seen && now - was.at < holdMs && now >= was.at) return was.look
      const look = await askProject(root)
      if ('error' in look.list) {
        held.delete(root)
        return look
      }
      held.set(root, {
        seen,
        at: now,
        look,
        names: namesOf(look.base),
        paths: look.list.map((one) => one.path).sort(),
      })
      return look
    },
  }
}
