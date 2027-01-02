import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import {
  type Check,
  type CheckLog,
  type CheckRun,
  failingFilesIn,
  followRenames,
  HELD_MS,
  type Holders,
  heldBy,
  holdKept,
  inLineSaid,
  type LockHolder,
  planFor,
  queueDir,
  RunnerError,
  readChecks,
  readOutcome,
  readRuns,
  rollup,
  runQueueDir,
  SLOT_ENV,
  STILL_MS,
  waitForMachineSlot,
  waitForRunLock,
  waitingAhead,
} from '@tade/checks-core'
import {
  answersFor,
  type Config,
  type Culprit,
  checksFor,
  commandsEnv,
  culpritOf,
  type Narrowing,
  nextToTry,
  projectDir,
  readAttribution,
  readingOf,
  recordsDir,
  resolveCommand,
  runProgram,
  shellQuote,
  type Tried,
  taskOfCommit,
  withLook,
} from '@tade/core'
import { git } from '@tade/status'
import { runProjectChecks } from './checks.ts'
import { bringFiles, sourcesIn } from './prepare.ts'

// The full checks for a batch of commits, in a tree of their own.
//
// A shared checkout is never what HEAD holds: agents have files open in it,
// half written, and a run there reads all of them — which is how one machine
// recorded sixty runs in a night, most of them red over somebody else's work
// in progress. So a batch runs in a clone of the project under Tade's home
// (`<home>/projects/<name>/batch`), checked out at exactly the commit and
// prepared as the project says a new tree is (`prepare.ts`): one `git clone
// --shared` the first time, then a checkout per batch, and the setup command
// again only when a manifest or a lockfile changed. Its record is the
// checkout's — the commit is the same commit — so the rollup at HEAD reads it.
//
// The same tree is where a red batch is narrowed: the failing tests run again
// at the commits it covered, halving (`nextToTry`), to say whose commit broke
// it (`culpritOf`). That needs a tree at other commits, which the shared
// checkout can never be moved to. Nothing here starts an agent: what a red
// batch becomes is the window's (`wire/batches.ts`), and it is one proposal.
//
// Everything runs detached, with a deadline, through `runProgram` and the
// status package's `git` — this is called from the window.

/** Who a batch's runs are recorded as. */
export const BATCH_BY = 'batch'

/** The most commits a red batch is narrowed over; past this it is said rather than walked. */
export const MOST_COVERED = 64

/** How long one git step may take. */
const GIT_MS = 60_000

/** The files a setup installs from, as `git ls-tree` lines: a change to one is a new install. */
const INSTALLS_FROM =
  /\t(.*\/)?(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|yarn\.lock|package-lock\.json|npm-shrinkwrap\.json|bun\.lockb?|\.npmrc|\.nvmrc)$/

/** How long the failing tests are given at one commit, on their own. */
const NARROW_MS = 10 * 60_000

/** Where a project's batch tree is: Tade's own home, never the project. */
export function batchDir(home: string, project: string): string {
  return join(projectDir(home, project), 'batch')
}

/** A tree at a commit, prepared, or why it is not. */
export type BatchTree = { dir: string } | { problem: string; missing?: string }

/**
 * The batch tree at `commit`, prepared: cloned the first time, checked out at
 * exactly the commit with anything left over by a run taken away, and the
 * project's setup run again when what it installs from changed.
 */
export async function treeAt(opts: {
  config: Config
  home: string
  project: string
  root: string
  commit: string
  /** Another tree of Tade's own for the project, in place of the batch's. */
  dir?: string
}): Promise<BatchTree> {
  const at = await checkedOutAt(opts)
  if ('problem' in at) return at
  return (await prepared(opts, at.dir)) ?? at
}

