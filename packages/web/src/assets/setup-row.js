// A row of a setup board, as both pages draw it (`server-setup-simple.md`
// §5): the Server's Setup (`packages/server/src/desk/setup-view.js`) and this
// laptop's Settings › Set up (`next/setup-board.js`). One mark per state — ✓
// works, ○ not yet, ! stopped, – waiting — in its tone, one line, one press;
// the amber press only on the next thing to do.
//
// Pure: no DOM, no clock. Each page draws with its own `h`.

/** Each state's mark. */
export const SETUP_MARK = { done: '✓', todo: '○', failed: '!', locked: '–' }

/** Each state's tone, as the pages name their tones. */
export const SETUP_TONE = { done: 'done', todo: 'idle', failed: 'fail', locked: 'idle' }

/** Each state in a word, for whoever cannot see the mark. */
export const SETUP_STATE = { done: 'works', todo: 'not yet', failed: 'stopped', locked: 'waiting' }

/**
 * A row's state from what is known of it: stopped (said why) before done, a
 * lock before nothing yet. `failed` and `locked` are sentences or null.
 */
export function setupState({ done, failed = null, locked = null }) {
  if (failed) return 'failed'
  if (done) return 'done'
  if (locked) return 'locked'
  return 'todo'
}

/** The press a row offers in its state: Fix, Change, or Connect/Set up; none where it waits. */
export function setupPress(state, connection = false) {
  if (state === 'failed') return 'Fix'
  if (state === 'done') return 'Change'
  if (state === 'locked') return null
  return connection ? 'Connect' : 'Set up'
}
