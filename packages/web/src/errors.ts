// What goes wrong, in one shape, so the client has one branch.
//
// Pure, and the whole of what a browser is ever told about a failure. The rule
// that makes it a file rather than a handful of literals: **what the page is
// told and what the journal is told are two different sentences**, and keeping
// them apart is the only way the first stays safe to read. `said` is Tade's own
// words for a person; the detail — the host that was offered, the exception
// that was thrown, which of five checks refused — goes in a `warning` event
// where a person at the machine can read it, and never on the wire.
//
// So there is no `detail`, no `stack`, no `path` and no `host` field here, and
// that is deliberate rather than an omission waiting to be filled in. The two
// fields that are not a sentence — `after` and `rev` — are both Tade's own
// short values about Tade's own state, and both exist because the page's next
// move depends on one: how long to wait, and what the thing actually is now.

/** Every way a request can be refused, as the page's one branch. */
export const ERRORS = [
  'malformed',
  'no_session',
  'bad_origin',
  'out_of_scope',
  'locked',
  'unproven',
  'stale',
  'gone',
  'not_whole',
  'at_machine',
  'reused',
  'unsure',
  'no_such',
  'not_offered',
  'too_big',
  'slow_down',
  'closing',
  'busy',
  'starting',
  'unread',
  'broke',
] as const
export type ErrorKind = (typeof ERRORS)[number]

/** What the browser is handed. Nothing else is ever in a body. */
export interface Refusal {
  status: number
  error: ErrorKind
  /** Tade's own sentence. Never an exception's words and never a path. */
  said: string
  /**
   * Seconds to wait, where waiting is the answer. Sent as `Retry-After` too,
   * so a client that reads neither JSON nor headers still backs off.
   */
  after?: number
  /**
   * An id for the one line in the journal that has the detail.
   *
   * Only on `broke`: it is the one refusal whose cause nobody can guess from
   * the shape of the request, so it is the one where a person needs to be able
   * to join what they saw on the phone to what was written down here.
   */
  request?: string
  /**
   * The entity's own revision, where a refusal is about one.
   *
   * Only on the refusals an *act* gets. It is what the page redraws from, so
   * that `something changed while you were looking` is followed by the truth
   * rather than by a reload: opaque, short, and Tade's own — never a count of
   * anything a reader could learn something from.
   */
  rev?: string
  /**
   * What was missing, by Tade's own names, where a refusal is about one:
   * `https`, where a device asked to act over a connection that is not trusted
   * or one it paired over in the clear (`locked` from the guard) — a
   * different fix from a setting turned off, which the page could not
   * otherwise tell apart. Only ever told to a device with a session, and only
   * names from Tade's own vocabulary (`trouble.js`).
   */
  needs?: readonly string[]
}

/** What is said where a command was not sent whole, the page's own words too (`acts.js`). */
export const NOT_WHOLE = 'Not all of it is shown here. Allow it at the machine.'

