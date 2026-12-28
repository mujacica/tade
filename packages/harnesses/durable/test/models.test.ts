import { describe, expect, it } from 'vitest'
import {
  CLAUDE_CODE,
  FAMILIES,
  fallbackFor,
  fallbackWords,
  type Offered,
  OPENAI_CODEX,
  refOf,
  resolveSaid,
  SUBSCRIPTIONS,
  wanted,
} from '../src/models.ts'

// Which model a durable agent runs on: a family or a model, and where it goes when its sign-in is
// missing — Ultimate's rules, without a model or a sign-in anywhere near.

const OFFERED: Offered[] = [
  { provider: CLAUDE_CODE, id: 'claude-opus-5-5', name: 'Claude Opus 5.5 on a Claude Code plan' },
  { provider: CLAUDE_CODE, id: 'claude-sonnet-5', name: 'Claude Sonnet 5 on a Claude Code plan' },
  { provider: 'anthropic', id: 'claude-opus-5-5', name: 'Claude Opus 5.5' },
  { provider: OPENAI_CODEX, id: 'gpt-6-astra', name: 'GPT-6 Astra on a ChatGPT plan' },
]

describe('a model said the way people say it', () => {
  it('is a family when it names one, whatever its case', () => {
    expect(resolveSaid('Review', OFFERED)).toEqual({ ok: true, provider: 'family', id: 'review' })
    expect(resolveSaid('family/fast', OFFERED)).toEqual({
      ok: true,
      provider: 'family',
      id: 'fast',
    })
  })

  it('is the model it names in full', () => {
    expect(resolveSaid('openai-codex/gpt-6-astra', OFFERED)).toEqual({
      ok: true,
      provider: OPENAI_CODEX,
      id: 'gpt-6-astra',
    })
  })

  it('does not substitute an alias or another provider for a pinned OpenRouter ID', () => {
    const id = 'anthropic/claude-opus-5.5'
    const alias = {
      provider: 'openrouter',
      id: '~anthropic/claude-opus-latest',
      name: 'Anthropic: Claude Opus 5.5 (Latest)',
    }
    const nearby = [...OFFERED, alias, { ...alias, provider: 'gateway', id }]
    expect(resolveSaid(`openrouter/${id}`, nearby).ok).toBe(false)
    expect(resolveSaid(`openrouter/${id}`, [...nearby, { ...alias, id }])).toEqual({
      ok: true,
      provider: 'openrouter',
      id,
    })
  })

  it('prefers a plan to a key for the same model', () => {
    expect(resolveSaid('opus 5.5', OFFERED)).toEqual({
      ok: true,
      provider: CLAUDE_CODE,
      id: 'claude-opus-5-5',
    })
  })

  it('asks which when it could be more than one', () => {
    const found = resolveSaid('claude', OFFERED)
    expect(found.ok).toBe(false)
    if (!found.ok) expect(found.reason).toContain('which')
  })

  it('says what it runs when it is none of them', () => {
    const found = resolveSaid('surely-not-a-model', OFFERED)
    expect(found.ok).toBe(false)
    if (!found.ok) expect(found.reason).toContain('family')
  })

  it('refuses a full name nobody offers here, once something is offered', () => {
    expect(resolveSaid('openai-codex/gpt-1', OFFERED).ok).toBe(false)
  })

  // TADE-1H: a config written for the Claude Code harness names its aliases — `opus` under
  // `anthropic` — and is read as durable's (`gone.ts`), so durable must place them.
  it('takes a Claude Code alias as the newest of that line, on a plan', () => {
    const offered: Offered[] = [
      ...OFFERED,
      {
        provider: CLAUDE_CODE,
        id: 'claude-opus-4-8',
        name: 'Claude Opus 4.8 on a Claude Code plan',
      },
      { provider: CLAUDE_CODE, id: 'claude-opus-5', name: 'Claude Opus 5 on a Claude Code plan' },
      {
        provider: CLAUDE_CODE,
        id: 'claude-sonnet-4-6',
        name: 'Claude Sonnet 4.6 on a Claude Code plan',
      },
    ]
    expect(resolveSaid('opus', offered)).toEqual({
      ok: true,
      provider: CLAUDE_CODE,
      id: 'claude-opus-5-5',
    })
    expect(resolveSaid('Sonnet', offered)).toEqual({
      ok: true,
      provider: CLAUDE_CODE,
      id: 'claude-sonnet-5',
    })
  })

  // 26 Dec, ipax: `opus` took the catalog's newest, `claude-opus-5-6`, which the Claude Code
  // sign-in could not run, and the server's orchestrator answered Slack `no_model`.
  it('takes an alias as the newest its sign-in says it runs, not the newest in the catalog', () => {
    const offered: Offered[] = [
      ...OFFERED,
      {
        provider: CLAUDE_CODE,
        id: 'claude-opus-5-6',
        name: 'Claude Opus 5.6 on a Claude Code plan',
      },
    ]
    const runs = new Set([`${CLAUDE_CODE}/claude-opus-5-5`, `${CLAUDE_CODE}/claude-sonnet-5`])
    expect(resolveSaid('opus', offered, runs)).toEqual({
      ok: true,
      provider: CLAUDE_CODE,
      id: 'claude-opus-5-5',
    })
    expect(resolveSaid('anthropic/opus', offered, runs)).toMatchObject({ id: 'claude-opus-5-5' })
    // Where the sign-in has said nothing, the catalog's newest stands.
    expect(resolveSaid('opus', offered)).toMatchObject({ id: 'claude-opus-5-6' })
  })

  it('reads a full name it cannot place by the model it names', () => {
    expect(resolveSaid('anthropic/opus', OFFERED)).toEqual({
      ok: true,
      provider: CLAUDE_CODE,
      id: 'claude-opus-5-5',
    })
  })
})

