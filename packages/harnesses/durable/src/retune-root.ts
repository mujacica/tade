import type { Context } from '@earendil-works/chord/context'
import {
  AgentDoc,
  type Conversation,
  configure,
  defineDoc,
  InboxDoc,
  LiveDoc,
} from '@earendil-works/pi-durable'
import type { Retune } from '@tade/harnesses-core'
import { refName } from './models.ts'

const RetuneDoc = defineDoc<{ operation: string }>({
  kind: 'tade.retune',
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ operation: '' }),
  checkpointWhen: () => true,
})

export function lastRetune(root: Conversation, context: Context): Promise<string> {
  return root.commit(async (tx) => (await tx.doc(RetuneDoc, root.id)).operation, context)
}

/** Check idleness on the same store mutation line that commits the change.
 * A reply about the last drawn turn is not proof no input arrived after it. */
export async function retuneRoot(
  root: Conversation,
  command: Retune,
  ready: () => boolean,
  context: Context,
): Promise<boolean> {
  return root.commit(async (tx) => {
    const live = await tx.doc(LiveDoc, root.id)
    const inbox = await tx.doc(InboxDoc, root.id)
    const agent = await tx.doc(AgentDoc, root.id)
    if (
      !ready() ||
      Date.now() >= command.deadline ||
      live.run ||
      inbox.items.length ||
      (agent.model && refName(agent.model) !== command.from)
    )
      return false
    await configure(tx, root.id, {
      model: { provider: command.provider, modelId: command.id },
      thinkingLevel: command.thinking as never,
      instructions: [agent.instructions, command.note].filter(Boolean).join('\n\n'),
    })
    const marker = await tx.doc(RetuneDoc, root.id)
    marker.operation = command.operation
    return true
  }, context)
}
