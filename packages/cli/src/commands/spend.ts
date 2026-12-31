import {
  ago,
  answersFor,
  type Budget,
  checkBudget,
  defaultConfigPath,
  duration,
  loadConfig,
  modelsSaid,
  noSpend,
  onPlanOf,
  ownSignInOn,
  type PlanPeak,
  type PlanStanding,
  PRICES_TAKEN,
  planLabel,
  planPeaksFrom,
  planPressure,
  planStandings,
  plansSaidFrom,
  pricedOf,
  pricesFrom,
  RUNTIME_EVENTS,
  type Runtime,
  renamesFrom,
  resetsIn,
  runFactsFrom,
  runtimeFrom,
  runtimeSays,
  type Spend,
  STATS_EVENTS,
  spendFrom,
  startOfToday,
  statsFrom,
  type TadeEvent,
  tadeHome,
  UNRECORDED,
  workedSays,
} from '@tade/core'
import { serverHomeSays } from '@tade/status/server-home'
import { readJournal } from '@tade/workbench/events'
import type { Command } from 'commander'
import { Exit, type Io } from '../io.ts'

// What the agents have cost, and how long they were at it.
//
// Read out of the journal, priced by the harness against its own model
// catalog — and, where a harness declares it prices nothing and the work was
// still billed per token, off the published rate for the model (`prices.ts`).
// A model nothing has a rate for stays unknown: the money column is left empty
// rather than showing a plausible zero. Runtime is the same answer read from the
// same place — when each run started and when it ended — so a subscription that
// reports no price still says where the hours went.
// A question, so it reads the journal itself: asking what today cost must work
// with a window open.
//
// A plan's turns are never money here either, and what they would have cost at
// those same published rates is said as its own line at the foot, in as many
// words as it takes: the question is asked in full here, so it is answered in
// full — nobody is charged it, and it is in none of the figures above it.
//
// The same six groupings the window has, and for the same reason: three rows
// of `claude-opus-5`, `anthropic/claude-opus-5` and
// `openrouter/anthropic/claude-opus-5` are one model reached three ways, and
// the harness, the sign-in and the provider are what tell them apart.

/** Read unwindowed: a run that began before the window is still in it. */
const RUNS = RUNTIME_EVENTS