const SAID: Readonly<Record<ErrorKind, { status: number; said: string }>> = {
  malformed: { status: 400, said: 'that request did not make sense' },
  no_session: { status: 401, said: 'this device is not signed in' },
  // One sentence for all five checks at the door, on purpose: which of them
  // refused is a map of the guard, and the page's move is the same either way.
  bad_origin: { status: 403, said: 'that request did not come from this address' },
  out_of_scope: { status: 403, said: 'this device may not do that' },
  locked: { status: 403, said: 'that needs turning on at the machine' },
  // A session that is good for reading and has not used its passkey lately:
  // the one refusal whose fix is in the person's hand rather than at the
  // machine, and the page draws the press that makes it (`passkey.js`).
  unproven: { status: 403, said: 'acting from here needs this device’s passkey' },
  // The four an *act* can be refused with, and all four are `409`: each is
  // "the world is not what your screen said", which is a thing to redraw and
  // never a thing to retry. A client that retried any of them would be a
  // client trying to win a race against the person at the keyboard.
  stale: { status: 409, said: 'this screen is too old to act from — it has been refreshed' },
  // The sentence names no state, because what actually happened is on the next
  // frame: the act answers with the entity's own revision, and the page draws
  // the truth rather than a toast about it.
  gone: { status: 409, said: 'something changed while you were looking' },
  // Allowing a command this device was not sent the whole of (`whole.ts`).
  // Denying one is never refused for it.
  not_whole: { status: 403, said: NOT_WHOLE },
  // Turning a tool on or publishing a template, where not all of it can be shown
  // on a device or this device has no passkey to use here. The page says which.
  at_machine: {
    status: 403,
    said: 'Do this at the machine. It cannot be done from here.',
  },
  // A key is not a licence. Said plainly rather than as a conflict, because
  // the only two ways to get here are a client bug and somebody editing a
  // request they captured, and both want the same answer.
  reused: { status: 409, said: 'that request was already used for something else' },
  // The one refusal that admits Tade does not know. It is the honest answer
  // when the window died between starting an act and recording what came of
  // it, and the alternative — doing it again — is the duplicate mutation the
  // whole receipt exists to prevent.
  unsure: {
    status: 409,
    said: 'Tade cannot tell whether that happened — check before asking again',
  },
  no_such: { status: 404, said: 'there is nothing here by that name' },
  // `404` and not `403`, and this is the entry somebody will want to change: a
  // `403` saying "turn diffs on" tells whoever holds a stolen session that
  // there is a diff route and what the setting is called. The person who needs
  // to know reads what is on in their own snapshot.
  not_offered: { status: 404, said: 'there is nothing here by that name' },
  too_big: { status: 413, said: 'that was too long to send' },
  slow_down: { status: 429, said: 'too many tries — wait a moment' },
  closing: { status: 503, said: 'Tade is closing' },
  busy: { status: 503, said: 'too many connections — try again shortly' },
  // Its orchestrator is not up yet — the moments after a start or a model
  // change, when the door is open and nothing behind it answers. Waiting is
  // the answer, so it is never `broke`: that one is reported as trouble, and
  // every restart of a hub would have been one report from each machine.
  starting: { status: 503, said: 'the orchestrator here is starting — try again shortly' },
  // Who is paired is not known (`DevicesUnread`): never `no_session`, which a
  // page takes as the end of its pairing and deletes what it kept.
  unread: {
    status: 503,
    said: 'Tade cannot read its list of paired devices, so nothing is let through — try again shortly',
  },
  broke: { status: 500, said: 'something went wrong here' },
}

/** The refusal while the device list cannot be read, with how long to wait. */
export function refuseUnread(): Refusal {
  return refuse('unread', { after: 5 })
}

/** The refusal for a kind, with its status and its sentence already decided. */
export function refuse(
  error: ErrorKind,
  extra: {
    after?: number
    request?: string
    rev?: string
    needs?: readonly string[]
    /** A sentence for a person in place of the kind's own (`Moved.told`): never an exception's. */
    told?: string | undefined
  } = {},
): Refusal {
  const { status, said } = SAID[error]
  return {
    status,
    error,
    said: extra.told ?? said,
    ...(extra.after === undefined ? {} : { after: extra.after }),
    ...(extra.request === undefined ? {} : { request: extra.request }),
    ...(extra.rev === undefined ? {} : { rev: extra.rev }),
    ...(extra.needs === undefined || extra.needs.length === 0 ? {} : { needs: extra.needs }),
  }
}

/** What goes in the body: the shape above, minus the status it is sent with. */
export function bodyOf(refusal: Refusal): Record<string, string | number | readonly string[]> {
  return {
    error: refusal.error,
    said: refusal.said,
    ...(refusal.after === undefined ? {} : { after: refusal.after }),
    ...(refusal.request === undefined ? {} : { request: refusal.request }),
    ...(refusal.rev === undefined ? {} : { rev: refusal.rev }),
    ...(refusal.needs === undefined ? {} : { needs: refusal.needs }),
  }
}
