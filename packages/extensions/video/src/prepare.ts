import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  type HouseStyle,
  houseStyleOf,
  lastingNode,
  located,
  shellWord,
  TADE_STYLE,
} from '@tade/core'
import { assetsDir } from '@tade/web/assets'
import { type Film, type FilmKind, filmPaths, voiceKey } from './film.ts'
import { browserOf, type Ctx, playwrightIn, pythonIn, toolsDir } from './machine.ts'

// A film's folder made ready to be worked on, and a step of it as one command.

const KIT = fileURLToPath(new URL('./kit/', import.meta.url))
const RUN = fileURLToPath(new URL('./run/', import.meta.url))

const FONTS = [
  'schibsted-grotesk-latin-wght-normal.woff2',
  'schibsted-grotesk-latin-ext-wght-normal.woff2',
  'ibm-plex-mono-latin-400-normal.woff2',
]

/** The house style as the kit's own variables: its colours, and its fonts before Tade's. */
export function houseCss(style: HouseStyle): string {
  const light = style.colours.light
  const dark = style.colours.dark ?? TADE_STYLE.colours.dark ?? light
  const rows = (shade: typeof light, before: string) =>
    Object.entries({
      paper: shade.paper,
      ink: shade.ink,
      accent: shade.accent,
      link: shade.link ?? shade.accent,
      dim: shade.dim ?? shade.ink,
      line: shade.line ?? shade.ink,
    }).map(([name, colour]) => `  --${before}${name}: ${colour};`)
  // A font's name is the project's own words: only what can be a name is put in a stylesheet.
  const font = (name: string | undefined, own: string) =>
    [name?.replace(/[^\p{L}\p{N} _-]/gu, '').trim(), own]
      .filter(Boolean)
      .map((one) => `"${one}"`)
      .join(', ')
  return [
    '/* Written from the project’s house style every time the film is worked on: change it there. */',
    ':root {',
    ...rows(light, ''),
    ...rows(dark, 'night-'),
    `  --body: ${font(style.type.body, 'Schibsted')}, sans-serif;`,
    `  --headings: ${font(style.type.headings, 'Schibsted')}, sans-serif;`,
    `  --mono: ${font(style.type.mono, 'Plex')}, monospace;`,
    '}',
    '',
  ].join('\n')
}

/** The kit, the fonts and the house style put in a film's folder; what its agent wrote is left alone. */
export async function dress(ctx: Ctx, folder: string, project: string): Promise<void> {
  const kit = join(folder, 'kit')
  await mkdir(kit, { recursive: true })
  const { style } = await houseStyleOf(ctx.home, project)
  await writeFile(join(kit, 'house.css'), houseCss(style))
  for (const name of ['kit.css', 'kit.js']) await copyFile(join(KIT, name), join(kit, name))
  const fonts = join(assetsDir(), 'next', 'fonts')
  for (const name of FONTS) await copyFile(join(fonts, name), join(kit, name))
  const gsap = join(toolsDir(ctx), 'node_modules', 'gsap', 'dist', 'gsap.min.js')
  if (existsSync(gsap)) await copyFile(gsap, join(kit, 'gsap.min.js'))
}

/** The first `film.json` and `index.html`, for an agent to write over; what is there is never touched. */
export async function begin(folder: string, title: string, kind: FilmKind): Promise<string[]> {
  const at = filmPaths(folder)
  await mkdir(folder, { recursive: true })
  const made: string[] = []
  if (!existsSync(at.script)) {
    const scenes = [
      { id: 'open', say: 'One sentence that says what this is about.' },
      { id: 'point', say: 'One point, in the words you would say aloud.' },
    ]
    await writeFile(at.script, `${JSON.stringify({ title, kind, scenes, said: {} }, null, 2)}\n`)
    made.push(at.script)
  }
  if (!existsSync(at.page)) {
    await copyFile(join(KIT, 'starter.html'), at.page)
    made.push(at.page)
  }
  return made
}

/**
 * The programs a step runs, kept in Tade's home: a job is stopped for reading
 * outside the projects, and where Tade itself is installed is often there.
 */
async function programs(ctx: Ctx): Promise<string> {
  const at = join(ctx.home, 'video', 'run')
  await mkdir(at, { recursive: true })
  for (const name of await readdir(RUN)) await copyFile(join(RUN, name), join(at, name))
  return at
}

export type Step = 'voice' | 'look' | 'render'

/** A step of a film written down for `run/make.mjs`, and what runs it. */
export async function stepOf(
  ctx: Ctx,
  step: Step,
  film: Film,
  folder: string,
  more: { work: string; at?: readonly number[]; key?: string },
): Promise<{ args: string[]; command: string }> {
  const run = await programs(ctx)
  const { stem } = filmPaths(folder)
  const tools = toolsDir(ctx)
  await mkdir(more.work, { recursive: true })
  const written = join(more.work, `${step}.json`)
  const job = {
    film,
    folder,
    stem,
    tools,
    ...more,
    voiceKey: voiceKey(film),
    python: pythonIn(tools),
    browser: browserOf(ctx),
    ffmpeg: located('ffmpeg', ctx.env),
  }
  await writeFile(written, JSON.stringify(job))
  const args = [join(run, 'make.mjs'), step, written]
  // The Node that is still there after an update: a render outlives the window that started it.
  const node = lastingNode(process.execPath, { PATH: ctx.env.PATH ?? '' })
  return { args, command: [node, ...args].map(shellWord).join(' ') }
}

/** What the recorder is told, and where it and Playwright are. */
export async function recorder(ctx: Ctx): Promise<{ script: string; playwright: string }> {
  return { script: join(await programs(ctx), 'record.mjs'), playwright: playwrightIn(ctx) }
}

export const readScript = (folder: string): Promise<string> =>
  readFile(filmPaths(folder).script, 'utf8')
