import { describe, expect, it } from 'vitest'
import { classesSorted, judged, PLATFORM } from '../scripts/browser-stills.ts'

// `pnpm screens --page` asks Chromium whether the away view's picture is the
// page. The still is drawn with no platform and its classes in the order they
// were added once; a browser on a Mac has one, and a page that redrew a tile
// has added them again. Neither is the picture being wrong.

describe('asking a browser on any machine whether the picture is the page', () => {
  it('holds a page whose classes were added in another order to be the same', () => {
    const picture = '<a class="rail-tile rail-inbox mood-new edge-need on" href="/"></a>'
    const page = '<a class="rail-tile rail-inbox on mood-new edge-need" href="/"></a>'
    expect(judged('x /', picture, page).verdict).toBe('same')
    expect(classesSorted(page)).toBe(classesSorted(picture))
    // A class that is not there is still a difference.
    expect(judged('x /', picture, page.replace(' on', '')).verdict).toBe('differs')
  })

  it('ignores measured custom properties, but no other inline style', () => {
    const picture = '<main style="color: red"></main>'
    const measured =
      '<main style="--dock-h: 72px; --room: 640px; --room-top: 40px; color: red"></main>'
    expect(judged('x /', picture, measured).verdict).toBe('same')
    expect(judged('x /', '<main></main>', '<main style="--dock-h: 72px"></main>').verdict).toBe(
      'same',
    )
    expect(judged('x /', picture, measured.replace('color: red', 'color: blue')).verdict).toBe(
      'differs',
    )
    expect(judged('x /', picture, measured.replace('--dock-h', '--keys')).verdict).toBe('differs')
  })

  it('gives the browser the still’s platform, so Find is the same key in both', () => {
    const navigator = { platform: 'MacIntel' }
    const Navigator = { prototype: navigator }
    new Function('Navigator', PLATFORM)(Navigator)
    expect(navigator.platform).toBe('')
    expect(/Mac|iPhone|iPad/.test(navigator.platform)).toBe(false)
  })
})
