import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { agentItems } from '../src/assets/next/agent-items.js'
import { tooltipsOn } from '../src/assets/next/make.js'
import { itemsOf, timesLater } from '../src/assets/next/talk-items.js'
import { messagesOf } from '../src/assets/next/threads.js'
import {
  agoSaid,
  callTook,
  exactSaid,
  STRETCH_MS,
  spanSaid,
  stretchStarts,
  timeShown,
} from '../src/assets/next/times.js'
import { ChatRowSchema } from '../src/protocol.ts'
import { chatRows } from '../src/snapshot.ts'

// When each line on the Desk was said, and how long what took time took: one
// `4m ago` per stretch, a duration only where it took time, and every line's
// whole moment a hover, a focus or a held touch away. Vitest runs in UTC.

const T0 = Date.parse('2026-12-30T14:01:00.000Z')
const S = 1_000
const iso = (ms: number) => new Date(ms).toISOString()

describe('the words', () => {
  it('says how long ago on the line, and the clock once it is older than half a day', () => {
    expect(agoSaid(iso(T0), T0 + 20 * S)).toBe('just now')
    expect(agoSaid(iso(T0), T0 + 4 * 60 * S)).toBe('4m ago')
    expect(agoSaid(iso(T0), T0 + 3 * 3_600 * S)).toBe('3h ago')
    expect(agoSaid(iso(T0 - 86_400 * S), T0 + 13 * 3_600 * S)).toBe('Tue 14:01')
    expect(agoSaid(iso(T0 - 20 * 86_400 * S), T0)).toBe('10 Dec')
    expect(agoSaid('not a moment', T0)).toBe('')
  })

  it('says the whole moment, with the span a call took and the year only where it is not this one', () => {
    expect(exactSaid(iso(T0), T0)).toBe('14:01:00 · Wed 30 Dec')
    expect(exactSaid(iso(T0), T0, iso(T0 + 252 * S))).toBe('14:01:00 → 14:05:12 · Wed 30 Dec')
    expect(exactSaid(iso(T0), T0 + 400 * 86_400 * S)).toBe('14:01:00 · Wed 30 Dec 2026')
  })

  it('says a span only where it took a second or more, and a call counts up while it runs', () => {
    expect(spanSaid(252 * S)).toBe('4m 12s')
    expect(spanSaid(400)).toBe('')
    expect(spanSaid(undefined)).toBe('')
    expect(callTook(iso(T0), iso(T0 + 252 * S), false, 0)).toBe('4m 12s')
    expect(callTook(iso(T0), undefined, true, T0 + 75 * S)).toBe('1m 15s')
    // An end never seen here is no duration — never `0s`.
    expect(callTook(iso(T0), undefined, false, T0 + 75 * S)).toBe('')
  })

  it('begins a stretch at what you said, after five minutes of quiet, and where the voice changes', () => {
    const lines = [
      { at: iso(T0), who: 'you' },
      { at: iso(T0 + S), who: 'tade' },
      { at: iso(T0 + 2 * S), who: 'tade' },
      { at: iso(T0 + 2 * S + STRETCH_MS), who: 'tade' },
      { at: iso(T0 + 3 * S + STRETCH_MS), who: 'agent' },
    ]
    const starts = stretchStarts(
      lines,
      (one) => one.who,
      (one) => one.who === 'you',
    )
    expect([...starts]).toEqual([0, 3, 4])
  })
})

describe('the conversation with Tade', () => {
  const line = (id: string, at: number, kind: string, more = {}) => ({
    id,
    at: iso(at),
    kind,
    from: kind === 'asked' ? 'you' : null,
    text: { words: id, more: false },
    tool: kind === 'tool' ? 'checks_run' : null,
    outcome: kind === 'tool' ? 'ok' : null,
    call: null,
    streaming: false,
    ask: null,
    ...more,
  })

  it('draws no time until its words are read, then stamps the first line of each stretch', async () => {
    const lines = [
      line('ask', T0, 'asked'),
      line('call', T0 + 3 * S, 'tool'),
      line('answer', T0 + 300 * S, 'reply'),
      line('news', T0 + 301 * S, 'tade'),
    ]
    // Read after the first paint: until then nothing is stamped, and the conversation still draws.
    expect(itemsOf(lines).some((one) => one.stamp)).toBe(false)
    await timesLater(() => {})
    const items = itemsOf(lines)
    expect(items.map((one) => [one.key, one.stamp])).toEqual([
      ['ask', true],
      ['call', false],
      ['answer', false],
      ['news', true],
    ])
  })

  it('carries when a call answered and how long the turn took, and older rows still parse without', () => {
    const [call, answer] = chatRows([
      {
        id: 'a',
        at: T0,
        kind: 'tool',
        from: '',
        text: '',
        tool: 'checks_run',
        outcome: 'ok',
        call: null,
        streaming: false,
        done: T0 + 252 * S,
      },
      {
        id: 'b',
        at: T0 + 300 * S,
        kind: 'reply',
        from: '',
        text: 'Opened PR #104',
        tool: '',
        outcome: '',
        call: null,
        streaming: false,
        turn: 663 * S,
      },
    ])
    expect(call?.done).toBe(iso(T0 + 252 * S))
    expect(answer?.turn).toBe(663 * S)
    expect(() => ChatRowSchema.parse(call)).not.toThrow()
    const { done: _done, ...older } = call as Record<string, unknown>
    expect(() => ChatRowSchema.parse(older)).not.toThrow()
  })
})

