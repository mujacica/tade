import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { composerOf } from '../src/assets/next/composer.js'
import { narrowed, type Row, triggerAt, triggerList } from '../src/assets/next/trigger-list.js'

// The list a character opens over a box, in the stand-in document: when it opens, what the keys
// and a press do, and what is sent after.

const KEPT = ['document', 'requestAnimationFrame', 'matchMedia'] as const
const was = KEPT.map((name) => [name, Reflect.get(globalThis, name)] as const)
let doc: StillDocument

beforeEach(() => {
  doc = new StillDocument()
  // Its sheet is there, so nothing waits for one to load.
  const sheet = doc.createElement('link')
  sheet.className = 'trigger-sheet'
  doc.head.append(sheet)
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true })
  Reflect.set(globalThis, 'requestAnimationFrame', (run: () => void) => run())
  Reflect.set(globalThis, 'matchMedia', () => ({ matches: true }))
})
afterEach(() => {
  for (const [name, value] of was)
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
})

const row = (word: string, over: Partial<Row> = {}): Row => ({
  word,
  name: word,
  about: `Does ${word}.`,
  from: 'harbor',
  off: null,
  ...over,
})
const SLASH = { char: '/', at: 'start' } as const
const HASH = { char: '#', at: 'word' } as const
const at = (words: string, caret = words.length) => {
  const found = triggerAt(words, caret, [SLASH, HASH])
  return found && [found.source.char, found.from, found.typed]
}

describe('the character being typed', () => {
  it('is a slash only as the first thing in a message, and never in a path', () => {
    expect(at('/')).toEqual(['/', 0, ''])
    expect(at(' /dep')).toEqual(['/', 1, 'dep'])
    for (const words of ['see /dep', 'and/or', '/tmp/x', '/deploy the', 'https://x.example'])
      expect(at(words), words).toBeNull()
  })

  it('is another one wherever its source says', () => {
    expect(at('tell #rel')).toEqual(['#', 5, 'rel'])
    expect(at('tell #rel now', 9)).toEqual(['#', 5, 'rel'])
    expect(at('issue#4')).toBeNull()
  })

  it('narrows to the name that is it, then those that begin with it, then the rest', () => {
    const rows = ['redeploy', 'deploy-all', 'deploy', 'test'].map((word) => row(word))
    expect(narrowed(rows, 'DEPLOY').map((one) => one.word)).toEqual([
      'deploy',
      'deploy-all',
      'redeploy',
    ])
    expect(narrowed(rows, '')).toHaveLength(4)
  })
})

/** Everything asked for answered, the list's own file read among it. */
const settled = async () => {
  for (let n = 0; n < 5; n += 1) await new Promise((done) => setTimeout(done, 0))
}

