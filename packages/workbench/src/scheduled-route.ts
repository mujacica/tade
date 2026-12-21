import { type PlanChoice, type PlanSource, planStandings, planTooTight } from '@tade/core'
import type { WorkerAdapter, WorkerModel } from '@tade/harnesses-core'

/** The queue records these refusals as holds, before any agent start is written. */
export class ScheduledRouteHold extends Error {
  readonly plan: boolean

  constructor(because: string, plan = false) {
    super(because)
    this.plan = plan
  }
}

/** Use the actual launch model and adapter, not the account label as a proxy for payment. */
export async function scheduledRoute(
  adapter: WorkerAdapter,
  model: WorkerModel | undefined,
  resuming: boolean,
  cwd: string,
  choice: PlanChoice,
  plans: () => readonly PlanSource[],
  holdPlan: boolean,
  now: () => number,
): Promise<string | null> {
  if (!adapter.startCredential) return null
  if (!model && resuming) return 'could not tell which credential the saved conversation uses'
  const selected = adapter.launchModel?.(model) ?? model
  if (!selected?.provider)
    throw new ScheduledRouteHold('could not resolve a provider for the scheduled model')
  const label = `${selected.provider}/${selected.id}`
  const check = await adapter.startCredential(selected, cwd)
  if (check.kind === 'blocked') throw new ScheduledRouteHold(`${label}: ${check.because}`)
  if (check.kind === 'account-plan') {
    // The provider just confirmed a subscription. Durable's default account
    // row describes a mixed-use harness, not what this credential pays for.
    const standings = planStandings(
      plans().map((one) => ({ ...one, pays: 'plan' })),
      now(),
    )
    const hold = holdPlan ? planTooTight(standings, choice, 'scheduled', null) : null
    if (hold) throw new ScheduledRouteHold(hold.because, true)
    if (standings.some((one) => one.windows.length > 0 && !one.remembered && !one.reset?.length))
      return null
  } else if (!check.unknownQuota) return null
  return `${label}: quota is unknown for the selected credential`
}
