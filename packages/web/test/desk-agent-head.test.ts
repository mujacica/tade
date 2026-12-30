import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument, type StillElement } from '../scripts/still-dom.ts'
import {
  accountSaid,
  bannerOf,
  footOf,
  headOf,
  modelSaid,
  runsOf,
  statusOf,
} from '../src/assets/next/agent-head.js'

// What the window says over and under an agent's lane, said on the page from
// the row's `vitals`: the same words, from the same figures (`view/main.ts`'s
// header and the rule under it, the lane's `draw.ts` banner, live line and
// status line).

const NOW = Date.parse('2026-12-19T09:00:00.000Z')
const iso = (ms: number) => new Date(ms).toISOString()

const task = (vitals: object | undefined, over: object = {}) => ({
  id: 'tade/empty-state-animated-tade-mark',
  project: 'tade',
  workspace: 'checkout',
  branch: 'main',
  model: 'claude-opus-5-5',
  ...(vitals === undefined ? {} : { vitals }),
  ...over,
})

const VITALS = {
  model: 'anthropic/claude-opus-5-5',
  thinking: 'high',
  context: { tokens: 124_000, percent: 62 },
  account: { label: '@personal', left: { percent: 56, window: '7d', atMost: false, ago: null } },
  worked: { ms: 874_000, unknown: false, since: iso(NOW - 36_000) },
  tokens: { input: 4_000_000, output: 78_000 },
}

describe('an agent, as the window says it', () => {
  it('names its model as the header does', () => {
    expect(modelSaid('anthropic/claude-opus-5-5')).toBe('opus-5-5')
    expect(modelSaid('gpt-5')).toBe('gpt-5')
    expect(modelSaid(null)).toBe('')
  })

  it('opens its conversation with the lane’s banner, and no path', () => {
    expect(bannerOf(task(VITALS))).toEqual({
      says: 'agent',
      task: 'tade/empty-state-animated-tade-mark',
      runs: 'opus-5-5 · high · @personal',
      where: 'tade · its checkout on main',
    })
    const own = bannerOf(task(undefined, { workspace: 'worktree', branch: 'tade/x' }))
    expect(own?.runs).toBe('opus-5-5')
    expect(own?.where).toBe('tade · a worktree of its own on tade/x')
  })

  it('says its model, thinking, context and sign-in as its header and rule do', () => {
    expect(headOf(task(VITALS))).toEqual({
      model: 'opus-5-5',
      thinking: 'high',
      context: { percent: 62, said: 'ctx 62%', tone: 'need', tokens: '124k' },
      account: '@personal · 56% of 7d left',
    })
    // Nothing said is not nought: no meter, and its default model by name.
    expect(headOf(task(undefined, { model: null }))).toEqual({
      model: 'its default model',
      thinking: null,
      context: null,
      account: '',
    })
    expect(
      accountSaid({
        label: '@work',
        left: { percent: 10, window: '5h', atMost: true, ago: 3_600_000 },
      }),
    ).toBe('@work · ≤10% of 5h left · 1h ago')
  })

  it('says what it is doing, for how long, and how long its turn has gone, as its live line does', () => {
    expect(statusOf(task(VITALS), 'Thinking', NOW - 36_000, NOW)).toEqual({
      what: 'Thinking · 36s',
      right: 'turn 36s',
    })
    const long = { ...VITALS, worked: { ...VITALS.worked, since: iso(NOW - 910_000) } }
    expect(statusOf(task(long), 'Thinking', NOW - 36_000, NOW).right).toBe('turn 15m 10s')
  })

  it('says under its box how long it has worked and its tokens, as its status line does', () => {
    // 14m 34s of turns that ended, and 36s of the one under way.
    expect(footOf(task(VITALS), NOW)).toBe('worked 15m 10s · ↑ 4.0M ↓ 78k tokens')
    const floor = { ...VITALS, worked: { ms: 60_000, unknown: true, since: null }, tokens: null }
    expect(footOf(task(floor), NOW)).toBe('worked ≥1m 0s')
    expect(footOf(task(undefined), NOW)).toBe('')
  })
})

describe('its model and thinking in its box', () => {
  const was = Reflect.get(globalThis, 'document')
  beforeEach(() => {
    const doc = new StillDocument()
    Object.defineProperty(globalThis, 'document', {
      value: doc,
      configurable: true,
      writable: true,
    })
  })
  afterEach(() => {
    Object.defineProperty(globalThis, 'document', {
      value: was,
      configurable: true,
      writable: true,
    })
  })

  it('are presses onto its lists beside the head’s, where it offers each', () => {
    const opened: string[] = []
    const runs = runsOf({
      model: () => opened.push('model'),
      thinking: () => opened.push('thinking'),
    })
    const [model, thinking] = runs.box as StillElement[]
    const can = [{ verb: 'model' }, { verb: 'thinking' }]
    runs.update(task(VITALS, { can }))
    expect(model?.textContent).toBe('opus-5-5 ▾')
    expect(thinking?.textContent).toBe('high ▾')
    expect(model?.hidden).toBe(false)
    model?.click()
    thinking?.click()
    expect(opened).toEqual(['model', 'thinking'])
    // Not offered: said, never pressed.
    runs.update(task(VITALS, { can: [] }))
    expect(model?.disabled).toBe(true)
    // No agent: nothing in the box.
    runs.update(null)
    expect(model?.hidden).toBe(true)
  })
})