function box(rows: Row[], commands: object[] = [], why: string | null = null) {
  const sent: string[] = []
  const asked: string[] = []
  const ctx = {
    ask: async (_method: string, path: string) => {
      asked.push(path)
      return { status: 200, body: { skills: rows, commands, why } }
    },
    sentence: () => 'It said no.',
  }
  const made = composerOf(ctx, {
    keep: () => true,
    send: (words) => sent.push(words),
    stop: async () => ({ ok: true, said: '' }),
    history: () => ['said before'],
  })
  made.update({ rev: 'b0', busy: false, mine: true })
  const node = made.node as StillElement
  doc.body.append(node)
  const input = node.querySelector('textarea') as StillElement
  const event = (type: string, over: object) => {
    const one = Object.assign(new StillEvent(type), over)
    input.dispatchEvent(one)
    return one
  }
  return {
    node,
    input,
    sent,
    asked,
    async type(words: string, inputType = 'insertText') {
      input.value = words
      event('input', { inputType })
      // The list's own file is read on the first slash, whether or not a list then opens.
      if (/^\s*\//.test(words))
        await vi.waitUntil(() => node.querySelector('.trigger') !== null, { timeout: 10_000 })
      await settled()
    },
    key: (key: string) => event('keydown', { key }),
    list: () => node.querySelector('.trigger'),
    names: () => node.querySelectorAll('.trigger-row b').map((one) => one.textContent),
    on: () => node.querySelector('[aria-selected="true"] b')?.textContent,
  }
}
const ROWS = [row('deploy'), row('deploy-all'), row('test', { from: 'Tade' })]

describe('the list over the box', () => {
  it('opens on a slash with the skills first, each with what it does and whose it is', async () => {
    const page = box(ROWS, [{ word: 'login', about: 'Sign in' }])
    await page.type('hello')
    expect(page.asked).toEqual([])
    await page.type('/')
    expect(page.asked).toEqual(['/api/talk/skills'])
    expect(page.names()).toEqual(['/deploy', '/deploy-all', '/test', '/login'])
    const first = page.node.querySelector('.trigger-row')
    expect(first?.textContent).toBe('/deployharborDoes deploy.')
    const list = page.node.querySelector('[role="listbox"]')
    expect(page.input.getAttribute('aria-controls')).toBe(list?.id)
    expect(page.input.getAttribute('aria-activedescendant')).toBe(first?.id)
    expect(page.input.getAttribute('role')).toBe('combobox')
  })

  it('chooses with the arrows and Enter, takes words after, and sends them as they stand', async () => {
    const page = box(ROWS)
    await page.type('/de')
    expect(page.names()).toEqual(['/deploy', '/deploy-all'])
    page.key('ArrowDown')
    expect(page.on()).toBe('/deploy-all')
    page.key('ArrowDown')
    page.key('ArrowUp')
    expect(page.key('Enter').defaultPrevented).toBe(true)
    expect(page.input.value).toBe('/deploy-all ')
    expect(page.sent).toEqual([])
    expect(page.node.querySelector('.trigger-heard')?.textContent).toContain('/deploy-all is in')
    expect(page.input.getAttribute('role')).toBeNull()
    expect(page.list()?.hidden).toBe(true)
    await page.type('/deploy-all the site')
    expect(page.list()?.hidden).toBe(true)
    page.key('Enter')
    expect(page.sent).toEqual(['/deploy-all the site'])
  })

  it('sends a name typed whole on one Enter, and chooses on a press', async () => {
    const page = box(ROWS)
    await page.type('/deploy')
    page.key('Enter')
    expect(page.sent).toEqual(['/deploy'])
    await page.type('/te')
    page.node.querySelector('.trigger-row')?.dispatchEvent(new StillEvent('click'))
    expect(page.input.value).toBe('/test ')
  })

  it('closes on Escape with what was typed kept, until it is something else', async () => {
    const page = box(ROWS)
    await page.type('/de')
    expect(page.key('Escape').stopped).toBe(true)
    expect(page.input.value).toBe('/de')
    expect(page.list()?.hidden).toBe(true)
    await page.type('/dep')
    expect(page.list()?.hidden).toBe(true)
    await page.type('')
    await page.type('/d')
    expect(page.list()?.hidden).toBe(false)
  })

  it('lists one that cannot be used with why, and never puts it in the box', async () => {
    const page = box([row('deploy', { off: 'its agent is not running' })])
    await page.type('/de')
    const only = page.node.querySelector('.trigger-row')
    expect(only?.textContent).toContain('Cannot be used: its agent is not running')
    expect(only?.getAttribute('aria-disabled')).toBe('true')
    page.key('Enter')
    expect(page.input.value).toBe('/de')
    expect(page.sent).toEqual([])
  })

  it('leaves a path and words that name nothing to be sent, pasted or typed', async () => {
    const page = box(ROWS)
    await page.type('/deploy', 'insertFromPaste')
    expect(page.list()?.hidden).toBe(true)
    expect(page.asked).toEqual([])
    for (const words of ['/tmp/build.log', '/zzz']) {
      await page.type(words)
      expect(page.list()?.hidden, words).toBe(true)
      page.key('Enter')
    }
    expect(page.sent).toEqual(['/tmp/build.log', '/zzz'])
  })

  it('draws a repository’s words as text, and says why there are none', async () => {
    const page = box([row('deploy', { about: '<img src=x onerror=alert(1)>' })])
    await page.type('/')
    expect(page.node.querySelector('.trigger-row img')).toBeNull()
    expect(page.list()?.textContent).toContain('<img src=x onerror=alert(1)>')
    const none = box([], [], 'no agent has worked on this yet')
    await none.type('/')
    expect(none.list()?.textContent).toContain('No skills: no agent has worked on this yet.')
  })
})

describe('another character', () => {
  it('puts its choice where the caret is, with the words round it kept', async () => {
    const input = doc.createElement('textarea')
    const over = doc.createElement('div')
    doc.body.append(over, input)
    const source = {
      ...HASH,
      label: 'Channels',
      read: async () => ({ rows: [row('releases')], note: '' }),
    }
    const list = triggerList(input, {
      sources: [source],
      over,
      put: (words) => {
        input.value = words
      },
    })
    input.value = 'tell #rel about it'
    Object.assign(input, { selectionStart: 9 })
    list.typed()
    await settled()
    expect(list.key(Object.assign(new StillEvent('keydown'), { key: 'Enter' }))).toBe(true)
    expect(input.value).toBe('tell #releases about it')
  })
})
