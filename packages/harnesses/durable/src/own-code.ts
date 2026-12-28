import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { lastingNode } from '@tade/core'

// Whether the agent host still runs the code on disk, and when it should start again on it.
//
// Node loads a module once, and the host lives as long as it holds an agent (`host.ts`) — on a
// busy machine for days. So a fix to the harness reached no agent until the host happened to end:
// a model that wrote Tade's tool prefix twice (`mcp__pi__mcp__pi__checks_run`) was answered
// `tool_unavailable` hours after `piToolName` resolved that very spelling, by a host started the
// day before. Here the host notes what its code was as it starts, looks again on a slow beat, and
// once the code has changed — settled, loading, and with its agents quiet — hands them to a host
// it starts on the new code, as it does when it throws. That is a restart and nothing else: every
// store carries on from its last committed step and every command from its keeper, so it changes
// nothing of the person's.
//
// **Settled**: the same changed stamp on two looks in a row, so an agent's edit in the middle of
// a burst is never what is loaded. **Loading**: the new code is imported in a child first; code
// that does not load is said in the log and the host keeps what it runs, until the code changes
// again. **Quiet**: no agent mid-turn, waited for at most `QUIET_AT_MOST_MS` — a busy machine is
// never all quiet, and a restart mid-turn costs a model call made again. An installed Tade the same:
// `tade update` moves its files under a running host just as a commit does.

/** How often the host looks at its code. */
export const LOOK_EVERY_MS = 60_000
/**
 * How long a change waits for every agent to be between turns before it goes anyway, counted from
 * when it was first seen. Long, because a restart mid-turn asks the model again.
 */
export const QUIET_AT_MOST_MS = 2 * 3_600_000
/** How long the new code is given to load in a child before it counts as not loading. */
const LOAD_MS = 60_000

const here = (relative: string) => fileURLToPath(new URL(relative, import.meta.url))

/**
 * What the host runs of Tade's: this package's own code and the two workspace packages it loads.
 * The same paths in a checkout and in the published tarball, which keeps `packages/<name>/src`.
 */
export const HOST_CODE: readonly string[] = [
  here('./'),
  here('../vendor/'),
  here('../../core/src/'),
  here('../../../core/src/'),
  // A dependency moved by an install, in a checkout; absent from the tarball, so never a change.
  // Not this package's `package.json`: the tarball has none (`stage` refuses a second one), and a
  // dependency added to it moves this lockfile too.
  here('../../../../pnpm-lock.yaml'),
]

/** `.ts` here, `.js` in the published tarball, which renames every file (`cut-a-release`). */
const EXT = import.meta.url.endsWith('.ts') ? '.ts' : '.js'

/** Every module the host imports, imported in a child to see that the code on disk loads. */
const HOST_MODULES: readonly string[] = [
  './agent',
  './calls',
  './folder-block',
  './host-wire',
  './lane-view',
  '../vendor/pi-claude-code/claude-cli',
].map((relative) => new URL(`${relative}${EXT}`, import.meta.url).href)

/**
 * A fingerprint of the files under `roots`: each file's path, size and modification time, so a
 * look is a `stat` a file and reads nothing. A root that is not there counts as not there.
 */
export async function codeStamp(roots: readonly string[]): Promise<string> {
  const lines: string[] = []
  for (const root of roots) {
    let top: Awaited<ReturnType<typeof stat>>
    try {
      top = await stat(root)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
      lines.push(`${root}\0absent`)
      continue
    }
    const files = top.isDirectory()
      ? (await readdir(root, { recursive: true, withFileTypes: true }))
          .filter((one) => one.isFile() && !join(one.parentPath, one.name).includes('node_modules'))
          .map((one) => join(one.parentPath, one.name))
      : [root]
    for (const file of files) {
      try {
        const one = await stat(file)
        lines.push(`${file}\0${one.size}\0${one.mtimeMs}`)
      } catch (err) {
        // Gone between listing and looking: an edit in progress, which the next look settles.
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
      }
    }
  }
  return createHash('sha1').update(lines.sort().join('\n')).digest('hex')
}

