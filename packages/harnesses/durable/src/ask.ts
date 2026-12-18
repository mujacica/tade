import type { Context } from '@earendil-works/chord/context'
import {
  type ConversationId,
  defineSignal,
  defineTool,
  type Harness,
  LiveDoc,
  type TaskId,
  type ToolRegistration,
} from '@earendil-works/pi-durable'
import { obj, str } from '@earendil-works/pi-schema'
import { ASK_TOOL } from '@tade/harnesses-core/agent-tools'
import type { TadeDoor, ToolSpec } from './tools.ts'

// `tade_ask` for a durable agent: the question is put to Tade as every harness puts it (an Inbox
// item, the orchestrator told), and then the call **parks on a signal** until it is answered. The
// answer is the call's result, so the agent reads it as the answer to what it asked, not as a
// message it has to notice; and the park is stored, so a host that restarts finds the question
// still waiting, holding no process.
//
// **Whatever is said to the agent while it waits answers it.** The Inbox's answer, the
// orchestrator's `tade_answer`, a press on a phone and words typed in its own lane all reach an
// agent as words; and words sent to a conversation whose tool round is parked would wait behind
// that round for ever. So while a question waits, the agent hands the words to it (`answerWaiting`)
// instead of queueing them, and the call ends with them.
//
// **It never times out.** The park has no deadline: a question nobody answers stays open, in the
// Inbox and in the agent's work, until somebody does or the agent is stopped.

/** The answer a waiting question is handed: the words said to the agent while it waited. */
export const Answered = defineSignal({
  name: 'tade.answered',
  version: 1,
  schema: obj({ words: str() }),
})

/** The one key a question waits on: one question to a call. */
const KEY = 'answer'
/** What the call keeps of what Tade said when it took the question, so a wake does not ask again. */
const MEMO = 'tade.asked'

export const ASK = ASK_TOOL.name

/** The result a question's answer is handed to the agent as. */
export function answerSaid(words: string): string {
  return `The answer: ${words}`
}

/** `tade_ask` as a durable tool, which waits for its answer. */
export function askTool(spec: ToolSpec, door: TadeDoor): ToolRegistration {
  return defineTool({
    name: spec.name,
    description: spec.description.replace(
      /Then stop and wait[^.]*\.|either way the answer comes to you as a message, so stop and wait for it\./,
      'the call waits until it is answered, and its result is the answer.',
    ),
    parameters: spec.parameters,
    // Asked again after a crash, the same question would be put twice.
    replay: 'unsafe',
    async execute(args: unknown, api, context: Context) {
      const answered = await api.readSignal(Answered, KEY, context)
      if (answered?.kind === 'value') {
        return { output: [{ type: 'text' as const, text: answerSaid(answered.value.words) }] }
      }
      // Woken with no answer: it has no deadline, so this is never expected. Waits again.
      const put = await api.memo<string>(MEMO, context)
      if (put === undefined) {
        const input = (typeof args === 'object' && args !== null ? args : {}) as Record<
          string,
          unknown
        >
        if (!door.connected() && !(await door.reconnected?.(10_000))) {
          return {
            output: [
              {
                type: 'text' as const,
                text: `Tade is not open, so ${spec.name} cannot run right now`,
              },
            ],
            isError: true,
            diagnostics: [
              {
                severity: 'error' as const,
                code: 'tade_unreachable',
                message: 'Tade could not be reached to put the question',
              },
            ],
          }
        }
        const said = await door.call(spec.name, input, context.abortSignal)
        // Refused (no words, a chat): said back as the call's failure, and nothing waits.
        if (!said.ok || said.unreachable) {
          return { output: [{ type: 'text' as const, text: said.text }], isError: true }
        }
        await api.memo(MEMO, said.text, context)
      }
      return { kind: 'sleep' as const, signals: [Answered.key(KEY)] }
    },
  }) as ToolRegistration
}

/**
 * The call a conversation's question waits in, or null where none waits: read off `pi.live`, which
 * the store keeps, so a host that opened the store again knows it untold.
 */
export async function waitingAsk(
  harness: Pick<Harness, 'snapshot'>,
  conversation: ConversationId,
  context: Context,
): Promise<{ taskId: TaskId } | null> {
  const live = await harness.snapshot(LiveDoc, conversation, context)
  for (const slot of live?.tools ?? []) {
    if (slot.name === ASK && slot.status === 'sleeping' && slot.taskId !== undefined) {
      return { taskId: slot.taskId }
    }
  }
  return null
}

/**
 * Hand words said to the agent to the question it waits on. True where they answered it; false
 * where no question waits, or it was answered or ended a moment ago — then they are said as words.
 */
export async function answerWaiting(
  harness: Pick<Harness, 'snapshot' | 'signal'>,
  conversation: ConversationId,
  words: string,
  context: Context,
): Promise<boolean> {
  const waiting = await waitingAsk(harness, conversation, context)
  if (!waiting) return false
  return (await harness.signal(waiting.taskId, Answered, KEY, { words }, context)) === 'delivered'
}
