import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui'
import { describe, expect, it } from 'vitest'
import { awayMenuOf } from '../src/away-menu.ts'
import { drawPanel, type PanelContext } from '../src/panels/context.ts'
import { menuItems } from '../src/panels/menu/state.ts'
import {
  contextSaid,
  type ModelChoice,
  modelChoices,
  modelPanel,
  type PayRead,
  payerOf,
  payFactsOf,
} from '../src/panels/models/state.ts'
import { columnsFor } from '../src/panels/models/view.ts'
import { COLOUR } from '../src/skin.ts'

// What pays for each model, said beside it: a subscription and whose, or which
// key — by where it is kept or the variable it is read from, never its value —
// and nothing usable where nothing pays. And a list that fits the panel it is
// in: the columns on the right are given up whole on a narrow one, never cut.

const read = (over: Partial<PayRead> = {}): PayRead => ({
  paid: {},
  variables: {},
  signIns: [],
  ...over,
})

describe('what pays for a model', () => {
  it('says a subscription, and whose', () => {
    const signIns = [
      { harness: 'durable', name: null, ownName: 'personal', status: { signedIn: true } },
      { harness: 'durable', name: 'work', status: { signedIn: true } },
    ]
    const own = payFactsOf(read({ signIns }), 'claude-code', 'durable', null)
    expect(payerOf({ provider: 'claude-code', subscription: true }, own)).toEqual({
      said: 'Claude subscription · personal',
      usable: true,
    })
    const work = payFactsOf(read({ signIns }), 'claude-code', 'durable', 'work')
    expect(payerOf({ provider: 'claude-code', subscription: true }, work)?.said).toBe(
      'Claude subscription · work',
    )
  })

  it('says a subscription that is signed out is not usable', () => {
    const signIns = [{ harness: 'durable', name: null, status: { signedIn: false } }]
    const facts = payFactsOf(read({ signIns }), 'claude-code', 'durable', null)
    expect(payerOf({ provider: 'claude-code', subscription: true }, facts)).toEqual({
      said: 'Claude — not signed in',
      usable: false,
    })
  })

  it('says a key the harness keeps', () => {
    const facts = payFactsOf(
      read({ paid: { openrouter: 'api-key' } }),
      'openrouter',
      'durable',
      null,
    )
    expect(payerOf({ provider: 'openrouter' }, facts)).toEqual({
      said: 'OpenRouter key (saved)',
      usable: true,
    })
  })

  it('says which variable a key in the environment is read from, and never its value', () => {
    const facts = payFactsOf(
      read({ paid: { mistral: 'env-key' }, variables: { mistral: 'MISTRAL_API_KEY' } }),
      'mistral',
      'durable',
      null,
    )
    const payer = payerOf({ provider: 'mistral' }, facts)
    expect(payer).toEqual({ said: 'Mistral key from MISTRAL_API_KEY', usable: true })
  })

  it('says a provider signed in through its own login', () => {
    const facts = payFactsOf(
      read({ paid: { 'openai-codex': 'signed-in' } }),
      'openai-codex',
      'durable',
      null,
    )
    expect(payerOf({ provider: 'openai-codex', subscription: true }, facts)).toEqual({
      said: 'ChatGPT subscription',
      usable: true,
    })
  })

  it('marks a provider nothing pays for as unusable', () => {
    const facts = payFactsOf(read(), 'deepseek', 'durable', null)
    expect(payerOf({ provider: 'deepseek' }, facts)).toEqual({
      said: 'DeepSeek — no key',
      usable: false,
    })
  })

  it('says nothing either way before anybody looked', () => {
    const facts = payFactsOf(read({ paid: null }), 'openrouter', 'durable', null)
    expect(payerOf({ provider: 'openrouter' }, facts)).toEqual({
      said: 'OpenRouter',
      usable: null,
    })
  })

  it('never names a harness', () => {
    const facts = payFactsOf(read(), 'claude-code', 'durable', null)
    expect(payerOf({ provider: 'claude-code', subscription: true }, facts)?.said).not.toMatch(
      /durable|pi\b/i,
    )
    // A family is paid for by whichever model it runs.
    expect(payerOf({ provider: 'family' }, facts)).toBeNull()
  })

  it('reads a plan from the harness’s declaration, not a provider list here', () => {
    const facts = payFactsOf(
      read({ paid: { 'another-plan': 'signed-in' } }),
      'another-plan',
      'durable',
      null,
    )
    expect(payerOf({ provider: 'another-plan', subscription: true }, facts)).toEqual({
      said: 'another-plan subscription',
      usable: true,
    })
    expect(payerOf({ provider: 'another-plan', subscription: false }, facts)).toEqual({
      said: 'another-plan sign-in',
      usable: true,
    })
  })
})

