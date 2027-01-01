import type { Did } from './acted.ts'
import {
  AtMachine,
  Moved,
  NotOffered,
  NotThere,
  NotWhole,
  type Outcome,
  OutOfScope,
  TooMuch,
  Unsure,
  type WebActing,
} from './acting.ts'
import { REVISIONS_BEHIND } from './acts.ts'
import { bodyPlace, HERE } from './places.ts'
import type { Claimed, Receipts } from './receipts.ts'
import { type Asked, boundTo, targetOf, verbFor } from './verbs.ts'

// A verb a Tade Server relayed down to this machine (the Away spike's R2, "the
// Server as hub"; `@tade/protocol`'s `place.ts`): one of this user's devices
// pressed it on the server's rail, on this machine's tile, and the server
// carried it here over the link this machine made.
//
// **This machine runs it as if its own away view had been asked**: the same
// closed table (`verbFor`), the verb's own strict body, its own receipts — the
// key claimed before anything runs, bound to the server and the device — and
// the window's own acting half, which re-checks the `was` against the file at
// the moment of the write. The screen's `rev` is this machine's projection's,
// which its report told the server, and is held to the same ancient-screen
// rule as a page's (`REVISIONS_BEHIND`).
//
// **What the door asked is the server's**: it authenticated the device and
// checked who may act (`actRefusal`) before relaying. For an owner-only act it
// also checked the owner's role and attests to that on the linked socket,
// never in the verb's body. Two things the away
// listener's gate asks are not asked here, each for that reason: the origin
// (there is no page here; the server is the origin it dialled) and
// `surfaces.web.acting` (this machine's own away listener, which a relayed act
// never comes through — as a Tade Server's held Tade does not, `serverActing`).
//
// **Never carried further**: a body that names another place is refused, so a
// relay is one hop and nothing here routes it on.

/** Everything one relayed verb is decided against. */
export interface RelayedOn {
  acting: WebActing
  receipts: Receipts
  /** The server that relayed it, by the name this machine linked it under. */
  server: string
  /** The server's id for the device that pressed it: who did it, in this machine's journal. */
  by: string
  /** The linked server attested to an authenticated device of the owner, outside the verb body. */
  owner?: true
  /** This machine's own projection revision now. */
  rev: number
  now: number
}

/** What a relayed verb came to: what the server is answered, and the line this machine writes. */
export interface RelayedAnswer {
  outcome: Outcome | null
  again: boolean
  refused: string | null
  did: Did
  /** Something worth a person's attention here: the window itself broke. */
  warning: string | null
}

/** The words a key used for another act is refused with. */
export const RELAY_REUSED = 'that key was used for a different act'

/** The words a key whose act began and never ended is refused with. */
export const RELAY_UNSURE =
  'that act began here before and nothing says how it ended; look before asking again'

