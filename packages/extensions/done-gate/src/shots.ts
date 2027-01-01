import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile } from 'node:fs/promises'
import { join, posix, win32 } from 'node:path'
import { installLine, isShotName, scriptShell } from '@tade/core'
import type { ExtensionContext } from '@tade/extensions-core'
import { loadsIn, MOST, picked, screensSaid, sizeOf, TADE_SCREENS } from './screens.ts'

export { sizeOf }

// The screenshots a run is graded on: the task's work, rendered at phone
// (390 px) and desktop (1440 px), by the project's own way of shooting itself.
//
// Nothing here knows how to start somebody's app. A project says its own
// command (`extensions.done-gate.shoot`), run in the task's directory with the
// folder to write into as `$DONE_GATE_SHOTS`; Tade itself is recognised by its
// own browser harness (`packages/web/scripts/browser-desk.ts`, `--quick` is
// phone and desk), which already renders Away on its fixture world under the
// pinned Playwright. Where a project says nothing the run has no shots, says
// so, and the checker opens the `preview` address with its browser, or says
// what it cannot tell.

/** The Playwright and axe-core Tade's harness is held to (`packages/web/test/browser-plan.ts`). */
export const PLAYWRIGHT_AT = '1.64.1'
export const AXE_CORE = '4.14.0'

/** Where the pinned Playwright is kept unless the settings say: Tade's home. */
export function runnerDir(ctx: Pick<ExtensionContext, 'home' | 'settings'>): string {
  const said = ctx.settings.runner
  return typeof said === 'string' && said.trim() !== ''
    ? said.trim()
    : join(ctx.home, 'done-gate', 'runner')
}

/** The executable npm puts in the runner's bin folder for this shell. */
function installBin(dir: string, name: string, platform: NodeJS.Platform): string {
  const path = platform === 'win32' ? win32 : posix
  return path.join(dir, 'node_modules', '.bin', platform === 'win32' ? `${name}.cmd` : name)
}

/** The line that installs the pinned Playwright there. */
export function runnerInstall(dir: string, platform: NodeJS.Platform = process.platform): string {
  return installLine(
    [
      {
        command: 'npm',
        args: ['install', '--prefix', dir, `playwright@${PLAYWRIGHT_AT}`, `axe-core@${AXE_CORE}`],
      },
      { command: installBin(dir, 'playwright', platform), args: ['install', 'chromium'] },
    ],
    platform,
    shellWord,
  )
}

/**
 * Everything a run needs in the runner folder, as one command: the pinned
 * Playwright and axe-core that shoot, the pinned Playwright MCP the checker's
 * browser is, and each one's Chromium — Playwright's, and the headless shell
 * the MCP starts, which is its own Playwright's and a different build. What
 * the Install Playwright button types, in front of somebody.
 */
export function wholeInstall(
  dir: string,
  mcpAt: string,
  platform: NodeJS.Platform = process.platform,
): string {
  return installLine(
    [
      {
        command: 'npm',
        args: [
          'install',
          '--prefix',
          dir,
          `playwright@${PLAYWRIGHT_AT}`,
          `axe-core@${AXE_CORE}`,
          `@playwright/mcp@${mcpAt}`,
        ],
      },
      { command: installBin(dir, 'playwright', platform), args: ['install', 'chromium'] },
      {
        command: installBin(dir, 'playwright-mcp', platform),
        args: ['install-browser', '--only-shell', 'chromium'],
      },
    ],
    platform,
    shellWord,
  )
}

