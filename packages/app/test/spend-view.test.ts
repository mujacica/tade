import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui'
import { noSpend, type PlanSource, type TadeEvent } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { drawPanel, type PanelContext } from '../src/panels/context.ts'
import { type SpendPanel, spendPanel } from '../src/panels/spend/state.ts'
import { nameLines, SPEND_WIDTH, spendColumns } from '../src/panels/spend/view.ts'
import { COLOUR } from '../src/skin.ts'
import { apiKeyRows, type SpendBy, spendView } from '../src/spend.ts'

// What the Spend table has to be true at every width.
//
// The goldens say what it looks like on the terminal they were drawn on; these
// say what holds on every other one — that a name is never cut without saying
// so, never runs into the column beside it, and that the whole of it is
// reachable somewhere on the row. Two rows that read `openrouter/anthrop` and
// `anthropic/claude-o`, hard against the next column, is what these are for.

const NOW = Date.parse('2026-09-13T12:00:00.000Z')

let seq = 0
const usage = (over: Partial<TadeEvent> & { detail?: Record<string, unknown> } = {}): TadeEvent =>
  ({
    seq: ++seq,
    ts: '2026-09-13T11:00:00.000Z',
    type: 'usage',
    urgency: 'routine',
    task: 'checkout/refunds',
    lane: null,
    run: 'r1',
    ...over,
    detail: { model: 'claude-opus-5', tokens: 1000, usd: 1, priced: 'exact', ...over.detail },
  }) as TadeEvent

const run = (
  type:
    | 'run_started'
    | 'run_exited'
    | 'run_model'
    | 'turn_started'
    | 'turn_done'
    | 'commit_seen'
    | 'said',
  over: Partial<TadeEvent> & { detail?: Record<string, unknown> } = {},
): TadeEvent =>
  ({
    seq: ++seq,
    ts: '2026-09-13T11:00:00.000Z',
    type,
    urgency: 'notable',
    task: 'checkout/refunds',
    lane: null,
    run: 'r1',
    ...over,
    detail: { ...over.detail },
  }) as TadeEvent

/**
 * A morning across three routes to one model: a subscription, an API key and a
 * router. The same weights, three different bills — which is the whole reason
 * the last three facets exist.
 */
const THREE_ROUTES: TadeEvent[] = [
  usage({
    run: 'r1',
    task: 'checkout/refunds',
    detail: {
      model: 'claude-opus-5',
      harness: 'claude-code',
      tokens: 400_000,
      usd: 0.5,
      priced: 'estimate',
    },
  }),
  usage({
    run: 'r2',
    task: 'checkout/stripe-v15',
    detail: {
      model: 'anthropic/claude-opus-5',
      harness: 'pi',
      provider: 'anthropic',
      tokens: 300_000,
      usd: 1.25,
      priced: 'exact',
    },
  }),
  usage({
    run: 'r3',
    task: 'search/pagination',
    detail: {
      model: 'openrouter/anthropic/claude-opus-5',
      harness: 'pi',
      account: 'work',
      provider: 'openrouter',
      tokens: 200_000,
      usd: 0.75,
      priced: 'exact',
    },
  }),
]

const viewBy = (
  by: SpendBy,
  events: readonly TadeEvent[] = THREE_ROUTES,
  runs: TadeEvent[] = [],
  plan: PlanSource[] = [],
) =>
  spendView(events, {
    window: 'today',
    by,
    now: NOW,
    openedAt: NOW - 3_600_000,
    projects: ['checkout', 'search'],
    budgets: {},
    runs,
    plan,
  })

/**
 * A subscription's turn with its tokens broken down by kind, which is what a
 * harness on a plan actually writes: the four counts, no money at all, and the
 * word that says it could not price one.
 */
const onPlan = (over: Record<string, unknown> = {}): TadeEvent =>
  usage({
    run: 'r7',
    task: 'checkout/refunds',
    detail: {
      model: 'claude-opus-5',
      harness: 'claude-code',
      priced: 'none',
      input: 200_000,
      output: 40_000,
      cacheRead: 660_000,
      cacheWrite: 0,
      tokens: 900_000,
      usd: 0,
      ...over,
    },
  })

/** Claude Code's own sign-in, most of a five-hour window gone. */
const claudePlan: PlanSource[] = [
  {
    harness: 'claude-code',
    account: null,
    can: 'while-working',
    pays: 'plan',
    why: null,
    said: { at: NOW - 60_000, windows: [{ label: '5h', used: 78, resetsAt: NOW + 3_600_000 }] },
  },
]

/**
 * What the Spend panel reads of the window, and nothing else.
 *
 * Cast rather than filled in: a panel is handed the whole of `PanelContext`
 * and this one reads seven fields of it, so a literal with the other fifty in
 * it is fifty lines saying which parts of the window the page does *not* care
 * about — and the next field anybody adds to the window breaks a test about
 * money.
 */
const context = (over: Partial<PanelContext> = {}): PanelContext =>
  ({
    width: 120,
    // Tall enough for the whole page — the plans, keys and budgets are under
    // the tiles, the chart and the ranking, in the one scroll area.
    height: 120,
    skin: COLOUR,
    pointer: { hover: null, pressed: null },
    spend: null,
    panes: [],
    project: 'checkout',
    ...over,
  }) as PanelContext

const drawn = (by: SpendBy, width: number, events: readonly TadeEvent[] = THREE_ROUTES) => {
  const panel: SpendPanel = { ...spendPanel(), by }
  return drawPanel(panel, context({ width, spend: viewBy(by, events) })).panel.rows.map((row) =>
    stripTerminalSequences(row),
  )
}

/**
 * A drawn row without the box around it — nor the column its scrollbar takes.
 *
 * Every panel keeps that column whether or not there is anything to scroll, so
 * what is inside the box stops one cell short of its right border.
 */
const unboxed = (row: string) => row.replace(/^[^\S\n]*│/, '').replace(/[▕█┆]?│[^\S\n]*$/, '')
const inside = (row: string) => unboxed(row).trim()

/** The widths worth trying: from a terminal nobody should use to a wide one. */
const WIDTHS = [48, 56, 64, 72, 80, 96, 120, 160]

