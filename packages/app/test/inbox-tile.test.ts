import type { Waiting } from '@tade/core/pure'
import { describe, expect, it } from 'vitest'
import { MACHINE_TONES } from '../src/skin.ts'
import {
  INBOX_TONES,
  inboxFace,
  inboxLine,
  inboxMood,
  PULSE_TONES,
} from '../src/view/inbox-tile.ts'
import { inboxRing } from '../src/wire/notify.ts'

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
      dim: false,
    })
  })

  it('shows Tade’s mark on amber with a working edge while only the orchestrator has something', () => {
    expect(inboxFace({ waiting: [tades('a'), tades('b')] })).toEqual({
      mood: 'tade',
      label: '◆',
      tone: 214,
      edge: 'busy',
      dim: false,
    })
  })

  it('counts only what waits on you, on violet', () => {
    const face = inboxFace({ waiting: [item('a'), item('b', { seen: true }), tades('c')] })
    expect(face).toEqual({
      mood: 'new',
      label: '2',
      tone: 176,
      edge: 'waiting',
      dim: false,
    })
  })

  it('settles to the deeper violet once all of it is seen', () => {
    const face = inboxFace({ waiting: [item('a', { seen: true })] })
    expect(face.mood).toBe('seen')
    expect(face.tone).toBe(133)
    expect(face.edge).toBe('waiting')
    expect(face.label).toBe('1')
  })

  it('caps the count at two figures so it fits its box', () => {
    const many = Array.from({ length: 120 }, (_, i) => item(`k${i}`))
    expect(inboxFace({ waiting: many }).label).toBe('99')
  })
})

describe('the line under the Inbox', () => {
  const said = (waiting: Waiting[], room = 30) =>
    inboxLine({ waiting }, room)
      .parts.map((one) => one.text)
      .join(inboxLine({ waiting }, room).sep)

  it('says what is in it by kind, or clear', () => {
    expect(said([])).toBe('clear')
    expect(said([item('a'), item('b'), item('c', { kind: 'document', group: 'decide' })])).toBe(
      '2 questions · 1 document',
    )
    expect(said([tades('a')])).toBe('1 with Tade')
  })

  it('shortens its words before it says less, and then says how many need you', () => {
    const doc = item('c', { kind: 'document', group: 'decide' })
    // The rail at its widest has 19 columns for it.
    expect(said([item('a'), item('b'), doc], 19)).toBe('2 questions · 1 doc')
    expect(said([item('a'), item('b'), doc], 16)).toBe('2 ask · 1 doc')
    expect(said([item('a'), item('b'), doc], 11)).toBe('3 need you')
  })
})

describe('the Inbox’s pulse', () => {
  it('lifts to the pale violet as something arrives, and steps down on its dim half', () => {
    const waiting = [item('a')]
    const bright = inboxFace({ waiting, inboxPulse: { kind: 'arrival', bright: true } })
    expect(bright).toMatchObject({ tone: PULSE_TONES.arrival.bright, dim: false })
    const dim = inboxFace({ waiting, inboxPulse: { kind: 'arrival', bright: false } })
    expect(dim).toMatchObject({ tone: PULSE_TONES.arrival.dim, dim: true })
  })

  it('reminds more softly than it arrives', () => {
    const face = inboxFace({ waiting: [item('a')], inboxPulse: { kind: 'reminder', bright: true } })
    expect(face.tone).toBe(INBOX_TONES.new)
    expect(PULSE_TONES.reminder.bright).toBeLessThan(PULSE_TONES.arrival.bright)
  })

  it('never pulses what you have seen all of, or what is Tade’s', () => {
    const pulse = { kind: 'arrival', bright: true } as const
    expect(inboxFace({ waiting: [item('a', { seen: true })], inboxPulse: pulse }).tone).toBe(133)
    expect(inboxFace({ waiting: [tades('a')], inboxPulse: pulse }).tone).toBe(214)
  })

  it('is never a machine’s tone', () => {
    for (const tones of Object.values(PULSE_TONES))
      for (const tone of [tones.bright, tones.dim]) expect(MACHINE_TONES).not.toContain(tone)
  })
})

describe('what an arrival rings', () => {
  it('is nothing while you are in front of the window, or for nothing', () => {
    expect(inboxRing([item('a')], { away: false, notifies: true })).toEqual([])
    expect(inboxRing([], { away: true, notifies: true })).toEqual([])
  })

  it('is the bell, once, where the terminal shows no notification', () => {
    expect(inboxRing([item('a'), item('b')], { away: true, notifies: false })).toEqual(['\x07'])
  })

  it('is a notification each where it does, but for what an agent’s own notice says', () => {
    const rung = inboxRing([item('a', { says: 'which one?' }), item('b', { kind: 'approval' })], {
      away: true,
      notifies: true,
    })
    expect(rung).toHaveLength(1)
    expect(rung[0]).toContain('\x1b]777;notify;Tade · needs you;which one? — checkout')
  })
})
