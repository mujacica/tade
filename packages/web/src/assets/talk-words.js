// GENERATED from @tade/core's talk-words.ts by packages/web/scripts/talk-words.ts:
// change that file and run the script, never this one. Its types are taken
// off so a browser can import it, and it is laid out by the formatter.
// The conversation with the orchestrator in words: the mark each kind of line is led by, and the
// few sentences the window's strip says around them (`transcript-view.ts` in `@tade/app`).
//
// **One vocabulary, every surface.** The away view's page draws the same conversation with the
// same marks and words: its copy is `talk-words.js` in `@tade/web`'s assets, generated from this
// file (`packages/web/scripts/talk-words.ts`) because a browser cannot import a `.ts` file, and
// `test/talk-words-client.test.ts` there holds the two to the same bytes.
//
// Pure: no imports, no clock.

/** What leads each kind of line: what you said, an answer, Tade's own, and a tool's outcome. */
export const TALK_MARKS = {
  you: '❯',
  orchestrator: '◆',
  tade: '●',
  routed: '→',
  suggestion: '?',
  problem: '✗',
  ok: '✓',
  failed: '✗',
  unknown: '·',
  picture: '▣',
}

/** How to read what will be said, where nothing is said yet: each mark, and what it leads. */
export const TALK_LEGEND = [
  ['❯', 'what you say'],
  ['◆', 'the orchestrator'],
  ['●', 'what Tade did'],
  ['✓✗', 'its tools'],
]

/** Under words somebody else said: only ever where they are not the person's own. */
export function notFromYou(who) {
  return `from ${who}, not from you`
}

/**
 * Over a question asked in a thread, where the conversation of the orchestrator it went to draws
 * it: `#releases · new thread · you asked`. What is not known is left out, never guessed.
 */
export function askedInThread(at, who) {
  const thread = at.fresh ? 'new thread' : at.title ? `thread “${at.title}”` : 'thread'
  const asked = who === '' ? '' : who === 'you' ? 'you asked' : `asked from ${who}`
  return [at.channel ?? '', thread, asked].filter((one) => one !== '').join(' · ')
}

/** More of the conversation above what is shown, in its record. */
export const SAID_BEFORE = '↑ said before this'

/** That more is being read. */
export const READING_BEFORE = '… reading what was said before'

/** What a suggestion's press says. */
export const SUGGESTION_ASKS = 'ask'

/**
 * The line under a turn that has said nothing yet: `thinking · 12s`, the seconds once there are
 * two of them, and what stops it only where a key does (`stoppable`). While it writes a call,
 * `next` is what that is about to do (`nextCallSaid`), said in place of `thinking`.
 */
export function thinkingSaid(seconds, stoppable = false, next = null) {
  return [
    next ?? 'thinking',
    ...(seconds >= 2 ? [`${seconds}s`] : []),
    ...(stoppable ? ['esc stops it'] : []),
  ].join(' · ')
}
