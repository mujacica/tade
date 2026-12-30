import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { asker } from '../src/assets/next/ask.js'
import { HOME } from '../src/assets/next/place.js'
import { plainScreen } from '../src/assets/next/plain-screen.js'
import { ACCOUNTS } from './desk-plain-world.ts'

// Accounts › Remove, pressed on the Desk while the machine is still removing:
// signing out and deleting the folder take seconds, and a press meanwhile sent
// a second removal. It is off until the first is answered.

const NOW = Date.parse('2026-12-03T09:00:00.000Z')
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

/** The Accounts screen over a machine that answers a removal only when told to. */
async function accounts() {
  const removals: unknown[] = []
  let answer = () => {}
  put('fetch', async (_path: string, how: { method: string; body?: string }) => {
    const body = JSON.parse(how.body ?? '{}')
    if (body.do === 'remove') {
      removals.push(body)
      await new Promise<void>((done) => {
        answer = done
      })
      return { status: 200, json: async () => ({ ...ACCOUNTS, said: 'work is gone.' }) }
    }
    return { status: 200, json: async () => ACCOUNTS }
  })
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
      sentence: (got: { body: { said?: string } }) => got.body.said ?? '',
      session: () => session,
      shell: () => null,
      now: () => NOW,
      revOf: () => 1,
      signedOut: () => {},
    },
    shell,
  )
  screen.update({ place: { ...HOME, view: 'accounts' } })
  await settled()
  const remove = () => {
    const found = shell.col
      .querySelectorAll('button')
      .find((one) => /^Remove/.test(one.textContent))
    if (found === undefined) throw new Error('no Remove')
    return found
  }
  const press = () => remove().dispatchEvent(new StillEvent('click'))
  return { removals, remove, press, answer: () => answer() }
}

describe('a plain screen this machine does not offer', () => {
  it('says which, and offers no Try again that could not change it', async () => {
    put('fetch', async () => ({
      status: 200,
      json: async () => ({
        page: 'notes',
        tabs: [],
        by: [],
        said: '',
        parts: [],
        next: null,
        why: 'off',
      }),
    }))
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
    const session = { csrf: 'word', device: 'phone1' }
    const screen = plainScreen(
      {
        ask: asker({ session }),
        sentence: () => '',
        session: () => session,
        shell: () => null,
        now: () => NOW,
        revOf: () => 1,
        signedOut: () => {},
      },
      shell,
    )
    screen.update({ place: { ...HOME, view: 'notes' } })
    await settled()
    expect(shell.col.textContent).toContain(
      'This machine’s Tade does not offer notes to this page.',
    )
    const again = shell.col
      .querySelectorAll('button')
      .find((one) => one.textContent === 'Try again')
    expect(again?.hidden).toBe(true)
  })
})

describe('removing an account from the Desk', () => {
  it('sends one removal, however often Remove is pressed while it is sent', async () => {
    const one = await accounts()
    one.press()
    one.press()
    await settled()
    expect(one.removals).toHaveLength(1)
    expect(one.remove().disabled).toBe(true)
    one.press()
    one.press()
    await settled()
    expect(one.removals).toHaveLength(1)
    // Answered: it can be pressed again.
    one.answer()
    await settled()
    expect(one.remove().disabled).toBe(false)
  })
})
