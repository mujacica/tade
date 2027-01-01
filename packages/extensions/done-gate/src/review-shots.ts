import { existsSync } from 'node:fs'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { loadConfig, projectDir } from '@tade/core'
import { patternsOf, uiFiles } from '@tade/extension-impeccable'
import {
  type DescribeRequest,
  type ExtensionContext,
  type FrozenTade,
  inTime,
  type Section,
} from '@tade/extensions-core'
import { treeAt } from '@tade/workbench/batch'
import { serveCopy } from './gate.ts'
import { SLIGHT } from './pixels.ts'
import { sharesApart } from './pixels-away.ts'
import { lookOf, MOST } from './screens.ts'
import { runnerDir, type Shots, shoot, shootCommand, sizeOf } from './shots.ts'
import { type SimulatorApp, shootSimulator, simulatorOf } from './simulator.ts'

// The Screenshots section of a review whose change is a UI's: each area it
// changes, before and after, at the sizes that came out different.
//
// Both commits are drawn in a tree of Tade's own (`treeAt`), prepared as the
// project says a new one is, never in anybody's checkout: a shared one holds
// other agents' work, and the review's own is its two commits exactly.
//
// **What goes on a review is there for good**, and in a public repository
// anybody may read it. So whose data a picture shows is settled before
// anything is drawn:
//
// - The simulator's shots are of a copy of this machine's real Tade — projects,
//   conversations, machine names — and go on a private repository only.
// - A project's own `shoot` command draws whatever it draws. Tade's harness is
//   known to draw a scripted world; another's only where the person says so
//   (`extensions.done-gate.fixtures`).
// - A repository whose visibility could not be read is a public one.
//
// The same holds for words: the section says why there are no pictures in a
// sentence written here, and a path or a line some program printed goes in
// `problem`, which stays on this machine.

/** The section's name in the description's marks. */
const ID = 'screenshots'

/** How long the whole of it may take, its turn waited for included: past it the section says so. */
const MOST_MS = 50 * 60_000

/** One at a time on this machine: each is two installs and two browsers. */
let turn: Promise<unknown> = Promise.resolve()

type Ctx = Pick<ExtensionContext, 'home' | 'settings' | 'exec' | 'now'>

/** What one commit's drawing came to: where its pictures are, or why there are none, said twice. */
type Drawn = { dir: string; shots: Shots } | { why: string; problem: string }

/** The section, or null where this review has none and needs none. */
export function screenshots(ctx: Ctx, request: DescribeRequest): Promise<Section | null> {
  const controller = new AbortController()
  request.signal.addEventListener('abort', () => controller.abort(), { once: true })
  const own = { ...request, signal: controller.signal }
  // Whatever went wrong, the review says there are none; what it was stays here.
  const failed = (err: unknown) =>
    said('None: making them did not work.', err instanceof Error ? err.message : String(err))
  // It never rejects, so one that failed is said to whoever asked and the next still has its turn.
  const mine = turn.then(async () => {
    try {
      own.signal.throwIfAborted()
      return await section(ctx, own)
    } catch (err) {
      return failed(err)
    }
  })
  turn = mine
  return inTime(mine, MOST_MS, 'they took too long', controller).catch(failed)
}

const said = (words: string, problem?: string): Section => ({
  id: ID,
  markdown: `## Screenshots\n\n${words}`,
  ...(problem ? { problem } : {}),
})

