import { stripTerminalSequences } from '@earendil-works/pi-tui'
import { TADE } from '@tade/core/pure'
import { describe, expect, it } from 'vitest'
import { COLOUR, PLAIN } from '../../src/skin.ts'
import {
  dayRows,
  faceOf,
  litWords,
  resultOf,
  speakerOf,
  whenOf,
  wordRows,
} from '../../src/view/message.ts'
import { draw } from '../../src/view.ts'
import { SCENARIOS } from '../screens/scenarios.ts'

// The parts a message is drawn from in a channel and in a thread, as away draws them: who is
// speaking, the day it was said, and what in its words can be followed.

const thread = { key: 'topic:t', kind: 'topic', task: null } as const
const OWNERS = [
  { id: TADE, name: 'Tade' },
  { id: 'northwind', name: 'Northwind' },
]

describe('who is speaking', () => {
  it('tags agents, automations and a company’s orchestrator, and neither you nor Tade', () => {
    expect(speakerOf({ by: 'you' }, thread, 'You').tag).toBeNull()
    expect(speakerOf({ by: 'device' }, thread, 'You')).toMatchObject({ name: 'You', tag: null })
    expect(speakerOf({ by: 'orchestrator' }, thread, 'Tade')).toMatchObject({
      tag: null,
      tade: true,
    })
    expect(speakerOf({ by: 'agent', from: 'tade/fix' }, thread, 'fix').tag).toBe('AGENT')
    expect(speakerOf({ by: 'watch' }, thread, 'Nightly').tag).toBe('AUTOMATION')
    expect(
      speakerOf({ by: 'orchestrator', owner: 'northwind' }, thread, 'Northwind', OWNERS),
    ).toMatchObject({ tag: 'ORCHESTRATOR', letter: 'N' })
  })

  it('tags no agent whose name says already that it is one', () => {
    for (const name of ['its agent', 'an agent', 'agent'])
      expect(speakerOf({ by: 'agent' }, thread, name)).toMatchObject({ name, tag: null })
  })

  it('gives an agent one mark wherever it stands: beside its message and under another’s', () => {
    const said = speakerOf({ by: 'agent', from: 'tade/fix' }, thread, 'fix')
    expect(faceOf('tade/fix', 'fix')).toEqual({ letter: said.letter, tone: said.tone })
  })
})

describe('words with something to follow in them', () => {
  const names = new Set(['ci-cache'])

  it('colours a typed link and a name that was asked, and leaves nobody’s name as words', () => {
    const lit = litWords('@ci-cache see https://x.example/a, not @nobody', names, COLOUR)
    expect(lit).toContain(COLOUR.where('@ci-cache'))
    // The link is its own colour: what stands before it and after it is not in it.
    expect(lit).not.toContain('see https://x.example/a')
    expect(lit).not.toContain('https://x.example/a, not')
    expect(lit).toContain(', not @nobody')
    expect(stripTerminalSequences(lit)).toBe('@ci-cache see https://x.example/a, not @nobody')
    expect(litWords('@ci-cache', names, PLAIN)).toBe('@ci-cache')
  })

  it('leaves what markdown coloured alone: a name in code is code', () => {
    const [row = ''] = wordRows('run `@ci-cache` now', false, 40, names, COLOUR)
    expect(row).not.toContain(COLOUR.where('@ci-cache'))
  })
})

describe('days and moments', () => {
  const NOW = Date.parse('2026-09-13T14:00:00Z')
  const date = (at: number) =>
    at > NOW - 14 * 3_600_000
      ? 'Sun 13 Sep 12:00'
      : at > NOW - 38 * 3_600_000
        ? 'Sat 12 Sep 12:00'
        : 'Fri 11 Sep 12:00'

  it('says Today and Yesterday with the time, and an older day by its name', () => {
    const at = (hours: number) => whenOf(NOW - hours * 3_600_000, NOW, () => '12:32', date)
    expect(at(1)).toBe('Today at 12:32')
    expect(at(24)).toBe('Yesterday at 12:32')
    expect(at(48)).toBe('Fri 11 Sep at 12:32')
  })

  it('puts NEW at the right of the day it falls on, and alone there over the same line inside one', () => {
    const rows = (day: string | null, fresh: boolean) =>
      dayRows(day, fresh, 20, PLAIN).map((row) => row.text)
    expect(rows('Today', true)).toEqual([' Today          NEW ', ` ${'─'.repeat(18)} `])
    expect(rows('Today', false)[0]?.trim()).toBe('Today')
    expect(rows(null, true)).toEqual(['                NEW ', ` ${'─'.repeat(18)} `])
    // The line under it is the amber one, as where a day begins.
    expect(dayRows(null, true, 20, COLOUR)[1]?.text).toContain(COLOUR.signal('─'.repeat(18)))
  })
})

it('bars a line that says how something ended, green or red, and no other', () => {
  expect(resultOf({ type: 'ci_settled', says: 'CI passed' })).toBe('done')
  expect(resultOf({ type: 'ci_settled', says: 'CI failed' })).toBe('bad')
  expect(resultOf({ type: 'check_ran', says: 'tests failed' })).toBe('bad')
  expect(resultOf({ type: 'said', says: 'CI passed' })).toBeNull()
})

describe('the way to the newest message', () => {
  const scenario = SCENARIOS.find((one) => one.name === 'two-days-in-a-channel-usual-dark')
  const pressed = (listScroll: number) =>
    draw(
      { ...(scenario as NonNullable<typeof scenario>).state, listScroll },
      {
        ...(scenario as NonNullable<typeof scenario>).frame,
        height: 22,
      },
    ).hits.flatMap((hit) => (hit.target.kind === 'action' ? [hit.target.name] : []))

  it('is there once a channel is scrolled off it, and not before', () => {
    expect(pressed(0)).not.toContain('threads-newest:channel')
    expect(pressed(6)).toContain('threads-newest:channel')
  })
})

it('draws a channel beside its thread again in a few milliseconds: words are laid out once', () => {
  const one = SCENARIOS.find((each) => each.name === 'two-days-in-a-channel-wide-dark')
  if (one === undefined) throw new Error('no such scenario')
  let best = Number.POSITIVE_INFINITY
  for (let i = 0; i < 20; i++) {
    const from = performance.now()
    draw(one.state, one.frame)
    best = Math.min(best, performance.now() - from)
  }
  expect(best).toBeLessThan(20)
})
