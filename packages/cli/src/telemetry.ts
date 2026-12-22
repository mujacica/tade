import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import {
  type Config,
  defaultConfigPath,
  loadConfig,
  machineLabel,
  planStandings,
  RUNTIME_EVENTS,
  runtimeFrom,
  startOfToday,
  type TadeEvent,
  type Unsubscribe,
  workedOf,
} from '@tade/core'
import {
  heldIn,
  type Later,
  noReporter,
  openReporter,
  openReporterLater,
  type Reporter,
  saw,
} from '@tade/telemetry'
import type { Workbench } from '@tade/workbench'
import { parse as parseYaml } from 'yaml'
import { version } from './version.ts'

// Tade reporting its own trouble.
//
// One place decides whether anything is sent and what it is scrubbed against,
// so no command has to think about it. Off unless a DSN is set, and then it is
// the user's own Sentry project — which is what lets the Sentry extension
// watch Tade's own issues and hand one to an agent.

/**
 * Where a DSN can be, when it is not in the config file — and it is the
 * fallback under the setting, never over it. A DSN typed into Settings is the
 * one that is used: a setting Tade accepts and ignores is worse than one it
 * does not have, and this is a machine's default for anybody who never typed
 * one in. The field says as much, its fallback naming the variable.
 */
const DSN_ENV = 'TADE_TELEMETRY_DSN'

/** Where Tade itself is, so a frame in its own code is one you could fix. */
const ROOT = fileURLToPath(new URL('../../../', import.meta.url))

/** Where to send and what is sent, as `openReporter` takes it: the setting over the variable. */
function telemetryOf(config: Config): Config['telemetry'] {
  const dsn = config.telemetry.dsn.trim() || (process.env[DSN_ENV] ?? '').trim()
  return { ...config.telemetry, dsn }
}

/**
 * Every credential this Tade holds, asked at each send: what the config it
 * opened with holds, what the file holds now — a key pasted into Settings
 * while the window runs is written there, and read again only when the file
 * changed — and the environment's. A file that cannot be read keeps the last
 * answer; nothing here may throw into the reporter.
 */
export function heldBy(config: Config, path = defaultConfigPath()): () => readonly string[] {
  const opened = heldIn(config, process.env)
  let seen = -1
  let now: readonly string[] = opened
  return () => {
    try {
      const changed = statSync(path).mtimeMs
      if (changed !== seen) {
        seen = changed
        now = [
          ...new Set([...opened, ...heldIn(parseYaml(readFileSync(path, 'utf8')), process.env)]),
        ]
      }
    } catch {
      // The last answer stands: a config mid-write is not a reason to send a key.
    }
    return now
  }
}

/** What a reporter needs that the config does not say. */
function here(
  config: Config,
  {
    configPath,
    ...opts
  }: { sink?: (envelope: unknown) => void; now?: () => number; configPath?: string },
) {
  return {
    release: `tade@${version()}`,
    // Which Tade this is in Sentry's filter: what this machine is called, never its host name.
    environment: machineLabel(config.machine.name),
    // Paths are scrubbed against the person's own home, so nothing says who they are.
    home: homedir(),
    // And every key it holds, exactly: a pattern cannot find a VAPID key, a
    // hex webhook secret or a key whose issuer chose no prefix.
    held: heldBy(config, configPath),
    root: ROOT,
    ...opts,
  }
}

/**
 * The reporter for this run: `none` unless somewhere to send was set.
 * `configPath` is the file the config came from, where it is not this
 * machine's own — a Tade Server's home has its own — so the keys a person
 * pastes in later are read again from the file that holds them.
 */
export function reporterFor(
  config: Config,
  opts: { sink?: (envelope: unknown) => void; now?: () => number; configPath?: string } = {},
): Promise<Reporter> {
  return openReporter(telemetryOf(config), here(config, opts))
}

/**
 * The reporter of a home whose config is somewhere else than this machine's —
 * a Tade Server's or a node's, `<home>/config.yaml` — where its own work is
 * timed, with `$TADE_TELEMETRY_DSN` under it as everywhere: `none` for a config
 * that names no DSN, and for one that will not load, which is said in words
 * (`said`) — a server held with no owner's Tade has nobody else to say it.
 */
export async function reporterIn(
  configPath: string,
  opts: { sink?: (envelope: unknown) => void; said?: (message: string) => void } = {},
): Promise<Reporter> {
  const { said, ...rest } = opts
  const loaded = await loadConfig(configPath)
  if (!loaded.ok) {
    said?.(unreportedBecause(loaded.path, loaded.issues))
    return noReporter()
  }
  return reporterFor(loaded.config, { ...rest, configPath })
}

/** Why a home whose config will not load reports nothing of its own, in words somebody can act on. */
export function unreportedBecause(
  path: string,
  issues: readonly { path: string; message: string }[],
): string {
  const first = issues[0]
  const what = first ? `${first.path ? `${first.path}: ` : ''}${first.message}` : 'it will not load'
  return `${path} will not load (${what}), so none of this home's own trouble is reported anywhere — no crash, no warning, no timing — until it is fixed and this is started again`
}

