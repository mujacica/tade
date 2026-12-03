import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, StillEvent } from '../scripts/still-dom.ts'
import { HOLD, micOf, READ_IT } from '../src/assets/next/mic.js'
import { base64Of, cannotRecord, MOST_MS, micSaid, RATE, wavOf } from '../src/assets/next/wav.js'
import { clipLength } from '../src/voice.ts'

// Hold to talk, with a microphone that records nothing. A real browser's own
// recorder is in `scripts/browser-desk-shell.ts`.

describe('a clip', () => {
  it('is one the machine reads, as long as it was', () => {
    const bytes = wavOf(new Float32Array(RATE * 2))
    expect(clipLength(Buffer.from(bytes))).toBe(2_000)
  })

  it('holds what was said, never louder than there is', () => {
    const at = new DataView(wavOf([0, 1, -1, 4, -4, 0.5]).buffer)
    const samples = [0, 1, 2, 3, 4, 5].map((n) => at.getInt16(44 + n * 2, true))
    expect(samples).toEqual([0, 32_767, -32_767, 32_767, -32_767, 16_384])
  })

  it('is base64, whatever its length', () => {
    for (const long of [0, 1, 2, 3, 0x7ffe, 0x7fff, 100_000]) {
      const bytes = new Uint8Array(long).map((_, n) => n % 251)
      expect(base64Of(bytes)).toBe(Buffer.from(bytes).toString('base64'))
    }
  })
})

describe('a microphone that cannot be used says why', () => {
  it('in words, whatever the browser calls it', () => {
    const said = (name: string) => micSaid(Object.assign(new Error('x'), { name }))
    expect(said('NotAllowedError')).toMatch(/did not allow/)
    expect(said('SecurityError')).toBe(said('NotAllowedError'))
    expect(said('NotFoundError')).toBe('This device has no microphone.')
    expect(said('OverconstrainedError')).toBe(said('NotFoundError'))
    expect(said('NotReadableError')).toMatch(/Another app/)
    expect(micSaid(null)).toBe('The microphone could not be used.')
  })

  it('before it is asked for, on a page that is not secure or a browser that has none', () => {
    const world = {
      isSecureContext: true,
      navigator: { mediaDevices: { getUserMedia: () => {} } },
      MediaRecorder: class {},
      OfflineAudioContext: class {},
    }
    expect(cannotRecord(world)).toBe('')
    expect(cannotRecord({ ...world, isSecureContext: false })).toMatch(/over https/)
    expect(cannotRecord({ ...world, MediaRecorder: undefined })).toMatch(/cannot record/)
    expect(cannotRecord({ ...world, navigator: {} })).toMatch(/cannot record/)
  })
})

