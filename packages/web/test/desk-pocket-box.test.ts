import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement } from '../scripts/still-dom.ts'
import { runsOf } from '../src/assets/next/agent-head.js'
import { boxClipOf } from '../src/assets/next/box-clip.js'
import { composerOf, fitWords } from '../src/assets/next/composer.js'
import { pocketScreen, railRight } from '../src/assets/next/frame.js'
import { threadsFind } from '../src/assets/next/threads-find.js'

// A phone's and a Duo's message box is for words (Amir, 31 Dec: "why is the model
// switcher here on mobile get rid of it"): no model press in it, words past one line
// across its whole width, and its foot never cut. What it looks like, with the keys up
// and a picture in it, is `scripts/browser-box-shots.ts`'s.

let document!: StillDocument
beforeEach(() => {
  document = new StillDocument()
  vi.stubGlobal('document', document)
  vi.stubGlobal('requestAnimationFrame', () => 0)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {} }))
  vi.stubGlobal('ResizeObserver', undefined)
})
afterEach(() => vi.unstubAllGlobals())

const pocket = (is: boolean) => document.documentElement.classList.toggle('pocket', is)
const css = (name: string) =>
  readFileSync(new URL(`../src/assets/next/${name}`, import.meta.url), 'utf8')

describe('a screen held in one hand', () => {
  const at = (width: number, height: number, coarse = true) =>
    pocketScreen({
      coarse,
      right: railRight(0, [], { width, height }),
      screen: { width, height },
    })

  it('is a phone or a Duo, closed or open, either way up', () => {
    for (const [width, height] of [
      [390, 844],
      [844, 390],
      [440, 956],
      [466, 678],
      [678, 466],
      [669, 951],
      [951, 669],
    ] as const)
      expect(at(width, height), `${width}×${height}`).toBe(true)
    // Opened where `screen` is still another display's: its rail says so.
    expect(pocketScreen({ coarse: true, right: true, screen: {} })).toBe(true)
  })

  it('is never a tablet, or a desk however small', () => {
    expect(at(744, 1133)).toBe(false)
    expect(at(820, 1180)).toBe(false)
    expect(at(1440, 900, false)).toBe(false)
    expect(at(1024, 600, false)).toBe(false)
    expect(pocketScreen({ coarse: true })).toBe(false)
  })
})

describe('the box on a phone and a Duo', () => {
  const tade = () => {
    const made = composerOf(
      { ask: () => new Promise(() => {}), sentence: () => '', announce: () => {} },
      { keep: () => true, send: () => {}, stop: () => Promise.resolve({ ok: true, said: '' }) },
    )
    const talk = { mine: true, busy: false, model: 'anthropic/claude-opus-5-6' }
    const chip = () =>
      (made.node as StillElement)
        .querySelectorAll('.btn')
        .find((one) => one.getAttribute('title') === 'What it runs on')
    return { made, talk, chip }
  }

  it('has no model press in Tade’s, and has it where there is room', async () => {
    pocket(true)
    const small = tade()
    small.made.update(small.talk)
    await vi.dynamicImportSettled()
    expect(small.chip()).toBeUndefined()

    pocket(false)
    const desk = tade()
    desk.made.update(desk.talk)
    await vi.waitFor(() => expect(desk.chip()?.hidden).toBe(false))
    // The same page on a smaller screen: put away, and back again.
    pocket(true)
    desk.made.update(desk.talk)
    await vi.waitFor(() => expect(desk.chip()?.hidden).toBe(true))
    pocket(false)
    desk.made.update(desk.talk)
    await vi.waitFor(() => expect(desk.chip()?.hidden).toBe(false))
  })

  it('has neither the model nor the thinking in an agent’s', () => {
    const runs = runsOf({ model: () => {}, thinking: () => {} })
    const task = {
      id: 'a/b',
      model: 'opus',
      vitals: { model: 'opus-5-5', thinking: 'high' },
      can: [{ verb: 'model' }, { verb: 'thinking' }],
    }
    const [model, thinking] = runs.box as StillElement[]
    pocket(true)
    runs.update(task as never)
    expect([model?.hidden, thinking?.hidden]).toEqual([true, true])
    pocket(false)
    runs.update(task as never)
    expect([model?.hidden, thinking?.hidden]).toEqual([false, false])
  })

  it('says what a thread runs on in its ⋯, where its box does not', async () => {
    const thread = { key: 'topic:a', title: 'A', notify: 'all', rev: 't' }
    const opened: string[] = []
    const found = threadsFind({ announce: () => {} }, {
      places: () => null,
      ownerOf: () => null,
      kept: { sort: {} },
    } as never)
    const from = document.createElement('button')
    document.body.append(from)
    const rows = async (runs: object | null) => {
      void found.threadMenu(
        from,
        { thread },
        {
          act: async () => ({ said: '' }),
          agentAct: () => {},
          pin: () => {},
          link: [],
          agent: null,
          owners: null,
          open: () => {},
          runs,
          model: () => opened.push('model'),
        },
      )
      for (const sheet of document.querySelectorAll('link'))
        sheet.dispatchEvent(new Event('load') as never)
      await vi.waitFor(() => expect(document.querySelector('.action-row')).not.toBeNull())
      return document.querySelectorAll('.action-row')
    }
    const row = (await rows({ said: 'Opus 5.5' })).find((one) =>
      one.textContent?.includes('What it runs on'),
    )
    expect(row?.textContent).toContain('Opus 5.5')
    row?.click()
    expect(opened).toEqual(['model'])
  })
})