describe('grouping what it cost', () => {
  it('tells three routes to one model apart by harness, sign-in and provider', () => {
    // One model, so one row: `claude-opus-5`, `anthropic/claude-opus-5` and
    // `openrouter/anthropic/claude-opus-5` are the same weights spelled by
    // three harnesses, and added up by the string one agent became three.
    expect(viewBy('model').rows.map((row) => [row.label, row.tokens])).toEqual([
      ['claude-opus-5', 900_000],
    ])
    // What differs is the route, and that is what the three facets below say.

    const harness = viewBy('harness').rows
    expect(harness.map((row) => [row.label, row.usd])).toEqual([
      ['pi', 2],
      // Its plan paid for it, so it spent 400k tokens and no money at all.
      ['claude-code', 0],
    ])
    // By the account, never the harness: two own sign-ins read the same.
    expect(viewBy('account').rows.map((row) => row.label)).toEqual(['default', '@work', 'default'])
    // Claude Code's turn lands under the provider Claude Code reaches, which
    // is the harness's own answer and not the route's: the route on the
    // machine this was reported from asked for `openrouter` beside
    // `harness: claude-code`, and that is not a route Claude Code can take.
    expect(viewBy('provider').rows.map((row) => [row.label, row.usd, row.tokens])).toEqual([
      ['anthropic', 1.25, 700_000],
      ['openrouter', 0.75, 200_000],
    ])
  })

  it('files a run under the provider its harness reaches, not the one a route wished for', () => {
    // The journal this was reported from: `workers.routes.default` held
    // `provider: openrouter` beside `harness: claude-code`, so eleven thousand
    // Claude Code turns were written down as having gone through a router
    // Claude Code cannot reach. The wish cannot be unwritten; it is not
    // believed.
    const wished = [
      usage({
        run: 'r1',
        detail: { model: 'claude-opus-5', harness: 'claude-code', provider: 'openrouter' },
      }),
    ]
    expect(viewBy('provider', wished).rows.map((row) => row.label)).toEqual(['anthropic'])
  })

  it('leaves a routing harness the provider that was recorded for it', () => {
    // pi is the harness that really routes, so what the route recorded is the
    // fact and nothing overrules it.
    const routed = [
      usage({ run: 'r1', detail: { harness: 'pi', provider: 'openrouter', priced: 'exact' } }),
    ]
    expect(viewBy('provider', routed).rows.map((row) => row.label)).toEqual(['openrouter'])
  })

  it('reads the facets off the run when the usage event carries none', () => {
    const events = [usage({ run: 'r7', detail: { usd: 2, priced: 'exact' } })]
    const runs = [
      run('run_started', { run: 'r7', detail: { adapter: 'codex', account: 'work' } }),
      run('run_exited', { run: 'r7' }),
    ]
    expect(viewBy('harness', events, runs).rows.map((row) => row.label)).toEqual(['codex'])
    expect(viewBy('account', events, runs).rows.map((row) => row.label)).toEqual(['@work'])
  })

  it('names an unrecorded row as that, rather than as a thing that does not exist', () => {
    const events = [usage({ run: null, detail: { model: undefined, usd: 0, tokens: 500 } })]
    const [row] = viewBy('model', events).rows
    // The name and nothing else: a sentence under it saying no model was
    // written down is read four hundred times and wanted once.
    expect(row?.label).toBe('not recorded')
  })

  it('names the harness’s own sign-in by the name somebody gave it, as the plan list does', () => {
    const own: PlanSource = {
      harness: 'pi',
      account: null,
      ownName: 'sentry',
      can: 'none',
      pays: 'per-token',
      why: null,
      said: null,
    }
    const view = viewBy(
      'account',
      [usage({ detail: { harness: 'pi', usd: 1, priced: 'exact' } })],
      [],
      [own],
    )
    expect(view.rows.map((row) => row.label)).toEqual(['@sentry'])
    expect(view.plan.map((row) => row.label)).toEqual(['@sentry'])
  })

  it("names the harness's own sign-in as its own, not as an account", () => {
    const [row] = viewBy('account', [
      usage({ detail: { harness: 'pi', usd: 1, priced: 'exact' } }),
    ]).rows
    expect(row?.label).toBe('default')
  })

  it('puts an agent\u2019s hours and its money in the same row', () => {
    // The shape of the journal this was reported from: money written under
    // every spelling there is, runs timed under a fourth, and 86 of 161 runs
    // that named no model at all. It drew four model rows, one carrying
    // 742.8M tokens and another 12d 8h of runtime with 17M beside it, and an
    // `unknown` row holding 18h 48m of nobody's hours.
    const hour = 3_600_000
    const ran = (id: string, over: Record<string, unknown> = {}) => [
      run('run_started', { run: id, task: `checkout/${id}`, ...over }),
      run('run_exited', {
        run: id,
        task: `checkout/${id}`,
        ts: new Date(NOW - hour).toISOString(),
      }),
    ]
    const spent = (id: string, model: string | undefined) =>
      usage({ run: id, task: `checkout/${id}`, detail: { model, tokens: 1000, usd: 1 } })
    const runs = [
      // Asked for one spelling, billed under another: one agent, one row.
      ...ran('r1', {
        ts: new Date(NOW - 3 * hour).toISOString(),
        detail: { model: 'anthropic/claude-opus-5' },
      }),
      // Nothing asked for — pi picks by what you are signed in to — and what
      // it picked said so before it did any work.
      ...ran('r2', { ts: new Date(NOW - 3 * hour).toISOString() }),
      run('run_model', {
        run: 'r2',
        task: 'checkout/r2',
        ts: new Date(NOW - 3 * hour).toISOString(),
        detail: { model: 'claude-opus-5', modelId: 'openrouter/anthropic/claude-opus-5' },
      }),
      // And one nothing ever said anything about.
      ...ran('r3', { ts: new Date(NOW - 3 * hour).toISOString() }),
    ]
    const view = spendView(
      [spent('r1', 'claude-opus-5'), spent('r2', 'openrouter/anthropic/claude-opus-5')],
      {
        window: 'today',
        by: 'model',
        now: NOW,
        openedAt: NOW - 4 * hour,
        projects: ['checkout'],
        budgets: {},
        runs,
      },
    )
    expect(view.rows.map((row) => row.label)).toEqual(['claude-opus-5', 'not recorded'])
    const [model, nobody] = view.rows
    // One row holding both halves of both agents, rather than four holding one
    // half each.
    expect(model?.tokens).toBe(2000)
    expect(model?.runtime?.ms).toBe(4 * hour)
    expect(model?.runtime?.runs).toBe(2)
    // What is genuinely unknown stays unknown, and says which it is.
    expect(nobody?.runtime?.ms).toBe(2 * hour)
    expect(nobody?.tokens).toBe(0)
  })

  it('keeps priced money apart from estimated, on the row and in the total', () => {
    // A harness that estimates against an API key is estimating a bill
    // somebody gets, so it is money and is marked as money nobody priced.
    const view = viewBy('harness', [
      ...THREE_ROUTES,
      usage({
        run: 'r4',
        task: 'checkout/refunds',
        detail: {
          model: 'claude-opus-5',
          harness: 'claude-code',
          account: 'billed',
          tokens: 50_000,
          usd: 0.5,
          priced: 'estimate',
        },
      }),
    ])
    expect(view.rows.find((row) => row.label === 'pi')?.priced).toBe('exact')
    expect(view.rows.find((row) => row.label === 'claude-code')?.priced).toBe('estimate')
    expect(view.priced).toBe('mixed')
    expect(view.usdExact).toBe(2)
    expect(view.usdEstimated).toBe(0.5)
  })

  it('counts a plan\u2019s own turns as tokens and never as dollars', () => {
    // $954 of "spend" on a plan that charges a flat fee is a number that means
    // nothing added to a figure that means something: Claude Code's estimate
    // is its guess at what an API would have charged, and on a subscription
    // nobody is charged it. What was used up is the plan's windows, which are
    // their own list and in no total here.
    const plan = [
      usage({
        run: 'r1',
        detail: {
          model: 'claude-opus-5',
          harness: 'claude-code',
          tokens: 900_000,
          usd: 954.51,
          priced: 'estimate',
        },
      }),
    ]
    const view = viewBy('harness', plan)
    expect(view.usd).toBe(0)
    expect(view.usdEstimated).toBe(0)
    expect(view.hasCost).toBe(false)
    expect(view.priced).toBe('none')
    // The effort is still effort, and is still where it went.
    expect(view.tokens).toBe(900_000)
    expect(view.rows.map((row) => [row.label, row.tokens])).toEqual([['claude-code', 900_000]])
  })
})

