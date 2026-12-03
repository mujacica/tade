import type { IncomingMessage } from 'node:http'
import { z } from 'zod'
import { FILE_ID, FILES_BOUND } from './asking.ts'
import type { Device } from './devices.ts'
import { type Refusal, refuse } from './errors.ts'
import { readBody } from './request.ts'
import { KEY } from './verbs.ts'

// One machine owns the conversation with the orchestrator (`machine.orchestrator`):
// what is said on another of the person's machines, handed to it here.
//
// **Taking is not answering.** This machine writes the words down in its own
// home before it says it has them, and gives them to its orchestrator in the
// order it took them — across a restart of it, and across one of Tade. So the
// machine that sent them keeps them until the answer here is `taken`, sends
// them again with the same key for as long as it is not, and they are said once.
//
// Three things are asked of one door:
// - `words`: a line the person typed there (`line`), or what that machine's
//   Tade tells the orchestrator (`told`: a proposal, a finding, finished work);
// - `standing`: whether that machine's conversation is this one's, so this
//   machine acts on it without its being named and folds no turn of its own.
// Files go before the words that name them, by the door a phone's go by
// (`handed.ts`).
//
// **An owner's, and only at this machine's own door** (`here`). What it reaches
// is what words typed on that machine's tab already reach (`AskCall.typed`).

/** The most one line of the person's, or one thing told, may be, in characters. */
export const WORDS_MOST = 200_000
/** The most of what goes above it: where they are, what happened there, how its work stands. */
export const ABOVE_MOST = 40_000
/** The most one request may weigh: both, as UTF-8, quoted as JSON. */
const BODY_MOST = 2 * 1024 * 1024

const WordsText = z.strictObject({
  kind: z.literal('words'),
  key: z.string().regex(KEY),
  what: z.enum(['line', 'told']),
  text: z
    .string()
    .max(WORDS_MOST)
    .refine((text) => text.trim() !== '', { message: 'say something' }),
  above: z.string().max(ABOVE_MOST),
  /** When it was said there, as an age: two machines' clocks are never compared. */
  ago: z.int().nonnegative(),
  /** The person typed it there (`AskCall.typed`). */
  typed: z.literal(true).optional(),
  files: z.array(z.string().regex(FILE_ID)).max(FILES_BOUND),
})

const StandingText = z.strictObject({ kind: z.literal('standing'), on: z.boolean() })

const Body = z.discriminatedUnion('kind', [WordsText, StandingText])

export type HubWordsBody = z.infer<typeof WordsText>
export type HubWordsAsk = z.infer<typeof Body>

/**
 * What became of them: `taken` — written down here, and said once — or not,
 * with why, and whether asking again later may go otherwise.
 */
export interface HubWordsAnswer {
  taken: boolean
  said: string
  again: boolean
}

/** The same as the machine that asked reads it: text from another machine, checked for its shape. */
export const HubWordsReply = z.object({
  taken: z.boolean(),
  said: z.string().max(2_000),
  again: z.boolean(),
})

/** The window's half. Throws only Tade's own trouble, which is asked again. */
export type WebHubWords = (body: HubWordsAsk, device: Device) => Promise<HubWordsAnswer>

/** The route: an owner's body read once, checked, and handed to the heart. */
export async function hubWordsHere(
  req: IncomingMessage,
  device: Device,
  words: WebHubWords | undefined,
): Promise<{ body: HubWordsAnswer } | { refusal: Refusal }> {
  if (words === undefined) return { refusal: refuse('no_such') }
  const got = await readBody(req, BODY_MOST)
  if (!got.read) return { refusal: got.refusal }
  const parsed = Body.safeParse(got.body)
  if (!parsed.success) return { refusal: refuse('malformed') }
  return { body: await words(parsed.data, device) }
}
