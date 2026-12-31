import { describe, expect, it } from 'vitest'
import { rewriteInitialRequest } from '../vendor/pi-claude-code/claude-cli.ts'

// What a replayed history is sent as, against what the request after it is sent as: Anthropic caches
// a prompt by its beginning, so the second reads the first back only where the first is its prefix.

type Message = { role: string; content: unknown }
const text = (words: string) => [{ type: 'text', text: words }]
const said = (role: 'user' | 'assistant', words: string): Message => ({
  role,
  content: text(words),
})
const environment: Message = { role: 'system', content: text('You are in /repo.') }
const date: Message = { role: 'system', content: text("Today's date is 2026-12-30.") }

/** What the relay holds of a request, as Claude Code writes one. */
const body = (messages: Message[]) =>
  Buffer.from(JSON.stringify({ system: text('the prompt'), messages }))
const frames = (messages: Message[]) =>
  messages
    .filter((one) => one.role !== 'system')
    .map((message) => ({ type: message.role, message })) as never

const sent = (messages: Message[], snapshot: unknown[] | undefined): Message[] => {
  const out = rewriteInitialRequest(body(messages), frames(messages), snapshot)
  return JSON.parse(out.toString('utf8'), (key, value) =>
    key === 'cache_control' ? undefined : value,
  ).messages
}

describe('a history replayed with no snapshot of the system messages', () => {
  // As Claude Code replays it: the date at the end, after everything said.
  const history = [
    said('user', 'one'),
    environment,
    said('assistant', 'two'),
    said('user', 'three'),
  ]

  it('is the beginning of the request after it', () => {
    const first = sent([...history, date], undefined)
    // The snapshot kept from it, which every later request is sent with.
    const next = [...history, said('assistant', 'four'), said('user', 'five'), date]
    const second = sent(next, [environment, date])
    expect(second.slice(0, first.length)).toEqual(first)
    expect(first.map((one) => one.role)).toEqual(['user', 'system', 'system', 'assistant', 'user'])
  })

  it('leaves a conversation’s very first request as Claude Code wrote it', () => {
    const messages = [said('user', 'one'), environment, date]
    expect(sent(messages, undefined)).toEqual(messages)
  })
})
