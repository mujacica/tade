import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { jobsSheetOf } from '../src/assets/next/jobs-sheet.js'

// A job pressed in the sheet of background jobs: what it is exactly, read only
// then, followed while it runs, and back to the list.

const NOW = Date.parse('2026-12-30T12:00:00Z')
const at = (ms: number) => new Date(NOW - ms).toISOString()
const STORE = {
  background: [
    {
      id: 'j-aaaaaa',
      what: 'pnpm test',
      kind: 'command',
      at: at(360_000),
      limit: 1_800,
      last: 'x',
    },
    { id: 'j-bbbbbb', what: 'Find the disk hog', kind: 'helper', at: at(4_000) },
  ],
  backgroundEnded: [],
}
const part = (over: object = {}) => ({
  says: 'words',
  text: 'one\n',
  open: '',
  from: 0,
  next: 4,
  more: false,
  ...over,
})
const command = (over: object = {}) => ({
  id: 'j-aaaaaa',
  kind: 'command',
  what: 'pnpm test',
  command: 'pnpm test --run <b>all</b>',
  asked: null,
  cwd: '~/shop',
  thread: null,
  at: at(360_000),
  limit: 1_800,
  ended: null,
  out: part(),
  ...over,
})

let doc: StillDocument
beforeEach(() => {
  vi.useFakeTimers()
  doc = new StillDocument()
  vi.stubGlobal('document', doc)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function sheetOn(answers: ({ status: number; body: unknown } | object)[]) {
  const asked: string[] = []
  const went: object[] = []
  const ctx = {
    ask: async (method: string, path: string) => {
      asked.push(`${method} ${path}`)
      const next = (answers.length > 1 ? answers.shift() : answers[0]) as { status?: number }
      return next?.status === undefined ? { status: 200, body: next } : next
    },
    store: () => STORE,
    sentence: () => 'This machine said no.',
    announce: vi.fn(),
    revOf: () => 3,
    go: (place: object) => went.push(place),
    session: () => ({ acts: { steer: true } }),
  }
  const sheet = jobsSheetOf(ctx)
  sheet.open(STORE, NOW)
  const node = sheet.node as StillElement
  const press = (selector: string) => {
    const on = node.querySelector(selector)
    if (!on) throw new Error(`nothing at ${selector}`)
    on.dispatchEvent(new StillEvent('click'))
  }
  const openJob = async (id: string) => {
    press(`[data-key="${id}"] .job-go`)
    await vi.advanceTimersByTimeAsync(0)
  }
  const words = (selector: string) => node.querySelector(selector)?.textContent ?? ''
  const hidden = (selector: string) => node.querySelector(selector)?.hidden
  return { asked, went, node, press, openJob, words, hidden }
}

describe('a job opened in the sheet', () => {
  it('reads nothing for the list, and one job once it is pressed', async () => {
    const on = sheetOn([command()])
    await vi.advanceTimersByTimeAsync(5_000)
    expect(on.asked).toEqual([])
    await on.openJob('j-aaaaaa')
    expect(on.asked).toEqual(['GET /api/job?id=j-aaaaaa'])
    expect(on.words('.over-head h2')).toBe('pnpm test')
    expect(on.words('.job-line')).toBe('pnpm test --run <b>all</b>')
    expect(on.words('.job-facts')).toContain('~/shop')
    expect(on.words('.job-facts')).toContain('Limit30m')
    expect(on.words('.job-said')).toBe('one\n')
    expect(on.hidden('.job-halt')).toBe(false)
    expect(on.hidden('.over-body')).toBe(true)
  })

  it('follows what it prints from where it was, says how it ended, and then reads no more', async () => {
    const on = sheetOn([
      command({ out: part({ open: 'tw' }) }),
      command({ out: part({ text: 'two\n', from: 4, next: 8 }) }),
      command({
        out: part({ text: '', from: 8, next: 8 }),
        ended: { at: at(0), how: 'finished', said: 'exit 2' },
      }),
    ])
    await on.openJob('j-aaaaaa')
    expect(on.words('.job-said')).toBe('one\ntw')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(on.asked[1]).toBe('GET /api/job?id=j-aaaaaa&from=4')
    expect(on.words('.job-said')).toBe('one\ntwo\n')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(on.words('.job-one .job-meta')).toContain('failed · exit 2')
    expect(on.hidden('.job-halt')).toBe(true)
    const reads = on.asked.length
    await vi.advanceTimersByTimeAsync(10_000)
    expect(on.asked).toHaveLength(reads)
  })

  it('offers what came before, and puts it over what is held', async () => {
    const on = sheetOn([
      command({ ended: { at: at(0), how: 'finished', said: 'exit 0' }, out: part({ from: 40 }) }),
      command({ out: part({ text: 'zero\n', from: 0, next: 40 }) }),
    ])
    await on.openJob('j-aaaaaa')
    expect(on.hidden('.job-earlier')).toBe(false)
    on.press('.job-earlier')
    await vi.advanceTimersByTimeAsync(0)
    expect(on.asked[1]).toBe('GET /api/job?id=j-aaaaaa&before=40')
    expect(on.words('.job-said')).toBe('zero\none\n')
    expect(on.hidden('.job-earlier')).toBe(true)
  })

  it('says output that is gone, output there was none of, and a job that is not listed', async () => {
    const ended = { at: at(0), how: 'finished', said: 'exit 0' }
    const gone = sheetOn([command({ ended, out: part({ says: 'gone', text: '' }) })])
    await gone.openJob('j-aaaaaa')
    expect(gone.words('.job-one .jobs-none')).toBe('What it printed is no longer kept.')
    expect(gone.hidden('.job-out')).toBe(true)
    const none = sheetOn([command({ ended, out: part({ says: 'nothing', text: '', next: 0 }) })])
    await none.openJob('j-aaaaaa')
    expect(none.words('.job-one .jobs-none')).toBe('It printed nothing.')
    const away = sheetOn([{ status: 404, body: { error: 'no_such' } }])
    await away.openJob('j-aaaaaa')
    expect(away.words('.job-one .job-meta')).toBe('This job is not listed any more.')
  })

  it('shows a helper what it was asked, and opens its own thread', async () => {
    const on = sheetOn([
      command({
        id: 'j-bbbbbb',
        kind: 'helper',
        what: 'Find the disk hog',
        command: null,
        asked: 'What filled the disk?\nSay how much.',
        cwd: null,
        limit: null,
        thread: 'topic:k7f2',
        out: null,
      }),
    ])
    await on.openJob('j-bbbbbb')
    expect(on.words('.job-asked')).toBe('What filled the disk?\nSay how much.')
    expect(on.hidden('.job-out')).toBe(true)
    expect(on.hidden('.job-line')).toBe(true)
    on.press('.job-thread')
    expect(on.went[0]).toMatchObject({ view: 'threads', at: 'topic:k7f2', machine: 'here' })
    expect(on.node.hasAttribute('open')).toBe(false)
  })

  it('goes back to the list on Back and on Escape, and stops reading', async () => {
    const on = sheetOn([command()])
    await on.openJob('j-aaaaaa')
    on.press('.job-back')
    expect(on.hidden('.over-body')).toBe(false)
    expect(on.words('.over-head h2')).toBe('In the background · 2 running')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(on.asked).toHaveLength(1)
    await on.openJob('j-aaaaaa')
    const pressed = Object.assign(new StillEvent('keydown'), { key: 'Escape' })
    on.node.dispatchEvent(pressed)
    expect(on.hidden('.over-body')).toBe(false)
    expect(on.node.hasAttribute('open')).toBe(true)
  })
})
