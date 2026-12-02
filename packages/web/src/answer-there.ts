import { createHash } from 'node:crypto'
import { MACHINE_NAMED } from '@tade/core'
import { z } from 'zod'
import type { Answered, Did } from './acted.ts'
import type { Outcome } from './acting.ts'
import { admit, type Standing } from './acts.ts'
import { NOT_WHOLE, refuse } from './errors.ts'
import type { TaskRow } from './protocol.ts'
import type { Claimed, Receipts } from './receipts.ts'
import { ANSWER, type Asked, boundTo } from './verbs.ts'
import { sentWhole } from './whole.ts'

// A command an agent on another machine waits on, allowed or refused from this
// machine's page (Amir, 2 December).
//
// **Only a machine this one links to as its owner**, and never one that links
// here. What goes there is that machine's own `answer`, asked over the link this
// machine holds, so that machine's gate decides: the approval must be the one it
// holds, and the command must be one it sent whole. A machine that links here is
// reached through its outbox alone, and an outbox may not allow a command:
// whoever controls the hub writes it (`outboxArm`, security audit S2).
//
// **The same door as an answer here**: built only where acting is on, asked the
// same trusted origin, session and passkey, and the setting read again at the
// press. An owner's link is refused: it is a machine, and this is a person's
// press on a page.
//
// **One approval is answered once.** The press has one key. The same key asked
// again never sends again; it is how the page asks what came of it. Another
// press on an approval that was already answered sends nothing and says so,
// until that machine says the first one was not done.
//
// **Done, not done, or not known.** "Not done" is said only where nothing can
// have arrived or that machine said so. Anything else is "not known": it may
// have been done there.

/** What came of an answer sent to another machine. */
export const CAME_THERE = ['done', 'not', 'unknown'] as const

export interface CameThere {
  came: (typeof CAME_THERE)[number]
  said: string
  /** That machine is still being asked: the same press asked again says what came of it. */
  asking?: true
  /** Another press already answered it, so this one sent nothing and no other will be. */
  already?: true
}

/** One answer, as it goes to the machine that holds the approval. */
export interface AnswerThere {
  machine: string
  task: string
  was: string
  approval: string
  allow: boolean
  /** The one key of this press, the same however often that machine is asked about it. */
  key: string
  /** The device that pressed, for that machine's journal. */
  device: string
}

/** The window's half: what this machine's owner links hold, and one answer sent over one. */
export interface WebAnswersThere {
  /** A machine this one links to as its owner, as its link stands and as it was last heard; null for any other. */
  at(machine: string): { live: boolean; tasks: readonly Pick<TaskRow, 'id' | 'approval'>[] } | null
  /** Ask that machine, and say what came of it. Never asked twice for one press here. */
  send(answer: AnswerThere): Promise<CameThere>
}

const Body = z.strictObject({
  machine: z.string().regex(MACHINE_NAMED),
  /** The rest is an answer's own body, read by its own rule. */
  answer: z.unknown(),
})

/** How long the page is kept waiting for that machine before it is told it is still being asked. */
export const ANSWER_WAITS_MS = 6_000

/** How many answered approvals are remembered, oldest dropped first and never one still being asked. */
const HELD_MOST = 500

export interface AnsweringThere extends Standing {
  there: WebAnswersThere
  receipts: Receipts
  device: string
  owner: boolean
  now: number
  request: string
  /** The line for the journal once that machine said what came of one it was still being asked about. */
  later: (did: Did, warning: string | null) => void
  waitMs?: number
}

interface Press {
  machine: string
  asked: Asked
  approval: string
  allow: boolean
}

/** That what came of it is not known, so no outcome is written down for its key. */
class NotKnownThere extends Error {}
/** That another press was already sent, so this one was not. */
class AlreadyThere extends Error {}

const notKnown = (machine: string) =>
  `Sent to ${machine}, which has not said what came of it. It may have been done there, so it is not sent again.`

export class AnswersThere {
  /** Each approval answered from here, by machine and approval: which press, and what came of it so far. */
  private readonly held = new Map<string, { key: string; came: CameThere['came'] | null }>()

