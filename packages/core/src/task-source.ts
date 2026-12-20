import { z } from 'zod'

/**
 * Where work came from that may run on a route of its own
 * (`workers.sources`): what Slack, Linear, GitHub, Sentry or Jira started. A
 * task says it in `via`, or in who made it (`by: intake:<source>`, `sourceOf`).
 */
export const TASK_SOURCES = ['slack', 'linear', 'github', 'sentry', 'jira'] as const
export const TaskSource = z.enum(TASK_SOURCES)
export type TaskSource = z.infer<typeof TaskSource>
