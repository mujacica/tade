import type { ExtensionWatch } from '@tade/extensions-core'
import { ciOn, type Standing, standingAt, standingOn } from './commit.ts'
import { RINGS } from './forge.ts'

/** How soon it looks again while a task's wait on CI is unsettled: the old clock's five minutes. */
export const AGAIN_MS = 5 * 60_000

// CI finishing on the commit of a task that waits for it (`tade_wait` for
// `ci`): what wakes that wait when the run is a forge's.
//
// The checks a task runs here reach the journal on their own (`check_ran`), but
// nothing wrote a forge's: `branch-checks` reports only red, and only as work
// to start, so a ci wait on a pushed commit going green was woken at its
// deadline, an hour on. This asks the forge about each waiting task's commit
// and writes a `ci_settled` line through the window
// (`ExtensionWorkbench.ciSettled`) once its CI has finished, green or red; the
// wait's own fold wakes it (`core/src/waits.ts`).
//
// **It finishes nothing and starts nothing**, so it finds nothing: a red run is
// still `branch-checks`'s to start work on. **Only the commit itself**: a
// commit not pushed yet has no CI of its own, and what `ciOn` reads off an
// ancestor in its place (`fallback`) is about other work, so it wakes nobody.
// And with no task waiting it asks the forge nothing at all.

export const ciWaits: ExtensionWatch = {
  id: 'ci-waits',
  title: 'CI finishing for agents waiting on it',
  means:
    'looks at CI on the commit of each task waiting for it (tade_wait), and writes down when it finished so that agent is woken',
  // Woken by a wait being written and by a commit landing, and by itself
  // while a wait is unsettled (`again`); the hour is the sweep.
  every: '1h',
  network: true,
  about: 'repository',
  // On without anybody turning it on: a look with no task waiting asks the
  // forge nothing, it uses the credential the extension already has, and it
  // tells nobody anything but the agent that asked to be told.
  standing: true,
  needsRemote: true,
  offers: 'ask',
  doorbell: RINGS.checks,
  // A wait written is when there is something to look at, and a commit
  // landing is when the commit it waits on may have moved.
  wokenBy: { events: ['agent_waiting', 'commit_seen'] },

  async check(ctx) {
    const since = new Date(ctx.now()).toISOString()
    const tade = ctx.tade
    if (!tade?.ciWaiting || !tade.ciSettled) {
      return { found: [], since, said: 'this window cannot say which tasks wait on CI' }
    }
    const waiting = await tade.ciWaiting(ctx.watching.name)
    // A wait its look could not settle is looked at again soon, as the clock
    // used to every five minutes — but only while somebody waits.
    let unsettled = 0
    for (const one of waiting) {
      const root = ctx.watching.root
      const here: Standing | null = one.branch
        ? await standingAt(ctx, root, one.branch)
        : await standingOn(ctx, root)
      unsettled += 1
      if (!here) continue
      const ci = await ciOn(ctx, ctx.watching, here)
      if (ci.fallback || (ci.kind !== 'passed' && ci.kind !== 'red')) continue
      unsettled -= 1
      await tade.ciSettled(one.task, {
        wait: one.wait,
        state: ci.kind === 'passed' ? 'passed' : 'failed',
        commit: here.commit,
        branch: here.branch,
        failed: ci.kind === 'red' ? ci.runs.map((run) => run.check) : [],
      })
    }
    return unsettled > 0 ? { found: [], since, again: AGAIN_MS } : { found: [], since }
  },
}
