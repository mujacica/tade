import { type PlanChoice, type PlanSource, planStandings, planTooTight } from '@tade/core'
import type { StartCredential, WorkerAdapter, WorkerModel } from '@tade/harnesses-core'

export interface CheckedLaunch {
  choice: PlanChoice
  selected: WorkerModel
  check: StartCredential
}

export function launchSelection(adapter: WorkerAdapter, model: WorkerModel | undefined) {
  return adapter.launchModel?.(model) ?? model
}

/** A credential check says only what the selected adapter can verify. */
export async function checkLaunch(
  adapter: WorkerAdapter,
  model: WorkerModel | undefined,
  cwd: string,
  choice: PlanChoice,
): Promise<CheckedLaunch | null> {
  if (!adapter.startCredential) return null
  const selected = launchSelection(adapter, model)
  if (!selected?.provider) return null
  return { choice, selected, check: await adapter.startCredential(selected, cwd) }
}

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
  const checked = await checkLaunch(adapter, model, cwd, choice)
  if (!checked) throw new ScheduledRouteHold('could not resolve a provider for the scheduled model')
  const { selected, check } = checked
  const label = `${selected.provider}/${selected.id}`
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