/**
 * Whether the host's code on disk loads: null where it does, else why not, in a line. In a child,
 * so nothing of it is loaded here: `host` is parsed and never run — importing it would start a
 * host — and every module it imports is imported. Parsed by stripping its types, which reads the
 * whole of it, because `node --check` reads a `.ts` file as JavaScript and passes what is not.
 */
export async function codeLoads(
  host: string,
  modules: readonly string[] = HOST_MODULES,
): Promise<string | null> {
  const parse = host.endsWith('.ts')
    ? [
        `const { readFileSync } = await import('node:fs')`,
        `const { stripTypeScriptTypes } = await import('node:module')`,
        `stripTypeScriptTypes(readFileSync(${JSON.stringify(host)}, 'utf8'))`,
      ]
    : []
  const script = [...parse, ...modules.map((url) => `await import(${JSON.stringify(url)})`)]
  const node = lastingNode()
  // The published tarball's `.js` is JavaScript, which `--check` reads as it is.
  const checked = host.endsWith('.ts') ? null : await ranClean([node, '--check', host])
  return checked ?? ranClean([node, '--no-warnings', '--input-type=module', '-e', script.join(';')])
}

/** Run a command to its end within `LOAD_MS`: null where it ended with 0, else why not. */
function ranClean([command = '', ...args]: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ['ignore', 'ignore', 'pipe'] })
    let said = ''
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      said = (said + chunk).slice(-4000)
    })
    const late = setTimeout(() => {
      child.kill('SIGKILL')
      resolve(`it did not load within ${LOAD_MS / 1000}s`)
    }, LOAD_MS)
    child.once('error', (err) => {
      clearTimeout(late)
      resolve(err.message)
    })
    child.once('close', (code) => {
      clearTimeout(late)
      if (code === 0) return resolve(null)
      const why = said.split('\n').find((line) => /Error/.test(line)) ?? `it exited ${code}`
      resolve(why.trim())
    })
  })
}

export interface CodeWatchDeps {
  /** The fingerprint of the host's code now (`codeStamp`). */
  stamp(): Promise<string>
  /** Whether the code now loads: null where it does (`codeLoads`). */
  loads(): Promise<string | null>
  /** Whether no agent the host holds is in the middle of a turn. */
  quiet(): boolean
  now(): number
  log(text: string): void
}

/** The host's look at its own code: `look` says when to start again on the code on disk. */
export class CodeWatch {
  private readonly deps: CodeWatchDeps
  /** What the host started on; null until noted, and for ever where it could not be. */
  private started: string | null = null
  /** The changed stamp the last look saw. */
  private seen: string | null = null
  /** When a look first saw the code changed: what the wait for quiet is counted from. */
  private owedSince: number | null = null
  /** The last stamp whose code was loaded in a child, and what that said. */
  private checked: { stamp: string; why: string | null } | null = null

  constructor(deps: CodeWatchDeps) {
    this.deps = deps
  }

  /** Note the code the host starts on. One that cannot be read is said, and never looked at again. */
  async begin(): Promise<void> {
    try {
      this.started = await this.deps.stamp()
    } catch (err) {
      this.deps.log(
        `could not read its own code, so it never starts again on new code: ${(err as Error).message}`,
      )
    }
  }

  /** Look again: true once the host should hand its agents to a host on the code on disk. */
  async look(): Promise<boolean> {
    if (this.started === null) return false
    const now = await this.deps.stamp()
    if (now === this.started) {
      this.seen = null
      this.owedSince = null
      return false
    }
    this.owedSince ??= this.deps.now()
    if (this.seen !== now) {
      // Changed since the last look: not settled yet.
      this.seen = now
      return false
    }
    if (this.checked?.stamp !== now) {
      const why = await this.deps.loads()
      this.checked = { stamp: now, why }
      if (why !== null) {
        this.deps.log(
          `its code changed but does not load, so it keeps the code it started on: ${why}`,
        )
      }
    }
    if (this.checked.why !== null) return false
    // Counted from the first change, so code that keeps changing never puts the restart off for ever.
    if (!this.deps.quiet() && this.deps.now() - this.owedSince < QUIET_AT_MOST_MS) return false
    return true
  }
}
