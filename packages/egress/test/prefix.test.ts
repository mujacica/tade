import { describe, expect, it } from 'vitest'
import { prefixOf } from '../src/prefix.ts'

const system = [{ type: 'text', text: 'You are careful.' }]
const tools = [{ name: 'bash', input_schema: { type: 'object' } }]

describe('a request’s prefix hash', () => {
  it('is the same while the model, the tools and the instructions are, however the messages grow', () => {
    const one = prefixOf('anthropic', JSON.stringify({ model: 'm', system, tools, messages: [] }))
    const two = prefixOf(
      'anthropic',
      JSON.stringify({ model: 'm', system, tools, messages: [{ role: 'user', content: 'more' }] }),
    )
    expect(one).toMatch(/^[0-9a-f]{16}$/)
    expect(two).toBe(one)
  })

  it('changes with the instructions, the tools or the model', () => {
    const base = { model: 'm', system, tools, messages: [] }
    const of = (over: object) => prefixOf('anthropic', JSON.stringify({ ...base, ...over }))
    const was = of({})
    expect(of({ system: [{ type: 'text', text: 'You are hasty.' }] })).not.toBe(was)
    expect(of({ tools: [] })).not.toBe(was)
    expect(of({ model: 'n' })).not.toBe(was)
  })

  it('reads chat completions’ leading system messages and Responses’ instructions', () => {
    const chat = (first: string) =>
      prefixOf(
        'openai-chat',
        JSON.stringify({
          model: 'm',
          messages: [
            { role: 'system', content: first },
            { role: 'user', content: 'hi' },
          ],
        }),
      )
    expect(chat('a')).toMatch(/^[0-9a-f]{16}$/)
    expect(chat('a')).not.toBe(chat('b'))
    const responses = (instructions: string) =>
      prefixOf('openai-responses', JSON.stringify({ model: 'm', instructions, input: 'hi' }))
    expect(responses('a')).not.toBe(responses('b'))
  })

  it('is nothing for a body that is not JSON, or that has nothing a cache could key on', () => {
    expect(prefixOf('anthropic', 'not json')).toBeNull()
    expect(prefixOf('anthropic', '[1]')).toBeNull()
    expect(prefixOf('anthropic', JSON.stringify({ model: 'm', messages: [] }))).toBeNull()
  })
})
