import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  BACKUP_PROGRAMS,
  belowOldest,
  type Config,
  changeIn,
  type Declared,
  type Install,
  installOf,
  installWith,
  isBehind,
  isBelow,
  neededPrograms,
  npxKeyOf,
  type ProgramNeed,
  PUBLIC_PROGRAMS,
  parseVersion,
  resolveCommand,
  runProgram,
  stringEnv,
  TADE_PROGRAMS,
  type UpdateCommand,
  updateWith,
  upgradeWith,
} from '@tade/core'
import { rename } from '@tade/core/rename'
import { FORGES, forgeExec, PORTS_PROGRAMS, PROCESSES_PROGRAMS } from '@tade/status'
import { HARNESS_ADAPTERS } from './harnesses.ts'
import { installersHere } from './installers.ts'
import { drivers } from './registry.ts'

// Keeping what Tade runs current: the programs it shells out to, and Tade
// itself.
//
// Which programs those are is nobody's list here. Every driver, harness and
// forge declares what it needs and how to ask it its version, and this walks
// the three registries and folds the declarations together — so a new harness
// arrives with its own requirement and this file does not change.
//
// Two halves, deliberately: what is on this machine is read from the machine
// (`lookAtPrograms` — PATH, a `--version`, the path a binary sits on), and
// what is current is asked of a registry over the network
// (`askWhatIsCurrent`). Only the second touches the network, only when
// somebody asks for it, and it answers `null` — cannot tell — rather than
// guessing when nobody will say.

/** Running a probe the way the rest of Tade does: detached, timed out, never throwing. */
export type Exec = typeof forgeExec

export interface LookOptions {
  env?: NodeJS.ProcessEnv
  exec?: Exec
  /** Where Tade's own files are; only for saying where a driver's lanes live. */
  home?: string
}

export interface AskOptions extends LookOptions {
  fetch?: typeof fetch
  /** The registry to ask about packages. Its own so a test can answer for it. */
  npmRegistry?: string
}

/** One program, as this machine has it and as the world has it. */
export interface ProgramLook {
  need: ProgramNeed
  /** How it got here, or null when nothing on PATH answers to the command. */
  install: Install | null
  /** What it says its version is, or null when it would not say. */
  version: string | null
  /** The newest there is, or null when nobody was asked or nobody would say. */
  latest: string | null
  /** Why `latest` is null, in words. Null when it is known. */
  cannotTell: string | null
  /** What to run to bring it forward, or why there is nothing to run. */
  update: UpdateCommand
  behind: boolean
  /**
   * Older than the oldest that works (`need.oldest`). Optional because an
   * answer kept in `updates.json` by an older Tade has no such field, and
   * absent there reads as nobody having looked.
   */
  tooOld?: boolean
  /**
   * What the copy here is built without (`need.can.without`), where it was
   * asked and answered as a copy that cannot does. Absent where nothing was
   * asked, it could not be asked, or it answered anything else.
   */
  lacks?: string
  /**
   * Why its update should be read about first, in words: the newest has a
   * change that would stop Tade using it (`need.breaks`), or its changelog
   * could not be read for one. Absent where neither, or nothing was asked.
   */
  caution?: string
}

/** Tade itself: which one is running, whether there is a newer, and how to get it. */
export interface TadeLook {
  /** Its version, as its own package.json says. */
  version: string
  /** A checkout of the repository, or something installed. */
  from: 'checkout' | 'install'
  /** Where it is. */
  where: string
  branch: string | null
  commit: string | null
  /** How it was installed, when it was installed rather than cloned. */
  install: Install | null
  /** What is newer, in a clause a person reads. Null when nothing is, or nobody was asked. */
  newer: string | null
  cannotTell: string | null
  update: UpdateCommand
}

export interface UpdateLook {
  /** When it was read, so a page can say how old it is. */
  at: number
  tade: TadeLook
  programs: readonly ProgramLook[]
  /** Whether anything current was asked for: false until somebody asks. */
  asked: boolean
}