/** Run one relayed verb by this machine's own table and receipts, or say why not. */
export async function carryRelayed(
  name: string,
  body: unknown,
  on: RelayedOn,
): Promise<RelayedAnswer> {
  const verb = verbFor(name)
  if (verb === null) return refused(on, null, name, `there is no verb ${name.slice(0, 32)} here`)
  const { place, rest } = bodyPlace(body)
  if (place !== HERE)
    return refused(on, null, name, 'a relayed act is about this machine, and is never carried on')
  const reading = verb.read(rest)
  if (!reading.ok) return refused(on, null, name, 'malformed')
  const asked = reading.asked
  // The device id is only for attribution. Without the server's attestation,
  // including on an older link, even a repeat of an owner-only act is refused.
  if (asked.ownerOnly === true && on.owner !== true) {
    return refused(
      on,
      asked,
      name,
      `only a proven owner device may ${name === 'reload' ? 'reload Tade' : `${name} a tool server`}`,
    )
  }
  if (asked.project === '' && asked.machine !== true)
    return refused(on, asked, name, `${asked.verb} names no project`)
  if (asked.rev > on.rev || on.rev - asked.rev > REVISIONS_BEHIND)
    return refused(
      on,
      asked,
      name,
      `the screen was at revision ${asked.rev}, and this machine is at ${on.rev}: look again`,
    )

  // Bound to the server too: the same key from two servers is two acts.
  const bound = `server ${on.server}\n${boundTo(on.by, asked)}`
  let claim: Claimed
  try {
    claim = await on.receipts.claim({
      key: asked.key,
      bound,
      device: on.by,
      verb: asked.verb,
      task: targetOf(asked),
      now: on.now,
    })
  } catch (error) {
    // Nothing ran, because the record of being about to could not be written.
    return {
      ...refused(on, asked, name, 'this machine could not write down that it was asked'),
      warning: `a verb ${on.server} relayed could not be written down: ${String(error).slice(0, 200)}`,
    }
  }
  if (claim.kind === 'reused') return refused(on, asked, name, RELAY_REUSED)
  if (claim.kind === 'unsure') return refused(on, asked, name, RELAY_UNSURE)
  if (claim.kind === 'again') return done(on, asked, claim.outcome, true, 'already done')
  if (claim.kind === 'running') {
    try {
      return done(on, asked, await claim.outcome, true, 'already going')
    } catch (error) {
      // The first of these failed, and said so where it ran: this one only answers as it did.
      return refused(on, asked, name, `${RELAY_UNSURE} (${String(error).slice(0, 120)})`)
    }
  }

  let outcome: Outcome
  try {
    outcome = await on.receipts.while(asked.key, () =>
      asked.run(on.acting, { how: 'remote', device: on.by }),
    )
  } catch (error) {
    // A screen that moved on, or a thing that is not there, is an answer kept
    // by its key, as a Tade Server's own acts keep one (`ServerActs`).
    if (error instanceof Moved || error instanceof NotThere) {
      outcome = {
        did: false,
        rev: error instanceof Moved ? error.rev : 'gone',
        said: error instanceof Moved ? (error.told ?? error.message) : error.message,
      }
    } else if (SAID.some((kind) => error instanceof kind)) {
      // Refused in the acting half's words. An `Unsure` leaves its key standing.
      return refused(on, asked, name, (error as Error).message)
    } else {
      // The window broke: the key stands with nothing after it, so a repeat is
      // refused as not known rather than run again.
      return {
        ...refused(
          on,
          asked,
          name,
          'this machine could not carry it out; look before asking again',
        ),
        warning: `a verb ${on.server} relayed could not be carried out: ${String(error).slice(0, 200)}`,
      }
    }
  }
  await on.receipts.came(asked.key, bound, outcome, on.now)
  return done(on, asked, outcome, false, outcome.did ? 'done' : 'nothing to do')
}

/** What the acting half refuses in words: said to the server as its reason, never as a fault. */
const SAID = [NotOffered, TooMuch, AtMachine, OutOfScope, NotWhole, Unsure]

function done(
  on: RelayedOn,
  asked: Asked,
  outcome: Outcome,
  again: boolean,
  why: string,
): RelayedAnswer {
  return {
    outcome,
    again,
    refused: null,
    did: lineOf(on, asked, asked.verb, asked.said, why),
    warning: null,
  }
}

function refused(on: RelayedOn, asked: Asked | null, verb: string, why: string): RelayedAnswer {
  return {
    outcome: null,
    again: false,
    refused: why.trim().slice(0, 300) || 'not done',
    did: lineOf(on, asked, verb, 'refused', 'refused'),
    warning: null,
  }
}

/** The line this machine writes of it: names and Tade's own words, and the server it came through. */
function lineOf(on: RelayedOn, asked: Asked | null, verb: string, state: string, why: string): Did {
  return {
    device: on.by,
    tool: verb.slice(0, 32),
    task: asked?.task ?? '',
    ...(asked !== null && asked.task === '' && asked.project !== ''
      ? { project: asked.project }
      : {}),
    via: on.server,
    state,
    why,
  }
}
