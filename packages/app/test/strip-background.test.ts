import { describe, expect, it } from 'vitest'
import type { Hit } from '../src/hits.ts'
import { initialState, withProjects } from '../src/model.ts'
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
