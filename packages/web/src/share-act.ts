import { z } from 'zod'
import type { Did } from './acted.ts'
import type { Outcome } from './acting.ts'
import type { Standing } from './acts.ts'
import { type Refusal, refuse } from './errors.ts'
import type { Claimed, Receipts } from './receipts.ts'
import {
  type SharePeople,
  type SharesAnswer,
  SharesAskSchema,
  sharesAnswer,
  type WebSharing,
} from './shared.ts'
import { trusted } from './surface.ts'
import { KEY } from './verbs.ts'

// A `tade/1` device's Share (`share`, `@tade/protocol`'s `ShareAct`): one document's link made,
// switched between read-only and commenting, handed to somebody on the linked Tade Server, or taken
// back. **The page's own Share and no second one**: the press is `/api/shares`'s own
// (`sharesAnswer`), so what may be shared, how many links there may be, how long one opens and
// what its reader sees are decided there. What this adds is what an act over a socket needs: a
// trusted origin asked again, a receipt by its `key`, and a journal line.
//
// **As on the page, it does not wait on the acting switch**: share links have a switch of their own
// (Settings › Shares), and a device the page would let share is one that may here.
//
// **The link is in the answer and nowhere else.** Only its digest is on disk, so the receipt and
// the journal line say a link was made and never which; a repeat of the key has it from memory
// (`Made`) for as long as this listener is up, and is told to make another after that.
//
// **The server's people are in the answer and nowhere else too.** A repeat of a handing hands
// nothing again: it has the words the first came to, with the people as a look finds them now.

const Name = z.string().min(1).max(300)

/** `@tade/protocol`'s `ShareAct`, said again: this package imports nothing of the protocol's. */
const ActBody = z.discriminatedUnion('press', [
  z.strictObject({
    key: z.string().regex(KEY),
    press: z.literal('make'),
    task: Name,
    document: Name,
    comments: z.boolean().optional(),
  }),
  z.strictObject({
    key: z.string().regex(KEY),
    press: z.literal('revoke'),
    id: z.string().regex(/^[0-9a-f]{16}$/),
  }),
  z.strictObject({
    key: z.string().regex(KEY),
    press: z.literal('set'),
    id: z.string().regex(/^[0-9a-f]{16}$/),
    comments: z.boolean(),
  }),
  z.strictObject({
    key: z.string().regex(KEY),
    press: z.literal('people'),
    id: z.string().regex(/^[0-9a-f]{16}$/),
    to: z
      .string()
      .regex(/^u_[a-z0-9]{1,32}$/)
      .nullable(),
  }),
])

export type MadeLink = NonNullable<SharesAnswer['made']>

/** The linked server's people for one link, as the device is told them: `SharePeople`, copied out. */
export interface PeopleThere {
  server: string
  people: { id: string; name: string }[]
  more: number
  given: { to: string; name: string; until: string }[]
  said: string | null
}

const thereOut = (there: SharePeople): PeopleThere => ({
  server: there.server.slice(0, 100),
  people: there.people.map(({ id, name }) => ({ id, name })),
  more: there.more,
  given: there.given.map(({ to, name, until }) => ({ to, name, until })),
  said: there.said,
})

/** How many made links are kept for a repeat of their key. */
const MADE_MOST = 50

/** The links made lately, by the key that made each: what a dropped socket's repeat is handed. */
export class Made {
  private readonly held = new Map<string, MadeLink>()

  keep(key: string, made: MadeLink): void {
    this.held.set(key, made)
    const [oldest] = this.held.keys()
    if (this.held.size > MADE_MOST && oldest !== undefined) this.held.delete(oldest)
  }

  of(key: string): MadeLink | null {
    return this.held.get(key) ?? null
  }
}

/** Everything one share is decided against. */
export interface Sharing extends Pick<Standing, 'surface' | 'origin' | 'clear'> {
  /** Absent is a window that keeps no shares. */
  sharing: WebSharing | undefined
  /** What a link is put in front of: never empty, since a device has no page to put its own there. */
  base: string
  made: Made
  receipts: Receipts
  device: string
  now: number
  request: string
}

/** What this act came to: what the device is told, its link, and what is written down. */
export interface SharedAct {
  body: Record<string, unknown> | null
  refusal: Refusal | null
  made: MadeLink | null
  /** The linked server's people, on a `people` press alone. */
  there: PeopleThere | null
  did: Did
  warning: string | null
}

const NOT_KEPT = 'this machine keeps no share links'
const NOT_THIS_DEVICE =
  'this device may not share: sharing needs a device paired over an https address this machine trusts'
const LINK_GONE = ' The link is said only once: take this one back and make another.'

/** Why this device may not share here, in words, or null. */
function heldBack(ctx: Sharing): string | null {
  if (ctx.sharing === undefined) return NOT_KEPT
  return ctx.clear === true || !trusted(ctx.origin, ctx.surface) ? NOT_THIS_DEVICE : null
}

