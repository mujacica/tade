import { type Config, decidesOf, type Schedule, sourceOf, type TaskSize } from '@tade/core'
import type { Workbench } from '@tade/workbench'

import { startSizes } from '../start-size.ts'

export function sizesForSchedule(config: Config, one: Pick<Schedule, 'id' | 'project'>) {
  const source = sourceOf({ by: `schedule:${one.id}` })
  return startSizes(config, { project: one.project, role: 'act', ...(source ? { source } : {}) })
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