export function registerSpend(program: Command, io: Io, setExit: (code: number) => void): void {
  program
    .command('spend')
    .description('What the agents have cost and how long they ran, today or over the last few days')
    .option('-d, --days <n>', 'how many days back', '1')
    .option('--json', 'machine-readable output')
    .option('-c, --config <path>', 'config file path', defaultConfigPath())
    .action(async (opts: { days: string; json?: boolean; config: string }) => {
      // A server's `events.jsonl` is one nobody writes (`server-home.ts`), and
      // what it adds up to is `nothing spent`. Said, with nothing on stdout,
      // so --json never reads as a machine that spent nought.
      const server = await serverHomeSays(tadeHome(), 'tade spend')
      if (server !== null) {
        io.err(server)
        setExit(Exit.error)
        return
      }
      const days = Math.max(1, Number(opts.days) || 1)
      const now = Date.now()
      const since = startOfToday(now) - (days - 1) * 86_400_000
      const cfg = await loadConfig(opts.config)

      const events = await readJournal(tadeHome(), { types: ['usage'] })
      const runs = await readJournal(tadeHome(), { types: [...RUNS] })
      // What each run was — harness, sign-in, provider — read off the
      // `run_started` that opened it, so usage written before it carried its
      // own still lands in the right bucket.
      const facts = runFactsFrom(runs)
      // A line written under an account's old name is that account's (`account_renamed`).
      const renamed = renamesFrom(await readJournal(tadeHome(), { types: ['account_renamed'] }))
      const report = spendFrom(events, {
        since,
        runs: facts,
        prices: pricesFrom(cfg.ok ? cfg.config.prices : {}),
        ...(cfg.ok ? { accounts: cfg.config.accounts } : {}),
        renamed,
      })
      // Timed by what each run turned out to be on rather than by what its
      // route asked for, so one agent is one model row and not two.
      const ran = runtimeFrom(runs, { since, now, said: modelsSaid(events) })
      // What the money bought: commits, the size of them, and how the
      // project's own checks have been going.
      const made = statsFrom(await readJournal(tadeHome(), { types: [...STATS_EVENTS] }), { since })
      // How close each plan ran to its ceiling: the fullest every window was
      // seen, out of the readings written down as turns ended.
      const planSaid = await readJournal(tadeHome(), { types: ['plan_said'] })
      // Never the own sign-in's while that is turned off.
      const ownOff = cfg.ok && !ownSignInOn(cfg.config)
      const notOff = <T extends { account: string | null }>(all: T[]) =>
        ownOff ? all.filter((one) => one.account !== null) : all
      const plans = notOff(planPeaksFrom(planSaid, { since, runs: facts }))
      // And where each sign-in stands now, out of the last thing it said —
      // the same reading the window recalls (`plansSaidFrom`), projected to
      // now by the same rule. Not windowed by the range: the last reading is
      // the last one, however long ago it was, and between conversations it
      // is the only one there is.
      const lastSaid = notOff(lastReadings(planSaid, now))

      if (opts.json) {
        io.out(
          JSON.stringify(
            {
              since: new Date(since).toISOString(),
              ...report,
              runtime: ran,
              produced: made,
              plans,
              lastSaid,
            },
            null,
            2,
          ),
        )
        return
      }

      const projects = names(report.byProject, ran.byProject).sort(
        (a, b) =>
          (report.byProject[b]?.usd ?? 0) - (report.byProject[a]?.usd ?? 0) ||
          (ran.byProject[b]?.ms ?? 0) - (ran.byProject[a]?.ms ?? 0) ||
          a.localeCompare(b),
      )
      if (projects.length === 0) {
        io.out(days === 1 ? 'nothing spent or run today' : `nothing spent or run in ${days} days`)
        // Nothing running is exactly when a plan's last reading is all there is.
        for (const said of lastSaidSays(lastSaid, now)) io.out(said)
        return
      }

      io.out(days === 1 ? 'today' : `last ${days} days`)
      const models = names(report.byModel, ran.byModel).sort(
        (a, b) =>
          (report.byModel[b]?.tokens ?? 0) - (report.byModel[a]?.tokens ?? 0) || a.localeCompare(b),
      )
      const agents = names(report.byTask, ran.byTask).sort(
        (a, b) =>
          (ran.byTask[b]?.ms ?? 0) - (ran.byTask[a]?.ms ?? 0) ||
          (report.byTask[b]?.usd ?? 0) - (report.byTask[a]?.usd ?? 0) ||
          a.localeCompare(b),
      )
      const width = Math.max(
        ...[...projects.map(projectSaid), ...models, ...agents].map((n) => shown(n).length),
        ...names(report.byAccount, ran.byAccount).map((n) => signInSaid(n).length),
        ...names(report.byProvider, ran.byProvider).map((n) => shown(n).length),
        7,
      )
      // A budget is a day's, so it is held against today alone: against a
      // week's spend every project with one would read as over.
      const against = (spend: Spend | undefined, budget: Budget | undefined): string => {
        const state = days === 1 ? checkBudget(spend ?? noSpend(), budget) : null
        return !state || state.verdict === 'ok' ? '' : `  ← ${state.verdict}: ${state.reason}`
      }
      for (const name of projects) {
        const spend = report.byProject[name]
        const note = against(spend, cfg.ok ? answersFor(cfg.config, name).budget : undefined)
        io.out(`  ${line(projectSaid(name), width, spend, ran.byProject[name])}${note}`)
      }
      // The machine's own budget is the total's, every project together (`budget.ts`).
      const machine = against(report.total, cfg.ok ? cfg.config.budget : undefined)
      io.out(`  ${line('total', width, report.total, ran.total)}${machine}`)

      if (models.length > 1) {
        io.out('')
        io.out('by model')
        for (const name of models) {
          io.out(`  ${line(shown(name), width, report.byModel[name], ran.byModel[name])}`)
        }
      }
      // How it was reached, which is what tells one model's three rows apart.
      // Only where there is more than one of something: a machine with one
      // key learns nothing from a list of one. Never by harness: there is one,
      // and it is Tade's business (`--json` still carries `byHarness`).
      const already: string[] = []
      for (const facet of [
        { title: 'by sign-in', spend: report.byAccount, ran: ran.byAccount, named: signInSaid },
        { title: 'by provider', spend: report.byProvider, ran: ran.byProvider, named: shown },
      ]) {
        const keys = names(facet.spend, facet.ran).sort(
          (a, b) =>
            (facet.spend[b]?.usd ?? 0) - (facet.spend[a]?.usd ?? 0) ||
            (facet.ran[b]?.ms ?? 0) - (facet.ran[a]?.ms ?? 0) ||
            a.localeCompare(b),
        )
        if (keys.length < 2) continue
        // And not the same answer twice. Nobody who runs one account per
        // harness has a sign-in question: their sign-in list is their harness
        // list with the same figures beside it, and printing it again teaches
        // them that this page repeats itself.
        const shape = keys.join('\u0000')
        if (already.includes(shape)) continue
        already.push(shape)
        io.out('')
        io.out(facet.title)
        for (const key of keys) {
          io.out(`  ${line(facet.named(key), width, facet.spend[key], facet.ran[key])}`)
        }
      }
      // Per agent, longest first: the detail behind the totals above.
      if (agents.length > 0) {
        io.out('')
        io.out('by agent')
        for (const name of agents) {
          const running = ran.byTask[name]?.running ? '  ← running' : ''
          io.out(`  ${line(name, width, report.byTask[name], ran.byTask[name])}${running}`)
        }
      }
      // A plan's windows are their own currency, so their own list, and never
      // a column beside the money.
      if (plans.length > 0) {
        io.out('')
        io.out('plans, the fullest each window was seen as a turn ended')
        const wide = Math.max(...plans.map((one) => shownPlan(one).length), 7)
        for (const one of plans) {
          io.out(`  ${peakLine(one, wide, now)}`)
        }
      }
      for (const said of lastSaidSays(lastSaid, now)) io.out(said)
      // What it produced. Kept beside what it cost rather than in a command of
      // its own: the two numbers are only worth anything together.
      if (made.produced.commits > 0) {
        io.out('')
        const it = made.produced
        const nobody = it.commits - it.attributed
        io.out(
          `committed  ${it.commits} commit${it.commits === 1 ? '' : 's'}, +${it.added} −${it.removed} across ${it.files} file${it.files === 1 ? '' : 's'}${
            // Unattributed is always an allowed answer, and worth saying: it is
            // usually a person committing by hand, and sometimes an agent that
            // was never told to write its trailer.
            nobody > 0 ? `  (${nobody} with no task trailer)` : ''
          }`,
        )
      }
      if (made.checks.length > 0) {
        io.out('')
        io.out('checks')
        const width = Math.max(...made.checks.map((one) => one.check.length), 7)
        for (const check of made.checks) {
          const took = check.medianMs === null ? '' : `  ${howLong(check.medianMs)} typically`
          io.out(
            `  ${check.check.padEnd(width)}  ${String(check.runs).padStart(4)} run${
              check.runs === 1 ? ' ' : 's'
            }  ${String(check.failed).padStart(4)} failed${took}`,
          )
        }
      }
      io.out('')
      io.out(pricedSays(report.total))
      // And what a plan's share of those tokens would have come to at the same
      // rates, which is the number people leave to go and run `ccusage` for.
      const onPlan = onPlanSays(report.total)
      if (onPlan) io.out(onPlan)
      // And what the runtime column has been adding up: `13d 3h` off a machine
      // that has been on since breakfast reads as a bug and is not one, and a
      // figure nobody can defend is one nobody looks at twice.
      const says = runtimeSays(ran.total)
      if (says) io.out(says)
      // And how much of that time a model was actually working, which is the
      // half of the question the column above cannot answer: a run counts
      // until it stopped, idle time included, and what it *worked* is the
      // figure that pairs with what it cost.
      const worked = workedSays(ran.total)
      if (worked) io.out(worked)
    })
}

