import { describe, expect, it } from 'vitest'
import type { TadeEvent } from '../src/events.ts'
import {
  nextPlan,
  PLAN_TIGHT,
  PLAN_WARM,
  type PlanSource,
  planKey,
  planLabel,
  planName,
  planPeaksFrom,
  planPressure,
  planReport,
  planShown,
  planStale,
  planStandings,
  plansSaidFrom,
  planTooTight,
  resetsIn,
  tightestPlan,
  windowLabel,
  windowUsed,
} from '../src/limits.ts'

// What a plan has left is the only figure that means anything on a
// subscription, and the only one that is dangerous to get wrong: a percentage
// that belongs to a window which has already started over looks exactly like
// one that is true.

const NOW = 1_800_000_000_000
const HOUR = 3_600_000

const source = (over: Partial<PlanSource> = {}): PlanSource => ({
  harness: 'claude-code',
  account: null,
  can: 'while-working',
  pays: 'plan',
  why: 'says it while one of its agents replies',
  said: {
    at: NOW - 5 * 60_000,
    windows: [
      { label: '5h', used: 62, resetsAt: NOW + 2 * HOUR },
      { label: '7d', used: 18, resetsAt: NOW + 40 * HOUR },
    ],
  },
  ...over,
})

describe('how a plan stands', () => {
  it('keeps every window the harness reported, in the order it named them', () => {
    const [standing] = planStandings([source()], NOW)
    expect(standing?.cannotTell).toBeNull()
    expect(standing?.windows.map((one) => one.label)).toEqual(['5h', '7d'])
    expect(standing?.windows[0]?.used).toBe(62)
    expect(standing?.at).toBe(NOW - 5 * 60_000)
  })

  it('says a harness that cannot report one cannot, in its own words', () => {
    const [standing] = planStandings(
      [source({ harness: 'pi', can: 'none', why: 'prices every turn instead', said: null })],
      NOW,
    )
    expect(standing?.windows).toEqual([])
    expect(standing?.at).toBeNull()
    expect(standing?.cannotTell).toBe('prices every turn instead')
  })

  it('never reads nothing said yet as nothing used', () => {
    const [standing] = planStandings([source({ said: null })], NOW)
    expect(standing?.cannotTell).toBe('says it while one of its agents replies')
    expect(standing?.windows).toEqual([])
  })

  it('has something to say even for a harness with no sentence of its own', () => {
    const [none] = planStandings([source({ can: 'none', why: null, said: null })], NOW)
    const [quiet] = planStandings([source({ why: null, said: null })], NOW)
    expect(none?.cannotTell?.length ?? 0).toBeGreaterThan(10)
    expect(quiet?.cannotTell?.length ?? 0).toBeGreaterThan(10)
  })

  it('drops a window that has started over since the harness last said', () => {
    const [standing] = planStandings(
      [
        source({
          said: {
            at: NOW - 6 * HOUR,
            windows: [
              { label: '5h', used: 96, resetsAt: NOW - HOUR },
              { label: '7d', used: 40, resetsAt: NOW + 40 * HOUR },
            ],
          },
        }),
      ],
      NOW,
    )
    // 96% belonged to a window that is gone; what is used of the new one was
    // never reported, so it is not shown at all.
    expect(standing?.windows.map((one) => one.label)).toEqual(['7d'])
  })

  it('says nobody knows when every window it named has started over', () => {
    const [standing] = planStandings(
      [
        source({
          said: { at: NOW - 6 * HOUR, windows: [{ label: '5h', used: 96, resetsAt: NOW - HOUR }] },
        }),
      ],
      NOW,
    )
    expect(standing?.windows).toEqual([])
    expect(standing?.cannotTell).toContain('started over')
  })

  it('keeps a window the harness gave no reset for, since only it knows what it covers', () => {
    const [standing] = planStandings(
      [source({ said: { at: NOW, windows: [{ label: '5h', used: 12, resetsAt: 0 }] } })],
      NOW,
    )
    expect(standing?.windows).toHaveLength(1)
    expect(resetsIn({ label: '5h', used: 12, resetsAt: 0 }, NOW)).toBeNull()
  })

  it('throws away a figure that is not a number', () => {
    const [standing] = planStandings(
      [
        source({
          said: {
            at: NOW,
            windows: [
              { label: '5h', used: Number.NaN, resetsAt: NOW + HOUR },
              { label: '7d', used: -1, resetsAt: NOW + HOUR },
            ],
          },
        }),
      ],
      NOW,
    )
    expect(standing?.windows).toEqual([])
  })
})

