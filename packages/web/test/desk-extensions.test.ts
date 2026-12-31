import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument, type StillElement } from '../scripts/still-dom.ts'
import { asker } from '../src/assets/next/ask.js'
import { HOME } from '../src/assets/next/place.js'
import { plainScreen } from '../src/assets/next/plain-screen.js'
import { listIcon } from '../src/assets/next/settings-groups.js'
import { PLAIN } from './desk-plain-world.ts'

// Extensions as the page draws it: Settings' own list, the one that is open
// beside it where there is room, and a switch that turns off at once and never
// turns anything on (`web-plain-tools.ts`).

const was = { document: Reflect.get(globalThis, 'document'), fetch: globalThis.fetch }
const put = (name: string, value: unknown) =>
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
let doc: StillDocument
beforeEach(() => {
  doc = new StillDocument()
  put('document', doc)
})
afterEach(() => {
  put('document', was.document)
  put('fetch', was.fetch)
})
const settled = () => new Promise((done) => setTimeout(done, 5))

async function opened(at: string, width = 0) {
  const acts: { path: string; body: Record<string, unknown> }[] = []
  const went: { at: string }[] = []
  put('fetch', async (path: string, how: { method: string; body?: string }) => {
    if (how.method === 'POST') acts.push({ path, body: JSON.parse(how.body ?? '{}') })
    const url = new URL(path, 'http://x')
    const page = PLAIN.extensions({ at: url.searchParams.get('at') ?? '', find: '', from: 0 })
    return {
      status: 200,
      json: async () => (how.method === 'POST' ? { did: true, rev: 'r', said: 'Off.' } : page),
    }
  })
  const made = () => doc.createElement('div')
  const shell = {
    node: made(),
    head: made(),
    title: made(),
    acts: made(),
    scroll: made(),
    col: made(),
  }
  Object.defineProperty(shell.node, 'clientWidth', { value: width })
  shell.node.append(shell.head, shell.acts, shell.scroll, shell.col)
  const session = { csrf: 'word', device: 'phone1' }
  const screen = plainScreen(
    {
      ask: asker({ session }),
      sentence: () => '',
      session: () => session,
      shell: () => null,
      now: () => 0,
      revOf: () => 1,
      go: (place: { at: string }) => went.push(place),
    },
    shell,
  )
  screen.update({ place: { ...HOME, view: 'extensions', at } })
  await settled()
  const flip = () => shell.col.querySelector('.set-main [role="switch"]')
  return { shell, acts, went, flip }
}

describe('Extensions', () => {
  it('is drawn with Settings’ own rows, in its groups', async () => {
    const { shell } = await opened('')
    const parts = shell.col.querySelectorAll('.set-listing .is-list')
    expect(parts.map((one: StillElement) => one.querySelector('h3')?.textContent)).toEqual([
      'Needs you',
      'Extensions',
      'Off',
    ])
    const [jev] = shell.col.querySelectorAll('.set-listing a.set-group')
    expect(jev?.getAttribute('href')).toBe('/?v=extensions&at=one/extension/jev')
    expect(jev?.classList.contains('is-warn')).toBe(true)
    expect(jev?.querySelector('.set-state')?.textContent).toBe('On')
    // Nothing on the list is flipped or pressed: a row only opens.
    expect(shell.col.querySelectorAll('.set-listing button')).toHaveLength(0)
    expect(shell.title.textContent).toBe('Extensions')
  })

  it('opens the first, which is the one that needs you, only where both have room', async () => {
    const wide = await opened('', 1200)
    expect(wide.shell.col.querySelector('.set-named')?.textContent).toBe('Jev')
    const lit = wide.shell.col.querySelectorAll('.set-listing [aria-current="page"]')
    expect(lit.map((one: StillElement) => one.querySelector('b')?.textContent)).toEqual(['Jev'])
    const narrow = await opened('', 400)
    expect(narrow.flip()).toBeNull()
  })

  it('turns one off at once', async () => {
    const { flip, acts, went } = await opened('one/extension/sentry')
    expect(flip()?.getAttribute('aria-checked')).toBe('true')
    flip()?.click()
    await settled()
    expect(acts).toMatchObject([
      { path: '/api/act/tool', body: { name: 'sentry', on: false, was: 'e-on' } },
    ])
    expect(went).toEqual([])
  })

  it('turns nothing on: the switch opens the page that shows all of it', async () => {
    const { flip, acts, went } = await opened('one/server/linear')
    expect(flip()?.getAttribute('aria-checked')).toBe('false')
    flip()?.click()
    await settled()
    expect(acts).toEqual([])
    expect(went.map((one) => one.at)).toEqual(['on/server/linear'])
    expect(flip()?.getAttribute('aria-checked')).toBe('false')
  })

  it('draws the puzzle piece for an icon it does not know', () => {
    expect([listIcon('package'), listIcon('rocket'), listIcon(undefined)]).toEqual([
      'package',
      'extensions',
      'extensions',
    ])
  })
})
