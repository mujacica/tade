import type { ResolvedRoute } from '@tade/core'
import type { ModelFound, WorkerModel } from '@tade/harnesses-core'

// Which model the orchestrator starts on, and what is said about a name that
// could not be placed.
//
// Pure, and apart from `orchestrator.ts`, because it is a rule rather than a
// step: nothing here starts anything, asks a harness anything or reads a
// clock. An unplaced legacy name is said and stepped over. An explicit
// OpenRouter choice is not: the window can report a failed start and let you
// repair the setting without answering on a model or subscription you didn't choose.

/** The model a route names, as one string a harness can be asked about. */
export function modelNamed(route: ResolvedRoute | null | undefined): string | null {
  if (!route?.model) return null
  return route.provider ? `${route.provider}/${route.model}` : route.model
}

/**
 * What to start on, and what to say about it.
 *
 * - **Asked for outright** (`asked`) — a caller that has already settled it,
 *   which is every test and every restart onto a model somebody just chose.
 *   Nothing is resolved and nothing is said.
 * - **Named and placed** — the exact provider and id the harness found.
 * - **Named and not placed** — no model, so the harness runs on whatever it
 *   runs on by default, which is exactly where the setting sits before
 *   anybody has chosen anything. The name that was dropped, the harness's own
 *   reason for dropping it, and where to choose another are all said: a
 *   fallback nobody is told about is a window quietly not doing what its
 *   config says. An exact OpenRouter ID, or a model the account it runs as was read and does not
 *   have, instead fails the start with a way to repair it.
 */
export function startingModel(
  asked: WorkerModel | undefined,
  named: string | null,
  found: ModelFound | null,
  harness: string,
): { model: WorkerModel | undefined; warning: string | null } {
  if (asked) return { model: asked, warning: null }
  if (found?.ok) return { model: { provider: found.provider, id: found.id }, warning: null }
  if (found && !found.ok) {
    // Read, and not there: another model in its place is one nobody chose.
    if (found.gone) {
      throw new Error(
        `Cannot start on ${named}: ${found.reason}. Choose one of them in Settings › Orchestrator.`,
      )
    }
    if (named?.startsWith('openrouter/')) {
      throw new Error(
        `Cannot start on ${named}: ${found.reason}. Check the OpenRouter sign-in or choose another model in Settings › Orchestrator.`,
      )
    }
    return {
      model: undefined,
      warning: `${harness} cannot run "${named}": ${found.reason}. Talking on whatever ${harness} runs by itself — choose another from the model beside the orchestrator, or in Settings › Orchestrator.`,
    }
  }
  return { model: undefined, warning: null }
}