// What a subscription's turns would have cost at list price. The figure people
// leave Tade to go and run `ccusage` for — and the one thing it may never be is
// a bill, because a plan pays a flat fee and nobody is charged this.
describe('what a plan’s turns would have cost', () => {
  it('estimates them from the tokens, and puts none of it in the money', () => {
    const view = viewBy('harness', [onPlan()], [], claudePlan)
    // 200k input at $5, 40k output at $25, 660k cache reads at 50¢ — each kind
    // at its own rate, which is where a long run's figure actually comes from.
    expect(view.usdOnPlan).toBeCloseTo(1 + 1 + 0.33, 6)
    expect(view.onPlan).toBe('listed')
    // And every money figure on the page is untouched by it.
    expect(view.usd).toBe(0)
    expect(view.usdListed).toBe(0)
    expect(view.hasCost).toBe(false)
    expect(view.priced).toBe('none')
  })

  it('gives a Codex subscription the same figure, for the same reason', () => {
    const view = viewBy(
      'harness',
      [
        onPlan({
          model: 'gpt-5.3-codex',
          harness: 'codex',
          input: 1_000_000,
          output: 0,
          cacheRead: 0,
          tokens: 1_000_000,
        }),
      ],
      [],
      claudePlan,
    )
    expect(view.usdOnPlan).toBeCloseTo(1.75, 6)
    expect(view.usd).toBe(0)
  })

  it('leaves an API-key run the harness’s own figure, and estimates nothing beside it', () => {
    const view = viewBy(
      'harness',
      [onPlan({ account: 'work', priced: 'estimate', usd: 2.5 })],
      [],
      claudePlan,
    )
    expect(view.usd).toBe(2.5)
    expect(view.usdEstimated).toBe(2.5)
    expect(view.priced).toBe('estimate')
    expect(view.usdOnPlan).toBe(0)
    expect(view.onPlan).toBe('none')
  })

  it('puts each sign-in’s own figure beside its own bar, and leaves the bar alone', () => {
    const view = viewBy('harness', [onPlan()], [], claudePlan)
    const row = view.plan.find((one) => one.label === 'default')
    expect(row?.usdOnPlan).toBeCloseTo(2.33, 6)
    expect(row?.onPlan).toBe('listed')
    // The plan's own currency is untouched: the same windows, the same share,
    // the same reset. Money and a plan have no rate between them, and a figure
    // in dollars appearing beside one may not change what it says.
    expect(row?.windows).toEqual([{ label: '5h', used: 78, resetsIn: 3_600_000 }])
    expect(row?.cannotTell).toBeNull()
  })

  it('draws a plan’s estimate as a floor where some of its turns had no rate', () => {
    const view = viewBy(
      'harness',
      [onPlan(), onPlan({ model: 'some-model-nobody-published', tokens: 5_000 })],
      [],
      claudePlan,
    )
    expect(view.onPlan).toBe('partly')
    expect(view.usdOnPlan).toBeCloseTo(2.33, 6)
  })

  it('says it on the row it belongs to, and in no total on the page', () => {
    // Where the money column has nothing to put, this is what it says instead.
    // It used to read `—` here and carry the whole morning's figure on a line
    // above the table, which is a cost nobody can attribute to an agent by eye
    // — the hole people leave Tade to go and run `ccusage` for.
    const row = drawn('harness', 96, [onPlan()]).find(
      (one) => one.includes('claude-code') && one.includes('900k'),
    )
    expect(row).toContain('≈$2.33')
    // And every total is untouched: nobody is billed a plan per turn, so the
    // figure at the head of the page is still `—` and still says nothing.
    const head = drawn('harness', 96, [onPlan()])[1] ?? ''
    expect(head).toContain('—')
    expect(head).not.toContain('2.33')
  })

  it('says a figure nobody is charged more quietly than one somebody is', () => {
    // Both carry `≈` — both are Tade's own arithmetic off the same table of
    // rates — so the mark cannot be what tells them apart. Codex on an API key
    // is a bill nobody wrote down; a plan is no bill at all, and is a step
    // quieter for it.
    const panel: SpendPanel = { ...spendPanel(), by: 'harness' }
    const rows = drawPanel(
      panel,
      context({
        width: 96,
        spend: viewBy('harness', [
          onPlan(),
          usage({
            run: 'r8',
            detail: {
              model: 'gpt-5.3-codex',
              harness: 'codex',
              account: 'work',
              priced: 'none',
              input: 1_000_000,
              tokens: 1_000_000,
              usd: 0,
            },
          }),
        ]),
      }),
    ).panel.rows
    const toneOf = (label: string) =>
      Number(rows.find((row) => row.includes(label))?.match(/38;5;(\d+)m\s*≈\$/)?.[1] ?? 0)
    expect(toneOf('codex')).toBeGreaterThan(0)
    expect(toneOf('claude-code')).toBeGreaterThan(0)
    // Dimmer is a lower step in the window's greys, and it is never the only
    // thing that says which: the PLAN list below names every sign-in a plan
    // pays for, and the plain skin still has that.
    expect(toneOf('claude-code')).toBeLessThan(toneOf('codex'))
  })

  it('draws the estimate beside the bar of the sign-in it belongs to', () => {
    const panel: SpendPanel = { ...spendPanel(), by: 'harness' }
    const rows = drawPanel(
      panel,
      context({ width: 96, spend: viewBy('harness', [onPlan()], [], claudePlan) }),
    ).panel.rows.map((row) => stripTerminalSequences(row))
    const bar = rows.find((row) => row.includes('default') && row.includes('78%'))
    expect(bar).toContain('≈$2.33 at list')
  })

  it('keeps the figure where the panel is narrow, because it is a figure', () => {
    // The COST column is one of the fixed ones and is the last thing the table
    // gives up — the share meter goes first, then the model, then the name
    // wraps. So the figure a person came for is on its row at every width the
    // table's own columns still fit in, which is everything but the narrowest
    // terminal anybody should be reading a table on.
    for (const width of WIDTHS.filter((one) => one >= 64)) {
      expect(drawn('harness', width, [onPlan()]).join('\n'), `at ${width}`).toContain('≈$2.33')
    }
  })

  it('says nothing at all where no plan ran anything', () => {
    const rows = drawn('harness', 96).join('\n')
    expect(rows).not.toContain('at list')
  })
})

