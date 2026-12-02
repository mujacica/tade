import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  drawingOf,
  epochAgain,
  NEEDED,
  OPTIONAL,
  olderBar,
  olderSaid,
} from '../src/assets/full-face.js'
import { STREAM_EVENTS } from '../src/stream.ts'

// The full view and the drawing it imports are two ages of the same code
// (`full-face.js` says how): the page is the checkout's, live-reloaded, and the
// drawing is the running window's, built once. On 30 Nov 2026 a window started
// on 28 Nov at 08:10 served a `FarFace` without `hideSidebar` (557f8fae, 18:25
// that day) to a page that called it, and the whole view was a TypeError.
// That this page is drawn in a real browser over such a face is
// `packages/app/scripts/browser-full.ts`'s `older` pass.

const NOTHING = { intents: [], looked: false, draw: false }

/** The face as that window served it: `FarFace`'s methods at 557f8fae^, and nothing more. */
class FaceOf28Nov {
  take() {
    return true
  }
  lost() {}
  looking() {
    return null
  }
  get rev() {
    return null
  }
  state() {
    return null
  }
  frame() {
    return null
  }
  draw() {
    return null
  }
  holdSidebar() {}
  tap() {
    return NOTHING
  }
  open() {
    return NOTHING
  }
  swipe() {
    return NOTHING
  }
  key() {
    return NOTHING
  }
  press() {
    return NOTHING
  }
  typing() {
    return null
  }
  write() {}
}

/** A drawing module around a face class. */
function drawingAround(Face: new () => object) {
  return { FarFace: Face, LastFrame: class {}, setCapabilities: () => {}, skin: { COLOUR: {} } }
}

describe('a drawing older than the page', () => {
  it('is drawn, with what it lacks stood in for and named, never a TypeError', () => {
    const drawn = drawingOf(
      drawingAround(FaceOf28Nov),
      (tade) => new (tade.FarFace as typeof FaceOf28Nov)(),
    )
    expect(drawn.cannot).toEqual([])
    expect(drawn.missing).toEqual([
      'hideSidebar',
      'sidebarDrawn',
      'grab',
      'drag',
      'letGo',
      'shapeAt',
      'hover',
      'targetAt',
    ])
    const face = drawn.face
    // What `full.js` calls on every refit, the line that threw.
    expect(() => face.hideSidebar(true)).not.toThrow()
    expect(face.sidebarDrawn()).toBeNull()
    expect(face.grab(3, 4)).toBeNull()
    expect(face.drag(3, 4)).toEqual(NOTHING)
    expect(face.letGo()).toEqual(NOTHING)
    expect(face.hover(3, 4)).toEqual(NOTHING)
    expect(face.shapeAt(3, 4)).toBe('default')
    expect(face.targetAt(3, 4)).toBeNull()
    // What the face has is its own, never a stand-in.
    expect(face.holdSidebar).toBe(FaceOf28Nov.prototype.holdSidebar)
  })

  it('says what each lack costs here, once each', () => {
    const said = olderSaid({ cannot: [], missing: ['hideSidebar', 'grab', 'drag', 'letGo'] })
    expect(said).toBe(
      'The machine’s Tade serves a drawing older than this page, so here the projects list cannot be put away; edges and scrollbars cannot be dragged.',
    )
    expect(olderSaid({ cannot: [], missing: [] })).toBe('')
  })

  it('puts one line on the bar above the window, and the whole of it in the panel', () => {
    // A sideways phone is 368 px tall: the list of costs took 112 of them on the bar.
    const line = olderBar({ cannot: [], missing: Object.keys(OPTIONAL) })
    expect(line).toBe(
      'This page is newer than the window it draws: a few presses do nothing until Tade restarts.',
    )
    expect(line.length).toBeLessThan(100)
    expect(olderBar({ cannot: ['draw'], missing: [] })).toBe(
      'The window cannot be drawn here until Tade restarts.',
    )
    expect(olderBar({ cannot: [], missing: [] })).toBe('')
  })

  it('without a method nothing is drawn without, is no face, and says which', () => {
    const gone = drawingOf(drawingAround(FaceOf28Nov), () => ({ take() {}, lost() {} }))
    expect(gone.face).toBeNull()
    expect(gone.cannot).toEqual(['looking', 'rev', 'draw', 'open', 'tap', 'swipe', 'key'])
    expect(olderSaid(gone)).toBe(
      'The window cannot be drawn here: the machine’s Tade serves a drawing older than this page (it has no looking, rev, draw, open, tap, swipe, key).',
    )
  })

  it('without the module’s own parts, makes no face at all', () => {
    let made = 0
    const drawn = drawingOf({ LastFrame: class {}, skin: {} }, () => {
      made += 1
      return {}
    })
    expect(drawn).toEqual({ face: null, missing: [], cannot: ['FarFace', 'setCapabilities'] })
    expect(made).toBe(0)
    expect(drawingOf(null, () => ({})).cannot).toEqual(NEEDED.module)
  })
})

