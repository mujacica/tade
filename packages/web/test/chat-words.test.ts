import { performance } from 'node:perf_hooks'
import { describe, expect, it } from 'vitest'
import { chatWords, finished } from '../src/chat-words.ts'
import { pathRoots, usePathRoots } from '../src/fields.ts'
import { chatRows, snapshotOf } from '../src/snapshot.ts'
import { HELD_KEY, input, NOW, PRIVATE, talk } from './fixtures.ts'

// Every line of the conversation with Tade is cleaned before a page is sent it:
// keys Tade knows, anything shaped like one, and machine paths — while it is
// being written too, when half of a key is not shaped like a key yet.

const line = (text: string, over = {}) => ({
  id: '2026-10-08T14:00:09.000Z#0',
  at: Date.parse('2026-10-08T14:00:09.000Z'),
  kind: 'reply' as const,
  from: '',
  text,
  tool: '',
  outcome: '' as const,
  call: null,
  streaming: false,
  ...over,
})

describe('the words of one line', () => {
  it('have every key Tade knows, every credential and every path taken out, and keep the rest', () => {
    const said = `The key is ${HELD_KEY}, the other ${PRIVATE.credential}, in ${PRIVATE.root}.`
    const out = chatWords(said, [HELD_KEY])
    for (const secret of [HELD_KEY, PRIVATE.credential, PRIVATE.root]) {
      expect(out).not.toContain(secret)
    }
    expect(out).toContain('The key is')
    expect(chatWords('| a | b |\n\n```ts\nconst x = 1\n```', [HELD_KEY])).toBe(
      '| a | b |\n\n```ts\nconst x = 1\n```',
    )
  })

  it('are cleaned whoever said them, on the snapshot and in what was said before', () => {
    const lines = [line(`mine is ${HELD_KEY}`, { kind: 'asked', from: 'you' })]
    const held = talk({ lines, known: [HELD_KEY] })
    const sent = JSON.stringify([
      snapshotOf(input({ talk: held }), NOW).chat,
      chatRows(lines, [HELD_KEY]),
    ])
    expect(sent).not.toContain(HELD_KEY)
    expect(sent).toContain('mine is')
  })

  it('are cleaned again once a key is learned that was not known before', () => {
    const word = 'Zk3xQp9LmWv2Rt8Yb5Nc'
    const before = chatWords(`a ${word} b`, [])
    expect(chatWords(`a ${word} b`, [word])).not.toContain(word)
    expect(chatWords(`a ${word} b`, [])).toBe(before)
  })

  it('are cleaned again when the machine roots change', () => {
    const before = pathRoots()
    const said = 'read /srv2/private/key and /api/v1/users'
    try {
      usePathRoots(new Set(['users']))
      expect(chatWords(said, [])).toBe(said)
      usePathRoots(new Set(['srv2']))
      expect(chatWords(said, [])).toBe('read … and /api/v1/users')
    } finally {
      usePathRoots(before)
    }
  })

  it('hold the last word back while they are being written, so half a key never goes', () => {
    const key = `sk-ant-api03-${'Ab9'.repeat(12)}`
    const whole = `use ${key} for it, then stop`
    const sent = Array.from({ length: whole.length }, (_, at) =>
      chatWords(whole.slice(0, at), [key], true),
    )
    expect(sent.some((one) => one.includes('sk-ant'))).toBe(false)
    // Each is the one before it, and more: what makes a part of one sendable.
    for (const [at, one] of sent.entries()) expect(one.startsWith(sent[at - 1] ?? '')).toBe(true)
    expect(finished('two words')).toBe('two ')
    expect(finished('one')).toBe('')
    expect(chatRows([line('half', { streaming: true })])[0]?.text).toBeNull()
  })

  it('never let a private key out line by line as it is written', () => {
    const body = Array.from({ length: 6 }, (_, at) => `${'MIIEow'.repeat(10)}${at}`)
    const whole = `Here:\n-----BEGIN RSA PRIVATE KEY-----\n${body.join('\n')}\n-----END RSA PRIVATE KEY-----\nok `
    for (let at = 0; at <= whole.length; at += 7) {
      expect(chatWords(whole.slice(0, at), [], true)).not.toContain('MIIEow')
    }
  })

  it('cost nothing on a beat where nothing was said: three hundred lines in under 5 ms', () => {
    const lines = Array.from({ length: 300 }, (_, at) =>
      line(`line ${at} ${'some words that were said '.repeat(40)}`, { id: `x#${at}` }),
    )
    chatRows(lines, [HELD_KEY])
    const runs = Array.from({ length: 9 }, () => {
      const began = performance.now()
      chatRows(lines, [HELD_KEY])
      return performance.now() - began
    }).sort((a, b) => a - b)
    expect(runs[4]).toBeLessThan(5)
  })
})
