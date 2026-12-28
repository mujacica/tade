import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument } from '../scripts/still-dom.ts'
import { xhtmlOf } from '../scripts/still-xhtml.ts'
import { emptyScreen } from '../src/assets/next/empty.js'

// The wide page's empty pane is made once and drawn only while nothing else is
// open. A page opened straight onto an agent never draws it, so what it is
// made as is what it stays: the same links a draw with no project gives it,
// never links missing until something shows it. `pnpm screens --page` caught
// the picture and Chromium disagreeing on exactly this.

const was = Reflect.get(globalThis, 'document')

beforeEach(() => {
  Object.defineProperty(globalThis, 'document', {
    value: new StillDocument(),
    configurable: true,
    writable: true,
  })
})

afterEach(() => {
  Object.defineProperty(globalThis, 'document', { value: was, configurable: true, writable: true })
})

describe('the empty pane on a wide page', () => {
  it('is made as a draw with no project leaves it, whether or not it is ever drawn', () => {
    const made = emptyScreen()
    const before = xhtmlOf(made.node as never, 'http://www.w3.org/1999/xhtml')
    made.update({ inbox: false, project: null })
    made.rest()
    expect(xhtmlOf(made.node as never, 'http://www.w3.org/1999/xhtml')).toBe(before)
    expect(before).toContain('href="/?v=start"')
    expect(before).toContain('href="/?v=folders"')
  })

  it('points at the project it is in once one is', () => {
    const made = emptyScreen()
    made.update({ inbox: false, project: 'parcel-api' })
    expect(xhtmlOf(made.node as never, 'http://www.w3.org/1999/xhtml')).toContain(
      'href="/?v=start&amp;at=parcel-api"',
    )
    made.rest()
  })
})
