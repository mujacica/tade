import { type Queued, roleOfTask, sourceOf, type Task, taskOrigin } from '@tade/core'
import { type ModelPreview, plannedSizeLabel } from './start-size.ts'
import { previewLabel } from './start-size-route.ts'

export interface QueuedWithRoute extends Queued {
  planned?: string
}

/** Read the task's size, never today's size on the schedule that made it. */
export function queuedRoute(task: Task, preview: ModelPreview): string | undefined {
  if (!task.start || taskOrigin(task.by).kind !== 'schedule') return undefined
  const model = previewLabel(
    preview,
    {
      project: task.project,
      role: roleOfTask(task.produces, undefined),
      source: sourceOf(task),
      size: task.size,
    },
    task.harness,
    task.start.model,
  )
  return `${plannedSizeLabel(task.size ?? null)} · ${model}`
}
