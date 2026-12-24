import { existsSync } from 'node:fs'
import { mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { ExtensionContext } from '@tade/extensions-core'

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

/** The line that installs the pinned Playwright there. */
export function runnerInstall(dir: string): string {
  return `npm install --prefix ${dir} playwright@${PLAYWRIGHT_AT} axe-core@${AXE_CORE} && ${dir}/node_modules/.bin/playwright install chromium`
}

/** Tade's own harness, where a project is Tade. */
export const TADE_HARNESS = 'packages/web/scripts/browser-desk.ts'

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
    return `node ${TADE_HARNESS} --quick --shots "$DONE_GATE_SHOTS"`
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
}
export type Shots = { shots: Shot[]; why: string | null }

/** The size a shot is for, out of its file name. */
export function sizeOf(file: string): Shot['size'] {
  if (/(^|[-_])(phone|mobile|390)([-_.]|$)/i.test(file)) return 'phone'
  if (/(^|[-_])(desk|desktop|1440)([-_.]|$)/i.test(file)) return 'desk'
  return 'other'
}

/**
 * Which shots are handed over: the light ones where a harness drew both
 * themes, phone and desk first. The checker opens what it needs of them, and
 * a list of ninety is a list it reads instead of looking.
 */
export function chosen(files: readonly string[], most = 40): Shot[] {
  const png = files.filter((file) => /\.png$/i.test(file)).sort()
  const light = png.filter((file) => !/-dark\.png$/i.test(file))
  const list = (light.length > 0 ? light : png).map((file) => ({ file, size: sizeOf(file) }))
  const rank = { phone: 0, desk: 1, other: 2 }
  return list.sort((a, b) => rank[a.size] - rank[b.size]).slice(0, most)
}

/** Shoot the task's work into `out`. Never throws: no shots is said, with why. */
export async function shoot(
  ctx: Pick<ExtensionContext, 'home' | 'settings' | 'exec'>,
  opts: { project: string; root: string; out: string; signal?: AbortSignal },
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
  const ran = await ctx.exec('/bin/sh', ['-c', line], {
    cwd: opts.root,
    timeoutMs: 6 * 60_000,
    env: {
      DONE_GATE_SHOTS: opts.out,
      TADE_PLAYWRIGHT: playwright,
      TADE_AXE: join(runner, 'node_modules', 'axe-core'),
    },
  })
  const files = await readdir(opts.out).catch((err: unknown) => {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [] as string[]
    throw err
  })
  const shots = chosen(files)
  if (shots.length > 0) return { shots, why: null }
  return {
    shots: [],
    why: `shooting wrote no picture (it answered ${ran.code}: ${(ran.stderr || ran.stdout).trim().slice(-200)})`,
  }
}
