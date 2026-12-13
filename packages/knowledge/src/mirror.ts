import { mkdir, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { credentialEnv, type GitCredential, git, gitBytes, isRepoName } from './git.ts'

// A bare git mirror of a repository the server can read (design §5.2): the
// code itself, always current, and the only copy the knowledge layer reads —
// never a checkout, so nothing here runs a repository's own hooks or builds,
// and an agent's worktree is never what an answer was read from.
//
// Fetched on each push webhook and every ten minutes (`FetchSchedule`). A
// mirror that could not be fetched is **not** one that has nothing new: the
// fetch throws, the caller says why, and what was mirrored last is still what
// is read.

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw err
  }
}

export interface TreeFile {
  path: string
  oid: string
  bytes: number
}

export interface TreeChange {
  added: string[]
  modified: string[]
  deleted: string[]
}

export class Mirror {
  /** `owner/name`. */
  readonly repo: string
  readonly dir: string
  /** What its clone and fetch are given to reach a private repository; empty for none. */
  private readonly env: Record<string, string>

  private constructor(repo: string, dir: string, env: Record<string, string> = {}) {
    this.repo = repo
    this.dir = dir
    this.env = env
  }

  /** Where a repository's mirror lives under `root`: `<root>/<owner>/<name>.git`. */
  static pathOf(root: string, repo: string): string {
    if (!isRepoName(repo)) throw new Error(`"${repo}" is not a repository name (owner/name)`)
    return join(root, `${repo}.git`)
  }

  /**
   * The mirror of `repo` from `url`, made if it is not there, and its address
   * brought up to date if it is. A url that begins with `-` is refused: git
   * would read it as an option. `credential`, where there is one, is what
   * its clone and fetch reach `url` with — the forge's, never whatever this
   * machine's git would answer with.
   */
  static async ensure(
    root: string,
    repo: string,
    url: string,
    credential: GitCredential | null = null,
  ): Promise<Mirror> {
    if (url.startsWith('-') || url.trim() === '')
      throw new Error(`"${url}" is not a url git can clone`)
    const dir = Mirror.pathOf(root, repo)
    const env = credential ? credentialEnv(url, credential) : {}
    if (!(await exists(join(dir, 'HEAD')))) {
      await mkdir(dirname(dir), { recursive: true })
      await git(['clone', '--mirror', '--quiet', '--', url, dir], { env })
    } else {
      const current = (await git(['config', '--get', 'remote.origin.url'], { cwd: dir })).trim()
      if (current !== url) await git(['remote', 'set-url', 'origin', url], { cwd: dir })
    }
    return new Mirror(repo, dir, env)
  }

  /** An existing mirror, without touching the network. */
  static open(root: string, repo: string): Mirror {
    return new Mirror(repo, Mirror.pathOf(root, repo))
  }

  /** Fetches, pruning what the remote dropped. Answers the default branch's commit before and after. */
  async fetch(): Promise<{ before: string | null; after: string }> {
    const before = await this.head()
    await git(['fetch', '--prune', '--quiet', 'origin'], { cwd: this.dir, env: this.env })
    return { before, after: (await this.head()) ?? '' }
  }

  /** The commit the default branch is at, or null for a repository with no commits. */
  async head(): Promise<string | null> {
    try {
      return (
        await git(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { cwd: this.dir })
      ).trim()
    } catch (err) {
      // `--verify --quiet` exits 1 and says nothing for a ref that is not there:
      // an empty repository, which is an answer, not a failure of the look.
      if ((err as { code?: unknown }).code === 1) return null
      throw err
    }
  }

  /** Every file in the tree at `sha`, a submodule or a symlink not among them. */
  async files(sha: string): Promise<TreeFile[]> {
    const out = await git(['ls-tree', '-r', '-z', '--long', sha], { cwd: this.dir })
    const files: TreeFile[] = []
    for (const entry of out.split('\0')) {
      if (entry === '') continue
      const tab = entry.indexOf('\t')
      const [mode, type, oid, size] = entry.slice(0, tab).split(/\s+/)
      if (type !== 'blob' || mode === '120000' || oid === undefined) continue
      files.push({ path: entry.slice(tab + 1), oid, bytes: Number(size) || 0 })
    }
    return files
  }

  /** What changed in the files between two commits. */
  async diff(from: string, to: string): Promise<TreeChange> {
    const out = await git(['diff-tree', '-r', '-z', '--no-renames', '--name-status', from, to], {
      cwd: this.dir,
    })
    const parts = out.split('\0')
    const change: TreeChange = { added: [], modified: [], deleted: [] }
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const status = parts[i]
      const path = parts[i + 1] as string
      if (status === 'A') change.added.push(path)
      else if (status === 'D') change.deleted.push(path)
      else change.modified.push(path)
    }
    return change
  }

  /** One file at a commit, or null where it is not there. */
  async show(sha: string, path: string): Promise<string | null> {
    try {
      return await git(['show', `${sha}:${path}`], { cwd: this.dir })
    } catch (err) {
      if ((err as { code?: unknown }).code === 128) return null
      throw err
    }
  }

  /** The contents of many blobs by id, in one process. A blob that is not there is absent from the answer. */
  async blobs(oids: readonly string[]): Promise<Map<string, Buffer>> {
    const found = new Map<string, Buffer>()
    if (oids.length === 0) return found
    const out = await gitBytes(['cat-file', '--batch'], {
      cwd: this.dir,
      input: `${oids.join('\n')}\n`,
    })
    let at = 0
    while (at < out.length) {
      const eol = out.indexOf(0x0a, at)
      if (eol < 0) break
      const [oid, type, size] = out.toString('utf8', at, eol).split(' ')
      if (type === 'missing' || size === undefined || oid === undefined) {
        at = eol + 1
        continue
      }
      const start = eol + 1
      const end = start + Number(size)
      found.set(oid, out.subarray(start, end))
      at = end + 1
    }
    return found
  }
}

/** A mirror is fetched this often even when no webhook said so (design §5.2). */
export const MIRROR_EVERY_MS = 10 * 60_000

/**
 * When each mirror is next due: a push webhook makes one due at once, and
 * every one is due again ten minutes after its last fetch. Pure: it takes
 * `now`, and holds only what it is told.
 */
export class FetchSchedule {
  private readonly last = new Map<string, number>()
  private readonly pushed = new Set<string>()
  private readonly every: number

  constructor(every = MIRROR_EVERY_MS) {
    this.every = every
  }

  /** A push webhook arrived for `repo`. */
  push(repo: string): void {
    this.pushed.add(repo)
  }

  /** `repo` was fetched at `at`. */
  fetched(repo: string, at: number): void {
    this.last.set(repo, at)
    this.pushed.delete(repo)
  }

  /** The repositories, of those named, that are due. */
  due(repos: readonly string[], now: number): string[] {
    return repos.filter((repo) => {
      if (this.pushed.has(repo)) return true
      const at = this.last.get(repo)
      return at === undefined || now - at >= this.every
    })
  }
}
