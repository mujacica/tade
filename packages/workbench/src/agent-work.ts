import {
  type HarnessAccount,
  WORK_CAN,
  type WorkCan,
  type WorkerAdapter,
} from '@tade/harnesses-core'
import { HARNESS_ADAPTERS, type HarnessOptions } from './harnesses.ts'

// Where one agent's own words and work are read from (`WorkerAdapter.work`), as
// plain data: the window reads none of it itself, because a record is hundreds
// of megabytes and the window draws on one thread. What is here is handed to a
// thread, which makes the same adapter out of it (`adapterOf`).

/** What an adapter is made from that a thread can be handed. */
export type WorkOptions = Pick<
  HarnessOptions,
  'runDir' | 'socketDir' | 'approvals' | 'sessionsRoot' | 'home'
> & { account?: HarnessAccount }

/** What a page's cleaning and answer need, including one already read on another machine. */
export interface WorkPageSource {
  harness: string
  task: string
  /** What its harness can give, each with why not where it cannot. */
  can: Record<WorkCan, string | null>
}

/** An agent's record here, as whoever reads it needs to know it. */
export interface WorkSource extends WorkPageSource {
  cwd: string
  options: WorkOptions
  /** How often it may be looked at while somebody follows it. */
  everyMs: number
}

/**
 * What a harness can give of an agent's work: null for what it can, and for
 * what it cannot the sentence its adapter says it with.
 */
export function workCan(adapter: WorkerAdapter): Record<WorkCan, string | null> {
  const { work, why } = adapter.capabilities
  return Object.fromEntries(
    WORK_CAN.map((can) => [can, work[can] ? null : `${adapter.id} ${why[`work.${can}`] ?? ''}`]),
  ) as Record<WorkCan, string | null>
}

/** What a thread makes its adapters from, out of what this window makes its own from. */
export function workOptions(opts: HarnessOptions, account: HarnessAccount | null): WorkOptions {
  return {
    runDir: opts.runDir,
    socketDir: opts.socketDir,
    approvals: opts.approvals,
    ...(opts.sessionsRoot ? { sessionsRoot: opts.sessionsRoot } : {}),
    ...(opts.home ? { home: opts.home } : {}),
    ...(account ? { account } : {}),
  }
}

/** The adapter that reads a source, made on whatever thread asks. Never one that runs anything. */
export function adapterOf(source: Pick<WorkSource, 'harness' | 'options'>): WorkerAdapter {
  const make = HARNESS_ADAPTERS[source.harness]
  if (make === undefined) throw new Error(`no harness called ${source.harness}`)
  return make({ ...source.options, supervised: false })
}
