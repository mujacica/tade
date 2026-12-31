import { createHash } from 'node:crypto'
import { type Finding, object, oneOf, type TadeExtension } from '@tade/extensions-core'
import {
  type Advice,
  adviceOf,
  betterThan,
  DEFAULT_COST_RATIO,
  DEFAULT_GAIN,
  indexSaid,
  LABEL,
  marginsOf,
  PLACES,
  priceSaid,
  SUGGEST,
  targetStamp,
} from './advice.ts'
import { DAY_MS, modelCatalog } from './cache.ts'
import { OPENROUTER_MODELS } from './catalog.ts'

export interface ModelAdviceRead {
  at: number
  warning: string | null
  places: Advice[]
}

/** Structured facts handed to the Inbox, never a path or a command to execute. */
export interface ModelFinding extends Finding {
  upgrade: { place: Advice['place']; stamp: string; to: string }
}

const WATCH_MEANS = 'puts a benchmark-backed model upgrade in your Inbox, never switches a model'
const upgradeReach = {
  reach: 'asked',
  because: 'it changes which model upgrades the watch puts in your Inbox',
} as const

export function modelAdvisor(): TadeExtension {
  const load = modelCatalog()
  return {
    // The name is also the tool namespace: models_suggest.
    name: 'models',
    title: 'Model Advisor',
    description: 'Compares OpenRouter models by published benchmarks and estimated API cost.',
    summary: 'Compares models and prices',
    icon: 'usage',
    workflow: [
      'Open Settings › Models for three suggestions per model slot.',
      'Ask Tade to compare models with models_suggest.',
      'Turn on Better model to get upgrades in the Inbox. It never switches.',
    ],
    settings: [
      {
        key: 'index_gain',
        kind: 'number',
        means: `minimum index gain at no higher API cost (${DEFAULT_GAIN} points by default)`,
        reach: upgradeReach,
      },
      {
        key: 'cost_ratio',
        kind: 'number',
        means: `new cost must be below this share of the old cost at no lower index (${DEFAULT_COST_RATIO} by default)`,
        reach: upgradeReach,
      },
      {
        key: 'places',
        kind: 'list',
        means: `which places to watch: ${PLACES.join(', ')} (all by default)`,
        reach: upgradeReach,
      },
    ],
    orchestrator: () =>
      'Use models_suggest for benchmark and API price comparisons by task size, orchestrator and default agent fallback. The prices are not subscription bills; the tool never changes models.',
    tools: [
      {
        name: SUGGEST,
        description:
          'Rank up to three OpenRouter alternatives per model slot by Artificial Analysis benchmarks and estimated cache-heavy API cost. Read-only; never changes a model or compares subscription bills.',
        parameters: object({ place: oneOf(PLACES, 'one place to compare; omit for all five') }),
        for: ['orchestrator'],
        run: async (input, ctx) => {
          const read = await load(ctx)
          const routing = ctx.routing?.()
          if (!routing) throw new Error('Model routing is not available in this Tade.')
          const places = adviceOf(read.models, routing)
            .filter((one) => !input.place || input.place === one.place)
            .map((one) => ({ ...one, suggestions: one.suggestions.slice(0, 3) }))
          const data: ModelAdviceRead = { at: read.at, warning: read.warning, places }
          return {
            text: describe(data),
            data,
            links: [{ title: 'OpenRouter model catalog', url: OPENROUTER_MODELS }],
          }
        },
      },
    ],
    watches: [
      {
        id: 'better-model',
        title: 'Better model',
        means: WATCH_MEANS,
        every: '1d',
        network: true,
        offers: 'ask',
        check: async (ctx) => {
          const margins = marginsOf(ctx.settings)
          const read = await load(ctx)
          const routing = ctx.routing?.()
          if (!routing) throw new Error('Model routing is not available in this Tade.')
          // Browsing can use stale data. A watch cannot announce it as newly available.
          if (ctx.now() - read.at >= DAY_MS)
            throw read.problem ?? new Error('OpenRouter’s snapshot is out of date.')
          if (ctx.since === new Date(read.at).toISOString()) return { found: [] }
          const rows = adviceOf(read.models, routing)
          return {
            found: rows.flatMap((one) => {
              const better = betterThan(one, margins)
              if (!better || !one.current || !one.baseline) return []
              const from = one.baseline
              const upgrade = { place: one.place, stamp: targetStamp(one), to: better.model }
              // No date or schedule id: unchanged pairs and numbers are the same offer everywhere here.
              const numbers = [
                from.coding,
                from.intelligence,
                from.usd,
                better.coding,
                better.intelligence,
                better.usd,
              ]
              const fingerprint = createHash('sha256')
                .update(JSON.stringify([one.place, one.current, better.model, numbers]))
                .digest('hex')
                .slice(0, 24)
              const finding: ModelFinding = {
                key: `model-advisor:${one.place}:${fingerprint}`,
                title: `${LABEL[one.place]}: ${one.current} (${indexSaid(from)}, ${priceSaid(from.usd)}) → ${better.model} (${indexSaid(better)}, ${priceSaid(better.usd)}). OpenRouter API estimate, not plan cost.`,
                upgrade,
              }
              return [finding]
            }),
            since: new Date(read.at).toISOString(),
            ...(!rows.some((one) => margins.places.has(one.place) && one.baseline)
              ? {
                  said: 'No watched model has comparable OpenRouter benchmarks and prices.',
                }
              : {}),
          }
        },
      },
    ],
  }
}

function describe(read: ModelAdviceRead): string {
  return [
    `OpenRouter · ${new Date(read.at).toISOString().slice(0, 10)} · estimated API USD/task, not subscription cost`,
    ...(read.warning ? [read.warning] : []),
    ...read.places.flatMap((row) => [
      '',
      `**${LABEL[row.place]}** — ${row.current ?? 'not set'}` +
        (row.baseline
          ? ` (${indexSaid(row.baseline)}, ${priceSaid(row.baseline.usd)})`
          : ' (no comparable benchmark or price)'),
      ...(row.suggestions.length === 0
        ? ['- No comparable alternatives.']
        : row.suggestions.map(
            (one) =>
              `- \`${one.model}\` · ${indexSaid(one)} · ${priceSaid(one.usd)} · ${one.reason}`,
          )),
    ]),
  ].join('\n')
}
