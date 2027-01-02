import type { Ui } from '@tade/app'
import { askAboutWatches, FIRST_RUN, isFirstRun, type Step, type StepId } from '@tade/core'

// Which of the steps a run asks, and in what order.
//
// The first run is what `tade` leads a fresh machine through on its way to the
// window, and it asks for what no agent can work without: programs that are
// missing, a project, a model. `tade setup` typed by hand asks the same and
// then offers the rest. Here rather than in `setup.ts` because that one's
// command runs in the binary, where the coverage gate cannot see it.

/** What a run does for a step, and what it reads between two of them. */
export interface Asking {
  /** The steps as they stand now, read again after each. */
  steps(): readonly Step[]
  /** Ask one. `stop` is that nothing after it can work. */
  ask(id: StepId): Promise<'stop' | undefined>
  /** Which watches should look, once the extensions and their keys are settled. */
  watches(): Promise<void>
  /** The rest is about to be gone through, so the checklist can show it. */
  resting?(): void
}

/**
 * How a run ended: `stopped` where nothing more could be set up, `later` where
 * the rest was left for another time, `all` where there is none left to offer.
 */
export type Walked = 'stopped' | 'later' | 'all'

/** What is left after the first run, in the order it is asked. */
const REST: readonly StepId[] = ['workspace', 'judge', 'extensions', 'keys', 'unattended']

export async function walkSteps(ui: Ui, firstRun: boolean, asking: Asking): Promise<Walked> {
  const waits = (id: StepId) => asking.steps().some((step) => step.id === id && !step.done)
  let asked = false
  for (const id of FIRST_RUN) {
    if (!waits(id)) continue
    asked = true
    if ((await asking.ask(id)) === 'stop') return 'stopped'
  }
  if (firstRun) return 'later'
  if (!REST.some(waits)) return 'all'
  // Somebody who has just answered the three is asked before being given more;
  // somebody with those done typed `tade setup` for the rest.
  if (asked) {
    ui.say('')
    const more = await ui.choose('Go through the rest of setting up now?', [
      'yes — extensions and their keys, what to watch, a second opinion',
      'later — `tade setup` again whenever you like',
    ])
    if (more !== 0) return 'later'
  }
  asking.resting?.()
  // Read before the extensions are answered, because answering is what makes
  // that step done (`askAboutWatches`).
  const offerWatches = askAboutWatches(asking.steps())
  for (const id of REST) {
    if (waits(id) && (await asking.ask(id)) === 'stop') return 'stopped'
  }
  // After the keys rather than with the extensions: what a watch can do turns
  // on whether its extension has what it needs.
  if (offerWatches) await asking.watches()
  return 'all'
}

/**
 * The checklist of a run: on a first run what it asks, and anything else only
 * where Tade cannot run without it.
 */
export function checklist(steps: readonly Step[], short: boolean): Step[] {
  return steps.filter((step) => !short || isFirstRun(step.id) || (step.required && !step.done))
}