/** The batch tree at `commit` with nothing left over by a run in it, and not prepared yet. */
export async function checkedOutAt(opts: {
  home: string
  project: string
  root: string
  commit: string
  dir?: string
}): Promise<BatchTree> {
  const dir = opts.dir ?? batchDir(opts.home, opts.project)
  // Never the checkout, and never outside Tade's own folder for the project:
  // what follows checks out over and cleans whatever is here.
  const own = resolve(projectDir(opts.home, opts.project)) + sep
  if (!resolve(dir).startsWith(own) || resolve(dir) === resolve(opts.root)) {
    return { problem: `${dir} is not a folder of Tade's own for ${opts.project}` }
  }
  if (!existsSync(join(dir, '.git'))) {
    const cloned = await git(
      opts.home,
      ['clone', '--quiet', '--shared', '--no-checkout', opts.root, dir],
      GIT_MS,
    )
    if (!cloned.ok)
      return { problem: `the batch tree could not be made: ${firstLine(cloned.stderr)}` }
  }
  const top = await git(dir, ['rev-parse', '--show-toplevel'], GIT_MS)
  if (!top.ok || resolve(top.stdout.trim()) !== resolve(dir)) {
    return { problem: `${dir} is not a repository of its own, so nothing was checked out in it` }
  }
  // Only a run of named paths brings one (`treeOfPaths`), and for itself alone.
  await rm(installedHook(dir), { force: true })
  for (const args of [
    ['checkout', '--quiet', '--detach', '--force', opts.commit],
    // Untracked files a run left: a batch reads exactly the commit. Ignored
    // ones stay — they are what the setup installed.
    ['clean', '-fdq'],
  ]) {
    const moved = await git(dir, args, GIT_MS)
    if (!moved.ok)
      return { problem: `git ${args[0]} in the batch tree failed: ${firstLine(moved.stderr)}` }
  }
  return { dir }
}

/**
 * The commit with the checkout's own copies of `paths` in it and nothing else
 * of the checkout's, put into the batch tree: its tree id, or why not. What a
 * commit of exactly those paths would hold, so a run there reads no other
 * agent's uncommitted file. It is git that puts it there — modes, links, what
 * is gone — through an index of its own, and its objects go into the batch
 * tree's store, never the checkout's. A path that never was is nothing.
 *
 * Mid-merge, the commit about to be made is not HEAD and those paths: git
 * refuses a commit of some paths during a merge, and what it makes is the
 * whole index — every file the merge brought in, staged, and the conflicts
 * resolved. So the paths go over a copy of the checkout's index then, not over
 * HEAD, which with only the named paths was a tree neither side ever held and
 * went red over the half of the merge nobody named. A conflict left unresolved
 * outside the paths is said rather than run over. A cherry-pick stopped on a
 * conflict is the same (`CHERRY_PICK_HEAD`). A revert is not: git commits
 * some paths during one, HEAD and those paths, which is what is built here.
 */
export async function withPathsOf(
  opts: { root: string; commit: string; paths: readonly string[] },
  dir: string,
): Promise<{ tree: string } | { problem: string }> {
  const made = await treeWithPaths(opts, join(dir, '.git', 'objects'))
  if ('problem' in made) return made
  const put = await git(dir, ['read-tree', '--reset', '-u', made.tree], GIT_MS)
  if (!put.ok) {
    return { problem: `the paths could not be put in the batch tree: ${firstLine(put.stderr)}` }
  }
  return made
}

/**
 * The tree `withPathsOf` puts in the batch tree, worked out and nothing else:
 * its objects into `objects` where one is given, the checkout's own store
 * where not — which is what a commit of it needs (`own-diff.ts`).
 */
export async function treeWithPaths(
  opts: { root: string; commit: string; paths: readonly string[] },
  objects?: string,
): Promise<{ tree: string } | { problem: string }> {
  let doing = ''
  for (const [head, what] of [
    ['MERGE_HEAD', 'merge'],
    ['CHERRY_PICK_HEAD', 'cherry-pick'],
  ] as const) {
    if ((await git(opts.root, ['rev-parse', '-q', '--verify', head], GIT_MS)).ok) {
      doing = what
      break
    }
  }
  let index = ''
  if (doing !== '') {
    const at = await git(
      opts.root,
      ['rev-parse', '--path-format=absolute', '--git-path', 'index'],
      GIT_MS,
    )
    if (!at.ok) {
      return {
        problem: `a ${doing} is in progress and its index could not be found: ${firstLine(at.stderr)}`,
      }
    }
    index = at.stdout.trim()
  }
  const made = await mkdtemp(join(tmpdir(), 'tade-paths-'))
  try {
    const env = {
      GIT_INDEX_FILE: join(made, 'index'),
      ...(objects ? { GIT_OBJECT_DIRECTORY: objects } : {}),
    }
    // Each step on its own line: in a pipe, a listing that failed would read
    // as nothing to bring, and the run would pass over a change it never saw.
    const ran = await runProgram(
      'sh',
      [
        '-c',
        [
          'set -e',
          'if [ -n "$3" ]; then cp "$3" "$GIT_INDEX_FILE"; else git read-tree "$1"; fi',
          'list=$2',
          'doing=$4',
          'shift 4',
          'git ls-files -z --cached --others --exclude-standard -- "$@" > "$list"',
          'git update-index -z --add --remove --replace --stdin < "$list"',
          'unmerged=$(git ls-files -u | cut -f2 | head -n 1)',
          'if [ -n "$unmerged" ]; then',
          '  echo "a $doing is in progress and $unmerged is still unmerged, and not among the paths" >&2',
          '  exit 1',
          'fi',
          'git write-tree',
        ].join('\n'),
        'sh',
        opts.commit,
        join(made, 'list'),
        index,
        doing,
        ...opts.paths,
      ],
      { cwd: opts.root, timeoutMs: GIT_MS, env: { ...process.env, ...env } },
    )
    const tree = ran.stdout.trim()
    if (ran.code !== 0 || tree === '') {
      return {
        problem: `the paths could not be read out of the checkout: ${ran.timedOut ? 'git ran out of time' : firstLine(ran.stderr)}`,
      }
    }
    return { tree }
  } finally {
    await rm(made, { recursive: true, force: true })
  }
}

