import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { expandHome } from '@tade/core'
import type { ExtensionContext } from '@tade/extensions-core'
import { picked } from './screens.ts'
import { LOADS_FILE, type Shots } from './shots.ts'

// A phone app's own screen runner: the iOS simulator, driven with `simctl`,
// for a project that says which app it is (`extensions.done-gate.simulator`).
//
// Nothing here knows an app. A project says, under `<project>:<key>`:
//
// - `app`, the built `.app` (its checkout's path, or a whole one); `bundle`, its id;
// - `build`, the line that builds it in the task's directory first, where it needs building;
// - `launch`, its launch arguments, `+` between them, `{tade}` standing for the
//   frozen copy's address (`frozen.ts`) — which also reaches the app as
//   `DONE_GATE_TADE` in its environment (`SIMCTL_CHILD_`);
// - `places`, the screens to shoot, `+` between them, each launched on its
//   own with `{place}` in the arguments standing for it; one launch where none.
//
// Each place is shot at the three sizes the person named on 27 Dec — the
// iPhone Duo, an iPhone and an iPad (`SIM_SIZES`) — one simulator at a time,
// on simulators of the gate's own (`Done-gate · …`), so an agent's UI tests
// on its own simulators are never interrupted, and each is shut down again if
// the gate booted it, so three simulators never hold memory at once.

/** What one project says of its app. */
export interface SimulatorApp {
  app: string
  bundle: string
  build: string | null
  launch: readonly string[]
  places: readonly string[]
}

/** The sizes an app is shot at: the device it is shot on, and the size its file is named for. */
export const SIM_SIZES: readonly { look: string; device: string; size: 'phone' | 'tablet' }[] = [
  { look: 'duo', device: 'iPhone Duo', size: 'phone' },
  { look: 'iphone', device: 'iPhone 17 Pro', size: 'phone' },
  { look: 'ipad', device: 'iPad Pro 13-inch (M5)', size: 'tablet' },
]

/** In words, for the checker: what the shots are of. */
export const SIM_SIZES_SAID = `in the iOS simulator on an ${SIM_SIZES.map((one) => one.device).join(', an ')}`

/** What the gate's own simulators are called: never one an agent tests on. */
export const SIM_PREFIX = 'Done-gate · '

const KEYS = ['app', 'bundle', 'build', 'launch', 'places'] as const

/**
 * What a project says of its app, out of the setting, or null where it says
 * nothing; a sentence where it says some of it and not enough to run.
 */
export function simulatorOf(
  settings: Readonly<Record<string, unknown>>,
  project: string,
): SimulatorApp | string | null {
  const said = settings.simulator
  if (!said || typeof said !== 'object') return null
  const got: Partial<Record<(typeof KEYS)[number], string[]>> = {}
  for (const [key, value] of Object.entries(said as Record<string, unknown>)) {
    if (!key.startsWith(`${project}:`)) continue
    const name = key.slice(project.length + 1).trim() as (typeof KEYS)[number]
    if (!KEYS.includes(name)) continue
    const words = (Array.isArray(value) ? value : [value])
      .map(String)
      .map((one) => one.trim())
      .filter(Boolean)
    if (words.length > 0) got[name] = words
  }
  if (Object.keys(got).length === 0) return null
  const app = got.app?.join(' ')
  const bundle = got.bundle?.join(' ')
  if (!app || !bundle) {
    return `extensions.done-gate.simulator names ${project}’s app without ${app ? 'its bundle id' : 'the built .app'} (${project}:${app ? 'bundle' : 'app'})`
  }
  return {
    app,
    bundle,
    // A line with a `+` in it was split as a list when it was typed in Settings: put back as written.
    build: got.build ? got.build.join('+') : null,
    launch: got.launch ?? [],
    places: got.places ?? [],
  }
}

/** The launch arguments for one place, with the copy's address and the place put in. */
export function launchArgs(
  app: Pick<SimulatorApp, 'launch'>,
  place: string | null,
  tade: string | null,
): string[] {
  return app.launch.map((one) =>
    one.replaceAll('{tade}', tade ?? '').replaceAll('{place}', place ?? ''),
  )
}

