import {
  decidesOf,
  type RouteQuery,
  type Schedule,
  sourceOf,
  TASK_SIZES,
  type TaskSize,
} from '@tade/core'
import type { Workbench } from '@tade/workbench'
import { previewLabel } from '../start-size-route.ts'

function scheduleRoute(one: Schedule, size: TaskSize | undefined): RouteQuery {
  return { project: one.project, role: 'act', source: sourceOf({ by: `schedule:${one.id}` }), size }
}

function scheduleOverride(one: Schedule) {
  return one.does.kind === 'agent' ? one.does.model : undefined
}

export function scheduleModel(client: Pick<Workbench, 'plannedAgentModel'>, one: Schedule) {
  if (one.does.kind === 'ask' || decidesOf(one.does) === null) return undefined
  return previewLabel(
    (...args) => client.plannedAgentModel(...args),
    scheduleRoute(one, one.does.size),
    undefined,
    scheduleOverride(one),
  )
}

export function sizesForSchedule(
  client: Pick<Workbench, 'schedules' | 'plannedAgentModel'>,
  id: string,
) {
  const one = client.schedules().find((each) => each.id === id)
  if (!one) return []
  return TASK_SIZES.map((size) => ({
    size,
    model: previewLabel(
      (...args) => client.plannedAgentModel(...args),
      scheduleRoute(one, size),
      undefined,
      scheduleOverride(one),
    ),
  }))
}

/** Only rules that make agents have a size. Keep their clock, identity and pause. */
export async function setScheduleSize(
  client: Pick<Workbench, 'schedules' | 'setSchedule'>,
  id: string,
  size: TaskSize,
  by: string,
): Promise<void> {
  const one = client.schedules().find((each) => each.id === id)
  if (!one || one.does.kind === 'ask' || decidesOf(one.does) === null) {
    throw new Error(`${id} does not make agents`)
  }
  if (one.does.size !== size) await client.setSchedule({ ...one, does: { ...one.does, size } }, by)
}
