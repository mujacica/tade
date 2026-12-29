import { noRuntime, type PlanStanding } from '@tade/core'
import { describe, expect, it } from 'vitest'
import type { Frame } from '../src/frame.ts'
import { type AppState, initialState, withProjects, withTasks } from '../src/model.ts'
import { COLOUR } from '../src/skin.ts'
import { draw } from '../src/view.ts'

// What a subscription has left, or an API key rotated into its slot, in the
// row along the bottom.
//
// A bar each for the windows a harness reports — the session and the week —
// drawn the way the context meter draws how much of a context is gone,
// because it is the same kind of figure. What is dangerous here is the same
// thing that is dangerous everywhere a plan is drawn: a share belonging to a
// window that has already started over looks exactly like one that is true.
// The other half of it is room, and what this row is willing to give up to
// keep the controls beside it.

/** The same row without its colour, for comparing positions against columns. */
const plain = (row: string) =>
  row.replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'), '')

const state = (over: Partial<AppState> = {}): AppState => ({
  ...withTasks(withProjects(initialState(), ['checkout', 'search']), [
    { task: 'checkout/refunds', state: 'working', lane: 'checkout/refunds/agent' },
  ]),
  ...over,
})

const frame = (over: Partial<{ width: number; height: number; screen: string }> = {}) => ({
  width: 80,
  height: 24,
  screen: '',
  ...over,
})

