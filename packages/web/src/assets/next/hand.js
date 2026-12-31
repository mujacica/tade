// What the Desk cannot carry out itself is handed to Tade in words: what the
// person pressed, on what, and where, sent as their own message in the
// conversation, so Tade does it. Nothing a press asks for dead-ends on a
// sentence saying it is somebody else's: it becomes the message that asks them.
//
// **It is the person's message and nothing more.** It goes through the same
// outbox as words typed to Tade (`outbox.js`), so it is said once, kept past
// the page, and shown in the conversation, where Tade's answer comes. Nothing
// here is a second way of doing anything: what Tade may do with it is what it
// may do with anything the person types.
//
// What came of it is read off the conversation (`handedSaid`): sending, taken,
// refused, and Tade's first words after it.

/** The conversation, once the page has one: `on()`, `send(words) → key`, `state(key)`, `draft(words)`. */
let talk = null
/** Each orchestrator's conversation by its id, where there are several (`talks.js`). */
const others = new Map()
/** Puts the conversation a project is about in front, and is what it is. */
let opened = null

/** Hand a conversation over, by whose it is: what every hand-over is sent through. */
export function handsTo(conversation, id = null) {
  if (id === null) talk = conversation
  else others.set(id, conversation)
}

/** Where a press about a project goes (`talks.js`'s `opened`): Tade's own until this is said. */
export function sayTo(does) {
  opened = does
}

/** The conversation a project's words go to, by the id that is in front once it is. */
function toOf(project) {
  const id = opened?.(project ?? null)?.id ?? null
  return id === null ? talk : (others.get(id) ?? talk)
}

/** Whether a press here can be handed to Tade: talking to it is on for this device. */
export const handing = () => talk !== null && talk.on() === true

/** What a press asks for, in words: `of` is `{ task, project }`, each a name or null. */
export function wantSaid(verb, typed = {}, of = {}) {
  const task = of.task ?? 'it'
  const doc = typed.doc
  switch (verb) {
    case 'park':
      return typed.parked === false ? `pick ${task} up again` : `set ${task} aside`
    case 'answer':
      return typed.allow === true
        ? `allow, once, the command ${task} is waiting to run${commandOf(typed)}`
        : `deny the command ${task} is waiting to run${commandOf(typed)}`
    case 'show':
      return `show me the whole command ${task} is waiting to run, so I can decide about it`
    case 'steer':
      return `tell ${task}: “${(typed.said ?? '').trim()}”`
    case 'queue':
      return (
        {
          start: `start ${task} now`,
          pause: `hold ${task} in its queue`,
          resume: `put ${task} back in its queue`,
          wait: `let ${task} wait in its queue again`,
        }[typed.change] ?? `change ${task} in its queue (${typed.change})`
      )
    case 'place':
      return typed.before
        ? `move ${task} before ${typed.beforeName ?? typed.before} in its queue`
        : `move ${task} to the end of its queue`
    case 'done':
      return `mark ${task} as done`
    case 'start':
      return `start ${task}’s agent`
    case 'stop':
      return `stop ${task}’s agent`
    case 'remove':
      return `remove ${task}, keeping what is not merged`
    case 'rename':
      return `rename ${task} to “${typed.title ?? ''}”`
    case 'model':
      return `run ${task} on ${typed.label ?? typed.choice}`
    case 'thinking':
      return `have ${task} think at ${typed.label ?? typed.choice}`
    case 'account':
      return `run ${task} as ${typed.label ?? typed.choice}`
    case 'add':
      return `add this work to ${of.project ?? 'the project'}: “${(typed.words ?? '').trim()}”`
    case 'queues':
      return typed.change === 'resume'
        ? `let the queue of ${of.project} start work again`
        : `pause the whole queue of ${of.project}`
    case 'clock':
      return typed.change === 'pause'
        ? `pause the schedule ${typed.clock?.name ?? typed.clock?.id ?? ''}`
        : `turn the schedule ${typed.clock?.name ?? typed.clock?.id ?? ''} back on`
    case 'decide':
      return decideSaid(typed, doc)
    case 'check':
      return typed.tree?.task
        ? `run the checks of ${of.project} on ${typed.tree.task}`
        : `run the checks of ${of.project}`
    case 'overrule':
      return `overrule the red check of ${of.project} for ${typed.hours} hours, because: “${typed.reason ?? ''}”`
    case 'merge':
      return `merge review #${typed.review?.number ?? ''} of ${of.project}`
    case 'intake':
      return `approve the request from outside ${task}${typed.title ? ` (“${typed.title}”)` : ''}`
    case 'question':
      return `${task} is asking me something I cannot answer from the Desk: put its question to me here, and pass my answer on`
    case 'item':
      return `${typed.label} for ${task}`
    default:
      return `${verb} ${task}`
  }
}