// Which sign-in new agents run as, and which projects name one as theirs: the
// Accounts page says it, and the PLAN list is where somebody looks when a plan
// is nearly gone — so it says it there too, in the Accounts page's own mark.
describe('who runs as each sign-in', () => {
  const own: PlanSource = {
    harness: 'claude-code',
    account: null,
    can: 'while-working',
    pays: 'plan',
    why: null,
    said: { at: NOW - 60_000, windows: [{ label: '5h', used: 78, resetsAt: NOW + 3_600_000 }] },
  }
  const two: PlanSource[] = [
    { ...own, uses: { newAgents: true, projects: [] } },
    {
      harness: 'claude-code',
      account: 'work',
      can: 'while-working',
      pays: 'per-token',
      why: null,
      said: null,
      uses: { newAgents: false, projects: ['search', 'infra'] },
    },
  ]
  const plan = () =>
    drawPanel(
      { ...spendPanel(), by: 'harness' },
      context({ width: 120, spend: viewBy('harness', [onPlan()], [], two) }),
    ).panel.rows.map((row) => stripTerminalSequences(row))

  it('carries it from the sign-ins onto the rows, and says nothing it was not told', () => {
    const rows = viewBy('harness', [], [], [...two, { ...own, account: 'old' }]).plan
    expect(rows.map((row) => [row.label, row.uses])).toEqual([
      ['default', { newAgents: true, projects: [] }],
      ['@work', { newAgents: false, projects: ['search', 'infra'] }],
      // Whoever gathered this one could not say, which is not the same as nobody.
      ['@old', null],
    ])
  })

  it('marks the one new agents run as, and names the projects that run as another', () => {
    const rows = plan().map(inside)
    expect(rows.some((row) => /^▸ default\s+5h .*≈\$2\.33 at list$/.test(row))).toBe(true)
    expect(rows.some((row) => /^@work\s+cannot tell$/.test(row))).toBe(true)
    // Under the sign-in they name, and nowhere else.
    const work = rows.findIndex((row) => row.startsWith('@work'))
    expect(rows[work + 1]).toBe('▸ in search, infra')
    expect(rows.filter((row) => row.includes('in search'))).toHaveLength(1)
  })

  it('keeps every name and figure in the column it had, mark or no mark', () => {
    // The mark stands in a column of its own, so a sign-in with it and one
    // without start their names, and what follows the names, in one place —
    // and the projects under a name start where that name does, so they read
    // as that sign-in's rather than as a row of their own.
    const rows = plan()
    const marked = rows.find((row) => /▸ default\s+5h/.test(row)) ?? ''
    const plain = rows.find((row) => /@work\s+cannot tell/.test(row)) ?? ''
    const projects = rows.find((row) => row.includes('in search')) ?? ''
    expect(marked.indexOf('default')).toBeGreaterThan(0)
    expect(marked.indexOf('default')).toBe(plain.indexOf('@work'))
    expect(projects.indexOf('▸')).toBe(plain.indexOf('@work'))
    expect(marked.indexOf('5h')).toBe(plain.indexOf('cannot tell'))
  })

  // What `plansSaidFrom` hands a sign-in after a restart: the last reading in
  // the journal, its session long started over and its week still running.
  const remembered: PlanSource = {
    ...own,
    said: {
      at: NOW - 3 * 3_600_000,
      remembered: true,
      windows: [
        { label: '5h', used: 78, resetsAt: NOW - 3_600_000 },
        { label: '7d', used: 40, resetsAt: NOW + 2 * 86_400_000 },
      ],
    },
  }
  const recalled = (sources: PlanSource[]) =>
    drawPanel(
      { ...spendPanel(), by: 'harness' },
      context({ width: 120, spend: viewBy('harness', [onPlan()], [], sources) }),
    ).panel.rows.map((row) => inside(stripTerminalSequences(row)))

  it('says a remembered reading as at least what it said, and when, never as fresh', () => {
    const rows = recalled([remembered])
    expect(
      rows.some((row) =>
        /^default\s+7d\s+\S+\s+≥40%\s+resets in 2d 0h\s+recalled 3h ago\s+≈\$2\.33 at list$/.test(
          row,
        ),
      ),
    ).toBe(true)
    expect(rows.some((row) => row.includes('said 3h'))).toBe(false)
  })

  it('says a window that started over since the reading as reset, never as its old share', () => {
    const rows = recalled([remembered])
    expect(rows.some((row) => /^5h\s+reset\s+1h 0m ago$/.test(row))).toBe(true)
    expect(rows.some((row) => row.includes('78%'))).toBe(false)
    // Every window started over: each is still said as reset, rather than the
    // sign-in going back to `cannot tell` as if nothing had ever been said.
    const gone = recalled([
      {
        ...remembered,
        said: {
          at: NOW - 9 * 86_400_000,
          remembered: true,
          windows: [{ label: '7d', used: 40, resetsAt: NOW - 2 * 86_400_000 }],
        },
      },
    ])
    expect(
      gone.some((row) => /^default\s+7d\s+reset\s+2d 0h ago\s+≈\$2\.33 at list$/.test(row)),
    ).toBe(true)
    expect(gone.some((row) => row.includes('cannot tell') || row.includes('40%'))).toBe(false)
  })

  it('keeps the columns it always had where nothing is remembered', () => {
    const held = recalled([own]).find((row) => row.includes('said 1m ago')) ?? ''
    // `said 1m ago` padded to the sixteen columns it always had.
    expect(held).toMatch(/resets in 1h 0m {2}said 1m ago {5}≈\$2\.33 at list$/)
  })
  // Amir's four gauges all said `claude-code`: two sign-ins of one harness must
  // never read as one, at any width the page is drawn at.
  it('names two sign-ins of one harness apart, whole, and marks the orchestrator’s', () => {
    const week = (used: number) => ({
      at: NOW - 60_000,
      windows: [
        { label: '5h', used, resetsAt: NOW + 3_600_000 },
        { label: '7d', used, resetsAt: NOW + 86_400_000 },
      ],
    })
    const signIns: PlanSource[] = [
      { ...own, said: null, uses: { newAgents: false, projects: [] } },
      {
        ...own,
        account: 'personal',
        said: week(93),
        uses: { newAgents: true, projects: [] },
      },
      {
        ...own,
        account: 'vrolta-company',
        said: week(2),
        uses: { newAgents: false, projects: [], orchestrator: true },
      },
    ]
    for (const width of WIDTHS) {
      const rows = drawPanel(
        { ...spendPanel(), by: 'harness' },
        context({ width, spend: viewBy('harness', [onPlan()], [], signIns) }),
      ).panel.rows.map((row) => inside(stripTerminalSequences(row)))
      const plan = rows.slice(rows.indexOf('PLANS'), rows.indexOf('BUDGETS'))
      // The names only: what follows them may be cut at the panel's edge.
      const said = plan.map((row) => row.slice(0, 2 + '@vrolta-company'.length)).join('\n')
      // Each account's name whole, on its own line or beside its harness.
      expect(said, `at ${width}`).toMatch(/@personal/)
      expect(said, `at ${width}`).toMatch(/@vrolta-company/)
      expect(said, `at ${width}`).not.toContain('…')
      const orchestrator = plan.indexOf('orchestrator')
      expect(orchestrator, `at ${width}`).toBeGreaterThan(
        plan.findIndex((row) => row.includes('vrolta')),
      )
      expect(plan.filter((row) => row === 'orchestrator')).toHaveLength(1)
    }
    // Where there is the room — nothing at list after it — each is one name on
    // one line, as `tade_limits` says it.
    const wide = drawPanel(
      { ...spendPanel(), by: 'harness' },
      context({ width: 160, spend: viewBy('harness', [], [], signIns) }),
    ).panel.rows.map((row) => inside(stripTerminalSequences(row)))
    expect(wide.some((row) => /^▸ @personal\s+5h/.test(row))).toBe(true)
    expect(wide.some((row) => /^@vrolta-company\s+5h/.test(row))).toBe(true)
    expect(wide.some((row) => /^default\s+cannot tell/.test(row))).toBe(true)
  })
})

