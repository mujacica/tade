import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { findAhead, laterScreen } from '../src/assets/next/later.js'
import { HOME } from '../src/assets/next/place.js'

// A screen of the Desk that is read when it is first opened: its name and its way
// back at once, one read, and words and a press where it could not be read.

const was = Reflect.get(globalThis, 'document')
let doc: StillDocument
const put = (value: unknown) =>
  Object.defineProperty(globalThis, 'document', { value, configurable: true, writable: true })
beforeEach(() => {
  doc = new StillDocument()
  put(doc)
})
afterEach(() => {
  put(was)
  vi.useRealTimers()
})

const VIEW = { place: { ...HOME, view: 'settings' } }

/** One on a page, over a machine that answers when it is told to. */
function page() {
  const made = (): StillElement => doc.createElement('div')
  const shell = { node: made(), title: made(), col: made() }
  shell.node.append(shell.title, shell.col)
  const reads: { answers(): void; fails(why: unknown): void }[] = []
  const drawn: unknown[] = []
  const told: string[] = []
  const paints: number[] = []
  const inner = {
    update: (view: unknown) => drawn.push(view),
    type: () => told.push('type'),
    press: () => told.push('press'),
    close: () => told.push('close'),
  }
  const read = () =>
    new Promise<(ctx: unknown, on: unknown) => typeof inner>((answers, fails) => {
      reads.push({ answers: () => answers(() => inner), fails })
    })
  const screen = laterScreen({ paint: () => paints.push(1) }, shell, read, () => 'Settings')
  const again = () => {
    const found = shell.node.querySelector('button')
    if (found === null) throw new Error('no press')
    return found
  }
  const settled = () => new Promise((done) => setTimeout(done, 0))
  return { shell, reads, drawn, told, paints, screen, again, settled }
}

describe('a screen read when it is first opened', () => {
  it('has its name at once, is read once, and is drawn when it is here', async () => {
    const one = page()
    expect(one.reads).toHaveLength(0)
    one.screen.update(VIEW)
    one.screen.update(VIEW)
    expect(one.reads).toHaveLength(1)
    expect(one.shell.title.textContent).toBe('Settings')
    expect(one.shell.col.textContent).toContain('Opening…')
    expect(one.again().hidden).toBe(true)
    // Nothing of it is here yet, and nothing throws for it.
    one.screen.type()
    one.screen.press()
    one.reads[0]?.answers()
    await one.settled()
    expect(one.paints).toEqual([1])
    expect(one.shell.col.textContent).toBe('')
    one.screen.update(VIEW)
    one.screen.type()
    one.screen.press()
    one.screen.close()
    expect(one.drawn).toEqual([VIEW])
    expect(one.told).toEqual(['type', 'press', 'close'])
    expect(one.reads).toHaveLength(1)
  })

  it('says it was not read, is not asked again by itself, and is on a press', async () => {
    const one = page()
    one.screen.update(VIEW)
    one.reads[0]?.fails(new Error('Failed to fetch'))
    await one.settled()
    expect(one.shell.col.textContent).toContain('This screen did not load.')
    expect(one.shell.col.querySelector('p')?.title).toBe('Failed to fetch')
    one.screen.update(VIEW)
    expect(one.reads).toHaveLength(1)
    expect(one.again().hidden).toBe(false)
    one.again().dispatchEvent(new StillEvent('click'))
    // Pressed twice, it is read once.
    one.again().dispatchEvent(new StillEvent('click'))
    expect(one.reads).toHaveLength(2)
    expect(one.shell.col.textContent).toContain('Opening…')
    one.reads[1]?.answers()
    await one.settled()
    one.screen.update(VIEW)
    expect(one.drawn).toEqual([VIEW])
    expect(one.shell.col.textContent).toBe('')
  })

  it('is read again the next time it is opened, and not while it is being read', async () => {
    const one = page()
    one.screen.update(VIEW)
    one.screen.close()
    one.screen.update(VIEW)
    expect(one.reads).toHaveLength(1)
    one.reads[0]?.fails('gone')
    await one.settled()
    expect(one.shell.col.textContent).toContain('This screen did not load.')
    one.screen.close()
    one.screen.update(VIEW)
    expect(one.reads).toHaveLength(2)
  })
})

describe('Find fetched ahead', () => {
  it('says when the fetch failed, and resets it so a press fetches again', async () => {
    vi.useFakeTimers()
    const announced: string[] = []
    let reset = 0
    findAhead(
      () => Promise.reject(new Error('offline')),
      (said) => announced.push(said),
      () => {
        reset++
      },
    )
    await vi.advanceTimersByTimeAsync(2_999)
    expect(announced).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(reset).toBe(1)
    expect(announced).toEqual([
      'Find could not be fetched ahead (offline); it is fetched again when opened.',
    ])
  })
})