describe('hold to talk', () => {
  const was = Reflect.get(globalThis, 'document')
  beforeEach(() => {
    vi.useFakeTimers()
    Object.defineProperty(globalThis, 'document', {
      value: new StillDocument(),
      configurable: true,
      writable: true,
    })
  })
  afterEach(() => {
    vi.useRealTimers()
    Object.defineProperty(globalThis, 'document', {
      value: was,
      configurable: true,
      writable: true,
    })
  })

  /** A page with a microphone: what it opened, what it asked the machine, what it said. */
  function page(more: { ready?: unknown; hears?: unknown; opens?: () => Promise<unknown> } = {}) {
    let time = 0
    const open = { now: 0, ever: 0 }
    const asks: { path: string; body: any }[] = []
    const put: string[] = []
    const said: { words: string; bad: boolean }[] = []
    const unseen: (() => void)[] = []
    const stream = () => {
      open.now += 1
      open.ever += 1
      let live = true
      return {
        getTracks: () => [
          {
            stop() {
              if (live) open.now -= 1
              live = false
            },
          },
        ],
      }
    }
    const doc = {
      visibilityState: 'visible',
      addEventListener: (_kind: string, does: () => void) => unseen.push(does),
    }
    class Recorder {
      mimeType = 'audio/webm'
      private readonly on = new Map<string, (event: unknown) => void>()
      addEventListener(kind: string, does: (event: unknown) => void) {
        this.on.set(kind, does)
      }
      start() {}
      stop() {
        // The browser says so later, as a real one does.
        queueMicrotask(() => {
          this.on.get('dataavailable')?.({ data: 'some' })
          this.on.get('stop')?.({})
        })
      }
    }
    const world = {
      isSecureContext: true,
      document: doc,
      navigator: { mediaDevices: { getUserMedia: more.opens ?? (async () => stream()) } },
      MediaRecorder: Recorder,
      Blob: class {
        async arrayBuffer() {
          return new ArrayBuffer(8)
        }
      },
      OfflineAudioContext: class {
        async decodeAudioData() {
          const heard = new Float32Array([0.5, -0.5])
          return { length: 2, numberOfChannels: 2, getChannelData: () => heard }
        }
      },
    }
    const mic = micOf(
      {
        ask: async (_method: string, path: string, body: unknown) => {
          asks.push({ path, body })
          if (path === '/api/voice') {
            return more.ready ?? { status: 200, body: { ready: true, why: '' } }
          }
          return more.hears ?? { status: 200, body: { words: 'park the camera work', why: '' } }
        },
        sentence: (answer: { status: number }) => `refused ${answer.status}`,
      },
      {
        put: (words) => put.push(words),
        say: (words, bad = false) => said.push({ words, bad }),
        world,
        now: () => time,
      },
    )
    const settle = async () => {
      for (let turn = 0; turn < 30; turn++) await Promise.resolve()
    }
    return {
      mic,
      open,
      asks,
      put,
      said,
      settle,
      stream,
      at: (ms: number) => {
        time = ms
      },
      hide() {
        doc.visibilityState = 'hidden'
        for (const does of unseen) does()
      },
      async press(ms = 2_000) {
        void mic.start()
        await settle()
        time += ms
        mic.stop()
        await settle()
      },
    }
  }

  it('puts the words in the box to be read, and sends nothing', async () => {
    const on = page()
    await on.press()
    expect(on.put).toEqual(['park the camera work'])
    expect(on.said.at(-1)).toEqual({ words: READ_IT, bad: false })
    expect(on.asks.map((one) => one.path)).toEqual(['/api/voice', '/api/ask/voice'])
    expect(clipLength(Buffer.from(on.asks[1]?.body.data, 'base64'))).not.toBeNull()
  })

  it('has the microphone only while it is held', async () => {
    const on = page()
    void on.mic.start()
    await on.settle()
    expect(on.open.now).toBe(1)
    expect(on.mic.node.getAttribute('aria-pressed')).toBe('true')
    on.at(1_000)
    on.mic.stop()
    await on.settle()
    expect(on.open).toEqual({ now: 0, ever: 1 })
    expect(on.mic.node.getAttribute('aria-pressed')).toBe('false')
  })

  it('never asks for the microphone where nothing is set up, and says so', async () => {
    const on = page({ ready: { status: 200, body: { ready: false, why: 'Voice is not set up.' } } })
    await on.press()
    expect(on.open.ever).toBe(0)
    expect(on.said.at(-1)).toEqual({ words: 'Voice is not set up.', bad: true })
    expect(on.put).toEqual([])
  })

  it('asks the machine again after a while, and not at every press', async () => {
    const on = page()
    await on.press()
    await on.press()
    expect(on.asks.filter((one) => one.path === '/api/voice')).toHaveLength(1)
    on.at(90_000)
    await on.press()
    expect(on.asks.filter((one) => one.path === '/api/voice')).toHaveLength(2)
  })

  it('a refusal is said in the machine’s words, and leaves it ready to press again', async () => {
    const asked = page({ ready: { status: 401, body: {} } })
    await asked.press()
    expect(asked.said.at(-1)).toEqual({ words: 'refused 401', bad: true })
    const heard = page({ hears: { status: 403, body: {} } })
    await heard.press()
    expect(heard.said.at(-1)).toEqual({ words: 'refused 403', bad: true })
    expect(heard.put).toEqual([])
    expect(heard.mic.state()).toBe('off')
  })

  it('nothing heard is said, and changes nothing in the box', async () => {
    const on = page({ hears: { status: 200, body: { words: '', why: 'Nothing was heard.' } } })
    await on.press()
    expect(on.said.at(-1)).toEqual({ words: 'Nothing was heard.', bad: true })
    expect(on.put).toEqual([])
  })

  it('a tap says how, and sends no sound', async () => {
    const on = page()
    await on.press(100)
    expect(on.said.at(-1)).toEqual({ words: HOLD, bad: false })
    expect(on.asks.map((one) => one.path)).toEqual(['/api/voice'])
    expect(on.open.now).toBe(0)
  })

  it('let go while the browser was still asking, it does not listen', async () => {
    let allow = (_stream: unknown) => {}
    const on = page({ opens: () => new Promise((done) => (allow = done)) })
    void on.mic.start()
    await on.settle()
    on.mic.stop()
    allow(on.stream())
    await on.settle()
    expect(on.open).toEqual({ now: 0, ever: 1 })
    expect(on.said.at(-1)?.words).toBe(HOLD)
  })

  it('a microphone that was refused is said', async () => {
    const on = page({
      opens: async () => {
        throw Object.assign(new Error('no'), { name: 'NotAllowedError' })
      },
    })
    await on.press()
    expect(on.said.at(-1)?.words).toMatch(/did not allow/)
    expect(on.mic.state()).toBe('off')
  })

  it('is thrown away when the page is hidden, left or Escape is pressed', async () => {
    const ends = [
      (on: ReturnType<typeof page>) => on.hide(),
      (on: ReturnType<typeof page>) => on.mic.node.dispatchEvent(new StillEvent('blur')),
      (on: ReturnType<typeof page>) => on.mic.node.dispatchEvent(new StillEvent('pointercancel')),
      (on: ReturnType<typeof page>) =>
        on.mic.node.dispatchEvent(Object.assign(new StillEvent('keydown'), { key: 'Escape' })),
    ]
    for (const end of ends) {
      const on = page()
      void on.mic.start()
      await on.settle()
      on.at(3_000)
      end(on)
      await on.settle()
      expect(on.open.now).toBe(0)
      expect(on.asks.map((one) => one.path)).toEqual(['/api/voice'])
      expect(on.put).toEqual([])
    }
  })

  it('one thrown away never closes the one pressed after it', async () => {
    const on = page()
    void on.mic.start()
    await on.settle()
    on.at(1_000)
    on.mic.drop()
    void on.mic.start()
    await on.settle()
    expect(on.open).toEqual({ now: 1, ever: 2 })
    expect(on.mic.state()).toBe('on')
  })

  it('ends by itself at the most it keeps', async () => {
    const on = page()
    void on.mic.start()
    await on.settle()
    on.at(MOST_MS)
    vi.advanceTimersByTime(500)
    await on.settle()
    expect(on.open.now).toBe(0)
    expect(on.put).toEqual(['park the camera work'])
  })

  it('is held with a finger or with a key, and a key held down is one press', async () => {
    const on = page()
    const press = (kind: string, key = '', more = {}) =>
      on.mic.node.dispatchEvent(
        Object.assign(new StillEvent(kind), { key, pointerId: 1, repeat: false, ...more }),
      )
    press('pointerdown')
    await on.settle()
    on.at(1_000)
    press('pointerup')
    await on.settle()
    expect(on.put).toHaveLength(1)
    press('keydown', ' ')
    await on.settle()
    press('keydown', ' ', { repeat: true })
    press('keydown', 'a')
    await on.settle()
    on.at(3_000)
    press('keyup', ' ')
    await on.settle()
    expect(on.put).toHaveLength(2)
    expect(on.open).toEqual({ now: 0, ever: 2 })
  })
})
