import { describe, expect, it } from 'vitest'
import { NO_PASSKEY, proofNeed, prover } from '../src/assets/next/proof.js'
import { FRESH_MS } from '../src/assets/passkey.js'

// The passkey used for one press, in the page: asked for by the first press,
// used by the second with nothing in between, and never used twice.

const you = (passkey: object | null) => ({ passkey })
const BODY = { kind: 'server', name: 'linear', was: 'w1', key: 'abcdefgh12345678' }

describe('whether a press uses the passkey', () => {
  it('is what the press says, and what works at this address', () => {
    const works = you({ asks: true, made: true })
    const none = you({ asks: true, made: false })
    const here = you({ asks: false, made: false })
    const rows = [
      ['always', works, 'yes'],
      ['always', none, 'off'],
      ['always', here, 'off'],
      ['always', null, 'off'],
      ['public', works, 'yes'],
      ['public', none, 'off'],
      ['public', here, 'no'],
      ['public', null, 'no'],
      ['', works, 'no'],
    ] as const
    for (const [proof, who, want] of rows) expect(proofNeed({ proof }, who)).toBe(want)
    expect(NO_PASSKEY).toContain('at the machine')
  })
})

describe('using it for a press', () => {
  const bytes = new Uint8Array([1, 2, 3]).buffer
  const credential = {
    rawId: bytes,
    response: { clientDataJSON: bytes, authenticatorData: bytes, signature: bytes },
  }

  function page(over: { status?: number; get?: () => Promise<unknown> } = {}) {
    const calls: string[] = []
    const sent: unknown[] = []
    const clock = { at: 1_000 }
    const made = prover({
      ask: async (_method, path, body) => {
        calls.push(path)
        sent.push(body)
        return {
          status: over.status ?? 200,
          body: { ceremony: 'get', options: { challenge: 'AAEC', allowCredentials: [] } },
        }
      },
      credentials: () => ({
        get: () => {
          calls.push('get')
          return (over.get ?? (() => Promise.resolve(credential)))()
        },
      }),
      now: () => clock.at,
    })
    return { made, calls, sent, clock }
  }

  it('asks for exactly what the press will send, and sends that with the answer', async () => {
    const { made, calls, sent } = page()
    expect(await made.ready('one', 'enable', BODY)).toBeNull()
    expect(sent).toEqual([{ act: { verb: 'enable', body: BODY } }])
    const using = made.use('one')
    // Reached before anything was waited for, which is what Safari asks of a press.
    expect(calls.at(-1)).toBe('get')
    expect(await using).toMatchObject({
      body: { ...BODY, proof: { type: 'public-key', response: { signature: 'AQID' } } },
    })
    // Spent: the next press has to ask again.
    expect(await made.use('one')).toMatchObject({ again: true })
    expect(calls.filter((one) => one === 'get')).toHaveLength(1)
  })

  it('uses none for another press, nor one that is too old', async () => {
    const { made, calls, clock } = page()
    await made.ready('one', 'enable', BODY)
    expect(await made.use('two')).toMatchObject({ again: true })
    clock.at += FRESH_MS + 1
    expect(await made.use('one')).toMatchObject({ again: true })
    expect(calls).not.toContain('get')
  })

  it('says what the machine or the person refused, and sends nothing', async () => {
    const refused = page({ status: 403 })
    expect(await refused.made.ready('one', 'enable', BODY)).toMatchObject({ status: 403 })
    expect(await refused.made.use('one')).toMatchObject({ again: true })
    for (const get of [
      () => Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' })),
      () => Promise.resolve(null),
    ]) {
      const { made } = page({ get })
      await made.ready('one', 'enable', BODY)
      expect(await made.use('one')).toEqual({ said: 'No passkey was used.' })
      expect(await made.use('one')).toMatchObject({ again: true })
    }
  })

  it('keeps the newest of two presses asked for at once', async () => {
    const { made } = page()
    await Promise.all([
      made.ready('one', 'enable', BODY),
      made.ready('two', 'enable', { ...BODY, name: 'sentry' }),
    ])
    expect(await made.use('one')).toMatchObject({ again: true })
    expect(await made.use('two')).toMatchObject({ body: { name: 'sentry' } })
  })
})
