import type { Answered } from './desk-intake.ts'
import { Refused, type SelfUpdate } from './self-update.ts'

// Settings › Updates on the server's desk (`self-update.ts`): the version
// running and the newest, the exact command an update runs, the last run's
// output, and what a restart would interrupt — with Update, Restart and Check.
//
// **Owner and admin only**, read and press alike: whoever may change the
// server's settings (`MAY`'s `settings`). Anybody else is refused in the
// rule's words, and the page offers them nothing to press. The press names no
// command — the server reads its own — and carries the count of what a
// restart would interrupt that the page showed (`shown`).

export interface UpdatesRouteContext {
  user: string
  /** Whether this person may change the server's settings: an owner's or an admin's. */
  mayManage: boolean
  updates: SelfUpdate | null
}

const refused = (status: number, why: string, more: Record<string, unknown> = {}): Answered => ({
  status,
  body: { why, ...more },
})

const NOT_YOURS = 'only the server’s owner or an admin updates or restarts it'
const NONE = 'this server does not update itself'

/** `GET /v1/updates`: what the page draws. */
export async function updatesRead(ctx: UpdatesRouteContext): Promise<Answered> {
  if (!ctx.mayManage) return refused(403, NOT_YOURS)
  if (ctx.updates === null) return refused(404, NONE)
  return { status: 200, body: await ctx.updates.state() }
}

/** `POST /v1/updates/check`, `/update` and `/restart`. */
export async function updatesWrite(
  ctx: UpdatesRouteContext,
  act: string,
  body: Record<string, unknown> | null,
): Promise<Answered> {
  if (!ctx.mayManage) return refused(403, NOT_YOURS)
  if (ctx.updates === null) return refused(404, NONE)
  const shown = body?.shown
  if (shown !== undefined && (typeof shown !== 'number' || !Number.isInteger(shown) || shown < 0))
    return refused(400, 'shown is how many things the page said a restart would interrupt')
  try {
    if (act === 'check') return { status: 200, body: await ctx.updates.check() }
    if (act === 'update') {
      const { run } = await ctx.updates.update(ctx.user, shown as number | undefined)
      return { status: 202, body: { run } }
    }
    if (act === 'restart') {
      const said = await ctx.updates.restart(ctx.user, shown as number | undefined)
      return { status: 202, body: { said } }
    }
    return refused(404, 'no such press')
  } catch (cause) {
    if (cause instanceof Refused)
      return refused(
        cause.status,
        cause.message,
        cause.interrupts ? { interrupts: cause.interrupts } : {},
      )
    throw cause
  }
}