describe('a Tade that went and came back', () => {
  const MINE = '7f3a9c21-0000-4000-8000-000000000000'
  const NEXT = '0b1c2d3e-0000-4000-8000-000000000000'

  it('is another start: the page is drawn again from its drawing', () => {
    expect(epochAgain(MINE, NEXT)).toEqual({ epoch: MINE, reload: true })
  })

  it('is not a connection that blinked, which loses nothing', () => {
    expect(epochAgain(MINE, MINE)).toEqual({ epoch: MINE, reload: false })
  })

  it('is learnt from the first stream by a page whose document said nothing', () => {
    // A document from a Tade before the epoch was written in: the first start
    // it hears is its own, and the next one after is another.
    const first = epochAgain('', NEXT)
    expect(first).toEqual({ epoch: NEXT, reload: false })
    expect(epochAgain(first.epoch, MINE).reload).toBe(true)
  })

  it('is another start where the page’s earlier stream said none, as a window from before the epoch is restarted', () => {
    // Drawn by a Tade with no epoch, whose stream said none: the first Tade
    // that tells one is the one it was restarted onto.
    expect(epochAgain('', NEXT, true)).toEqual({ epoch: NEXT, reload: true })
  })

  it('is never read out of a frame that said nothing', () => {
    for (const told of ['', null, undefined, 42, { epoch: NEXT }]) {
      expect(epochAgain(MINE, told), String(told)).toEqual({ epoch: MINE, reload: false })
    }
  })
})

describe('what the page asks of the drawing', () => {
  const page = readFileSync(new URL('../src/assets/full.js', import.meta.url), 'utf8')

  it('is all listed: every method full.js calls on a face is needed or has a stand-in', () => {
    const called = new Set(
      [...page.matchAll(/(?<![\w-])face\??\.(\w+)/g)].map((one) => one[1] ?? ''),
    )
    expect(called.size).toBeGreaterThan(10)
    const listed = new Set([...NEEDED.face, ...Object.keys(OPTIONAL)])
    const unlisted = [...called].filter((name) => !listed.has(name))
    // A new call goes in `NEEDED.face` if nothing can be drawn without it, and
    // in `OPTIONAL` with its stand-in and what it costs otherwise.
    expect(unlisted, 'called in full.js and missing from full-face.js').toEqual([])
  })

  it('hears every event the full view’s stream is sent', () => {
    // What `Streams` sends a stream that asked for the window alone (`peers.ts`):
    // a page that does not listen for one goes on as though it was never said,
    // which is how the full view missed `restart` and `reload` until 30 Nov 2026.
    const heard = ['window', 'epoch', 'restart', 'reload', 'notice', 'revoked', 'too_many']
    // The projection's and the overview's alone: `outbox` reaches every stream
    // of a device and is the overview's to collect, and `part` is the Desk's,
    // which asks for it.
    const notForIt = ['snapshot', 'delta', 'resync', 'machine', 'outbox', 'part']
    expect([...STREAM_EVENTS].sort()).toEqual([...heard, ...notForIt].sort())
    const listened = [...page.matchAll(/addEventListener\('([a-z_]+)'/g)].map((one) => one[1])
    expect(heard.filter((event) => !listened.includes(event))).toEqual([])
  })

  it('reads nothing of the module but what is needed, and the colours it catches', () => {
    const read = new Set(
      [...page.matchAll(/(?<![\w-])(?:tade|from)\.(\w+)/g)].map((one) => one[1] ?? ''),
    )
    // `colours()` loads highlight.js in a try, and says so where it fails.
    const caught = ['languagesNamed', 'colourWith']
    const listed = new Set([...NEEDED.module, ...caught])
    expect([...read].filter((name) => !listed.has(name))).toEqual([])
  })
})