/**
 * What every driver, harness and forge says it needs, folded into one row per
 * program.
 *
 * Every registered implementation is asked, not only the ones in use: knowing
 * whether a program is installed is what somebody wants *before* they switch
 * to what needs it, and a row that says nothing here needs it yet is a better answer than
 * no row. Constructing one to ask is what the registries are for — the
 * alternative is a list of names at this call site, which is the thing the
 * ports were given a declaration to avoid.
 *
 * `also` is what is declared outside the registries this package can walk
 * (Tade Server's own steps, `serverDeclared`), handed in by whoever has them.
 */
export async function programsNeeded(
  config: Config,
  home: string,
  also: readonly Declared[] = [],
): Promise<ProgramNeed[]> {
  // Tade's own, and what its looks at agent processes and at a lane's
  // listening ports run: status is Tade itself rather than a port, so it is
  // folded in under Tade.
  const declarations: Declared[] = [
    {
      what: 'Tade',
      inUse: true,
      programs: [...TADE_PROGRAMS, ...PROCESSES_PROGRAMS, ...PORTS_PROGRAMS],
    },
    // `tade host backup`, Tade's own too: in use once somebody names where to.
    {
      what: 'backups',
      inUse: config.backup.repository.trim() !== '',
      programs: BACKUP_PROGRAMS,
    },
    // Caddy in front of a public name: in use once the name is set.
    {
      what: 'a public name',
      inUse: config.surfaces.web.public !== '',
      programs: PUBLIC_PROGRAMS,
    },
  ]

  const workspace = config.workspace
  for (const [id, make] of Object.entries(drivers)) {
    const driver = make(home)
    declarations.push({
      what: `the ${id} driver`,
      inUse: workspace.driver === id || workspace.fallback === id,
      programs: driver.programs ?? [],
    })
    // Made only to be asked, so it is let go of again: a driver may take a
    // scratch folder to hold its lanes' output, and asking a question must
    // not leave one behind every time somebody asks.
    await driver.detach()
  }

  const harnessesInUse = new Set<string>([config.orchestrator.harness])
  for (const route of Object.values(config.workers.routes)) {
    harnessesInUse.add(route.harness)
    for (const named of Object.keys(route.harnesses ?? {})) harnessesInUse.add(named)
  }
  for (const [id, make] of Object.entries(HARNESS_ADAPTERS)) {
    // Only the declaration is read, and a constructor does no I/O — the
    // directories are what a launch would use, and nothing is launched.
    const adapter = make({
      runDir: join(home, 'runs'),
      socketDir: join(home, 'runs'),
      approvals: 'bypass',
    })
    declarations.push({
      what: id,
      inUse: harnessesInUse.has(id),
      programs: adapter.programs ?? [],
    })
  }

  // Every registered forge is one `forgeFor` may pick for a remote — it asks
  // each in turn which remotes are its own — unless somebody has sent a host
  // to a named forge, which is what `extensions.review.hosts` is.
  const sentTo = Object.values(
    (config.extensions.review as { hosts?: Record<string, string> } | undefined)?.hosts ?? {},
  )
  for (const [id, make] of Object.entries(FORGES)) {
    const forge = make({ exec: forgeExec })
    declarations.push({
      what: id,
      inUse: sentTo.length === 0 || sentTo.includes(id),
      programs: forge.programs ?? [],
    })
  }

  return neededPrograms([...declarations, ...also])
}

/** A path with every link followed, or the path itself where it cannot be. */
function real(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    // A link to nowhere: what we were given is all there is to go on.
    return path
  }
}