/** What a shell runs itself, which no PATH holds: a command that starts with one is not read. */
const SHELL_OWN = new Set([
  '.',
  ':',
  '[',
  'cd',
  'command',
  'eval',
  'exec',
  'export',
  'set',
  'source',
  'test',
  'true',
  'false',
  'umask',
  'ulimit',
  'if',
  'for',
  'while',
  'case',
  'echo',
  'printf',
  'unset',
  'type',
  'hash',
])

/**
 * The program `command` starts with, where no folder on `path` holds it; null
 * where one does, or the command does not start with a plain name to look for
 * — a path, a shell word, anything quoted or expanded — which is run as
 * before rather than guessed at. Assignments in front of it are stepped over.
 */
export function missingProgram(command: string, path = process.env.PATH ?? ''): string | null {
  const words = command.trim().split(/\s+/)
  let word = words.shift()
  while (word !== undefined && /^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) word = words.shift()
  if (word === undefined || !/^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(word) || SHELL_OWN.has(word))
    return null
  // A program's file has an ending there (`PATHEXT`).
  if (process.platform === 'win32')
    return resolveCommand(word, { ...process.env, Path: undefined, PATH: path }) ? null : word
  const dirs = path.split(':').filter((dir) => dir !== '')
  return dirs.some((dir) => existsSync(join(dir, word))) ? null : word
}

/** Run the project's setup in the batch tree where its inputs changed. Null when it is ready. */
export async function prepared(
  opts: { config: Config; project: string; root: string; commit: string },
  dir: string,
): Promise<{ problem: string; missing?: string } | null> {
  const reading = readingOf(
    await sourcesIn(dir, opts.root),
    answersFor(opts.config, opts.project).prepare,
  )
  if (reading.files.length > 0) {
    await bringFiles({
      root: opts.root,
      worktree: dir,
      patterns: reading.files,
      link: reading.link,
    })
  }
  if (!reading.setup) return null
  // What the setup installs from, by blob: the same manifests and lockfiles
  // install the same tree, so a batch whose commit changed neither skips it.
  const listed = await git(dir, ['ls-tree', '-r', opts.commit], GIT_MS)
  const inputs = listed.ok
    ? listed.stdout
        .split('\n')
        .filter((line) => INSTALLS_FROM.test(line))
        .join('\n')
    : ''
  const key = `${reading.setup.command}\n${inputs}`
  const stamp = join(dir, '.git', 'tade-prepared')
  if (listed.ok && (await stampOf(stamp)) === key) return null
  // A setup may install the project's commit hook (agewright's does), which
  // would make the hook a check here only on the batches that ran it. Which
  // hook this tree holds is the run's own to say (`treeOfPaths`), so it is put
  // back as it was.
  // A program the setup needs and this user does not have is a skip, said
  // with what it lacks: run, it fails as `sh: pnpm: not found` on every batch.
  const missing = missingProgram(reading.setup.command)
  if (missing !== null) {
    return {
      problem: `the batch tree's setup (${reading.setup.command}) needs ${missing}, which is not on the PATH of the user Tade runs as`,
      missing,
    }
  }
  const hook = installedHook(dir)
  const hookWas = existsSync(hook) ? await readFile(hook) : null
  const ran = await runProgram('sh', ['-c', reading.setup.command], {
    cwd: dir,
    timeoutMs: reading.setup.deadline_s * 1_000,
  })
  if (hookWas === null) await rm(hook, { force: true })
  else await writeFile(hook, hookWas, { mode: 0o755 })
  if (ran.code !== 0) {
    return {
      problem: `the batch tree's setup (${reading.setup.command}) ${ran.timedOut ? 'ran out of time' : `failed: ${lastLine(ran.stderr || ran.stdout)}`}`,
    }
  }
  if (listed.ok) await writeFile(stamp, key)
  return null
}

