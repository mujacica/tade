import { randomUUID } from 'node:crypto'
import { type EventInput, isChatTask } from '@tade/core'

// An agent's `tade_ask`: a question it cannot go on without, written down as a
// `question_asked` for the orchestrator, which answers what it can
// (`tade_answer`) and passes the rest to the person (`tade_ask` with `pass`).
// Until somebody answers it, it is an item in the Inbox — "with Tade" first,
// the person's once passed on (`@tade/core`'s `waiting.ts`) — instead of a
// question at the end of a reply that nobody is told about.
//
// The window hears the line and tells the orchestrator at once (`questionTold`).
// A chat is the person's own conversation, with nobody between: refused.

/** The tool's name, as every harness's own side registers it. */
export const ASK = 'tade_ask'

/** The most options one question carries, and how long each may be. */
const OPTIONS_MOST = 12
const OPTION_LONGEST = 200
/** How long a question may be: a paragraph, never a document. */
const QUESTION_LONGEST = 2_000

/** One agent's call, as the supervisor hands it on. */
export interface AskCall {
  run: string
  task: string
  input: Record<string, unknown>
}

/** Write the question down for the orchestrator, and say back what happens next. */
export async function askedByAgent(
  log: { append(input: EventInput): Promise<unknown> },
  call: AskCall,
  id: () => string = () => randomUUID().slice(0, 8),
): Promise<string> {
  if (isChatTask(call.task)) {
    throw new Error('this is a conversation with the person: ask them here, in your reply')
  }
  const question =
    typeof call.input.question === 'string'
      ? call.input.question.trim().slice(0, QUESTION_LONGEST)
      : ''
  if (!question) throw new Error('say the question: one with no words cannot be answered')
  const options = Array.isArray(call.input.options)
    ? call.input.options
        .map((one) => String(one).trim().slice(0, OPTION_LONGEST))
        .filter((one) => one !== '')
        .slice(0, OPTIONS_MOST)
    : []
  const pick = call.input.recommended
  const recommended =
    typeof pick === 'number' && Number.isInteger(pick) && pick >= 0 && pick < options.length
      ? pick
      : null
  const asked = id()
  await log.append({
    type: 'question_asked',
    task: call.task,
    run: call.run,
    urgency: 'blocking',
    detail: {
      id: asked,
      question,
      ...(options.length > 0 ? { options } : {}),
      ...(recommended === null ? {} : { recommended }),
      to: 'orchestrator',
      by: 'agent',
    },
  })
  return `Tade has it, as ${asked}: the orchestrator is told now, and answers it or puts it to the person. Stop here and wait — the answer comes to you as a message.`
}