/** The nearest package above a file, when it sits inside one. */
function packageAbove(path: string): { name: string; version?: string; dir: string } | null {
  let dir = dirname(path)
  for (let up = 0; up < 8; up++) {
    try {
      const read = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
        name?: unknown
        version?: unknown
      }
      if (typeof read.name === 'string' && read.name !== '') {
        return {
          name: read.name,
          dir,
          ...(typeof read.version === 'string' ? { version: read.version } : {}),
        }
      }
    } catch {
      // Not a package here, or not one we can read: keep going up.
    }
    const parent = dirname(dir)
    // Above the package folder is the store it lives in, whose own
    // package.json would be somebody else's.
    if (parent === dir || dir.endsWith('node_modules')) return null
    dir = parent
  }
  return null
}

/**
 * Where a program actually is, and what installed it. No network, one PATH walk.
 *
 * `at` is for what is not looked up on PATH at all — a harness that ships
 * with Tade — and anything found inside Tade's own tree is reported as
 * Tade's, because that is what moving it forward means.
 */
export function whereIs(
  command: string,
  env: NodeJS.ProcessEnv,
  opts: { at?: string; within?: string | null } = {},
): Install | null {
  const path = opts.at ?? resolveCommand(command, stringEnv(env))
  if (!path || !existsSync(path)) return null
  const realPath = real(path)
  // Both sides followed, or a home under a symlinked folder — /tmp on a Mac,
  // most obviously — makes everything look like somebody else's.
  //
  // `within: null` is for the one program nothing can be inside the tree of:
  // `tade` itself, which lives in its own package and would otherwise report
  // as shipped with Tade, which is a sentence about a harness rather than an
  // answer to how Tade got here.
  const within = opts.within === null ? null : real(opts.within ?? tadeRoot())
  return installOf({
    path,
    realPath,
    package: packageAbove(realPath),
    withinTade: within !== null && isBelow(realPath, within),
  })
}

/**
 * What this machine has, program by program: where each is, how it got there
 * and what it says its version is.
 *
 * Nothing here touches the network, and nothing here is ever on a timer — it
 * runs a `--version` per program, which is a handful of processes and belongs
 * to somebody opening the page.
 */
export async function lookAtPrograms(
  needs: readonly ProgramNeed[],
  options: LookOptions = {},
): Promise<ProgramLook[]> {
  const env = options.env ?? process.env
  const exec = options.exec ?? forgeExec
  return Promise.all(
    needs.map(async (need): Promise<ProgramLook> => {
      const install = whereIs(need.command, env, need.at ? { at: need.at } : {})
      if (!install) {
        return {
          need,
          install: null,
          version: null,
          latest: null,
          cannotTell: 'it is not on your PATH, so there is nothing here to read a version from',
          update: { cannot: `nothing on your PATH answers to \`${need.command}\`` },
          behind: false,
        }
      }
      // Asked of the one that will actually run: for something that ships
      // with Tade, the copy in Tade's own folder, never whatever else on the
      // machine happens to answer to the same name.
      const run = need.at ?? need.command
      const [said, can] = await Promise.all([
        exec(run, need.versionArgs, { timeoutMs: 10_000 }),
        need.can ? exec(run, need.can.args, { timeoutMs: 10_000 }) : null,
      ])
      // Some say it on stdout, some on stderr, and one that failed may still
      // have said it before it did.
      const version = parseVersion(`${said.stdout}\n${said.stderr}`)
      // Only an answer it gave says it cannot: a copy that failed or timed out
      // being asked is one nobody looked at, never one found without it.
      const lacks =
        need.can && can?.code === 0 && need.can.cannot.includes(can.stdout.trim())
          ? need.can.without
          : undefined
      const tooOld = belowOldest(version ?? install.version, need.oldest)
      return {
        need,
        install,
        version,
        latest: null,
        cannotTell: 'nobody has been asked what is current',
        // The same program moves forward differently per platform: the
        // system's own copy is macOS's on a Mac and the distribution's
        // package on Linux, which is why the machine is asked.
        //
        // One built without something is never brought forward by its own
        // manager: Ubuntu's next nodejs is built without TypeScript too. So,
        // as `tade setup --check` says it, the line is where to get one that
        // is not — whatever its floor, since that copy clears it as well.
        update: lacks
          ? installWith(need.install, installersHere(env))
          : (tooOld ? upgradeWith : updateWith)(install, need.install, installersHere(env)),
        behind: false,
        tooOld,
        ...(lacks ? { lacks } : {}),
      }
    }),
  )
}

