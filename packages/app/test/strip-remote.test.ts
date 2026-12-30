import { noRuntime } from '@tade/core'
import { describe, expect, it } from 'vitest'
import type { Frame } from '../src/frame.ts'
import type { Hit } from '../src/hits.ts'
import { type AppState, initialState, withProjects, withTasks } from '../src/model.ts'
import { COLOUR } from '../src/skin.ts'
import { draw } from '../src/view.ts'

// The away view, in the strip at the foot.
//
// What is held here is that the chip says what is *listening* and not what the
// config wishes — whether this machine can be reached from the person's phone
// now — that it is drawn
// at its own width with nothing kept after it, and that it costs the strip
// nothing it would rather have kept: `away off` is the default, so it is the
// first thing given up, while an away view that is up outlasts the figures.

/** The same row without its colour, so a label can be looked for in it. */
const plain = (row: string) =>
  row.replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'), '')

const state = () =>
  withTasks(withProjects(initialState(), ['checkout']), [
    { task: 'checkout/refunds', state: 'working', lane: 'checkout/refunds/agent' },
  ])

const spending = {
  tokens: 1_900_000,
  usd: 1.4,
  hasCost: true,
  byTask: {},
  runtime: { ...noRuntime(), ms: 125 * 60_000, runs: 2, running: false },
}

/** The jev line as the extension now says it: read over flagged, then the money. */
const JEV = { extension: 'jev', text: 'jev 173/315 $0.47', tone: 'quiet', viewable: true } as const

const drawn = (width: number, remote: Frame['remote'], skin = false, on: AppState = state()) =>
  draw(on, {
    width,
    height: 24,
    screen: '',
    orchestratorModel: 'claude-opus-5',
    orchestratorThinking: 'high',
    spend: spending,
    statuses: [JEV],
    ...(remote ? { remote } : {}),
    ...(skin ? { skin: COLOUR } : {}),
  })

const foot = (one: { rows: string[] }) => plain(one.rows[one.rows.length - 1] ?? '')

/** The columns of the strip's last row that press `name`. */
const pressing = (one: { rows: string[]; hits: Hit[] }, name: string) =>
  one.hits.filter(
    (hit) =>
      hit.row === one.rows.length - 1 && hit.target.kind === 'action' && hit.target.name === name,
  )

const OFF = { on: false, devices: 0 }

describe('the away view, in the strip', () => {
  it('says away off while nothing listens, and opens the switch in Settings', () => {
    const one = drawn(160, OFF)
    expect(foot(one)).toContain('away off')
    expect(pressing(one, 'away-settings').length).toBeGreaterThan(0)
    expect(pressing(one, '/away')).toEqual([])
  })

  it('says away on while it listens, whoever is reading, and opens the pairing panel', () => {
    const one = drawn(160, { on: true, devices: 2 })
    expect(foot(one)).toContain('away on')
    expect(foot(one)).not.toContain('away off')
    expect(pressing(one, '/away').length).toBeGreaterThan(0)
    expect(pressing(one, 'away-settings')).toEqual([])
    // Nobody reading is still listening: a page open is the panel's to list.
    expect(foot(drawn(160, { on: true, devices: 0 }))).toContain('away on')
  })

  it('is green while anything is up and the grey of a quiet status while nothing is', () => {
    const row = (one: { rows: string[] }) => one.rows[one.rows.length - 1] ?? ''
    expect(row(drawn(160, { on: true, devices: 2 }, true))).toContain(COLOUR.done('away on'))
    expect(row(drawn(160, OFF, true))).toContain(COLOUR.hint('away off'))
  })

  it('is drawn at its own width, with nothing kept after its word', () => {
    const said: Array<[Frame['remote'], string]> = [
      [OFF, 'away off'],
      [{ on: true, devices: 0 }, 'away on'],
      [{ on: true, devices: 12 }, 'away on'],
    ]
    for (const [remote, words] of said) {
      // The left group says the away view before what extensions keep (785e32805's two groups).
      expect(foot(drawn(160, remote))).toContain(` ${words} │ jev 173/315 $0.47`)
    }
  })

  it('draws no chip in a frame nothing looked for it in', () => {
    // Off is a claim about the listener, and a frame with no answer has not made one.
    expect(foot(drawn(160, undefined))).not.toContain('away')
  })

  it('gives up away off before any figure, and keeps an away view that is up past them', () => {
    const TOKENS = '1.9M tok'
    const widths = Array.from({ length: 101 }, (_, at) => 60 + at)
    // With the rail up, so the window's own buttons are at its foot and the
    // row is the strip's alone, as it is from `RAIL.always` columns anyway.
    const railed = { ...state(), side: 'decisions' as const }
    const off = widths.map((width) => foot(drawn(width, OFF, false, railed)))
    const on = widths.map((width) => foot(drawn(width, { on: true, devices: 1 }, false, railed)))
    // Off: wherever the chip is drawn, every figure is too.
    for (const row of off) if (row.includes('away off')) expect(row).toContain(TOKENS)
    expect(off.some((row) => row.includes(TOKENS) && !row.includes('away off'))).toBe(true)
    // On: wherever the tokens are drawn the chip is, and it holds on after them.
    for (const row of on) if (row.includes(TOKENS)) expect(row).toContain('away on')
    expect(on.some((row) => row.includes('away on') && !row.includes(TOKENS))).toBe(true)
  })
})
