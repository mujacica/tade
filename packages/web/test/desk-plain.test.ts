import { describe, expect, it } from 'vitest'
import { AccountsCall } from '../src/accounts.ts'
import {
  bodyOf,
  filledIn,
  PLAIN_VIEWS,
  PLAIN_WORDS,
  plainPath,
  plainWhy,
} from '../src/assets/next/plain.js'
import {
  ACCOUNTS_ASKED,
  accountsPage,
  devicesPage,
  reloadPart,
  reloadSaid,
  toldOf,
} from '../src/assets/next/plain-own.js'
import { AwayAskSchema } from '../src/away-there.ts'
import { PLAIN_PAGES } from '../src/plain.ts'
import { verbFor } from '../src/verbs.ts'
import { ACCOUNTS, AWAY, PLAIN } from './desk-plain-world.ts'

// The plain screens, in the page: which there are, and that what each press
// sends is something its door reads.

const NOW = Date.parse('2026-12-03T09:00:00.000Z')
const KEY = 'abcdefgh12345678'

interface Press {
  verb: string
  about: string
  was: string
  typed: Record<string, string>
  off: string
  to?: object | null
  asks: { name: string; kind: string; value: string; options: { value: string }[] }[]
  post?: { path?: string; body?: Record<string, unknown>; does?: string }
}
const pressesOf = (page: {
  parts: readonly { presses: readonly object[]; rows: readonly { presses: readonly object[] }[] }[]
}) =>
  page.parts.flatMap((part) => [
    ...part.presses,
    ...part.rows.flatMap((row) => row.presses),
  ]) as Press[]
const filledBy = (press: Press) =>
  Object.fromEntries(
    press.asks.map((one) => [one.name, one.value || (one.options[0]?.value ?? 'words')]),
  )

describe('the plain screens', () => {
  it('are every one the machine answers, and the two other doors do', () => {
    expect([...PLAIN_VIEWS].sort()).toEqual([...PLAIN_PAGES, 'accounts', 'devices'].sort())
    for (const view of PLAIN_VIEWS) expect(PLAIN_WORDS[view]?.name, view).not.toBe('')
  })

  it('are asked for by name, with a tab, a search and where to go on', () => {
    expect(plainPath('notes')).toBe('/api/plain/notes')
    expect(plainPath('settings', { at: 'a/b c', find: 'x&y', from: '200' })).toBe(
      '/api/plain/settings?at=a%2Fb+c&find=x%26y&from=200',
    )
  })

  it('press only what a verb reads, as it is filled in', () => {
    let n = 0
    for (const page of PLAIN_PAGES) {
      const made = PLAIN[page]({ at: '', find: '', from: 0 })
      // One that opens another place presses nothing.
      for (const press of pressesOf(made).filter((one) => one.off === '' && !one.to)) {
        const body = bodyOf(press, filledBy(press), KEY, 4)
        expect(verbFor(press.verb)?.read(body).ok, JSON.stringify(body)).toBe(true)
        n += 1
      }
    }
    expect(n).toBeGreaterThan(200)
  })

  it('want what is not filled in, unless it may be empty', () => {
    const asks = [
      { name: 'a', label: 'A', value: '', empty: false },
      { name: 'b', label: 'B', value: 'kept', empty: false },
      { name: 'c', label: 'C', value: '', empty: true },
    ]
    expect(filledIn(asks, { a: ' ' })).toEqual({
      filled: { a: ' ', b: 'kept', c: '' },
      missing: ['A'],
    })
    expect(filledIn(asks, { a: 'x', b: 'y' }).missing).toEqual([])
  })

  it('say why there is nothing, in words', () => {
    expect(plainWhy('off')).toBe('This machine does not say.')
    expect(plainWhy('trouble')).toBe('It could not be read.')
    expect(plainWhy('early')).toContain('Try again')
    expect(plainWhy('its own words')).toBe('its own words')
  })
})

