import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { getOrThrow } from '@earendil-works/pi-durable/env'
import { registerEnvConformance } from '@earendil-works/pi-durable/testing'
import type { SandboxProvider, SandboxSpec } from '@tade/sandboxes-core'
import { FirecrackerProvider, INSTALLED } from '@tade/sandboxes-firecracker'
import { GvisorProvider } from '@tade/sandboxes-gvisor'
import { NoneProvider } from '@tade/sandboxes-none'
import { afterAll, describe, expect, it } from 'vitest'
import {
  BoxEnvServer,
  type BoxExecutionEnv,
  installBoxEnv,
  MODEL_CREDENTIAL,
  withoutCredentials,
} from '../src/box-env.ts'

// A durable agent's environment in a Tade Server's box (`box-env.ts`): Pi Durable's own conformance
// suite for an `ExecutionEnv`, run against a real box of every provider a node can make one with.
// `none` runs everywhere; gVisor and Firecracker only where they can make a box, and are skipped
// with their own probe's reason where they cannot — never passed over quietly.

const context = BACKGROUND_CONTEXT
const root = mkdtempSync(join(tmpdir(), 'tade-boxenv-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

let made = 0
const spec = (over: Partial<SandboxSpec> = {}): SandboxSpec => ({
  id: `env-${process.pid}-${made++}`,
  task: 'tade/box-env',
  env: {},
  egress: null,
  ...over,
})

/** A box, its environment, `use`, and both gone after. */
async function inBox(
  provider: SandboxProvider,
  use: (env: BoxExecutionEnv, server: BoxEnvServer) => Promise<void>,
  over: Partial<SandboxSpec> = {},
): Promise<void> {
  const box = await provider.create(spec(over))
  const server = new BoxEnvServer(await installBoxEnv(box))
  try {
    await use(server.env(box.info.workdir), server)
  } finally {
    await server.close()
    await box.destroy()
  }
}

const providers: [string, () => SandboxProvider][] = [
  ['none', () => new NoneProvider({ root: join(root, 'none') })],
  ['gvisor', () => new GvisorProvider({ root: join(root, 'gvisor') })],
  [
    'firecracker',
    () =>
      new FirecrackerProvider({
        root: join(root, 'firecracker'),
        firecracker: join(process.env.TADE_FIRECRACKER_LIB || INSTALLED, 'firecracker'),
        limits: { cpus: 2, memoryBytes: 1024 ** 3 },
      }),
  ],
]

for (const [name, make] of providers) {
  const provider = make()
  const ready = await provider.probe()
  const skip = ready.ok ? '' : `${name} cannot make boxes here (${ready.why}: ${ready.reason})`
  registerEnvConformance(
    {
      describe: (title, suite) =>
        skip ? describe.skip(`${title} — ${skip}`, suite) : describe(title, suite),
      expect: expect as never,
      it: (title, test, timeoutMs) => it(title, test, timeoutMs ?? 30_000),
    },
    `a durable agent's environment in a ${name} box`,
    (use) => inBox(provider, use),
  )

  describe.skipIf(!ready.ok)(`no model credential in a ${name} box`, () => {
    it('takes every credential the box was started with out of what its commands run under', async () => {
      // A box made by somebody else may name one anyway: a placeholder, and a subscription's token.
      await inBox(
        provider,
        async (env) => {
          let out = ''
          const ran = await env.exec(
            'env',
            {
              onOutput: (text) => {
                out += text
              },
            },
            context,
          )
          expect(getOrThrow(ran).exitCode).toBe(0)
          expect(out).toContain('FINE=yes')
          expect(out).not.toContain('ANTHROPIC_API_KEY')
          expect(out).not.toContain('CLAUDE_CODE_OAUTH_TOKEN')
          expect(out).not.toContain('not-a-real-token')
        },
        {
          env: { FINE: 'yes', ANTHROPIC_API_KEY: 'tade-egress-placeholder' },
          secrets: { CLAUDE_CODE_OAUTH_TOKEN: 'not-a-real-token' },
        },
      )
    })

    it('never hands a command a credential it was asked to add', async () => {
      await inBox(provider, async (env) => {
        let out = ''
        const ran = await env.exec(
          ['sh', '-c', 'printf "%s|%s|%s" "$OPENAI_API_KEY" "$SMUGGLED" "$KEPT"'],
          {
            env: {
              OPENAI_API_KEY: 'tade-egress-placeholder',
              SMUGGLED: 'sk-ant-api03-abcdefghijklmnop',
              KEPT: 'kept',
            },
            onOutput: (text) => {
              out += text
            },
          },
          context,
        )
        expect(getOrThrow(ran).exitCode).toBe(0)
        expect(out).toBe('||kept')
      })
    })
  })
}

describe('a box whose environment has gone', () => {
  it('answers a call with a failed result rather than a throw', async () => {
    await inBox(new NoneProvider({ root: join(root, 'gone') }), async (env, server) => {
      getOrThrow(await env.writeFile('a.txt', 'a', context))
      await server.close()
      const read = await env.readTextFile('a.txt', context)
      expect(read.ok).toBe(false)
      if (!read.ok) expect(read.error.message).toContain('was closed')
      const ran = await env.exec('true', undefined, context)
      expect(ran.ok).toBe(false)
      if (!ran.ok) expect(ran.error.name).toBe('ExecutionError')
    })
  })

  it('works in the box, not on the node: a relative path is the workdir’s', async () => {
    await inBox(new NoneProvider({ root: join(root, 'where') }), async (env) => {
      const at = getOrThrow(await env.absolutePath('x', context))
      expect(at.startsWith(join(root, 'where'))).toBe(true)
      expect(env.id).toMatch(/^tade-box:env-/)
    })
  })
})

describe('what counts as a model credential', () => {
  it('is every name a provider reads a key from, and nothing else', () => {
    for (const name of [
      'ANTHROPIC_API_KEY',
      'ANTHROPIC_AUTH_TOKEN',
      'CLAUDE_CODE_OAUTH_TOKEN',
      'OPENAI_API_KEY',
      'OPENROUTER_API_KEY',
      'HF_TOKEN',
      'AWS_SECRET_ACCESS_KEY',
      'AWS_SESSION_TOKEN',
      'GOOGLE_APPLICATION_CREDENTIALS',
    ])
      expect(MODEL_CREDENTIAL.test(name), name).toBe(true)
    for (const name of ['PATH', 'HOME', 'HTTPS_PROXY', 'OPENAI_BASE_URL', 'TOKENIZERS_PARALLELISM'])
      expect(MODEL_CREDENTIAL.test(name), name).toBe(false)
  })

  it('drops a key-shaped value under any name', () => {
    expect(
      withoutCredentials({ A: 'sk-or-v1-0123456789abcdef0123', B: 'plain', OPENAI_API_KEY: 'x' }),
    ).toEqual({ B: 'plain' })
    expect(withoutCredentials(undefined)).toBeUndefined()
  })
})