/**
 * What a batch came to: its runs, or why it could not run — `busy` where
 * somebody's run had the tree, and `missing` naming the program its setup
 * needs that this machine's PATH does not have, so it is a skip rather than a
 * failure to try again every batch.
 */
export type Batch =
  | {
      runs: CheckLog[]
      /** The commit it ran at: HEAD as it was once the tree was this run's, for a run of `paths`. */
      commit?: string
      /** For a run of `paths`, the tree it read: that commit with the checkout's copies of them. */
      tree?: string
    }
  | { problem: string; busy?: boolean; missing?: string }

// A Node that cannot run TypeScript, for a project that runs its `.ts` on Node
// itself. Debian's and Ubuntu's `nodejs` package is built without it (22.22.1
// on Ubuntu 26.04: `process.features.typescript` is `false`), while its version
// clears every floor that only reads numbers. Every check then fails whatever
// was committed, and a red batch is narrowed to whichever covered commit comes
// first — a machine's fault put to an agent as its own. So it is asked before
// a batch, and said instead of run.
//
// Both halves are read, never guessed, and either one missing runs the batch
// as before: the answer is only `false` from the Node a check would find on
// PATH, and the project's own `package.json` at the commit has to run a `.ts`
// file with `node` (Tade's says `node scripts/coverage.ts`). A Node too old to
// have the flag at all is the project's floor to state, not this.

/**
 * A script that runs a TypeScript file on Node itself: `node scripts/coverage.ts`,
 * its flags (and a flag's value: `--import ./r.mjs`) before the file.
 */
const NODE_RUNS_TS =
  /(?:^|[\s;&|(])(node\s+(?:-[^\s;&|()]+(?:\s+[^-\s;&|()][^\s;&|()]*)?\s+)*[^-\s;&|()][^\s;&|()]*\.[cm]?ts)(?=$|[\s;&|)])/

/** The first of a manifest's scripts that runs a `.ts` file on Node, or null. */
export function runsTypeScriptOnNode(manifest: string): string | null {
  let scripts: unknown
  try {
    scripts = (JSON.parse(manifest) as { scripts?: unknown }).scripts
  } catch (err) {
    // A manifest that is not JSON says nothing about what it runs, and the
    // batch runs as before; anything else is not a reading of it.
    if (err instanceof SyntaxError) return null
    throw err
  }
  if (typeof scripts !== 'object' || scripts === null) return null
  for (const line of Object.values(scripts)) {
    const found = typeof line === 'string' ? NODE_RUNS_TS.exec(line) : null
    if (found?.[1]) return found[1]
  }
  return null
}

/**
 * Why a batch at `commit` would be red on this machine's Node whatever was
 * committed, or null where it would not or that cannot be told.
 */
export async function nodeWithoutTypeScript(opts: {
  root: string
  commit: string
  env?: NodeJS.ProcessEnv
}): Promise<string | null> {
  const asked = await runProgram(
    'node',
    ['-p', "[process.features.typescript, process.version, process.execPath].join(' ')"],
    { cwd: opts.root, timeoutMs: 10_000, ...(opts.env ? { env: opts.env } : {}) },
  )
  const [answer, version, ...where] = asked.stdout.trim().split(' ')
  if (asked.code !== 0 || answer !== 'false') return null
  const manifest = await git(opts.root, ['show', `${opts.commit}:package.json`], GIT_MS)
  const script = manifest.ok ? runsTypeScriptOnNode(manifest.stdout) : null
  if (script === null) return null
  return `the Node a check runs here (${version}, ${where.join(' ')}) is built without TypeScript, and this project runs .ts on Node itself (\`${script}\`), so every check would fail whatever was committed — Debian's and Ubuntu's nodejs package is built that way, and Node from nodejs.org or a version manager (mise, nvm, volta) is not`
}

/**
 * Where the batch tree's turn is held: beside the tree and never inside it,
 * where `git clean` would take it away.
 *
 * The tree is one folder that every full run of a shared checkout moves to its
 * own commit — the window's batch, its narrowing, and an agent's `checks_run`
 * before a push. Moved while somebody's suite is reading it, that suite reads
 * a different commit from the one it records, so whoever moves it holds this
 * for as long as they read it.
 */