  async answer(body: unknown, ctx: AnsweringThere): Promise<Answered> {
    const press = read(body)
    if (press === null) return no(ctx, null, 'malformed')
    if (ctx.owner) return no(ctx, press, 'out_of_scope')
    const allowed = admit(press.asked, ctx)
    if (!allowed.ok) {
      return {
        body: null,
        refusal: allowed.refusal,
        did: line(ctx, press, 'refused', allowed.refusal.error),
        warning: null,
      }
    }
    const { key } = press.asked
    const bound = boundTo(ctx.device, {
      ...press.asked,
      verb: 'answer there',
      payload: `machine=${press.machine}\n${press.asked.payload}`,
    })
    let claim: Claimed
    try {
      claim = await ctx.receipts.claim({
        key,
        bound,
        device: ctx.device,
        verb: 'answer there',
        task: press.asked.task,
        now: ctx.now,
      })
    } catch (error) {
      return {
        ...no(ctx, press, 'broke'),
        warning: `the away view could not write down that an answer was asked for: ${String(error).slice(0, 200)}`,
      }
    }
    if (claim.kind === 'reused') return no(ctx, press, 'reused')
    if (claim.kind === 'again') return came(ctx, press, cameOf(claim.outcome))
    if (claim.kind === 'unsure') {
      return came(ctx, press, { came: 'unknown', said: notKnown(press.machine) })
    }
    const going =
      claim.kind === 'running'
        ? claim.outcome
        : ctx.receipts.while(key, () => this.carry(press, ctx))
    const truth = going.then(cameOf, (error: unknown): CameThere => {
      if (error instanceof AlreadyThere) return { came: 'not', said: error.message, already: true }
      if (error instanceof NotKnownThere) return { came: 'unknown', said: error.message }
      return { came: 'unknown', said: notKnown(press.machine) }
    })
    const settled =
      claim.kind === 'running' ? truth : truth.then((what) => this.settle(press, bound, what, ctx))
    let waits: NodeJS.Timeout | undefined
    const late = new Promise<null>((done) => {
      waits = setTimeout(() => done(null), ctx.waitMs ?? ANSWER_WAITS_MS)
      waits.unref?.()
    })
    const first = await Promise.race([settled, late])
    clearTimeout(waits)
    if (first !== null) return came(ctx, press, first)
    if (claim.kind === 'fresh') {
      void settled.then((what) => ctx.later(line(ctx, press, stateOf(press), WHY[what.came]), null))
    }
    return came(ctx, press, { came: 'unknown', said: notKnown(press.machine), asking: true })
  }

  /**
   * The answer carried to the machine, or why nothing was sent. Everything that
   * decides it is asked before the first `await`, so two presses on one approval
   * in one moment are one answer.
   */
  private async carry(press: Press, ctx: AnsweringThere): Promise<Outcome> {
    const { machine, approval, allow } = press
    const there = ctx.there.at(machine)
    if (there === null) {
      return refused(`This machine holds no link to ${machine} as its owner, so nothing was sent.`)
    }
    if (!there.live) return refused(`${machine} is not linked now, so nothing was sent.`)
    const row = there.tasks.find((one) => one.id === press.asked.task)
    if (row?.approval?.id !== approval) {
      return refused(`That is not what its agent on ${machine} waits on now, so nothing was sent.`)
    }
    if (allow && !sentWhole(row)) return refused(NOT_WHOLE)
    const at = `${machine}\n${approval}`
    const was = this.held.get(at)
    if (was !== undefined && was.came !== 'not') {
      throw new AlreadyThere(
        was.came === 'done'
          ? `It was already answered from here, so nothing more was sent to ${machine}.`
          : `An answer was already sent to ${machine} and may have arrived, so no second one was sent.`,
      )
    }
    this.hold(at, press.asked.key, null)
    const sent = await this.sent(press, ctx)
    this.hold(at, press.asked.key, sent.came)
    if (sent.came === 'unknown') throw new NotKnownThere(sent.said)
    return { did: sent.came === 'done', rev: '', said: short(sent.said) }
  }

