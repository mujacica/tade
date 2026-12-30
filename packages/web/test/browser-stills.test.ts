import { describe, expect, it } from 'vitest'
import {
  classesSorted,
  judged,
  NO_SPEECH,
  OFFLINE_STREAMS,
  PLATFORM,
  threadsReadOf,
} from '../scripts/browser-stills.ts'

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

  it('treats whole-piece fitting as layout, but not the connection state', () => {
    const picture = '<footer class="footbar"><span class="fb-x"></span></footer>'
    const fitted = '<footer class="footbar"><span class="fb-x fb-cut"></span></footer>'
    expect(judged('x /', picture, fitted).verdict).toBe('same')
    expect(judged('x /', picture, fitted.replace('footbar', 'footbar is-offline')).verdict).toBe(
      'differs',
    )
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

  it('reads an inline length to the three places Chromium writes it, and no closer', () => {
    const picture = '<dialog style="left: 15px;top: 444.6875px;max-height: 347.3125px"></dialog>'
    const page = '<dialog style="left: 15px;top: 444.688px;max-height: 347.312px"></dialog>'
    expect(judged('x /', picture, page).verdict).toBe('same')
    expect(judged('x /', picture, page.replace('444.688', '444.7')).verdict).toBe('differs')
  })

  it('gives the browser the still’s platform, so Find is the same key in both', () => {
    const navigator = { platform: 'MacIntel' }
    const Navigator = { prototype: navigator }
    new Function('Navigator', PLATFORM)(Navigator)
    expect(navigator.platform).toBe('')
    expect(/Mac|iPhone|iPad/.test(navigator.platform)).toBe(false)
  })

  it('gives the browser the still’s want of speech recognition, so no box has a microphone in either', () => {
    const window = { webkitSpeechRecognition() {}, SpeechRecognition() {} }
    new Function('window', NO_SPEECH)(window)
    expect('webkitSpeechRecognition' in window).toBe(false)
    expect('SpeechRecognition' in window).toBe(false)
  })

  it('exposes the streams a disconnected visit closes', () => {
    const browser: { EventSource: new () => object; __footStreams?: object[] } = {
      EventSource: class {},
    }
    new Function('window', OFFLINE_STREAMS)(browser)
    const stream = new browser.EventSource()
    expect(browser.__footStreams).toEqual([stream])
  })

  it('answers every threads read the still answers, Recent and search too', async () => {
    const asked: string[] = []
    const read = threadsReadOf((name) => {
      asked.push(name)
      return { name }
    })
    expect(await read('recent threads', '')).toBe('{"name":"recent threads"}')
    expect(await read('thread search', 'q=x')).toBe('{"name":"thread search"}')
    expect(asked).toEqual(['recent threads', 'thread search'])
    expect(await threadsReadOf(() => undefined)('places', '')).toBeNull()
  })
})
