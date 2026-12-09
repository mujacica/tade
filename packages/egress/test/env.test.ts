import { checkSpec } from '@tade/sandboxes-core'
import { describe, expect, it } from 'vitest'
import { allowFor, boxEnv, PLACEHOLDER, routesFor } from '../src/env.ts'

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
    const env = boxEnv({ route: { kind: 'subscription', token: 'sk-ant-oat01-fake' } })
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe('sk-ant-oat01-fake')
    expect(env.ANTHROPIC_BASE_URL).toBeUndefined()
    expect(allowFor({ kind: 'subscription', token: 'x' })).toEqual(['api.anthropic.com:443'])
    expect(routesFor({ kind: 'subscription', token: 'x' })).toEqual([])
  })

  it('is something a sandbox spec accepts: nothing in it looks like a key', () => {
    for (const route of [
      { kind: 'anthropic' },
      { kind: 'openrouter' },
      { kind: 'openai' },
      { kind: 'subscription', token: 'sk-ant-oat01-x' },
    ] as const) {
      expect(() =>
        checkSpec({ id: 'box', task: 'tade/x', env: boxEnv({ route }), egress: null }),
      ).not.toThrow()
    }
  })
})