describe('the one plan worth a line', () => {
  it('is the account with the fullest window across every one that could say', () => {
    const tight = tightestPlan(
      planStandings(
        [
          source(),
          source({
            harness: 'codex',
            account: 'work',
            said: {
              at: NOW,
              windows: [
                { label: '5h', used: 91, resetsAt: NOW + HOUR },
                { label: '7d', used: 70, resetsAt: NOW + 40 * HOUR },
              ],
            },
          }),
        ],
        NOW,
      ),
    )
    expect(tight?.harness).toBe('codex')
    expect(tight?.account).toBe('work')
    expect(tight?.tightest.used).toBe(91)
  })

  it('brings that account\u2019s other windows with it, in the order it named them', () => {
    const tight = tightestPlan(planStandings([source()], NOW))
    // One account's, never the fullest of each: a session window of one
    // sign-in beside the week of another is two answers to one question.
    expect(tight?.windows.map((one) => one.label)).toEqual(['5h', '7d'])
    expect(tight?.tightest.label).toBe('5h')
  })

  it('leaves out a window that has already started over', () => {
    const tight = tightestPlan(
      planStandings(
        [
          source({
            said: {
              at: NOW - HOUR,
              windows: [
                { label: '5h', used: 62, resetsAt: NOW - 60_000 },
                { label: '7d', used: 18, resetsAt: NOW + 40 * HOUR },
              ],
            },
          }),
        ],
        NOW,
      ),
    )
    expect(tight?.windows.map((one) => one.label)).toEqual(['7d'])
    expect(tight?.tightest.label).toBe('7d')
  })

  it('prefers the one that comes back soonest when two are as full as each other', () => {
    const tight = tightestPlan(
      planStandings(
        [
          source({
            said: {
              at: NOW,
              windows: [
                { label: '5h', used: 80, resetsAt: NOW + HOUR },
                { label: '7d', used: 80, resetsAt: NOW + 40 * HOUR },
              ],
            },
          }),
        ],
        NOW,
      ),
    )
    expect(tight?.tightest.label).toBe('5h')
  })

  it('is nothing at all when nobody could say', () => {
    expect(tightestPlan(planStandings([source({ said: null })], NOW))).toBeNull()
    expect(tightestPlan([])).toBeNull()
  })
})

describe('whose plan it is', () => {
  it('names the account only where there is one', () => {
    expect(planLabel({ harness: 'claude-code', account: null })).toBe('your own sign-in')
    // Where there is room for a word: `default`, the word the config means it by.
    expect(planName({ account: null })).toBe('default')
    expect(planName({ account: null, ownName: 'sentry' })).toBe('@sentry')
    expect(planName({ account: 'work' })).toBe('@work')
    expect(planLabel({ harness: 'codex', account: 'work' })).toBe('@work')
    // Never the harness: there is one, and which it is is Tade's business.
    expect(planLabel({ harness: 'durable', account: 'work' })).not.toContain('durable')
  })

  it('names a harness’s own sign-in by the name somebody gave it, everywhere a plan is drawn', () => {
    const own = source({ ownName: 'sentry' })
    expect(planLabel({ harness: 'claude-code', account: null, ownName: 'sentry' })).toBe('@sentry')
    const [standing] = planStandings([own], NOW)
    // Still the own sign-in underneath: the name is a label, never an account.
    expect(standing).toMatchObject({ account: null, ownName: 'sentry' })
    expect(
      planLabel(tightestPlan(planStandings([own], NOW)) ?? { harness: '', account: null }),
    ).toBe('@sentry')
    expect(planReport([own], NOW).signIns[0]?.label).toBe('@sentry')
  })
})

