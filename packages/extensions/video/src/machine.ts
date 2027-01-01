import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  envNamed,
  type HowToInstall,
  installLine,
  installWith,
  resolveCommand,
  shellWord,
} from '@tade/core'
import { runnerDir, runnerInstall } from '@tade/extension-done-gate'
import type { ExtensionContext, ExtensionInstall } from '@tade/extensions-core'

// What a film is made with, and the press that installs each. Three things, in
// the order they are offered: ffmpeg, the done-gate's pinned browser, and the
// film's own tools — HyperFrames, which draws a page frame by frame, and
// Kokoro, which speaks on this machine.
//
// **None of it is shipped with Tade.** The voice reads with eSpeak NG and
// phonemizer, which are GPL-3.0, and the motion is GSAP, under its own licence:
// each is fetched from its makers by the person's press, pinned to a digest,
// and run as a program of its own.

export type Ctx = Pick<ExtensionContext, 'home' | 'settings' | 'env'>

/** Changed whenever `install/` is, so an older set of tools is known for one. */
export const TOOLS = '1'

const FFMPEG: HowToInstall = {
  brew: 'ffmpeg',
  apt: 'ffmpeg',
  instead: 'ffmpeg.org has it for your system',
}
const INSTALLER = fileURLToPath(new URL('./run/install.mjs', import.meta.url))

export const toolsDir = (ctx: Pick<Ctx, 'home'>): string => join(ctx.home, 'video', 'tools')

/** The line that installs the film tools with the Node running Tade. */
export function filmToolsInstall(
  node: string,
  installer: string,
  tools: string,
  platform: NodeJS.Platform = process.platform,
): string {
  return installLine([{ command: node, args: [installer, tools, TOOLS] }], platform, shellWord)
}

export const pythonIn = (tools: string): string =>
  process.platform === 'win32'
    ? join(tools, 'python', 'Scripts', 'python.exe')
    : join(tools, 'python', 'bin', 'python')
export const playwrightIn = (ctx: Ctx): string =>
  join(runnerDir(ctx), 'node_modules', 'playwright', 'index.mjs')

/** Where Playwright keeps its browsers, as it decides it. */
function browsersDir(env: Ctx['env']): string {
  if (env.PLAYWRIGHT_BROWSERS_PATH) return env.PLAYWRIGHT_BROWSERS_PATH
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Caches', 'ms-playwright')
  return process.platform === 'win32'
    ? join(env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'ms-playwright')
    : join(env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'ms-playwright')
}

/** The pinned Playwright's own headless Chrome, or null where it is not here. */
export function browserOf(ctx: Ctx): string | null {
  const said = join(runnerDir(ctx), 'node_modules', 'playwright-core', 'browsers.json')
  if (!existsSync(playwrightIn(ctx)) || !existsSync(said)) return null
  const { browsers } = JSON.parse(readFileSync(said, 'utf8')) as {
    browsers: { name: string; revision: string }[]
  }
  const shell = browsers.find((one) => one.name === 'chromium-headless-shell')
  const at = join(browsersDir(ctx.env), `chromium_headless_shell-${shell?.revision}`)
  if (!existsSync(at)) return null
  for (const folder of readdirSync(at, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue
    const name = readdirSync(join(at, folder.name)).find((one) =>
      /^(chrome-)?headless[-_]shell(\.exe)?$/.test(one),
    )
    if (name) return join(at, folder.name, name)
  }
  return null
}

const toolsReady = (ctx: Ctx): boolean => {
  const at = join(toolsDir(ctx), 'ready')
  return existsSync(at) && readFileSync(at, 'utf8').trim() === TOOLS
}

interface Missing {
  what: string
  install: ExtensionInstall | null
  cannot?: string
}

/** Whether a program is here now: `located` remembers a miss for a minute, and a press has just ended one. */
const here = (command: string, env: Ctx['env']): boolean =>
  resolveCommand(command, { PATH: envNamed(env, 'PATH'), PATHEXT: envNamed(env, 'PATHEXT') }) !==
  null

/** What is not on this machine, each with what installs it. Looks at files alone. */
export function missing(ctx: Ctx): Missing[] {
  const out: Missing[] = []
  if (!here('ffmpeg', ctx.env)) {
    const managers = ['brew', 'apt-get', 'dnf'].filter((one) => here(one, ctx.env))
    const how = installWith(FFMPEG, {
      platform: process.platform,
      managers,
      root: process.getuid?.() === 0,
    })
    out.push({
      what: 'FFmpeg',
      install: 'command' in how ? { title: 'Install FFmpeg', command: how.command } : null,
      ...('cannot' in how ? { cannot: how.cannot } : {}),
    })
  }
  if (browserOf(ctx) === null)
    out.push({
      what: 'the pinned Playwright and its browser',
      install: { title: 'Install Playwright', command: runnerInstall(runnerDir(ctx)) },
    })
  if (!toolsReady(ctx))
    out.push({
      what: 'HyperFrames and the Kokoro voice',
      install: {
        title: 'Install the film tools',
        command: filmToolsInstall(process.execPath, INSTALLER, toolsDir(ctx)),
      },
    })
  return out
}

/** Why no film can be made here, naming each missing thing and the press for the first; or null. */
export function machineProblem(ctx: Ctx): string | null {
  const all = missing(ctx)
  const [first] = all
  if (!first) return null
  const names = all.map((one) => one.what).join(', ')
  return first.install
    ? `not on this machine yet: ${names}. Press ${first.install.title} on the Video page in Extensions, which runs it in a terminal in front of you${all.length > 1 ? ', then the next it offers' : ''}`
    : `not on this machine yet: ${names}. For ${first.what}, ${first.cannot}`
}