  private async sent(press: Press, ctx: AnsweringThere): Promise<CameThere> {
    try {
      return await ctx.there.send({
        machine: press.machine,
        task: press.asked.task,
        was: press.asked.was,
        approval: press.approval,
        allow: press.allow,
        key: keyThere(ctx.device, press.asked.key),
        device: ctx.device,
      })
    } catch (error) {
      // A throw says nothing about whether it arrived.
      ctx.later(
        line(ctx, press, stateOf(press), WHY.unknown),
        `an answer to ${press.machine} broke on its way: ${String(error).slice(0, 200)}`,
      )
      return { came: 'unknown', said: notKnown(press.machine) }
    }
  }

  /** What came of it, written down for the same key asked again. One that is not known is not. */
  private async settle(
    press: Press,
    bound: string,
    what: CameThere,
    ctx: AnsweringThere,
  ): Promise<CameThere> {
    if (what.came === 'unknown') return what
    const outcome = { did: what.came === 'done', rev: '', said: what.said }
    try {
      await ctx.receipts.came(press.asked.key, bound, outcome, ctx.now)
    } catch (error) {
      ctx.later(
        line(ctx, press, stateOf(press), WHY[what.came]),
        `what came of an answer to ${press.machine} could not be written down: ${String(error).slice(0, 200)}`,
      )
    }
    return what
  }

  private hold(at: string, key: string, came: CameThere['came'] | null): void {
    this.held.delete(at)
    this.held.set(at, { key, came })
    for (const [one, held] of this.held) {
      if (this.held.size <= HELD_MOST) return
      if (held.came === 'done' || held.came === 'not') this.held.delete(one)
    }
  }
}

/** The key that machine is asked with: the device's own press, so two devices' keys never meet there. */
export function keyThere(device: string, key: string): string {
  return createHash('sha256').update(`${device}\n${key}`).digest('base64url')
}

function read(body: unknown): Press | null {
  const got = Body.safeParse(body)
  if (!got.success) return null
  const answer = ANSWER.read(got.data.answer)
  if (!answer.ok) return null
  const { approval, allow, pressed } = got.data.answer as {
    approval: string
    allow: boolean
    pressed?: unknown
  }
  // Who pressed is this machine's to say, never the page's.
  if (pressed !== undefined) return null
  return { machine: got.data.machine, asked: answer.asked, approval, allow }
}

const refused = (said: string): Outcome => ({ did: false, rev: '', said })
/** What a receipt keeps of a sentence (`receipts.ts`). */
const short = (said: string) => said.slice(0, 400)
const cameOf = (outcome: Outcome): CameThere => ({
  came: outcome.did ? 'done' : 'not',
  said: outcome.said,
})

const WHY: Readonly<Record<CameThere['came'], string>> = {
  done: 'done',
  not: 'not done',
  unknown: 'not known',
}
const stateOf = (press: Press) => (press.allow ? 'allowed' : 'denied')

function came(ctx: AnsweringThere, press: Press, what: CameThere): Answered {
  return {
    body: { ...what },
    refusal: null,
    did: line(ctx, press, stateOf(press), WHY[what.came]),
    warning: null,
  }
}

function no(
  ctx: AnsweringThere,
  press: Press | null,
  error: 'malformed' | 'out_of_scope' | 'reused' | 'broke',
): Answered {
  const refusal = refuse(error, error === 'broke' ? { request: ctx.request } : {})
  return { body: null, refusal, did: line(ctx, press, 'refused', error), warning: null }
}

/**
 * This machine's own line: which device answered what, on which machine. The
 * task is not on the event itself: a task there may have the name of one here.
 */
function line(ctx: AnsweringThere, press: Press | null, state: string, why: string): Did {
  return {
    device: ctx.device,
    tool: 'answer there',
    task: '',
    ...(press === null ? {} : { machine: press.machine, about: press.asked.task }),
    state,
    why,
  }
}
