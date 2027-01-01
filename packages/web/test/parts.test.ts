import { performance } from 'node:perf_hooks'
import { describe, expect, it } from 'vitest'
import { PARTS_OF, Parts, wantsParts } from '../src/parts.ts'
import { type Sink, Streams } from '../src/peers.ts'
import type { ChatRow } from '../src/protocol.ts'
import { reach } from './fixtures.ts'
import { projectorFor } from './harness.ts'

// Words as they are written, between beats: what follows what was sent, or a
// row whole — and never to a page that did not ask.

const row = (id: string, words: string, over: Partial<ChatRow> = {}): ChatRow => ({
  id,
  at: '2026-10-08T14:00:00.000Z',
  kind: 'reply',
  from: null,
  text: words === '' ? null : { words, more: false },
  tool: null,
  outcome: null,
  call: null,
  streaming: true,
  ask: null,
  ...over,
})

describe('what to send of the newest lines', () => {
  it('is a new row whole, then only the words that follow', () => {
    const parts = new Parts()
    expect(parts.of([row('a', 'Two ')])).toEqual([{ in: 'chat', id: 'a', row: row('a', 'Two ') }])
    expect(parts.of([row('a', 'Two agents ')])).toEqual([
      { in: 'chat', id: 'a', was: 4, words: 'agents ' },
    ])
    expect(parts.of([row('a', 'Two agents ')])).toEqual([])
  })

  it('is the row whole where its words changed some other way, or it stopped being written', () => {
    const parts = new Parts()
    parts.of([row('a', 'the key is abc ')])
    expect(parts.of([row('a', 'the key is … and ')])).toEqual([
      { in: 'chat', id: 'a', row: row('a', 'the key is … and ') },
    ])
    const done = row('a', 'the key is … and more', { streaming: false })
    expect(parts.of([done])).toEqual([{ in: 'chat', id: 'a', row: done }])
    const tool = row('b', '', { kind: 'tool', tool: 'bash', outcome: 'running', streaming: false })
    parts.of([done, tool])
    expect(parts.of([done, { ...tool, outcome: 'ok' }])).toEqual([
      { in: 'chat', id: 'b', row: { ...tool, outcome: 'ok' } },
    ])
  })

  it('looks at the newest few only, and starts again once nobody was listening', () => {
    const parts = new Parts()
    const rows = Array.from({ length: PARTS_OF + 5 }, (_, at) => row(`r${at}`, 'x'))
    expect(parts.of(rows)).toHaveLength(PARTS_OF)
    expect(parts.of(rows)).toEqual([])
    parts.clear()
    expect(parts.of(rows)).toHaveLength(PARTS_OF)
  })

  it('say what the call being written is about to do after the words it follows, once, and when it is not', () => {
    const parts = new Parts()
    parts.of([row('a', 'adding to ')])
    const whole = row('a', 'adding to it.', { streaming: false })
    expect(parts.of([whole], 'about to plan the work')).toEqual([
      { in: 'chat', id: 'a', row: whole },
      { in: 'writing', said: 'about to plan the work' },
    ])
    expect(parts.of([whole], 'about to plan the work')).toEqual([])
    expect(parts.of([whole])).toEqual([{ in: 'writing', said: null }])
  })

  it('put together give the words, whatever pieces they came in', () => {
    const whole = 'It is the retry loop. **Three** tries, then it gives up.'
    const parts = new Parts()
    let held = ''
    for (let at = 1; at <= whole.length; at += 5) {
      for (const one of parts.of([row('a', whole.slice(0, at))])) {
        if ('row' in one) held = one.row.text?.words ?? ''
        else if ('was' in one) {
          expect(one.was).toBe(held.length)
          held += one.words
        }
      }
    }
    expect(whole.startsWith(held)).toBe(true)
    expect(held.length).toBeGreaterThan(50)
  })

  it('costs little: a 20 KB reply being written, under 3 ms a look', () => {
    const parts = new Parts()
    const text = 'some words '.repeat(1_900)
    const runs = Array.from({ length: 21 }, (_, at) => {
      const rows = [row('a', text.slice(0, 20_000 + at * 40))]
      const began = performance.now()
      parts.of(rows)
      return performance.now() - began
    }).sort((a, b) => a - b)
    expect(runs[10]).toBeLessThan(3)
  })
})

describe('who is sent them', () => {
  const sink = (keeping = true) => {
    const wrote: string[] = []
    const made: Sink = {
      write: (text) => {
        wrote.push(text)
        return keeping
      },
      end: () => {},
    }
    return { wrote, made }
  }
  const open = (streams: Streams, made: Sink, over = {}) => {
    const held = projectorFor(reach())
    return streams.open({
      device: 'phone',
      until: Number.MAX_SAFE_INTEGER,
      cursor: null,
      sink: made,
      snapshot: () => held.snapshot(),
      rev: held.rev,
      now: 1_000,
      ...over,
    })
  }
  const part = { in: 'chat', id: 'a', was: 0, words: 'hi' } as const

  it('is a page that asked, and no other', () => {
    expect(wantsParts('/api/stream?parts=1')).toBe(true)
    expect(wantsParts('/api/stream?parts=2')).toBe(false)
    expect(wantsParts('/api/stream')).toBe(false)
    const streams = new Streams()
    const plain = sink()
    const asked = sink()
    open(streams, plain.made)
    expect(streams.partial).toBe(false)
    open(streams, asked.made, { parts: true })
    expect(streams.partial).toBe(true)
    streams.part([part], 2_000)
    streams.part([], 2_000)
    expect(asked.wrote.join('')).toContain('event: part\ndata: [{"in":"chat"')
    expect(plain.wrote.join('')).not.toContain('event: part')
    // It moves no revision, so a page's place in the stream is not moved by it.
    expect(asked.wrote.at(-1)).not.toContain('id:')
  })

  it('is nobody who is not keeping up, and it never costs them a fresh start', () => {
    const streams = new Streams()
    const slow = sink(false)
    open(streams, slow.made, { parts: true })
    const before = slow.wrote.length
    for (let at = 0; at < 200; at += 1) streams.part([part], 2_000)
    expect(slow.wrote).toHaveLength(before)
    expect(slow.wrote.join('')).not.toContain('event: resync')
  })
})