function treeTurn(home: string, project: string): string {
  return join(projectDir(home, project), 'batch-turn')
}

/**
 * The batch tree's turn, waited for up to `waitMs`, or who has it.
 *
 * A place `by` kept for the machine goes on holding its turn while they wait
 * here, and for `HELD_MS` when they give up, as it does while a run waits for
 * its checkout (`runChecks`): left alone it stopped `HELD_MS` after it was
 * kept, and a suite that asked after them took the slot. Whoever has the
 * tree, waiting for the machine behind it, is let through, and so is whoever
 * has the checkout's lock while the tree's run waits for it: holding against
 * them would leave each waiting for the other. Anybody else behind it — a
 * shell's suite in the checkout — is not who it waits for, and waits its turn
 * (`holdKept`).
 */
export async function takeTree(
  opts: {
    home: string
    project: string
    root: string
    by?: string
    signal?: AbortSignal
    /** Told who has the tree at every look while this waits for it, its place in line already taken. */
    onTreeWait?: (held: LockHolder) => void
  },
  what: string,
  waitMs: number,
): ReturnType<typeof waitForRunLock> {
  const by = opts.by
  const tree = batchDir(opts.home, opts.project)
  const holding = by
    ? async (ms: number, held: LockHolder) =>
        holdKept(queueDir(opts.home), by, {
          waitingFor: [held, ...(await checkoutFor(opts, tree))],
          ms,
          now: Date.now,
        })
    : null
  // Its place in the tree's queue is kept for `by` when the wait runs out
  // (`as`, `takeBack`), as a run's is for the checkout's lock. Left behind, an
  // agent's checks_run with `wait` queued its 600 s behind a 40-minute related
  // run, asked again at the back, and a run asked for after it had the tree
  // first: eight times in two and a half hours, read as `wait` not queuing.
  const turn = await waitForRunLock(treeTurn(opts.home, opts.project), what, {
    waitMs,
    where: tree,
    ...(by ? { as: by } : {}),
    ...(holding || opts.onTreeWait
      ? {
          meanwhile: async (held: LockHolder) => {
            opts.onTreeWait?.(held)
            await holding?.(STILL_MS, held)
          },
        }
      : {}),
  })
  // Gone because whoever asked has gone, there is nobody to hold it for.
  if ('held' in turn && holding && !opts.signal?.aborted) await holding(HELD_MS, turn.held)
  return turn
}

/**
 * Whoever has the checkout's lock, while the tree's run waits for it — which
 * only the tree's run does from the tree — or nobody.
 */
async function checkoutFor(
  opts: { home: string; project: string },
  tree: string,
): Promise<LockHolder[]> {
  const records = recordsDir(opts.home, opts.project, null)
  const queued = await waitingAhead(runQueueDir(records), null)
  if (!queued.some((one) => one.where === tree)) return []
  const held = await heldBy(records)
  return held ? [held] : []
}

export function treeBusy(held: LockHolder, project: string): string {
  const since = held.at ? ` (since ${held.at})` : ''
  return `checks of ${project} are already running in its own tree: ${held.what || 'something'}${since}. Wait for them rather than starting a second run.`
}

/**
 * The full checks at `commit`, in the batch tree, recorded as the checkout's.
 *
 * The window's batch never waits (`waitMs` 0): one that would queue behind an
 * agent's run is a batch for the next look. An agent's `checks_run` without
 * `related`, in a shared checkout whose full checks are batched, comes here
 * too, with its own name as `by` and a wait: what it is about to push is HEAD,
 * and the checkout holds other agents' uncommitted files, which a run there
 * reads and goes red over. So does its related run of named `paths`, for the
 * same reason, over HEAD and those paths — HEAD as it is once the tree is ours,
 * since the paths are read then too and an older commit under them would be a
 * tree nobody is about to commit.
 */
