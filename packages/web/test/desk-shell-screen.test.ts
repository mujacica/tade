import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { HOME, shellPlace } from '../src/assets/next/place.js'
import { NO_ACTS, shellScreen } from '../src/assets/next/shell-screen.js'
import { applySnapshot, emptyStore } from '../src/assets/store.js'
import { projector } from '../src/reading.ts'
import { deskInput } from './desk-world.ts'
import { NOW, reach } from './fixtures.ts'

// The terminals' screen in the stand-in document. What it looks like, and a real
// keyboard in it, is `scripts/browser-desk-shell.ts`.

const PROJECT = 'fieldnotes-ios'
const FIRST = {
  id: `${PROJECT}/shell-1`,
  since: 11,
  project: PROJECT,
  task: '',
  name: 'terminal 1',
}
const SECOND = { ...FIRST, id: `${PROJECT}/shell-2`, since: 12, name: 'watch the simulator' }
const ACTS = { clear: false }

class FakeSource {
  static all: FakeSource[] = []
  readyState = 1
  closed = false
  readonly path: string
  private readonly on = new Map<string, (event: { data: string }) => void>()
  constructor(path: string) {
    this.path = path
    FakeSource.all.push(this)
  }
  addEventListener(kind: string, does: (event: { data: string }) => void) {
    this.on.set(kind, does)
  }
  close() {
    this.closed = true
  }
  sends(kind: string, data: unknown) {
    this.on.get(kind)?.({ data: JSON.stringify(data) })
  }
}

const GLOBALS = ['document', 'EventSource', 'getComputedStyle', 'getSelection'] as const
const was = new Map(GLOBALS.map((name) => [name, Reflect.get(globalThis, name)]))
const put = (name: string, value: unknown) =>
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
let doc: StillDocument

beforeEach(() => {
  vi.useFakeTimers()
  FakeSource.all = []
  doc = new StillDocument()
  put('document', doc)
  put('EventSource', FakeSource)
  put('getComputedStyle', () => ({ lineHeight: '18px' }))
  put('getSelection', () => '')
})
afterEach(() => {
  vi.useRealTimers()
  for (const [name, value] of was) put(name, value)
})

function screen(
  more: {
    shells?: unknown[]
    acts?: boolean
    session?: unknown
    why?: string
    mode?: 'full' | 'cleaned'
    opens?: boolean
  } = {},
) {
  const asks: { method: string; path: string; body: any }[] = []
  const went: { place: unknown; how: string }[] = []
  const made = (tag: string) => doc.createElement(tag)
  const head = made('header')
  const [node, title, sub, acts, scroll, col] = ['section', 'h1', 'p', 'div', 'div', 'div'].map(
    made,
  )
  scroll?.append(col as StillElement)
  node?.append(head, scroll as StillElement)
  head.append(title as StillElement, sub as StillElement, acts as StillElement)
  const store = emptyStore()
  applySnapshot(store, projector(deskInput({ reach: reach() }), NOW).snapshot())
  let place = HOME
  const answers: Record<string, { status: number; body: unknown }> = {}
  const ctx = {
    ask: async (method: string, path: string, body?: any) => {
      asks.push({ method, path, body })
      if (path === '/api/shells') {
        return {
          status: 200,
          body: {
            shells: more.shells ?? [FIRST, SECOND],
            why: more.why ?? null,
            acts: more.acts ?? true,
            opens: more.opens ?? true,
            mode: more.mode ?? 'cleaned',
          },
        }
      }
      return answers[body?.act?.do ?? path] ?? { status: 200, body: { rev: '' } }
    },
    sentence: (answer: { status: number }) => `refused ${answer.status}`,
    session: () => more.session ?? ACTS,
    now: () => NOW,
    store: () => store,
    rows: () => [],
    go: (next: typeof HOME, how: string) => went.push({ place: next, how }),
    freshen: () => {},
    paint: () => drawn.update({ place, store }),
  }
  const drawn = shellScreen(ctx, { node, title, sub, acts, scroll, col, head })
  const settle = async () => {
    for (let turn = 0; turn < 30; turn++) await Promise.resolve()
  }
  const all = node as StillElement
  const find = (selector: string) => {
    const found = all.querySelector(selector)
    if (found === null) throw new Error(`no ${selector}`)
    return found
  }
  return {
    asks,
    went,
    answers,
    settle,
    find,
    node: all,
    sub: () => (sub as StillElement).textContent,
    acting: () => asks.filter((one) => one.path === '/api/shell/act').map((one) => one.body),
    press: (words: string) => {
      const found = all.querySelectorAll('button').find((one) => one.textContent.startsWith(words))
      if (found === undefined) throw new Error(`no press says ${words}`)
      found.click()
    },
    types(data: string, kind = 'insertText') {
      const event = Object.assign(new StillEvent('beforeinput', data), {
        inputType: kind,
        isComposing: false,
        cancelable: true,
      })
      find('.term-type').dispatchEvent(event)
      return event
    },
    async open(next = shellPlace(PROJECT)) {
      place = next
      drawn.update({ place, store })
      await settle()
    },
    close: () => drawn.close(),
    frame(lines: string[], rev = 1) {
      const source = FakeSource.all.at(-1)
      source?.sends('shell', {
        record: 'r',
        rev,
        reset: false,
        top: 0,
        all: lines.length,
        rows: lines.length,
        cols: 80,
        own: false,
        cursor: { line: lines.length - 1, column: 2 },
        lines: lines.map((text, n) => [n, text]),
      })
    },
  }
}

