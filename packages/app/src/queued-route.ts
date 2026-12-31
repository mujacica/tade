import { type Queued, roleOfTask, sourceOf, type Task, taskOrigin } from '@tade/core'
import { type ModelPreview, plannedSizeLabel } from './start-size.ts'
import { previewLabel } from './start-size-route.ts'

export interface QueuedWithRoute extends Queued {
  planned?: string
}

/** The size and model a start would run on now, whoever asked for it: what its page says before it starts. */
export function queuedRuns(
  task: Task,
  preview: ModelPreview,
): { size: string | null; model: string } {
  return { size: task.size ?? null, model: modelOf(task, preview) }
}

/** Read the task's size, never today's size on the schedule that made it. */
export function queuedRoute(task: Task, preview: ModelPreview): string | undefined {
  if (!task.start || taskOrigin(task.by).kind !== 'schedule') return undefined
  return `${plannedSizeLabel(task.size ?? null)} · ${modelOf(task, preview)}`
}

function modelOf(task: Task, preview: ModelPreview): string {
  return previewLabel(
    preview,
    {
      project: task.project,
      role: roleOfTask(task.produces, undefined),
      source: sourceOf(task),
      size: task.size,
    },
    task.harness,
    task.start?.model,
  )
}
