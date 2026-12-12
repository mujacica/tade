import { checkSpec } from '@tade/sandboxes-core'
import { describe, expect, it } from 'vitest'
import { allowFor, boxEnv, PLACEHOLDER, routeSecrets, routesFor, spentByOf } from '../src/env.ts'
import { subscriptionOf, subscriptionSecret } from '../src/subscriptions.ts'

describe('a box’s environment', () => {
  it('points Claude Code at the proxy with a placeholder for a key', () => {
    const env = boxEnv({ route: { kind: 'anthropic' }, git: { 'https://github.com/': 'github' } })
    expect(env).toMatchObject({
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:8080/anthropic',
      ANTHROPIC_API_KEY: PLACEHOLDER,
      HTTPS_PROXY: 'http://127.0.0.1:8080',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'url.http://127.0.0.1:8080/github/.insteadOf',
      GIT_CONFIG_VALUE_0: 'https://github.com/',
    })
    expect(routesFor({ kind: 'anthropic' }, ['github'])).toEqual(['anthropic', 'github'])
    expect(allowFor({ kind: 'anthropic' })).toEqual([])
  })

  it('follows OpenRouter’s own instructions for Claude Code', () => {
    expect(boxEnv({ route: { kind: 'openrouter' } })).toMatchObject({
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:8080/openrouter/api',
      ANTHROPIC_AUTH_TOKEN: PLACEHOLDER,
      ANTHROPIC_API_KEY: '',
    })
    expect(boxEnv({ route: { kind: 'openai' } })).toMatchObject({
      OPENAI_BASE_URL: 'http://127.0.0.1:8080/openai/v1',
      OPENAI_API_KEY: PLACEHOLDER,
    })
  })

  it('gives a subscription box its own token, a tunnel to Anthropic alone and no route', () => {
    const claude = { kind: 'subscription', vendor: 'anthropic', token: 'x' } as const
    const env = boxEnv({ route: { ...claude, token: 'sk-ant-oat01-fake' } })
    // Handed as a secret, never in the environment the box's files say.
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined()
    expect(routeSecrets({ ...claude, token: 'sk-ant-oat01-fake' })).toEqual({
      CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-fake',
    })
    expect(env.ANTHROPIC_BASE_URL).toBeUndefined()
    expect(allowFor(claude)).toEqual(['api.anthropic.com:443'])
    expect(routesFor(claude)).toEqual([])
    // Nothing the proxy sees: the harness's own record is what it spent.
    expect(spentByOf(claude)).toBe('harness')
    // A token vendor's box is never made without its token.
    expect(() => routeSecrets({ kind: 'subscription', vendor: 'anthropic' })).toThrow(
      /used with its token/,
    )
  })

  it('gives a refreshable subscription’s box its vendor’s route and a placeholder, never a token', () => {
    const codex = { kind: 'subscription', vendor: 'openai' } as const
    const env = boxEnv({ route: codex, git: { 'https://github.com/': 'github' } })
    expect(env).toMatchObject({
      OPENAI_BASE_URL: 'http://127.0.0.1:8080/chatgpt',
      OPENAI_API_KEY: PLACEHOLDER,
    })
    expect(Object.keys(env).some((name) => /TOKEN|AUTH/.test(name))).toBe(false)
    // No tunnel: every call goes by the route, where the proxy attaches the token and reads usage.
    expect(allowFor(codex)).toEqual([])
    expect(routesFor(codex, ['github'])).toEqual(['chatgpt', 'github'])
    expect(spentByOf(codex)).toBe('egress')
    expect(routeSecrets(codex)).toEqual({})
    expect(spentByOf({ kind: 'openai' })).toBe('egress')
  })

  it('adds the server’s own tunnels to every route’s, each once, after the route’s', () => {
    const also = ['github.com:443', 'registry.npmjs.org:443', 'api.anthropic.com:443']
    const claude = { kind: 'subscription', vendor: 'anthropic', token: 'x' } as const
    expect(allowFor(claude, also)).toEqual([
      'api.anthropic.com:443',
      'github.com:443',
      'registry.npmjs.org:443',
    ])
    expect(allowFor({ kind: 'anthropic' }, also)).toEqual(also)
    expect(allowFor({ kind: 'subscription', vendor: 'openai' }, ['github.com:443'])).toEqual([
      'github.com:443',
    ])
  })

  it('keeps each person’s subscription per vendor, Anthropic’s under the name it always had', () => {
    expect(subscriptionSecret(null)).toBe('subscription')
    expect(subscriptionSecret('u_ada')).toBe('subscription:u_ada')
    expect(subscriptionSecret(null, 'anthropic')).toBe('subscription')
    expect(subscriptionSecret(null, 'openai')).toBe('subscription.openai')
    expect(subscriptionSecret('u_ada', 'openai')).toBe('subscription.openai:u_ada')
    expect(() => subscriptionOf('nobody')).toThrow(/no subscription to nobody/)
    expect(() => boxEnv({ route: { kind: 'subscription', vendor: 'nobody' } })).toThrow(
      /no subscription to nobody/,
    )
  })

  it('is something a sandbox spec accepts: nothing in it looks like a key', () => {
    for (const route of [
      { kind: 'anthropic' },
      { kind: 'openrouter' },
      { kind: 'openai' },
      { kind: 'subscription', vendor: 'anthropic', token: 'sk-ant-oat01-x' },
      { kind: 'subscription', vendor: 'openai' },
    ] as const) {
      expect(() =>
        checkSpec({ id: 'box', task: 'tade/x', env: boxEnv({ route }), egress: null }),
      ).not.toThrow()
    }
  })
})