describe('how long a model was working, beside how long its agent was open', () => {
  // Two questions and two columns. A run counts until it stopped, idle time
  // included — an agent that answered at noon and sat in its lane until
  // somebody closed the window ran all afternoon — and what a model *worked*
  // is the turns inside that. Drawn as one figure, the page was answering the
  // second question with the first.
  const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()
  const table = (runs: TadeEvent[]) => {
    const panel: SpendPanel = { ...spendPanel(), by: 'agent' }
    return drawPanel(
      panel,
      context({ width: 120, spend: viewBy('agent', THREE_ROUTES, runs) }),
    ).panel.rows.map((row) => stripTerminalSequences(row))
  }

  it('says both, each in its own word and its own column', () => {
    const rows = table([
      run('run_started', { ts: ago(60) }),
      run('turn_started', { ts: ago(55) }),
      run('turn_done', { ts: ago(35) }),
      run('run_exited', { ts: ago(10) }),
    ])
    // The tile says both, each in its own word: twenty minutes of thinking
    // inside fifty of being there.
    const tile = rows.findIndex((row) => /\b20m\b/.test(row) && !row.includes('refunds'))
    expect(rows[tile + 1]).toContain('agents working')
    expect(rows[tile + 2]).toContain('50m open · 1 run')
    // And on the row, the time that pairs with its money.
    const refunds =
      rows.find((row) => /refunds .*\d%/.test(row) && !row.includes('of tokens')) ?? ''
    expect(refunds).toContain('20m')
  })

  it('says working time is unknown rather than drawing it as nought', () => {
    // Every run of every journal written before Tade recorded when a turn
    // begins: turns with ends and no beginnings. `0s` here would read as an
    // agent that did nothing, which is the opposite of what happened.
    const rows = table([
      run('run_started', { ts: ago(60) }),
      run('turn_done', { ts: ago(35) }),
      run('run_exited', { ts: ago(10) }),
    ])
    // The tile says how long they were open instead, in that word, and never
    // a `0s` of working.
    const tile = rows.findIndex((row) => /\b50m\b/.test(row) && !row.includes('refunds'))
    expect(rows[tile + 1]).toContain('agents open')
    expect(rows.join('\n')).not.toMatch(/\b0s\b/)
    expect(rows.join('\n')).not.toContain('agents working')
    // And the column on the row says nothing rather than a figure, the way the
    // money column does for money nobody priced.
    const refunds =
      rows.find((row) => /refunds .*\d%/.test(row) && !row.includes('of tokens')) ?? ''
    expect(refunds).toContain('—')
  })

  it('marks a figure made of some runs that could say and some that could not', () => {
    const rows = table([
      run('run_started', { ts: ago(60) }),
      run('turn_started', { ts: ago(55) }),
      run('turn_done', { ts: ago(35) }),
      run('run_exited', { ts: ago(30) }),
      run('run_started', { ts: ago(25), run: 'r2', task: 'search/pagination' }),
      run('turn_done', { ts: ago(20), run: 'r2', task: 'search/pagination' }),
      run('run_exited', { ts: ago(10), run: 'r2', task: 'search/pagination' }),
    ])
    // A floor, marked where it is read — the way estimated money is.
    const tile = rows.findIndex((row) => row.includes('≥20m'))
    expect(rows[tile + 1]).toContain('agents working')
  })
})

