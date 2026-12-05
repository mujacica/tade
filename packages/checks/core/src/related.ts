import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { plain } from './outcome.ts'
import type { Check, CheckRun } from './port.ts'

// The tests a change touches, as a project says it runs them.
//
// A full suite answers "does all of it still work"; an agent finishing one
// change mostly needs "do the tests that import what I changed still pass",
// in a minute rather than in five. Which tests those are is the project's own
// answer, read like everything else here — out of what it already says, never
// worked out by Tade and never chosen by a model or a judge, because choosing
// what not to run is the opposite of adding caution.
//
// What it says is a script called `test:related` in its `package.json`: the
// one convention this reads, and only as a fact the file states. Given paths
// it runs the tests those paths touch; given none, the tests the uncommitted
// changes touch. Tade's own is `scripts/related.ts`, over vitest's import graph.
//
// It is never the suite. The check it becomes is `related`, never required and
// never in a full run (`planFor`), so a related run passing leaves the rollup
// where it was: `unknown` until the full checks have run at that tree.

/** The id the check always has. */
export const RELATED_ID = 'related'

/** The script it is read from. */
export const RELATED_SCRIPT = 'test:related'

/** Lockfiles, and the program each one says runs this project's scripts. */
const MANAGERS: readonly (readonly [string, string])[] = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['package-lock.json', 'npm'],
]

const KNOWN = new Set(MANAGERS.map(([, manager]) => manager))

/**
 * The exit status a related run stands aside with: automake's and meson's
 * "skipped", a convention the project's script chooses to use, not one Tade
 * made up.
 *
 * A change to a lockfile, a manifest or a file nearly everything imports picks
 * most of the suite. Run under the related name, that held the batch tree for
 * 40 minutes and timed out (pnpm-lock.yaml at e63fccfc). Meanwhile every other
 * agent's related run was refused, all to answer what the batch's full run
 * answers anyway. So a script that sees its selection is most of the suite says
 * why and exits with this status, and the run is `skipped` (`stoodAside`).
 * It is never `passed`: no test ran, so the related tests are not called green
 * anywhere. A commit needs only the commit hook then (`quickLook`), and the
 * full checks judge the change. Only a `related` check is read this way. A 77
 * from any other check is red like every other non-zero exit, because reading
 * may only ever narrow what Tade claims.
 */
export const STANDS_ASIDE = 77

/** Whether a run is a related run that stood aside for the full checks: nothing ran, nothing passed. */
export function stoodAside(run: Pick<CheckRun, 'state' | 'code'>): boolean {
  return run.state === 'skipped' && run.code === STANDS_ASIDE
}

/**
 * What a package manager adds after its script fails. These lines are about the
 * exit status, not the change: pnpm's `ELIFECYCLE`, npm's `npm error`, yarn's
 * `error Command failed` and its `info Visit` link, and bun's `error: script`.
 */
const MANAGER_SAID =
  /^\s*(?:\S*ELIFECYCLE\S*\s|npm (?:error|ERR!)|error:? (?:Command failed|script ".*" exited)|info Visit https:\/\/yarnpkg\.com)/

/**
 * Why a related run stood aside, in its script's own words: the last line it
 * printed that its package manager did not add. Null where it said nothing.
 */
export function asideSaid(tail: string): string | null {
  const line = plain(tail)
    .split('\n')
    .map((part) => part.trim())
    .filter((part) => part !== '' && !MANAGER_SAID.test(part))
    .at(-1)
  return line ? line.slice(0, 200) : null
}

/**
 * How long a related run is given, and past this it has hung. A change to a hub
 * file touches most of the suite (456 to 630 of 784 files for `core/src/config.ts`
 * and its `index.ts`), which is given 20 minutes (`DEFAULT_MINUTES` in `ci.ts`), and a run that
 * size waits for the machine on its own clock, behind a suite that may take as long.
 */
const MINUTES = 40

/** What the reading found: the check, or nothing — and what it could not read, said. */
export interface RelatedReading {
  check: Check | null
  unread: string[]
}

const NOTHING: RelatedReading = { check: null, unread: [] }

/**
 * The project's related-tests check, or null where it says nothing about one.
 * Reads files and nothing else, like the rest of the reading, and a manifest
 * it cannot read is named in `unread` rather than read as one without the
 * script.
 */
export async function readRelated(root: string): Promise<RelatedReading> {
  let text: string
  try {
    text = await readFile(join(root, 'package.json'), 'utf8')
  } catch (err) {
    if (missing(err)) return NOTHING
    return {
      check: null,
      unread: [
        `package.json could not be read (${said(err)}), so ${RELATED_SCRIPT} was not looked for`,
      ],
    }
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (err) {
    return {
      check: null,
      unread: [
        `package.json is not readable JSON (${said(err)}), so ${RELATED_SCRIPT} was not read`,
      ],
    }
  }
  if (typeof json !== 'object' || json === null) return NOTHING
  const raw = json as Record<string, unknown>
  const scripts = raw.scripts as Record<string, unknown> | undefined
  if (typeof scripts?.[RELATED_SCRIPT] !== 'string' || scripts[RELATED_SCRIPT].trim() === '') {
    return NOTHING
  }
  const manager = await managerOf(root, raw.packageManager)
  return {
    check: {
      id: RELATED_ID,
      title: 'Tests the change touches',
      run: `${manager} run ${RELATED_SCRIPT}`,
      // It holds its own turn, through the project's runner: a run of a few
      // files goes straight through and one the size of the suite waits for
      // the machine (Tade's own does, in `test/one-suite.ts`).
      alone: false,
      minutes: MINUTES,
      required: false,
      related: true,
      from: `package.json › ${RELATED_SCRIPT}`,
    },
    unread: [],
  }
}

/** Which program runs the project's scripts: what it declares, then its lockfile, then npm. */
async function managerOf(root: string, declared: unknown): Promise<string> {
  const named = typeof declared === 'string' ? (declared.split('@')[0] ?? '') : ''
  if (KNOWN.has(named)) return named
  for (const [lockfile, manager] of MANAGERS) {
    const info = await stat(join(root, lockfile)).catch((err: unknown) => {
      if (missing(err)) return null
      throw err
    })
    if (info?.isFile()) return manager
  }
  return 'npm'
}

/** Nothing there, which is an answer; anything else is a look that failed. */
function missing(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

function said(err: unknown): string {
  return (
    (err as NodeJS.ErrnoException | null)?.code ??
    (err instanceof Error ? err.message : String(err))
  )
}
