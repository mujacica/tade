import {
  type ConversationId,
  defineExtension,
  defineTask,
  GenerationTask,
  hook,
  hookTask,
} from '@earendil-works/pi-durable'

// A turn ended between two rounds, as Pi Durable holds it: an `afterTools` hook, asked once every
// tool call of a round has ended, whose task completes with `{ terminate: true }`. The run ends
// there as one whose tools all asked to end it: nothing is aborted, every result is in the
// conversation, and the next thing said carries on from it. Stopping the turn (`abort`) would
// kill the call it is in, and waiting for the turn to end by itself may be six hours.

const EndHere = defineTask<null, { phase: 'end' }, { terminate: true }>({
  name: 'tade.end-here',
  version: 1,
  initial: () => ({ phase: 'end' }),
  phases: {
    end: async (_task, runtime, context) => {
      await runtime.commit(
        () => ({
          status: 'terminal',
          outcome: { status: 'completed', result: { terminate: true } },
        }),
        context,
      )
    },
  },
  abort: async (_task, runtime, context) => {
    await runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), context)
  },
})

/** `take` says whether this conversation is to end here, and is asked once a round. */
export function pauseExtension(take: (conversation: ConversationId) => boolean) {
  return defineExtension({
    name: 'tade-pause',
    tasks: [EndHere],
    hooks: [
      hook(GenerationTask, {
        async afterTools(_assistant, _results, api) {
          return take(api.conversationId) ? { tasks: [hookTask(EndHere, null)] } : undefined
        },
      }),
    ],
  })
}
