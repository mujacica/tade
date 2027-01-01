import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, realpath, rm } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type HouseStyleHeld, houseLook, located, namesFile } from '@tade/core'
import { runnerDir, runnerInstall } from '@tade/extension-done-gate'
import { detect } from '@tade/extension-impeccable'
import type { ExtensionContext } from '@tade/extensions-core'
import { assetsDir } from '@tade/web/assets'
import { type Finding, judge, type Measured } from './rules.ts'
import { cuesIn, judgeCaptions, judgeLoudness } from './video.ts'

// One document photographed at the sizes it is read at and held to the rules
// (`rules.ts`): in the done-gate's own pinned browser, with Impeccable's free
// detector over a designed page where its engine is there, and a video through
// ffmpeg. A deck is a page and looked at as one; a PDF or PowerPoint made of it
// is judged by that page. A film's scenes are pages too: those kept beside it,
// in a folder called `<film>.scenes`, are read as pages are.
//
// **Impeccable does not read Markdown.** It is drawn in our template, so what
// is left to find is the writing: over the 95 documents kept here on 1 Jan 2027
// it named 9 'aphoristic cadences', which the ones read were not ("Research
// only. No code changed."), and counted dashes in 3. What could not be looked at is said, never passed over.

export type Ctx = Pick<ExtensionContext, 'home' | 'settings' | 'beside' | 'exec' | 'env'>

export interface Looked {
  findings: Finding[]
  /** What was not looked at, and why. */
  unread: string[]
  /** The pictures, by file name in `out`. */
  shots: string[]
}

const SCRIPT = fileURLToPath(new URL('./photograph.mjs', import.meta.url))

export type Kind = 'markdown' | 'html' | 'video'
export function kindOf(name: string): Kind | null {
  if (/\.(md|markdown)$/i.test(name)) return 'markdown'
  if (/\.html?$/i.test(name)) return 'html'
  return /\.(mp4|webm|mov)$/i.test(name) ? 'video' : null
}

const playwrightOf = (ctx: Ctx) => join(runnerDir(ctx), 'node_modules', 'playwright', 'index.mjs')

/** Why no page can be photographed here, in words that fix it, or null. */
export function browserProblem(ctx: Ctx): string | null {
  if (existsSync(playwrightOf(ctx))) return null
  const runner = runnerDir(ctx)
  return `the pinned Playwright is not at ${runner}: ${runnerInstall(runner)}`
}

/** A page drawn at each size, its pictures written to `out`; throws, with why, where it was not. */
export async function photograph(
  ctx: Ctx,
  file: string,
  kind: 'markdown' | 'html',
  held: HouseStyleHeld,
  out: string,
): Promise<Measured[]> {
  const problem = browserProblem(ctx)
  if (problem !== null) throw new Error(problem)
  await rm(out, { recursive: true, force: true })
  await mkdir(out, { recursive: true })
  const phone = { name: 'phone', width: 390, height: 844 }
  const desk = { name: 'desk', width: 1280, height: 860 }
  const job = {
    kind,
    file,
    folder: dirname(file),
    assets: assetsDir(),
    look: held.own ? houseLook(held.style) : null,
    sizes: [
      { ...phone, scheme: 'light', shot: join(out, 'phone.png') },
      { ...desk, scheme: 'light', shot: join(out, 'desk.png') },
      { ...desk, scheme: 'dark' },
    ],
  }
  const ran = await ctx.exec(process.execPath, [SCRIPT, playwrightOf(ctx), JSON.stringify(job)], {
    timeoutMs: 120_000,
  })
  if (ran.code !== 0)
    throw new Error(
      `it could not be drawn (${ran.code}): ${(ran.stderr || ran.stdout).trim().slice(-300)}`,
    )
  return JSON.parse(ran.stdout) as Measured[]
}

/** What Impeccable finds in pages, each from `folder`, with the scene named where there are several. */
async function impeccable(
  ctx: Ctx,
  folder: string,
  files: readonly string[],
  held: HouseStyleHeld,
  scenes = false,
): Promise<{ findings: (Finding & { tell: string })[]; unread: string[] }> {
  const detected = await detect(ctx, folder, files, { house: held.style })
  if (!detected.ran) return { findings: [], unread: [`Impeccable did not look: ${detected.why}`] }
  return {
    // Its list of overused fonts knows no brand, and ours is held to the brand already.
    findings: detected.tells
      .filter((tell) => !tell.rule.includes('font'))
      .map((tell) => ({
        tell: tell.rule,
        rule: `impeccable:${tell.rule}`,
        what: `${scenes ? `${tell.file}: ` : ''}${tell.name}${tell.line === null ? '' : `, line ${tell.line}`}${tell.snippet ? `: ${tell.snippet}` : ''}`,
      })),
    unread: (detected.left ?? []).map((one) => `Impeccable did not read ${one.file}: ${one.why}`),
  }
}

