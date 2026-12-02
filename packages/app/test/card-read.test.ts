import { stripTerminalSequences } from '@earendil-works/pi-tui'
import { describe, expect, it } from 'vitest'
import { type AppState, openCard, scrollBy, viewActions } from '../src/model.ts'
import { Painted } from '../src/pointer.ts'
import { PLAIN } from '../src/skin.ts'
import { readOn } from '../src/view/approval.ts'
import { draw } from '../src/view.ts'
import { base, frame } from './screens/scenarios/fixtures.ts'

// There is always one place at the machine where the longest command can be
// read and allowed: its agent's card, which scrolls, and which offers Allow
// once every character of the command has been on the screen.

const TASK = 'checkout/stripe-v15'
type Approval = NonNullable<AppState['panes'][number]['approval']>

/** A command with no two rows alike, so a row nobody drew is a row missing from it. */
const command = (characters: number) => {
  let said = ''
  for (let n = 0; said.length < characters; n++) said += `${n}: run-step-${n}${n % 9 ? ' ' : '\n'}`
  return said.slice(0, characters)
}
const bare = (text: string) => text.replace(/\s/g, '')
const asking = (summary: string, id = 'r1'): Approval => ({ tool: 'bash', summary, id })

function waiting(approval: Approval): AppState {
  const state = base()
  return {
    ...state,
    panes: state.panes.map((pane) =>
      pane.task === TASK ? { ...pane, waiting: true, approval } : pane,
    ),
  }
}

/** The window's own component over a state a test moves. */
function windowOf(first: AppState, width: number, height: number) {
  let state = first
  const painted = new Painted(
    () => ({ state, frame: { ...frame(), width, height, skin: PLAIN, now: 0 } }),
    () => false,
    () => {},
    () => 0,
  )
  let rows = painted.render(width)
  return {
    painted,
    get state() {
      return state
    },
    rows: () => rows,
    put: (next: AppState) => {
      state = next
      rows = painted.render(width)
    },
    move: (by: number) => {
      state = scrollBy(state, 'card', by, painted.reach('card'))
      rows = painted.render(width)
    },
    allows: () => painted.offered() !== null && painted.offered()?.unread !== true,
  }
}

const cells = (row: string) => stripTerminalSequences(row)

/** The rows of the command a frame drew, as text. */
function drawnText(state: AppState, width: number, height: number): string[] {
  const drawn = draw(state, { ...frame(), width, height, skin: PLAIN, now: 0 })
  return drawn.hits.flatMap(({ row, from, to, reads }) =>
    reads ? [cells(drawn.rows[row] ?? '').slice(from, to + 1)] : [],
  )
}

describe('the longest command, at the machine', () => {
  const sizes = [
    [80, 24],
    [100, 30],
    [120, 34],
    [200, 60],
  ] as const

  for (const [width, height] of sizes) {
    it(`is read to its end and allowed in a window of ${width} × ${height}`, () => {
      const said = command(20_000)
      const at = windowOf(waiting(asking(said)), width, height)
      expect(at.painted.offered()?.unread).toBe(true)
      const { total, shown } = at.painted.reach('card')
      expect(total).toBeGreaterThan(shown)
      const seen: string[] = []
      for (let turn = 0; !at.allows(); turn++) {
        expect(turn).toBeLessThan(total)
        seen.push(...drawnText(at.state, width, height))
        at.move(Math.max(1, shown - 1))
      }
      seen.push(...drawnText(at.state, width, height))
      // Every character was on the screen before Allow was.
      const read = [...new Set(seen)].join('').replace('bash', '')
      expect(bare(read)).toBe(bare(said))
      // Read once is read: going back to its start keeps Allow.
      at.move(-total)
      expect(at.allows()).toBe(true)
    })
  }

  it('is read by a wheel however fast it is turned, with no row passed over', () => {
    const at = windowOf(waiting(asking(command(6_000))), 100, 30)
    const { total } = at.painted.reach('card')
    for (let turn = 0; turn < total && !at.allows(); turn++) at.move(total)
    expect(at.allows()).toBe(true)
  })

  it('is not read by dragging its bar past the middle, and says to go back', () => {
    const at = windowOf(waiting(asking(command(6_000))), 100, 30)
    const { total, shown, of = '' } = at.painted.reach('card')
    at.put({ ...at.state, card: { of, offset: total - shown } })
    expect(at.allows()).toBe(false)
    expect(at.rows().join('\n')).toContain('scroll back up')
  })

  it('starts again, at its first row, for the next request', () => {
    const at = windowOf(waiting(asking(command(6_000))), 100, 30)
    const { total } = at.painted.reach('card')
    for (let turn = 0; turn < total && !at.allows(); turn++) at.move(total)
    at.put({ ...waiting(asking(command(6_000), 'r2')), card: at.state.card })
    expect(at.allows()).toBe(false)
    expect(at.painted.reach('card').at).toBe(0)
  })

  it('is counted by what reached the screen whole: a row half under something is not read', () => {
    const hit = (row: number, to: number) => ({
      row,
      from: 0,
      to,
      target: { kind: 'inert' } as const,
      reads: { of: 'x', from: row * 10, to: row * 10 + 10, wide: 20 },
    })
    expect(readOn(null, [hit(0, 19), hit(1, 19)], 5)).toEqual({ of: 'x', upto: 20 })
    expect(readOn(null, [hit(0, 19), hit(1, 12)], 5)).toEqual({ of: 'x', upto: 10 })
    expect(readOn(null, [hit(0, 19), hit(1, 19)], 1)).toEqual({ of: 'x', upto: 10 })
    // A row after a gap is not read, and neither is anything past it.
    expect(readOn({ of: 'x', upto: 10 }, [hit(2, 19)], 5)).toEqual({ of: 'x', upto: 10 })
  })

  it('is never under another agent’s toast', () => {
    const other = 'checkout/refunds'
    const both: AppState = {
      ...waiting(asking(command(6_000))),
      toasts: [{ task: other, at: 0 }],
    }
    const state = {
      ...both,
      panes: both.panes.map((pane) =>
        pane.task === other ? { ...pane, waiting: true, approval: asking('ls', 'r9') } : pane,
      ),
    }
    const shows = (one: AppState) =>
      draw(one, { ...frame(), width: 120, height: 34, skin: PLAIN, now: 0 }).hits.some(
        ({ target }) => target.kind === 'action' && target.name === `toast-show:${other}`,
      )
    expect(shows(state)).toBe(false)
    // Over a short one, which the toast does not reach, it is drawn as ever.
    const short = state.panes.map((pane) =>
      pane.task === TASK ? { ...pane, approval: asking('ls') } : pane,
    )
    expect(shows({ ...state, panes: short })).toBe(true)
  })

  it('is opened by a toast’s Show from under its ACTIONS tab', () => {
    const hidden = { ...viewActions(waiting(asking('ls')), TASK), focused: 'checkout/refunds' }
    const at = windowOf(openCard(hidden, TASK), 120, 34)
    expect(at.state.focused).toBe(TASK)
    expect(at.allows()).toBe(true)
  })

  it('is laid out once, and not again every frame', () => {
    const at = windowOf(waiting(asking(command(100_000))), 160, 45)
    let best = Number.POSITIVE_INFINITY
    for (let n = 0; n < 20; n++) {
      const from = performance.now()
      at.move(1)
      best = Math.min(best, performance.now() - from)
    }
    // Laying a hundred thousand characters out again is several times this.
    expect(best).toBeLessThan(15)
  })
})
