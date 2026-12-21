import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { DurableAdapter } from '../src/adapter.ts'
import { Agent } from '../src/agent.ts'
import { readLaunch } from '../src/launch.ts'
import { startCredential } from '../src/start-credential.ts'

const openrouter = { provider: 'openrouter', modelId: 'vendor/small' }
const key = 'fake-selected-test-key'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it('distinguishes missing, unreadable and present OpenRouter auth across the probe process', async () => {
  const cwd = tmp('tade-start-credential-')
  const env = { PATH: process.env.PATH, HOME: cwd, PI_CODING_AGENT_DIR: cwd, PI_OFFLINE: '1' }
  const auth = join(cwd, 'auth.json')
  const adapter = new DurableAdapter({ home: cwd, runDir: join(cwd, 'runs'), env, auth })
  const model = { id: 'openrouter/vendor/small' }
  expect(adapter.launchModel(model)).toEqual({ provider: 'openrouter', id: 'vendor/small' })
  expect(adapter.launchModel({ id: 'unqualified' })).toBeUndefined()
  expect(() => adapter.startCredential({ id: 'unqualified' }, cwd)).toThrow(
    'does not name a provider',
  )
  const check = () => adapter.startCredential(model, cwd)
  expect(await check()).toEqual({
    kind: 'blocked',
    because: 'openrouter has no credential for the selected route',
  })
  writeFileSync(auth, '{broken', { mode: 0o600 })
  expect(await check()).toEqual({
    kind: 'blocked',
    because: 'could not verify the credential for openrouter',
  })
  writeFileSync(auth, JSON.stringify({ openrouter: { type: 'api_key', key } }), { mode: 0o600 })
  expect(await check()).toEqual({ kind: 'ready', unknownQuota: true })
})

it('distinguishes an OpenRouter catalog miss from a refusal of the selected key', async () => {
  const dir = tmp('tade-or-start-')
  vi.stubEnv('PI_CODING_AGENT_DIR', dir)
  vi.stubEnv('PI_OFFLINE', undefined)
  const auth = join(dir, 'auth.json')
  writeFileSync(auth, JSON.stringify({ openrouter: { type: 'api_key', key } }))
  writeFileSync(
    join(dir, 'models-store.json'),
    JSON.stringify({
      openrouter: {
        checkedAt: Date.now(),
        models: [
          {
            id: openrouter.modelId,
            name: 'A cached Messages model',
            provider: 'openrouter',
            type: 'chat',
            api: 'anthropic-messages',
            baseUrl: 'https://openrouter.ai/api/v1',
            input: ['text'],
            reasoning: false,
            contextWindow: 8000,
            maxTokens: 1000,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          },
        ],
      },
    }),
  )
  const sent: { url: string; authorization: string | null }[] = []
  vi.stubGlobal('fetch', (async (url, init) => {
    sent.push({ url: String(url), authorization: new Headers(init?.headers).get('authorization') })
    if (url === 'https://openrouter.ai/api/v1/key') return new Response(null, { status: 403 })
    if (url === 'https://openrouter.ai/api/v1/credits') return new Response(null, { status: 503 })
    throw new Error('unexpected request to a provider')
  }) satisfies typeof fetch)
  expect(await startCredential({ ...openrouter, modelId: 'not/in-the-catalog' }, auth, {})).toEqual(
    { kind: 'ready', unknownQuota: true },
  )
  expect(sent).toEqual([])
  expect(await startCredential(openrouter, auth, {})).toEqual({
    kind: 'blocked',
    because: 'OpenRouter rejected the selected API credential',
  })
  expect(sent).toEqual(
    expect.arrayContaining([
      { url: 'https://openrouter.ai/api/v1/key', authorization: `Bearer ${key}` },
      { url: 'https://openrouter.ai/api/v1/credits', authorization: `Bearer ${key}` },
    ]),
  )
  expect(sent).toHaveLength(2)
})

it.each([
  ['{"loggedIn":true,"subscriptionType":"max"}', { kind: 'account-plan' }],
  ['{"loggedIn":true,"authMethod":"api-key"}', { kind: 'ready', unknownQuota: true }],
  [
    '{"loggedIn":false}',
    { kind: 'blocked', because: 'claude-code has no credential for the selected route' },
  ],
  [
    'private-output-that-must-not-reach-the-queue',
    { kind: 'blocked', because: 'could not verify the credential for claude-code' },
  ],
] as const)(
  'checks the Claude sign-in on the selected account and rechecks a blocked strict launch (%s)',
  async (status, answer) => {
    const cwd = tmp('tade-claude-start-')
    const dir = join(cwd, 'chosen-account')
    mkdirSync(dir)
    writeFileSync(join(dir, 'reply'), status)
    const command = join(cwd, 'claude')
    // Any use other than auth status, or without the selected account and task folder, is refused.
    writeFileSync(
      command,
      `#!/bin/sh
[ "$*" = 'auth status' ] && [ "$PI_CLAUDE_CODE_CWD" = '${cwd}' ] || exit 5
/bin/cat "$CLAUDE_CONFIG_DIR/reply"
`,
      { mode: 0o700 },
    )
    const env = {
      PATH: process.env.PATH,
      HOME: cwd,
      PI_OFFLINE: '1',
      PI_CLAUDE_CODE_COMMAND: command,
      CLAUDE_CONFIG_DIR: join(cwd, 'wrong-account'),
    }
    const adapter = new DurableAdapter({
      home: cwd,
      runDir: join(cwd, 'runs'),
      env,
      account: { name: 'chosen', kind: 'subscription', dir },
    })
    const model = { provider: 'claude-code', id: 'claude-opus-5-5' }
    expect(await adapter.startCredential(model, cwd)).toEqual(answer)
    if (answer.kind !== 'blocked') return

    // The host checks again, rather than falling back to a different credential if
    // it cannot use the route that was selected. No prompt reaches any provider.
    const spec = adapter.launchSpec({
      run: 'shop/refund/agent',
      task: 'shop/refund',
      cwd,
      prompt: '',
      model,
      strictRoute: true,
    })
    const ended = vi.fn()
    const agent = new Agent({
      launch: readLaunch(spec.args[1]!),
      cwd,
      env: { PI_CLAUDE_CODE_COMMAND: command, CLAUDE_CONFIG_DIR: dir, HOME: cwd },
      calls: join(cwd, 'calls'),
      lettingGo: () => false,
      log: () => {},
      onEnded: ended,
    })
    try {
      await agent.open('Do not send this opening to a provider.')
      expect(ended).toHaveBeenCalledExactlyOnceWith(
        1,
        `the durable harness could not start: ${answer.because}`,
      )
    } finally {
      await agent.close()
    }
  },
)