describe('moving between the sign-ins', () => {
  /** Two harnesses that can say, one that cannot, and one whose window has gone. */
  const four = () => [
    source(),
    source({
      harness: 'codex',
      account: 'work',
      said: { at: NOW, windows: [{ label: '5h', used: 91, resetsAt: NOW + HOUR }] },
    }),
    source({
      account: 'reviews',
      said: { at: NOW - 6 * HOUR, windows: [{ label: '5h', used: 41, resetsAt: NOW - HOUR }] },
    }),
    source({ harness: 'pi', can: 'none', pays: 'per-token', why: 'prices every turn', said: null }),
  ]

  it('shows the tightest until somebody moves, since it is the one about to stop them', () => {
    const shown = planShown(planStandings(four(), NOW), null)
    expect(shown?.harness).toBe('codex')
    expect(shown?.tightest.used).toBe(91)
  })

  it('shows the sign-in somebody moved to, with its own windows', () => {
    const shown = planShown(planStandings(four(), NOW), { harness: 'claude-code', account: null })
    expect(shown?.harness).toBe('claude-code')
    expect(shown?.windows.map((one) => one.label)).toEqual(['5h', '7d'])
    expect(shown?.tightest.used).toBe(62)
  })

  it('falls back to the tightest where the one chosen has nothing true to say', () => {
    // Every window it named has started over, and a share belonging to a window
    // that is gone is the one thing worse than somebody else's figure.
    for (const chosen of [
      { harness: 'claude-code', account: 'reviews' },
      { harness: 'pi', account: null },
      { harness: 'nothing-like-it', account: null },
    ]) {
      expect(planShown(planStandings(four(), NOW), chosen)?.harness).toBe('codex')
    }
  })

  it('goes round the ones that can say, in the order they were gathered', () => {
    const standings = planStandings(four(), NOW)
    // From the tightest, which is where it starts.
    const first = nextPlan(standings, null)
    expect(first).toEqual({ harness: 'claude-code', account: null })
    const second = nextPlan(standings, first)
    expect(second).toEqual({ harness: 'codex', account: 'work' })
    // Two of them can say, so the third press is back where it began — and the
    // ones that cannot say are never stopped on.
    expect(nextPlan(standings, second)).toEqual(first)
  })

  it('never prefers a stale reading for being the highest, and says the account in use first', () => {
    const DAY = 24 * HOUR
    const old = source({
      said: { at: NOW - 4 * DAY, windows: [{ label: '7d', used: 99, resetsAt: NOW + DAY }] },
    })
    const idle = source({
      account: 'spare',
      said: { at: NOW - 60_000, windows: [{ label: '5h', used: 70, resetsAt: NOW + HOUR }] },
    })
    const used = source({
      account: 'personal',
      uses: { newAgents: true, projects: [] },
      said: { at: NOW - 60_000, windows: [{ label: '5h', used: 20, resetsAt: NOW + HOUR }] },
    })
    expect(planStale(NOW - 4 * DAY, NOW)).toBe(true)
    expect(planStale(NOW - 60_000, NOW)).toBe(false)
    // Without a clock, the tightest, as ever.
    expect(planShown(planStandings([old, idle, used], NOW), null)?.tightest.used).toBe(99)
    // With one: the fresh sign-in something runs as, then the tightest fresh one.
    expect(planShown(planStandings([old, idle, used], NOW), null, NOW)?.account).toBe('personal')
    expect(planShown(planStandings([old, idle], NOW), null, NOW)?.account).toBe('spare')
    // Nothing fresh: the newest, never the fullest.
    const older = source({
      account: 'spare',
      said: { at: NOW - DAY, windows: [{ label: '7d', used: 5, resetsAt: NOW + DAY }] },
    })
    expect(planShown(planStandings([old, older], NOW), null, NOW)?.account).toBe('spare')
    // Somebody's choice still stands, stale or not.
    expect(
      planShown(planStandings([old, used], NOW), { harness: 'claude-code', account: null }, NOW)
        ?.tightest.used,
    ).toBe(99)
  })

  it('has nowhere to go when fewer than two sign-ins can say anything', () => {
    expect(nextPlan(planStandings([source()], NOW), null)).toBeNull()
    expect(nextPlan(planStandings([source(), source({ said: null })], NOW), null)).toBeNull()
    expect(nextPlan([], null)).toBeNull()
  })
})

