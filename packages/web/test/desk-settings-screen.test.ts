import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument } from '../scripts/still-dom.ts'
import { asker } from '../src/assets/next/ask.js'
import { HOME } from '../src/assets/next/place.js'
import { plainScreen } from '../src/assets/next/plain-screen.js'
import { ACCOUNTS, AWAY, PLAIN } from './desk-plain-world.ts'

// Settings' home beside its first group where there is room, and alone on a
// phone or a closed Duo. The address stays at the home; the first group is read
// beside it rather than written into the address.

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

async function opened(at = '', width = 0) {
  const reads: string[] = []
  let room = width
  put('fetch', async (path: string) => {
    const url = new URL(path, 'http://x')
    const answer = (body: unknown) => ({ status: 200, json: async () => body })
    if (url.pathname === '/api/away') return answer(AWAY(0))
    if (url.pathname === '/api/accounts') return answer(ACCOUNTS)
    if (url.pathname !== '/api/plain/settings') throw new Error(`unexpected read: ${path}`)
    const wanted = {
      at: url.searchParams.get('at') ?? '',
      find: url.searchParams.get('find') ?? '',
      from: 0,
    }
    reads.push(wanted.at)
    const page = PLAIN.settings(wanted)
    // The real machine sends the screens only on the home, and no parts there.
    return answer(
      wanted.at === '' && wanted.find === ''
        ? { ...page, parts: [] }
        : { ...page, screens: undefined },
    )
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
  Object.defineProperty(shell.node, 'clientWidth', { get: () => room })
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
      go: () => {},
    },
    shell,
  )
  const place = { ...HOME, view: 'settings' as const, at }
  screen.update({ place })
  await settled()
  return {
    shell,
    reads,
    async resize(to: number) {
      room = to
      screen.update({ place })
      await settled()
    },
  }
}

const parts = (shell: { col: StillDocument | ReturnType<StillDocument['createElement']> }) =>
  shell.col.querySelector('.set-main .parts')

describe('Settings’ first page', () => {
  it('opens the first group beside the list only where both have room', async () => {
    const wide = await opened('', 1200)
    expect(wide.reads).toEqual(['', 'agents'])
    expect(wide.shell.col.querySelectorAll('.set-main .plain-row')).toHaveLength(3)
    expect(wide.shell.col.querySelector('.set-named')?.textContent).toBe('Agents')
    expect(wide.shell.col.querySelector('.set-named')?.hidden).toBe(false)
    expect(wide.shell.title.textContent).toBe('Settings')
    expect(
      wide.shell.col.querySelector('.set-group[data-key="agents"]')?.getAttribute('aria-current'),
    ).toBe('page')
    // The first group's answer does not take the home's own screens off the list.
    expect(wide.shell.col.querySelector('[data-key="extensions"]')).not.toBeNull()

    const narrow = await opened('', 466)
    expect(narrow.reads).toEqual([''])
    expect(parts(narrow.shell)?.hidden).toBe(true)
    expect(narrow.shell.col.querySelector('.set-named')?.hidden).toBe(true)
    expect(narrow.shell.title.textContent).toBe('Settings')
  })

  it('fills the first page when a closed Duo opens, and puts it away when it closes', async () => {
    const duo = await opened('', 466)
    await duo.resize(951)
    // Opening out reads the list again, then the first group beside it.
    expect(duo.reads).toEqual(['', '', 'agents'])
    expect(parts(duo.shell)?.hidden).toBe(false)
    await duo.resize(466)
    expect(parts(duo.shell)?.hidden).toBe(true)
  })

  it('keeps the way back from one setting to its group', async () => {
    const { shell } = await opened('row/orchestrator.thinking', 466)
    const up = shell.col.querySelector('.set-up')
    expect(up?.hidden).toBe(false)
    expect(up?.textContent).toBe('‹ Agents')
    expect(up?.getAttribute('href')).toBe('/?v=settings&at=agents')
  })
})