describe('how much a model holds', () => {
  it('is short', () => {
    expect(contextSaid(200_000)).toBe('200k')
    expect(contextSaid(1_000_000)).toBe('1M')
    expect(contextSaid(1_048_576)).toBe('1.05M')
    expect(contextSaid(undefined)).toBe('')
  })
})

const MODELS: ModelChoice[] = [
  {
    id: 'openrouter/anthropic/claude-opus-5',
    provider: 'openrouter',
    name: 'Claude Opus 5',
    price: { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
    contextWindow: 1_000_000,
  },
  {
    id: 'claude-code/claude-opus-5-5',
    provider: 'claude-code',
    name: 'Claude Opus 5.5',
    contextWindow: 1_000_000,
  },
  {
    id: 'openrouter/moonshotai/kimi-k2.6',
    provider: 'openrouter',
    name: 'Kimi K2.6',
    price: { input: 0.95, output: 4, cacheRead: 0.16, cacheWrite: 0 },
    contextWindow: 262_144,
  },
]

describe('the list', () => {
  it('keeps each provider together, so its heading is said once', () => {
    expect(modelChoices(MODELS, '').map((one) => one.id)).toEqual([
      'openrouter/anthropic/claude-opus-5',
      'openrouter/moonshotai/kimi-k2.6',
      'claude-code/claude-opus-5-5',
    ])
  })

  it('gives up the least important column whole where the panel is narrow', () => {
    const has = { price: true, ctx: true }
    expect(columnsFor(110, 40, has).map((one) => one.id)).toEqual(['ctx', 'in', 'out', 'cached'])
    expect(columnsFor(40, 40, has).map((one) => one.id)).toEqual(['in', 'out'])
    expect(columnsFor(20, 40, has).map((one) => one.id)).toEqual([])
  })

  const context = (width: number): PanelContext =>
    ({
      width,
      height: 30,
      skin: COLOUR,
      pointer: { hover: null, pressed: null },
      models: MODELS,
      modelsFrom: { harness: 'durable', why: null },
      modelTarget: 'the orchestrator',
      currentModel: 'claude-code/claude-opus-5-5',
      payers: {
        openrouter: { said: 'OpenRouter key from OPENROUTER_API_KEY', usable: true },
        'claude-code': { said: 'Claude subscription · personal', usable: true },
      },
    }) as unknown as PanelContext

  for (const width of [80, 100, 120]) {
    it(`fits ${width} columns, every heading saying what pays`, () => {
      const rows = drawPanel(modelPanel('orchestrator'), context(width)).panel.rows.map((row) =>
        stripTerminalSequences(row),
      )
      const panelWidth = visibleWidth(rows[0] ?? '')
      for (const row of rows) expect(visibleWidth(row)).toBe(panelWidth)
      const text = rows.join('\n')
      expect(text).toContain('OpenRouter key from OPENROUTER_API_KEY')
      expect(text).toContain('Claude subscription · personal')
      // What a model reads is the last column to go, and it is never cut.
      expect(text).toContain('$0.95')
    })
  }
})

describe('a model list on a phone', () => {
  it("carries what pays as each choice's heading, and a model nothing pays for is off", () => {
    const items = awayMenuOf(menuItems({ lane: 'a/t/agent', state: 'working' }, 0, null), {
      running: true,
      title: 't',
      offers: null,
      models: {
        list: [
          {
            id: 'openrouter/moonshotai/kimi-k2.6',
            label: 'moonshotai/kimi-k2.6',
            group: 'OpenRouter key from OPENROUTER_API_KEY',
            note: '$0.95 in · $4 out · $0.16 cached · 262k',
          },
          {
            id: 'deepseek/deepseek-v4',
            label: 'deepseek-v4',
            group: 'DeepSeek — no key',
            off: 'nothing pays for it on this machine',
          },
        ],
        current: null,
        why: null,
      },
      thinking: null,
      levels: [],
      accounts: [],
      budgetUsd: null,
    })
    const model = items.find((one) => one.id === 'model')
    expect(model?.act).toMatchObject({
      kind: 'choose',
      choices: [
        {
          group: 'OpenRouter key from OPENROUTER_API_KEY',
          note: '$0.95 in · $4 out · $0.16 cached · 262k',
          off: null,
        },
        { group: 'DeepSeek — no key', off: 'nothing pays for it on this machine' },
      ],
    })
  })
})
