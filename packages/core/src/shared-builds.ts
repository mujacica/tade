import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { isFullPath } from './paths.ts'
import { shellQuoted } from './search-fence.ts'

// One build folder per project (`projects.<name>.builds.shared`).
//
// On 27 Dec `~/tade-mobile/DerivedData` was 4.1 GB and Xcode's own
// DerivedData another 4.7 GB in nine folders, one per worktree an agent built
// in, and agents shared the rest through a sentence in a prompt ("don't build
// in the shared DerivedData while it holds the Xcode lock"). So a project may
// name one folder its builds go in, and Tade hands it to each of its agents:
//
// - **Declared, never sniffed** (`BUILD_TOOLS`): each tool says how it is told
//   where to build — an option Tade adds to its command line
//   (`xcodebuild -derivedDataPath`), an environment variable
//   (`CARGO_TARGET_DIR`), or both — and the subfolder of the shared one it
//   builds in. A tool nobody declared is never handed the folder.
// - **A lock per folder, held through Tade** (`buildLockPath`), claimed the way
//   the checks lock a checkout (`@tade/checks-core`'s `claim`), by a small
//   program that waits its turn and then runs the build (`@tade/workbench`'s
//   `build-lock.ts`). Only where a tool does not lock its own folder: Cargo
//   does, Xcode does not.
// - **Swept when nobody built in it for a day**: whoever hands a build the
//   folder writes `USED_STAMP` in it first, which is also what says the
//   folder is Tade's to take — a folder without one is never removed, whatever
//   the shared path names (`@tade/workbench`'s `sweep.ts`).
//
// The harness's `bash` puts `buildsPrelude` in front of each command, as it
// does the search fence: shell functions, so the agent types `xcodebuild` and
// the function adds the option. A script that runs the tool itself goes past
// the function, and still has the environment variables. A command that
// names its own folder, or is no build at all (`asWritten`), runs as written.
//
// Pure but for hashing a path: no I/O, no clock reads, no async.

/** How one build tool is told where to build. */
export interface BuildTool {
  /** The program, as the agent types it: a shell function of this name goes in front. */
  program: string
  /** The option that names the folder, added before the agent's own arguments; null for none. */
  option: string | null
  /** The variable that names the folder, set for the whole agent; null for none. */
  env: string | null
  /** The subfolder of the shared folder this tool builds in. */
  folder: string
  /** Whether Tade holds a lock on the folder while it builds: false where the tool locks its own. */
  locks: boolean
  /** Arguments that mean the command is no build, or names its own folder: run as written. */
  asWritten: readonly string[]
}

/**
 * The tools a shared build folder is handed to. The table is the extension
 * point: a tool is added here with how it is told, and nowhere else.
 */
export const BUILD_TOOLS = {
  xcode: {
    program: 'xcodebuild',
    option: '-derivedDataPath',
    env: null,
    folder: 'DerivedData',
    // Two xcodebuilds in one DerivedData corrupt its build database.
    locks: true,
    asWritten: [
      '-derivedDataPath',
      '-version',
      '-showsdks',
      '-list',
      '-usage',
      '-help',
      '-license',
      '-exportArchive',
      '-checkFirstLaunchStatus',
      '-runFirstLaunch',
    ],
  },
  cargo: {
    program: 'cargo',
    option: null,
    env: 'CARGO_TARGET_DIR',
    folder: 'cargo',
    // Cargo waits for its own lock on a target folder ("Blocking waiting for file lock").
    locks: false,
    asWritten: [],
  },
} as const satisfies Record<string, BuildTool>

export type BuildToolName = keyof typeof BUILD_TOOLS

/** The file a build handed the folder writes first: when it was last used, and that it is Tade's. */
export const USED_STAMP = '.tade-used'

/** How long nobody may have built in a shared folder before the sweep may take it. */
export const BUILDS_IDLE_MS = 86_400_000

/** Each declared tool's folder under a shared one. */
export function sharedBuildFolders(shared: string): { tool: BuildToolName; folder: string }[] {
  return (Object.keys(BUILD_TOOLS) as BuildToolName[]).map((tool) => ({
    tool,
    folder: join(shared, BUILD_TOOLS[tool].folder),
  }))
}

/** Where the lock on one build folder is kept: in Tade's home, never in the folder. */
export function buildLockPath(home: string, folder: string): string {
  const which = createHash('sha256').update(resolve(folder)).digest('hex').slice(0, 16)
  return join(home, 'builds', `${which}.lock`)
}

/** One tool as an agent is handed it. */
export interface HandedBuild {
  program: string
  option: string | null
  folder: string
  /** The lock to wait for, or null where the tool locks its own folder. */
  lock: string | null
  asWritten: readonly string[]
}

/** What an agent's shell is handed: the program that waits for a lock, and the tools. */
export interface HandedBuilds {
  /** The Node that runs `script`. */
  node: string
  /** The program that takes the lock, stamps the folder and runs the build. */
  script: string
  /** Who a lock is held for: the task. */
  what: string
  tools: HandedBuild[]
}

