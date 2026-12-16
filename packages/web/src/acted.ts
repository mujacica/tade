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
import { admit, type Standing } from './acts.ts'
import { DevicesUnread } from './devices.ts'
import { type Refusal, refuse, refuseUnread } from './errors.ts'
import { proven } from './guard.ts'
import { bodyPlace, HERE, NoSuchPlace, PLACE_ID, type PlaceSource } from './places.ts'
import type { Claimed, Receipts } from './receipts.ts'
import type { Route } from './routes.ts'
import { type Asked, boundTo, provedFor, targetOf, type Verb, verbFor } from './verbs.ts'

// One act, from a parsed body to what the device is told and what the journal
// is told — and **no sockets at all**.
//
// Its own file for the reason `guard.ts` is: a sequence this long that read
// `req` and wrote `res` could only be tested by making requests, and then the
// cases it exists for — a replay under load, a key reused for another payload,
// a window that died mid-act, a screen two minutes old, a setting turned off
// between the draw and the tap — get asked once each, for whichever one
// somebody remembered. Here they are a table (`test/acted.test.ts`), and
// `server.ts` has one call site that turns an `Answered` into bytes.
//
// The order, and each step is here because skipping it is a real failure
// somebody would otherwise find on a phone:
//
// 1. **The verb is looked up in a closed table.** Not parsed out of a path and
//    not dispatched on: the route *carries* the name and the name came from
//    `VERBS`. There is nothing here a crafted path can become.
// 2. **The body is parsed by that verb's own strict schema**, and what comes
//    back already knows how to do itself — so nothing downstream switches on a
//    name, and a field nobody declared fails the parse rather than riding
//    along.
// 3. **The gate** (`acts.ts`): the setting read now, the scope, the project,
//    the origin re-asked, and how old the screen was.
// 4. **The key is claimed before anything runs**, bound to the device, the
//    verb, the target and the canonical payload.
// 5. **The window does it**, re-checking the state the act named against the
//    file at the moment of the write — the step most likely to be
//    skipped, and the one the whole idempotency
//    story rests on.
// 6. **It is written down whatever happened**, a refusal included. Never as a
//    `said` line: `namedBy` reads those to authorise a setting change, and a
//    request from a phone is not somebody's own words.

/**
 * One line for the journal, as this file hands one over.
 *
 * Names and counts and Tade's own words, and nothing else: not the key, not
 * the payload, not the device's label, not a word anybody wrote. `device`,
 * `tool`, `state` and `why` are in telemetry's `KEPT` allow-list, which is
 * what decides whether a *detail* key may ever leave the machine.
 *
 * `task` is not a detail key: it goes on the **event**, which is where the
 * journal's index and `historyFrom` read one, and which telemetry already
 * sends for every event it reports. So it is handed over here beside the
 * detail rather than inside it — one place per fact, and no second copy to
 * reason about.
 */
export interface Did {
  device: string
  /** The verb. `tool` because that is the key the telemetry allow-list keeps. */
  tool: string
  /** The task. Goes on the event, never in its detail. */
  task: string
  /**
   * The project, for a verb about a whole one — and only then.
   *
   * In the detail and never on the event's `task`: a project is not a task,
   * and a `web_did` carrying one as its task would make every fold keyed by
   * task read a task by that name. `project` is in telemetry's `KEPT` list.
   */
  project?: string
  /**
   * The other place on the rail a verb was carried to (`places.ts`); the
   * target is that place's own. Older lines may carry a machine a link went to.
   */
  machine?: string
  about?: string
  /** Who pressed it and on which machine, for an act a machine's link carried: none now, read in older lines. */
  via?: string
  /** Tade's own word for what was asked, or `refused`. */
  state: string
  /** What came of it, in one word. */
  why: string
}

/** What this act came to: what the device is told, and what is written down. */
export type Answered = {
  /** The body for a `200`, or null where `refusal` says what happened. */
  body: Record<string, unknown> | null
  refusal: Refusal | null
  /** The audit line. Always there — a refusal is the case audit matters most. */
  did: Did
  /** A `warning` worth a person's attention: the window itself broke. */
  warning: string | null
}

/** How old a passkey's use may be for a verb that asks for a fresh one, from the public name. */
export const FRESH_MS = 10 * 60_000

