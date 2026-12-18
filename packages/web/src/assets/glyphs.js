// What a state looks like, what it is called, and what colour it is — in that
// order of importance.
//
// **No state is ever carried by colour alone.** Every one of these is a glyph, a
// word and a tone, and the word goes out as visible text or as an `sr-only`
// span beside the glyph — which is 1.4.1, and is also what the window already
// does ("a colour is not an answer to 'is this on?'"). The pairs that would
// otherwise collide are deliberately far apart in shape: *wants you* (`◆`,
// violet) against *working* (`●`, amber), and *failed* (`▲`, red) against
// *finished* (`✓`, green).
//
// **Nothing here derives a state.** `deriveState` already decided, and the
// projection carries its answer and its own `reason` clause; this file maps that
// answer to a drawing and nothing more. A second rule about when a task is
// blocked would be a second state machine, and the two would disagree on the
// morning it mattered.
//
// The one place that is not a pure mapping is `queueSaid`, which puts a
// `QueueStateOut` into words. Those words are **`@tade/core`'s**, out of
// `describeQueueState`, copied here because a browser cannot import a `.ts`
// file — and `test/glyphs.test.ts` runs the same table through both and asserts
// they agree, so the two cannot drift. An early sketch said `ready` where
// the domain says `next`; the domain wins, because one wording of a state is
// the whole point.
//
// Nothing here touches the DOM.

/** A glyph, the word under it, and the tone class that colours it. */
const mark = (glyph, word, tone) => ({ glyph, word, tone })

/**
 * A tool's name the way it reads, as the window has it (`toolSaid`, `@tade/core`):
 * `tade_task_create` is "task create", a harness's own `Read` is `Read`, and a
 * server's tool says whose it is — `mcp_tracker_search_issues` and
 * `mcp__tracker__search_issues` are "tracker · search issues". A copy, because
 * a browser cannot import a `.ts` file; `test/glyphs.test.ts` holds the two to
 * the same table.
 */
export function toolNamed(tool) {
  if (typeof tool !== 'string' || tool === '') return 'a tool'
  const words = (name) => name.replace(/_+/g, ' ').trim() || name
  const client = /^mcp__([^_].*?)__(.+)$/.exec(tool)
  if (client?.[1] && client[2]) {
    if (client[2].startsWith('mcp_')) return toolNamed(client[2])
    return `${client[1]} · ${words(client[2])}`
  }
  if (tool.startsWith('mcp_') && tool.length > 4) {
    const rest = tool.slice(4)
    const cut = rest.indexOf('_')
    if (cut > 0 && cut < rest.length - 1)
      return `${rest.slice(0, cut)} · ${words(rest.slice(cut + 1))}`
  }
  return words(tool.replace(/^tade_/, ''))
}

/**
 * A check rollup.
 *
 * `unknown` is first-class and is **not** drawn as a pass: a check nobody ran
 * here is not a check that passed, and a rollup is what a run *here* adds up
 * to.
 */
export const CHECK_STATES = {
  pass: mark('✓', 'green', 't-done'),
  fail: mark('✕', 'red', 't-failed'),
  unknown: mark('—', 'not run here', 't-quiet'),
}

export function checkMark(state) {
  return CHECK_STATES[state] ?? CHECK_STATES.unknown
}

/** A branch offered for merge, as the forge answered. */
export const REVIEW_STATES = {
  draft: mark('◌', 'draft', 't-quiet'),
  open: mark('◴', 'open', 't-working'),
  merged: mark('✓', 'merged', 't-done'),
  closed: mark('✕', 'closed', 't-quiet'),
}

export function reviewMark(state) {
  return REVIEW_STATES[state] ?? mark('?', state === '' ? 'unknown' : state, 't-quiet')
}

/** `a`, `a and b`, `a, b and c`. `@tade/core`'s `joined`. */
export function joined(items) {
  if (items.length <= 1) return items[0] ?? ''
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`
}

/**
 * Where queued work stands, in a few words. `@tade/core`'s
 * `describeQueueState`, held to it by `test/glyphs.test.ts`.
 *
 * `clock` turns the wire's ISO moment into words, which is the one difference
 * from the domain's copy: on the wire a moment is a string, because an elapsed
 * figure in a row would make every tick of the clock a change to every row
 * (`delta.ts`).
 */
export function queueSaid(state, clock) {
  switch (state.kind) {
    case 'waiting':
      return `after ${joined(state.on)}${thereSaid(state.there ?? [], clock)}`
    case 'held':
      return `held: ${state.because}`
    case 'scheduled':
      return `at ${clock(state.at)}`
    case 'paused':
      if (state.parked) return 'parked'
      return state.all ? 'paused with the queue' : 'paused'
    case 'there':
      return thereQueuedSaid(state, clock)
    default:
      return 'next'
  }
}

/**
 * Another machine's queued work, and what it waits for there:
 * `on mac, after schema (mac last heard 14:02)`. `@tade/core`'s `queuedThereSays`,
 * over the wire's shape, held to it by `test/glyphs.test.ts`.
 */
function thereQueuedSaid(state, clock) {
  const heard =
    state.silentDays !== null
      ? `${state.machine} not heard from in ${state.silentDays} days`
      : state.heardAt === null
        ? `${state.machine} not heard from here yet`
        : `${state.machine} last heard ${clock(state.heardAt)}`
  return `on ${state.machine}, ${state.why} (${heard})`
}

/**
 * Waits on another machine, as a clause: when each machine was last heard,
 * or that it has been silent for days. `@tade/core`'s `thereSays`, over the
 * wire's shape.
 */
function thereSaid(there, clock) {
  const parts = there.map((one) => {
    if (one.silentDays !== null) return `${one.machine} not heard from in ${one.silentDays} days`
    if (one.heardAt === null) return `${one.machine} not heard from here yet`
    return `${one.machine} last heard ${clock(one.heardAt)}`
  })
  return parts.length > 0 ? ` (${parts.join('; ')})` : ''
}

/**
 * Whose a task is, in words. `@tade/core`'s `saidBy`, over the wire's shape.
 *
 * `you` carries no name — it is the person at the machine — and the others
 * carry the name the projection gave, which is a name Tade wrote down and never
 * a path.
 */
export function originSaid(origin) {
  switch (origin.kind) {
    case 'orchestrator':
      return 'the orchestrator'
    case 'extension':
      return origin.name === '' ? 'an extension' : origin.name
    case 'schedule':
      return origin.name === '' ? 'a schedule' : `the ${origin.name} schedule`
    case 'intake':
      // Never "you". What arrived from outside is somebody else's request, and
      // a page that said the owner asked for it would be the one sentence this
      // whole surface must not say.
      return origin.name === '' ? 'a request from outside' : `a ${origin.name} request`
    case 'agent':
      // What another task's agent found and left, put to the orchestrator:
      // never "you" either, for intake's reason.
      return origin.name === '' ? 'another agent' : `the agent on ${origin.name}`
    default:
      return 'you'
  }
}
