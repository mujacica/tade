import { describe, expect, it } from 'vitest'
import { ownOf } from '../src/faces.ts'
import { farFrame, farHeart, farWhole } from '../src/far.ts'
import { FarFace } from '../src/far-face.ts'
import type { AttachedFace } from '../src/heart.ts'
import type { Intent } from '../src/keymap.ts'
import type { AppState } from '../src/model.ts'
import { PLAIN } from '../src/skin.ts'
import { heldWhole, offersAllow, readKey } from '../src/view/approval.ts'
import { draw } from '../src/view.ts'
import { FarFaces, ON_A_PHONE } from '../src/wire/far-faces.ts'
import type { IntentTargets } from '../src/wire/intents.ts'
import { base, frame } from './screens/scenarios/fixtures.ts'

// A phone's full view allows only what it shows whole: its cards draw Allow
// only where the command fits, its key does what its card offers, and the
// machine asks again whether the whole of it was sent.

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

function phone(state: AppState) {
  const face = new FarFace({ machine: 'the Mac' })
  face.take(farWhole(1, farHeart(state), farFrame(frame()), ownOf(state)).message)
  return { face, drawn: face.draw(size) }
}

const short: Approval = { tool: 'bash', summary: 'npm i stripe@15', id: 'r1' }
const long: Approval = { ...short, summary: LONG }

describe('a card on a phone', () => {
  it('offers Allow beside a command it draws whole, and not beside one it cut', () => {
    for (const [approval, offered] of [
      [short, true],
      [long, false],
    ] as const) {
      const { drawn } = phone(waiting(approval))
      expect(named(drawn, 'approve')).toBe(offered)
      expect(named(drawn, 'deny')).toBe(true)
      expect(drawn?.rows.join('\n').includes('Allow at the machine')).toBe(!offered)
    }
  })

  it('does the same over the agent in front, where a toast shows Deny and Show', () => {
    for (const [approval, offered] of [
      [short, true],
      [long, false],
    ] as const) {
      const { drawn } = phone(waiting(approval, 'checkout/refunds'))
      expect(named(drawn, `toast-allow:${TASK}`)).toBe(offered)
      expect(named(drawn, `toast-deny:${TASK}`)).toBe(true)
      expect(named(drawn, `toast-show:${TASK}`)).toBe(true)
    }
  })

  it('does by key only what it offers', () => {
    const keys = (approval: Approval, key: string) => {
      const { face } = phone(waiting(approval))
      return face.key(key).intents
    }
    expect(keys(short, 'a')).toEqual([{ kind: 'decide', allow: true }])
    expect(keys(long, 'a')).toEqual([])
    expect(keys(long, 'd')).toEqual([{ kind: 'decide', allow: false }])
  })
})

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

describe('what the machine does for a phone', () => {
  /** A phone's intent carried out over a window in this state: what reached the window. */
  function act(state: AppState, intent: Intent): string[] {
    const did: string[] = []
    const targets = {
      decide: (allow: boolean) => did.push(`decide ${allow}`),
      run: (action: string) => did.push(`run ${action}`),
      click: (target: { name?: string }) => did.push(`click ${target.name}`),
      applyPanel: (outcome: { choice?: string }) => did.push(`panel ${outcome.choice ?? 'closed'}`),
    } as unknown as IntentTargets
    const face: AttachedFace = {
      capabilities: ON_A_PHONE,
      get state() {
        return state
      },
      put: () => {},
      as: (fn) => fn(),
      detach: () => {},
    }
    const far = new FarFaces({
      attach: () => face,
      subjects: () => [],
      skin: PLAIN,
      targets: () => targets,
      send: () => {},
      front: () => null,
      watch: () => {},
      screen: () => null,
      scrub: (text) => text,
      known: () => [],
      keys: () => ({ bindings: {} }),
      now: () => 0,
    })
    far.look('phone', { columns: 120, rows: 34, rev: null })
    try {
      far.act('phone', intent, undefined)
    } finally {
      far.stop()
    }
    return did
  }
  const click = (name: string): Intent => ({
    kind: 'click',
    target: { kind: 'action', name },
    button: 'left',
    at: { x: 0, y: 0, cell: 0, clicks: 1 },
  })
  const ALLOWS: Intent[] = [
    { kind: 'decide', allow: true },
    { kind: 'run', action: 'approve' },
    click('approve'),
    { kind: 'run', action: `toast-allow:${TASK}` },
    click(`toast-allow:${TASK}`),
  ]

  it('allows a command it sent whole, by every press there is', () => {
    for (const intent of ALLOWS) expect(act(waiting(short), intent)).toHaveLength(1)
  })

  it('refuses one it did not send, or not all of', () => {
    for (const approval of [null, { ...short, summary: '' }, { ...short, notShown: 1 }]) {
      for (const intent of ALLOWS) {
        expect(() => act(waiting(approval), intent)).toThrow('Not all of it is shown here')
      }
    }
  })

  it('denies whatever it sent', () => {
    for (const intent of [{ kind: 'decide', allow: false } as const, click('deny')]) {
      expect(act(waiting({ ...short, notShown: 1 }), intent)).toHaveLength(1)
    }
  })

  it('lets a second press through, to be told it was answered', () => {
    const state = { ...waiting(null), answered: { [TASK]: 'r1' } } as unknown as AppState
    expect(act(state, { kind: 'decide', allow: true })).toEqual(['decide true'])
  })

  it('opens the card from Search, where a command is one line', () => {
    const intent = {
      kind: 'panel',
      outcome: { panel: { kind: 'search' }, submit: true, choice: `approve:${TASK}` },
    } as unknown as Intent
    expect(act(waiting(short), intent)).toEqual(['panel closed', `run toast-show:${TASK}`])
    const other = {
      kind: 'panel',
      outcome: { panel: { kind: 'search' }, submit: true, choice: `task:${TASK}` },
    } as unknown as Intent
    expect(act(waiting(short), other)).toEqual([`panel task:${TASK}`])
  })
})