/** A path as one word in sh, bash, zsh and fish: as it is where it needs no quoting. */
export function shellWord(path: string): string {
  return /^[\w@%+=:,./~-]+$/.test(path) ? path : `'${path.replace(/'/g, `'\\''`)}'`
}

/** Tade's own harness, where a project is Tade. */
export const TADE_HARNESS = 'packages/web/scripts/browser-desk.ts'

/**
 * Its server's linking harness, shot beside it where it is there: linking an account happens
 * on a Tade Server's desk and in Slack, which the away view never draws, so a change to it
 * was judged on screens that could not show it (`tade/seamless-account-linking`, 26 Dec).
 */
export const TADE_LINKING = 'packages/server/scripts/browser-desk-linking.ts'

/**
 * A decision pressed in the Inbox, shot beside it where it is there: the away harness draws each
 * card unpressed, so an Inbox press that changes a setting was judged on screens that never
 * pressed one (`tade/inbox-press-changes-a-setting`, 30 Dec).
 */
export const TADE_INBOX_SETS = 'packages/web/scripts/browser-desk-inbox-sets.ts'

/**
 * What no other harness draws, shot beside them where it is there: a machine with several
 * orchestrators, an Inbox item with its files, and a background job opened. A change to the
 * first was judged on a laptop with one, and the server under it taken for an orchestrator
 * (`tade/machines-and-tades-redesign`, 1 Jan 2027).
 */
export const TADE_SCENES = 'packages/web/scripts/browser-desk-scenes.ts'

/** The command that shoots a project, or null where it says none and is not Tade. */
export function shootCommand(
  settings: Readonly<Record<string, unknown>>,
  project: string,
  root: string,
): string | null {
  const said = settings.shoot
  if (said && typeof said === 'object') {
    const one = (said as Record<string, unknown>)[project]
    const line = Array.isArray(one) ? one.join(' ') : typeof one === 'string' ? one : ''
    if (line.trim() !== '') return line.trim()
  }
  if (existsSync(join(root, TADE_HARNESS))) {
    const away = `node ${TADE_HARNESS} --quick --shots "$DONE_GATE_SHOTS"`
    // `;`, not `&&`: a red look at the away view still leaves the other screens drawn.
    const sets = [TADE_INBOX_SETS, TADE_SCENES]
      .filter((one) => existsSync(join(root, one)))
      .map((one) => `; node ${one} --shots "$DONE_GATE_SHOTS"`)
      .join('')
    return existsSync(join(root, TADE_LINKING))
      ? `${away}${sets}; TADE_SHOTS="$DONE_GATE_SHOTS" node ${TADE_LINKING}`
      : `${away}${sets}`
  }
  return null
}

/** The address the checker may open itself, where the settings give one for the project. */
export function previewOf(
  settings: Readonly<Record<string, unknown>>,
  project: string,
): string | null {
  const said = settings.preview
  if (!said || typeof said !== 'object') return null
  const one = (said as Record<string, unknown>)[project]
  return typeof one === 'string' && /^https?:\/\//.test(one) ? one : null
}

/** What shooting came to: the shots, by file name, or why there are none. */
export interface Shot {
  file: string
  /** `phone` or `desk`, read off the name the harness gave it, or `other`. */
  size: 'phone' | 'desk' | 'other'
  /** What is on it, and what its list has in it, where the harness said (`screens.ts`'s `Loaded`). */
  shows?: string
  items?: readonly string[]
}
/** `picked` says which shots were handed over and why those (`screens.ts`). */
export type Shots = {
  shots: Shot[]
  why: string | null
  picked?: string
  /** The shots of the screens the change draws, where that is known (`Picked.own`). */
  own?: string[] | null
}

/** Where a harness writes down what each shot loaded (`screens.ts`'s `Loaded`). */
export const LOADS_FILE = 'loads.json'

/**
 * Which shots are handed over, where nothing says what the work changed: the
 * light ones, phone and desk of each screen, at most `most` (`picked`).
 */
export function chosen(files: readonly string[], most = MOST): Shot[] {
  return picked(files, { most }).shots
}

/** How often the pictures so far are counted while a project shoots itself. */
const COUNT_MS = 1_000

/**
 * Say the pictures in a folder each time there are more, until the function handed back is called:
 * it answers why they could not be counted, or null.
 */
function watched(out: string, taken: (files: string[]) => void): () => string | null {
  let seen = 0
  let trouble: string | null = null
  let over = false
  const timer = setInterval(() => {
    readdir(out).then(
      (files) => {
        const pictures = files.filter(isShotName).sort()
        if (over || pictures.length <= seen) return
        seen = pictures.length
        taken(pictures)
      },
      (err: unknown) => {
        trouble = err instanceof Error ? err.message : String(err)
      },
    )
  }, COUNT_MS)
  timer.unref?.()
  return () => {
    over = true
    clearInterval(timer)
    return trouble
  }
}

/** Shoot the task's work into `out`. Never throws: no shots is said, with why. */
export async function shoot(
  ctx: Pick<ExtensionContext, 'home' | 'settings' | 'exec'>,
  opts: {
    project: string
    root: string
    out: string
    /** The UI files the work changed: their screens are handed over first. */
    changed?: readonly string[]
    /** The most handed over; `MOST` unless said. */
    most?: number
    /** Put over what the command is run with. */
    env?: Readonly<Record<string, string>>
    signal?: AbortSignal
    /** Told the pictures there are, each time there are more: files it has written, and never how many are to come. */
    taken?: (files: string[]) => void
  },
): Promise<Shots> {
  const line = shootCommand(ctx.settings, opts.project, opts.root)
  if (line === null) {
    return {
      shots: [],
      why: `${opts.project} says no way to shoot itself (extensions.done-gate.shoot)`,
    }
  }
  const runner = runnerDir(ctx)
  const playwright = join(runner, 'node_modules', 'playwright', 'index.mjs')
  if (!existsSync(playwright)) {
    return { shots: [], why: `the pinned Playwright is not at ${runner}: ${runnerInstall(runner)}` }
  }
  await mkdir(opts.out, { recursive: true })
  const { taken } = opts
  const watch = taken ? watched(opts.out, taken) : null
  let uncounted: string | null = null
  const ran = await ctx
    .exec(scriptShell(), ['-c', line], {
      cwd: opts.root,
      timeoutMs: 6 * 60_000,
      env: {
        DONE_GATE_SHOTS: opts.out,
        TADE_PLAYWRIGHT: playwright,
        TADE_AXE: join(runner, 'node_modules', 'axe-core'),
        ...opts.env,
      },
    })
    .finally(() => {
      uncounted = watch?.() ?? null
    })
  const files = await readdir(opts.out).catch((err: unknown) => {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [] as string[]
    throw err
  })
  const loads = files.includes(LOADS_FILE)
    ? loadsIn(await readFile(join(opts.out, LOADS_FILE), 'utf8'))
    : null
  const unread = [
    files.includes(LOADS_FILE) && loads === null ? ` ${LOADS_FILE} did not read.` : '',
    uncounted === null ? '' : ` They could not be counted as they were taken: ${uncounted}.`,
  ].join('')
  const mapped =
    screensSaid(ctx.settings, opts.project) ??
    (existsSync(join(opts.root, TADE_HARNESS)) ? TADE_SCREENS : null)
  const choice = picked(files, {
    changed: opts.changed ?? [],
    screens: mapped,
    loads,
    ...(opts.most === undefined ? {} : { most: opts.most }),
  })
  const shots = choice.shots
  if (shots.length > 0)
    return { shots, why: null, picked: `${choice.said}${unread}`, own: choice.own }
  return {
    shots: [],
    why: `shooting wrote no picture (it answered ${ran.code}: ${(ran.stderr || ran.stdout).trim().slice(-200)})`,
  }
}
