import type { Caller, ToolAnswer } from '@tade/extensions-core'
import type { Review } from '@tade/server/surfaces'

// A task's pull request, for the server's surfaces to link where the task was
// asked for — Slack's plan message, Linear's agent session (design §8.2).
//
// **Read off the forge, never from anything Tade keeps** (which review an
// agent opened is read out of git and the forge): through the review
// extension's own `review_list`, which reads one shared poll of the forge, and
// matched by the `Tade-Task:` trailer the review's body carries. No poll of its
// own, so asking at every turn an agent ends costs nothing the review watch
// does not already spend.
//
// Where no extension offers `review_list` (turned off, or `--safe`), there is
// nobody to ask, and that is no review rather than a warning at every turn.

/** The part of the extension host this asks. */
export interface ReviewHost {
  specs(audience: 'orchestrator'): readonly { name: string }[]
  call(
    name: string,
    input: Record<string, unknown>,
    options: { caller: Caller },
  ): Promise<ToolAnswer>
}

const LIST = 'review_list'

export async function reviewOfTask(host: ReviewHost, task: string): Promise<Review | null> {
  if (!host.specs('orchestrator').some((one) => one.name === LIST)) return null
  const slash = task.indexOf('/')
  const answer = await host.call(
    LIST,
    { who: 'both', ...(slash > 0 ? { project: task.slice(0, slash) } : {}) },
    { caller: { kind: 'orchestrator' } },
  )
  const rows = Array.isArray(answer.data) ? (answer.data as unknown[]) : []
  for (const row of rows) {
    const one = typeof row === 'object' && row !== null ? (row as Record<string, unknown>) : null
    if (one?.task === task && typeof one.url === 'string' && one.url.startsWith('https://'))
      return { url: one.url, title: typeof one.title === 'string' ? one.title : one.url }
  }
  return null
}
