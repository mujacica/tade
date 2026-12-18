import { type EventInput, isChatTask } from '@tade/core'

// The person answering an agent directly, in its own lane, written down so the
// orchestrator hears it (`person_answered`, `eventNews`).
//
// What the person asked for, in their words: "sometimes I respond directly in
// the agents and orchestrator doesn't know about it". The orchestrator put a
// question to them — an agent's, or a document handed over — and an answer
// typed into that agent's terminal never reached it, so it went on treating the
// question as open and asked again.
//
// Two ways in, one door. **Derived** where the harness can tell a person's
// words from Tade's own (`capabilities.typed`, the `typed_in_lane` signal):
// Claude Code's `UserPromptSubmit` hook, pi's `input` event from its own
// editor. **Told** where it cannot: the agent calls `tade_person_answered`
// (`agent-tools.ts`), and the line says it was the agent's word.
//
// A chat is the person's own conversation, with no task and nobody else to
// tell, so nothing is written for one.

/** The tool's name, as every harness's own side registers it. */
export const PERSON_ANSWERED = 'tade_person_answered'

/** How much of what they typed one line keeps: the rest is in the agent's own conversation. */
export const ANSWER_KEPT = 8_000

/** One answer: whose, the words as typed, and who says it was typed. */
export interface Answer {
  task: string
  run: string | null
  words: string
  /** Its harness heard it typed (`lane`), or its agent said so (`agent`). */
  how: 'lane' | 'agent'
  /** What the agent says it answered, where it said. */
  asked?: string
}

/**
 * Write one answer down. Returns false, writing nothing, for words that are
 * only space or for a chat; whitespace is trimmed off the ends and nothing
 * else is changed — they are the person's words, verbatim, and a line keeps
 * `ANSWER_KEPT` of them with how long they were (`clipped`).
 */
export async function personAnswered(
  log: { append(input: EventInput): Promise<unknown> },
  answer: Answer,
): Promise<boolean> {
  const words = answer.words.trim()
  if (!words || isChatTask(answer.task)) return false
  const asked = answer.asked?.trim() ?? ''
  await log.append({
    type: 'person_answered',
    task: answer.task,
    run: answer.run,
    detail: {
      words: words.slice(0, ANSWER_KEPT),
      how: answer.how,
      ...(words.length > ANSWER_KEPT ? { clipped: words.length } : {}),
      ...(asked ? { asked: asked.slice(0, 500) } : {}),
    },
  })
  return true
}

/** One agent's call, as the supervisor hands it on. */
export interface AnsweredCall {
  run: string
  task: string
  input: Record<string, unknown>
}

/**
 * `tade_person_answered`: what an agent says the person typed to it. Thrown —
 * so the agent reads why — where there are no words, or where it is a chat.
 */
export async function answeredByAgent(
  log: { append(input: EventInput): Promise<unknown> },
  call: AnsweredCall,
): Promise<string> {
  const words = typeof call.input.words === 'string' ? call.input.words : ''
  if (!words.trim()) throw new Error('pass what the person typed to you, word for word, as words')
  if (isChatTask(call.task)) {
    throw new Error('a chat is the person talking to you already: nobody else needs telling')
  }
  const asked = typeof call.input.asked === 'string' ? call.input.asked : ''
  await personAnswered(log, {
    task: call.task,
    run: call.run,
    words,
    how: 'agent',
    ...(asked ? { asked } : {}),
  })
  return 'Tade has it: the orchestrator is told the person answered you here, so it will not ask them again. Carry on with what they said.'
}

/**
 * Words as compared, never as kept: whitespace run together, and the backticks
 * a harness puts round a leading "/" or "!" (`asWords`) taken off, so words
 * Tade said read the same however they reached the agent.
 */
export function plainWords(words: string): string {
  return words.replace(/`/g, '').replace(/\s+/g, ' ').trim()
}

/** How long the shorter of two runs of words must be before one inside the other counts. */
const INSIDE_FROM = 16

/**
 * Whether words said to be the person's are words Tade said, both already
 * `plainWords`: the same, or Tade's inside them — a harness adds the paths of
 * images to what it was told. `quoted` is an agent's report, which may quote
 * only the part it is answering, so there Tade's words may hold them too;
 * never for what a harness heard submitted, where it would take a short
 * answer for part of a long steer. Short words must be the same either way:
 * "yes" is inside a great deal.
 */
export function sameWords(tade: string, typed: string, quoted = false): boolean {
  if (!tade || !typed) return false
  if (tade === typed) return true
  if (tade.length >= INSIDE_FROM && typed.includes(tade)) return true
  return quoted && typed.length >= INSIDE_FROM && tade.includes(typed)
}