/** Carry one share out, or say why not. */
export async function carryShare(body: unknown, ctx: Sharing): Promise<SharedAct> {
  const parsed = ActBody.safeParse(body)
  if (!parsed.success) return answered(ctx, 'share', '', '', null, refuse('malformed'))
  const { key, ...act } = parsed.data
  const tool = `share ${act.press}`
  const [task, about] = act.press === 'make' ? [act.task, act.document] : ['', act.id]
  const said = (outcome: Outcome | null, refusal: Refusal | null, why?: string) =>
    answered(ctx, tool, task, about, outcome, refusal, why)

  const sharing = ctx.sharing
  const held = heldBack(ctx)
  if (held !== null || sharing === undefined)
    return said(null, refuse('locked', { told: held ?? NOT_KEPT }))
  const press = SharesAskSchema.safeParse(
    act.press === 'make'
      ? { ...act, project: act.task.slice(0, Math.max(0, act.task.indexOf('/'))), changes: false }
      : act,
  )
  if (!press.success) return said(null, refuse('malformed'))

  const bound = [ctx.device, 'share', JSON.stringify(act)].join('\n')
  let claim: Claimed
  try {
    claim = await ctx.receipts.claim({
      key,
      bound,
      device: ctx.device,
      verb: tool,
      task,
      now: ctx.now,
    })
  } catch (error) {
    return {
      ...said(null, refuse('broke', { request: ctx.request })),
      warning: `the away view could not write down that ${tool} was asked for: ${String(error).slice(0, 200)}`,
    }
  }
  /** A repeat's answer: the link again while it is held, else the words that it is gone. */
  const again = async (outcome: Outcome, why: string): Promise<SharedAct> => {
    if (act.press === 'people' && outcome.rev !== 'none') {
      // A look and never the press again: who it is handed to now, and what the first came to.
      const look = { press: 'people', id: act.id, to: null } as const
      const { there } = await sharesAnswer(look, ctx.device, sharing, ctx.base)
      const words = act.to === null ? null : outcome.said
      return {
        ...said(outcome, null, why),
        there: there === null ? null : { ...thereOut(there), said: words },
      }
    }
    const made = ctx.made.of(key)
    if (act.press !== 'make' || !outcome.did || made !== null)
      return { ...said(outcome, null, why), made }
    return said({ ...outcome, said: `${outcome.said}${LINK_GONE}` }, null, why)
  }
  if (claim.kind === 'reused') return said(null, refuse('reused'))
  if (claim.kind === 'unsure') return said(null, refuse('unsure'))
  if (claim.kind === 'again') return again(claim.outcome, 'already done')
  if (claim.kind === 'running') {
    try {
      return await again(await claim.outcome, 'already going')
    } catch {
      return said(null, refuse('unsure'))
    }
  }

  let outcome: Outcome
  let there: PeopleThere | null = null
  try {
    outcome = await ctx.receipts.while(key, async () => {
      const got = await sharesAnswer(press.data, ctx.device, sharing, ctx.base)
      if (got.made !== null) ctx.made.keep(key, got.made)
      if (got.cannot !== null) return { did: false, rev: 'none', said: got.cannot }
      if (act.press === 'revoke')
        return { did: true, rev: 'gone', said: 'That link opens nothing now.' }
      if (act.press === 'set')
        return {
          did: true,
          rev: act.id,
          said: act.comments ? 'Readers may comment.' : 'Read-only now.',
        }
      if (act.press === 'people') {
        if (got.there === null) return { did: false, rev: 'none', said: 'Tade did not answer.' }
        there = thereOut(got.there)
        const { server, given, said } = there
        if (act.to === null) return { did: true, rev: act.id, said: `Read who uses ${server}.` }
        // The server answers in words alone: it was handed on where it lists them as having it.
        const did = given.some((one) => one.to === act.to)
        return { did, rev: act.id, said: said ?? `${server} did not say what came of it.` }
      }
      const days = `${got.days} ${got.days === 1 ? 'day' : 'days'}`
      return {
        did: true,
        rev: got.made?.id ?? 'none',
        said: `A link to ${act.document} was made: it opens for ${days}.`,
      }
    })
  } catch (error) {
    return {
      ...said(null, refuse('broke', { request: ctx.request })),
      warning: `the away view could not carry out ${tool}: ${String(error).slice(0, 200)}`,
    }
  }
  await ctx.receipts.came(key, bound, outcome, ctx.now)
  return {
    ...said(outcome, null, outcome.did ? 'done' : 'nothing to do'),
    made: ctx.made.of(key),
    there,
  }
}

/** What came of it, or why not, and the line that says so: never the link. */
function answered(
  ctx: Sharing,
  tool: string,
  task: string,
  about: string,
  outcome: Outcome | null,
  refusal: Refusal | null,
  why = refusal?.error ?? '',
): SharedAct {
  return {
    body: outcome ? { did: outcome.did, rev: outcome.rev, said: outcome.said } : null,
    refusal,
    made: null,
    there: null,
    did: {
      device: ctx.device,
      tool,
      task,
      ...(about === '' ? {} : { about }),
      state: outcome ? outcome.said : 'refused',
      why,
    },
    warning: null,
  }
}