const commandOf = (typed) => (typed.command ? `: ${typed.command}` : '')

function decideSaid(typed, doc) {
  const name = doc?.name ?? 'the document'
  const by = doc?.task ? ` by ${doc.task}` : ''
  const note = (typed.said ?? '').trim()
  const with_ = note === '' ? '' : ` My note: “${note}”`
  if (typed.decision === 'approve')
    return `go ahead with ${name}${by}${typed.starts ? `, which starts ${typed.starts}` : ''}.${with_}`
  if (typed.decision === 'answer')
    return `answer ${doc?.task ?? 'its agent'} about ${name}: “${note}”`
  return `close ${name}${by}: nothing to do about it.${with_}`
}

/**
 * The message: where it is, what was pressed, and why it is Tade's. One
 * sentence a person reading the conversation later follows.
 */
export function handSaid({ project = null, want }) {
  const where = project ? `, in ${project}` : ''
  const what = `${want[0]?.toUpperCase() ?? ''}${want.slice(1)}`.replace(/\.$/, '')
  return `From the Desk${where}: ${what}. The Desk cannot do this from here, so please do it and tell me what came of it.`
}

/**
 * Words that need the person's own to finish them, put in what they type to Tade
 * and shown there: nothing is sent until they send it. `whose` names the
 * orchestrator where it is about no project.
 */
export function draftToTade(words, inbox = [], project = null, whose = null) {
  if (handing()) (others.get(whose) ?? toOf(project)).draft(words, inbox)
}

/**
 * Send it now: `{ ok, said, key }`. `inbox` names the items going with the
 * words, and `open` puts their conversation in front. Neither reads nor
 * changes the composer, so an unsent draft stays exactly as it was.
 * Nothing is sent where talking to Tade is off here.
 */
export function handTo(words, project = null, inbox = [], open = false) {
  if (!handing()) return { ok: false, said: TADE_OFF, key: null }
  const key = toOf(project).send(words, inbox, open)
  return { ok: true, said: 'Sent to Tade. Its answer comes in the conversation.', key }
}

/** Said where a press would go to Tade and talking to it is off on this device. */
export const TADE_OFF =
  'Talking to Tade is turned off for this device, so this cannot be asked from here.'

/**
 * What came of one handed over, or null for a key nobody handed: `{ said, ok,
 * open }`, `open` whether the conversation is worth opening for the rest.
 */
export function handedSaid(key) {
  if (key === null || key === undefined || talk === null) return null
  // Whoever has it says so; one that does not know the key says it was sent, with nothing after.
  const all = [talk, ...others.values()].map((one) => one.state(key))
  return handedIn(all.find((one) => one.state !== 'sent' || one.answer !== '' || one.has) ?? all[0])
}

/** The same, from what the conversation says of it (`talk.state`). Pure. */
export function handedIn(is) {
  if (is === null || is === undefined) return null
  switch (is.state) {
    case 'waiting':
    case 'sending':
      return {
        said: is.said ? `Sending it to Tade… ${is.said}` : 'Sending it to Tade…',
        ok: true,
        open: false,
      }
    case 'refused':
      return { said: `Tade did not take it: ${is.said}`, ok: false, open: true }
    case 'maybe':
      return {
        said: 'No answer came from Tade, so it may have it. Look in the conversation before asking again.',
        ok: false,
        open: true,
      }
    case 'answered':
      return { said: `Tade: ${oneLine(is.said)}`, ok: true, open: true }
    default: {
      if (is.answer) return { said: `Tade: ${oneLine(is.answer)}`, ok: true, open: true }
      return {
        said: is.busy ? 'Tade has it and is answering…' : 'Tade has it.',
        ok: true,
        open: true,
      }
    }
  }
}

/** Tade's answer on one line, whole: nothing on the away view is cut to fit, it wraps. */
function oneLine(words) {
  return words.replace(/\s+/g, ' ').trim()
}

/** What was handed from each place on the page, by a key of the caller's: the newest. */
const handed = new Map()

/** Remember what one place handed, so a redraw says what came of it. */
export function handedFrom(place, key) {
  if (key === null) handed.delete(place)
  else handed.set(place, key)
}

/** What came of what one place handed last, or null. */
export const handedAt = (place) => handedSaid(handed.get(place))