export async function runBatch(opts: {
  config: Config
  home: string
  /** $HOME, so a tail says `~`. */
  userHome: string
  project: string
  root: string
  commit: string
  /** Who asked: `batch` for the window's batch, a task for an agent's run. */
  by?: string
  /** Whose change the clean tree held, where the caller verified that ownership. */
  attributeTo?: string
  only?: readonly string[]
  /** The related run of these, as they are in the checkout, instead of the full checks. */
  paths?: readonly string[]
  waitMs?: number
  /** Asked by an agent, which is told of no other project's run (`RunRequest.ownOnly`). */
  ownOnly?: boolean
  signal?: AbortSignal
  onWait?: (ahead: Holders) => void
  /** Told who has the batch tree, at every look while this waits for it in line (`takeTree`). */
  onTreeWait?: (held: LockHolder) => void
  onRun?: (run: CheckRun) => void
}): Promise<Batch> {
  const paths = opts.paths ?? []
  const without = await nodeWithoutTypeScript({ root: opts.root, commit: opts.commit })
  if (without !== null) return { problem: without }
  const waitMs = opts.waitMs ?? 0
  const deadline = Date.now() + waitMs
  const what = paths.length > 0 ? 'related checks' : 'full checks'
  const turn = await takeTree(opts, `${what} at ${opts.commit.slice(0, 8)}`, waitMs)
  if ('held' in turn) {
    const problem = treeBusy(turn.held, opts.project)
    // Where it stands in line, once it has waited at all (`inLineSaid`).
    const place = waitMs > 0 ? inLineSaid(turn.ahead) : ''
    return { problem: place ? `${problem} ${place}` : problem, busy: true }
  }
  // Had and then given up at the deadline for the machine or the checkout, the
  // tree is given up with its place kept (`giveUp`), as the checkout's lock is
  // in `runChecks`. Let go instead, the place it had queued for since 09:08 went
  // with it: a run that asked later had the tree 42 s after, and every asking
  // again from then on was at the back, for over an hour (12 Dec).
  let gaveUp = false
  try {
    const commit = paths.length > 0 ? await headOf(opts.root) : opts.commit
    if (typeof commit !== 'string') return commit
    const tree = await (paths.length > 0
      ? treeOfPaths({ ...opts, commit, paths })
      : treeAt({ ...opts, commit }))
    if ('problem' in tree) return tree
    const read = 'tree' in tree && typeof tree.tree === 'string' ? { tree: tree.tree } : {}
    const runs = await runProjectChecks({
      config: opts.config,
      project: opts.project,
      worktree: opts.root,
      runIn: tree.dir,
      commit,
      by: opts.by ?? BATCH_BY,
      ...(opts.attributeTo ? { attributeTo: opts.attributeTo } : {}),
      home: opts.userHome,
      tadeHome: opts.home,
      waitMs: Math.max(0, deadline - Date.now()),
      ...(opts.only ? { only: opts.only } : {}),
      ...(paths.length > 0 ? { related: true, paths } : {}),
      ...(opts.ownOnly ? { ownOnly: true } : {}),
      ...(opts.signal ? { signal: opts.signal } : {}),
      ...(opts.onWait ? { onWait: opts.onWait } : {}),
      ...(opts.onRun ? { onRun: opts.onRun } : {}),
    })
    return { runs, commit, ...read }
  } catch (err) {
    // Busy — somebody's run has the checkout or the machine — is the ordinary
    // case and the next look's to try again; anything else is said.
    if (err instanceof RunnerError) {
      // Gone because whoever asked has gone, there is nobody to keep it for.
      gaveUp = err.trouble === 'busy' && opts.signal?.aborted !== true
      return { problem: err.message, busy: err.trouble === 'busy' }
    }
    throw err
  } finally {
    await (gaveUp ? turn.giveUp() : turn.release())
  }
}

/** Where git keeps a commit hook nobody committed, as the reading looks for it (`readHooks`). */
function installedHook(root: string): string {
  return join(root, '.git', 'hooks', 'pre-commit')
}

async function headOf(root: string): Promise<string | { problem: string }> {
  const head = await git(root, ['rev-parse', '--verify', 'HEAD'], GIT_MS)
  return head.ok
    ? head.stdout.trim()
    : { problem: `HEAD could not be read: ${firstLine(head.stderr)}` }
}

/** The batch tree at the commit with the checkout's `paths` in it, prepared. */
async function treeOfPaths(opts: {
  config: Config
  home: string
  project: string
  root: string
  commit: string
  paths: readonly string[]
}): Promise<BatchTree | { dir: string; tree: string }> {
  const at = await checkedOutAt(opts)
  if ('problem' in at) return at
  const put = await withPathsOf(opts, at.dir)
  if ('problem' in put) return put
  // A hook kept in `.git/hooks` is in no commit and no clone has it: left
  // behind, the quick look would be without the check a commit is held to.
  const hook = installedHook(opts.root)
  if (existsSync(hook)) {
    await mkdir(dirname(installedHook(at.dir)), { recursive: true })
    await copyFile(hook, installedHook(at.dir))
  }
  // By the tree with the paths in it: a manifest among them is a new install.
  return (await prepared({ ...opts, commit: put.tree }, at.dir)) ?? { ...at, tree: put.tree }
}

