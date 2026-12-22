import { describe, expect, it } from 'vitest'
import type { Frame } from '../src/frame.ts'
import { initialState, withProjects, withTasks } from '../src/model.ts'
import { draw } from '../src/view.ts'

// What extensions keep in the strip at the foot, and the model chooser beside
// it. What is held here is that they are shed one at a time: a status that
// grows a few columns — the machine's resources — goes on its own, and never
// takes the orchestrator's model, a control said nowhere else, with it; and the
// first status outlasts the chooser, because the statuses are said nowhere else
// in the window and were asked for, five times, at every normal width. An
// API key shares the plan slot rather than taking a second line from them.

/** The same row without its colour, so a label can be looked for in it. */
const plain = (row: string) =>
  row.replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'), '')

const state = () =>
  withTasks(withProjects(initialState(), ['checkout']), [
    { task: 'checkout/refunds', state: 'working', lane: 'checkout/refunds/agent' },
  ])

const RESOURCES = '91% · 783 MB · 412 GB free'
const JEV = 'jev 173/315 $0.47'

const foot = (width: number, over: Partial<Frame> = {}) => {
  const one = draw(state(), {
    width,
    height: 24,
    screen: '',
    orchestratorModel: 'claude-opus-5',
    orchestratorThinking: 'high',
    statuses: [{ extension: 'machine', text: RESOURCES, tone: 'quiet', viewable: true }],
    ...over,
  })
  return plain(one.rows[one.rows.length - 1] ?? '')
}

describe('statuses, in the strip', () => {
  it('give up all but the first before the model chooser does, and the first after it', () => {
    const over: Partial<Frame> = {
      statuses: [
        { extension: 'jev', text: JEV, tone: 'quiet', viewable: true },
        { extension: 'machine', text: RESOURCES, tone: 'quiet', viewable: true },
      ],
    }
    const rows = Array.from({ length: 141 }, (_, at) => foot(40 + at, over))
    // A figure that grows — the machine's resources — never takes the chooser
    // with it: wherever it is drawn, the chooser is too.
    for (const row of rows) if (row.includes(RESOURCES)) expect(row).toContain('opus')
    // And the first status outlasts the chooser: there is a width where Jev is
    // drawn without it, and none where the chooser is drawn without Jev.
    for (const row of rows) if (row.includes('opus')) expect(row).toContain(JEV)
    expect(rows.some((row) => row.includes(JEV) && !row.includes('opus'))).toBe(true)
    expect(rows.some((row) => row.includes('opus') && !row.includes(RESOURCES))).toBe(true)
  })

  it('keeps Jev and resources beside an API key in the plan slot', () => {
    const over: Partial<Frame> = {
      statuses: [
        { extension: 'jev', text: JEV, tone: 'quiet', viewable: true },
        { extension: 'resources', text: RESOURCES, tone: 'quiet', viewable: true },
      ],
      apiKeys: [
        {
          id: 'openrouter',
          provider: 'OpenRouter',
          label: 'OpenRouter key from OPENROUTER_API_KEY',
          tokens: '100 tok',
          today: '~$1.24',
          week: '$3.80',
          reported: '$12.50',
          creditRemaining: '$46.00',
          limit: '$50.00',
          limitRemaining: '$20.00',
          problem: null,
        },
      ],
    }
    const common = foot(160, over)
    expect(common).toContain(JEV)
    expect(common).toContain(RESOURCES)
    expect(common).toContain('OpenRouter ~$1.24 today')
    expect(foot(240, over)).toContain('OpenRouter ~$1.24 today · $3.80 7d')
  })
})