/**
 * What one agent of a project with a shared build folder is handed: the
 * variables to set, and the tools for its shell (`buildsPrelude`).
 */
export function sharedBuildsFor(input: {
  home: string
  shared: string
  node: string
  script: string
  task: string
}): { env: Record<string, string>; handed: HandedBuilds } {
  const env: Record<string, string> = {}
  const tools: HandedBuild[] = []
  for (const { tool, folder } of sharedBuildFolders(input.shared)) {
    const one: BuildTool = BUILD_TOOLS[tool]
    if (one.env) env[one.env] = folder
    tools.push({
      program: one.program,
      option: one.option,
      folder,
      lock: one.locks ? buildLockPath(input.home, folder) : null,
      asWritten: one.asWritten,
    })
  }
  return { env, handed: { node: input.node, script: input.script, what: input.task, tools } }
}

/**
 * The tools back out of the environment: none where none were handed. Tade
 * writes it, so one that does not read is thrown with why — never taken for
 * none, which would put every build back in its own folder without a word.
 */
export function buildsIn(text: string | undefined): HandedBuilds | null {
  if (!text) return null
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    throw new Error(`the shared build folder Tade handed this agent does not read: ${String(err)}`)
  }
  const said = raw as Partial<HandedBuilds> | null
  if (
    typeof said?.node !== 'string' ||
    typeof said.script !== 'string' ||
    typeof said.what !== 'string' ||
    !Array.isArray(said.tools)
  ) {
    throw new Error('the shared build folder Tade handed this agent is not what Tade writes')
  }
  const tools = said.tools.filter(
    (one): one is HandedBuild =>
      typeof one?.program === 'string' &&
      /^[A-Za-z_][A-Za-z0-9_-]*$/.test(one.program) &&
      (one.option === null || typeof one.option === 'string') &&
      typeof one.folder === 'string' &&
      isFullPath(one.folder) &&
      (one.lock === null || typeof one.lock === 'string') &&
      Array.isArray(one.asWritten) &&
      one.asWritten.every((word: unknown) => typeof word === 'string'),
  )
  return { node: said.node, script: said.script, what: said.what, tools }
}

/**
 * The shell functions that hand each tool its folder, for bash, to go in front
 * of a command: one line, empty for none. A command with any of its tool's
 * `asWritten` arguments runs as written. Otherwise a locked tool runs through
 * the lock program — which waits its turn, stamps the folder and runs it with
 * the option added — and any other has its folder stamped by the shell first.
 */
export function buildsPrelude(handed: HandedBuilds | null): string {
  if (!handed || handed.tools.length === 0) return ''
  const q = shellQuoted
  const fns = handed.tools.map((one) => {
    const asWritten =
      one.asWritten.length > 0
        ? `local a; for a in "$@"; do case $a in ${one.asWritten.map(q).join('|')}) command ${one.program} "$@"; return;; esac; done; `
        : ''
    const option = one.option ? ` ${q(one.option)} ${q(one.folder)}` : ''
    const runs = one.lock
      ? `${q(handed.node)} ${q(handed.script)} ${q(one.lock)} ${q(one.folder)} ${q(handed.what)} -- ${one.program}${option} "$@"`
      : `mkdir -p -- ${q(one.folder)} 2>/dev/null && : > ${q(`${one.folder}/${USED_STAMP}`)} 2>/dev/null; command ${one.program}${option} "$@"`
    return `${one.program}(){ ${asWritten}${runs}; }`
  })
  return `${fns.join('; ')}\n`
}

/** What an agent of a project with a shared build folder is told. */
export function buildsTold(shared: string): string {
  const said = sharedBuildFolders(shared).map(({ tool, folder }) => {
    const one: BuildTool = BUILD_TOOLS[tool]
    const how = [
      one.option ? `\`${one.program}\` is given \`${one.option} ${folder}\`` : null,
      one.env ? `\`${one.env}\` is ${folder}` : null,
    ].filter((part) => part !== null)
    return `${how.join(' and ')}${one.locks ? ', and waits its turn for it' : ''}`
  })
  return `This project's builds share one folder, ${shared}: ${said.join('; ')}. Build there rather than in a folder of your own, and pass no build folder of your own. A folder nobody has built in for a day is cleaned up.`
}

/**
 * Why a shared build folder is kept rather than swept, or null where it may
 * go: **only one a build Tade handed it stamped**, so a folder somebody else
 * made where the shared path points is never taken; not while somebody holds
 * its lock; and not until nothing in it — the stamp, the folder or what is
 * directly in it — changed for `BUILDS_IDLE_MS`.
 */
export function buildFolderKept(
  look: { stamped: boolean; held: string | null; touched: number },
  now: number,
): string | null {
  if (!look.stamped) return `nothing Tade handed it built there (no ${USED_STAMP})`
  if (look.held !== null) return `${look.held} is building in it`
  if (now - look.touched < BUILDS_IDLE_MS) return 'somebody built in it within a day'
  return null
}
