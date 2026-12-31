import { errorSaid } from './tool-said.ts'

// A turn the orchestrator could not answer, said to whoever asked as a sentence.
//
// On 26 December Amir's first "hello" in Slack came back as "The orchestrator could not answer:
// no_model: Model claude-code/claude-opus-5-6 is not available" — a provider's code and a model
// id, in a channel, to somebody who can do nothing about either. The window is the owner's own
// screen and keeps the raw words (`transcript.ts`); a surface somebody else may read gets this,
// and the owner is told the raw reason where they look for trouble (a `warning`).
//
// Pure: words. No clock, no I/O.

/** How the window's transcript begins a turn that ended in an error: what a surface looks for. */
export const COULD_NOT_ANSWER = 'The orchestrator could not answer: '

/** The kinds of failure a person can be told something useful about, first match wins. */
const KNOWN: ReadonlyArray<[RegExp, string]> = [
  // The gate's (`links.ts`), whose own words name projects and accounts.
  [/\bNot sent\. /, 'the account it runs on may not be sent what this conversation has in it'],
  [
    /\bno_model\b|\bmodel\b\S* [^\s.]+ is not available|not_found_error|\bmodel: \S+ not found/i,
    'the model it is set to run on is not one its sign-in can use',
  ],
  [
    /rate.?limit|\b429\b|overloaded|usage limit|quota|too many requests/i,
    'its model is busy or out of usage for now, so try again in a little while',
  ],
  [/\b(401|403)\b|unauthori[sz]ed|forbidden|invalid api key/i, 'its sign-in was refused'],
  [/timed? ?out|ETIMEDOUT|ECONNRESET|ENOTFOUND|network/i, 'its model could not be reached'],
]

/**
 * What to say where somebody asked, for a turn that ended in `reason`: a sentence with no
 * provider code or model id in it. `told` says the owner was told the raw reason, and so is
 * said too, so nobody asks them to go and look for what they already know.
 */
export function failedAnswer(reason: string, told = false): string {
  const why = whyPlainly(reason)
  const owner = told ? ' The owner of this Tade has been told.' : ''
  return `I could not answer that: ${why}.${owner}`
}

/** Why a turn could not answer, as the end of a sentence: no provider code, no model id. */
export function whyPlainly(reason: string): string {
  return KNOWN.find(([pattern]) => pattern.test(reason))?.[1] ?? plainOf(reason)
}

/** A reason nothing above knows, as words: its innermost message, with any leading `code:` dropped. */
function plainOf(reason: string): string {
  const said = errorSaid(reason)
    .replace(/^[a-z_]+:\s*/, '')
    .replace(/[.\s]+$/, '')
  return said === '' ? 'its model ended the turn with an error' : said
}

/** The reason a transcript line gives for a turn that could not answer, or null for any other line. */
export function failedTurnOf(line: string): string | null {
  return line.startsWith(COULD_NOT_ANSWER) ? line.slice(COULD_NOT_ANSWER.length) : null
}

/**
 * What the owner is told when a person's turn could not answer where they asked: the raw reason,
 * which is theirs to act on, and whose it was by user id only, as the journal names people.
 */
export function failedTurnWarning(user: string, surface: string, reason: string): string {
  return `${user}’s orchestrator could not answer on ${surface}: ${reason}`
}
