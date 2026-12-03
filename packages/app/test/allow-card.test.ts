import { describe, expect, it } from 'vitest'
import type { AppState } from '../src/model.ts'
import { PLAIN } from '../src/skin.ts'
import { heldWhole, offersAllow, readKey } from '../src/view/approval.ts'
import { draw } from '../src/view.ts'
import { base, frame } from './screens/scenarios/fixtures.ts'

// A card allows only a command it has shown whole, and never refuses to deny.

const TASK = 'checkout/stripe-v15'
const LONG = 'x'.repeat(20_000)
const size = { width: 120, height: 34, skin: PLAIN, now: 0 }
type Approval = NonNullable<AppState['panes'][number]['approval']>

/** The window with an agent waiting on `approval`, in front or behind a toast. */
function waiting(approval: Approval | null, focused: string | null = TASK): AppState {
  const state = base()
  return {
    ...state,
    focused,
    panes: state.panes.map((pane) =>
      pane.task === TASK ? { ...pane, waiting: approval !== null, approval } : pane,
    ),
    toasts: focused === TASK ? [] : [{ task: TASK, at: 0 }],
  }
}

const named = (drawn: { hits: readonly { target: unknown }[] } | null, name: string) =>
  (drawn?.hits ?? []).some(
    ({ target }) => JSON.stringify(target) === JSON.stringify({ kind: 'action', name }),
  )

const short: Approval = { tool: 'bash', summary: 'npm i stripe@15', id: 'r1' }
const long: Approval = { ...short, summary: LONG }

describe('a card at the machine', () => {
  it('offers Allow only once all of the command has been drawn, and Deny always', () => {
    const at = { ...frame(), ...size }
    const first = draw(waiting(long), at)
    expect(named(first, 'approve')).toBe(false)
    expect(named(first, 'deny')).toBe(true)
    expect(first.rows.join('\n')).toContain('scroll to read')
    const read = { of: readKey(TASK, long), upto: LONG.length }
    expect(named(draw(waiting(long), { ...at, cardRead: read }), 'approve')).toBe(true)
    // Another request's, or one whose command moved, is another to read.
    const other = { ...long, summary: `${LONG} && rm -rf ~` }
    expect(named(draw(waiting(other), { ...at, cardRead: read }), 'approve')).toBe(false)
  })

  it('offers no Allow on a toast that cut the command, and Show instead', () => {
    const at = { ...frame(), ...size }
    const cut = draw(waiting(long, 'checkout/refunds'), at)
    expect(named(cut, `toast-allow:${TASK}`)).toBe(false)
    expect(named(cut, `toast-deny:${TASK}`)).toBe(true)
    expect(named(cut, `toast-show:${TASK}`)).toBe(true)
    const whole = draw(waiting(short, 'checkout/refunds'), at)
    expect(named(whole, `toast-allow:${TASK}`)).toBe(true)
  })

  it('does not for another machine’s command that did not all come here', () => {
    for (const approval of [
      { ...short, notShown: 3 },
      { ...short, notSent: true },
    ]) {
      const drawn = draw(waiting(approval), { ...frame(), ...size })
      expect(named(drawn, 'approve')).toBe(false)
      expect(named(drawn, 'deny')).toBe(true)
    }
  })

  it('reads a command as whole only where there is one and all of it is here', () => {
    expect(heldWhole(short)).toBe(true)
    for (const over of [{ summary: ' ' }, { notShown: 1 }, { notSent: true }]) {
      expect(heldWhole({ ...short, ...over })).toBe(false)
      expect(offersAllow({ ...short, ...over }, 60, 20)).toBe(false)
    }
    expect(offersAllow(short, 60, 5)).toBe(true)
    expect(offersAllow(long, 60, 5)).toBe(false)
  })
})
