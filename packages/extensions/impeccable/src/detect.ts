import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { HouseStyle } from '@tade/core'
import type { ExtensionContext } from '@tade/extensions-core'
import { type EngineCtx, enginePath, engineProblem, quietEnv } from './engine.ts'
import { type Look, stageFiles } from './stage.ts'

// The one way anything in Tade runs Impeccable: the done-gate on the files a
// task changed, the document check on a page handed over, an agent on its own
// work, and whoever else has web pages — slides, the scenes of a film — before
// they are drawn. The extension's README says how to call it.

/** One thing the detector found. */
export interface Tell {
  rule: string
  name: string
  file: string
  line: number | null
  snippet: string
}

/** What a run of the detector came to: what it found, or why it could not look. */
export type Detected =
  | {
      ran: true
      files: number
      tells: Tell[]
      /** What was asked about and not read, and why. */
      left?: { file: string; why: string }[]
    }
  | { ran: false; why: string; files: number }

/** How many files one start of the engine reads; more are read by starting it again. */
const AT_ONCE = 60

/** What the detector printed, as tells; null where it is not the shape it prints. */
export function tellsOf(stdout: string, root: string): Tell[] | null {
  let read: unknown
  try {
    read = JSON.parse(stdout || '[]')
  } catch (err) {
    if (err instanceof SyntaxError) return null
    throw err
  }
  if (!Array.isArray(read)) return null
  const strip = (file: string) => {
    const at = file.indexOf(`${root}/`)
    return at >= 0 ? file.slice(at + root.length + 1) : file
  }
  return read
    .filter((one): one is Record<string, unknown> => typeof one === 'object' && one !== null)
    .map((one) => ({
      rule: String(one.antipattern ?? ''),
      name: String(one.name ?? one.antipattern ?? ''),
      file: strip(String(one.file ?? '')),
      line: typeof one.line === 'number' && one.line > 0 ? one.line : null,
      snippet: String(one.snippet ?? '').slice(0, 100),
    }))
    .filter((one) => one.rule !== '')
}

/** Whether a tell is only the project's own look: its font, or the colour it is written on. */
function isOwnLook(tell: Tell, look: Look): boolean {
  // Held to the colours declared is not what was asked: they are declared so they are left alone.
  if (tell.rule.startsWith('design-system-')) return true
  const said = tell.snippet.toLowerCase()
  if (tell.rule === 'overused-font') return look.fonts.some((font) => said.includes(font))
  if (tell.rule !== 'cream-palette') return false
  const rgb = /rgb\((\d+), ?(\d+), ?(\d+)\)/.exec(said)
  const colour = rgb
    ? `#${rgb
        .slice(1)
        .map((one) => Number(one).toString(16).padStart(2, '0'))
        .join('')}`
    : /#[0-9a-f]{6}/.exec(said)?.[0]
  return colour !== undefined && look.colours.has(colour)
}

/** Why Impeccable is not to run at all: the person turned it off. */
function offBecause(ctx: EngineCtx): string | null {
  return ctx.beside?.('impeccable')?.on === false
    ? 'the Impeccable extension is off (extensions.impeccable.enabled)'
    : null
}

/**
 * Run the detector on files, each a path from `root`. Nothing outside `root`
 * is read, whatever a page links to. `house` is the style the work is meant
 * to be in, whose own fonts and colours are never a finding.
 */
export async function detect(
  ctx: EngineCtx & Pick<ExtensionContext, 'exec'>,
  root: string,
  files: readonly string[],
  more: { house?: HouseStyle | null } = {},
): Promise<Detected> {
  const there = files.filter((file) => existsSync(join(root, file)))
  const problem = offBecause(ctx)
  if (problem) return { ran: false, why: problem, files: there.length }
  if (there.length === 0) return { ran: true, files: 0, tells: [] }
  const missing = await engineProblem(ctx)
  if (missing) return { ran: false, why: missing, files: there.length }

  const home = join(ctx.home, 'done-gate', 'impeccable-home')
  await mkdir(home, { recursive: true })
  await mkdir(join(ctx.home, 'impeccable'), { recursive: true })
  const stage = await realpath(await mkdtemp(join(ctx.home, 'impeccable', 'look-')))
  try {
    const staged = await stageFiles(stage, root, there, more.house ?? null)
    const tells: Tell[] = []
    for (let at = 0; at < staged.files.length; at += AT_ONCE) {
      const batch = staged.files.slice(at, at + AT_ONCE).map((file) => `./${file}`)
      const ran = await ctx.exec(enginePath(ctx), ['detect', '--json', ...batch], {
        cwd: stage,
        timeoutMs: 120_000,
        env: quietEnv(home),
      })
      // It exits 0 or with the findings' count; anything it printed that is not
      // its list is the answer that it could not look.
      const found = ran.stdout.trim() === '' && ran.code !== 0 ? null : tellsOf(ran.stdout, stage)
      if (found === null) {
        return {
          ran: false,
          why: `the detector answered ${ran.code}: ${(ran.stderr || ran.stdout).trim().slice(0, 200)}`,
          files: there.length,
        }
      }
      tells.push(...found.filter((one) => !isOwnLook(one, staged.look)))
    }
    return {
      ran: true,
      files: staged.files.length,
      tells,
      ...(staged.left.length > 0 ? { left: staged.left } : {}),
    }
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}