describe('an agent’s work', () => {
  const text = (words: string) => ({ words, more: 0, text: 0 })
  const event = (n: number, at: number, kind: string, more = {}) => ({
    n,
    at: iso(at),
    taken: 0,
    kind,
    ...more,
  })

  it('keeps when each step answered, and writes the turn’s length on its last item', () => {
    const { items } = agentItems([
      event(1, T0, 'turn', { state: 'started', text: null }),
      event(2, T0, 'sent', { text: text('ship it'), images: [] }),
      event(3, T0 + S, 'call', { call: 'c1', tool: 'bash', brief: 'pnpm test', input: text('') }),
      event(4, T0 + 61 * S, 'result', { call: 'c1', ok: true, text: text('green') }),
      event(5, T0 + 62 * S, 'reply', { message: null, text: text('Done.'), part: null }),
      event(6, T0 + 70 * S, 'turn', { state: 'done', text: null }),
    ])
    const calls = items.find((one: { kind: string }) => one.kind === 'calls')
    expect(calls?.calls?.[0]?.done).toBe(iso(T0 + 61 * S))
    expect(items.at(-1)?.kind).toBe('reply')
    expect(items.at(-1)?.turn).toBe(70 * S)
    expect(items.map((one: { stamp?: boolean }) => one.stamp)).toEqual([true, false, false])
  })

  it('writes no length for a turn whose start is not here, nor for one that was stopped', () => {
    const { items } = agentItems([
      event(1, T0, 'reply', { message: null, text: text('Picking up.'), part: null }),
      event(2, T0 + 9 * S, 'turn', { state: 'done', text: null }),
      event(3, T0 + 10 * S, 'turn', { state: 'started', text: null }),
      event(4, T0 + 11 * S, 'reply', { message: null, text: text('Again.'), part: null }),
      event(5, T0 + 99 * S, 'turn', { state: 'stopped', text: null }),
    ])
    expect(items.every((one: { turn?: number }) => one.turn === undefined)).toBe(true)
  })
})

describe('a thread', () => {
  it('says how long a wait on CI was, and gives each message its whole moment', () => {
    const [message] = messagesOf(
      {
        thread: { kind: 'task', task: 'tade/ship' },
        lines: [
          {
            seq: 1,
            at: iso(T0),
            by: 'tade',
            kind: 'notice',
            says: 'CI passed',
            waited: 400 * S,
          },
        ],
      },
      null,
      T0,
    )
    expect(message?.words[0]?.says).toBe('CI passed · waited 6m 40s')
    expect(message?.exact).toBe('14:01:00 · Wed 30 Dec')
  })
})

describe('a time says its whole moment', () => {
  let doc: StillDocument
  let off: (() => void) | null = null

  beforeEach(() => {
    vi.useFakeTimers()
    doc = new StillDocument()
    doc.wide = 320
    doc.tall = 640
    vi.stubGlobal('document', doc)
    vi.stubGlobal('innerWidth', 320)
    vi.stubGlobal('innerHeight', 640)
    vi.stubGlobal('addEventListener', () => {})
    vi.stubGlobal('removeEventListener', () => {})
    vi.stubGlobal('getComputedStyle', undefined)
    off = tooltipsOn(doc)
  })

  afterEach(() => {
    off?.()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const fire = (type: string, target: StillElement, over: object = {}) =>
    doc.dispatchEvent(Object.assign(new StillEvent(type), { target }, over))
  const tip = () => doc.querySelector('.tade-tooltip')
  const aTime = (said: string) => {
    const node = timeShown(doc.createElement('time'), iso(T0), said, '14:01:00 · Wed 30 Dec')
    doc.body.append(node)
    return node as StillElement
  }

  it('on a hover and on a held pen, never under a finger, and is reached by the keyboard', () => {
    const node = aTime('4m ago')
    expect(node.getAttribute('datetime')).toBe(iso(T0))
    expect(node.getAttribute('tabindex')).toBe('0')
    fire('pointerover', node, { pointerType: 'mouse' })
    vi.advanceTimersByTime(400)
    expect(tip()?.textContent).toBe('14:01:00 · Wed 30 Dec')
    fire('pointerout', node, { relatedTarget: doc.body })
    expect(tip()).toBeNull()
    const held = { isPrimary: true, button: 0, pointerId: 7 }
    fire('pointerdown', node, { pointerType: 'touch', ...held })
    vi.advanceTimersByTime(1_000)
    expect(tip()).toBeNull()
    fire('pointerup', node, { pointerType: 'touch', ...held })
    fire('pointerdown', node, { pointerType: 'pen', ...held })
    vi.advanceTimersByTime(1_000)
    expect(tip()?.textContent).toBe('14:01:00 · Wed 30 Dec')
  })

  it('says nothing for a line that draws no time of its own', () => {
    const node = aTime('')
    expect(node.hidden).toBe(true)
    // Not a stop for the keyboard either: only a time that is drawn is one.
    expect(node.getAttribute('tabindex')).toBeNull()
    fire('pointerover', node, { pointerType: 'mouse' })
    vi.advanceTimersByTime(400)
    expect(tip()).toBeNull()
  })
})
