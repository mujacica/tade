import { createReadStream } from 'node:fs'
import { lstat, mkdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { bytesSaid, isInside, type RunResult, runProgram, slashed, stringEnv } from '@tade/core'
import { ifMissing } from '@tade/harnesses-core'

// Saving what is unfinished in a folder about to be deleted, as patches.
//
// Every git checkout in it is looked at, and three things in each are work that
// would go with it: what is not committed (staged, changed and untracked, one
// patch against HEAD), what is staged and then changed again (the staged half,
// its own patch), and the commits nothing outside the folder can reach. A
// patch of the first kind is put back onto HEAD and compared before it counts
// as saved, because what comes next cannot be undone.
//
// **Not being able to tell is a throw, and a throw keeps the folder.** A
// checkout git will not read, a repository whose worktree is elsewhere, more
// than `MOST_BYTES` of it: none of those is ever read as "nothing to save".
//
// Git is run in what an agent left, so nothing the checkout configures is run
// with it: no hooks, no filter, no external diff, no file watcher. Nothing in
// the checkout is written to either: the index and the objects this makes are
// in a folder of this run's own.

/** The most patches of one folder may come to. Past it the folder is kept: that is no longer a patch. */
export const MOST_BYTES = 256 * 1024 * 1024
/** How long one git command may take. */
const GIT_MS = 120_000
/** Looking through the folder for checkouts. */
const FIND_MS = 180_000

export interface Saved {
  /** Where the patches are, or null where nothing was unfinished. */
  at: string | null
  /** How many checkouts had something unfinished. */
  checkouts: number
  /** The patches' size. */
  bytes: number
}

export interface SaveAsk {
  /** The folder about to go, by its real path. */
  folder: string
  /** Where the patches go; `-2` and so on where that is taken. Made only when there is one. */
  to: string
  /** The project's checkout: commits it can reach are safe there. Null where there is none. */
  root: string | null
  signal: AbortSignal
  /** For tests: `MOST_BYTES`. */
  most?: number
}

/** A repository found in the folder: a checkout, or a bare one, which only has commits to lose. */
interface Found {
  path: string
  bare: boolean
}

export async function saveUnfinished(ask: SaveAsk): Promise<Saved> {
  const found = await repositoriesIn(ask.folder, ask.signal)
  if (found.length === 0) return { at: null, checkouts: 0, bytes: 0 }
  const saving = new Saving(ask, found)
  try {
    for (const one of found) await saving.save(one)
    return await saving.done()
  } catch (err) {
    // Half of it saved is the folder kept, where all of it still is.
    let more = ''
    await saving.undo().catch((problem) => {
      more = `; what was saved of it is still there: ${String(problem)}`
    })
    if (more) throw new Error(`${err instanceof Error ? err.message : String(err)}${more}`)
    throw err
  } finally {
    await saving.tidy()
  }
}

/** Every checkout and bare repository in a folder, never following a link. */
async function repositoriesIn(folder: string, signal: AbortSignal): Promise<Found[]> {
  const args = ['-P', folder, '(', '-name', '.git', '-print0', '-prune', ')']
  // A bare repository has no `.git`: what it has is `HEAD`, `refs` and `objects` side by side.
  const ran = await runProgram(
    'find',
    [...args, '-o', '(', '-type', 'd', '-name', 'objects', '-print0', ')'],
    { timeoutMs: FIND_MS, signal, env: { ...stringEnv(process.env), LC_ALL: 'C' } },
  )
  if (ran.code !== 0) throw new Error(`it could not be looked through: ${said(ran)}`)
  const found: Found[] = []
  for (const path of ran.stdout.split('\0').filter(Boolean)) {
    if (basename(path) === '.git') found.push({ path: dirname(path), bare: false })
    else if (await isBare(dirname(path))) found.push({ path: dirname(path), bare: true })
  }
  return found
}

async function isBare(dir: string): Promise<boolean> {
  const there = async (name: string) =>
    (await lstat(join(dir, name)).catch(ifMissing(null))) !== null
  return (await there('HEAD')) && (await there('refs'))
}

const inside = (path: string, folder: string) => isInside(path, folder)

/** What a program that failed said, in its own first line. */
function said(ran: RunResult): string {
  return ran.stderr.trim().split('\n').at(0) || `it exited ${ran.code}`
}

class Saving {
  private readonly ask: SaveAsk
  private readonly found: readonly Found[]
  private at: string | null = null
  private work: string | null = null
  private bytes = 0
  private checkouts = 0
  private readonly names = new Set<string>()
  private readonly said: string[] = []

  constructor(ask: SaveAsk, found: readonly Found[]) {
    this.ask = ask
    this.found = found
  }

  /** Everything unfinished in one repository, written beside the others. */
  async save(one: Found): Promise<void> {
    const repo = await this.read(one)
    const wrote: string[] = []
    if (!one.bare) {
      const staged = await this.staged(repo)
      if (staged) wrote.push(staged)
      const changed = await this.changed(repo)
      if (changed) wrote.push(changed)
    }
    const commits = await this.commits(repo)
    if (commits) wrote.push(commits)
    if (wrote.length === 0) return
    this.checkouts++
    this.said.push(`${repo.path}\n${wrote.map((name) => `  ${name}`).join('\n')}`)
  }

  async done(): Promise<Saved> {
    if (!this.at) return { at: null, checkouts: 0, bytes: 0 }
    const about =
      'What was unfinished in the temporary folder of a task that was removed.\n\n' +
      'A .patch is everything not committed, against the commit its checkout was on (git apply).\n' +
      'A .staged.patch is what was staged and then changed again.\n' +
      'A .commits.patch is commits nothing else had, oldest first (git am).\n\n'
    await writeFile(join(this.at, 'saved.txt'), `${about}${this.said.join('\n')}\n`, { flag: 'wx' })
    return { at: this.at, checkouts: this.checkouts, bytes: this.bytes }
  }

  async undo(): Promise<void> {
    // Only ever the folder this run made.
    if (this.at) await rm(this.at, { recursive: true, force: true })
    this.at = null
  }

  async tidy(): Promise<void> {
    if (this.work) await rm(this.work, { recursive: true, force: true })
    this.work = null
  }

  // --- one repository

  private async read(one: Found): Promise<Repo> {
    const plain = plainGit(one.path, this.ask.signal)
    const top = await plain(
      one.bare
        ? ['rev-parse', '--absolute-git-dir']
        : ['rev-parse', '--show-toplevel', '--absolute-git-dir'],
    )
    const lines = top.split('\n').filter(Boolean)
    const gitDir = await realpath(lines.at(-1) ?? '')
    const path = await realpath(one.path)
    // A `.git` git climbed past, or one whose files are somewhere else: not what it looks like.
    const here = one.bare ? gitDir : await realpath(lines[0] ?? '')
    if (here !== path) throw new Error(`git reads ${one.path} as ${here}`)
    const common = await realpath(
      resolve(path, (await plain(['rev-parse', '--git-common-dir'])).trim()),
    )
    const drivers = await driversOf(plain)
    const git = plainGit(path, this.ask.signal, filtersOff(drivers))
    const repo: Repo = {
      path,
      name: this.nameOf(path),
      git,
      gitDir,
      goes: inside(common, this.ask.folder),
      linked: common !== gitDir,
      born: (await git(['rev-parse', '--verify', '--quiet', 'HEAD'], [0, 1])).trim() !== '',
    }
    if (repo.goes) await this.guardWorktrees(repo)
    return repo
  }

  /** A repository that goes takes every worktree of it along, so none may be outside the folder. */
  private async guardWorktrees(repo: Repo): Promise<void> {
    const listed = await repo.git(['worktree', 'list', '--porcelain', '-z'])
    for (const field of listed.split('\0')) {
      if (!field.startsWith('worktree ')) continue
      const path = field.slice('worktree '.length)
      const real = await realpath(path).catch(ifMissing(null))
      if (real && !inside(real, this.ask.folder)) {
        throw new Error(`${path}, outside it, is a worktree of ${repo.path}`)
      }
    }
  }

  /** What is staged, where a file staged was changed again: the changed patch has only the second. */
  private async staged(repo: Repo): Promise<string | null> {
    const names = async (more: string[]) =>
      (await repo.git(['diff', '--name-only', '--no-ext-diff', '-z', ...more])).split('\0')
    const again = new Set(await names([]))
    const both = (await names(['--cached'])).some((name) => name !== '' && again.has(name))
    if (!both) return null
    const file = await this.fileFor(`${repo.name}.staged.patch`)
    await repo.git(['diff', '--cached', ...DIFF, `--output=${file}`])
    return this.wrote(file)
  }

  /**
   * Everything in the checkout that is not HEAD, untracked files included and
   * ignored ones not, as one patch: read into an index of its own, so nothing
   * of the checkout is written, and put back onto HEAD to see that it is whole.
   */
  private async changed(repo: Repo): Promise<string | null> {
    const work = await this.workFor(repo)
    const objects = resolve(
      repo.path,
      (await repo.git(['rev-parse', '--git-path', 'objects'])).trim(),
    )
    const aside = (which: string) => ({
      GIT_INDEX_FILE: join(work, which),
      GIT_OBJECT_DIRECTORY: join(work, 'objects'),
      GIT_ALTERNATE_OBJECT_DIRECTORIES: objects,
    })
    await mkdir(join(work, 'objects'), { recursive: true })
    await this.guardSize(repo)
    // What it tracks and nothing of what it remembers of each file, so every
    // file is read: a copied index is newer than the one it was made from, and
    // git would then pass over a file changed in the second it was staged in.
    const tracked = await repo.git(['ls-files', '--stage', '-z'])
    await repo.git(['update-index', '-z', '--index-info'], [0], aside('index'), tracked)
    // A checkout inside this one is saved as itself, and git refuses to add one with no commits.
    const nested = this.found
      .map((one) => slashed(relative(repo.path, one.path)))
      .filter((path) => path !== '' && !path.startsWith('..') && !isAbsolute(path))
    const specs = [':/', ...nested.map((path) => `:(top,exclude,literal)${path}`)]
    await repo.git(
      ['add', '--all', '--pathspec-from-file=-', '--pathspec-file-nul'],
      [0],
      aside('index'),
      specs.join('\0'),
    )
    const file = await this.fileFor(`${repo.name}.patch`)
    await repo.git(['diff', '--cached', ...DIFF, `--output=${file}`], [0], aside('index'))
    const name = await this.wrote(file)
    if (!name) return null
    const tree = await repo.git(['write-tree'], [0], aside('index'))
    await repo.git(['read-tree', repo.born ? 'HEAD' : '--empty'], [0], aside('back'))
    await repo.git(
      ['apply', '--cached', '--binary', '--whitespace=nowarn', file],
      [0],
      aside('back'),
    )
    if ((await repo.git(['write-tree'], [0], aside('back'))) !== tree) {
      throw new Error(`the patch of ${repo.path} did not come back as what is in it`)
    }
    return name
  }

  /** Commits that would go: the ones nothing outside the folder can reach, oldest first. */
  private async commits(repo: Repo): Promise<string | null> {
    const tips = await this.tipsOf(repo)
    if (tips.length === 0) return null
    const lost = await this.lostOf(repo, tips)
    if (lost.length === 0) return null
    const file = await this.fileFor(`${repo.name}.commits.patch`)
    await repo.git(
      [
        'log',
        '--pretty=email',
        '--no-walk=unsorted',
        '--no-mailmap',
        '--no-show-signature',
        '--no-notes',
        '--patch',
        // A merge has nothing of its own in a patch unless its first parent is asked.
        '--diff-merges=first-parent',
        ...DIFF,
        '--stdin',
        `--output=${file}`,
      ],
      [0],
      {},
      `${lost.join('\n')}\n`,
    )
    let written = 0
    for await (const line of createInterface({ input: createReadStream(file) })) {
      if (/^From [0-9a-f]{40,64} /.test(line)) written++
    }
    if (written < lost.length) {
      throw new Error(`only ${written} of ${lost.length} commits of ${repo.path} could be saved`)
    }
    return this.wrote(file)
  }

  /** Where the work that would go is reached from: every ref of a repository that goes, else HEAD. */
  private async tipsOf(repo: Repo): Promise<string[]> {
    // A `.git` that is a link to a repository elsewhere: nothing of its history goes.
    if (!repo.goes && !repo.linked) return []
    const tips = new Set<string>()
    const add = (text: string) => {
      for (const sha of text.split('\n')) if (sha) tips.add(sha)
    }
    if (repo.born) add(await repo.git(['rev-parse', 'HEAD']))
    // Commits left behind by a checkout or a reset are in HEAD's own log, and older stashes in theirs.
    if (repo.born) add(await repo.git(['log', '-g', '--format=%H', 'HEAD', '--']))
    if (!repo.goes) return [...tips]
    add(await repo.git(['for-each-ref', '--format=%(objectname)']))
    const stash = await repo.git(['rev-parse', '--verify', '--quiet', 'refs/stash'], [0, 1])
    if (stash.trim()) add(await repo.git(['log', '-g', '--format=%H', 'refs/stash', '--']))
    return [...tips]
  }

  private async lostOf(repo: Repo, tips: readonly string[]): Promise<string[]> {
    const others = await this.othersOf(repo)
    const revs = [...tips]
    // Commits another repository lacks are skipped by `--ignore-missing`; one of these never may be.
    const looked = await repo.git(['cat-file', '--batch-check'], [0], {}, `${revs.join('\n')}\n`)
    if (/ missing$/m.test(looked)) throw new Error(`${repo.path} is missing commits it names`)
    const args = ['rev-list', '--topo-order', '--reverse', '--ignore-missing', '--stdin']
    if (repo.goes) {
      for (const name of await this.pushedTo(repo)) args.push('--not', `--remotes=${name}`, '--not')
      // What another repository's refs point at, it plainly has.
      for (const other of others) {
        for (const sha of lines(await other(['for-each-ref', '--format=%(objectname)']))) {
          revs.push(`^${sha}`)
        }
      }
    } else {
      // A linked worktree's branches are its repository's and stay; only these refs are its own.
      for (const own of ['worktree', 'bisect', 'rewritten']) args.push(`--exclude=refs/${own}/*`)
      args.push('--not', '--glob=refs/*', '--not')
    }
    let lost = lines(await repo.git(args, [0], {}, `${revs.join('\n')}\n`))
    for (const other of others) {
      if (lost.length > 0) lost = await without(other, lost)
    }
    return lost
  }

  /** Remotes that are another machine's: what was pushed there is there. */
  private async pushedTo(repo: Repo): Promise<string[]> {
    const names: string[] = []
    for (const [name, url] of await remotesOf(repo)) {
      if (localPath(url, repo.path) === null && !/[*?[\\]/.test(name)) names.push(name)
    }
    return names
  }

  /** The repositories outside the folder that may have its commits: the project, and local remotes. */
  private async othersOf(repo: Repo): Promise<Git[]> {
    const paths = new Set<string>()
    const add = async (path: string | null) => {
      const real = path === null ? null : await realpath(path).catch(ifMissing(null))
      if (real && !inside(real, this.ask.folder)) paths.add(real)
    }
    await add(this.ask.root)
    for (const [, url] of await remotesOf(repo)) await add(localPath(url, repo.path))
    const others: Git[] = []
    for (const path of paths) {
      const git = plainGit(path, this.ask.signal)
      // Not a repository, so it has nothing: what it might have had is saved.
      const dir = await git(['rev-parse', '--git-dir'], [0, 128])
      if (dir.trim()) others.push(git)
    }
    return others
  }

  /** Untracked files are whole in a patch, so their size is known before one is made. */
  private async guardSize(repo: Repo): Promise<void> {
    const listed = await repo.git(['ls-files', '--others', '--exclude-standard', '-z'])
    let size = 0
    for (const path of listed.split('\0')) {
      if (path === '' || path.endsWith('/')) continue
      size += (await lstat(join(repo.path, path)).catch(ifMissing(null)))?.size ?? 0
      this.guard(size)
    }
  }

  private guard(more: number): void {
    const most = this.ask.most ?? MOST_BYTES
    if (this.bytes + more > most) {
      throw new Error(`more than ${bytesSaid(most)} in it is not committed or pushed anywhere`)
    }
  }

  // --- the patches

  /** A repository's name among the patches: where it was in the folder, as one name. */
  private nameOf(path: string): string {
    const where = relative(this.ask.folder, path) || basename(this.ask.folder)
    const name = where.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-100)
    // Every name its patches may have, without case, which a Mac's disk does
    // not tell apart: a checkout called `a.staged` is not `a`'s staged patch.
    const all = (one: string) =>
      [one, `${one}.staged`, `${one}.commits`].map((it) => it.toLowerCase())
    let free = name
    for (let n = 2; all(free).some((it) => this.names.has(it)); n++) free = `${name}-${n}`
    for (const it of all(free)) this.names.add(it)
    return free
  }

  /** The folder the patches go in, made the first time there is one: nobody's but its owner's to read. */
  private async fileFor(name: string): Promise<string> {
    if (!this.at) {
      await mkdir(dirname(this.ask.to), { recursive: true, mode: 0o700 })
      let at = this.ask.to
      for (let n = 2; !(await made(at)); n++) at = `${this.ask.to}-${n}`
      this.at = at
    }
    return join(this.at, name)
  }

  /** A patch that was written, by its name; an empty one is nothing, and goes. */
  private async wrote(file: string): Promise<string | null> {
    const size = (await stat(file).catch(ifMissing(null)))?.size ?? 0
    if (size === 0) {
      await rm(file, { force: true })
      // Nothing yet to keep: the folder is made again when there is.
      if (this.said.length === 0 && this.at) await this.dropEmpty()
      return null
    }
    this.guard(size)
    this.bytes += size
    return basename(file)
  }

  private async dropEmpty(): Promise<void> {
    if (this.bytes > 0 || !this.at) return
    await rm(this.at, { recursive: true, force: true })
    this.at = null
  }

  /** Somewhere of this run's own, empty for each checkout, beside where the patches go. */
  private async workFor(repo: Repo): Promise<string> {
    this.work ??= join(dirname(this.ask.to), `.saving-${process.pid}-${basename(this.ask.to)}`)
    await mkdir(this.work, { recursive: true, mode: 0o700 })
    const own = join(this.work, repo.name)
    await rm(own, { recursive: true, force: true })
    await mkdir(own)
    return own
  }
}

/** Make a folder that is not there yet: false where something is. */
async function made(path: string): Promise<boolean> {
  try {
    await mkdir(path, { mode: 0o700 })
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw err
  }
}

// --- git, run in what an agent left

/** Run git in one repository: what it printed, or a throw where its code is not one of these. */
export type Git = (
  args: readonly string[],
  codes?: readonly number[],
  env?: Readonly<Record<string, string>>,
  input?: string,
) => Promise<string>

interface Repo {
  path: string
  name: string
  git: Git
  gitDir: string
  /** Its history goes with the folder. */
  goes: boolean
  /** It is a worktree of a repository that stays. */
  linked: boolean
  /** It has a commit. */
  born: boolean
}

/** A patch that means the same whatever is configured where it is made. */
const DIFF = [
  '--binary',
  '--full-index',
  '--no-color',
  '--no-ext-diff',
  '--no-textconv',
  '--no-renames',
  '--no-relative',
  '--src-prefix=a/',
  '--dst-prefix=b/',
  '--submodule=short',
  '--ignore-submodules=none',
  '--unified=3',
  // The order files come in, which a checkout may configure a file for.
  '-O/dev/null',
]

/** Git in a checkout with everything it configures to run turned off, its filters too. */
export async function rawGit(dir: string, signal: AbortSignal): Promise<Git> {
  return plainGit(dir, signal, filtersOff(await driversOf(plainGit(dir, signal))))
}

async function driversOf(plain: Git): Promise<string[]> {
  const args = ['config', '--null', '--name-only', '--get-regexp', '^filter\\.']
  return (await plain(args, [0, 1])).split('\0')
}

function plainGit(
  dir: string,
  signal: AbortSignal,
  config: readonly (readonly [string, string])[] = [],
): Git {
  const set: (readonly [string, string])[] = [
    ['core.fsmonitor', 'false'],
    ['core.untrackedCache', 'false'],
    ['core.splitIndex', 'false'],
    ['core.hooksPath', '/dev/null'],
    ['diff.external', ''],
    ['log.showRoot', 'true'],
    ['core.safecrlf', 'false'],
    ...config,
  ]
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(stringEnv(process.env))) {
    // Whatever git was told about the folder Tade was started in is not about this one.
    if (!key.startsWith('GIT_')) env[key] = value
  }
  Object.assign(env, {
    LC_ALL: 'C',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    // A partial clone's missing objects are missing, never fetched.
    GIT_NO_LAZY_FETCH: '1',
    GIT_CEILING_DIRECTORIES: dirname(dir),
    GIT_CONFIG_COUNT: String(set.length),
  })
  set.forEach(([key, value], at) => {
    env[`GIT_CONFIG_KEY_${at}`] = key
    env[`GIT_CONFIG_VALUE_${at}`] = value
  })
  return async (args, codes = [0], more = {}, input) => {
    const ran = await runProgram('git', ['-C', dir, '--no-pager', ...args], {
      timeoutMs: GIT_MS,
      signal,
      env: { ...env, ...more },
      ...(input === undefined ? {} : { input }),
    })
    if (signal.aborted) throw new Error('it was stopped part way')
    if (!codes.includes(ran.code)) {
      throw new Error(`git ${args[0]} could not read ${dir}: ${said(ran)}`)
    }
    return ran.stdout
  }
}