describe('a long name at any width', () => {
  /**
   * The longest name this table draws, which is a task's: a model is one row
   * under its own name now, so `openrouter/anthropic/claude-opus-5` is never
   * a label — but a name is still the one column that cannot be abbreviated
   * without lying, and an agent's is as long as somebody's title.
   */
  const LONGEST = 'checkout/orchestrator-extension-tools-gap'
  const LONG_NAMES: TadeEvent[] = [usage({ run: 'r9', task: LONGEST })]

  it('never draws a box wider than the terminal', () => {
    for (const width of WIDTHS) {
      const widths = new Set(drawn('model', width).map((row) => visibleWidth(row)))
      expect([...widths], `at ${width}`).toHaveLength(1)
      expect([...widths][0] ?? 0, `at ${width}`).toBeLessThanOrEqual(width)
    }
  })

  it('shows the whole of the longest name, or says it cut it', () => {
    for (const width of WIDTHS) {
      const rows = drawn('agent', width, LONG_NAMES)
      const whole = rows.some((row) => row.includes(LONGEST))
      // Not shown whole means shown in pieces — wrapped onto a second line —
      // and past that ellipsised, which says so. What may never happen is a
      // name that simply stops.
      const pieces = rows.some((row) => row.includes('…')) || wrapped(rows, LONGEST)
      expect(whole || pieces, `at ${width}`).toBe(true)
    }
  })

  it('never lets a name run into the column beside it', () => {
    for (const width of WIDTHS) {
      // The tokens column is the first figure after the name. Every row that
      // has one has at least one clear column before it.
      for (const row of drawn('agent', width, LONG_NAMES)) {
        const at = row.search(/\d+k|\d+\.\d+M/)
        if (at <= 0) continue
        expect(row.slice(Math.max(0, at - 1), at), `at ${width}: ${row}`).toBe(' ')
      }
    }
  })

  it('gives the name the room the model column was wasting', () => {
    // In the Agent view the second column says which model that agent ran on,
    // which is worth its width. Beside a model it repeats the name column, and
    // beside a harness or a provider it averages over rows that ran on many.
    for (const width of WIDTHS) {
      const inner = Math.min(SPEND_WIDTH, width - 4) - 2
      const model = spendColumns(inner, 'model')
      const agent = spendColumns(inner, 'agent')
      expect(model.model, `at ${width}`).toBe(0)
      expect(spendColumns(inner, 'harness').model, `at ${width}`).toBe(0)
      expect(model.name, `at ${width}`).toBeGreaterThanOrEqual(agent.name)
      // Wherever the Agent view can afford that column, the room it costs is
      // room the Model view spends on the name instead.
      if (agent.model > 0) expect(model.name, `at ${width}`).toBeGreaterThan(agent.name)
    }
  })

  it('wraps a name onto a second line before it ellipsises one', () => {
    // Its own string: this is the wrapper, not the table, and what it has to
    // hold is that two lines are tried before anything is thrown away.
    const name = 'openrouter/anthropic/claude-opus-5'
    expect(nameLines(name, 20)).toEqual(['openrouter/anthropic', '/claude-opus-5'])
    // Past two lines it is cut, and the cut is marked.
    const tiny = nameLines(name, 8)
    expect(tiny).toHaveLength(2)
    expect(tiny.at(-1)?.endsWith('…')).toBe(true)
  })

  it('keeps every grouping reachable, however narrow the panel', () => {
    for (const width of WIDTHS) {
      const rows = drawn('agent', width).join('\n')
      for (const label of ['Agent', 'Project', 'Model', 'Sign-in', 'Provider']) {
        expect(rows, `at ${width}`).toContain(label)
      }
      // No Harness tab: there is one, and it is not the person's to read.
      expect(rows, `at ${width}`).not.toContain('Harness')
    }
  })

  it('marks money nobody priced where it is read, and nowhere else', () => {
    const rows = drawn('harness', 96, [
      ...THREE_ROUTES,
      usage({
        run: 'r4',
        detail: {
          model: 'claude-opus-5',
          harness: 'claude-code',
          account: 'billed',
          tokens: 50_000,
          usd: 0.5,
          priced: 'estimate',
        },
      }),
    ]).join('\n')
    // The estimating sign-in's row carries the mark, the pricing one does not,
    // and the total carries it because it holds both.
    expect(rows).toMatch(/~\$0\.50/)
    expect(rows).toMatch(/[^~]\$2\.00/)
    expect(rows).toMatch(/~\$2\.50/)
    // And there is no footnote under the page saying it again: the mark is on
    // the figure, and `tade spend` says the whole of it where somebody asks.
    expect(rows).not.toContain('estimated')
    expect(rows).not.toContain('priced by the harness')
  })

  it('says what the total does not cover on the rows it is missing from', () => {
    // Claude Code's own sign-in has no price per turn, so its 400k tokens are
    // in the token figure and in no figure of money beside it. A total that
    // adds up the rest and stops there is a figure with an agent's cost
    // missing from it — and where that cost went is its own row, which is a
    // better answer than a count of tokens above the table and is why the
    // count is no longer drawn.
    const rows = drawn('harness', 96)
    expect(rows.join('\n')).not.toContain('tokens unpriced')
    expect(rows.join('\n')).not.toContain('ran in a harness')
    const missing = rows.find((row) => row.includes('claude-code') && row.includes('%')) ?? ''
    expect(missing).toContain('400k')
    // The money in it is untouched: this only ever moves where it is said.
    expect(rows.join('\n')).toMatch(/\$2\.00/)
  })

  it('says what the total is made of, in a word under the figure', () => {
    // Three kinds of dollar can be in one figure and each is a different
    // claim, so the total never adds them without saying which it holds.
    // Two harnesses that both priced their own turns: a bill and nothing else.
    expect(drawn('harness', 96).join('\n')).toContain('billed')
    // And one that could only guess beside them.
    const mixed = drawn('harness', 96, [
      ...THREE_ROUTES,
      usage({
        run: 'r4',
        detail: {
          harness: 'claude-code',
          account: 'billed',
          tokens: 50_000,
          usd: 0.5,
          priced: 'estimate',
        },
      }),
    ]).join('\n')
    expect(mixed).toContain('mixed')
  })

  it('prices what a harness will not, and marks it as its own kind of figure', () => {
    // Codex on an API key is billed per token and prices nothing, so Tade
    // prices it off the rate for the model — marked `≈`, never as a bill.
    const rows = drawn('harness', 96, [
      usage({
        run: 'r1',
        detail: {
          model: 'gpt-5.3-codex',
          harness: 'codex',
          account: 'work',
          priced: 'none',
          input: 1_000_000,
          tokens: 1_000_000,
          usd: 0,
        },
      }),
    ]).join('\n')
    expect(rows).toMatch(/≈\$1\.75/)
    expect(rows).toContain('list prices')
    expect(rows).not.toContain('unpriced')
  })

  it('says nothing about what it misses when there is no money for it to miss', () => {
    // Nothing was priced at all, so the `—` beside the token figure has
    // already said it, and a word under it would be the same fact twice.
    const rows = drawn('harness', 96, [
      usage({ run: 'r1', detail: { harness: 'claude-code', tokens: 900_000, usd: 954.51 } }),
    ]).join('\n')
    expect(rows).not.toContain('unpriced')
    expect(rows).not.toContain('list prices')
    expect(rows).not.toContain('billed')
  })

  it('says no money at all as that, rather than as a zero somebody could trust', () => {
    const rows = drawn('harness', 96, [
      usage({ run: 'r1', detail: { harness: 'claude-code', tokens: 900_000, usd: 954.51 } }),
    ]).join('\n')
    expect(rows).toContain('—')
    expect(rows).not.toContain('954')
  })
})