describe('what a launch asks for', () => {
  it('is the default family when nothing was chosen', () => {
    const chosen = wanted(undefined, undefined)
    expect(chosen.family).toBe('default')
    expect(chosen.model).toEqual(refOf(FAMILIES.default?.model))
    expect(chosen.thinking).toBe(FAMILIES.default?.thinking)
  })

  it('is a family’s model, with the thinking that was asked for over the family’s', () => {
    const chosen = wanted({ provider: 'family', id: 'review' }, 'low')
    expect(chosen.model).toEqual(refOf(FAMILIES.review?.model))
    expect(chosen.thinking).toBe('low')
  })

  it('is the model named, outright', () => {
    expect(wanted({ provider: OPENAI_CODEX, id: 'gpt-6-astra' }, undefined)).toEqual({
      model: { provider: OPENAI_CODEX, modelId: 'gpt-6-astra' },
      thinking: null,
      family: null,
    })
  })
})

describe('falling back from a model with no sign-in', () => {
  const opus = { provider: CLAUDE_CODE, modelId: 'claude-opus-5-5' }

  it('stays where it is when its sign-in is there', () => {
    expect(fallbackFor(opus, { models: [opus] })).toBeNull()
  })

  it('says nothing while nothing is known about what is signed in', () => {
    expect(fallbackFor(opus, { models: [] })).toBeNull()
  })

  it('goes to the same model on another plan before anything else', () => {
    const other = { provider: 'another-plan', modelId: 'claude-opus-5-5' }
    const codex = { provider: OPENAI_CODEX, modelId: 'claude-opus-5-5' }
    expect(fallbackFor(opus, { models: [other, codex] })).toMatchObject({
      to: codex,
      reason: 'same',
    })
  })

  it('never moves a plan onto a key that bills per token', () => {
    const key = { provider: 'anthropic', modelId: 'claude-opus-5-5' }
    const fell = fallbackFor(opus, { models: [key] })
    expect(fell).toMatchObject({ to: null, reason: 'none' })
    if (fell) expect(fallbackWords(fell)).toContain('sign in to claude-code')
  })

  it('goes to the default family when the same model is nowhere', () => {
    const codex = { provider: OPENAI_CODEX, modelId: 'gpt-6-astra' }
    const fell = fallbackFor(codex, { models: [opus] })
    expect(fell).toMatchObject({ to: opus, reason: 'default' })
    if (fell) expect(fallbackWords(fell)).toContain('now runs on claude-code/claude-opus-5-5')
  })
})

