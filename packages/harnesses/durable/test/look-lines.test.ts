import { mkdirSync, rmdirSync } from 'node:fs'
import { changeLooks, type GateLook, looksFile } from '@tade/core'
import { describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { animating, type Entry, emptyScreen, paintFor, plainOf } from '../src/draw.ts'
import { followLooks, lookLines, withLooks } from '../src/look-lines.ts'

// A gate's look in the lane of the agent it looks at: where it stands, what it
// says while it goes on, and the one line it becomes.

const plain = paintFor(false)
const look = (over: Partial<GateLook> = {}): GateLook => ({
  gate: 'done-gate',
  run: 'r1',
  at: 5_000,
  since: 5_000,
  step: 'pictures',
  asked: 'Put the plans in order',
  shots: ['desk.png'],
  ...over,
})
const over = look({
  ended: {
    at: 9_000,
    how: 'found',
    says: '1 looks wrong',
    decides: 'person',
    points: [{ point: 'fits a phone', grade: 'looks wrong', evidence: 'clipped', shot: '' }],
  },
})
const note = (text: string): Entry => ({ kind: 'note', text })
const turn = (at: number, ms: number) => ({ kind: 'turn', at, ms }) as Entry
const on = (entries: Entry[], printed = 0) => ({ ...emptyScreen('/w'), entries, printed })
const kinds = (entries: readonly Entry[]) => entries.map((one) => one.kind)
const lines = (one: GateLook, width: number, expanded = false) =>
  plainOf(
    lookLines({ kind: 'look', look: one, folder: '~/f' }, width, plain, 139_000, expanded, '⠿'),
  )

describe('a look in its agent’s lane', () => {
  it('says what checks the work, the step, how long and what it holds, at 80 and 160 columns', () => {
    for (const width of [80, 160]) {
      const said = lines(look({ count: 6 }), width)
      const all = said.join('\n')
      expect(all).toContain('Done-gate is checking this work')
      expect(all).toContain('taking pictures, 6 so far · 2m 14s')
      expect(all).toContain('This task counts as finished once it answers.')
      expect(said.every((line) => line.length <= width)).toBe(true)
      expect(all).not.toContain('Put the plans in order')
    }
    expect(lines(look({ step: 'verdict' }), 80).join('\n')).toContain('writing its verdict')
  })

  it('is one line once it ended, and opens onto what was asked, the pictures and the points', () => {
    expect(lines(over, 80)).toEqual(['✗ Done-gate found something: 1 looks wrong · you decide'])
    const open = lines(over, 80, true).join('\n')
    for (const said of [
      'Put the plans in order',
      'desk.png',
      'looks wrong: fits a phone',
      'clipped',
    ])
      expect(open).toContain(said)
  })

  it('says it was stopped where Tade closed on it, and is not drawn as going on', () => {
    const lost = look({ lost: true })
    expect(lines(lost, 80)).toEqual([
      '◇ Done-gate was stopped when Tade closed, before its verdict',
    ])
    expect(animating(withLooks(on([]), [lost], '~/f').screen)).toBe(false)
    expect(animating(withLooks(on([]), [look()], '~/f').screen)).toBe(true)
  })

  it('stands after the turn it began in and stays there when more is said', () => {
    const turns = [note('a'), turn(4_900, 1_000)]
    const now = withLooks(on(turns), [look()], '~/f').screen
    expect(kinds(now.entries)).toEqual(['note', 'turn', 'look'])
    const later = [...turns, note('b'), turn(20_000, 2_000)]
    const then = withLooks(on([...now.entries, ...later.slice(2)]), [over], '~/f').screen
    expect(kinds(then.entries)).toEqual(['note', 'turn', 'look', 'note', 'turn'])
    // `tade_done` is called inside a turn: that turn is the one it began in.
    const inside = withLooks(on([note('a'), turn(6_000, 3_000)]), [look()], '~/f').screen
    expect(kinds(inside.entries)).toEqual(['note', 'turn', 'look'])
  })

  it('prints the whole anew for a result that scrolled away, never for a step', () => {
    const now = withLooks(on([turn(4_900, 1_000), note('b')]), [look()], '~/f').screen
    const scrolled = { ...now, printed: now.entries.length }
    expect(withLooks(scrolled, [look({ step: 'verdict' })], '~/f').again).toBe(false)
    expect(withLooks(scrolled, [over], '~/f').again).toBe(true)
  })

  it('leaves an agent with no look exactly as it was', () => {
    const screen = on([note('a')])
    expect(withLooks(screen, [], '~/f')).toEqual({ screen, again: false })
  })
})

describe('the looks a lane follows', () => {
  it('are heard as the file changes, and no more once it is let go', async () => {
    const home = tmp('tade-follow-')
    const steps: (string | undefined)[] = []
    const failed: string[] = []
    const stop = followLooks(
      looksFile(home, 'shop/plans'),
      (looks) => steps.push(looks[0]?.step),
      (why) => failed.push(why),
    )
    await changeLooks(home, 'shop/plans', () => [look()])
    await vi.waitFor(() => expect(steps.at(-1)).toBe('pictures'), 10_000)
    await changeLooks(home, 'shop/plans', () => [look({ step: 'verdict', count: 12 })])
    await vi.waitFor(() => expect(steps.at(-1)).toBe('verdict'), 10_000)
    expect(failed).toEqual([])
    stop()
  }, 30_000)

  it('says once why they cannot be read, and hears them again once they can', async () => {
    const home = tmp('tade-follow-')
    const path = looksFile(home, 'shop/plans')
    mkdirSync(path, { recursive: true })
    const steps: (string | undefined)[] = []
    const failed: string[] = []
    const stop = followLooks(
      path,
      (looks) => steps.push(looks[0]?.step),
      (why) => failed.push(why),
    )
    await vi.waitFor(() => expect(failed).toHaveLength(1), 10_000)
    rmdirSync(path)
    await changeLooks(home, 'shop/plans', () => [look()])
    await vi.waitFor(() => expect(steps.at(-1)).toBe('pictures'), 10_000)
    expect(failed).toEqual([expect.stringContaining('EISDIR')])
    stop()
  }, 30_000)
})
