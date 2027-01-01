import { describe, expect, it } from 'vitest'
import type { Hit } from '../src/hits.ts'
import { initialState, withProjects } from '../src/model.ts'
import { backgroundClick, backgroundKey, backgroundPanel } from '../src/panels/background/state.ts'
import { draw } from '../src/view.ts'

// What the orchestrator left running, in the strip at the foot: a count only
// while any runs, pressed for the list with a Stop each, and never given up
// for room — it is the one sign that work goes on with nobody's turn on it.

const plain = (row: string) =>
  row.replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'), '')

const drawn = (width: number, background?: number) =>
  draw(withProjects(initialState(), ['checkout']), {
    width,
    height: 24,
    screen: '',
    orchestratorModel: 'claude-opus-5',
    statuses: [{ extension: 'jev', text: 'jev 173/315 $0.47', tone: 'quiet', viewable: true }],
    ...(background === undefined ? {} : { background }),
  })

const foot = (one: { rows: string[] }) => plain(one.rows[one.rows.length - 1] ?? '')
const pressing = (one: { rows: string[]; hits: Hit[] }) =>
  one.hits.filter(
    (hit) =>
      hit.row === one.rows.length - 1 &&
      hit.target.kind === 'action' &&
      hit.target.name === 'background-jobs',
  )

describe('background jobs, in the strip', () => {
  it('counts them while any runs, and opens the list when pressed', () => {
    const one = drawn(160, 2)
    expect(foot(one)).toContain('⧗ 2 in background')
    expect(pressing(one).length).toBeGreaterThan(0)
  })

  it('says nothing with none running', () => {
    expect(foot(drawn(160, 0))).not.toContain('in background')
    expect(foot(drawn(160))).not.toContain('in background')
  })

  it('outlasts the model chooser and the statuses when room runs out', () => {
    const narrow = foot(drawn(80, 1))
    expect(narrow).toContain('⧗ 1 in background')
    expect(narrow).not.toContain('jev')
  })
})

describe('background jobs, in their modal', () => {
  const NOW = Date.parse('2026-12-30T12:00:00Z')
  const opened = (width = 120) =>
    draw(
      { ...withProjects(initialState(), ['checkout']), panel: backgroundPanel() },
      {
        width,
        height: 30,
        screen: '',
        now: NOW,
        background: 1,
        panel: {
          backgroundShown: [
            {
              id: 'j-4c1e9a',
              kind: 'command',
              what: 'Watch tade CI on 46b3b4202',
              at: NOW - 6 * 60_000,
              limit: 1_800,
              outcome: 'running',
              ended: null,
              last: 'checks: 3 of 5 done',
            },
            {
              id: 'j-0a93f2',
              kind: 'command',
              what: 'typecheck harbor-web',
              at: NOW - 14 * 60_000,
              limit: 1_800,
              outcome: 'failed',
              ended: { at: NOW - 11 * 60_000, how: 'finished', said: 'exit 2' },
              last: 'Found 3 errors.',
            },
          ],
        },
      },
    )

  it('sits in the middle and says each job: what for, which kind, its run against its limit, its last line, a Stop', () => {
    const one = opened()
    const rows = one.rows.map(plain)
    const top = rows.findIndex((row) => row.includes('In the background · 1 running'))
    expect(top).toBeGreaterThan(1)
    // Centred: as far from the left edge as from the right, within a column.
    const left = rows[top]?.indexOf('╭') ?? -1
    const right = (rows[top]?.length ?? 0) - 1 - (rows[top]?.lastIndexOf('╮') ?? 0)
    expect(Math.abs(left - right)).toBeLessThanOrEqual(1)
    const text = rows.join('\n')
    expect(text).toContain('Watch tade CI on 46b3b4202')
    expect(text).toContain('command · 6m of 30m')
    expect(text).toContain('› checks: 3 of 5 done')
    expect(text).toContain('RECENTLY ENDED')
    expect(text).toContain('command · failed · exit 2')
    expect(
      one.hits.some((hit) => hit.target.kind === 'control' && hit.target.id === 'stop:j-4c1e9a'),
    ).toBe(true)
    // Nothing that ended has a Stop.
    expect(
      one.hits.some((hit) => hit.target.kind === 'control' && hit.target.id === 'stop:j-0a93f2'),
    ).toBe(false)
  })

  it('closes on escape, and a Stop names the job it stops', () => {
    const panel = backgroundPanel()
    expect(backgroundKey(panel, 'escape').panel).toBeNull()
    expect(backgroundClick(panel, 'stop:j-4c1e9a')).toMatchObject({
      submit: true,
      choice: 'stop:j-4c1e9a',
    })
  })
})
