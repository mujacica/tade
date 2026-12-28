import {
  type IntakeItem,
  intakeOf,
  type PlanChoice,
  type PlanSource,
  planStandings,
  planTooTight,
  type StartSays,
} from '@tade/core'
import { inTime } from '@tade/web'
import { intakeStands } from '@tade/workbench'
import { NoLinkRuns } from '@tade/workbench/link-start'
import type { CheckedLaunch } from '@tade/workbench/scheduled-route'
import type { Wiring } from './context.ts'

// What holds queued work at the moment it would start, beyond what the queue's
// own rule reads: the credential, plan, grant and source for work from outside.

/** How long a sign-in that can be asked for its plan has, before a start is let through to find out. */
export const ASK_PLANS_MS = 10_000

/** The existing plan choice where the launcher cannot verify what pays. */
async function spentBy(wire: Wiring, task: string): Promise<PlanChoice | null> {
  const known = await wire.opts.client.agentHarness(task).catch((err: unknown) => {
    wire.note(err)
    return null
  })
  return known ? { harness: known.harness, account: known.account } : null
}

/**
 * Work from outside running now, where any is: what an unknown plan lets one
 * start through at a time for (`planTooTight`'s `probing`). A run still open of
 * a task not finished — one that has finished has said what it will.
 */
export function probingNow(
  wire: Wiring,
  intake: ReadonlyMap<string, IntakeItem>,
  finished: ReadonlyMap<string, unknown>,
): string | null {
  const running = wire.opts.client
    .runs()
    .find((run) => intakeOf(intake, run.task) !== null && !finished.has(run.task))
  return running?.task ?? null
}

/**
 * What a start from outside about to be decided would spend — after asking,
 * first and with a deadline, the sign-in it would run as, where that one can
 * be asked without running anything and the rule would otherwise let the start
 * through to find out. An answer asked for costs nothing and a start costs an
 * agent, so the asked one is preferred; one that did not come in time leaves
 * the plan unknown, and the start goes as the rule says. No other sign-in is
 * asked: the rule reads only this one, so its answer could change nothing.
 */
async function planFor(
  wire: Wiring,
  spends: PlanChoice | null,
  probing: string | null,
  confirmedPlan: boolean,
): Promise<StartSays | null> {
  if (!spends) return null
  const client = wire.opts.client
  const decide = (sources: readonly PlanSource[]) => {
    const chosen = sources.filter(
      (one) => one.harness === spends.harness && one.account === spends.account,
    )
    // A confirmed subscription can be on Durable's mixed-use sign-in row.
    const plans = confirmedPlan ? chosen.map((one) => ({ ...one, pays: 'plan' as const })) : chosen
    return planTooTight(planStandings(plans, wire.now()), spends, 'outside', probing)
  }
  const sources = client.planUsage(spends)
  const says = decide(sources)
  if (says?.kind !== 'probe') return says
  // Let through means this sign-in is on a plan nobody can see yet.
  const spent = sources.find(
    (one) => one.harness === spends.harness && one.account === spends.account,
  )
  if (spent?.can !== 'anytime') return says
  const ask = client.askPlans(ASK_PLANS_MS, spends).catch((err: unknown) => {
    wire.note(err)
    return null
  })
  const asked = await inTime(ask, ASK_PLANS_MS + 1_000, null)
  return decide(asked ?? client.planUsage(spends))
}

/** Check the grant, the launch's spending, and the source, in that order. */
export async function intakeStarting(
  wire: Wiring,
  one: IntakeItem,
  task: string,
  cwd: string,
  probing: string | null,
): Promise<{ says: StartSays | null; verified: CheckedLaunch | null }> {
  const host = wire.opts.extensions
  const schedule = wire.opts.client.schedules().find((kept) => kept.id === one.schedule)
  const input = schedule?.does.kind === 'watch' ? schedule.does.input : {}
  let verified: CheckedLaunch | null = null
  const says = await intakeStands({
    config: wire.opts.config,
    item: one,
    plan: async () => {
      let found: CheckedLaunch | null
      try {
        found = await wire.opts.client.queuedCredential(task, cwd)
      } catch (err) {
        // Its project's links have no room now: it waits, as the start itself would.
        if (err instanceof NoLinkRuns) return { kind: 'waits', because: err.message }
        // An adapter error can carry credentials; say which check failed, not its raw text.
        const timedOut = err instanceof Error && err.name === 'TimeoutError'
        return {
          kind: 'held',
          because: `could not check the credential for the launch route${timedOut ? ' before the deadline' : ''}`,
        }
      }
      const check = found?.check
      if (check?.kind === 'blocked') return { kind: 'held', because: check.because }
      if (check?.kind === 'ready' && check.apiKey) {
        verified = found
        return null
      }
      const confirmedPlan = check?.kind === 'account-plan'
      if (confirmedPlan) verified = found
      const spends = found?.choice ?? (await spentBy(wire, task))
      return planFor(wire, spends, probing, confirmedPlan)
    },
    recheck: async (key) => {
      if (!host) throw new Error('this window runs no extensions')
      if (!one.watch) throw new Error('nothing says which watch found it')
      return host.recheck(one.watch, { project: one.project, input, key })
    },
  })
  return { says, verified }
}