/** Every bucket either side of the question knows about. */
function names(spend: Record<string, unknown>, ran: Record<string, unknown>): string[] {
  return [...new Set([...Object.keys(spend), ...Object.keys(ran)])]
}

/** A project's row. What names no task is the orchestrator's own turns, as the Spend page has it. */
function projectSaid(key: string): string {
  return key === 'elsewhere' ? 'orchestrator' : shown(key)
}

/**
 * A bucket key as a person reads it. Nothing recorded is said as that, never
 * as a model, a harness or a provider called `unknown` — the first sends
 * somebody looking for a thing that does not exist.
 */
function shown(key: string): string {
  return key === UNRECORDED ? 'not recorded' : key
}

/**
 * A sign-in's bucket (`accountBucket`, `<harness>@<account>`) as every surface
 * labels it (`planLabel`): by the account, never the harness.
 */
function signInSaid(key: string): string {
  if (key === UNRECORDED) return shown(key)
  const at = key.indexOf('@')
  return planLabel({
    harness: at === -1 ? key : key.slice(0, at),
    account: at === -1 ? null : key.slice(at + 1),
  })
}

/**
 * Which kind of money this was. Three go in the total and none goes in
 * silently: a harness that can only guess at what a turn cost says so every
 * turn, a rate off a published page is not a bill, and a total that hid either
 * is a total nobody can defend.
 *
 * The window says the same thing in a word (`MADE_OF`) and a mark, because a
 * page is options and values. Here somebody asked the question, so here it is
 * answered in as many words as it takes.
 */
