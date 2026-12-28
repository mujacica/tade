import type { Context } from '@earendil-works/chord/context'
import type { Conversation, Harness } from '@earendil-works/pi-durable'
import type { Holds } from '@tade/core'
import { holdsToo } from './account-gate.ts'
import type { DurableLaunch } from './launch.ts'
import { DEFAULT_FAMILY, wanted } from './models.ts'

/** What an old launch file says about its model, before `modelGiven` was written. */
function modelGivenOf(launch: DurableLaunch): boolean {
  // The old adapter wrote `family: null` for a model named outright, and the
  // default family for a resume it meant to leave on the session's model.
  return launch.modelGiven ?? (launch.model !== null && launch.family !== DEFAULT_FAMILY)
}

/**
 * Open the task's root and apply this launch's instructions and model.
 *
 * `Harness.root` ignores its agent options when the root already exists. A
 * model handed for this start therefore has to be configured here, before the
 * resumed session reads its agent or starts its first turn; without one, the
 * session keeps the model it had.
 *
 * What it holds is written down first (`account-gate.ts`), so nothing is told
 * to a conversation that could not say which projects it is about.
 */
export async function openLaunchRoot(
  harness: Harness,
  launch: DurableLaunch,
  cwd: string,
  context: Context,
  first?: ReturnType<typeof wanted>,
  holds?: Holds,
): Promise<Conversation> {
  const chosen =
    first ??
    wanted(
      launch.model ? { provider: launch.model.provider, id: launch.model.modelId } : undefined,
      launch.thinking ?? undefined,
    )
  const root = await harness.root(context, {
    agent: {
      ...(chosen.model ? { model: chosen.model } : {}),
      ...(chosen.thinking ? { thinkingLevel: chosen.thinking as never } : {}),
    },
  })
  if (holds) await holdsToo(root, holds, context)
  await root.configure(
    {
      instructions: launch.instructions || null,
      cwd,
      ...(modelGivenOf(launch) && chosen.model ? { model: chosen.model } : {}),
    },
    context,
  )
  return root
}