describe('the models the adapter offers', () => {
  it('include an endpoint pi’s models.json adds, which a route or the orchestrator then runs on', async () => {
    const { mkdirSync, writeFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { tmp } = await import('../../../../test/fixtures/mkrepo.ts')
    const { DurableAdapter } = await import('../src/adapter.ts')
    const home = tmp('tade-durable-models-')
    const dir = join(home, '.pi', 'agent')
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'models.json'),
      JSON.stringify({
        providers: {
          openrouter: {
            baseUrl: 'http://127.0.0.1:1/v1',
            api: 'openai-completions',
            apiKey: 'or-key',
            models: [{ id: 'moonshotai/kimi-k3', name: 'Kimi K3', contextWindow: 256000 }],
          },
        },
      }),
    )
    const adapter = new DurableAdapter({ runDir: tmp('tade-durable-models-run-'), home, env: {} })
    const models = await adapter.models()
    // What pays is the harness's declaration on each model, not a second list in the window.
    for (const one of models) expect(one.subscription).toBe(SUBSCRIPTIONS.has(one.provider))
    // Beside the families and the plans, never in place of them, and listed once.
    expect(models.map((one) => one.id)).toContain('family/default')
    expect(models.filter((one) => one.id === 'openrouter/moonshotai/kimi-k3')).toEqual([
      expect.objectContaining({ provider: 'openrouter', name: 'Kimi K3', contextWindow: 256000 }),
    ])
    expect(await adapter.resolveModel('openrouter/moonshotai/kimi-k3')).toEqual({
      ok: true,
      provider: 'openrouter',
      id: 'moonshotai/kimi-k3',
    })
    // And with nothing set up, a provider nobody named is still refused rather than guessed.
    const bare = new DurableAdapter({
      runDir: tmp('tade-durable-models-run-'),
      home: tmp('tade-durable-models-bare-'),
      env: {},
    })
    expect((await bare.resolveModel('openrouter/moonshotai/kimi-k3')).ok).toBe(false)
  })

  it('resolve `opus` to what Claude Code runs, though the catalog offers a newer one', async () => {
    const { mkdirSync, writeFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { tmp } = await import('../../../../test/fixtures/mkrepo.ts')
    const { DurableAdapter } = await import('../src/adapter.ts')
    const offered = (
      await new DurableAdapter({
        runDir: tmp('tade-durable-o-'),
        home: tmp('tade-durable-o-h-'),
        env: {},
      }).models()
    )
      .map((one) => one.id)
      .filter((id) => id.startsWith(`${CLAUDE_CODE}/claude-opus-`))
    // Before any discovery: the vendored provider's own list, whose Opus is 5.5.
    const bare = new DurableAdapter({
      runDir: tmp('tade-durable-o-run-'),
      home: tmp('tade-durable-o-bare-'),
      env: {},
    })
    expect(offered).toContain(`${CLAUDE_CODE}/claude-opus-5-6`)
    expect(await bare.resolveModel('opus')).toEqual({
      ok: true,
      provider: CLAUDE_CODE,
      id: 'claude-opus-5-5',
    })
    // After discovery: what Claude Code said it runs, kept in pi's model store.
    const home = tmp('tade-durable-o-home-')
    const dir = join(home, '.pi', 'agent')
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'models-store.json'),
      JSON.stringify({ 'claude-code': { models: [{ id: 'claude-opus-5' }] } }),
    )
    const found = new DurableAdapter({ runDir: tmp('tade-durable-o-run-'), home, env: {} })
    expect(await found.resolveModel('opus')).toEqual({
      ok: true,
      provider: CLAUDE_CODE,
      id: 'claude-opus-5',
    })
  })
})
