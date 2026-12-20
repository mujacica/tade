import type { Context } from '@earendil-works/chord/context'
import type { Conversation, Harness } from '@earendil-works/pi-durable'
import type { DurableLaunch } from './launch.ts'
import { wanted } from './models.ts'

/**
 * Open the task's root and apply this launch's instructions and model.
 *
 * `Harness.root` ignores its agent options when the root already exists. A
 * model handed for this start therefore has to be configured here, before the
 * resumed session reads its agent or starts its first turn; without one, the
 * session keeps the model it had.
 */
export async function openLaunchRoot(
  harness: Harness,
  launch: DurableLaunch,
  cwd: string,
  context: Context,
  first?: ReturnType<typeof wanted>,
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
  await root.configure(
    {
      instructions: launch.instructions || null,
      cwd,
      ...(launch.modelGiven && chosen.model ? { model: chosen.model } : {}),
    },
    context,
  )
  return root
}