describe('words past one line', () => {
  /** A box whose row holds one 44px line, over words `tall` high. */
  const box = (tall: number, value = 'words') => {
    const field = document.createElement('div')
    const input = {
      value,
      style: { height: '' },
      clientHeight: 44,
      offsetHeight: 44,
      scrollHeight: tall,
    }
    fitWords(field, input as never)
    return { wide: field.classList.contains('is-tall'), height: input.style.height }
  }

  it('take the box’s whole width on a pocket screen, and one line stays beside the presses', () => {
    pocket(true)
    expect(box(44)).toEqual({ wide: false, height: '44px' })
    expect(box(90)).toEqual({ wide: true, height: '90px' })
    expect(box(900).height).toBe('200px')
    expect(box(90, '')).toEqual({ wide: false, height: '' })
  })

  it('stay beside them on a tablet and a desk', () => {
    pocket(false)
    expect(box(90)).toEqual({ wide: false, height: '90px' })
  })

  it('are the first row, with the presses under them', () => {
    const rule = /\.composer\.is-tall \.talk-row > textarea \{([^}]*)\}/.exec(css('pane.css'))?.[1]
    expect(rule).toContain('order: -1')
    expect(rule).toContain('flex: 1 0 100%')
  })
})

it('gives up the lit screen’s link before one goes under a closed Duo’s status pill', () => {
  const rail = css('phone.css').split('@container rail (max-height: 410px)')[1] ?? ''
  // To-do goes too, and Tade where To-do is the lit one: five screens less two are the three.
  expect(rail).toMatch(
    /\.tab-todos,\s*\.tab-todos\.on ~ \.tab-tade,\s*\.tab\.on \{\s*display: none/,
  )
  expect(rail).toMatch(/\.tab \{\s*min-height: 44px/)
  // Three at 44px, their two gaps and the foot, in what 306px leaves under a pill 158px deep.
  expect(3 * 44 + 2 * 4 + 4).toBeLessThanOrEqual(306 - 158)
})

describe('a box where the browser has no dictation', () => {
  it('has nothing in the microphone’s place, never the word null', () => {
    const made = (tag: string) => document.createElement(tag)
    const [field, row, strip, input] = [made('div'), made('div'), made('div'), made('textarea')]
    boxClipOf({}, () => {}).intoRow(field, row, strip, input, null, made('button'))
    expect(row?.children).toHaveLength(3)
    expect(row?.textContent).not.toContain('null')
  })
})