/** The newest an npm registry has of a package. Null when it will not say. */
async function npmLatest(
  name: string,
  options: AskOptions,
): Promise<{ version: string } | { cannot: string }> {
  const registry = (options.npmRegistry ?? 'https://registry.npmjs.org').replace(/\/+$/, '')
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis)
  try {
    const answer = await doFetch(`${registry}/${name.replace(/\//g, '%2F')}/latest`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    })
    if (!answer.ok) return { cannot: `${registry} answered ${answer.status} for ${name}` }
    const said = (await answer.json()) as { version?: unknown }
    if (typeof said.version !== 'string')
      return { cannot: `${registry} said nothing about ${name}` }
    return { version: said.version }
  } catch (err) {
    return { cannot: `${registry} could not be reached: ${(err as Error).message}` }
  }
}

/** The newest Homebrew has of a formula or cask. Null when it will not say. */
async function brewLatest(
  install: Install,
  options: AskOptions,
): Promise<{ version: string } | { cannot: string }> {
  const exec = options.exec ?? forgeExec
  const name = install.name
  // Formulae and casks are two namespaces, and Homebrew answers about
  // whichever it finds first: `claude` is the desktop app and `claude-code`
  // is the agent, so which one is being asked about is said outright.
  const which =
    install.brew === 'cask' ? ['--cask'] : install.brew === 'formula' ? ['--formula'] : []
  const said = await exec('brew', ['info', '--json=v2', ...which, name], { timeoutMs: 30_000 })
  if (said.code !== 0) {
    return {
      cannot:
        `brew would not say what is current: ${said.stderr.trim().split('\n')[0] ?? ''}`.trim(),
    }
  }
  try {
    const read = JSON.parse(said.stdout) as {
      formulae?: { versions?: { stable?: unknown } }[]
      casks?: { version?: unknown }[]
    }
    const stable = read.formulae?.[0]?.versions?.stable
    if (typeof stable === 'string') return { version: stable }
    const cask = read.casks?.[0]?.version
    // A cask's version is `2.1.236,c38127e2…`: the version, then the build it
    // was cut from, which is not part of any comparison.
    if (typeof cask === 'string') return { version: cask.split(',')[0] ?? cask }
    return { cannot: `brew knows ${name} but did not say a version` }
  } catch {
    return { cannot: 'brew answered in a shape Tade does not recognise' }
  }
}

/**
 * What is current, asked of whoever publishes it.
 *
 * This is the half that touches the network, and it only ever runs because
 * somebody asked. A manager that cannot be asked — a binary somebody dropped
 * on their PATH — comes back as cannot tell, which is an answer.
 */
export async function askWhatIsCurrent(
  looks: readonly ProgramLook[],
  options: AskOptions = {},
): Promise<ProgramLook[]> {
  return Promise.all(
    looks.map(async (look): Promise<ProgramLook> => {
      const install = look.install
      if (!install) return look
      const answer =
        install.manager === 'homebrew'
          ? await brewLatest(install, options)
          : install.manager === 'tade'
            ? // Asking npm what is newest would answer about a package
              // nothing here would ever run: this one moves with Tade.
              { cannot: 'it comes with Tade, and moves when Tade does' }
            : ['npm', 'npx', 'pnpm', 'yarn', 'bun', 'volta'].includes(install.manager)
              ? await npmLatest(install.name, options)
              : {
                  cannot: `cannot ask what is current for ${install.said}`,
                }
      if ('cannot' in answer) return { ...look, latest: null, cannotTell: answer.cannot }
      // What the package says about itself beats what the program prints:
      // `claude --version` and the package version are the same number, but a
      // program that will not say its version still has a package that does.
      const have = look.version ?? install.version ?? null
      const behind = isBehind(have, answer.version)
      const caution =
        behind && have ? await cautionOn(look.need, have, answer.version, options) : null
      return {
        ...look,
        latest: answer.version,
        cannotTell: null,
        behind,
        ...(caution ? { caution } : {}),
      }
    }),
  )
}

