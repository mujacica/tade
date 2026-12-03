import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import type { AudioClip, TranscribeOptions, Transcriber } from '@tade/voice-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { webVoice } from '../../src/wire/web-voice.ts'

// What somebody said on the Desk, heard by this machine: the clip is kept only
// while it is heard, one at a time, and every way it cannot be says why.

afterEach(() => {
  vi.useRealTimers()
})

const FROM = { how: 'remote', device: '00112233445566aa' } as const
const CLIP = { bytes: Buffer.from('sound'), durationMs: 1_000 }
const signal = new AbortController().signal

function made(over: Partial<Transcriber> = {}) {
  const heard: { clip: AudioClip; opts: TranscribeOptions; kept: string; mode: number }[] = []
  const transcriber: Transcriber = {
    id: 'test',
    capabilities: { local: true, streaming: false, vocabulary: true },
    available: async () => ({ ok: true }),
    transcribe: async (clip, opts = {}) => {
      heard.push({
        clip,
        opts,
        kept: readFileSync(clip.path, 'utf8'),
        mode: statSync(clip.path).mode & 0o777,
      })
      return { text: ' open my-key \n', confidence: null, by: 'test' }
    },
    ...over,
  }
  const troubles: string[] = []
  const voice = webVoice({
    transcriber,
    vocabulary: () => ['app/fix', 'app'],
    scrub: (text) => text.replace('my-key', '…'),
    trouble: (err) => troubles.push(err.message),
  })
  return { voice, heard, troubles }
}

describe('hearing', () => {
  it('answers the words, cleaned, and keeps nothing', async () => {
    const one = made()
    expect(await one.voice.standing()).toEqual({ ready: true, why: '' })
    expect(await one.voice.hear(CLIP, FROM, signal)).toEqual({ words: 'open …', why: '' })
    const [only] = one.heard
    expect([only?.kept, only?.mode]).toEqual(['sound', 0o600])
    expect(only?.opts.vocabulary).toEqual(['app/fix', 'app'])
    expect(existsSync(dirname(only?.clip.path ?? ''))).toBe(false)
  })

  it('says when nothing was heard, and that it broke, with the clip gone either way', async () => {
    const quiet = made({ transcribe: async () => ({ text: ' ', confidence: null, by: 'test' }) })
    expect((await quiet.voice.hear(CLIP, FROM, signal)).why).toBe('Nothing was heard.')
    let path = ''
    const broke = made({
      transcribe: async (clip) => {
        path = clip.path
        throw new Error('no model')
      },
    })
    expect(await broke.voice.hear(CLIP, FROM, signal)).toEqual({
      words: '',
      why: 'This machine could not hear it.',
    })
    expect(broke.troubles).toEqual(['hearing the away view: no model'])
    expect(path !== '' && !existsSync(dirname(path))).toBe(true)
  })

  it('gives up on one that never ends, tells it to stop, and says so', async () => {
    vi.useFakeTimers()
    let told: AbortSignal | undefined
    let begun = () => {}
    const began = new Promise<void>((done) => {
      begun = done
    })
    const stuck = made({
      transcribe: (_clip, opts = {}) => {
        told = opts.signal
        begun()
        return new Promise((_, failed) =>
          opts.signal?.addEventListener('abort', () => failed(new Error('stopped'))),
        )
      },
    })
    const asked = stuck.voice.hear(CLIP, FROM, signal)
    await began
    await vi.advanceTimersByTimeAsync(91_000)
    expect((await asked).why).toBe('This machine did not finish listening.')
    expect(told?.aborted).toBe(true)
    expect(stuck.troubles).toEqual(['hearing the away view: it did not finish in time'])
  })

  it('hears one at a time, and stops one nobody waits for', async () => {
    let told: AbortSignal | undefined
    let begun = () => {}
    const began = new Promise<void>((done) => {
      begun = done
    })
    const one = made({
      transcribe: (_clip, opts = {}) => {
        told = opts.signal
        begun()
        return new Promise((_, failed) =>
          opts.signal?.addEventListener('abort', () => failed(new Error('stopped'))),
        )
      },
    })
    const gone = new AbortController()
    const first = one.voice.hear(CLIP, FROM, gone.signal)
    await began
    expect((await one.voice.hear(CLIP, FROM, signal)).why).toContain('still listening')
    gone.abort()
    expect((await first).words).toBe('')
    expect(told?.aborted).toBe(true)
    expect(one.troubles, 'a page that went away is no trouble').toEqual([])
  })
})

describe('a machine that cannot hear', () => {
  it('says so, with its own reason', async () => {
    const none = webVoice({
      transcriber: undefined,
      vocabulary: () => [],
      scrub: (text) => text,
      trouble: () => {},
    })
    const why = (await none.standing()).why
    expect(why).toBe(
      'Voice is not set up on this machine. Run `tade voice` there to see what is missing.',
    )
    expect(await none.hear(CLIP, FROM, signal)).toEqual({ words: '', why })
    const missing = made({ available: async () => ({ ok: false, reason: 'no model at my-key' }) })
    expect((await missing.voice.standing()).why).toBe(`${why} It says: no model at …`)
    expect((await missing.voice.hear(CLIP, FROM, signal)).words).toBe('')
    expect(missing.heard).toEqual([])
    const throws = made({ available: () => Promise.reject(new Error('broken')) })
    expect((await throws.voice.standing()).why).toContain('broken')
    vi.useFakeTimers()
    const stuck = made({ available: () => new Promise(() => {}) })
    const asked = stuck.voice.standing()
    await vi.advanceTimersByTimeAsync(6_000)
    expect((await asked).why).toContain('does not answer')
  })
})