/** The file one shot is written to: its place, its device and its size, as `sizeOf` and `lookOf` read them. */
export function simShotFile(place: string, size: (typeof SIM_SIZES)[number]): string {
  return `${place}-${size.look}-${size.size}.png`
}

/** A device as `simctl list -j devices` says one. */
interface SimDevice {
  udid: string
  name: string
  state: string
  isAvailable?: boolean
}

/** Every device `simctl` lists, by runtime, or null where what it printed did not read. */
export function devicesIn(printed: string): SimDevice[] | null {
  let read: unknown
  try {
    read = JSON.parse(printed)
  } catch (err) {
    if (err instanceof SyntaxError) return null
    throw err
  }
  const byRuntime = (read as { devices?: unknown } | null)?.devices
  if (!byRuntime || typeof byRuntime !== 'object') return null
  const out: SimDevice[] = []
  for (const list of Object.values(byRuntime as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue
    for (const one of list) {
      const it = one as Partial<SimDevice>
      if (
        typeof it.udid === 'string' &&
        typeof it.name === 'string' &&
        typeof it.state === 'string'
      )
        out.push({ udid: it.udid, name: it.name, state: it.state, isAvailable: it.isAvailable })
    }
  }
  return out
}

/** How long one app gets to draw after it asked the copy for something, and at most. */
export const SETTLE_MS = 2_500
export const DRAW_MOST_MS = 25_000

type Exec = ExtensionContext['exec']

/** What a shooting run is handed beside the context. */
export interface SimulatorRun {
  project: string
  root: string
  out: string
  app: SimulatorApp
  /** The frozen copy's address, where one is served. */
  tade: string | null
  /** When a device last asked the copy for anything, where one is served: how the app is known to have drawn. */
  askedAt?: () => number
  /** Wait so long; a test's own clock where it has one. */
  wait?: (ms: number) => Promise<void>
  /** The most shots handed over; `MOST` unless said. */
  most?: number
  /** One time in the status bar, for shots compared with another run's. */
  steady?: boolean
  /** Told when its build begins. */
  building?: () => void
  /** Told the pictures taken so far and how many it will take in all, as each is; none and 0 as it begins. */
  taken?: (files: string[], of: number) => void
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Shoot the app at every size. Never throws: no shots is said, with why, and a
 * size that could not be shot is named beside the ones that were.
 */
export async function shootSimulator(
  ctx: Pick<ExtensionContext, 'exec' | 'now'>,
  run: SimulatorRun,
): Promise<Shots> {
  const exec: Exec = ctx.exec
  const wait = run.wait ?? sleep
  await mkdir(run.out, { recursive: true })
  if (run.app.build) {
    run.building?.()
    const built = await exec('/bin/sh', ['-c', run.app.build], {
      cwd: run.root,
      timeoutMs: 15 * 60_000,
      env: { DONE_GATE_SHOTS: run.out, ...(run.tade ? { DONE_GATE_TADE: run.tade } : {}) },
    })
    if (built.code !== 0) {
      return {
        shots: [],
        why: `building ${run.project}’s app answered ${built.code}: ${(built.stderr || built.stdout).trim().slice(-200)}`,
      }
    }
  }
  run.taken?.([], 0)
  const app = isAbsolute(expandHome(run.app.app))
    ? expandHome(run.app.app)
    : join(run.root, run.app.app)
  const listed = await exec('xcrun', ['simctl', 'list', '-j', 'devices', 'available'], {
    timeoutMs: 60_000,
  })
  const devices = listed.code === 0 ? devicesIn(listed.stdout) : null
  if (devices === null) {
    return {
      shots: [],
      why: `the iOS simulator could not be asked which devices it has (xcrun simctl answered ${listed.code}: ${(listed.stderr || listed.stdout).trim().slice(-200)})`,
    }
  }
  const places = run.app.places.length > 0 ? run.app.places : ['app']
  const files: string[] = []
  const loads: { file: string; look: string; loads: string[] }[] = []
  const missed: string[] = []
  for (const size of SIM_SIZES) {
    const name = `${SIM_PREFIX}${size.device}`
    let device = devices.find((one) => one.name === name)
    if (!device) {
      const made = await exec('xcrun', ['simctl', 'create', name, size.device], {
        timeoutMs: 120_000,
      })
      const udid = made.stdout.trim()
      if (made.code !== 0 || udid === '') {
        missed.push(
          `${size.device}: no simulator could be made (${made.stderr.trim().slice(-120)})`,
        )
        continue
      }
      device = { udid, name, state: 'Shutdown' }
    }
    const booted = device.state !== 'Booted'
    const step = async (args: string[], timeoutMs: number, env?: Record<string, string>) =>
      exec('xcrun', ['simctl', ...args], { timeoutMs, ...(env ? { env } : {}) })
    try {
      if (booted) await step(['boot', device.udid], 180_000)
      const up = await step(['bootstatus', device.udid, '-b'], 300_000)
      if (up.code !== 0) {
        missed.push(`${size.device}: it did not boot (${up.stderr.trim().slice(-120)})`)
        continue
      }
      const installed = await step(['install', device.udid, app], 300_000)
      if (installed.code !== 0) {
        missed.push(
          `${size.device}: ${app} did not install (${installed.stderr.trim().slice(-120)})`,
        )
        continue
      }
      if (run.steady) await step(['status_bar', device.udid, 'override', '--time', '9:41'], 30_000)
      for (const place of places) {
        await step(['terminate', device.udid, run.app.bundle], 30_000)
        const launchedAt = ctx.now()
        const launched = await step(
          [
            'launch',
            device.udid,
            run.app.bundle,
            ...launchArgs(run.app, run.app.places.length > 0 ? place : null, run.tade),
          ],
          120_000,
          run.tade ? { SIMCTL_CHILD_DONE_GATE_TADE: run.tade } : undefined,
        )
        if (launched.code !== 0) {
          missed.push(
            `${size.device} ${place}: it did not launch (${launched.stderr.trim().slice(-120)})`,
          )
          continue
        }
        await drawn(ctx.now, wait, launchedAt, run.askedAt)
        const file = simShotFile(place, size)
        const shot = await step(['io', device.udid, 'screenshot', join(run.out, file)], 60_000)
        if (shot.code !== 0) {
          missed.push(`${size.device} ${place}: no screenshot (${shot.stderr.trim().slice(-120)})`)
          continue
        }
        files.push(file)
        run.taken?.([...files], SIM_SIZES.length * places.length)
        loads.push({ file, look: place, loads: [] })
      }
    } finally {
      // Booted here, shut here: three simulators never hold this machine's memory at once.
      if (booted) await step(['shutdown', device.udid], 120_000)
    }
  }
  if (files.length === 0) {
    return { shots: [], why: `no size could be shot: ${missed.join('; ')}` }
  }
  // Which place each shot is of, as a harness says it (`screens.ts`'s `Loaded`).
  await writeFile(join(run.out, LOADS_FILE), `${JSON.stringify(loads)}\n`)
  const choice = picked(files, {
    loads,
    ...(run.most === undefined ? {} : { most: run.most }),
  })
  const unshot = missed.length > 0 ? ` Not shot: ${missed.join('; ')}.` : ''
  return { shots: choice.shots, why: null, picked: `${choice.said}${unshot}` }
}

/**
 * Wait for the app to draw: once it has asked the copy for something since it
 * was launched, and then nothing more for `SETTLE_MS`, never past
 * `DRAW_MOST_MS`. With no copy to ask, `SETTLE_MS` twice.
 */
export async function drawn(
  now: () => number,
  wait: (ms: number) => Promise<void>,
  launchedAt: number,
  askedAt?: () => number,
): Promise<void> {
  if (!askedAt) {
    await wait(SETTLE_MS * 2)
    return
  }
  const until = launchedAt + DRAW_MOST_MS
  while (now() < until) {
    // Nought is never asked at all, whenever the launch was.
    const asked = askedAt()
    if (asked > 0 && asked >= launchedAt && now() - asked >= SETTLE_MS) return
    await wait(250)
  }
}