export function pricedSays(spend: Spend): string {
  const exact = `$${spend.usdExact.toFixed(2)} priced by the harness`
  const guessed = `$${spend.usdEstimated.toFixed(2)} estimated`
  const listed = `$${spend.usdListed.toFixed(2)} at list prices of ${PRICES_TAKEN}`
  const said = (() => {
    switch (pricedOf(spend)) {
      case 'mixed':
        return `of $${spend.usd.toFixed(2)}: ${[
          spend.usdExact > 0 ? exact : '',
          spend.usdEstimated > 0 ? guessed : '',
          spend.usdListed > 0 ? listed : '',
        ]
          .filter(Boolean)
          .join(', ')}`
      case 'exact':
        return `${exact}, against its own catalog`
      case 'estimate':
        return `${guessed} — this harness cannot price a turn, only guess at it`
      case 'listed':
        return `${listed} — this harness prices nothing, so Tade priced the tokens`
      default:
        // Zero dollars from a subscription is not the same as free.
        return 'no prices reported — a subscription plan bills you, not per token'
    }
  })()
  // And what no figure above covers: a plan, which has no price per turn at
  // all, and a model nothing here has a rate for. Either way the tokens are
  // effort no dollar above accounts for, and a total that adds the rest up and
  // stops there is a figure with an agent's cost missing from it. Only said
  // where there is money for it to be missing from: with none at all the
  // sentence above has said it.
  if (spend.tokensUnpriced > 0 && spend.usd > 0) {
    return `${said} — and ${count(spend.tokensUnpriced)} of these tokens nothing here could price, which no figure above covers`
  }
  return said
}

/**
 * What a plan's own turns would have cost at a published rate, and empty where
 * no plan ran any.
 *
 * Its own line beside `pricedSays`, the way `runtimeSays` and `workedSays` are
 * their own lines: it is a different claim about a different currency, and a
 * clause tacked onto the money sentence would read as part of the money.
 *
 * Said in full because somebody asked in full. A subscription pays a flat fee,
 * so this is the arithmetic and not the bill — what `ccusage` gives for the same
 * tokens — and the sentence carries that rather than leaving it to a mark, which
 * is what the window does where there is no room for a sentence.
 */
export function onPlanSays(spend: Spend): string {
  const onPlan = onPlanOf(spend)
  if (onPlan === 'none') return ''
  const floor = onPlan === 'partly' ? 'at least ' : ''
  const missing =
    onPlan === 'partly'
      ? `, and ${count(spend.tokensOnPlanUnrated)} of its tokens ran on a model nothing here has a rate for`
      : ''
  return `a plan's own turns would have cost ${floor}$${spend.usdOnPlan.toFixed(2)} at list prices of ${PRICES_TAKEN} — a subscription pays a flat fee, so nobody is billed that and no figure above holds it${missing}`
}