/** Everything one act is decided against. */
export interface Acted extends Standing {
  acting: WebActing
  receipts: Receipts
  /** The authenticated device. The first thing a key is bound to. */
  device: string
  /**
   * The machine rail's places: where a verb whose body names another place
   * is carried. Absent, a body naming one is no such place.
   */
  places?: PlaceSource
  /** When this device last used its passkey, or null for never: what `fresh` asks. */
  proved?: number | null
  /**
   * Whether `proof` is this device's passkey used for this very act, now
   * (`Passkeys.proveAct`): null where it is. Absent is a listener with none, and
   * an act that wants one is refused.
   */
  prove?(act: string, proof: unknown): Promise<Refusal | null>
  now: number
  /** The id of the one journal line that would hold a `broke`'s detail. */
  request: string
}

/**
 * Carry one act out, or say why not.
 *
 * `body` is whatever `readBody` produced — this never reads a socket. The
 * answer is a value, so the caller writes the headers it always writes and
 * this file cannot forget to.
 */
export async function carryOut(route: Route, body: unknown, ctx: Acted): Promise<Answered> {
  const verb = route.verb === undefined ? null : verbFor(route.verb)
  // "This listener does not do that", which is a `404` and not a hint: a route
  // in the table with no verb behind it is a window that was given half the
  // acting wiring, and whoever is probing learns nothing either way.
  if (verb === null) return nothing(ctx, refuse('no_such'))

  // Which place on the rail it is for (`places.ts`): never part of what is asked.
  const { place, rest } = bodyPlace(body)
  const { sent, proof } = unproved(verb, rest)
  const reading = verb.read(sent)
  if (!reading.ok) return nothing(ctx, refuse('malformed'), route.verb ?? '')
  const asked = reading.asked
  if (place !== HERE) return carryElsewhere(place, asked, sent, ctx)

  // A passkey used minutes ago, from the public name, for what changes more than work.
  if (
    verb.fresh === true &&
    !proven(
      ctx.origin,
      ctx.proved ?? null,
      { ...ctx.surface, passkeyMs: Math.min(FRESH_MS, ctx.surface.passkeyMs) },
      ctx.now,
    )
  ) {
    return no(ctx, asked, refuse('unproven'))
  }

  const allowed = admit(asked, ctx)
  if (!allowed.ok) return no(ctx, asked, allowed.refusal)

  // After everything else that would refuse it, so a press that goes nowhere
  // spends nothing; and before the claim, so a repeat is told what came of the
  // first only to somebody who used the passkey again.
  if (verb.proof === 'always' || (verb.proof === 'public' && ctx.origin.listener === 'public')) {
    if (ctx.prove === undefined) return no(ctx, asked, refuse('at_machine'))
    const refused = await ctx.prove(provedFor(ctx.device, asked), proof)
    if (refused !== null) return no(ctx, asked, refused)
  }

  const bound = boundTo(ctx.device, asked)
  let claim: Claimed
  try {
    claim = await ctx.receipts.claim({
      key: asked.key,
      bound,
      device: ctx.device,
      verb: asked.verb,
      // The target, which is the project for a verb about a whole one: the
      // receipts file is audit, and an empty target there says nothing.
      task: targetOf(asked),
      now: ctx.now,
    })
  } catch (error) {
    // **Nothing ran, because the record of being about to could not be
    // written.** That order is the whole of the fail-closed story: an act Tade
    // cannot write down beforehand is an act it would not be able to say
    // anything true about afterwards, so it does not happen.
    return {
      ...no(ctx, asked, refuse('broke', { request: ctx.request })),
      warning: `the away view could not write down that ${asked.verb} was asked for: ${String(error).slice(0, 200)}`,
    }
  }
  if (claim.kind === 'reused') return no(ctx, asked, refuse('reused'))
  if (claim.kind === 'unsure') return no(ctx, asked, refuse('unsure'))
  if (claim.kind === 'again') return did(ctx, asked, claim.outcome, 'already done')
  if (claim.kind === 'running') {
    // **The same answer as the first call's, and the verb ran once.** A
    // failure in the first is not this one's to re-run: its `asked` line
    // stands with nothing after it, so this answers `unsure` exactly as a
    // later repeat would, rather than racing it.
    try {
      return did(ctx, asked, await claim.outcome, 'already going')
    } catch {
      return no(ctx, asked, refuse('unsure'))
    }
  }

  let outcome: Outcome
  try {
    outcome = await ctx.receipts.while(asked.key, () =>
      // **Remote, by this device**, carried in rather than assumed: the window
      // writes it into the journal line, and `historyFrom` reads a `by` that is
      // not `you` as *not something you did*.
      asked.run(ctx.acting, { how: 'remote', device: ctx.device }),
    )
  } catch (error) {
    // **Seven failures, seven answers, and none of them is a retry.** The
    // state moved under the caller, the thing is not there, the device may
    // not do that to it, nothing here can do it, what was sent was too long — or
    // the window itself broke — and in that last case the `asked` line stands with
    // nothing after it, so a repeat of this key is `unsure` rather than a
    // second attempt. That is the fail-closed half, and it is why the claim is
    // written before the act rather than after it.
    if (error instanceof Moved) return no(ctx, asked, refuse('gone', { rev: error.rev }))
    if (error instanceof NotThere) return no(ctx, asked, refuse('no_such'))
    // It began and how it ended is not known: the key stands as `unsure`.
    if (error instanceof Unsure) return no(ctx, asked, refuse('unsure'))
    if (error instanceof AtMachine) return no(ctx, asked, refuse('at_machine'))
    if (error instanceof NotWhole) return no(ctx, asked, refuse('not_whole'))
    if (error instanceof OutOfScope) return no(ctx, asked, refuse('out_of_scope'))
    if (error instanceof DevicesUnread) return no(ctx, asked, refuseUnread())
    // **The harness cannot do it, or there is nothing there to do it to.** A
    // `404` with the sentence a path nobody built gets: the page is not
    // supposed to reach this at all, because every row says what may be asked
    // of it and what may not with the reason, so a control nothing could carry
    // out is never drawn. What arrives here is a crafted call or a tab from
    // before the agent stopped, and neither is owed a map of the harness.
    if (error instanceof NotOffered) return no(ctx, asked, refuse('not_offered'))
    // Over the bound on what one act may carry. `too_big` rather than
    // `malformed`, because the body parsed and the request was understood.
    if (error instanceof TooMuch) return no(ctx, asked, refuse('too_big'))
    return {
      ...no(ctx, asked, refuse('broke', { request: ctx.request })),
      warning: `the away view could not carry out ${asked.verb}: ${String(error).slice(0, 200)}`,
    }
  }

  await ctx.receipts.came(asked.key, bound, outcome, ctx.now)
  return did(ctx, asked, outcome, outcome.did ? 'done' : 'nothing to do')
}

