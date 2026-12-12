import { execFile } from 'node:child_process'

// Git, invoked directly and asynchronously, for the knowledge layer's own
// repositories: the mirrors (`mirror.ts`) and `knowledge.git` (`repo.ts`).
// Nothing here is a wrapper library, and nothing here waits without a deadline.

/** A git call that failed: what was asked, what its exit code was, and what git said. */
export class GitFailed extends Error {
  readonly args: readonly string[]
  readonly code: number | string | undefined
  readonly stderr: string
  constructor(args: readonly string[], code: number | string | undefined, stderr: string) {
    super(`git ${args.slice(0, 3).join(' ')} failed (${code ?? 'no code'}): ${stderr.trim()}`)
    this.name = 'GitFailed'
    this.args = args
    this.code = code
    this.stderr = stderr
  }
}

export interface GitOptions {
  cwd?: string
  env?: Record<string, string>
  input?: string | Buffer
  /** Milliseconds; a fetch of a large repository is the longest thing asked. */
  timeoutMs?: number
}

/** What git is told on every call: no prompt, no pager, and only the transports a mirror needs. */
export const KNOWLEDGE_GIT_ENV: Record<string, string> = {
  GIT_TERMINAL_PROMPT: '0',
  GIT_OPTIONAL_LOCKS: '0',
  GIT_ALLOW_PROTOCOL: 'file:git:http:https:ssh',
  GIT_CONFIG_NOSYSTEM: '1',
  LC_ALL: 'C',
}

/** The identity the server commits as: `Tade`, never the person (`recordAuthored`). */
export const BOT_NAME = 'Tade'
export const BOT_EMAIL = 'tade@tade.invalid'

/** Runs git and answers its stdout as bytes. Throws `GitFailed`. */
export function gitBytes(args: readonly string[], opts: GitOptions = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      [...args],
      {
        cwd: opts.cwd,
        env: { ...process.env, ...KNOWLEDGE_GIT_ENV, ...opts.env },
        encoding: 'buffer',
        maxBuffer: 256 * 1024 * 1024,
        timeout: opts.timeoutMs ?? 10 * 60_000,
      },
      (err, stdout, stderr) => {
        if (err) {
          const code = (err as NodeJS.ErrnoException & { code?: number | string }).code
          reject(new GitFailed(args, code, stderr.toString('utf8') || err.message))
          return
        }
        resolve(stdout)
      },
    )
    if (opts.input !== undefined) child.stdin?.end(opts.input)
    else child.stdin?.end()
  })
}

/** Runs git and answers its stdout as text. */
export async function git(args: readonly string[], opts: GitOptions = {}): Promise<string> {
  return (await gitBytes(args, opts)).toString('utf8')
}

/** Whether a name is a repository's, `owner/name`, in a form that can be a folder and never walks out of one. */
export function isRepoName(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(name)
}

/** Whether a path inside a repository is safe to write: relative, no `..`, no empty parts, no `.git`. */
export function isSafePath(path: string): boolean {
  if (path === '' || path.startsWith('/') || path.includes('\\') || path.includes('\0')) return false
  return path.split('/').every((part) => part !== '' && part !== '.' && part !== '..' && part !== '.git')
}
