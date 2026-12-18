import type { Waiting } from '@tade/core/pure'
import { describe, expect, it } from 'vitest'
import { MACHINE_TONES } from '../src/skin.ts'
import { INBOX_TONES, inboxFace, inboxMood } from '../src/view/inbox-tile.ts'

// The Inbox's tile says by its colour whether anything waits on you: amber
// while nothing does, violet the moment something does.

const item = (key: string, over: Partial<Waiting> = {}): Waiting => ({
  key,
  rev: 'r',
  kind: 'asked',
  group: 'asks',
  owner: 'person',
  project: 'checkout',
  task: 'checkout/x',
  since: 0,
  says: 'which?',
  options: [],
  recommended: null,
  asked: null,
  seen: false,
  ...over,
})
const tades = (key: string) => item(key, { owner: 'orchestrator', group: 'tade' })

describe('how the Inbox stands', () => {
  it('is clear with nothing in it, and with Tade deciding first it is Tade’s, never yours', () => {
    expect(inboxMood([])).toBe('clear')
    expect(inboxMood([tades('a')])).toBe('tade')
  })

  it('is yours as soon as one thing waits on you, new until all of it is seen', () => {
    expect(inboxMood([item('a'), tades('b')])).toBe('new')
    expect(inboxMood([item('a', { seen: true }), item('b')])).toBe('new')
    expect(inboxMood([item('a', { seen: true }), tades('b')])).toBe('seen')
  })

  it('is amber while nothing waits on you and violet while something does', () => {
    expect(INBOX_TONES.clear).toBe(214)
    expect(INBOX_TONES.tade).toBe(214)
    expect(INBOX_TONES.new).toBe(176)
    expect(INBOX_TONES.seen).toBe(133)
    // Never a machine's tone: the Inbox is not read as one more machine.
    for (const tone of Object.values(INBOX_TONES)) expect(MACHINE_TONES).not.toContain(tone)
  })
})

describe('the Inbox’s face', () => {
  it('says all clear with a tick and no edge', () => {
    expect(inboxFace({ waiting: [] })).toEqual({
      mood: 'clear',
      label: '✓',
      tone: 214,
      edge: null,
      line: 'all clear',
    })
  })

  it('shows Tade’s mark on amber with a working edge while only the orchestrator has something', () => {
    expect(inboxFace({ waiting: [tades('a'), tades('b')] })).toEqual({
      mood: 'tade',
      label: '◆',
      tone: 214,
      edge: 'busy',
      line: '2 with Tade',
    })
  })

  it('counts only what waits on you, on violet, and says how much of it is new', () => {
    const face = inboxFace({ waiting: [item('a'), item('b', { seen: true }), tades('c')] })
    expect(face).toEqual({ mood: 'new', label: '2', tone: 176, edge: 'waiting', line: '1 new' })
  })

  it('settles to the deeper violet once all of it is seen, saying whose it is', () => {
    const face = inboxFace({ waiting: [item('a', { seen: true })] })
    expect(face.mood).toBe('seen')
    expect(face.tone).toBe(133)
    expect(face.edge).toBe('waiting')
    expect(face.label).toBe('1')
    expect(face.line).toBe('this machine')
  })

  it('caps the count at two figures so it fits its box', () => {
    const many = Array.from({ length: 120 }, (_, i) => item(`k${i}`))
    expect(inboxFace({ waiting: many }).label).toBe('99')
  })
})
