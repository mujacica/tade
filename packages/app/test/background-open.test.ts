import type { JobShown } from '@tade/core/pure'
import type { JobRead } from '@tade/web'
import { describe, expect, it } from 'vitest'
import { initialState, withProjects } from '../src/model.ts'
import type { JobOpenView } from '../src/panels/background/open.ts'
import {
  type BackgroundPanel,
  backgroundClick,
  backgroundKey,
  backgroundPanel,
} from '../src/panels/background/state.ts'
import { draw } from '../src/view.ts'

// A background job opened in the window's modal: by the keyboard and the mouse,
// what it is exactly, and back to the list.

const NOW = Date.parse('2026-12-30T12:00:00Z')
const plain = (row: string) =>
  row.replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'), '')
const shown = (over: Partial<JobShown> = {}): JobShown => ({
  id: 'j-aaaaaa',
  kind: 'command',
  what: 'Watch CI',
  at: NOW - 360_000,
  limit: 1_800,
  outcome: 'running',
  ended: null,
  last: 'line 99',
  ...over,
})
const HELPER = shown({
  id: 'j-bbbbbb',
  kind: 'helper',
  what: 'Find the hog',
  limit: null,
  last: '',
})
const JOBS = [shown(), HELPER]
const job = (over: Partial<JobRead> = {}): JobRead => ({
  id: 'j-aaaaaa',
  kind: 'command',
  what: 'Watch CI',
  command: 'gh run watch 1 --exit-status',
  asked: null,
  cwd: '~/src/shop',
  thread: null,
  at: new Date(NOW - 360_000).toISOString(),
  limit: 1_800,
  ended: null,
  out: { says: 'words', text: '', open: '', from: 0, next: 0, more: false },
  ...over,
})
const view = (over: Partial<JobOpenView> = {}): JobOpenView => ({
  id: 'j-aaaaaa',
  job: job(),
  parts: [],
  open: '',
  problem: null,
  ...over,
})
const on = (over: Partial<BackgroundPanel> = {}): BackgroundPanel => ({
  ...backgroundPanel(),
  open: 'j-aaaaaa',
  following: true,
  ...over,
})
function drawn(panel: BackgroundPanel, open: JobOpenView | null, jobs = JOBS, width = 120) {
  const one = draw(
    { ...withProjects(initialState(), ['checkout']), panel },
    {
      width,
      height: 32,
      screen: '',
      now: NOW,
      background: 1,
      panel: { backgroundShown: jobs, backgroundOpen: open },
    },
  )
  const controls = one.hits.flatMap((hit) => (hit.target.kind === 'control' ? [hit.target.id] : []))
  return { text: one.rows.map(plain).join('\n'), controls }
}

describe('the keyboard and the mouse on background jobs', () => {
  it('chooses with the arrows, opens with enter, and goes back before it closes', () => {
    let panel = backgroundPanel()
    for (const key of ['down', 'down', 'down'])
      panel = backgroundKey(panel, key, JOBS).panel as BackgroundPanel
    expect(panel.chosen).toBe('j-bbbbbb')
    const opened = backgroundKey(panel, 'enter', JOBS)
    expect(opened).toMatchObject({ submit: true, choice: 'open:j-bbbbbb' })
    const back = backgroundKey(opened.panel as BackgroundPanel, 'escape', JOBS)
    expect(back.panel).toMatchObject({ open: null, chosen: 'j-bbbbbb' })
    expect(backgroundKey(back.panel as BackgroundPanel, 'escape', JOBS).panel).toBeNull()
  })

  it('opens a helper’s thread on enter and stops only one that runs', () => {
    const of = { thread: 'topic:k7f2', running: true }
    expect(backgroundKey(on(), 'enter', JOBS, of).choice).toBe('thread:topic:k7f2')
    expect(backgroundKey(on(), 's', JOBS, of).choice).toBe('stop:j-aaaaaa')
    expect(backgroundKey(on(), 's', JOBS, { thread: null, running: false }).submit).toBe(false)
  })

  it('has every line of a job open it, its Stop apart', () => {
    const list = drawn(backgroundPanel(), null)
    expect(list.controls.filter((id) => id === 'open:j-aaaaaa').length).toBeGreaterThanOrEqual(3)
    expect(list.controls).toContain('stop:j-aaaaaa')
    expect(backgroundClick(backgroundPanel(), 'open:j-aaaaaa')).toMatchObject({
      panel: { open: 'j-aaaaaa' },
      choice: 'open:j-aaaaaa',
    })
  })
})

