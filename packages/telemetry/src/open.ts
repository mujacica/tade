import type { TadeEvent } from '@tade/core'
import { type Later, later } from './later.ts'
import { noReporter } from './none.ts'
import { REPORTERS, type Reporter, type ReporterOptions } from './port.ts'
import { sentryReporter } from './sentry.ts'
import { fromEvent } from './shape.ts'

// Opening a reporter, and the things that feed one: the journal, the process,
// and whatever else chooses to say something went wrong.

REPORTERS.sentry = sentryReporter
REPORTERS.none = async () => noReporter()

/** What the config says about reporting, as a reporter is opened from it. */
export interface TelemetryConfig {
  dsn?: string | undefined
  errors: boolean
  logs: boolean
  metrics: boolean
  /** How much of what Tade does is timed, 0 to 1. Agents' turns are always. */
  traces: number
  /** Time what agents do, as the work of a model: turns, tool calls, tokens. */
  agents: boolean
}

/** What a reporter needs that the config does not say. */
export interface TelemetryHere {
  release: string
  /** Which Tade this is, in Sentry's environment filter: this machine's name (`machine.name`). */
  environment?: string
  /** The person's home, replaced with `~` in everything sent. */
  home: string
  /** Every credential held now, taken out of everything sent exactly (`heldIn`). */
  held?: () => readonly string[]
  /** Where Tade itself is, so a stack frame in it is one you could fix. */
  root?: string
  /** Somewhere to put what would have been sent, for tests. */
  sink?: (envelope: unknown) => void
  now?: () => number
}

/**
 * Whether anything is asked for at all: every switch off sends nothing, as
 * `telemetry.driver: none` did, which a file that said it is read as (`gone.ts`).
 */
function asked(config: TelemetryConfig): boolean {
  return config.errors || config.logs || config.metrics || config.agents || config.traces > 0
}

/**
 * The reporter this Tade runs with. Nothing is sent unless somewhere to send
 * it was set, so the answer is `none` until someone asks for more — and a
 * reporter that cannot be opened is never the reason Tade does not open.
 */
export async function openReporter(
  config: TelemetryConfig,
  here: TelemetryHere,
): Promise<Reporter> {
  const dsn = (config.dsn ?? '').trim()
  const make = REPORTERS.sentry
  if (!dsn || !make || !asked(config)) return noReporter()
  const options: ReporterOptions = {
    dsn,
    release: here.release,
    environment: here.environment ?? 'laptop',
    errors: config.errors,
    logs: config.logs,
    metrics: config.metrics,
    traces: config.traces,
    agents: config.agents,
    home: here.home,
    ...(here.held ? { held: here.held } : {}),
    ...(here.root ? { root: here.root } : {}),
    ...(here.sink ? { sink: here.sink } : {}),
    ...(here.now ? { now: here.now } : {}),
  }
  return make(options).catch(() => noReporter())
}

/**
 * The same reporter, usable at once and opened only when `open` is called —
 * which the window does once it has drawn (`later.ts`). Whether it is `on` is
 * the same question `openReporter` asks, answered now: a DSN, Sentry's
 * reporter registered, and something asked of it.
 */
export function openReporterLater(config: TelemetryConfig, here: TelemetryHere): Later {
  const on = (config.dsn ?? '').trim() !== '' && REPORTERS.sentry !== undefined && asked(config)
  return later(() => openReporter(config, here), { on, ...(here.now ? { now: here.now } : {}) })
}

/**
 * Trouble sent once per reporter, by its fingerprint: a harness fault (`harness_fault`) is one
 * issue per kind however many agents hit it, and its count is the metric beside it. Everything
 * else is sent as it comes, as it always was.
 */
const ONCE = ['tade', 'harness_fault']
const sent = new WeakMap<Reporter, Set<string>>()

function firstOf(reporter: Reporter, fingerprint: readonly string[] | undefined): boolean {
  if (!fingerprint || !ONCE.every((part, at) => fingerprint[at] === part)) return true
  const key = fingerprint.join('\0')
  const seen = sent.get(reporter) ?? new Set<string>()
  sent.set(reporter, seen)
  if (seen.has(key)) return false
  seen.add(key)
  return true
}

/** A journal event, reported as whatever it is worth: an issue, a line, a number. */
export function saw(reporter: Reporter, event: TadeEvent, home: string): void {
  if (!reporter.on) return
  const what = fromEvent(event, home)
  if (what.trouble && firstOf(reporter, what.trouble.fingerprint)) reporter.trouble(what.trouble)
  if (what.note) reporter.note(what.note)
  for (const measure of what.measures ?? []) reporter.measure(measure)
}

/**
 * Report what would otherwise go unseen, and keep what Node does about it —
 * which is not the same answer for the two things Node can hand over.
 *
 * An uncaught exception still ends Tade, after whoever is holding the terminal
 * has had it back and the crash has had its one chance to be sent.
 *
 * A promise nobody awaited is reported, and nothing else. Registering the
 * listener below is itself what turns Node's default off — a rejection is
 * raised as an uncaught exception only while no hook is set — so a `throw`
 * here is not Node's answer being passed along, it is this function
 * manufacturing the crash. It did: a dynamic `import()` in somebody else's
 * code, compiled while the window ran, rejected on a Node that had no
 * callback for it, and the window died of a promise it had never touched.
 * Under the `pty` driver the lanes are the window's own children, so that is
 * every agent in the checkout, killed by somebody else's import. A rejection
 * is a bug worth knowing about; it is not a reason to end the window.
 */
export function watchProcess(
  reporter: Reporter,
  opts: { where: string; onFatal?: () => void | Promise<void>; exit?: (code: number) => void },
): () => void {
  const exit = opts.exit ?? ((code: number) => process.exit(code))
  const crashed = (error: unknown) => {
    reporter.trouble({ error, where: opts.where, level: 'fatal' })
    void (async () => {
      await Promise.resolve(opts.onFatal?.()).catch(() => {})
      await reporter.flush(2_000)
      exit(1)
    })()
  }
  const rejected = (reason: unknown) => {
    reporter.trouble({ error: reason, where: opts.where, level: 'error' })
  }
  process.on('uncaughtException', crashed)
  process.on('unhandledRejection', rejected)
  return () => {
    process.removeListener('uncaughtException', crashed)
    process.removeListener('unhandledRejection', rejected)
  }
}