/**
 * What to read before moving a program from `have` to `latest`, out of its own
 * changelog, where its declaration names a change to look for. Null where
 * nothing there is it.
 */
async function cautionOn(
  need: ProgramNeed,
  have: string,
  latest: string,
  options: AskOptions,
): Promise<string | null> {
  const breaks = need.breaks
  if (!breaks) return null
  const unread = (why: string) =>
    `Tade could not check ${need.title}'s changelog (${why}), so it cannot tell whether ${latest} brings a change announced for a later version: ${breaks.what}. ${have}, here now, is the version to keep or go back to.`
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis)
  try {
    const answer = await doFetch(breaks.log, { signal: AbortSignal.timeout(10_000) })
    if (!answer.ok) return unread(`it answered ${answer.status}`)
    const found = changeIn(await answer.text(), have, latest, breaks.words)
    if (found === 'unread') return unread(`it does not go back to ${have}`)
    if (found.version === null) return null
    return `${need.title} ${found.version} may bring ${breaks.what}. ${have}, here now, is the version to keep or go back to. Its changelog: ${breaks.log}`
  } catch (err) {
    return unread((err as Error).message)
  }
}

/**
 * The repository or package Tade itself is running out of.
 *
 * Recognised by what is under it rather than by what it is called, because it
 * is called two things: the checkout is `tade`, and the published package is
 * `tade-sh`, which is the name npm had free. Both hold the CLI at the same
 * path, and the tarball keeps this file at the same depth below it, so one
 * rule answers for both and a rename of either cannot quietly break it.
 */
const CLI = join('packages', 'cli', 'src')

function tadeRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url))
  for (let up = 0; up < 8; up++) {
    if (existsSync(join(dir, '.git'))) return dir
    if (existsSync(join(dir, CLI, 'bin.ts')) || existsSync(join(dir, CLI, 'bin.js'))) return dir
    try {
      const read = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: unknown }
      if (read.name === 'tade') return dir
    } catch {
      // Keep going up.
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return dir
}

/** How the Tade at `root` got here, where that is npx's cache: null anywhere else. */
function ranByNpx(root: string): Install | null {
  const at = real(root)
  if (npxKeyOf(at) === null) return null
  const install = installOf({ path: at, realPath: at, package: packageAbove(join(at, 'x')) })
  return install.manager === 'npx' ? install : null
}

function versionAt(root: string): string {
  try {
    const read = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      version?: unknown
    }
    return typeof read.version === 'string' ? read.version : '0.0.0'
  } catch {
    return '0.0.0'
  }
}

/**
 * The version of the Tade that is running, as its own package says — read once,
 * because it cannot change under a running process: what another machine of
 * the person's is told this one runs (`@tade/web`'s `machine.ts`).
 */
export function runningVersion(): string {
  if (running === undefined) running = versionAt(tadeRoot())
  return running
}
let running: string | undefined

/** Tade running out of a checkout: where it is, and the commit it was started on. */
export interface CheckoutRunning {
  root: string
  /** The full commit id. */
  commit: string
}

/**
 * The checkout the running Tade was started from, and its commit then, or
 * null for an install — read once, as early as it is asked, because the
 * checkout can move under a running process and what runs is what it started
 * on. What another machine's reload reads to move this one to its own HEAD
 * (`@tade/app`'s `fleet-reload.ts`). Read off git's files rather than asked of
 * git, so nothing waits on a child for it.
 */