describe('how worrying a window is', () => {
  it('is one rule, so the strip, the page and what is said cannot disagree', () => {
    expect(planPressure(0)).toBe('fine')
    expect(planPressure(PLAN_WARM - 1)).toBe('fine')
    expect(planPressure(PLAN_WARM)).toBe('warm')
    expect(planPressure(PLAN_TIGHT - 1)).toBe('warm')
    expect(planPressure(PLAN_TIGHT)).toBe('tight')
    expect(planPressure(140)).toBe('tight')
  })
})

describe('where every sign-in stands', () => {
  /** Two accounts across two harnesses, one reporting nothing, and a window that has reset. */
  const logins = () => [
    source({
      said: { at: NOW - 10 * 60_000, windows: [{ label: '5h', used: 94, resetsAt: NOW + HOUR }] },
    }),
    source({
      harness: 'codex',
      account: 'work',
      said: { at: NOW, windows: [{ label: '5h', used: 30, resetsAt: NOW + 2 * HOUR }] },
    }),
    source({
      account: 'reviews',
      said: { at: NOW - 6 * HOUR, windows: [{ label: '5h', used: 41, resetsAt: NOW - HOUR }] },
    }),
    source({
      harness: 'pi',
      can: 'none',
      pays: 'per-token',
      why: 'prices every turn instead',
      said: null,
    }),
  ]

  it('reads every sign-in, whether or not it has anything to say', () => {
    const report = planReport(logins(), NOW)
    expect(report.signIns.map((one) => one.label)).toEqual([
      'your own sign-in',
      '@work',
      '@reviews',
      'your own sign-in',
    ])
  })

  it('says what is used, what is left and when it comes back', () => {
    const [first] = planReport(logins(), NOW).signIns
    expect(first?.windows).toEqual([
      { label: '5h', used: 94, left: 6, resetsIn: HOUR, pressure: 'tight' },
    ])
    expect(first?.saidAgo).toBe(10 * 60_000)
  })

  it('never turns a sign-in that could not say into one with nothing used', () => {
    const report = planReport(logins(), NOW)
    const quiet = report.signIns.filter((one) => one.pressure === null)
    // Neither is `fine`, which would read as a plan somebody had looked at, and
    // neither has a figure. Each says why, in its harness's own words.
    expect(quiet.map((one) => one.label)).toEqual(['@reviews', 'your own sign-in'])
    expect(quiet.map((one) => one.windows)).toEqual([[], []])
    expect(quiet[0]?.cannotTell).toContain('started over')
    expect(quiet[1]?.cannotTell).toBe('prices every turn instead')
    // And no number anywhere in it is money.
    expect(JSON.stringify(report)).not.toContain('usd')
  })

  it('names the ones at their limit, fullest first', () => {
    const report = planReport(
      [
        ...logins(),
        source({
          account: 'deploys',
          said: { at: NOW, windows: [{ label: '7d', used: 99, resetsAt: NOW + 40 * HOUR }] },
        }),
      ],
      NOW,
    )
    expect(report.pressed.map((one) => one.label)).toEqual(['@deploys', 'your own sign-in'])
  })

  it('offers what else there is, by what is known and never by a guess', () => {
    const report = planReport(logins(), NOW)
    // The one with room first — a figure somebody can act on — then the ones
    // nothing can be said about, a sign-in paid per token ahead of the rest of
    // them because one that is not on a plan has no window to fill. The one at
    // its limit is not offered as somewhere to go.
    expect(report.instead.map((one) => one.label)).toEqual([
      '@work',
      'your own sign-in',
      '@reviews',
    ])
    expect(report.instead.map((one) => one.pays)).toEqual(['plan', 'per-token', 'plan'])
  })

  it('has nothing pressed and nothing to offer when there are no sign-ins', () => {
    expect(planReport([], NOW)).toEqual({ signIns: [], pressed: [], instead: [] })
  })
})