async function section(ctx: Ctx, request: DescribeRequest): Promise<Section | null> {
  const patterns = patternsOf(ctx.settings.ui)
  const changed = uiFiles(
    (await changedIn(ctx, request.root, request.from, request.head)) ?? [],
    patterns,
  )
  if (changed.length === 0) return request.was === null ? null : { id: ID, markdown: '' }
  if (request.was !== null) {
    // A push that changed no UI leaves the section, and whatever somebody wrote in it. One that
    // cannot be read, as after a rebase, may have.
    const since = await changedIn(ctx, request.root, request.was, request.head)
    if (since !== null && uiFiles(since, patterns).length === 0) return null
  }
  // A box's code never runs outside it, and drawing it is running it.
  if (request.tade?.boxes?.())
    return said('None: this was made in a box, and its screens are not drawn outside one.')
  const app = simulatorOf(ctx.settings, request.project)
  if (typeof app === 'string') return said('None: how this app is shot is not fully set up.', app)
  const command = app ? null : shootCommand(ctx.settings, request.project, request.root)
  if (!app && command === null) return said('None: this project has no way set up to shoot itself.')
  if (request.private !== true && !(app ? false : drawsFixtures(ctx.settings, request.project))) {
    const whose =
      request.private === false
        ? 'this repository is public'
        : 'whether this repository is private could not be read, so it is treated as public'
    return said(
      `Left out: ${whose}, and the shots here ${app ? 'show real data from the machine they are made on' : 'are not known to show only made-up data'}.`,
    )
  }
  if (!request.attach) return said('None: this forge keeps no pictures.')
  if (!app && !existsSync(join(runnerDir(ctx), 'node_modules', 'playwright', 'index.mjs'))) {
    return said(
      'None: the browser they are shot in is not installed where this was opened.',
      `the pinned Playwright is not at ${runnerDir(ctx)}`,
    )
  }
  const folder = join(
    projectDir(ctx.home, request.project),
    'done-gate',
    'reviews',
    request.head.slice(0, 12),
  )
  // One copy for both, so what differs between them is the app.
  const copy = request.tade?.frozen?.bind(request.tade)
  let made: Promise<FrozenTade> | null = null
  const frozen = copy ? () => (made ??= copy()) : undefined
  const at = { ctx, request, changed, app, frozen }
  try {
    const after = await draw(at, request.head, join(folder, 'after'))
    if ('why' in after) return said(`None: ${after.why}.`, after.problem)
    request.signal.throwIfAborted()
    const before = await draw(at, request.from, join(folder, 'before'))
    request.signal.throwIfAborted()
    return await written(request, before, after)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

/** Whether a project's shots are known to show nobody's real data. */
export function drawsFixtures(
  settings: Readonly<Record<string, unknown>>,
  project: string,
): boolean {
  const named = settings.fixtures
  if (Array.isArray(named) && named.map(String).includes(project)) return true
  // No command of its own is Tade's harness (`shootCommand`), which draws a scripted world.
  const own = settings.shoot as Record<string, unknown> | undefined
  const line = own && typeof own === 'object' ? own[project] : undefined
  return line === undefined || String(line).trim() === ''
}

/** The files two commits differ in, or null where git could not say. */
async function changedIn(
  ctx: Ctx,
  root: string,
  from: string,
  to: string,
): Promise<string[] | null> {
  const ran = await ctx.exec(
    'git',
    ['-C', root, 'diff', '--name-only', '--no-renames', '-z', from, to],
    { timeoutMs: 30_000 },
  )
  return ran.code === 0 ? ran.stdout.split('\0').filter(Boolean) : null
}

/** What both commits are drawn with. */
interface Drawing {
  ctx: Ctx
  request: DescribeRequest
  changed: readonly string[]
  app: SimulatorApp | null
  frozen: (() => Promise<FrozenTade>) | undefined
}

/** One commit, set up and shot into `out`. */
async function draw(
  { ctx, request, changed, app, frozen }: Drawing,
  commit: string,
  out: string,
): Promise<Drawn> {
  const { project, root } = request
  const loaded = await loadConfig(join(ctx.home, 'config.yaml'))
  if (!loaded.ok)
    return { why: 'the project’s setup could not be read', problem: 'the config did not read' }
  const tree = await treeAt({
    config: loaded.config,
    home: ctx.home,
    project,
    root,
    commit,
    dir: join(projectDir(ctx.home, project), 'done-gate-tree'),
  })
  if ('problem' in tree)
    return { why: 'the project could not be set up at this commit', problem: tree.problem }
  await mkdir(out, { recursive: true })
  const most = Number.POSITIVE_INFINITY
  let shots: Shots
  if (app) {
    const served = await serveCopy(frozen ? { frozen } : {})
    const server = 'server' in served ? served.server : null
    try {
      shots = await shootSimulator(ctx, {
        project,
        root: tree.dir,
        out,
        app,
        tade: server?.origin ?? null,
        most,
        steady: true,
        ...(server ? { askedAt: () => server.backend.askedAt } : {}),
      })
    } finally {
      await server?.close()
    }
  } else {
    shots = await shoot(ctx, {
      project,
      root: tree.dir,
      out,
      changed,
      most,
      // A command that looks for a Tade finds none of this machine's.
      env: { TADE_HOME: join(out, 'home') },
    })
  }
  if (shots.shots.length > 0) return { dir: out, shots }
  return {
    why: app
      ? 'the app could not be shot in the iOS simulator'
      : 'the project’s own shooting command drew no picture',
    problem: shots.why ?? 'no picture was drawn',
  }
}

/** One area at one size: its picture after, and before where there was one. */
interface Area {
  caption: string
  file: string
  /** Where its pictures are. */
  after: string
  before: string | null
  /** How much of it looks different: all of it, where there was none before. */
  share: number
}

/** What a picture is of, in letters and digits: it goes into markdown, and a file may be called anything. */
export function captionOf(file: string): string {
  const size = sizeOf(file)
  const look = lookOf(file)
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
  const dark = /-dark\.png$/i.test(file) ? ', dark' : ''
  return `${look || 'screen'}${size === 'other' ? '' : `, ${size === 'desk' ? 'desktop' : 'phone'}`}${dark}`
}

/** The areas that look different, the most changed first: the changed screens' where those are known. */
async function areasOf(
  before: string | null,
  after: { dir: string; shots: Shots },
): Promise<Area[]> {
  const files = after.shots.own ?? after.shots.shots.map((one) => one.file)
  // Each with its dark one, which is shown only where the light one did not change.
  const wanted = files.map((light) =>
    [...new Set([light, light.replace(/-light\.png$/i, '-dark.png')])].flatMap((file) => {
      const now = join(after.dir, file)
      if (!existsSync(now)) return []
      const was = before === null ? null : join(before, file)
      return [{ file, after: now, before: was && existsSync(was) ? was : null }]
    }),
  )
  const pairs = wanted.flat().filter((one) => one.before !== null)
  const shares = await sharesApart(pairs.map((one) => [one.before ?? '', one.after]))
  const share = new Map(pairs.map((one, at) => [one.file, shares[at] ?? 1]))
  return wanted
    .flatMap((themes) => {
      const all = themes.map((one) => ({ ...one, share: share.get(one.file) ?? 1 }))
      const one = all.find((each) => each.share > SLIGHT) ?? all.find((each) => each.share > 0)
      return one ? [{ ...one, caption: captionOf(one.file) }] : []
    })
    .sort((a, b) => b.share - a.share)
}

async function written(
  request: DescribeRequest,
  before: Drawn,
  after: { dir: string; shots: Shots },
): Promise<Section> {
  const was = 'dir' in before ? before.dir : null
  const all = await areasOf(was, after)
  // A clock that ticked between the two is a difference too: shown only with nothing larger to show.
  const large = all.filter((one) => one.share > SLIGHT)
  const areas = large.length > 0 ? large : all
  const slight = all.length - areas.length
  const at = `Before is \`${request.from.slice(0, 7)}\`, after is \`${request.head.slice(0, 7)}\`.`
  if (areas.length === 0) return said(`No screen that was shot looks different. ${at}`)
  const shown = areas.slice(0, MOST)
  const lines: string[] = []
  const attach = async (one: Area, when: 'before' | 'after', path: string) => {
    const name = `${when}-${one.caption.replace(/[^A-Za-z0-9]+/g, '-')}.png`
    const bytes = new Uint8Array(await readFile(path))
    const url = await request.attach?.({ name, type: 'image/png', bytes })
    return `![${one.caption}, ${when}](${url})`
  }
  let problem = 'problem' in before ? before.problem : undefined
  try {
    for (const one of shown) {
      request.signal.throwIfAborted()
      const now = await attach(one, 'after', one.after)
      lines.push(
        one.before
          ? `**${one.caption}**\n\n| Before | After |\n| --- | --- |\n| ${await attach(one, 'before', one.before)} | ${now} |`
          : `**${one.caption}**${was === null ? '' : ' (new)'}\n\n${now}`,
      )
    }
  } catch (err) {
    problem = `a picture could not be attached: ${err instanceof Error ? err.message : String(err)}`
    if (lines.length === 0) {
      return said('None: they were made, and could not be attached here.', problem)
    }
  }
  const left = areas.length - lines.length
  return said(
    [
      'why' in before
        ? `After only, at \`${request.head.slice(0, 7)}\`: ${before.why} for the version before.`
        : at,
      ...lines,
      ...(left > 0
        ? [
            `${left} more ${left === 1 ? 'screen' : 'screens'} changed and ${left === 1 ? 'is' : 'are'} not shown.`,
          ]
        : []),
      ...(slight > 0
        ? [
            `${slight} more ${slight === 1 ? 'differs' : 'differ'} slightly, as a clock on it does, and ${slight === 1 ? 'is' : 'are'} not shown.`,
          ]
        : []),
    ].join('\n\n'),
    problem,
  )
}