describe('accounts', () => {
  it('press only what their own door reads', () => {
    const presses = pressesOf(accountsPage(ACCOUNTS))
    expect(presses.length).toBeGreaterThan(4)
    for (const press of presses) {
      expect(press.post?.path).toBe('/api/accounts')
      const call = { ...press.post?.body, ...filledBy(press) }
      expect(AccountsCall.safeParse(call).success, JSON.stringify(call)).toBe(true)
    }
    expect(AccountsCall.safeParse(ACCOUNTS_ASKED).success).toBe(true)
  })

  it('never draw what is not known as nothing used', () => {
    const rows = accountsPage(ACCOUNTS).parts[0].rows
    expect(rows[1].facts).toContainEqual({ name: 'Used', words: 'not known', tone: '' })
    const gone = accountsPage({ ...ACCOUNTS, accounts: null, said: null })
    expect(gone).toMatchObject({ said: 'Its harnesses could not be asked.', parts: [] })
  })

  it('send a key as a secret field, and hold none', () => {
    const key = pressesOf(accountsPage(ACCOUNTS)).find((one) => one.post?.body?.do === 'key')
    expect(key?.asks).toMatchObject([{ kind: 'secret', value: '' }])
  })
})

describe('devices', () => {
  const told = { on: false, can: true, said: '' }

  it('press only what their own door reads, or what this page does', () => {
    const presses = pressesOf(devicesPage(AWAY(NOW), 'phone1', told, NOW))
    for (const press of presses.filter((one) => one.post?.does === undefined)) {
      expect(press.post?.path).toBe('/api/away')
      // What its box asks for is sent with it: a server's address, for Link one.
      const url = press.asks.some((one) => one.name === 'url')
        ? { url: 'https://ipax.example' }
        : {}
      expect(AwayAskSchema.safeParse({ ...press.post?.body, ...url }).success).toBe(true)
    }
    expect(presses.map((one) => one.post?.does).filter(Boolean)).toEqual(['sign-out', 'notify'])
    // On, a test can be shown; off, there is nothing to show one with.
    const on = pressesOf(devicesPage(AWAY(NOW), 'phone1', { ...told, on: true }, NOW))
    expect(on.map((one) => one.post?.does).filter(Boolean)).toEqual([
      'sign-out',
      'notify',
      'notify-test',
    ])
  })

  it('sign out another, and this one only from its own press', () => {
    const page = devicesPage(AWAY(NOW), 'phone1', told, NOW)
    const rows = page.parts.find((one: { key: string }) => one.key === 'devices').rows
    expect(rows[0]).toMatchObject({ said: 'This one', presses: [] })
    expect(rows[1].presses).toHaveLength(1)
    expect(rows[1].facts).toContainEqual({ name: 'Paired', words: '104 days ago', tone: '' })
  })

  it('say where notifications stand, and offer a press only where one works', () => {
    const words = { ON: 'on', OFF: 'off', PUSH_SAID: { denied: 'The browser refuses.' } }
    expect(toldOf('on', words)).toEqual({ on: true, can: true, said: '' })
    expect(toldOf('denied', words)).toEqual({
      on: false,
      can: false,
      said: 'The browser refuses.',
    })
    expect(toldOf('not offered', words).said).toBe('This machine sends none.')
  })
})

describe('reloading Tade', () => {
  it('says what a restart does to the work, asks once more, and names how many terminals would stop', () => {
    expect(reloadPart(0).presses).toMatchObject([
      { words: 'Restart', sure: 'Restart? Press again', post: { does: 'reload' } },
    ])
    expect(reloadPart(0).said).toContain('Agents keep working')
    expect(reloadPart(0).said).toContain('this page reconnects by itself')
    expect(reloadPart(3).presses[0].sure).toBe('Stop 3 and restart? Press again')
    expect(reloadPart(3).said).toContain('3 terminals run inside the window itself')
    expect(reloadPart(1).said).toContain('it stops and reopens where it was')
    expect(reloadSaid(1)).toContain('1 terminal would stop')
    expect(reloadSaid(2)).toContain('2 terminals would stop')
  })
})