/** A body without the passkey's answer, which is no part of what is asked for. */
function unproved(verb: Verb, body: unknown): { sent: unknown; proof: unknown } {
  if (verb.proof === undefined || typeof body !== 'object' || body === null) {
    return { sent: body, proof: undefined }
  }
  const { proof, ...sent } = body as Record<string, unknown>
  return { sent, proof }
}

/**
 * A verb for another place on the machine rail (`places.ts`): checked here as
 * far as this door goes — the setting, the project, the origin — and claimed
 * under its key, then **carried**, never run: the place that holds the agents
 * runs its own verb table, its own `was` check and its own receipts, so its
 * revision is not asked here (the screen's `rev` is that place's).
 *
 * What it answered is kept by the key like any act's: done, or not done in
 * its own words (a `200` with `did: false`, which no retry turns into a yes);
 * one that may have been done there is `unsure`, and that key is never
 * carried again.
 */
async function carryElsewhere(
  place: string,
  asked: Asked,
  body: unknown,
  ctx: Acted,
): Promise<Answered> {
  const places = ctx.places
  const listed =
    places !== undefined &&
    PLACE_ID.test(place) &&
    places.places().some((one) => one.id === place && one.id !== HERE)
  if (!listed || places === undefined) return onPlace(no(ctx, asked, refuse('no_such')), place)
  const allowed = admit(asked, { ...ctx, rev: asked.rev })
  if (!allowed.ok) return onPlace(no(ctx, asked, allowed.refusal), place)

  // Bound to the place too: one key carried to two places is two acts, refused as reused.
  const bound = `${place}\n${boundTo(ctx.device, asked)}`
  let claim: Claimed
  try {
    claim = await ctx.receipts.claim({
      key: asked.key,
      bound,
      device: ctx.device,
      verb: asked.verb,
      task: targetOf(asked),
      now: ctx.now,
    })
  } catch (error) {
    return {
      ...onPlace(no(ctx, asked, refuse('broke', { request: ctx.request })), place),
      warning: `the away view could not write down that ${asked.verb} was asked for on ${place}: ${String(error).slice(0, 200)}`,
    }
  }
  if (claim.kind === 'reused') return onPlace(no(ctx, asked, refuse('reused')), place)
  if (claim.kind === 'unsure') return onPlace(no(ctx, asked, refuse('unsure')), place)
  if (claim.kind === 'again') return onPlace(did(ctx, asked, claim.outcome, 'already done'), place)
  if (claim.kind === 'running') {
    try {
      return onPlace(did(ctx, asked, await claim.outcome, 'already going'), place)
    } catch {
      return onPlace(no(ctx, asked, refuse('unsure')), place)
    }
  }

  let outcome: Outcome
  try {
    outcome = await ctx.receipts.while(asked.key, async () => {
      const acted = await places.act(place, asked.verb, body as Record<string, unknown>, {
        how: 'remote',
        device: ctx.device,
      })
      if (acted.kind === 'did') return acted.outcome
      if (acted.kind === 'not') return { did: false, rev: '', said: acted.said }
      throw new Unsure(acted.said)
    })
  } catch (error) {
    if (error instanceof Unsure) return onPlace(no(ctx, asked, refuse('unsure')), place)
    if (error instanceof NoSuchPlace) return onPlace(no(ctx, asked, refuse('no_such')), place)
    return {
      ...onPlace(no(ctx, asked, refuse('broke', { request: ctx.request })), place),
      warning: `the away view could not carry ${asked.verb} to ${place}: ${String(error).slice(0, 200)}`,
    }
  }
  await ctx.receipts.came(asked.key, bound, outcome, ctx.now)
  return onPlace(did(ctx, asked, outcome, outcome.did ? 'done' : 'nothing to do'), place)
}

