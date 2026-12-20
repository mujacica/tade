import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { asker } from '../src/assets/next/ask.js'
import { HOME } from '../src/assets/next/place.js'
import { plainScreen } from '../src/assets/next/plain-screen.js'
import { AWAY } from './desk-plain-world.ts'

// "Sign out this device", pressed on the Desk's own screen: what reaches the machine,
// which takes nothing that changes anything but as JSON (`guard.ts`).

const NOW = Date.parse('2026-12-03T09:00:00.000Z')
const was = {
  document: Reflect.get(globalThis, 'document'),
  fetch: globalThis.fetch,
  navigator: Reflect.get(globalThis, 'navigator'),
}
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
  put('navigator', was.navigator)
})

const settled = () => new Promise((done) => setTimeout(done, 5))

/** The Devices screen over a machine that answers `status` to a sign-out. */
async function devices(status: number, answer: unknown = AWAY(NOW)) {
  const sent: { method: string; path: string; type: string | undefined; body: unknown }[] = []
  put('fetch', async (path: string, how: { method: string; headers: object; body?: string }) => {
    const type: string | undefined = Reflect.get(how.headers, 'content-type')
    sent.push({ method: how.method, path, type, body: how.body })
    const gone = how.method === 'DELETE'
    const body = gone ? (status === 200 ? {} : { error: 'bad_origin', said: 'No.' }) : answer
    return { status: gone ? status : 200, json: async () => body }
  })
  let out = 0
  const session = { csrf: 'word', device: 'phone1' }
  const made = (): StillElement => doc.createElement('div')
  const shell = {
    node: made(),
    head: made(),
    title: made(),
    where: made(),
    acts: made(),
    scroll: made(),
    col: made(),
  }
  shell.node.append(shell.head, shell.acts, shell.scroll, shell.col)
  const screen = plainScreen(
    {
      ask: asker({ session }),
      sentence: (answer: { body: { said?: string } }) => answer.body.said ?? '',
      session: () => session,
      shell: () => null,
      now: () => NOW,
      revOf: () => 1,
      signedOut: () => {
        out += 1
      },
    },
    shell,
  )
  screen.update({ place: { ...HOME, view: 'devices' } })
  await settled()
  const press = () => {
    const found = shell.col
      .querySelectorAll('button')
      .find((one) => /^Sign out( this device|\?)/.test(one.textContent))
    if (found === undefined) throw new Error('no press')
    found.dispatchEvent(new StillEvent('click'))
  }
  return { sent, shell, press, out: () => out }
}

describe('copying an Away address', () => {
  it('copies the laptop’s localhost URL in the browser and sends nothing to the machine', async () => {
    const one = await devices(200)
    const copied: string[] = []
    put('navigator', {
      clipboard: {
        writeText: async (words: string) => {
          copied.push(words)
        },
      },
    })
    const before = one.sent.length
    const button = one.shell.col
      .querySelectorAll('button')
      .find((one) => one.textContent === 'Copy localhost address')
    if (button === undefined) throw new Error('no Copy localhost address')
    button.dispatchEvent(new StillEvent('click'))
    await settled()
    expect(copied).toEqual(['http://localhost:7777'])
    expect(one.sent).toHaveLength(before)
    expect(one.shell.col.textContent).toContain('Copied.')
  })
})

describe('drawing the two ways in', () => {
  it('draws two half-width cards and the phone’s QR as a labelled image', async () => {
    const url = 'https://tade.example.com/pair#t=Qp3vNn1bXg7kQ2mPvR4tLz8'
    const one = await devices(200, {
      ...AWAY(NOW),
      code: { url, device: 'new-phone', secondsLeft: 300, qr: ['█▀', '▄█'] },
    })
    expect(one.shell.col.querySelectorAll('.plain-part.is-half')).toHaveLength(2)
    const qr = one.shell.col.querySelectorAll('pre.is-qr')[0]
    expect(qr?.textContent).toBe('█▀\n▄█')
    expect(qr?.getAttribute('role')).toBe('img')
    expect(qr?.getAttribute('aria-label')).toBe('Scan this QR code with the phone')
  })
})

describe('signing this device out', () => {
  it('is sent as JSON at the second press, and leads to the pairing page', async () => {
    const one = await devices(200)
    one.press()
    await settled()
    expect(one.sent.filter((ask) => ask.method === 'DELETE')).toEqual([])
    one.press()
    await settled()
    expect(one.sent.filter((ask) => ask.method === 'DELETE')).toEqual([
      { method: 'DELETE', path: '/api/devices/phone1', type: 'application/json', body: '{}' },
    ])
    expect(one.out()).toBe(1)
  })

  it('says why, and stays, where the machine refused', async () => {
    const one = await devices(403)
    one.press()
    one.press()
    await settled()
    expect(one.out()).toBe(0)
    expect(one.shell.col.textContent).toContain('No.')
  })
})
