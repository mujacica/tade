import { randomBytes } from 'node:crypto'
import { mkdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  BOT_EMAIL,
  BOT_NAME,
  credentialEnv,
  type GitCredential,
  GitFailed,
  git,
  isSafePath,
} from './git.ts'

// `knowledge.git` (design §5.2): the pages, and what sync adds beside them,
// in a git repository the server owns — one commit per regeneration — so they
// can be read and diffed anywhere.
//
// **Bare, and written by plumbing.** A commit is made from a temporary index
// (`hash-object`, `update-index`, `write-tree`, `commit-tree`) and moved onto
// `main` by `update-ref` against the commit it was built on, so there is no
// working tree to be left half-written, two writers cannot both win, and
// nothing here can touch a file a person has open. Commits are `Tade`'s, never
// the person's (`recordAuthored`).

const ZERO = '0'.repeat(40)

export interface Edit {
  path: string
  /** The file's new text, or null to delete it. */
  content: string | null
}

export interface LogEntry {
  sha: string
  authorEmail: string
  authorName: string
  committerEmail: string
  subject: string
}

export interface FileChange {
  path: string
  status: 'A' | 'M' | 'D'
}

export interface PushResult {
  ok: boolean
  /** The remote has commits this does not: fetch, reconcile, and try again. Never answered with a force. */
  rejected: boolean
  said: string
}

/**
 * What `origin` is reached with, asked at each fetch and push so a token that
 * ran out is never used: null where there is nothing to hand git, which then
 * reaches it as this machine would.
 */
export interface RemoteCredentials {
  fetch?: () => Promise<GitCredential | null>
  push?: () => Promise<GitCredential | null>
}

export class KnowledgeRepo {
  readonly dir: string
  private remote: { url: string; credentials: RemoteCredentials } | null = null

  private constructor(dir: string) {
    this.dir = dir
  }

  /** The repository at `dir`, made if it is not there. */
  static async open(dir: string): Promise<KnowledgeRepo> {
    let there = true
    try {
      await stat(join(dir, 'HEAD'))
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
      there = false
    }
    if (!there) {
      await mkdir(dir, { recursive: true })
      await git(['init', '--bare', '--quiet', '-b', 'main', dir])
    }
    return new KnowledgeRepo(dir)
  }

  private run(
    args: readonly string[],
    opts: { env?: Record<string, string>; input?: string } = {},
  ) {
    return git(args, { cwd: this.dir, ...opts })
  }

  /** The commit `main` is at, or null before the first. */
  async head(): Promise<string | null> {
    return this.resolve('refs/heads/main')
  }