/** One commit a batch covered: what it is, and whose by its trailer. */
export interface CoveredCommit {
  commit: string
  /** Its `Tade-Task:` trailer, or Tade's own record: whose it is, never guessed. Null is unattributed. */
  task: string | null
  subject: string
}

/**
 * What a batch at HEAD covered: every commit since the last full run that was
 * green, oldest first, with that run's commit as the base. Where no green run
 * is an ancestor, the last `MOST_COVERED` and the commit before them, said.
 */
export async function coveredBy(opts: {
  config: Config
  home: string
  project: string
  root: string
  head: string
}): Promise<{ base: string | null; green: boolean; commits: CoveredCommit[]; cut: boolean }> {
  const read = await readChecks({
    name: opts.project,
    root: opts.root,
    test: answersFor(opts.config, opts.project).test_command,
    chosen: checksFor(opts.config, opts.project).run_here,
  })
  const plan = planFor(read.checks)
  const runs = followRenames(read.checks, await readRuns(recordsDir(opts.home, opts.project, null)))
  const tried = new Set<string>()
  let base: string | null = null
  for (const run of [...runs].reverse()) {
    if (run.commit === opts.head || tried.has(run.commit) || tried.size >= 20) continue
    tried.add(run.commit)
    if (rollup(plan, runs, run.commit).state !== 'pass') continue
    const ancestor = await git(
      opts.root,
      ['merge-base', '--is-ancestor', run.commit, opts.head],
      GIT_MS,
    )
    if (ancestor.ok) {
      base = run.commit
      break
    }
  }
  const range = base ? `${base}..${opts.head}` : opts.head
  const log = await git(
    opts.root,
    [
      'log',
      '--no-color',
      '--first-parent',
      '-n',
      String(MOST_COVERED + 1),
      '--format=%H%x00%(trailers:key=Tade-Task,valueonly,separator=%x2C)%x00%s%x00',
      range,
    ],
    GIT_MS,
  )
  const fields = log.ok ? log.stdout.split('\0') : []
  const { commits: recorded } = await readAttribution(opts.home)
  const commits: CoveredCommit[] = []
  for (let i = 0; i + 2 < fields.length; i += 3) {
    const commit = (fields[i] ?? '').trim()
    if (!/^[0-9a-f]{40}$/.test(commit)) continue
    const task = taskOfCommit(commit, fields[i + 1]?.split(',')[0], recorded)
    commits.push({ commit, task, subject: (fields[i + 2] ?? '').trim() })
  }
  commits.reverse()
  const green = base !== null
  const cut = !green && commits.length > MOST_COVERED
  if (!green && commits.length > 0) {
    // No green run to start from: the oldest listed is the base, unverified,
    // and the narrowing runs the failing tests there before it blames anyone.
    base = commits.shift()?.commit ?? null
  }
  return { base, green, commits, cut }
}

/** What runs again at each commit to narrow one failing check, or why nothing can. */
export function narrowingCommand(
  failed: CheckLog,
  checks: readonly Check[],
): { run: string; files: string[] } | { cannot: string } {
  const related = checks.find((check) => check.related)
  // What the record says failed, from all the run printed, before what its tail names.
  const files = [
    ...(failed.failing?.files ?? []),
    ...readOutcome(failed.tail, { places: 40 }).places.map((place) => place.path),
  ]
  const tests = testsIn(files)
  if (related && tests.length > 0) {
    return { run: `${related.run} ${tests.map(shellQuote).join(' ')}`, files: tests }
  }
  const check = checks.find((one) => one.id === failed.check)
  const seconds =
    failed.startedAt && failed.finishedAt
      ? (Date.parse(failed.finishedAt) - Date.parse(failed.startedAt)) / 1000
      : Number.POSITIVE_INFINITY
  // A cheap check runs again whole; the suite only by the tests that failed,
  // and where it named none — a coverage floor, a crash before any test — it
  // cannot be narrowed, which is said.
  if (check && seconds <= 120) return { run: check.run, files: [] }
  return {
    cannot: related
      ? `${failed.check} failed without naming a test that failed, so there is nothing to run again on its own`
      : `${failed.check} takes minutes and the project says no way to run part of it`,
  }
}

/** The test files among `paths`, each once, in the order first named. */
function testsIn(paths: readonly string[]): string[] {
  return [...new Set(paths.filter((path) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(path)))]
}