export function runningCheckout(): CheckoutRunning | null {
  if (checkout === undefined) {
    const root = tadeRoot()
    const commit = headIn(root)
    checkout = commit === null ? null : { root, commit }
  }
  return checkout
}
let checkout: CheckoutRunning | null | undefined

const SHA = /^[0-9a-f]{40}$/

/**
 * The commit HEAD is at in the repository at `root`, by git's own files: a
 * detached HEAD, a loose ref, or one packed — in a worktree, its common
 * directory's. Null where `root` is no repository, or HEAD names nothing yet.
 */
export function headIn(root: string): string | null {
  const read = (path: string) => {
    try {
      return readFileSync(path, 'utf8')
    } catch (err) {
      // Not there, or a directory where a file might be: anything else is not "no commit".
      if (['ENOENT', 'EISDIR', 'ENOTDIR'].includes((err as NodeJS.ErrnoException).code ?? '')) {
        return null
      }
      throw err
    }
  }
  const dotGit = join(root, '.git')
  // A directory does not read as a file; a worktree's `.git` is a file naming its own.
  const pointer = read(dotGit)
  const named = pointer === null ? null : (/^gitdir:\s*(.+)$/m.exec(pointer)?.[1]?.trim() ?? '')
  if (named === '') return null
  const dir = named === null ? dotGit : isAbsolute(named) ? named : join(root, named)
  const head = read(join(dir, 'HEAD'))?.trim() ?? null
  if (head === null) return null
  if (SHA.test(head)) return head
  const ref = /^ref:\s*(refs\/\S+)$/.exec(head)?.[1]
  if (ref === undefined) return null
  const common = read(join(dir, 'commondir'))?.trim()
  const dirs = common ? [dir, join(dir, common)] : [dir]
  for (const one of dirs) {
    const loose = read(join(one, ref))?.trim()
    if (loose && SHA.test(loose)) return loose
    const packed = read(join(one, 'packed-refs'))
    const line = packed?.split('\n').find((l) => l.endsWith(` ${ref}`))
    const sha = line?.slice(0, 40)
    if (sha && SHA.test(sha)) return sha
  }
  return null
}

/** git, in Tade's own checkout. Empty when it would not answer. */
async function inRepo(root: string, args: readonly string[]): Promise<string> {
  const ran = await runProgram('git', ['-C', root, ...args], { timeoutMs: 15_000 })
  return ran.code === 0 ? ran.stdout.trim() : ''
}

/**
 * Which Tade is running, and whether there is a newer one.
 *
 * A checkout is the ordinary case and it is answered with git: what the
 * upstream branch points at now (`ls-remote`, which fetches nothing), against
 * what this checkout is on. Where the remote commit is one this checkout
 * already contains, there is nothing to pull and it says so, rather than
 * offering a `git pull` that would do nothing.
 */
