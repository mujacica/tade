import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'

// The toast is a small, stateful module of its own: each test gets a fresh page
// and a fresh module, so a held press or a finger cannot leak into the next one.
type UndoModule = typeof import('../src/assets/next/undo.js')
type ActsModule = typeof import('../src/assets/next/acts.js')
type Answer = { ok: boolean; said: string }
type Go = () => Promise<Answer>

let document: StillDocument
let undo: UndoModule
let acts: ActsModule
let undoMs: number

const find = (selector: string): StillElement => {
  const node = document.querySelector(selector)
  if (node === null) throw new Error(`no ${selector}`)
  return node
}

function point(type: string, target: StillElement, x: number, y: number, at?: number): StillEvent {
  return Object.assign(new StillEvent(type), {
    target,
    pointerType: 'touch',
    pointerId: 1,
    isPrimary: true,
    clientX: x,
    clientY: y,
    ...(at === undefined ? {} : { timeStamp: at }),
  })
}

function drag(
  node: StillElement,
  target: StillElement,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  times?: [number, number, number],
) {
  node.dispatchEvent(point('pointerdown', target, fromX, fromY, times?.[0]))
  node.dispatchEvent(point('pointermove', target, toX, toY, times?.[1]))
  node.dispatchEvent(point('pointerup', target, toX, toY, times?.[2]))
}

async function hold(go: Go, rows: readonly { key: string }[] = []) {
  const ctx = { rows: () => rows, paint: vi.fn() }
  await undo.undoable(ctx, 'row:1', 'Removed.', go)
  return {
    ctx,
    toast: find('.toast'),
    words: find('.toast > span'),
    undo: find('.toast-undo'),
    close: find('.toast-close'),
  }
}

async function settled() {
  await vi.advanceTimersByTimeAsync(0)
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  vi.resetModules()
  document = new StillDocument()
  const sheet = document.createElement('link')
  sheet.className = 'agent-pane-sheet'
  document.head.append(sheet)
  vi.stubGlobal('document', document)
  vi.stubGlobal('addEventListener', () => {})
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  undo = await import('../src/assets/next/undo.js')
  acts = await import('../src/assets/next/acts.js')
  undoMs = (await import('../src/assets/next/inbox-card.js')).UNDO_MS
})

afterEach(() => {
  acts.leaving.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the passing Undo message', () => {
  it('sends a held press once when swiped away, and never takes the Undo path', async () => {
    const go = vi.fn(async (): Promise<Answer> => ({ ok: true, said: 'Removed.' }))
    const at = await hold(go, [{ key: 'row:1' }])

    drag(at.toast, at.toast, 100, 100, 100, 100 - undo.TOAST_SWIPE)

    expect(go).toHaveBeenCalledTimes(1)
    expect(at.toast.hidden).toBe(true)
    await vi.advanceTimersByTimeAsync(undoMs + 1)
    expect(go).toHaveBeenCalledTimes(1)
    // Undo would settle the removal as not done and take the row back.
    expect(acts.leaving.has('row:1')).toBe(true)
  })

  it('says a refusal after dismissal, with no Undo on the words-only answer', async () => {
    const go = vi.fn(async (): Promise<Answer> => ({ ok: false, said: 'Not removed.' }))
    const at = await hold(go)

    at.close.click()
    await settled()

    expect(go).toHaveBeenCalledTimes(1)
    expect(at.toast.hidden).toBe(false)
    expect(at.words.textContent).toBe('Not removed.')
    expect(at.undo.hidden).toBe(true)
    expect(at.close.getAttribute('aria-label')).toBe('Dismiss message')
  })

  it('clears words alone with Escape while the message contents have focus', async () => {
    const go = vi.fn(async (): Promise<Answer> => ({ ok: false, said: 'Not removed.' }))
    const at = await hold(go)
    at.close.click()
    await settled()
    expect(at.toast.hidden).toBe(false)

    at.toast.dispatchEvent(
      Object.assign(new StillEvent('keydown'), { key: 'Escape', target: at.close }),
    )

    expect(at.toast.hidden).toBe(true)
    expect(at.words.textContent).toBe('')
    expect(go).toHaveBeenCalledTimes(1)
  })

  it('does not activate Undo when the swipe begins on it, but still takes an ordinary press', async () => {
    const go = vi.fn(async (): Promise<Answer> => ({ ok: true, said: 'Removed.' }))
    const at = await hold(go, [{ key: 'row:1' }])

    drag(at.toast, at.undo, 100, 100, 100, 20)
    at.undo.click()

    expect(go).not.toHaveBeenCalled()
    expect(acts.leaving.has('row:1')).toBe(true)
    expect(at.toast.hidden).toBe(false)

    await vi.advanceTimersByTimeAsync(0)
    at.undo.click()
    expect(acts.leaving.has('row:1')).toBe(false)
    expect(go).not.toHaveBeenCalled()
  })

  it('follows a short move and springs back, but dismisses a quick flick', async () => {
    const go = vi.fn(async (): Promise<Answer> => ({ ok: true, said: 'Removed.' }))
    const at = await hold(go)

    at.toast.dispatchEvent(point('pointerdown', at.toast, 100, 100))
    at.toast.dispatchEvent(point('pointermove', at.toast, 100, 80))
    expect(at.toast.style.getPropertyValue('--toast-y')).toBe('-20px')
    at.toast.dispatchEvent(point('pointerup', at.toast, 100, 80))
    expect(at.toast.style.getPropertyValue('--toast-y')).toBe('0px')
    expect(at.toast.hidden).toBe(false)
    expect(go).not.toHaveBeenCalled()

    drag(at.toast, at.toast, 100, 100, 100, 88, [0, 10, 20])
    expect(go).toHaveBeenCalledTimes(1)
    expect(at.toast.hidden).toBe(true)
  })

  it('does not draw the finger movement when reduced motion is asked', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {} }))
    const go = vi.fn(async (): Promise<Answer> => ({ ok: true, said: 'Removed.' }))
    const at = await hold(go)

    at.toast.dispatchEvent(point('pointerdown', at.toast, 100, 100))
    at.toast.dispatchEvent(point('pointermove', at.toast, 100, 80))
    expect(at.toast.style.getPropertyValue('--toast-y')).toBe('0px')
    at.toast.dispatchEvent(point('pointerup', at.toast, 100, 80))
    expect(at.toast.hidden).toBe(false)
    expect(go).not.toHaveBeenCalled()
  })
})
