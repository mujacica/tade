import type { From, Outcome } from './acting.ts'

// What a paired device may *say to Tade*, as the one interface the window
// implements.
//
// **A third table, not a ninth verb**, and the reason is the shape of the
// thing. Every verb in `verbs.ts` is a target plus the state it expects — a
// task id, a revision, and an act whose whole effect is written on it. This
// has no task, and its effect is whatever a model decides to do next. Folding
// it into `VERBS` would mean a verb whose `task` is empty and whose payload is
// a paragraph, which is exactly the generic "run this" shape that file exists
// not to have.
//
// So it is its own interface, its own route and its own setting
// (`surfaces.web.orchestrator`).
//
// ## Whose words they are
//
// Every paired device is the person's own (decided 26 Nov), so a phone's turn
// runs under the owner arm (`@tade/core`'s `Arm`, `theirs`): it reaches what the
// keyboard reaches and what is typed on it is a `said` line. A machine link's
// words may be another machine's model's, so they are `said` only where that
// machine says the person typed them (`AskCall.typed`). Either way **one turn
// at a time**: a message sent while anything is in flight is refused rather
// than steered into the turn that is running, because a harness delivers a
// mid-turn prompt *into* that turn.
//
// What this package owes is the door: the setting read at the turn,
// the trusted origin re-asked, the idempotency, and the audit line. The same
// things `acted.ts` owes for a verb, which is why the two files read alike.

/**
 * What one message carries, and the state it expects of the conversation.
 *
 * `was` is the conversation's own revision (`chatRev`): what the screen said
 * about whether anything was in flight, echoed back. A message is **not**
 * refused for it: words typed while a turn started or ended wait for the turn
 * in flight to be over and are a turn of their own (`askFrom`), so they assume
 * nothing the revision says. The answer still carries what is true now, so the
 * page draws the truth rather than a toast about it.
 */
export interface AskCall {
  /** The revision the device's screen was of. */
  was: string
  /** What to say, verbatim and bounded. Never trimmed into meaning. */
  said: string
  /**
   * A machine link's word that the person typed this at its keyboard, rather
   * than its orchestrator passing a sentence on (`tade_remote_tell`). Only an
   * owner's turn reads it: see `Arm` in `@tade/core`'s `origin.ts`.
   */
  typed?: true
  /** The key of the press, which the line it makes carries back (`ChatRow.key`). */
  key?: string
  /** The files handed over for it (`keep`), by the id each was given. */
  files?: readonly string[]
}

/** A picture or a file a device hands over for the message it is about to send. */
export interface HandedFile {
  /** What it is called on the device. Its words, never a path here. */
  name: string
  bytes: Buffer
}

/**
 * Stop the turn in flight.
 *
 * **Its own call and not a field on `AskCall`**, because the two need different
 * things to be true and a body that could mean either is a body that stops a
 * turn by accident. It is the same act escape is at the keyboard: what was said
 * stays, the conversation is not ended, and the next message carries on from
 * there.
 */
export interface StopCall {
  was: string
}

/**
 * Saying something to Tade, and stopping it: the two methods, and the whole of
 * what a paired device may ever do to the conversation.
 *
 * **There is no method here that reads it.** The conversation is read through
 * the projection like everything else — a collection with a budget, with
 * every line path-elided — so there is no
 * shape in this interface that could answer with a transcript, and no handler
 * that does any work.
 */
export interface WebAsking {
  /**
   * Whether talking is still unlocked, read **at the turn**.
   *
   * A function and not a flag, exactly as `WebActing.unlocked` is: the route
   * table was built when the window started, and a person who turns the
   * setting off wants that to mean something before they next restart. The
   * asymmetry is in the setting's own words — on waits for a restart, off is
   * now.
   */
  unlocked(): boolean
  /**
   * `here` is whether the message came in on this machine — the loopback
   * listener and a loopback `Host` (`thisMachine`) — as the door found it, and
   * never anything the body said. An owner device's turn reaches what the
   * keyboard does only where it is true; anywhere else it is refused
   * (`owner.ts` has why it cannot be false for one in practice).
   */
  ask(call: AskCall, from: From, here: boolean): Promise<Outcome>
  stop(call: StopCall, from: From): Promise<Outcome>
  /**
   * Keep a file for the message that will name it, and answer its id. The same
   * file twice is the same id, so one sent again after a lost signal is kept
   * once. Throws `TooMuch` where there is no more room for what devices hand over.
   * Absent, the route is the `404` of a path nobody wired.
   */
  keep?(file: HandedFile, from: From): Promise<string>
}

/** How many files one message may carry, and how large one may be. */
export const FILES_BOUND = 10
export const FILE_BYTES = 10 * 1024 * 1024

/** A kept file's id: the first of a digest, so it is only ever compared. */
export const FILE_ID = /^[0-9a-f]{24}$/

/**
 * The facts the conversation's own revision is made of: one field per thing a
 * message assumes, and nothing else.
 *
 * The same rule `TaskFacts` is written to. A field no call depends on would
 * refuse perfectly current messages every time a figure moved; a thing a call
 * assumes that is *not* here is a replay nothing refuses.
 */
export interface ChatFacts {
  /**
   * Whether a turn is in flight, which is what a stop needs to be true. A
   * message needs nothing of it: it waits for the turn to be over.
   */
  busy: boolean
}

/** Nothing in flight. */
export function noChat(): ChatFacts {
  return { busy: false }
}

/**
 * The conversation's revision: short, opaque, and the same rule on both sides.
 *
 * Readable rather than hashed for the reason `taskRev` is: a test can say
 * which fact moved, and two worlds cannot agree by accident.
 *
 * **One field, and the count of lines is deliberately not a second.** A
 * conversation gains lines *because of the turn* — a reply, a tool, a problem
 * — so a revision that moved with them would refuse the commonest message
 * there is: the one somebody typed while an answer was arriving. That is
 * `TaskFacts`' own rule applied here — a field no call depends on refuses
 * perfectly current calls every time a figure moves — and what a stop
 * genuinely assumes is the one thing left: that a turn is in flight. A message
 * is not compared against it at all, since it waits for that turn to be over.
 *
 * What is **not** given up by that is the replay: a captured `POST` sent again
 * carries the same key, and `receipts.ts` answers it out of the record rather
 * than asking twice. A *different* key from an authenticated device is a fresh
 * ask, which is what it is — and a revision could not tell those apart either,
 * because anything holding a session can read the current one.
 */
export function chatRev(facts: ChatFacts): string {
  return `b${facts.busy ? 1 : 0}`
}

/** How much one message may carry. A paragraph somebody typed, not a brief. */
export const ASK_BOUND = 4_000