describe('what a subscription has left, in the strip', () => {
  const NOW = 1_800_000_000_000
  const HOUR = 3_600_000
  const spending = {
    tokens: 1_500,
    usd: 0.351,
    hasCost: true,
    priced: 'exact' as const,
    byTask: {},
    runtime: { ...noRuntime(), ms: 80 * 60_000, runs: 2, running: true },
  }
  const standing = (over: Partial<PlanStanding> = {}): PlanStanding => ({
    harness: 'durable',
    account: null,
    pays: 'plan',
    at: NOW - 60_000,
    cannotTell: null,
    windows: [
      { label: '5h', used: 78.4, resetsAt: NOW + 2 * HOUR },
      { label: '7d', used: 21, resetsAt: NOW + 40 * HOUR },
    ],
    ...over,
  })
  const strip = (over: Partial<Frame> = {}, appState: Partial<AppState> = {}) =>
    draw(
      { ...state(), ...appState },
      {
        ...frame({ width: 150 }),
        skin: COLOUR,
        now: NOW,
        // The model and how hard it thinks are in this row too, and half of
        // what a plan says here is decided by what it is willing to give up
        // to keep them.
        orchestratorModel: 'claude-opus-5',
        orchestratorThinking: 'high',
        spend: spending,
        plan: [standing()],
        ...over,
      },
    )
  const foot = (drawn: { rows: string[] }) => drawn.rows[drawn.rows.length - 1] ?? ''
  /** What a link looks like: underlined right up to the words. */
  const linked = (row: string, text: string) =>
    new RegExp(`${String.fromCharCode(27)}\\[4m${text.replace(/[$.%]/g, '\\$&')}`).test(row)

  it('draws a bar for each window, the way the context meter draws one', () => {
    const text = plain(foot(strip()))
    // Six cells of it, filled to the share and hollow for the rest — the
    // context meter's own width, because it is the same kind of figure.
    expect(text).toContain('5h █████░ 78%')
    expect(text).toContain('7d █░░░░░ 21%')
    // Its own figure, in front of the money and never folded into it.
    expect(text.indexOf('5h')).toBeLessThan(text.indexOf('$0.35'))
  })

  it('says when each comes back, where there is room for it', () => {
    const text = plain(foot(strip({ width: 180 })))
    // `2h 0m` and never `2h`: it counts down every minute, and keeps its shape.
    expect(text).toContain('78% ↻ 2h 0m')
    expect(text).toContain('21% ↻ 1d 16h')
  })

  it('draws every figure at its own width, with no blanks kept in front of it', () => {
    // Columns held for the widest each figure gets in a week were blanks
    // against the rule before it on every ordinary day: `│   2h 5m │`.
    const row = plain(
      foot(
        strip(
          {
            width: 180,
            spend: {
              ...spending,
              usd: 4.2,
              tokens: 12_000,
              runtime: { ...spending.runtime, ms: 5 * 60_000 },
            },
            plan: [standing({ windows: [{ label: '5h', used: 9, resetsAt: NOW + 5 * 60_000 }] })],
          },
          { hover: null },
        ),
      ),
    )
    expect(row).toMatch(/ 9% ↻ 5m │ 12k tok │ 5m │ \$4\.20 billed ▾ $/)
  })

  it('says the session first and the longer window after it', () => {
    const text = plain(foot(strip()))
    expect(text.indexOf('5h')).toBeLessThan(text.indexOf('7d'))
  })

  it('leaves out a window that has already started over', () => {
    // `planStandings` is what drops it; the strip may only draw what is left,
    // and a share belonging to a window that is gone looks exactly like one
    // that is true.
    const text = plain(
      foot(
        strip({ plan: [standing({ windows: [{ label: '7d', used: 21, resetsAt: NOW + HOUR }] })] }),
      ),
    )
    expect(text).not.toContain('5h')
    expect(text).toContain('7d █░░░░░ 21%')
  })

  it('says a window that started over since the reading as reset, and never its old share', () => {
    // The shape `planStandings` hands it for a reading whose session has gone by.
    const text = plain(
      foot(
        strip({
          width: 180,
          plan: [
            standing({
              windows: [{ label: '7d', used: 21, resetsAt: NOW + 40 * HOUR }],
              reset: [{ label: '5h', resetAt: NOW - HOUR }],
            }),
          ],
        }),
      ),
    )
    expect(text).toContain('7d █░░░░░ 21% ↻ 1d 16h · 5h reset')
    expect(text).not.toContain('78%')
  })

  it('marks a remembered reading as at least what it said, and says how long ago', () => {
    const text = plain(
      foot(strip({ width: 180, plan: [standing({ remembered: true, at: NOW - 3 * HOUR })] })),
    )
    expect(text).toContain('5h █████░ ≥78% ↻ 2h 0m · 7d █░░░░░ ≥21% ↻ 1d 16h · 3h ago')
    // A reading a harness holds now is drawn as it always was: no mark, no age.
    const held = plain(foot(strip({ width: 180 })))
    expect(held).toContain('78% ↻ 2h 0m · 7d')
    expect(held).not.toContain('≥')
    expect(held).not.toContain(' ago')
  })

  it('opens the same overview as the money beside it, and lights with it', () => {
    const pointed = strip({}, { hover: { kind: 'action', name: 'spend' } })
    const row = foot(pointed)
    expect(linked(row, '5h')).toBe(true)
    const hit = pointed.hits.find(
      (one) => one.target.kind === 'action' && one.target.name === 'spend',
    )
    expect(hit).toBeDefined()
  })

  it('is clickable along the bar itself, not only beside it', () => {
    const drawn = strip()
    const row = plain(foot(drawn))
    const at = row.indexOf('█')
    expect(at).toBeGreaterThan(0)
    const hits = drawn.hits.filter(
      (one) =>
        one.row === drawn.rows.length - 1 &&
        one.from <= at &&
        one.to >= at &&
        one.target.kind === 'action' &&
        one.target.name === 'spend',
    )
    expect(hits.length).toBeGreaterThan(0)
  })

  it('says nothing at all when no harness has said', () => {
    const quiet = plain(
      foot(strip({ plan: [standing({ windows: [], at: null, cannotTell: 'has not said yet' })] })),
    )
    expect(quiet).not.toContain('5h')
    // The reason belongs on the page that has room for a sentence, not here.
    expect(quiet).not.toContain('has not said')
  })

  const key: NonNullable<Frame['apiKeys']>[number] = {
    id: 'openrouter',
    provider: 'OpenRouter',
    label: 'OpenRouter key from OPENROUTER_API_KEY',
    tokens: '100 tok',
    today: '~$1.24',
    week: '$3.80',
    reported: '$12.50',
    creditRemaining: '$46.00',
    limit: '$50.00',
    limitRemaining: '$20.00',
    problem: null,
  }

  /** Two sign-ins that can say, a third whose window started over, and a fourth nobody read. */
  const four = [
    standing(),
    standing({
      account: 'work',
      windows: [{ label: '5h', used: 91, resetsAt: NOW + HOUR }],
    }),
    // Its window started over since it last said, so `planStandings` has
    // nothing true left to draw and it is not one of the ones to move between.
    standing({
      account: 'reviews',
      windows: [],
      cannotTell: 'started over',
    }),
    standing({
      account: 'keyed',
      pays: 'per-token',
      windows: [],
      at: null,
      cannotTell: 'prices every turn instead',
    }),
  ]

  it('draws the selected key where the plan windows were', () => {
    const chosen = strip({ plan: four, apiKeys: [key] }, { planShown: { apiKey: 'openrouter' } })
    const row = plain(foot(chosen))
    expect(row).toContain('OpenRouter ⇄ ~$1.24 today · $3.80 7d')
    expect(row).not.toContain('5h')
    expect(
      chosen.hits.some((hit) => hit.target.kind === 'action' && hit.target.name === 'plan-next'),
    ).toBe(true)
    expect(
      chosen.hits.some((hit) => hit.target.kind === 'action' && hit.target.name === 'spend'),
    ).toBe(true)
  })

  it('names whose plan it is only when more than one account has one', () => {
    expect(plain(foot(strip()))).not.toContain('durable 5h')
    const two = plain(foot(strip({ plan: four })))
    // The fullest is the one that stops somebody working, and it is named.
    expect(two).toContain('@work ⇄ 5h █████░ 91%')
    // One account's windows, never the fullest of each: the 7d beside it is
    // the one that account named, and @work named none.
    expect(two).not.toContain('7d')
  })

  it('offers no way to move between accounts when only one reports anything', () => {
    // A control that moves between a single thing is a control that lies about
    // there being somewhere to go, so there is none — and nothing to press.
    const one = strip({
      plan: [standing(), standing({ account: 'keyed', windows: [], at: null })],
    })
    expect(plain(foot(one))).not.toContain('⇄')
    expect(
      one.hits.some((hit) => hit.target.kind === 'action' && hit.target.name === 'plan-next'),
    ).toBe(false)
  })

  it('moves to the sign-in somebody chose, and keeps it while it can still say', () => {
    const chosen = strip({ plan: four }, { planShown: { harness: 'durable', account: null } })
    const row = plain(foot(chosen))
    // Not the tightest any more: 91% is somebody else's, and a person who went
    // to look at this one did not ask to be moved back.
    expect(row).toContain('default ⇄ 5h █████░ 78%')
    expect(row).not.toContain('91%')
  })

  it('goes back to the tightest when the sign-in somebody chose has nothing true to say', () => {
    // Its every window has started over. A stale share is the one thing worse
    // than somebody else's figure, so the choice heals rather than pins.
    const gone = plain(
      foot(strip({ plan: four }, { planShown: { harness: 'durable', account: 'reviews' } })),
    )
    expect(gone).toContain('@work ⇄ 5h █████░ 91%')
    expect(gone).not.toContain('reviews')
  })

  it('makes the name the thing you press, and lights it on its own', () => {
    const pointed = strip({ plan: four }, { hover: { kind: 'action', name: 'plan-next' } })
    expect(linked(foot(pointed), '@work')).toBe(true)
    const hit = pointed.hits.find(
      (one) => one.target.kind === 'action' && one.target.name === 'plan-next',
    )
    expect(hit).toBeDefined()
    // And the bars beside it still open the page that says the rest.
    expect(
      pointed.hits.some((one) => one.target.kind === 'action' && one.target.name === 'spend'),
    ).toBe(true)
  })

  it('gives up its trimmings before the controls beside it', () => {
    // At the width the window is drawn at, the model and how hard it thinks
    // are said nowhere else; when each window comes back, and the window that
    // is not the tightest, are both on the page this opens.
    //
    // The widths in this file and the ones below went up by 14 when the
    // anti-sleep hold arrived beside the sound, and came down again when the
    // sound and the talk key went with voice. What is held here is the *order* things are
    // given up in and never the number: a control is kept over a figure,
    // because what is cut from the drawing is not cut from the program and
    // every figure here is one click away on the page this opens.
    //
    // Drawn with the rail up (the Inbox open), so the window's own buttons are
    // at its foot and not along this row: from `RAIL.always` columns that is
    // every window, and the step held here is at a width under it.
    const narrow = plain(foot(strip({ width: 84 }, { side: 'decisions' })))
    expect(narrow).toContain('claude-opus-5 ▾')
    expect(narrow).toContain('high ▾')
    expect(narrow).toContain('5h █████░ 78%')
    expect(narrow).not.toContain('↻')
    expect(narrow).not.toContain('7d')
  })

  it('is the last figure it gives up as the window narrows', () => {
    const narrow = plain(foot(strip({ width: 94 })))
    expect(narrow).not.toContain('tok')
    expect(narrow).not.toContain('7d')
    // The bar goes before the share does: a percent with no bar is still the
    // figure, and the page it opens says the rest.
    expect(narrow).toContain('5h █████░ 78%')
    expect(narrow).toContain('$0.35')
  })

  it('gives up the bar before the share, and the share last of all', () => {
    expect(plain(foot(strip({ width: 72 })))).toContain('5h 78%')
    const tiny = plain(foot(strip({ width: 64 })))
    expect(tiny).not.toContain('5h')
    expect(tiny).toContain('$0.35')
  })
})