describe('work nobody here asked for, on a full plan', () => {
  const full = source({
    said: { at: NOW, windows: [{ label: '5h', used: 93, resetsAt: NOW + HOUR }] },
  })
  const silent = source({ said: null })
  /** The sign-in the work would run as: Claude Code's own. */
  const claude = { harness: 'claude-code', account: null }
  /** Codex's own sign-in, which every machine lists and Codex declares a plan. */
  const codex = (over: Partial<PlanSource> = {}): PlanSource =>
    source({ harness: 'codex', can: 'anytime', why: null, ...over })

  it('holds scheduled work on a window seen nearly full, and names the setting that does it', () => {
    const held = planTooTight(planStandings([full], NOW), claude, 'scheduled', null)
    expect(held).toEqual({
      kind: 'held',
      because:
        "your own sign-in has used 93% of its 5h window, and what is left of it is not a schedule's to spend while queue.hold_scheduled is on",
    })
    // Outside work is held by the same window, in its own words.
    const outside = planTooTight(planStandings([full], NOW), claude, 'outside', null)
    expect(outside?.kind).toBe('held')
    expect(outside?.because).toContain('a request from outside')
  })

  it('does not hold scheduled work where nobody can say yet, or it would never start again', () => {
    // After a restart a plan says nothing until an agent has run on it: held
    // on unknown, the only work a quiet machine makes could never start.
    expect(planTooTight(planStandings([silent], NOW), claude, 'scheduled', null)).toBeNull()
    // And a full window beside another sign-in that cannot say still holds.
    const beside = planStandings([codex({ said: null }), full], NOW)
    expect(planTooTight(beside, claude, 'scheduled', null)?.kind).toBe('held')
  })

  it('lets one request from outside through while nobody can say, and says that is why', () => {
    // The same restart, on a box whose only work comes from outside: holding
    // every one on unknown held the very start that would make it known.
    const through = planTooTight(planStandings([silent], NOW), claude, 'outside', null)
    expect(through?.kind).toBe('probe')
    expect(through?.because).toContain('your own sign-in says it while one of its agents replies')
    expect(through?.because).toContain('let through as the one request from outside')
  })

  it('has any other request from outside wait for the one running, while nobody can say', () => {
    const waits = planTooTight(planStandings([silent], NOW), claude, 'outside', 'app/req-1')
    // A wait and not a hold: nobody has to answer it, and it names the one it waits for.
    expect(waits?.kind).toBe('waits')
    expect(waits?.because).toContain('this waits for app/req-1')
  })

  it('holds outside work on a window seen nearly full even where another plan is unknown', () => {
    // What is known is the ordinary rule, and nothing is let through to spend it.
    for (const probing of [null, 'app/req-1']) {
      const held = planTooTight(
        planStandings([codex({ said: null }), full], NOW),
        claude,
        'outside',
        probing,
      )
      expect(held?.kind).toBe('held')
      expect(held?.because).toContain('93%')
    }
  })

  it('runs outside work as ordinary once the plan is known and has room', () => {
    const roomy = source({
      said: { at: NOW, windows: [{ label: '5h', used: 20, resetsAt: NOW + HOUR }] },
    })
    // Not one at a time any more: the window is seen, and it has room.
    expect(planTooTight(planStandings([roomy], NOW), claude, 'outside', 'app/req-1')).toBeNull()
  })

  it('does not hold below the line, nor on a sign-in billed per token', () => {
    const warm = source({
      said: { at: NOW, windows: [{ label: '5h', used: PLAN_TIGHT - 1, resetsAt: NOW + HOUR }] },
    })
    expect(planTooTight(planStandings([warm], NOW), claude, 'scheduled', null)).toBeNull()
    expect(
      planTooTight(planStandings([{ ...full, pays: 'per-token' }], NOW), claude, 'scheduled', null),
    ).toBeNull()
    // Nor does a sign-in billed per token that cannot say, on outside work.
    const unsaid = { ...silent, pays: 'per-token' as const }
    expect(planTooTight(planStandings([unsaid], NOW), claude, 'outside', null)).toBeNull()
  })

  it('does not hold Claude Code work on a box where Codex cannot say', () => {
    // Codex not installed, or never signed in: its own sign-in is listed on
    // every machine and is a plan, and it never says anything. Read as the
    // plan of every start, that ran requests from outside one at a time for good.
    const roomy = source({
      said: { at: NOW, windows: [{ label: '5h', used: 20, resetsAt: NOW + HOUR }] },
    })
    const box = planStandings([roomy, codex({ said: null })], NOW)
    for (const probing of [null, 'app/req-1']) {
      expect(planTooTight(box, claude, 'outside', probing)).toBeNull()
    }
    expect(planTooTight(box, claude, 'scheduled', null)).toBeNull()
    // And where Claude Code cannot say either, what is let through names its own plan.
    const restarted = planStandings([silent, codex({ said: null })], NOW)
    const through = planTooTight(restarted, claude, 'outside', null)
    expect(through?.kind).toBe('probe')
    expect(through?.because.startsWith('your own sign-in ')).toBe(true)
  })

  it('does not hold Claude Code work on a Codex window seen nearly full', () => {
    const roomy = source({
      said: { at: NOW, windows: [{ label: '5h', used: 20, resetsAt: NOW + HOUR }] },
    })
    const box = planStandings(
      [
        roomy,
        codex({ said: { at: NOW, windows: [{ label: '5h', used: 97, resetsAt: NOW + HOUR }] } }),
      ],
      NOW,
    )
    expect(planTooTight(box, claude, 'outside', null)).toBeNull()
    expect(planTooTight(box, claude, 'scheduled', null)).toBeNull()
    // Work that would run on Codex is held by it, as ever.
    const onCodex = { harness: 'codex', account: null }
    expect(planTooTight(box, onCodex, 'scheduled', null)?.because).toContain(
      'your own sign-in has used 97% of its 5h window',
    )
  })

  it('reads the account the work runs as, and not its harness’s own sign-in beside it', () => {
    const work = source({ account: 'work', said: null })
    const box = planStandings([full, work], NOW)
    // The own sign-in is nearly full; the account the start runs as cannot say.
    const said = planTooTight(box, { harness: 'claude-code', account: 'work' }, 'outside', null)
    expect(said?.kind).toBe('probe')
    expect(said?.because.startsWith('@work ')).toBe(true)
  })

  it('says nothing where nobody could say which sign-in the start would run as', () => {
    expect(planTooTight(planStandings([full], NOW), null, 'scheduled', null)).toBeNull()
    expect(planTooTight(planStandings([silent], NOW), null, 'outside', null)).toBeNull()
  })
})