describe('the terminals of a project', () => {
  it('open on the first, with a tab for each, and draw what it shows as text alone', async () => {
    const on = screen()
    await on.open()
    expect(FakeSource.all.map((one) => one.path)).toEqual([
      `/api/shell/stream?id=${encodeURIComponent(FIRST.id)}&since=11`,
    ])
    on.frame(['$ ls', '<img src=x onerror=alert(1)>'])
    expect(on.node.querySelectorAll('.term-row').map((row) => row.textContent)).toEqual([
      '$ ls',
      '<img src=x onerror=alert(1)>',
    ])
    expect(on.node.querySelector('img')).toBeNull()
    const tabs = on.node.querySelectorAll('.tree-tab')
    expect(tabs.map((one) => one.textContent)).toEqual([FIRST.name, SECOND.name])
    expect(tabs[0]?.getAttribute('aria-current')).toBe('page')
  })

  it('type what the field is typed into, as an act with the terminal it was typed for', async () => {
    const on = screen()
    await on.open()
    on.frame(['$ '])
    expect(on.types('l').defaultPrevented).toBe(true)
    on.types('', 'insertLineBreak')
    await on.settle()
    expect(on.acting().map((one) => one.act)).toEqual([
      { do: 'type', id: FIRST.id, since: 11, data: 'l', pasted: false },
      { do: 'type', id: FIRST.id, since: 11, data: '\r', pasted: false },
    ])
    expect(new Set(on.acting().map((one) => one.key)).size).toBe(2)
  })

  it('hold ctrl for one letter, and only one', async () => {
    const on = screen()
    await on.open()
    on.press('ctrl')
    on.types('c')
    on.types('c')
    await on.settle()
    expect(on.acting().map((one) => one.act.data)).toEqual(['\x03', 'c'])
  })

  it('take a word put together on a phone’s keyboard once it is whole', async () => {
    const on = screen()
    await on.open()
    const field = on.find('.term-type')
    field.value = 'né'
    field.dispatchEvent(Object.assign(new StillEvent('input'), { isComposing: true }))
    expect(on.acting()).toEqual([])
    field.dispatchEvent(new StillEvent('compositionend'))
    await on.settle()
    expect(on.acting().map((one) => one.act.data)).toEqual(['né'])
    expect(field.value).toBe('')
  })

  it('close at one press, as the window closes a terminal, and say why where it was refused', async () => {
    const on = screen()
    await on.open()
    on.answers.close = { status: 403, body: { error: 'passkey' } }
    on.press('Close')
    await on.settle()
    expect(on.acting().map((one) => one.act)).toEqual([{ do: 'close', id: FIRST.id, since: 11 }])
    expect(on.find('.head-came').textContent).toBe('refused 403')
    expect(on.went).toEqual([])
  })

  it('open a new terminal, as the window’s New terminal does, and go to the one the machine made', async () => {
    const on = screen()
    on.answers.open = { status: 200, body: { rev: `${PROJECT}/shell-3@30` } }
    await on.open()
    on.press('New terminal')
    expect(on.find('.term-picker').open).toBe(true)
    expect(on.find('.term-picker select').value).toBe(PROJECT)
    on.find('.term-picker-body').dispatchEvent(new StillEvent('submit'))
    await on.settle()
    expect(on.acting()[0]?.act).toMatchObject({ do: 'open', project: PROJECT, task: '' })
    expect(on.went).toEqual([
      { place: shellPlace(PROJECT, '', `${PROJECT}/shell-3@30`), how: 'replace' },
    ])
  })

  it('that ended take nothing more, and keep what they showed', async () => {
    const on = screen()
    await on.open()
    on.frame(['$ exit'])
    FakeSource.all.at(-1)?.sends('over', { why: 'gone', said: 'It was closed.' })
    await on.settle()
    on.types('x')
    await on.settle()
    expect(on.acting()).toEqual([])
    expect(on.find('.term-lost').textContent).toBe('It was closed.')
    expect(on.find('.term-row').textContent).toBe('$ exit')
    for (const part of ['.term-type', '.term-keys']) expect(on.find(part).hidden).toBe(true)
  })

  it('that ended are never swapped for another under somebody who is typing', async () => {
    for (const place of [shellPlace(PROJECT), shellPlace(PROJECT, '', `${FIRST.id}@11`)]) {
      FakeSource.all = []
      const shells = [FIRST, SECOND]
      const on = screen({ shells })
      await on.open(place)
      on.frame(['$ exit'])
      // The machine names it no more, and the page asks again.
      shells.shift()
      FakeSource.all.at(-1)?.sends('over', { why: 'gone', said: 'It was closed.' })
      await on.settle()
      await on.open(place)
      on.types('rm -rf build')
      await on.settle()
      expect(FakeSource.all).toHaveLength(1)
      expect(on.acting()).toEqual([])
      expect(on.find('.term-lost').textContent).toBe('It was closed.')
      // The other is a press away.
      expect(on.node.querySelectorAll('.tree-tab').map((one) => one.textContent)).toEqual([
        SECOND.name,
      ])
      on.close()
    }
  })

  it('closed by a press make way for the one that is left', async () => {
    const shells = [FIRST, SECOND]
    const on = screen({ shells })
    await on.open()
    on.press('Close')
    shells.shift()
    on.press('Close')
    await on.settle()
    expect(on.went).toEqual([{ place: shellPlace(PROJECT), how: 'replace' }])
    await on.open()
    expect(FakeSource.all.at(-1)?.path).toContain(encodeURIComponent(SECOND.id))
  })

  it('are followed no more once the screen is left', async () => {
    const on = screen()
    await on.open()
    on.close()
    expect(FakeSource.all.map((one) => one.closed)).toEqual([true])
    on.types('x')
    await on.settle()
    expect(on.acting()).toEqual([])
  })

  it('go from one to the other, and type in the one that is shown', async () => {
    const on = screen()
    await on.open()
    await on.open(shellPlace(PROJECT, '', `${SECOND.id}@12`))
    expect(FakeSource.all.map((one) => one.closed)).toEqual([true, false])
    on.types('y')
    await on.settle()
    expect(on.acting().map((one) => one.act.id)).toEqual([SECOND.id])
  })
})