// The strip at 255 columns (12:01, 22 Dec) said only `reload Tade │ claude-opus-5-5 ▾ │
// your own sign-in ⇄7d ███ 99% │ 16d 11h │ $3.42 billed`: the plan slot named the own
// sign-in in three words beside a four-day-old 99%, and the statuses were shed before
// the runtime and the plan's bars. What is held here is that Jev and the machine outlast
// every plain figure and every trimming of the plan, at every normal width, and that a
// days-old reading is neither preferred for the slot nor drawn as though it were fresh.
describe('statuses, beside a plan and the updates chip', () => {
  const NOW = 1_800_000_000_000
  const HOUR = 3_600_000
  const DAY = 24 * HOUR
  const both: Frame['statuses'] = [
    { extension: 'jev', text: JEV, tone: 'quiet', viewable: true },
    { extension: 'resources', text: RESOURCES, tone: 'quiet', viewable: true },
  ]
  /** The own sign-in, last read four days ago at 99% of its week, as it was remembered. */
  const stale = {
    harness: 'durable',
    account: null,
    pays: 'plan' as const,
    at: NOW - 4 * DAY,
    remembered: true as const,
    cannotTell: null,
    windows: [{ label: '7d', used: 99, resetsAt: NOW + 3 * DAY }],
    reset: [{ label: '5h', resetAt: NOW - 3 * DAY }],
  }
  /** An account read a minute ago, which new agents run as. */
  const personal = {
    harness: 'durable',
    account: 'personal',
    pays: 'plan' as const,
    at: NOW - 60_000,
    cannotTell: null,
    uses: { newAgents: true, projects: [] },
    windows: [
      { label: '5h', used: 20, resetsAt: NOW + 2 * HOUR },
      { label: '7d', used: 40, resetsAt: NOW + 50 * HOUR },
    ],
  }
  const busy = (plan: NonNullable<Frame['plan']>): Partial<Frame> => ({
    now: NOW,
    orchestratorModel: 'claude-opus-5-5',
    statuses: both,
    updates: { behind: 0, running: null, reload: true },
    remote: { on: true, devices: [] } as unknown as Frame['remote'],
    spend: {
      tokens: 1_500_000,
      usd: 3.42,
      hasCost: true,
      priced: 'exact',
      byTask: {},
      listPrice: 'all',
      usdAtList: 40,
      runtime: { ms: 16 * DAY, runs: 2, running: true, open: 0 },
    } as unknown as Frame['spend'],
    plan,
  })

  for (const width of [120, 160, 255]) {
    it(`draws Jev at ${width} columns with the own sign-in chosen, a days-old reading in it`, () => {
      // Chosen, as Amir had it: the slot shows what somebody moved to.
      const one = draw(
        { ...state(), planShown: { harness: 'durable', account: null } },
        { width, height: 24, screen: '', ...busy([stale, personal]) },
      )
      const row = plain(one.rows[one.rows.length - 1] ?? '')
      expect(row).toContain(JEV)
      expect(row).toContain('$3.42 billed')
      if (width >= 160) expect(row).toContain('reload Tade')
      if (width >= 255) expect(row).toContain(RESOURCES)
      // Named in a word, never the sentence that took the room.
      expect(row).not.toContain('your own sign-in')
      if (width >= 255) expect(row).toContain('default ⇄')
      // Old, and said to be: its age beside it, never a trimming.
      expect(row).toContain('4d ago')
    })

    it(`draws Jev and the machine at ${width} columns with the plan picked unasked`, () => {
      const row = foot(width, busy([stale, personal]))
      expect(row).toContain(JEV)
      if (width >= 160) expect(row).toContain('reload Tade')
      if (width >= 255) expect(row).toContain(RESOURCES)
      // The account in use and fresh, never the stale 99% for being the highest.
      expect(row).not.toContain('99%')
      expect(row).toContain('40%')
    })
  }

  it('gives up the runtime, the plan’s bars and its name before Jev, at every normal width', () => {
    for (let width = 120; width <= 260; width++) {
      for (const chosen of [null, { harness: 'durable', account: null }]) {
        const one = draw(
          { ...state(), planShown: chosen },
          { width, height: 24, screen: '', ...busy([stale, personal]) },
        )
        expect(plain(one.rows[one.rows.length - 1] ?? '')).toContain(JEV)
      }
    }
  })

  it('shows the newest reading, marked old, when nothing fresh can say', () => {
    const older = { ...personal, at: NOW - 2 * DAY, uses: undefined }
    const row = foot(255, busy([stale, older]))
    expect(row).toContain('@personal')
    expect(row).toContain('2d ago')
    expect(row).not.toContain('99%')
  })
})
