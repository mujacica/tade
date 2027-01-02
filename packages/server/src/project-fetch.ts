import { lstat, mkdir, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { CHATS, HERE } from '@tade/core/chat'
import { expandHome } from '@tade/core/home'
import { runProgram } from '@tade/core/run'
import type { AppRepositories, AppRepository, Forge } from '@tade/forges-core'
import { credentialEnv, type GitCredential, KNOWLEDGE_GIT_ENV } from '@tade/knowledge/git'
import { ATTACHED } from '@tade/workbench/attached'
import { repoDir } from './home.ts'

// A project for the server out of what its GitHub App was given: the list a
// person chooses from, and the one they chose fetched into `repos/` and opened
// by the owner's Tade (Setup's project step).
//
// **Only what the App was given is ever fetched.** The name is checked for its
// shape first, then looked for in the App's own list, and git is handed the
// address that list gave: nothing a request said reaches git or a path.
//
// **The credential is in git's environment for that one clone** (`credentialEnv`),
// so it is never in the remote, on a command line, or in the repository's
// config; and what git said is scrubbed of it before anybody reads it.
//
// **Made beside and renamed**: a clone is made in `repos/.fetching/`, so what
// is in `repos/` is whole. One the server stopped in the middle of is cleared
// at the next start and said as failed (`recover`).

/** What opens a folder as a project: the owner's Tade (`Projects.openAt`). */
export type OpenProject = (req: {
  path: string
  name?: string
  create: boolean
  by: string
}) => Promise<string>

/** One repository on its way, as the page reads it. */
export interface Fetching {
  repo: string
  /** What the project is called here. */
  name: string
  state: 'fetching' | 'failed' | 'open'
  /** Why it failed, in a sentence. */
  why: string | null
  /** What git said of it, without the credential. */
  details: string | null
  /** The name is used here already: another one is what gets further. */
  taken: boolean
}

/** A press refused, in words; `taken` where another name would do. */
export class ProjectRefused extends Error {
  readonly taken: boolean
  constructor(message: string, taken = false) {
    super(message)
    this.name = 'ProjectRefused'
    this.taken = taken
  }
}

export interface ProjectFetchesOptions {
  home: string
  /** The forge, handed the App kept now; null where there is none. */
  forge: () => Promise<Forge | null>
  /** The projects there are, by name, with where each is. */
  projects: () => Promise<Readonly<Record<string, { root?: string }>>>
  /** What opens one, or null while the owner's Tade is not running. */
  opener: () => OpenProject | null
  clock: () => number
  /** How long one clone may take. */
  cloneMs?: number
}

/** A large repository over a slow line; a stalled one is ended sooner, by git (`STALLED`). */
const CLONE_MS = 60 * 60_000
const LIST_MS = 30_000
const LIST_KEPT_MS = 60_000
/** How many repositories one answer carries: past it, a person searches. */
const SHOWN = 50

/** Five minutes at next to nothing is a connection that died: git ends it and says so. */
const STALLED = { GIT_HTTP_LOW_SPEED_LIMIT: '100', GIT_HTTP_LOW_SPEED_TIME: '300' }

/** Whether this is a repository's name, `owner/name`, and cannot be read as anything else. Pure. */
export function isRepository(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/.test(name)
}

/** What a repository's project is called where nobody said: its own name, as a project may be called. Pure. */
export function projectNameOf(repo: string): string {
  return (repo.split('/')[1] ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 80)
    .replace(/^-+|-+$/g, '')
}

/** Those whose name has every word typed, and how many there are. Pure. */
export function searchRepositories(
  all: readonly AppRepository[],
  find: string,
): { shown: AppRepository[]; of: number } {
  const wanted = find.toLowerCase().split(/\s+/).filter(Boolean)
  const found = all.filter((one) => wanted.every((word) => one.repo.toLowerCase().includes(word)))
  return { shown: found.slice(0, SHOWN), of: found.length }
}

/** Why a clone failed, in a sentence a person can act on. Pure. */
export function cloneFailed(said: string, timedOut: boolean): string {
  if (timedOut) return 'It took too long and was stopped.'
  if (/no git on this machine/.test(said)) return 'There is no git on this server.'
  if (/No space left|Disk quota/i.test(said)) return 'There is no room left on the server’s disk.'
  if (/Authentication failed|could not read Username|error: 40[13]|not found/i.test(said))
    return 'GitHub refused it. Check that the GitHub App may still read it.'
  if (
    /resolve host|Failed to connect|timed out|early EOF|RPC failed|too slow|hung up|reset/i.test(
      said,
    )
  )
    return 'The connection to GitHub dropped.'
  return 'Git stopped before it was finished.'
}

/** Text without the credential, in either form git could say it. Pure. */
export function withoutCredential(text: string, credential: GitCredential | null): string {
  if (!credential || credential.secret === '') return text
  const basic = Buffer.from(`${credential.user}:${credential.secret}`, 'utf8').toString('base64')
  return text.replaceAll(credential.secret, '…').replaceAll(basic, '…')
}

const wordsOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

export class ProjectFetches {
  private readonly opts: ProjectFetchesOptions
  /** Each repository asked for since the server started, by its name in lower case. */
  private readonly asked = new Map<string, Fetching>()
  private listed: { at: number; all: AppRepositories } | null = null
  /** What an earlier run left half made, cleared before anything new is fetched. */
  private readonly recovered: Promise<void>
  /** Why that could not be cleared: every fetch is refused with it, and it ends nothing else. */
  private uncleared: Error | null = null

  constructor(opts: ProjectFetchesOptions) {
    this.opts = opts
    this.recovered = this.recover().catch((cause: unknown) => {
      this.uncleared = new Error(
        `What an earlier fetch left on this server could not be cleared: ${wordsOf(cause)}`,
        { cause },
      )
    })
  }

  private get making(): string {
    return join(this.opts.home, 'repos', '.fetching')
  }

  /** What was being fetched when the server last stopped: taken away, and said as failed. */
  private async recover(): Promise<void> {
    const left = await readdir(this.making).catch((cause: NodeJS.ErrnoException) => {
      if (cause.code === 'ENOENT') return [] as string[]
      throw cause
    })
    for (const one of left) {
      const repo = one.replace('%2F', '/')
      if (isRepository(repo))
        this.asked.set(repo.toLowerCase(), {
          repo,
          name: projectNameOf(repo),
          state: 'failed',
          why: 'The server restarted before it was finished.',
          details: null,
          taken: false,
        })
    }
    if (left.length > 0) await rm(this.making, { recursive: true, force: true })
  }

  /** What is on its way and what came of it, newest first. */
  async now(): Promise<Fetching[]> {
    await this.recovered
    return [...this.asked.values()].reverse()
  }

  /** What the App may read that has every word of `find` in its name. */
  async repositories(find: string): Promise<{
    shown: Array<Pick<AppRepository, 'repo' | 'private' | 'kilobytes'>>
    of: number
    complete: boolean
  }> {
    const all = await this.list()
    const { shown, of } = searchRepositories(all.repositories, find)
    return {
      shown: shown.map(({ repo, private: closed, kilobytes }) => ({
        repo,
        private: closed,
        kilobytes,
      })),
      of,
      complete: all.complete,
    }
  }

  /** Let the list go, so the next look asks GitHub: somebody gave the App more. */
  again(): void {
    this.listed = null
  }

  private async list(): Promise<AppRepositories> {
    if (this.listed && this.opts.clock() - this.listed.at < LIST_KEPT_MS) return this.listed.all
    const forge = await this.opts.forge()
    if (forge === null || !forge.capabilities.apps)
      throw new ProjectRefused('GitHub is not connected to this server yet.')
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('GitHub did not answer in time')), LIST_MS)
    })
    try {
      const all = await Promise.race([forge.appRepositories(), late])
      this.listed = { at: this.opts.clock(), all }
      return all
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * Fetch one the App was given and open it. Answers once it is on its way;
   * what comes of it is in `now`. Throws `ProjectRefused` where it may not start.
   */
  async fetch(repo: string, named: string | null, user: string): Promise<Fetching> {
    await this.recovered
    if (this.uncleared !== null) throw this.uncleared
    if (!isRepository(repo)) throw new ProjectRefused('That is not the name of a repository.')
    const key = repo.toLowerCase()
    const under = this.asked.get(key)
    if (under?.state === 'fetching') return under
    const name = named ?? projectNameOf(repo)
    const one: Fetching = {
      repo,
      name,
      state: 'fetching',
      why: null,
      details: null,
      taken: false,
    }
    // Held from here, so two presses at once are one clone and one name.
    if ([...this.asked.values()].some((each) => each.state === 'fetching' && each.name === name))
      throw new ProjectRefused(`Another repository is being fetched as ${name}.`, true)
    this.asked.set(key, one)
    try {
      if (this.opts.opener() === null)
        throw new ProjectRefused('Your Tade on this server is not running yet.')
      await this.free(name)
      const found = (await this.list()).repositories.find((each) => each.repo.toLowerCase() === key)
      if (!found) throw new ProjectRefused('The GitHub App was not given that repository.')
      one.repo = found.repo
      void this.carry(one, found, user)
      return one
    } catch (cause) {
      // Refused before anything began: whatever was said of it before stands again.
      if (under) this.asked.set(key, under)
      else this.asked.delete(key)
      throw cause
    }
  }

  /** A new, empty project by this name. */
  async empty(name: string, user: string): Promise<string> {
    await this.free(name)
    return this.open(repoDir(this.opts.home, name), name, true, user)
  }

  /** Whether a project may be made by this name: nothing is called it, and nothing is in its place. */
  private async free(name: string): Promise<void> {
    if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(name))
      throw new ProjectRefused('A name is small letters, digits and dashes.', true)
    // Tade's own (`openAt`): refused before a clone is made for nothing.
    if (name === HERE || name === CHATS || name === ATTACHED)
      throw new ProjectRefused(`${name} is a name Tade keeps for itself.`, true)
    if (Object.hasOwn(await this.opts.projects(), name))
      throw new ProjectRefused(`There is already a project called ${name}.`, true)
    if (await isThere(repoDir(this.opts.home, name)))
      throw new ProjectRefused(`There is already a folder called ${name} on this server.`, true)
  }

  private async carry(one: Fetching, found: AppRepository, user: string): Promise<void> {
    const making = join(this.making, found.repo.replace('/', '%2F'))
    const dir = repoDir(this.opts.home, one.name)
    const failed = (why: string, details: string | null, taken = false) => {
      one.state = 'failed'
      one.why = why
      one.details = details
      one.taken = taken
    }
    let credential: GitCredential | null = null
    try {
      const forge = await this.opts.forge()
      credential = (await forge?.appFetch(found.repo)) ?? null
      if (credential === null)
        return failed('GitHub refused it. Check that the GitHub App may still read it.', null)
      await mkdir(this.making, { recursive: true, mode: 0o700 })
      const ran = await runProgram('git', ['clone', '--quiet', '--', found.url, making], {
        env: {
          ...process.env,
          ...KNOWLEDGE_GIT_ENV,
          ...STALLED,
          ...credentialEnv(found.url, credential),
        },
        timeoutMs: this.opts.cloneMs ?? CLONE_MS,
      })
      if (ran.code !== 0 || ran.timedOut) {
        const said = withoutCredential(ran.stderr, credential)
          .trim()
          .split('\n')
          .slice(-4)
          .join('\n')
        return failed(cloneFailed(ran.stderr, ran.timedOut), said || null)
      }
      // A folder that turned up while it was fetched is somebody's: never written over.
      if (await isThere(dir))
        return failed(`There is already a folder called ${one.name} on this server.`, null, true)
      await rename(making, dir)
      await this.open(dir, one.name, false, user)
      one.state = 'open'
    } catch (cause) {
      failed(
        'It could not be opened on this server.',
        withoutCredential(wordsOf(cause), credential) || null,
      )
    } finally {
      await rm(making, { recursive: true, force: true }).catch((cause: unknown) => {
        one.details = [one.details, `What was begun could not be removed: ${wordsOf(cause)}`]
          .filter(Boolean)
          .join('\n')
      })
    }
  }

  /**
   * Open a folder this made a moment ago. Where it would not open, the folder
   * goes too, so trying again finds nothing in the way — unless the project was
   * written down before whatever went wrong, which is one that is open.
   */
  private async open(dir: string, name: string, create: boolean, user: string): Promise<string> {
    const open = this.opts.opener()
    try {
      if (open === null) throw new ProjectRefused('Your Tade on this server is not running yet.')
      return await open({ path: dir, name, create, by: `desk ${user}` })
    } catch (cause) {
      const held = await this.opts.projects().catch((also: unknown) => {
        throw new Error(
          `${wordsOf(cause)}; whether the project was written down could not be read either: ${wordsOf(also)}`,
          { cause },
        )
      })
      const root = held[name]?.root
      if (root !== undefined && expandHome(root) === dir) return `${name} is open.`
      await rm(dir, { recursive: true, force: true }).catch((also: unknown) => {
        throw new Error(
          `${wordsOf(cause)}; its folder could not be removed either: ${wordsOf(also)}`,
          { cause },
        )
      })
      throw cause
    }
  }
}

/** Whether anything at all is at a path, a link to nowhere included. */
async function isThere(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw cause
  }
}