describe('what a window is called', () => {
  it('is how long it is, whichever slot a harness filed it under', () => {
    expect(windowLabel(300)).toBe('5h')
    expect(windowLabel(10_080)).toBe('7d')
    // The ChatGPT free plan's one window, as Codex's app server answered it live.
    expect(windowLabel(43_200)).toBe('30d')
    expect(windowLabel(90)).toBe('90m')
  })

  it('is no length at all where none was said, rather than a guess', () => {
    expect(windowLabel(0)).toBe('—')
    expect(windowLabel(Number.NaN)).toBe('—')
  })

  it('says a lone thirty-day window as thirty days wherever a share of it is said', () => {
    expect(windowUsed({ minutes: 43_200, used: 4.4 })).toBe('4% of 30d')
    const lone = source({
      harness: 'codex',
      said: {
        at: NOW,
        windows: [{ label: windowLabel(43_200), used: 95, resetsAt: NOW + 20 * 24 * HOUR }],
      },
    })
    const held = planTooTight(
      planStandings([lone], NOW),
      { harness: 'codex', account: null },
      'outside',
      null,
    )
    expect(held?.because).toContain('your own sign-in has used 95% of its 30d window')
  })
})

describe('how close a plan ran to its ceiling', () => {
  const said = (
    at: number,
    windows: unknown,
    detail: Record<string, unknown> = { harness: 'claude-code' },
    run = 'app/a/agent',
  ): TadeEvent => ({
    seq: 0,
    ts: new Date(at).toISOString(),
    type: 'plan_said',
    urgency: 'routine',
    task: 'app/a',
    lane: null,
    run,
    detail: { at, windows, ...detail },
  })

  it('keeps the fullest each window of each sign-in was seen, fullest first', () => {
    const peaks = planPeaksFrom([
      said(NOW - 3 * HOUR, [
        { minutes: 300, used: 40, resetsAt: NOW },
        { minutes: 10_080, used: 30, resetsAt: NOW },
      ]),
      said(NOW - 2 * HOUR, [
        { minutes: 300, used: 91, resetsAt: NOW },
        { minutes: 10_080, used: 33, resetsAt: NOW },
      ]),
      // A window that started over reads lower, and is not the peak.
      said(NOW - HOUR, [{ minutes: 300, used: 5, resetsAt: NOW + 4 * HOUR }]),
      said(NOW - HOUR, [{ minutes: 10_080, used: 80 }], { harness: 'codex', account: 'work' }),
    ])
    expect(
      peaks.map(({ harness, account, label, used, at, pressure }) => ({
        who: planLabel({ harness, account }),
        label,
        used,
        at,
        pressure,
      })),
    ).toEqual([
      { who: 'your own sign-in', label: '5h', used: 91, at: NOW - 2 * HOUR, pressure: 'tight' },
      { who: '@work', label: '7d', used: 80, at: NOW - HOUR, pressure: 'warm' },
      { who: 'your own sign-in', label: '7d', used: 33, at: NOW - 2 * HOUR, pressure: 'fine' },
    ])
  })

  it('reads only what was said inside the range, by when the service said it', () => {
    const peaks = planPeaksFrom(
      [
        said(NOW - 30 * HOUR, [{ minutes: 300, used: 99 }]),
        said(NOW - HOUR, [{ minutes: 300, used: 12 }]),
      ],
      { since: NOW - 24 * HOUR },
    )
    expect(peaks.map((one) => one.used)).toEqual([12])
  })

  it('takes the sign-in a line did not carry from the run that wrote it', () => {
    const peaks = planPeaksFrom([said(NOW, [{ minutes: 300, used: 50 }], {})], {
      since: 0,
      runs: new Map([['app/a/agent', { harness: 'codex', account: 'work', provider: 'openai' }]]),
    })
    expect(peaks[0]).toMatchObject({ harness: 'codex', account: 'work' })
  })

  it('skips a reading that is not one, rather than drawing it as nought', () => {
    const peaks = planPeaksFrom([
      said(NOW, 'not a list'),
      said(NOW, [
        null,
        { minutes: 0, used: 50 },
        { minutes: 300, used: Number.NaN },
        { minutes: 300 },
      ]),
    ])
    expect(peaks).toEqual([])
  })
})

