import { z } from 'zod'

/**
 * How much work a task is, chosen by whoever makes it and never guessed from
 * its words. Each size may name a model or a route of its own (`workers.sizes`),
 * so small and simple work can run on a cheaper model than cross-cutting work.
 */
export const TASK_SIZES = ['small', 'medium', 'large'] as const
export type TaskSize = (typeof TASK_SIZES)[number]
export const TaskSize = z.enum(TASK_SIZES)