// What the Usage page's tiles, chart, ranking and split are made of — the same
// figures the away view's page is drawn from, so each is held to real numbers
// here rather than to a picture.
describe('the figures the page is drawn from', () => {
  const DAY = 86_400_000
  const at = (days: number, hour: number) =>
    new Date(Date.parse('2026-09-13T00:00:00.000Z') - days * DAY + hour * 3_600_000).toISOString()
  /** A turn's tokens by kind, as a harness writes them. */
  const turnOf = (
    task: string,
    ts: string,
    parts: { input: number; output: number; cacheRead: number; cacheWrite: number },
  ) =>
    usage({
      run: `${task}/agent`,
      task,
      ts,
      detail: {
        model: 'claude-opus-5',
        harness: 'durable',
        provider: 'anthropic',
        priced: 'exact',
        usd: 0.1,
        ...parts,
        tokens: parts.input + parts.output + parts.cacheRead + parts.cacheWrite,
      },
    })
  // A week: Monday the 7th to today, Sunday the 13th, nothing on Saturday,
  // and one line ten days back that no week reaches.
  const WEEK = [
    turnOf('checkout/refunds', at(10, 9), {
      input: 1_000,
      output: 1_000,
      cacheRead: 0,
      cacheWrite: 0,
    }),
    turnOf('checkout/refunds', at(6, 9), {
      input: 2_000,
      output: 3_000,
      cacheRead: 60_000,
      cacheWrite: 5_000,
    }),
    turnOf('checkout/refunds', at(3, 14), {
      input: 10_000,
      output: 15_000,
      cacheRead: 300_000,
      cacheWrite: 25_000,
    }),
    turnOf('search/pagination', at(3, 16), {
      input: 1_000,
      output: 2_000,
      cacheRead: 7_000,
      cacheWrite: 0,
    }),
    turnOf('checkout/stripe-v15', at(0, 10), {
      input: 4_000,
      output: 6_000,
      cacheRead: 88_000,
      cacheWrite: 2_000,
    }),
    // A line written before usage carried its kinds: a total and nothing else.
    usage({ run: 'old', task: 'infra/dns', ts: at(0, 11), detail: { tokens: 50_000, usd: 0 } }),
  ]
  const week = (activity: TadeEvent[] = []) =>
    spendView(WEEK, {
      window: 'week',
      by: 'agent',
      now: NOW,
      openedAt: NOW - 3_600_000,
      projects: ['checkout', 'search', 'infra'],
      budgets: {},
      activity,
    })

  it('adds tokens up a day a bar, every day of the range, a quiet one at nought', () => {
    const days = week().days
    expect(days.map((day) => new Date(day.at).toISOString().slice(0, 10))).toEqual([
      '2026-09-07',
      '2026-09-08',
      '2026-09-09',
      '2026-09-10',
      '2026-09-11',
      '2026-09-12',
      '2026-09-13',
    ])
    expect(days.map((day) => day.tokens)).toEqual([70_000, 0, 0, 360_000, 0, 0, 150_000])
    // And the bars add up to the range's total: no line twice, none dropped.
    expect(days.reduce((sum, day) => sum + day.tokens, 0)).toBe(week().tokens)
    // A range of days is drawn a day a bar, so there are no hours.
    expect(week().hours).toEqual([])
  })

  it('adds today up an hour a bar, from midnight to the hour it is now', () => {
    const today = spendView(WEEK, {
      window: 'today',
      by: 'agent',
      now: NOW,
      openedAt: NOW - 3_600_000,
      projects: [],
      budgets: {},
    })
    // Midnight to noon is thirteen hours, 00 to 12.
    expect(today.hours).toHaveLength(13)
    expect(today.hours[10]?.tokens).toBe(100_000)
    expect(today.hours[11]?.tokens).toBe(50_000)
    expect(today.hours.reduce((sum, hour) => sum + hour.tokens, 0)).toBe(150_000)
  })

  it('splits the tokens by kind, and says what no kind was written for', () => {
    expect(week().split).toEqual({
      cacheRead: 455_000,
      cacheWrite: 32_000,
      output: 26_000,
      input: 17_000,
      unsplit: 50_000,
      // Of the 530,000 broken down by kind, 455,000 were read from cache.
      fromCache: 455_000 / 530_000,
    })
    // Nothing broken down is unknown, never a cache rate of nought.
    const old = spendView([WEEK[5] as TadeEvent], {
      window: 'today',
      by: 'agent',
      now: NOW,
      openedAt: NOW,
      projects: [],
      budgets: {},
    })
    expect(old.split.fromCache).toBeNull()
  })

  it('ranks the rows with each one’s share of every token, and names the few that led', () => {
    const view = spendView(WEEK, {
      window: 'week',
      by: 'project',
      now: NOW,
      openedAt: NOW,
      projects: [],
      budgets: {},
    })
    const shares = Object.fromEntries(view.rows.map((row) => [row.label, row.share]))
    expect(shares).toEqual({
      checkout: 520_000 / 580_000,
      infra: 50_000 / 580_000,
      search: 10_000 / 580_000,
    })
    expect(view.rows.reduce((sum, row) => sum + row.share, 0)).toBeCloseTo(1, 10)
    // Checkout alone is 90%: the one name, its share.
    expect(view.led).toEqual({ labels: ['checkout'], share: 520_000 / 580_000 })
  })

  it('names nobody where naming them is the whole ranking', () => {
    const view = viewBy('harness')
    expect(view.rows).toHaveLength(2)
    expect(view.led).toBeNull()
  })

  it('carries every turn at list price beside the money, and never in it', () => {
    const view = viewBy('harness', [onPlan()])
    // 200k new input, 40k output and 660k cache reads of claude-opus-5.
    expect(view.usdAtList).toBeCloseTo(2.33, 6)
    expect(view.listPrice).toBe('listed')
    expect(view.usd).toBe(0)
    expect(view.tokensAtListUnrated).toBe(0)
  })

  it('draws one header, figures as tiles, the days as bars and the kinds as one bar', () => {
    const rows = drawPanel(
      { ...spendPanel(), window: 'week' },
      context({ width: 120, spend: week() }),
    ).panel.rows.map((row) => inside(stripTerminalSequences(row)))
    // One header: the money and the range on one line, and no `for` or `by` rows.
    expect(rows[1]).toMatch(/^\$0\.40 billed\s+Today\s+This window\s+7 days\s+30 days\s+All time$/)
    expect(rows.some((row) => /^(for|by) {2}/.test(row))).toBe(false)
    // Tiles only for what the journal has: tokens and the cache share, and no
    // tile for commits, messages or agents nobody recorded.
    const tile = rows.findIndex((row) => row.startsWith('580k'))
    expect(rows[tile + 1]).toMatch(/^tokens/)
    expect(rows[tile + 2]).toMatch(/^86% from cache/)
    expect(rows.join('\n')).not.toMatch(/commits|you said/)
    // A bar a day, each labelled, the quiet days drawn as no bar at all.
    expect(
      rows.some((row) => /Mon 7\s+Tue 8\s+Wed 9\s+Thu 10\s+Fri 11\s+Sat 12\s+Sun 13/.test(row)),
    ).toBe(true)
    expect(rows.some((row) => row.includes('█') && /^0 /.test(row))).toBe(true)
    // The kinds, each with its figure, and what was written before kinds were.
    expect(rows.some((row) => /■ read from cache\s+455k/.test(row))).toBe(true)
    expect(rows.some((row) => /■ not broken down\s+50k/.test(row))).toBe(true)
  })

  it('starts the top, middle and bottom rows’ bars in the same column', () => {
    const view = spendView(
      [4_329_300_000, 1_258_300_000, 2_268_600_000].map((tokens, day) =>
        turnOf('checkout/refunds', at(2 - day, 9), {
          input: 0,
          output: 0,
          cacheRead: tokens,
          cacheWrite: 0,
        }),
      ),
      {
        window: 'week',
        by: 'agent',
        now: NOW,
        openedAt: NOW - 3_600_000,
        projects: ['checkout', 'search', 'infra'],
        budgets: {},
      },
    )
    const rows = drawPanel(
      { ...spendPanel(), window: 'week' },
      context({ width: 120, spend: view }),
    ).panel.rows.map((row) => unboxed(stripTerminalSequences(row)))
    const title = rows.findIndex((row) => row.includes('TOKENS PER DAY'))
    const chart = rows
      .slice(title + 1)
      .filter((row) => /[▁▂▃▄▅▆▇█]/.test(row))
      .slice(0, 5)
    expect(chart).toHaveLength(5)
    // The first day with tokens is the biggest, so its bar has ink on every row.
    const starts = [0, 2, 4].map((at) => chart[at]?.search(/[▁▂▃▄▅▆▇█]/) ?? -1)
    expect(starts.every((at) => at >= 0)).toBe(true)
    expect(new Set(starts).size).toBe(1)
  })

  it('counts what the agents did inside the range, out of the lines handed to it', () => {
    const turn = (task: string, from: string, to: string, status = 'ok') => [
      run('turn_started', { task, run: `${task}/agent`, ts: from }),
      run('turn_done', { task, run: `${task}/agent`, ts: to, detail: { status } }),
    ]
    const view = week([
      ...turn('checkout/refunds', at(3, 14), at(3, 15)),
      ...turn('checkout/refunds', at(2, 9), at(2, 9.25), 'error'),
      ...turn('search/pagination', at(10, 9), at(10, 18)),
      run('commit_seen', {
        task: 'checkout/refunds',
        ts: at(2, 10),
        detail: { sha: 'abc', added: 120, removed: 30 },
      }),
      run('said', { task: null, run: null, ts: at(1, 8), detail: { text: 'go' } }),
    ])
    expect(view.activity).toMatchObject({
      // Ten days ago is outside the week, nine hours of it and all.
      turns: 2,
      longestTurnMs: 3_600_000,
      failedTurns: 1,
      agents: 1,
      commits: 1,
      added: 120,
      removed: 30,
      messages: 1,
    })
  })
})

