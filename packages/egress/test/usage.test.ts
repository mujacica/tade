import { gunzipSync, gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { readUsage, sseData, usageReader, usedNothing } from '../src/usage.ts'

const stream = (events: unknown[]) =>
  events.map((e) => `event: x\ndata: ${JSON.stringify(e)}\n\n`).join('')

describe('what a call used', () => {
  it('reads the Anthropic stream, the delta’s counts standing for the start’s', () => {
    const r = usageReader('anthropic', 'text/event-stream; charset=utf-8')
    const text = stream([
      {
        type: 'message_start',
        message: {
          model: 'claude-sonnet-5-5',
          usage: {
            input_tokens: 10,
            cache_creation_input_tokens: 2000,
            cache_read_input_tokens: 0,
            output_tokens: 1,
          },
        },
      },
      { type: 'content_block_delta', delta: { text: 'hi' } },
      { type: 'message_delta', usage: { output_tokens: 42 } },
    ])
    // Split mid-line, as a network does.
    r.push(Buffer.from(text.slice(0, 50)))
    r.push(Buffer.from(text.slice(50)))
    expect(r.done()).toEqual({
      model: 'claude-sonnet-5-5',
      input: 10,
      output: 42,
      cacheRead: 0,
      cacheWrite: 2000,
      providerUsd: null,
    })
  })

  it('reads OpenRouter’s cost from message_start or from message_delta, whichever carries it', () => {
    const start = readUsage('anthropic', [
      {
        type: 'message_start',
        message: {
          model: 'anthropic/claude-sonnet-5.5',
          usage: { input_tokens: 5, output_tokens: 1, cost: 0.0016 },
        },
      },
      { type: 'message_delta', usage: { output_tokens: 9 } },
    ])
    const delta = readUsage('anthropic', [
      {
        type: 'message_start',
        message: {
          model: 'anthropic/claude-sonnet-5.5',
          usage: { input_tokens: 5, output_tokens: 1 },
        },
      },
      { type: 'message_delta', usage: { output_tokens: 9, cost: 0.00013 } },
    ])
    expect(start?.providerUsd).toBe(0.0016)
    expect(delta?.providerUsd).toBe(0.00013)
    expect(delta?.output).toBe(9)
  })

  it('reads a JSON body, gzipped or not, and nothing from a body that says nothing', () => {
    const body = JSON.stringify({ model: 'm', usage: { input_tokens: 3, output_tokens: 4 } })
    const plain = usageReader('anthropic', 'application/json')
    plain.push(Buffer.from(body))
    expect(plain.done()).toMatchObject({ input: 3, output: 4 })
    const zipped = usageReader('anthropic', 'application/json')
    zipped.push(gzipSync(body))
    expect(zipped.done(gunzipSync)).toMatchObject({ input: 3 })
    const nothing = usageReader('anthropic', 'application/json')
    nothing.push(Buffer.from('<html>bad gateway</html>'))
    expect(nothing.done()).toBeNull()
    expect(readUsage('anthropic', [{ type: 'ping' }])).toBeNull()
  })

  it('takes cached tokens out of OpenAI’s prompt count, which includes them', () => {
    const chat = readUsage('openai-chat', [
      { model: 'deepseek/deepseek-v4', choices: [] },
      {
        choices: [],
        usage: {
          prompt_tokens: 3000,
          completion_tokens: 20,
          prompt_tokens_details: { cached_tokens: 2048 },
          cost: 0.0004,
        },
      },
    ])
    expect(chat).toEqual({
      model: 'deepseek/deepseek-v4',
      input: 952,
      output: 20,
      cacheRead: 2048,
      cacheWrite: 0,
      providerUsd: 0.0004,
    })
    const responses = readUsage('openai-responses', [
      { type: 'response.created', response: { usage: null } },
      {
        type: 'response.completed',
        response: {
          model: 'gpt-5.3-codex',
          usage: {
            input_tokens: 1500,
            input_tokens_details: { cached_tokens: 1152 },
            output_tokens: 7,
          },
        },
      },
    ])
    expect(responses).toEqual({
      model: 'gpt-5.3-codex',
      input: 348,
      output: 7,
      cacheRead: 1152,
      cacheWrite: 0,
      providerUsd: null,
    })
    expect(readUsage('openai-responses', [{ type: 'response.created', response: {} }])).toBeNull()
    expect(readUsage('openai-chat', [{ choices: [] }])).toBeNull()
  })

  it('skips a data line cut off, and the end-of-stream marker', () => {
    expect(sseData('data: {"a":1}\ndata: [DONE]\ndata: {"b":\n')).toEqual([{ a: 1 }])
  })

  it('knows a response-cache hit by its zeroed counters', () => {
    expect(
      usedNothing({
        model: null,
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        providerUsd: 0,
      }),
    ).toBe(true)
    expect(
      usedNothing({
        model: null,
        input: 0,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        providerUsd: 0,
      }),
    ).toBe(false)
  })
})
