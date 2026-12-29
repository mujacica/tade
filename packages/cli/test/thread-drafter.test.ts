import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Door } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { onOpenRouter, providerOf, threadDrafters } from '../src/thread-drafter.ts'

// How a window reaches the model a thread is named with (design §3.3, D5): the small route on
// OpenRouter with the key pi keeps, Haiku on Anthropic's own API or through OpenRouter, and why
// not for anything else — every call asking the links door first. Requests go to a `fetch` that
// answers from here: nothing reaches a model.

const open: Door = { inUse: () => false, pass: async () => {}, why: async () => null }

/** A home whose pi signed in to OpenRouter, as this machine's had on 29 Dec. */
function signedIn(): string {
  const home = tmp('tade-thread-drafter-')
  mkdirSync(join(home, '.pi', 'agent'), { recursive: true })
  writeFileSync(
    join(home, '.pi', 'agent', 'auth.json'),
    JSON.stringify({
      openrouter: { type: 'oauth', access: 'sk-or-v1-test', refresh: '', expires: 9e15 },
    }),
  )
  return home
}

/** A fetch that answers a Messages request, and what it was asked. */
function messages(text: string) {
  const asked: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] =
    []
  const answer = (async (url: string, init: RequestInit) => {
    asked.push({
      url,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(init.body as string) as Record<string, unknown>,
    })
    return new Response(
      JSON.stringify({
        model: 'mistralai/mistral-5-flash',
        content: [
          { type: 'thinking', thinking: 'a title…' },
          { type: 'text', text },
        ],
        usage: { input_tokens: 54, output_tokens: 229 },
      }),
      { status: 200 },
    )
  }) as typeof globalThis.fetch
  return { fetch: answer, asked }
}

const draft = { tier: 'cheap' as const, system: 's', prompt: 'p', maxTokens: 1024 }

describe('thread drafters', () => {
  it('asks the small route on OpenRouter’s Messages route, with pi’s key as a bearer', async () => {
    const { fetch, asked } = messages('Laptop fan running loud')
    const drafters = threadDrafters(open, { home: signedIn(), env: {}, fetch })
    const drafter = await drafters({ id: 'openrouter/mistralai/mistral-5-flash' })
    if (typeof drafter === 'string') throw new Error(drafter)
    const got = await drafter.draft({ ...draft, signal: new AbortController().signal })
    expect(got).toMatchObject({
      text: 'Laptop fan running loud',
      inputTokens: 54,
      outputTokens: 229,
    })
    expect(asked[0]?.url).toBe('https://openrouter.ai/api/v1/messages')
    expect(asked[0]?.headers.authorization).toBe('Bearer sk-or-v1-test')
    expect(asked[0]?.body).toMatchObject({ model: 'mistralai/mistral-5-flash', max_tokens: 1024 })
  })

  it('asks Haiku on Anthropic’s API where there is a key, else through OpenRouter', async () => {
    const own = messages('Fan noise')
    const withKey = threadDrafters(open, {
      home: signedIn(),
      env: { ANTHROPIC_API_KEY: 'sk-ant-test' },
      fetch: own.fetch,
    })
    const direct = await withKey({ provider: 'anthropic', id: 'claude-haiku-5-5' })
    if (typeof direct === 'string') throw new Error(direct)
    await direct.draft({ ...draft, signal: new AbortController().signal })
    expect(own.asked[0]?.url).toBe('https://api.anthropic.com/v1/messages')
    expect(own.asked[0]?.headers['x-api-key']).toBe('sk-ant-test')
    expect(own.asked[0]?.body.model).toBe('claude-haiku-5-5')

    const routed = messages('Fan noise')
    const without = threadDrafters(open, { home: signedIn(), env: {}, fetch: routed.fetch })
    const through = await without({ provider: 'anthropic', id: 'claude-haiku-5-5' })
    if (typeof through === 'string') throw new Error(through)
    await through.draft({ ...draft, signal: new AbortController().signal })
    expect(routed.asked[0]?.url).toBe('https://openrouter.ai/api/v1/messages')
    expect(routed.asked[0]?.body.model).toBe('anthropic/claude-haiku-5.5')
  })

  it('says why where nothing here reaches the model, and never sends a subscription’s', async () => {
    const nowhere = threadDrafters(open, { home: tmp('tade-thread-drafter-none-'), env: {} })
    expect(await nowhere({ id: 'openrouter/mistralai/mistral-5-flash' })).toMatch(
      /no OpenRouter key here/,
    )
    expect(await nowhere({ provider: 'anthropic', id: 'claude-haiku-5-5' })).toBe(
      'no Anthropic API key and no OpenRouter key here',
    )
    expect(await nowhere({ id: 'claude-code/claude-opus-5-5' })).toMatch(
      /reached through claude-code, which a one-off call outside it cannot use/,
    )
  })

  it('asks the links door before anything is sent', async () => {
    const { fetch, asked } = messages('x')
    const shut: Door = { ...open, why: async () => 'this project goes only to its own account' }
    const drafter = await threadDrafters(shut, { home: signedIn(), env: {}, fetch })({
      id: 'openrouter/mistralai/mistral-5-flash',
    })
    if (typeof drafter === 'string') throw new Error(drafter)
    await expect(drafter.draft({ ...draft, signal: new AbortController().signal })).rejects.toThrow(
      /goes only to its own account/,
    )
    expect(asked).toEqual([])
  })

  it('reads a model’s spelling as its provider and id', () => {
    expect(providerOf({ id: 'openrouter/mistralai/mistral-5-flash' })).toEqual({
      provider: 'openrouter',
      id: 'mistralai/mistral-5-flash',
    })
    expect(providerOf({ id: 'claude-haiku-5-5' })).toEqual({
      provider: 'anthropic',
      id: 'claude-haiku-5-5',
    })
    expect(onOpenRouter('claude-haiku-5-5')).toBe('anthropic/claude-haiku-5.5')
  })
})
