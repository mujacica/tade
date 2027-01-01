import { spawn } from 'node:child_process'
import { inJob, located, stopGroup } from '@tade/core'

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

/**
 * What git is told on every call: no prompt, no pager, and only the transports
 * a mirror needs. No prompt is an editor's askpass too, which would wait for
 * somebody until the deadline: empty, it also keeps git from `core.askPass`
 * and `SSH_ASKPASS`.
 */
export const KNOWLEDGE_GIT_ENV: Record<string, string> = {
  GIT_TERMINAL_PROMPT: '0',
  GIT_ASKPASS: '',
  GIT_OPTIONAL_LOCKS: '0',
  GIT_ALLOW_PROTOCOL: 'file:git:http:https:ssh',
  GIT_CONFIG_NOSYSTEM: '1',
  LC_ALL: 'C',
}

/** What git is handed to reach one repository over https: a user and a secret, for one call. */
export interface GitCredential {
  /** The user the secret goes with in Basic auth: `x-access-token` for a GitHub App. */
  user: string
  secret: string
}

/**
 * The environment one fetch or push to `url` is given: the credential as git's
 * own header for that address and nowhere else, and no helper that could
 * answer instead — in the environment, never on the command line, which
 * anybody on the machine can read, and never in a repository's config.
 */
export function credentialEnv(url: string, credential: GitCredential): Record<string, string> {
  const basic = Buffer.from(`${credential.user}:${credential.secret}`, 'utf8').toString('base64')
  return {
    GIT_CONFIG_COUNT: '2',
    // An empty helper clears every helper configured before it: nothing else answers.
    GIT_CONFIG_KEY_0: 'credential.helper',
    GIT_CONFIG_VALUE_0: '',
    GIT_CONFIG_KEY_1: `http.${url}.extraHeader`,
    GIT_CONFIG_VALUE_1: `Authorization: Basic ${basic}`,
  }
}

/** The identity the server commits as: `Tade`, never the person (`recordAuthored`). */
export const BOT_NAME = 'Tade'
export const BOT_EMAIL = 'tade@tade.invalid'

/**
 * Runs git and answers its stdout as bytes. Throws `GitFailed`.
 *
 * `runProgram` (`@tade/core`) answers text, and a blob is bytes, so this is the
 * one place that starts git itself: `spawn` with `detached` (its own process
 * group, as `runProgram` does), from an absolute path, and a deadline that
 * kills the whole group.
 */
export function gitBytes(args: readonly string[], opts: GitOptions = {}): Promise<Buffer> {
  const env = { ...process.env, ...KNOWLEDGE_GIT_ENV, ...opts.env }
  return new Promise((resolve, reject) => {
    const out: Buffer[] = []
    const err: Buffer[] = []
    let size = 0
    let settled = false
    const held = inJob(located('git', env), args)
    const child = spawn(held.file, held.args, {
      cwd: opts.cwd,
      env,
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const finish = (failed: GitFailed | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (failed) reject(failed)
      else resolve(Buffer.concat(out))
    }
    const stop = () => {
      if (child.pid) stopGroup(child.pid)
    }
    const timer = setTimeout(
      () => {
        stop()
        finish(new GitFailed(args, 'ETIMEDOUT', 'git ran out of time and was stopped'))
      },
      opts.timeoutMs ?? 10 * 60_000,
    )
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_OUTPUT) {
        stop()
        finish(new GitFailed(args, 'ENOBUFS', 'git said more than it may'))
        return
      }
      out.push(chunk)
    })
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk))
    // It may end before it has read everything it was given: what it came to is its code.
    child.stdin.on('error', () => {})
    child.on('error', (failed: NodeJS.ErrnoException) =>
      finish(new GitFailed(args, failed.code, failed.message)),
    )
    child.on('close', (code, signal) => {
      if (code === 0) finish(null)
      else
        finish(
          new GitFailed(
            args,
            code ?? signal ?? undefined,
            Buffer.concat(err).toString('utf8') || `git ended on ${signal ?? 'an error'}`,
          ),
        )
    })
    child.stdin.end(opts.input)
  })
}

const MAX_OUTPUT = 256 * 1024 * 1024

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
  if (path === '' || path.startsWith('/') || path.includes('\\') || path.includes('\0'))
    return false
  return path
    .split('/')
    .every((part) => part !== '' && part !== '.' && part !== '..' && part !== '.git')
}