/**
 * What a journal says that is worth reporting, read straight off a journal
 * with no workbench over it — a Tade Server held without the owner's Tade —
 * as `saw` reads it: Tade's own warnings as issues, the rest as lines.
 */
export function reportLines(
  reporter: Reporter,
  journal: { subscribe(listener: (event: TadeEvent) => void): () => void },
): Unsubscribe {
  if (!reporter.on) return () => {}
  const home = homedir()
  return journal.subscribe((event) => saw(reporter, event, home))
}

/**
 * The same reporter for the window, usable at once and opened once it has
 * drawn (`open`): loading the SDK was a quarter to half a second before the
 * first frame, on every open of a Tade with a DSN (`@tade/telemetry`'s
 * `later.ts`).
 */
export function reporterLater(
  config: Config,
  opts: { sink?: (envelope: unknown) => void; now?: () => number } = {},
): Later {
  return openReporterLater(telemetryOf(config), here(config, opts))
}

/**
 * Everything the journal says, reported as whatever it is worth: Tade's own
 * warnings as issues, what happened around them as logs, what was spent as
 * numbers. How many agents are running is counted where it changes, so nothing
 * new runs on a timer for it.
 */
export function reportJournal(reporter: Reporter, client: Workbench): Unsubscribe {
  if (!reporter.on) return () => {}
  const home = homedir()
  return client.subscribe((event) => {
    saw(reporter, event, home)
    if (event.type === 'run_started' || event.type === 'run_exited') {
      reporter.measure({
        at: Date.now(),
        name: 'tade.agents',
        kind: 'gauge',
        value: client.runs().length,
      })
      void reportRuntime(reporter, client)
    }
    // A harness that watches its own limits has just been told where they
    // stand, because a turn is what uses them up. Read from what it already
    // holds, so this asks nobody anything.
    if (event.type === 'turn_done') reportLimits(reporter, client)
  })
}

/**
 * How long the agents have run, as `runtimeFrom` derives it.
 *
 * Derived and re-sent rather than counted when a run ends, because the event
 * that ends a run is the one most often missing: the journal behind
 * `runtime.ts` had 100 `run_started` and 35 `run_exited`, so a duration
 * emitted on exit would lose two runs in three. A gauge of the total instead,
 * recomputed from the same reading the window draws, which is right whether or
 * not anybody wrote the exit.
 */
async function reportRuntime(reporter: Reporter, client: Workbench): Promise<void> {
  const events = await client.eventsAway({ types: [...RUNTIME_EVENTS] }).catch(() => [])
  if (events.length === 0) return
  const now = Date.now()
  const ran = runtimeFrom(events, { since: startOfToday(now), now })
  for (const [project, runtime] of Object.entries(ran.byProject)) {
    reporter.measure({
      at: now,
      name: 'tade.agent.runtime',
      kind: 'gauge',
      value: runtime.ms,
      unit: 'millisecond',
      about: { project },
    })
    // And how much of that a model was actually working, which is the half
    // that pairs with what it cost. Only where something could say: a run
    // whose turns have ends and no beginnings cannot answer this, and a zero
    // sent for it would be a measurement of nothing drawn as a measurement.
    if (workedOf(runtime) === 'unrecorded') continue
    reporter.measure({
      at: now,
      name: 'tade.agent.working',
      kind: 'gauge',
      value: runtime.workingMs,
      unit: 'millisecond',
      about: { project },
    })
  }
}

/**
 * How much of each plan is used, for the harnesses that can say — and only
 * where what they said is still about the window running now.
 *
 * The fullest window of a harness is the one reported: an account's name is a
 * name somebody wrote, so it can never be a dimension, and two accounts of one
 * harness would otherwise write the same series twice. The fullest is the one
 * that stops somebody working, which is what a gauge here is for.
 */
function reportLimits(reporter: Reporter, client: Workbench): void {
  const now = Date.now()
  const fullest = new Map<string, number>()
  for (const standing of planStandings(client.planUsage(), now)) {
    for (const window of standing.windows) {
      const key = `${standing.harness}\u0000${window.label}`
      fullest.set(key, Math.max(fullest.get(key) ?? 0, window.used))
    }
  }
  for (const [key, used] of fullest) {
    const [harness = '', window = ''] = key.split('\u0000')
    reporter.measure({
      at: now,
      name: 'tade.plan.used',
      kind: 'gauge',
      value: used,
      unit: 'percent',
      about: { harness, window },
    })
  }
}

/**
 * A command that ended in a crash, reported on its way out. Read from the
 * config on the error path only: a command that worked never opens this.
 */
export async function reportCrash(
  error: unknown,
  argv: readonly string[],
  opts: { sink?: (envelope: unknown) => void } = {},
): Promise<void> {
  try {
    const loaded = await loadConfig(defaultConfigPath())
    if (!loaded.ok) return
    const reporter = await reporterFor(loaded.config, opts)
    if (!reporter.on) return
    const command = argv.slice(2).find((arg) => !arg.startsWith('-')) ?? 'tade'
    reporter.trouble({ error, where: `tade ${command}`, level: 'fatal' })
    await reporter.close()
  } catch {
    // Reporting a crash must never be the reason for another one.
  }
}
