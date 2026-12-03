import { afterEach, describe, expect, it } from 'vitest'
import type { WebAsking } from '../src/asking.ts'
import { mintOwner } from '../src/owner.ts'
import { clipLength, VOICE_BODY_MAX, VOICE_MS, VOICE_RATE, type WebVoice } from '../src/voice.ts'
import { ask, closeAll, pair, type Running, said, start } from './harness.ts'

// Something said out loud on the Desk: heard by the machine, handed back to be
// read, and never sent, kept or written down by this door.

afterEach(closeAll)

/** A clip of ours, so many seconds long. */
export function wav(seconds: number): Buffer {
  const data = Math.round(seconds * VOICE_RATE) * 2
  const bytes = Buffer.alloc(44 + data)
  bytes.write('RIFF', 0, 'latin1')
  bytes.writeUInt32LE(36 + data, 4)
  bytes.write('WAVEfmt ', 8, 'latin1')
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(VOICE_RATE, 24)
  bytes.writeUInt32LE(VOICE_RATE * 2, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36, 'latin1')
  bytes.writeUInt32LE(data, 40)
  return bytes
}

function window_(unlocked = true) {
  const heard: number[] = []
  const said: string[] = []
  const voice: WebVoice = {
    standing: () => Promise.resolve({ ready: true, why: '' }),
    hear: async (clip) => {
      heard.push(clip.durationMs)
      return { words: 'fix the salary page', why: '' }
    },
  }
  const asking: WebAsking = {
    unlocked: () => unlocked,
    ask: (one) => {
      said.push(JSON.stringify(one))
      return Promise.resolve({ did: true, rev: 'b1', said: 'Tade is answering' })
    },
    stop: () => Promise.resolve({ did: true, rev: 'b0', said: 'stopped it' }),
    keep: () => Promise.resolve(''),
  }
  return { voice, asking, heard, said }
}

async function ready(made = window_(), talking = true) {
  const one = await start({ talking }, { owned: { asking: made.asking, voice: made.voice } })
  const paired = await pair(one)
  return { made, one, paired }
}

const post = (
  one: Running,
  paired: { cookie: string; csrf: string },
  body: string,
  over: Record<string, string> = {},
) =>
  ask(one, '/api/ask/voice', {
    method: 'POST',
    headers: {
      cookie: paired.cookie,
      origin: one.origin,
      'content-type': 'application/json',
      'x-tade-csrf': paired.csrf,
      ...over,
    },
    body,
  })
const clip = (bytes: Buffer) => JSON.stringify({ data: bytes.toString('base64') })

describe('a clip', () => {
  it('is ours or nothing', () => {
    expect(clipLength(wav(1.5))).toBe(1_500)
    expect(clipLength(Buffer.alloc(20))).toBeNull()
    expect(clipLength(Buffer.alloc(200))).toBeNull()
    for (const [at, value] of [
      [22, 2],
      [24, 8_000],
      [34, 8],
      [20, 3],
      [40, 9],
    ] as const) {
      const bytes = wav(1)
      bytes.writeUInt16LE(value, at)
      expect(clipLength(bytes), String(at)).toBeNull()
    }
  })
})

describe('something said on a page', () => {
  it('is answered as words, said to nobody, and written down as how long it was', async () => {
    const { made, one, paired } = await ready()
    const answer = await post(one, paired, clip(wav(2)))
    expect(answer.status).toBe(200)
    expect(said(answer)).toEqual({ words: 'fix the salary page', why: '' })
    expect(made.heard).toEqual([2_000])
    expect(made.said, 'hearing sends nothing').toEqual([])
    const line = one.told.find((told) => told.type === 'web_asked')
    expect(line?.detail).toMatchObject({ tool: 'voice', state: 'heard 2 seconds', why: 'done' })
    expect(JSON.stringify(one.told)).not.toContain('salary')
  })

  it('is as long as two minutes and no longer', async () => {
    const { made, one, paired } = await ready()
    expect((await post(one, paired, clip(wav(VOICE_MS / 1_000)))).status).toBe(200)
    const over = await post(one, paired, clip(wav(VOICE_MS / 1_000 + 1)))
    expect([over.status, said(over).error]).toEqual([413, 'too_big'])
    const huge = await post(one, paired, `{"data":"${'A'.repeat(VOICE_BODY_MAX)}"}`)
    expect(huge.status).toBe(413)
    expect(made.heard).toEqual([VOICE_MS])
  })

  it('is refused where it is no clip, with nothing heard', async () => {
    const { made, one, paired } = await ready()
    for (const body of ['{}', '{"data":""}', '{"data":"***"}', clip(Buffer.from('not sound'))]) {
      expect(said(await post(one, paired, body)).error, body).toBe('malformed')
    }
    expect(made.heard).toEqual([])
  })

  it('is refused with talking off, from elsewhere, without a session, and to a machine', async () => {
    const off = await ready(window_(), false)
    expect((await post(off.one, off.paired, clip(wav(1)))).status).toBe(404)
    const now = await ready(window_(false))
    expect(said(await post(now.one, now.paired, clip(wav(1)))).error).toBe('locked')
    const { made, one, paired } = await ready()
    const body = clip(wav(1))
    expect((await post(one, paired, body, { origin: 'http://evil.example' })).status).toBe(403)
    expect((await post(one, paired, body, { 'x-tade-csrf': 'no' })).status).toBe(403)
    expect((await post(one, paired, body, { cookie: '' })).status).toBe(401)
    const port = Number(one.host.split(':')[1])
    const owner = await mintOwner(one.home, { port, label: 'mac', from: '' }, Date.now())
    const machine = { host: owner.host, cookie: `tade_away=${owner.cookie}` }
    const answer = await post(one, { cookie: '', csrf: owner.csrf }, body, {
      ...machine,
      origin: `http://${owner.host}`,
    })
    expect(answer.status).toBe(403)
    expect((await ask(one, '/api/voice', { headers: machine })).status).toBe(403)
    expect(made.heard).toEqual([])
  })

  it('says whether this machine can hear, and why not', async () => {
    const { one, paired } = await ready()
    const headers = { cookie: paired.cookie }
    expect(said(await ask(one, '/api/voice', { headers }))).toEqual({ ready: true, why: '' })
    const none = await start({ talking: true }, { owned: { asking: window_().asking } })
    const other = await pair(none)
    const not = said(await ask(none, '/api/voice', { headers: { cookie: other.cookie } }))
    expect(not).toEqual({ ready: false, why: 'This Tade does not listen to this page.' })
    expect((await post(none, other, clip(wav(1)))).status).toBe(404)
  })
})

describe('the microphone', () => {
  it('is the Desk’s document’s alone', async () => {
    const { one, paired } = await ready()
    const policy = async (path: string) =>
      (await ask(one, path, { headers: { cookie: paired.cookie } })).headers['permissions-policy']
    const none = 'camera=(), microphone=(), geolocation=()'
    expect(await policy('/next')).toBe('camera=(), microphone=(self), geolocation=()')
    for (const path of [
      '/',
      '/pair',
      '/assets/next/boot.js',
      '/api/voice',
      '/sw.js',
      '/draw/',
      '/x',
    ]) {
      expect(await policy(path), path).toBe(none)
    }
  })
})
