import { branchOfTask } from '@tade/core'
import type { ExtensionWatch } from '@tade/extensions-core'
import { asLookFailed, RINGS, whereOf } from './forge.ts'

/** How soon it looks again while a task waits on its review: the old clock's ten minutes. */
export const AGAIN_MS = 10 * 60_000

// Whether the review a task opened was merged or closed: what the `settled`
// done rule is met by (design §8.3 — "PR merged or closed: task_done, sandbox
// destroyed"), and a task on a server has that rule unless it was made with
// another.
//
// **And any other task that opened a review**, whatever finishes it: that its
// work landed is what the person's to-do list says of it (`todosFrom`), and
// nothing else here ever hears of a merge somebody pressed on the forge.
//
// **It finishes nothing.** A watch may only add work, and what it adds here is
// a fact: a `review_settled` line, written once through the window
// (`ExtensionWorkbench.settled`). The task's own rule reads it in the window and
// writes `task_done` as every rule does (`ruleMet`), and the window closes a
// finished boxed agent's box (`close-when-done.ts`), its work brought back
// first. It starts nothing and tells nobody, so it finds nothing.
//
// This extension is asked because it holds the forge's credential — on a
// server, the GitHub App's — which nothing that polls status has.

export const settled: ExtensionWatch = {
  id: 'settled',
  title: 'Reviews merged or closed',
  means:
    'looks at the reviews tasks opened and writes down when one is merged or closed, so the to-do list says so and a task waiting on that finishes',
  // Woken by a review opened or merged through Tade and by a commit landing,
  // and by itself while a task waits on its review (`again`), as the clock
  // used to every ten minutes; the hour is the sweep.
  every: '1h',
  wokenBy: { tools: ['review_open', 'review_merge'], events: ['commit_seen'] },
  network: true,
  // A doorbell matched on the repository says so. A server links to no other
  // machine of the person's, so there is no twin to leave it to there.
  about: 'repository',
  // On without anybody turning it on: a look with no task waiting on its
  // review asks the forge nothing, it uses the credential the extension
  // already has, and it tells nobody anything.
  standing: true,
  offers: 'ask',
  doorbell: RINGS.settled,

  async check(ctx) {
    const since = new Date(ctx.now()).toISOString()
    const tade = ctx.tade
    if (!tade?.settling || !tade.settled) {
      return { found: [], since, said: 'this window cannot say which tasks wait on a review' }
    }
    const project = ctx.watching.name
    const waiting = new Map<string, string>()
    for (const { task, branch } of (await tade.reviewing?.(project)) ?? [])
      waiting.set(task, branch)
    for (const task of await tade.settling(project))
      waiting.set(task, await branchOfTask(ctx.home, task))
    if (waiting.size === 0) return { found: [], since }
    // A merge on the forge says nothing here, so while one waits it is asked again soon.
    const again = AGAIN_MS
    const where = await whereOf(ctx, ctx.watching)
    if ('problem' in where) throw new Error(where.problem)
    for (const [task, branch] of waiting) {
      // A forge that did not answer is a look that failed, never "still open".
      const review = await where.forge
        .reviewOf(where.repo, branch)
        .catch((err: unknown) => Promise.reject(asLookFailed(err, where)))
      if (!review || (review.state !== 'merged' && review.state !== 'closed')) continue
      // A review on its branch naming another task is not this task's.
      if (review.task && review.task !== task) continue
      await tade.settled(task, {
        state: review.state,
        url: review.url,
        number: review.ref.number,
      })
    }
    return { found: [], since, again }
  },
}
