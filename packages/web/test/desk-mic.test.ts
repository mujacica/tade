import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { composerOf } from '../src/assets/next/composer.js'
import { heardSaid, joined, LISTENING, micOf } from '../src/assets/next/mic.js'

// Dictating into a box without the keyboard: the browser's own speech recognition,
// stood in for here, puts the words after what is typed, and nothing is sent by it.

const KEPT = ['document', 'requestAnimationFrame', 'matchMedia'] as const
const was = KEPT.map((name) => [name, Reflect.get(globalThis, name)] as const)
let doc: StillDocument

beforeEach(() => {
  doc = new StillDocument()
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true })
  Reflect.set(globalThis, 'requestAnimationFrame', (run: () => void) => run())
  Reflect.set(globalThis, 'matchMedia', () => ({ matches: false }))
})
afterEach(() => {
  for (const [name, value] of was)
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
})

/** A recognition that hears what the test says it heard. */
class Heard {
  static made: Heard[] = []
  continuous = false
  interimResults = false
  lang = ''
  started = 0
  stopped = 0
  aborted = 0
  onresult: ((event: unknown) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  onend: (() => void) | null = null
  constructor() {
    Heard.made.push(this)
  }
  start() {
    this.started += 1
  }
  stop() {
    this.stopped += 1
    this.onend?.()
  }
  abort() {
    this.aborted += 1
    this.onend?.()
  }
  hears(...parts: string[]) {
    this.onresult?.({ results: parts.map((transcript) => [{ transcript }]) })
  }
  fails(error: string) {
    this.onerror?.({ error })
    this.onend?.()
  }
}

const world = { webkitSpeechRecognition: Heard, navigator: { language: 'de-DE' } }

function box(on: { world?: object } = {}) {
  Heard.made = []
  Reflect.set(globalThis, 'webkitSpeechRecognition', on.world === undefined ? Heard : undefined)
  const sent: string[] = []
  const made = composerOf(
    { ask: async () => ({ status: 200, body: {} }), sentence: () => '' },
    {
      keep: () => true,
      send: (words) => sent.push(words),
      stop: async () => ({ ok: true, said: '' }),
    },
  )
  Reflect.deleteProperty(globalThis, 'webkitSpeechRecognition')
  made.update({ rev: 'b0', busy: false, mine: true })
  const node = made.node as StillElement
  doc.body.append(node)
  const input = node.querySelector('textarea') as StillElement
  const mic = node.querySelector('.talk-mic') as StillElement | null
  const came = node.querySelector('.came') as StillElement
  return { node, input, mic, came, sent }
}

describe('what is heard', () => {
  it('goes after what is typed, with a space between', () => {
    expect(joined('', ' park it ')).toBe('park it')
    expect(joined('look at', 'the tests')).toBe('look at the tests')
    expect(joined('as it was', '  ')).toBe('as it was')
  })

  it('says why it stopped in words somebody can act on, and nothing for a stop they asked for', () => {
    expect(heardSaid('aborted')).toBe('')
    expect(heardSaid('not-allowed')).toContain('Allow it')
    expect(heardSaid('no-speech')).toContain('Nothing was heard')
    expect(heardSaid('something-new')).toBe('Dictation stopped: something-new.')
  })
})

describe('the microphone beside Tade’s box', () => {
  it('is not drawn where the browser cannot listen', () => {
    expect(box({ world: {} }).mic).toBeNull()
    expect(micOf({ input: doc.createElement('textarea'), put() {}, say() {} }, {}).node).toBeNull()
  })

  it('listens on a tap and puts what it hears after what is typed, never sending it', () => {
    const { input, mic, came, sent } = box()
    if (mic === null) throw new Error('no microphone drawn')
    input.value = 'Tell the agent'
    mic.click()
    const one = Heard.made[0] as Heard
    expect(one.started).toBe(1)
    expect(one.continuous).toBe(true)
    expect(mic.getAttribute('aria-pressed')).toBe('true')
    expect(came.textContent).toBe(LISTENING)
    one.hears('to run ', 'the tests')
    expect(input.value).toBe('Tell the agent to run the tests')
    // A guess that is put right replaces what was guessed, not added to it.
    one.hears('to rerun ', 'the tests')
    expect(input.value).toBe('Tell the agent to rerun the tests')
    mic.click()
    expect(one.stopped).toBe(1)
    expect(mic.getAttribute('aria-pressed')).toBe('false')
    expect(came.hidden).toBe(true)
    expect(input.value).toBe('Tell the agent to rerun the tests')
    expect(sent).toEqual([])
  })

  it('stops on Send, and what was sent is not written back', () => {
    const { node, input, mic } = box()
    input.value = 'run it'
    mic?.click()
    const one = Heard.made[0] as Heard
    node.dispatchEvent(new StillEvent('submit'))
    expect(one.aborted).toBe(1)
    expect(input.value).toBe('')
    one.hears('and more')
    expect(input.value).toBe('')
  })

  it('stops when the box is changed from outside it, and keeps what is there', () => {
    const input = doc.createElement('textarea')
    const mic = micOf({ input, put: (words) => (input.value = words), say() {} }, world)
    ;(mic.node as StillElement).click()
    const one = Heard.made.at(-1) as Heard
    one.hears('first')
    input.value = 'another agent’s draft'
    one.hears('first words')
    expect(input.value).toBe('another agent’s draft')
    expect(one.aborted).toBe(1)
  })

  it('stops when the words are typed in, and nothing heard after writes over them', () => {
    const { input, mic } = box()
    mic?.click()
    const one = Heard.made[0] as Heard
    one.hears('hello')
    input.value = 'hello there'
    input.dispatchEvent(Object.assign(new StillEvent('input'), { inputType: 'insertText' }))
    expect(one.aborted).toBe(1)
    one.hears('hello world')
    expect(input.value).toBe('hello there')
  })

  it('says why where the browser refused the microphone', () => {
    const { mic, came } = box()
    mic?.click()
    ;(Heard.made[0] as Heard).fails('not-allowed')
    expect(came.hidden).toBe(false)
    expect(came.classList.contains('is-bad')).toBe(true)
    expect(came.textContent).toContain('Allow it')
    expect(mic?.classList.contains('is-on')).toBe(false)
  })

  it('takes the language from the browser', () => {
    const input = doc.createElement('textarea')
    const mic = micOf({ input, put: (words) => (input.value = words), say() {} }, world)
    ;(mic.node as StillElement).click()
    const one = Heard.made.at(-1) as Heard
    expect(one.lang).toBe('de-DE')
    one.hears('hallo')
    expect(input.value).toBe('hallo')
  })
})