  /** What a ref names, or null where it names nothing. */
  async resolve(ref: string): Promise<string | null> {
    try {
      return (await this.run(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])).trim()
    } catch (err) {
      if ((err as { code?: unknown }).code === 1) return null
      throw err
    }
  }

  /** The tree a commit holds. */
  async treeOf(commit: string): Promise<string> {
    return (await this.run(['rev-parse', `${commit}^{tree}`])).trim()
  }

  /** One file at a ref (`main` unless said), or null where it is not there. */
  async read(path: string, ref = 'main'): Promise<string | null> {
    if (!isSafePath(path)) throw new Error(`"${path}" is not a path inside the repository`)
    try {
      return await this.run(['show', `${ref}:${path}`])
    } catch (err) {
      if ((err as { code?: unknown }).code === 128) return null
      throw err
    }
  }

  /** Every file under `prefix` (all, when none) at a ref, with its blob id. */
  async files(ref = 'main', prefix = ''): Promise<Map<string, string>> {
    const out = new Map<string, string>()
    if ((await this.resolve(ref)) === null) return out
    const listed = await this.run(['ls-tree', '-r', '-z', ref, ...(prefix ? ['--', prefix] : [])])
    for (const entry of listed.split('\0')) {
      if (entry === '') continue
      const tab = entry.indexOf('\t')
      const oid = entry.slice(0, tab).split(' ')[2]
      if (oid) out.set(entry.slice(tab + 1), oid)
    }
    return out
  }

  /** The tree a commit holds with `edits` made to it; `base` null starts from nothing. */
  async treeWith(base: string | null, edits: readonly Edit[]): Promise<string> {
    for (const edit of edits) {
      if (!isSafePath(edit.path))
        throw new Error(`"${edit.path}" is not a path inside the repository`)
    }
    const index = join(this.dir, `index.${randomBytes(6).toString('hex')}`)
    const env = { GIT_INDEX_FILE: index }
    try {
      if (base === null) await this.run(['read-tree', '--empty'], { env })
      else await this.run(['read-tree', base], { env })
      const lines: string[] = []
      for (const edit of edits) {
        if (edit.content === null) lines.push(`0 ${ZERO}\t${edit.path}`)
        else {
          const oid = (
            await this.run(['hash-object', '-w', '--stdin'], { input: edit.content })
          ).trim()
          lines.push(`100644 ${oid}\t${edit.path}`)
        }
      }
      if (lines.length > 0)
        await this.run(['update-index', '--index-info'], { env, input: `${lines.join('\n')}\n` })
      return (await this.run(['write-tree'], { env })).trim()
    } finally {
      await rm(index, { force: true })
    }
  }

  /** A commit of `tree` on `parents`, as `Tade`. Not on any branch until `advance`. */
  async commitTree(
    tree: string,
    parents: readonly string[],
    message: string,
    now: number,
  ): Promise<string> {
    const when = `@${Math.floor(now / 1000)} +0000`
    const env = {
      GIT_AUTHOR_NAME: BOT_NAME,
      GIT_AUTHOR_EMAIL: BOT_EMAIL,
      GIT_COMMITTER_NAME: BOT_NAME,
      GIT_COMMITTER_EMAIL: BOT_EMAIL,
      GIT_AUTHOR_DATE: when,
      GIT_COMMITTER_DATE: when,
    }
    const args = ['commit-tree', tree, ...parents.flatMap((p) => ['-p', p]), '-m', message]
    return (await this.run(args, { env })).trim()
  }

  /** Moves `main` to `commit`, only if it is still at `from` (null: still nothing). Throws if another writer moved it. */
  async advance(commit: string, from: string | null): Promise<void> {
    await this.run(['update-ref', 'refs/heads/main', commit, from ?? ZERO])
  }

  /** One commit of `edits` on `main`, or null where they change nothing. */
  async commit(edits: readonly Edit[], message: string, now: number): Promise<string | null> {
    const head = await this.head()
    const tree = await this.treeWith(head, edits)
    if (head !== null) {
      const before = (await this.run(['rev-parse', `${head}^{tree}`])).trim()
      if (before === tree) return null
    } else if (edits.every((edit) => edit.content === null)) return null
    const sha = await this.commitTree(tree, head === null ? [] : [head], message, now)
    await this.advance(sha, head)
    return sha
  }

  /** The commits that touched a path (or any), newest first. */
  async log(path?: string, limit = 50, ref = 'main'): Promise<LogEntry[]> {
    if ((await this.resolve(ref)) === null) return []
    const out = await this.run([
      'log',
      `-n${limit}`,
      '--format=%H%x00%ae%x00%an%x00%ce%x00%s%x1e',
      ref,
      ...(path ? ['--', path] : []),
    ])
    return parseLog(out)
  }

  // ---- the remote ----------------------------------------------------------

  /**
   * Points `origin` at `url`, reached with `credentials` where they hand git
   * something; a url that begins with `-` is refused, as git would take it
   * for an option.
   */
  async setRemote(url: string, credentials: RemoteCredentials = {}): Promise<void> {
    if (url.startsWith('-') || url.trim() === '')
      throw new Error(`"${url}" is not a url git can use`)
    const has = (await this.run(['remote'])).split('\n').includes('origin')
    await this.run(['remote', has ? 'set-url' : 'add', 'origin', url])
    this.remote = { url, credentials }
  }

  /** The environment one fetch or push to `origin` is given. */
  private async reach(way: keyof RemoteCredentials): Promise<Record<string, string>> {
    const credential = (await this.remote?.credentials[way]?.()) ?? null
    return this.remote && credential ? credentialEnv(this.remote.url, credential) : {}
  }

  /** Fetches `origin` into `refs/remotes/origin/*`, pruned. */
  async fetchRemote(): Promise<void> {
    await this.run(
      ['fetch', '--prune', '--quiet', 'origin', '+refs/heads/*:refs/remotes/origin/*'],
      { env: await this.reach('fetch') },
    )
  }

  /** `origin`'s branches as last fetched. */
  async remoteHeads(): Promise<Map<string, string>> {
    const out = await this.run([
      'for-each-ref',
      '--format=%(refname:strip=3) %(objectname)',
      'refs/remotes/origin',
    ])
    const heads = new Map<string, string>()
    for (const line of out.split('\n')) {
      const [name, sha] = line.split(' ')
      if (name && sha && name !== 'HEAD') heads.set(name, sha)
    }
    return heads
  }

  /**
   * Pushes `commit` to `origin`'s `branch`, as a fast-forward and nothing
   * else: **there is no force here.** A rejection is an answer (`rejected`),
   * for the caller to fetch and reconcile; any other failure throws.
   */
  async push(commit: string, branch: string): Promise<PushResult> {
    try {
      await this.run(['push', '--quiet', 'origin', `${commit}:refs/heads/${branch}`], {
        env: await this.reach('push'),
      })
      return { ok: true, rejected: false, said: '' }
    } catch (err) {
      if (
        err instanceof GitFailed &&
        /rejected|non-fast-forward|fetch first|stale info/i.test(err.stderr)
      ) {
        return { ok: false, rejected: true, said: err.stderr.trim() }
      }
      throw err
    }
  }

  /** The commits in `range` (`base..tip`, or all of `tip`) that are not merges, oldest first. */
  async commitsIn(base: string | null, tip: string): Promise<LogEntry[]> {
    const out = await this.run([
      'log',
      '--reverse',
      '--no-merges',
      '--format=%H%x00%ae%x00%an%x00%ce%x00%s%x1e',
      base === null ? tip : `${base}..${tip}`,
    ])
    return parseLog(out)
  }

  /** The files a commit changed against its first parent (against nothing, for the first commit). */
  async changesOf(sha: string): Promise<FileChange[]> {
    const out = await this.run([
      'diff-tree',
      '-r',
      '-z',
      '--root',
      '--no-commit-id',
      '--no-renames',
      '--name-status',
      sha,
    ])
    const parts = out.split('\0').filter((part) => part !== '')
    const changes: FileChange[] = []
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const status = parts[i]
      const path = parts[i + 1] as string
      changes.push({ path, status: status === 'A' ? 'A' : status === 'D' ? 'D' : 'M' })
    }
    return changes
  }

  /** Whether `ancestor` is reachable from `tip`. */
  async isAncestor(ancestor: string, tip: string): Promise<boolean> {
    try {
      await this.run(['merge-base', '--is-ancestor', ancestor, tip])
      return true
    } catch (err) {
      if ((err as { code?: unknown }).code === 1) return false
      throw err
    }
  }

  /** The commit both have, or null. */
  async mergeBase(a: string, b: string): Promise<string | null> {
    try {
      return (await this.run(['merge-base', a, b])).trim()
    } catch (err) {
      if ((err as { code?: unknown }).code === 1) return null
      throw err
    }
  }
}

function parseLog(out: string): LogEntry[] {
  const entries: LogEntry[] = []
  for (const record of out.split('\x1e')) {
    const text = record.replace(/^\n/, '')
    if (text === '') continue
    const [sha, authorEmail, authorName, committerEmail, subject] = text.split('\0')
    if (sha) {
      entries.push({
        sha,
        authorEmail: authorEmail ?? '',
        authorName: authorName ?? '',
        committerEmail: committerEmail ?? '',
        subject: subject ?? '',
      })
    }
  }
  return entries
}
