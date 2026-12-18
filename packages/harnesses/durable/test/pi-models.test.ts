import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { availableModels, credentials, loggedInProviders, usableModels } from '../src/pi-models.ts'

// What pi keeps of a machine's models and sign-ins (`~/.pi/agent`), read the way pi reads it:
// what setup offers to choose from, what the machine's inventory names, and which providers are
// paid for how. Read past it, a machine set up with a local model had none.

describe('the catalog', () => {
  it('says what each model costs, and nothing it cannot read', async () => {
    const home = tmp('pi-home-')
    mkdirSync(join(home, '.pi', 'agent'), { recursive: true })
    // Shaped the way pi keeps it: per provider, per model, dollars per million tokens.
    writeFileSync(
      join(home, '.pi', 'agent', 'models-store.json'),
      JSON.stringify({
        openrouter: {
          models: [
            {
              id: 'moonshotai/kimi-k2.6',
              name: 'Kimi K2.6',
              cost: { input: 0.95, output: 4, cacheRead: 0.16, cacheWrite: 0 },
              contextWindow: 262144,
            },
            { id: 'auto', name: 'Auto Router', cost: { input: 'depends', output: 0 } },
          ],
        },
      }),
    )
    expect(await availableModels(home)).toEqual([
      {
        id: 'openrouter/moonshotai/kimi-k2.6',
        provider: 'openrouter',
        name: 'Kimi K2.6',
        price: { input: 0.95, output: 4, cacheRead: 0.16, cacheWrite: 0 },
        contextWindow: 262144,
      },
      { id: 'openrouter/auto', provider: 'openrouter', name: 'Auto Router' },
    ])
  })

  it('and the sign-ins are read wherever PI_CODING_AGENT_DIR puts pi’s agent directory', async () => {
    // pi keeps both there and never in the home, and so does an adapter
    // whose pi is launched with it.
    const home = tmp('pi-home-')
    const moved = tmp('pi-agent-')
    writeFileSync(
      join(moved, 'models-store.json'),
      JSON.stringify({
        openrouter: { models: [{ id: 'moonshotai/kimi-k2.6', name: 'Kimi K2.6' }] },
        anthropic: { models: [{ id: 'claude-opus-5', name: 'Claude Opus 5' }] },
      }),
    )
    writeFileSync(join(moved, 'auth.json'), JSON.stringify({ openrouter: { type: 'api_key' } }))
    const env = { PI_CODING_AGENT_DIR: moved }
    expect((await usableModels(home, env)).map((model) => model.id)).toEqual([
      'openrouter/moonshotai/kimi-k2.6',
    ])
    expect(await loggedInProviders(home, env)).toEqual(['openrouter'])
    expect(await credentials(home, env)).toEqual({ openrouter: 'api-key' })
    // Launched without it, pi reads the home's, which has neither.
    expect(await usableModels(home, {})).toEqual([])
    expect(await credentials(home, {})).toEqual({})
    // A key in the environment is filed under the provider pi calls it by:
    // Azure has been `azure` since pi 1.0.3, not `azure-openai-responses`.
    expect(await credentials(home, { AZURE_OPENAI_API_KEY: 'k' })).toEqual({ azure: 'env-key' })
  })
})

describe('an endpoint written into models.json', () => {
  it('is a model to choose, and its key is a sign-in, as pi reads it', async () => {
    // Setup offers "a local model — Ollama, llama.cpp, LM Studio, anything
    // OpenAI-shaped", which is pi's models.json; read past it, a box set up
    // that way had no model and was told it was signed in to nothing.
    const home = tmp('pi-home-')
    const dir = join(home, '.pi', 'agent')
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'models-store.json'),
      JSON.stringify({ openrouter: { models: [{ id: 'moonshotai/kimi-k2.6', name: 'Kimi' }] } }),
    )
    writeFileSync(
      join(dir, 'models.json'),
      JSON.stringify({
        providers: {
          ollama: {
            baseUrl: 'http://localhost:11434/v1',
            api: 'openai-completions',
            apiKey: 'ollama',
            models: [{ id: 'qwen2.5-coder:7b', contextWindow: 32768 }],
          },
          // No key: pi then looks in the environment, so nothing here says it is usable.
          vllm: { baseUrl: 'http://gpu:8000/v1', models: [{ id: 'llama' }] },
        },
      }),
    )
    expect((await availableModels(home, {})).map((model) => model.id)).toEqual([
      'openrouter/moonshotai/kimi-k2.6',
      'ollama/qwen2.5-coder:7b',
      'vllm/llama',
    ])
    expect(await loggedInProviders(home, {})).toEqual(['ollama'])
    expect(await credentials(home, {})).toEqual({ ollama: 'api-key' })
    expect((await usableModels(home, {})).map((model) => model.id)).toEqual([
      'ollama/qwen2.5-coder:7b',
    ])
  })
})