describe('a job opened in the window', () => {
  const many = Array.from({ length: 100 }, (_, n) => `line ${n}\n`).join('')

  it('is its command, its folder, its run against its limit, and its newest line in view', () => {
    const one = drawn(on(), view({ parts: [{ from: 0, next: 9, text: many }], open: 'half' }))
    expect(one.text).toContain('$ gh run watch 1 --exit-status')
    expect(one.text).toContain('in ~/src/shop')
    expect(one.text).toContain('6m of 30m')
    expect(one.text).toContain('limit 30m')
    expect(one.text).toContain('line 99')
    expect(one.text).toContain('half')
    expect(one.text).not.toContain('line 2\n')
    expect(one.controls).toContain('stop:j-aaaaaa')
    expect(one.controls).toContain('back')
    // Scrolled up, it stays where it is read, with a way to the newest.
    const up = drawn(on({ following: false }), view({ parts: [{ from: 50, next: 9, text: many }] }))
    expect(up.text).toContain('line 0')
    expect(up.controls).toContain('follow')
    expect(up.controls).toContain('earlier:j-aaaaaa')
  })

  it('wraps a line longer than it is wide rather than cutting it, and folds a long command', () => {
    const long = `start ${'x'.repeat(200)} finish`
    const one = drawn(
      on(),
      view({
        job: job({ command: 'echo a\n'.repeat(9) }),
        parts: [{ from: 0, next: 9, text: long }],
      }),
      JOBS,
      80,
    )
    expect(one.text).toContain('start')
    expect(one.text).toContain('finish')
    expect(one.controls).toContain('whole')
    const whole = drawn(on({ whole: true }), view({ job: job({ command: 'echo a\n'.repeat(9) }) }))
    expect(whole.text.split('echo a').length - 1).toBe(9)
  })

  it('says how it ended, that it printed nothing, and that what it printed is gone', () => {
    const ended = [
      shown({ outcome: 'failed', ended: { at: NOW, how: 'finished', said: 'exit 2' } }),
    ]
    const out = { text: '', open: '', from: 0, next: 0, more: false }
    const none = drawn(on(), view({ job: job({ out: { says: 'nothing', ...out } }) }), ended)
    expect(none.text).toContain('failed · exit 2 · ran 6m')
    expect(none.text).toContain('It printed nothing.')
    expect(none.controls).not.toContain('stop:j-aaaaaa')
    const gone = drawn(on(), view({ job: job({ out: { says: 'gone', ...out } }) }), ended)
    expect(gone.text).toContain('What it printed is no longer kept.')
  })

  it('is, for a helper, what it was asked and the way to its thread', () => {
    const read = job({
      id: 'j-bbbbbb',
      kind: 'helper',
      command: null,
      cwd: null,
      out: null,
      asked: 'Find what fills the disk.',
      thread: 'topic:k7f2',
    })
    const one = drawn(on({ open: 'j-bbbbbb' }), view({ id: 'j-bbbbbb', job: read }))
    expect(one.text).toContain('Find what fills the disk.')
    expect(one.controls).toContain('thread:topic:k7f2')
    expect(one.controls).toContain('stop:j-bbbbbb')
  })

  it('draws no escape a program printed', () => {
    const text = `a\u001b]52;c;aGk=\u0007b\u001b[2J\n`
    const one = drawn(on(), view({ parts: [{ from: 0, next: 9, text }] }))
    expect(one.text).not.toContain('\u001b]52')
    expect(one.text).not.toContain('\u001b[2J')
  })
})