/** Whose plan a peak is, the way every surface labels a sign-in. */
function shownPlan(peak: PlanPeak): string {
  return peak.harness === UNRECORDED ? 'not recorded' : planLabel(peak)
}

/**
 * One window's fullest, as `claude-code  5h  92%  3h ago  ← tight`. Warm and
 * tight are said in a word, by `planPressure`, which the strip and the page
 * colour by.
 */
function peakLine(peak: PlanPeak, width: number, now: number): string {
  const pressed = peak.pressure === 'fine' ? '' : `  ← ${peak.pressure}`
  return `${shownPlan(peak).padEnd(width)}  ${peak.label.padStart(4)}  ${`${Math.round(peak.used)}%`.padStart(4)}  ${ago(Math.max(0, now - peak.at))}${pressed}`
}

/**
 * Each sign-in's last reading in the journal, projected to now
 * (`planStandings`): a window still running keeps its share, one past its
 * reset is listed as reset. Every one is remembered, since a question reads
 * the journal and no harness. By label, so the list reads the same each time.
 */
function lastReadings(events: readonly TadeEvent[], now: number): PlanStanding[] {
  const sources = [...plansSaidFrom(events)].map(([key, said]) => {
    const [harness = '', account = ''] = key.split('\u0000')
    return {
      harness,
      account: account === '' ? null : account,
      can: 'while-working' as const,
      pays: 'plan' as const,
      why: null,
      said,
    }
  })
  return planStandings(sources, now).sort((a, b) => planLabel(a).localeCompare(planLabel(b)))
}

/**
 * Where each sign-in stands now, as `claude-code  5h  ≥93%  resets in 1h 0m
 * recalled 2h ago  ← tight`: at least what it last said, since nothing has
 * said more, and a window that started over since as `reset 3h ago`, never
 * as its old figure. Nothing at all where no sign-in has said anything.
 */
function lastSaidSays(standings: readonly PlanStanding[], now: number): string[] {
  if (standings.length === 0) return []
  const out = ['', 'plans now, as each sign-in last said']
  const wide = Math.max(...standings.map((one) => planLabel(one).length), 7)
  for (const standing of standings) {
    const when = standing.at === null ? '' : `  recalled ${ago(Math.max(0, now - standing.at))}`
    let first = true
    const name = () => {
      const it = first ? planLabel(standing) : ''
      first = false
      return it.padEnd(wide)
    }
    for (const window of standing.windows) {
      const pressure = planPressure(window.used)
      const left = resetsIn(window, now)
      const tail = first ? when : ''
      out.push(
        `  ${name()}  ${window.label.padStart(4)}  ${`≥${Math.round(window.used)}%`.padStart(5)}  ${(left === null ? 'no reset given' : `resets in ${duration(left)}`).padEnd(17)}${tail}${pressure === 'fine' ? '' : `  ← ${pressure}`}`.trimEnd(),
      )
    }
    for (const reset of standing.reset ?? []) {
      out.push(
        `  ${name()}  ${reset.label.padStart(4)}  reset ${ago(Math.max(0, now - reset.resetAt))}`,
      )
    }
  }
  return out
}

function line(name: string, width: number, spend?: Spend, ran?: Runtime): string {
  const it = spend ?? noSpend()
  return `${name.padEnd(width)}  ${money(it)}  ${tokens(it)}  ${time(ran)}`
}

function money(spend: Spend): string {
  return spend.hasCost ? `$${spend.usd.toFixed(2)}`.padStart(8) : '       —'
}

function tokens(spend: Spend): string {
  return `${count(spend.tokens)} tokens`.padStart(14)
}

/** A count of tokens as a person reads one: `1.9M`, `880k`, `412`. */
function count(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  return n >= 1000 ? `${Math.round(n / 1000)}k` : String(n)
}

function time(ran: Runtime | undefined): string {
  return (ran && ran.ms > 0 ? duration(ran.ms) : '—').padStart(8)
}

/**
 * How long a check took. `duration` is for how long agents ran, where the
 * interesting range is minutes to days and a second either way is noise; a
 * check that takes under a second is common, and reporting it as `0s` reads
 * like something that did not run.
 */
function howLong(ms: number): string {
  return ms < 10_000 ? `${(ms / 1000).toFixed(1)}s` : duration(ms)
}