/** The test files a run's output names as failing, read from all of it. */
export function failingTestsIn(output: string): string[] {
  return testsIn(failingFilesIn(output))
}

/** A narrowed red batch: what each commit said, whose it is, and every step taken. */
export interface Narrowed {
  narrowing: Narrowing
  culprit: Culprit
  steps: string[]
}

/**
 * Run `command` again at the commits a red batch covered, halving, until it is
 * clear whose commit broke it. Holds one of the machine's slots throughout:
 * these are the suite's own tests, and they starve the same way.
 */
export async function narrowRed(opts: {
  config: Config
  home: string
  project: string
  root: string
  /**
   * The commit before the batch. Run again like the rest, even where a full
   * run passed there: that run says what the machine was then, and a harness
   * or tool updated since fails the tests at the base as much as at HEAD.
   */
  base: string
  commits: readonly string[]
  command: string
  /**
   * The tests the batch failed, which `command` runs again: a run that fails
   * a different set, or names none, means no commit can be named.
   */
  failing?: readonly string[]
  waitMs?: number
}): Promise<Narrowed> {
  let narrowing: Narrowing = {
    commits: [opts.base, ...opts.commits],
    tried: {},
    ...(opts.failing && opts.failing.length > 0 ? { failing: opts.failing } : {}),
  }
  const steps: string[] = []
  const waitMs = opts.waitMs ?? 30 * 60_000
  const deadline = Date.now() + waitMs
  // The tree before the machine, as every full run takes them, so two runs
  // never each hold one and wait for the other.
  const turn = await takeTree(opts, `narrowing a red batch of ${opts.project}`, waitMs)
  if ('held' in turn) {
    return {
      narrowing,
      culprit: {
        commit: null,
        because: 'the batch tree stayed in use, so nothing was run again',
      },
      steps,
    }
  }
  const slot = await waitForMachineSlot(
    opts.home,
    opts.config.checks.suites,
    { what: `narrowing a red batch of ${opts.project}`, where: batchDir(opts.home, opts.project) },
    { waitMs: Math.max(0, deadline - Date.now()) },
  ).catch(async (err: unknown) => {
    // Let go so the tree is not held for ever, and the machine's trouble is
    // still the one said, before the tree's own.
    await turn.release().catch((also: unknown) => {
      throw new Error(
        `${messageOf(err)}, and the batch tree could not be let go: ${messageOf(also)}`,
      )
    })
    throw err
  })
  if ('held' in slot) {
    await turn.release()
    return {
      narrowing,
      culprit: { commit: null, because: 'the machine stayed busy, so nothing was run again' },
      steps,
    }
  }
  try {
    for (let commit = nextToTry(narrowing); commit; commit = nextToTry(narrowing)) {
      const second = narrowing.tried[commit] !== undefined
      const where = `${commit.slice(0, 8)}${second ? ', a second time' : ''}`
      const tree = await treeAt({ ...opts, commit })
      if ('problem' in tree) {
        narrowing = withLook(narrowing, commit, { tried: 'cannot' })
        steps.push(`${where}: could not be checked out — ${tree.problem}`)
        continue
      }
      const ran = await runProgram('sh', ['-c', opts.command], {
        cwd: tree.dir,
        env: {
          ...commandsEnv(opts.config, opts.project, process.env).env,
          [SLOT_ENV]: slot.path,
        },
        timeoutMs: NARROW_MS,
      })
      const said: Tried =
        ran.timedOut || ran.missing || ran.code === 127
          ? 'cannot'
          : ran.code === 0
            ? 'green'
            : 'red'
      const named = said === 'red' ? failingTestsIn(`${ran.stdout}\n${ran.stderr}`) : []
      narrowing = withLook(narrowing, commit, {
        tried: said,
        ...(named.length > 0 ? { named } : {}),
      })
      steps.push(
        `${where}: ${said === 'green' ? 'passed' : said === 'red' ? `failed${named.length > 0 ? ` (${named.join(', ')})` : ''}` : `could not run (${ran.timedOut ? 'out of time' : lastLine(ran.stderr)})`}`,
      )
    }
  } finally {
    await slot.release()
    await turn.release()
  }
  return { narrowing, culprit: culpritOf(narrowing), steps }
}

/** What the last setup was run for; null where it never ran here. */
async function stampOf(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

function firstLine(text: string): string {
  return text.trim().split('\n')[0] ?? ''
}

function lastLine(text: string): string {
  return text.trim().split('\n').at(-1) ?? ''
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