describe('a page that may not type', () => {
  it('reads, has no way to type, open or close, and says why', async () => {
    for (const [given, said] of [
      [{ acts: false }, NO_ACTS.off],
      [{ session: { clear: true } }, NO_ACTS.clear],
    ] as const) {
      const on = screen(given)
      await on.open()
      on.frame(['$ '])
      on.types('rm')
      await on.settle()
      expect(on.acting()).toEqual([])
      expect(on.find('.term-why').textContent).toBe(said)
      for (const part of ['.term-type', '.term-keys']) expect(on.find(part).hidden).toBe(true)
      const presses = on.node
        .querySelectorAll('button')
        .filter(
          (one) =>
            /^(Open|Close)/.test(one.textContent) &&
            !one.hidden &&
            one.closest('[hidden]') === null,
        )
      expect(presses).toEqual([])
      on.close()
    }
  })
})

describe('the list of them', () => {
  const AGENT = {
    id: `${PROJECT}/camera-crash/agent`,
    since: 20,
    project: PROJECT,
    task: `${PROJECT}/camera-crash`,
    name: 'camera crash',
    agent: true,
    taken: false,
  }
  const OTHER = {
    ...FIRST,
    id: 'parcel-api/terminals/1',
    since: 21,
    project: 'parcel-api',
    name: 'parcel logs',
  }

  it('has every project with a terminal, its terminals and its agents’ screens under it', async () => {
    const on = screen({ shells: [FIRST, SECOND, AGENT, OTHER] })
    await on.open({ ...HOME, view: 'terminals' })
    expect(FakeSource.all).toEqual([])
    const rows = on.node.querySelectorAll('.plain-name')
    expect(rows.map((row) => row.textContent)).toEqual([
      FIRST.name,
      SECOND.name,
      'Screen · camera crash',
      OTHER.name,
    ])
    expect(rows[0]?.getAttribute('href')).toContain('v=terminals')
    expect(rows[2]?.textContent).toContain('Screen')
    expect(on.sub()).toBe('4 open · cleaned')
    expect(on.node.querySelectorAll('.term-group')).toHaveLength(2)
  })

  it('opens the whole list from a project and defaults New terminal to that project', async () => {
    const on = screen()
    on.answers.open = { status: 200, body: { rev: 'parcel-api/terminals/3@30' } }
    const from = { ...shellPlace(PROJECT, '', '', 'build-box'), list: true }
    await on.open(from)
    expect(FakeSource.all).toEqual([])
    expect(on.find('h1').textContent).toBe('Terminals')
    expect(on.node.querySelector('.plain-name')?.getAttribute('href')).toContain('m=build-box')
    on.press('New terminal')
    const pick = on.find('.term-picker select')
    expect(pick.value).toBe(PROJECT)
    pick.value = 'parcel-api'
    on.find('.term-picker-body').dispatchEvent(new StillEvent('submit'))
    await on.settle()
    expect(on.acting()[0]?.act).toMatchObject({ do: 'open', project: 'parcel-api', task: '' })
    expect(on.went[0]).toMatchObject({ place: { machine: 'build-box' } })
  })

  it('shows only the agents’ lanes and no New terminal where the machine opens none', async () => {
    const on = screen({ shells: [AGENT], opens: false })
    await on.open({ ...HOME, view: 'terminals' })
    expect(on.node.querySelectorAll('.term-group')).toHaveLength(1)
    expect(on.node.querySelector('.plain-name')?.textContent).toBe('Screen · camera crash')
    expect(on.sub()).toBe('1 open · cleaned')
    const offered = on.node
      .querySelectorAll('button')
      .filter(
        (one) =>
          one.textContent === 'New terminal' && !one.hidden && one.closest('[hidden]') === null,
      )
    expect(offered).toEqual([])
  })

  it('says when none is open without drawing a nought in the count', async () => {
    const on = screen({ shells: [] })
    await on.open({ ...HOME, view: 'terminals' })
    expect(on.find('.empty').textContent).toBe('No terminal is open.')
    expect(on.sub()).toBe('cleaned')
    expect(on.sub()).not.toContain('0')
  })

  it('says so where none can be shown, and never that there are none', async () => {
    const on = screen({ shells: [], why: 'off' })
    await on.open({ ...HOME, view: 'terminals' })
    expect(on.find('.empty').textContent).toBe('This Tade does not show its terminals here.')
    expect(on.node.querySelectorAll('.term-group')).toEqual([])
  })
})

