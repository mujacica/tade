import type { Jobs, OpenedJob } from '@tade/workbench/jobs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type AppState, initialState } from '../../src/model.ts'
import { backgroundPanel } from '../../src/panels/background/state.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { JobOpen } from '../../src/wire/job-open.ts'

// What reads the opened job: only while it is in front and running, cleaned,
// each read going on from the last.

const KEY = 'sk-abcdefghijklmnopqrstuvwx'
const opened = (text: string, from: number, over: Partial<OpenedJob['job']> = {}): OpenedJob => ({
  job: {
    id: 'j-aaaaaa',
    kind: 'command',
    what: 'pnpm test',
    command: 'pnpm test',
    agent: null,
    task: null,
    asked: null,
    cwd: '/srv/shop',
    at: 0,
    limit: 60,
    ended: null,
    ...over,
  },
  command: `TOKEN=${KEY} pnpm test`,
  out: {
    before: '',
    text,
    open: '',
    after: '',
    from,
    next: from + text.length,
    size: from + text.length,
    more: false,
  },
})

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

function opening(answers: (OpenedJob | null)[]) {
  const asks: object[] = []
  let state: AppState = {
    ...initialState(),
    panel: { ...backgroundPanel(), open: 'j-aaaaaa', following: true },
  }
  const wire = {
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    draw: () => {},
    note: vi.fn(),
  } as unknown as Wiring
  const jobs = {
    opened: async (_id: string, ask: object) => {
      asks.push(ask)
      return answers.length > 1 ? (answers.shift() ?? null) : (answers[0] ?? null)
    },
  } as unknown as Jobs
  const one = new JobOpen(
    wire,
    () => jobs,
    () => [],
  )
  return { one, asks, close: () => wire.put({ ...state, panel: null }) }
}

describe('the job opened in the window', () => {
  it('follows it from where it was, with no key in it, until it ends', async () => {
    const { one, asks } = opening([
      opened('one\n', 0),
      opened(`two ${KEY}\n`, 4),
      opened('', 4 + 5 + KEY.length, { ended: { at: 9, how: 'finished', code: 0, why: null } }),
    ])
    await one.open('j-aaaaaa')
    await vi.advanceTimersByTimeAsync(1_000)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(asks).toEqual([{}, { from: 4 }, { from: 9 + KEY.length }])
    const view = one.shown()
    expect(view?.parts.map((part) => part.text).join('')).toMatch(/^one\ntwo /)
    expect(JSON.stringify(view)).not.toContain(KEY)
    expect(view?.job?.ended?.said).toBe('exit 0')
    await vi.advanceTimersByTimeAsync(20_000)
    expect(asks).toHaveLength(3)
  })

  it('reads nothing more once it is closed', async () => {
    const { one, asks, close } = opening([opened('one\n', 0)])
    await one.open('j-aaaaaa')
    close()
    expect(one.shown()).toBeNull()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(asks).toHaveLength(1)
  })

  it('says one that is not there any more', async () => {
    const { one } = opening([null])
    await one.open('j-aaaaaa')
    expect(one.shown()?.problem).toBe('This job is not listed any more.')
  })
})