describe('API keys beside plans', () => {
  it('draws one line with key-paid tokens and cost, and the provider’s own exact figure', () => {
    const today = {
      ...noSpend(),
      tokens: 1_000,
      tokensOnPlan: 200,
      usd: 1.24,
      usdEstimated: 1.24,
      hasCost: true,
    }
    const week = { ...noSpend(), usd: 3.8, usdExact: 3.8, hasCost: true }
    const view = {
      ...viewBy('agent'),
      apiKeys: apiKeyRows([
        {
          provider: 'openrouter',
          credential: { kind: 'env-key', variable: 'OPENROUTER_API_KEY' },
          today,
          week,
          reportedUsd: 12.5,
          creditRemaining: 46,
          limit: 50,
          limitRemaining: 20,
          reportedAt: NOW,
          problem: null,
        },
      ]),
    }
    const lines = drawPanel(spendPanel(), context({ spend: view })).panel.rows.map((row) =>
      stripTerminalSequences(row),
    )
    const rows = lines.join('\n')
    expect(rows).toContain('API KEYS')
    expect(rows).toContain('OpenRouter · 800 tok · ~$1.24 today · $3.80 7d')
    expect(rows).toContain('OpenRouter reported $12.50')
    expect(rows).toContain('$46.00…')
    expect(lines.filter((line) => line.includes('OpenRouter'))).toHaveLength(1)
    expect(rows).not.toContain('Tade:')
    expect(rows).not.toContain('not set')
    expect(rows).not.toContain('sk-secret')
  })
})

/**
 * Whether the name was drawn across two lines: one row holds a prefix of it
 * (the figures of that row follow, so it is not the end of the line) and the
 * next begins with the rest. Split anywhere — where the wrap falls is the
 * wrapper's business, and a test that knew would break on a rename.
 */
function wrapped(rows: readonly string[], name: string): boolean {
  for (let at = 1; at < name.length; at++) {
    const head = name.slice(0, at)
    const tail = name.slice(at)
    for (let line = 0; line + 1 < rows.length; line++) {
      if (!(rows[line] ?? '').includes(head)) continue
      if (inside(rows[line + 1] ?? '') === tail) return true
    }
  }
  return false
}