describe('whose subscription a plan is', () => {
  it('carries the mark from its source, whatever can be said of its windows', () => {
    expect(planStandings([source({ identity: '0123456789abcdef' })], NOW)[0]?.identity).toBe(
      '0123456789abcdef',
    )
    expect(
      planStandings([source({ identity: '0123456789abcdef', said: null })], NOW)[0]?.identity,
    ).toBe('0123456789abcdef')
    expect(planStandings([source()], NOW)[0]).not.toHaveProperty('identity')
  })
})

describe('what a plan was last heard to say', () => {
  // Three lines as `notePlan` writes them, taken from a real journal: a Claude
  // Code sign-in that told only its week, and an added account that told its
  // session and its week. Nothing is talking to either now.
  const line = (seq: number, detail: Record<string, unknown>): TadeEvent => ({
    seq,
    ts: new Date(Number(detail.at)).toISOString(),
    type: 'plan_said',
    urgency: 'routine',
    task: 'app/a',
    lane: null,
    run: 'app/a/agent',
    detail,
  })
  const SESSION_ENDS = 1_797_462_600_000
  const WEEK_ENDS = 1_797_922_800_000
  const journal: TadeEvent[] = [
    line(2_351_735, {
      at: 1_797_446_876_739,
      windows: [
        { minutes: 300, used: 0, resetsAt: SESSION_ENDS },
        { minutes: 10_080, used: 99, resetsAt: WEEK_ENDS },
      ],
      harness: 'claude-code',
      account: 'work',
      provider: 'anthropic',
    }),
    line(2_352_810, {
      at: 1_797_447_745_114,
      windows: [{ minutes: 10_080, used: 11, resetsAt: 1_798_005_600_000 }],
      harness: 'claude-code',
      provider: 'anthropic',
    }),
    // Written later, said earlier: the service's moment decides, not the line's.
    line(2_352_811, {
      at: 1_797_447_668_990,
      windows: [{ minutes: 10_080, used: 10, resetsAt: 1_798_005_600_000 }],
      harness: 'claude-code',
      provider: 'anthropic',
    }),
    // Nobody's: a reading on the wrong sign-in is worse than none.
    line(2_352_812, { at: 1_797_447_800_000, windows: [{ minutes: 300, used: 70 }] }),
    // Not a reading.
    line(2_352_813, { at: 1_797_447_900_000, windows: 'no', harness: 'codex' }),
  ]
  // Lines an older Tade wrote as Claude Code's, read as the durable sign-in they are now.
  const said = plansSaidFrom(journal)
  const sources = (): PlanSource[] => [
    source({ harness: 'durable', said: said.get(planKey('durable', null)) ?? null }),
    source({
      harness: 'durable',
      account: 'work',
      said: said.get(planKey('durable', 'work')) ?? null,
    }),
  ]
  // An hour after the session window came back, with nothing said since.
  const LATER = SESSION_ENDS + HOUR

  it('keeps the newest reading of each sign-in, marked remembered, and nobody’s at all', () => {
    expect([...said.keys()].sort()).toEqual(
      [planKey('durable', null), planKey('durable', 'work')].sort(),
    )
    expect(said.get(planKey('durable', null))).toEqual({
      at: 1_797_447_745_114,
      windows: [{ label: '7d', used: 11, resetsAt: 1_798_005_600_000 }],
      remembered: true,
    })
    expect(said.get(planKey('durable', 'work'))?.windows.map((one) => one.label)).toEqual([
      '5h',
      '7d',
    ])
  })

  it('carries a reading forward: what is still running keeps its share, what started over reads reset', () => {
    const [own, work] = planStandings(sources(), LATER)
    expect(own).toMatchObject({
      remembered: true,
      at: 1_797_447_745_114,
      cannotTell: null,
      windows: [{ label: '7d', used: 11 }],
    })
    expect(own).not.toHaveProperty('reset')
    // The session's 0% belonged to a window that is gone: said as reset, with
    // when, and never as the figure it had — nor as a fresh nought.
    expect(work?.windows.map((one) => [one.label, one.used])).toEqual([['7d', 99]])
    expect(work?.reset).toEqual([{ label: '5h', resetAt: SESSION_ENDS }])
  })

  it('says every window started over as reset, and still cannot tell what is used now', () => {
    const [, work] = planStandings(sources(), WEEK_ENDS + HOUR)
    expect(work?.windows).toEqual([])
    expect(work?.cannotTell).toContain('started over')
    expect(work?.reset?.map((one) => one.label)).toEqual(['5h', '7d'])
    expect(work?.remembered).toBe(true)
  })

  it('tells the orchestrator it is remembered, how old it is and what reset since', () => {
    const [own, work] = planReport(sources(), LATER).signIns
    expect(own).toMatchObject({ remembered: true, saidAgo: LATER - 1_797_447_745_114, reset: [] })
    expect(work).toMatchObject({
      remembered: true,
      pressure: 'tight',
      reset: [{ label: '5h', ago: HOUR }],
    })
    // A reading a harness holds now is not remembered.
    expect(planReport([source()], NOW).signIns[0]).toMatchObject({ remembered: false, reset: [] })
  })

  it('holds work on a remembered reading that was nearly full, and never reads one as room', () => {
    const standings = planStandings(sources(), LATER)
    const work = { harness: 'durable', account: 'work' }
    const own = { harness: 'durable', account: null }
    expect(planTooTight(standings, work, 'outside', null)?.kind).toBe('held')
    expect(planTooTight(standings, work, 'scheduled', null)?.kind).toBe('held')
    // 11% a while ago is at least 11% now, and how much more nobody has said:
    // a request from outside goes one at a time, as for a plan nobody knows.
    const outside = planTooTight(standings, own, 'outside', null)
    expect(outside?.kind).toBe('probe')
    expect(outside?.because).toContain('remembers')
    expect(planTooTight(standings, own, 'outside', 'app/other')?.kind).toBe('waits')
    // The person's own schedules are not held by it, as for any plan not nearly full.
    expect(planTooTight(standings, own, 'scheduled', null)).toBeNull()
  })
})
