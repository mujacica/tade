import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument } from '../scripts/still-dom.ts'
import { asker } from '../src/assets/next/ask.js'
import { HOME } from '../src/assets/next/place.js'
import { plainScreen } from '../src/assets/next/plain-screen.js'
import { PLAIN } from './desk-plain-world.ts'

// Open a project on a Tade Server: beside its folders, the way to the
// repositories its GitHub App was given (Setup's project step) — offered only
// to whoever the server lets set it up, and never on a laptop.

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

async function folders(server: boolean, wizard: unknown) {
  const asked: string[] = []
  put('fetch', async (path: string) => {
    asked.push(path)
    return {
      status: 200,
      json: async () =>
        path === '/v1/setup' ? { wizard } : PLAIN.folders({ at: '', find: '', from: 0 }),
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
  const session = { csrf: 'word', device: 'd', server }
  plainScreen(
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
  ).update({ place: { ...HOME, view: 'folders', at: '' } })
  // Every answer here is already in hand: turns of the loop, not time, are what it takes.
  for (let turn = 0; turn < 20; turn++) await new Promise((done) => setImmediate(done))
  return { link: shell.col.querySelector('.plain-to-repos'), asked }
}

describe('Open a project, on a server', () => {
  it('leads to the repositories from GitHub for whoever sets the server up', async () => {
    const { link } = await folders(true, { rows: [] })
    expect(link?.hidden).toBe(false)
    expect(link?.getAttribute('href')).toBe('/?v=server&at=setup%2Fproject')
  })

  it('offers them to nobody else, and asks nothing of a laptop', async () => {
    expect((await folders(true, null)).link?.hidden).toBe(true)
    const laptop = await folders(false, { rows: [] })
    expect(laptop.link?.hidden).toBe(true)
    expect(laptop.asked).not.toContain('/v1/setup')
  })
})