/** The scenes a film was made from, kept beside it; none where only the film is there. */
async function scenesOf(file: string): Promise<{ folder: string; files: string[] }> {
  const folder = `${file.slice(0, -extname(file).length)}.scenes`
  try {
    // The film is its task's own; a folder linked in from elsewhere is not.
    if ((await realpath(folder)) !== join(await realpath(dirname(file)), basename(folder)))
      return { folder, files: [] }
    const all = await readdir(folder, { recursive: true })
    return { folder, files: all.filter((one) => /\.html?$/i.test(one)).sort() }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    return { folder, files: [] }
  }
}

async function pageLook(
  ctx: Ctx,
  file: string,
  kind: 'markdown' | 'html',
  held: HouseStyleHeld,
  out: string,
): Promise<Looked> {
  const pages = await photograph(ctx, file, kind, held, out)
  const smallest = Number(ctx.settings.smallest_text)
  const findings = judge(pages, {
    designed: kind === 'html',
    style: held.style,
    own: held.own,
    ...(smallest > 0 ? { smallest } : {}),
  })
  const unread: string[] = []
  if (kind === 'html') {
    const read = await impeccable(ctx, dirname(file), [basename(file)], held)
    unread.push(...read.unread)
    for (const { tell, ...one } of read.findings)
      if (!findings.some((was) => was.rule === tell)) findings.push(one)
  }
  return { findings, unread, shots: ['phone.png', 'desk.png'] }
}

async function captionsBeside(file: string): Promise<string | null> {
  const stem = file.slice(0, -extname(file).length)
  for (const at of [`${stem}.vtt`, `${stem}.srt`]) {
    try {
      return await readFile(at, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
  }
  return null
}

async function videoLook(
  ctx: Ctx,
  file: string,
  held: HouseStyleHeld,
  out: string,
): Promise<Looked> {
  const findings: Finding[] = []
  const unread: string[] = []
  const scenes = await scenesOf(file)
  if (scenes.files.length === 0)
    unread.push(
      `only the film was there, so Impeccable did not look: it reads the scenes it was made from, kept in ${basename(scenes.folder)} beside it`,
    )
  else {
    const read = await impeccable(ctx, scenes.folder, scenes.files, held, true)
    findings.push(...read.findings.map(({ tell: _, ...one }) => one))
    unread.push(...read.unread)
  }
  const captions = await captionsBeside(file)
  if (captions === null) unread.push('no captions file (.vtt or .srt) is beside it')
  else findings.push(...judgeCaptions(cuesIn(captions)))
  if (!namesFile(located('ffmpeg', ctx.env))) {
    unread.push('ffmpeg is not installed, so its frames and its sound were not looked at')
    return { findings, unread, shots: [] }
  }
  await rm(out, { recursive: true, force: true })
  await mkdir(out, { recursive: true })
  // One pass for both: a still every ten seconds, and how loud each moment is.
  const ran = await ctx.exec(
    'ffmpeg',
    [
      ...['-nostdin', '-hide_banner', '-i', `file:${file}`],
      ...['-map', '0:v:0', '-vf', 'fps=1/10:start_time=0:round=up,scale=640:-2', '-frames:v', '60'],
      join(out, 'frame-%02d.png'),
      ...['-map', '0:a:0?', '-af', 'ebur128', '-f', 'null', '-'],
    ],
    { timeoutMs: 5 * 60_000 },
  )
  const shots = (await readdir(out)).filter((one) => one.endsWith('.png')).sort()
  if (ran.code !== 0)
    unread.push(`ffmpeg could not read it (${ran.code}): ${ran.stderr.trim().slice(-200)}`)
  else {
    const loud = judgeLoudness(ran.stderr)
    if (loud === null) unread.push('it has no sound to measure')
    else findings.push(...loud)
  }
  return { findings, unread, shots }
}

/** Look at one document; throws, with why, where nothing of it could be looked at. */
export async function lookAt(
  ctx: Ctx,
  file: string,
  kind: Kind,
  held: HouseStyleHeld,
  out: string,
): Promise<Looked> {
  const looked =
    kind === 'video'
      ? await videoLook(ctx, file, held, out)
      : await pageLook(ctx, file, kind, held, out)
  const ignored = Array.isArray(ctx.settings.ignore) ? ctx.settings.ignore.map(String) : []
  return {
    ...looked,
    findings: looked.findings.filter((one) => !ignored.includes(one.rule)),
  }
}