/** Every filter a checkout configures, said to do nothing: none is run, and files are saved as they are. */
function filtersOff(keys: readonly string[]): [string, string][] {
  const names = new Set<string>()
  for (const key of keys) {
    const name = /^filter\.(.+)\.[^.]+$/s.exec(key)?.[1]
    if (name) names.add(name)
  }
  return [...names].flatMap((name): [string, string][] => [
    [`filter.${name}.clean`, ''],
    [`filter.${name}.smudge`, ''],
    [`filter.${name}.process`, ''],
    [`filter.${name}.required`, 'false'],
  ])
}

const lines = (text: string) => text.split('\n').filter(Boolean)

/** Every remote of a repository and where it is. */
async function remotesOf(repo: Repo): Promise<[string, string][]> {
  const listed = await repo.git(['config', '--null', '--get-regexp', '^remote\\..*\\.url$'], [0, 1])
  const remotes: [string, string][] = []
  for (const entry of listed.split('\0')) {
    const at = entry.indexOf('\n')
    if (at < 0) continue
    remotes.push([entry.slice('remote.'.length, at - '.url'.length), entry.slice(at + 1)])
  }
  return remotes
}

/** Where a remote on this machine is, or null for one that is not. */
function localPath(url: string, from: string): string | null {
  if (url.startsWith('file://')) {
    try {
      return fileURLToPath(url)
    } catch (err) {
      throw new Error(`cannot tell where ${url} is: ${String(err)}`)
    }
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) return null
  // `host:path` is ssh's, unless a slash comes first.
  if (/^[^/]+:/.test(url)) return null
  return resolve(from, url)
}

/** The commits of a list another repository's refs cannot reach. */
async function without(other: Git, shas: readonly string[]): Promise<string[]> {
  const input = `${shas.join('\n')}\n`
  const there = new Set(
    lines(await other(['cat-file', '--batch-check=%(objectname) %(objecttype)'], [0], {}, input))
      .filter((line) => line.endsWith(' commit'))
      .map((line) => line.split(' ')[0] ?? ''),
  )
  if (there.size === 0) return [...shas]
  const unreached = new Set(
    lines(
      await other(
        ['rev-list', '--stdin', '--not', '--glob=refs/*'],
        [0],
        {},
        `${[...there].join('\n')}\n`,
      ),
    ),
  )
  return shas.filter((sha) => !there.has(sha) || unreached.has(sha))
}