export async function lookAtTade(
  options: AskOptions & { ask?: boolean; root?: string } = {},
): Promise<TadeLook> {
  const root = options.root ?? tadeRoot()
  const version = versionAt(root)
  const env = options.env ?? process.env
  // Inside an app (`scripts/release/bundle.ts`), whatever else PATH calls `tade`: it moves with the app.
  if (existsSync(join(dirname(root), 'bundle.json'))) {
    return {
      version,
      from: 'install',
      where: root,
      branch: null,
      commit: null,
      install: null,
      newer: null,
      cannotTell: 'this Tade came inside the app, which says when there is a newer one',
      update: { cannot: 'it is updated with the app it came in' },
    }
  }
  if (!existsSync(join(root, '.git'))) {
    // Run with npx, the running Tade is the answer, whatever PATH says: `tade`
    // there is the npx cache's own `.bin` while it runs, or somebody's global
    // install that is not the one running, or nothing at all.
    const install = ranByNpx(root) ?? whereIs('tade', env, { within: null })
    const base: TadeLook = {
      version,
      from: 'install',
      where: install?.where ?? root,
      branch: null,
      commit: null,
      install,
      newer: null,
      cannotTell: install
        ? 'nobody has been asked what is current'
        : 'Tade is not on your PATH, so Tade cannot tell how it was installed',
      update: install
        ? updateWith(install, undefined, installersHere(env))
        : { cannot: 'Tade cannot tell how it was installed' },
    }
    if (!options.ask || !install) return base
    const answer =
      install.manager === 'homebrew'
        ? await brewLatest(install, options)
        : await npmLatest(install.name, options)
    if ('cannot' in answer) return { ...base, cannotTell: answer.cannot }
    const have = version === '0.0.0' ? (install.version ?? null) : version
    return {
      ...base,
      cannotTell: null,
      newer: isBehind(have, answer.version) ? `${answer.version} is out` : null,
    }
  }

  const commit = (await inRepo(root, ['rev-parse', '--short', 'HEAD'])) || null
  const branch = (await inRepo(root, ['rev-parse', '--abbrev-ref', 'HEAD'])) || null
  const base: TadeLook = {
    version,
    from: 'checkout',
    where: root,
    branch,
    commit,
    install: null,
    newer: null,
    cannotTell: 'nobody has been asked what is current',
    update: { command: `git -C ${root} pull --ff-only && pnpm install` },
  }
  if (!options.ask) return base

  const upstream = await inRepo(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'])
  if (!upstream.includes('/')) {
    return {
      ...base,
      cannotTell: `${branch ?? 'this branch'} is not following a remote branch, so there is nothing to compare it to`,
      update: { cannot: 'this checkout follows no remote branch' },
    }
  }
  const [remote = 'origin', ...rest] = upstream.split('/')
  const remoteBranch = rest.join('/')
  const listed = await inRepo(root, ['ls-remote', remote, `refs/heads/${remoteBranch}`])
  const theirs = listed.split(/\s+/)[0] ?? ''
  if (!/^[0-9a-f]{7,40}$/.test(theirs)) {
    return { ...base, cannotTell: `${remote} could not be reached, so Tade cannot tell` }
  }
  const mine = await inRepo(root, ['rev-parse', 'HEAD'])
  if (theirs === mine) return { ...base, cannotTell: null, newer: null }
  const known = await inRepo(root, ['cat-file', '-t', theirs])
  if (known === 'commit') {
    const ancestor = ['-C', root, 'merge-base', '--is-ancestor', theirs, 'HEAD']
    if ((await runProgram('git', ancestor, { timeoutMs: 15_000 })).code === 0) {
      return {
        ...base,
        cannotTell: null,
        newer: null,
        update: { cannot: `this checkout is ahead of ${upstream}: there is nothing to pull` },
      }
    }
  }
  return {
    ...base,
    cannotTell: null,
    newer: `${upstream} is at ${theirs.slice(0, 7)} and this checkout is on ${commit ?? 'something else'}`,
  }
}

/**
 * Everything at once: what is installed here, and — only when asked — what is
 * current. This is what the Updates page and `tade update` both read.
 */
export async function lookAtUpdates(
  config: Config,
  home: string,
  options: AskOptions & { ask?: boolean; also?: readonly Declared[] } = {},
): Promise<UpdateLook> {
  const needs = await programsNeeded(config, home, options.also)
  const here = await lookAtPrograms(needs, options)
  const [programs, tade] = await Promise.all([
    options.ask ? askWhatIsCurrent(here, options) : Promise.resolve(here),
    lookAtTade(options),
  ])
  return { at: Date.now(), tade, programs, asked: options.ask === true }
}

/**
 * Where the last answer about what is current is kept: in Tade's home, so a
 * window that opens knows what the last one found without asking again, and a
 * check is something done once a day rather than once a window.
 */
export const UPDATES_FILE = 'updates.json'

/**
 * Keep an answer that asked what is current. Only one that asked: what is
 * installed is read again for nothing, and a look that never asked would
 * stand in for one that did.
 */
export async function rememberUpdates(home: string, look: UpdateLook): Promise<void> {
  if (!look.asked) return
  const path = join(home, UPDATES_FILE)
  // Written aside and moved over, so a window reading it never reads half.
  await writeFile(`${path}.tmp`, JSON.stringify(look))
  await rename(`${path}.tmp`, path)
}

/**
 * The last answer that asked what is current, or null where there is none —
 * never written, unreadable, or in a shape an older Tade wrote, any of which
 * is the same as nobody having asked.
 */
export async function lastUpdates(home: string): Promise<UpdateLook | null> {
  try {
    const read = JSON.parse(await readFile(join(home, UPDATES_FILE), 'utf8')) as Partial<UpdateLook>
    const ok =
      typeof read.at === 'number' &&
      read.asked === true &&
      typeof read.tade?.version === 'string' &&
      typeof read.tade.update === 'object' &&
      Array.isArray(read.programs) &&
      read.programs.every((one) => typeof one?.need?.command === 'string' && one.update)
    return ok ? (read as UpdateLook) : null
  } catch {
    return null
  }
}

/**
 * A kept answer with how each program is installed read again: `here` is a
 * look at this machine now (`lookAtUpdates` without asking), and what came of
 * asking the world — `latest`, `cannotTell`, a caution — is kept from `kept`.
 *
 * How a program got here, and so the command that moves it, is never taken out
 * of a kept answer: the answer may have been written before the code that
 * reads an install learned better, or before somebody moved the program from
 * one manager to another — and a run that typed it typed
 * `brew upgrade opencode` for an npm global under Homebrew's prefix. A
 * program kept but no longer looked at has no command to run.
 */
export function installedNow(kept: UpdateLook, here: UpdateLook): UpdateLook {
  const now = new Map(here.programs.map((one) => [one.need.command, one]))
  const programs = kept.programs.map((one): ProgramLook => {
    const fresh = now.get(one.need.command)
    if (!fresh) {
      return {
        ...one,
        update: { cannot: `Tade no longer looks at \`${one.need.command}\`` },
        behind: false,
      }
    }
    const have = fresh.version ?? fresh.install?.version ?? null
    const behind = fresh.install !== null && one.latest !== null && isBehind(have, one.latest)
    const { caution, lacks: _lacks, tooOld: _tooOld, ...rest } = one
    return {
      ...rest,
      need: fresh.need,
      install: fresh.install,
      version: fresh.version,
      update: fresh.update,
      behind,
      ...(fresh.tooOld === undefined ? {} : { tooOld: fresh.tooOld }),
      ...(fresh.lacks ? { lacks: fresh.lacks } : {}),
      ...(behind && caution ? { caution } : {}),
    }
  })
  return {
    ...kept,
    tade: { ...kept.tade, install: here.tade.install, update: here.tade.update },
    programs,
  }
}

/**
 * The kept answer, only where it was about the Tade running now: the commit it
 * started on for a checkout, its version for an install — or null, the same as
 * nobody having asked. A box moved by `git pull` and restarted still holds the
 * answer its old commit got, which is no claim about what runs here, so it
 * must not say *this Tade is out of date* until the next check asks again.
 */
export function keptHere(
  kept: UpdateLook | null,
  running: { version: string; checkout: CheckoutRunning | null } = {
    version: runningVersion(),
    checkout: runningCheckout(),
  },
): UpdateLook | null {
  if (kept === null) return null
  const { tade } = kept
  const same =
    running.checkout === null
      ? tade.from === 'install' && tade.version === running.version
      : tade.from === 'checkout' &&
        tade.commit !== null &&
        tade.commit.length > 0 &&
        running.checkout.commit.startsWith(tade.commit)
  return same ? kept : null
}