/** An answer's journal line, naming the place the verb was carried to. */
function onPlace(answered: Answered, place: string): Answered {
  return { ...answered, did: { ...answered.did, machine: place } }
}

/** What came of it: the body, and the line that says it happened. */
function did(ctx: Acted, asked: Asked, outcome: Outcome, why: string): Answered {
  return {
    body: { did: outcome.did, rev: outcome.rev, said: outcome.said },
    refusal: null,
    did: {
      device: ctx.device,
      tool: asked.verb,
      task: asked.task,
      ...projectOf(asked),
      state: asked.said,
      why,
    },
    warning: null,
  }
}

/** The project, on the line of a verb about a whole one. */
function projectOf(asked: Asked): { project?: string } {
  return asked.task === '' && asked.project !== '' ? { project: asked.project } : {}
}

/**
 * A refused act: the refusal, and the line that says it was asked for.
 *
 * **The refusal's own word is what the journal gets**, and it is the whole
 * record — an act refused by this file is never counted toward `web_refused`,
 * which is about requests turned away *at the door* and kept coming. A stale
 * screen and a key reused are ordinary answers to an authenticated device, and
 * folding them into the sustained-attempt counter would raise a line about an
 * attack whenever somebody left a tab open.
 */
function no(ctx: Acted, asked: Asked, refusal: Refusal): Answered {
  return {
    body: null,
    refusal,
    did: {
      device: ctx.device,
      tool: asked.verb,
      task: asked.task,
      ...projectOf(asked),
      state: 'refused',
      why: refusal.error,
    },
    warning: null,
  }
}

/**
 * A refusal about a request that never became an act.
 *
 * A body that would not parse, or a verb nothing answers. Still a line, with
 * no target on it, because *a device sent something nobody could read* is a
 * fact worth being able to see — and the only thing it can honestly say about
 * what was asked for is the name the path carried.
 */
function nothing(ctx: Acted, refusal: Refusal, verb = ''): Answered {
  return {
    body: null,
    refusal,
    did: { device: ctx.device, tool: verb, task: '', state: 'refused', why: refusal.error },
    warning: null,
  }
}