describe('an agent’s screen shown cleaned', () => {
  const AGENT = {
    id: `${PROJECT}/camera-crash/agent`,
    since: 20,
    project: PROJECT,
    task: `${PROJECT}/camera-crash`,
    name: 'camera crash',
    agent: true,
    taken: false,
  }

  it('is watched until its keyboard is taken, and taking it is a press of its own', async () => {
    const shells = [AGENT]
    const on = screen({ shells })
    await on.open(shellPlace(PROJECT, AGENT.task))
    on.frame(['> thinking'])
    on.types('x')
    await on.settle()
    expect(on.acting()).toEqual([])
    expect(on.find('.term-why').textContent).toBe(NO_ACTS.watching)
    on.answers.take = { status: 200, body: { did: true, said: 'taken' } }
    on.press('Take the keyboard')
    await on.settle()
    expect(on.acting().map((one) => one.act)).toEqual([
      { do: 'take', id: AGENT.id, since: AGENT.since },
    ])
    shells[0] = { ...AGENT, taken: true }
    on.press('Take the keyboard')
    await on.settle()
    await on.open(shellPlace(PROJECT, AGENT.task))
    on.types('y')
    await on.settle()
    expect(on.acting().at(-1)?.act).toMatchObject({ do: 'type', id: AGENT.id, data: 'y' })
    // Never closed nor renamed from here: stopping an agent is its menu's.
    const shownPresses = on.node
      .querySelectorAll('button')
      .filter((one) => !one.hidden)
      .map((one) => one.textContent)
    expect(shownPresses).toContain('Give it back')
    expect(shownPresses).not.toContain('Close')
    expect(shownPresses).not.toContain('Rename…')
  })

  it('says how it is shown in a quiet word, and is typed into at once where it is full', async () => {
    const on = screen({ shells: [AGENT], mode: 'full' })
    await on.open(shellPlace(PROJECT, AGENT.task))
    expect(FakeSource.all.at(-1)?.path).toBe(
      `/api/shell/raw?id=${encodeURIComponent(AGENT.id)}&since=20`,
    )
    expect(on.sub()).toBe(`Screen, ${PROJECT} · full`)
    expect(
      on.node
        .querySelectorAll('button')
        .filter((one) => !one.hidden)
        .map((one) => one.textContent),
    ).not.toContain('Take the keyboard')
  })
})
