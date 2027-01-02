import { reloadWarning as panelWarning } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { StillDocument, StillEvent } from '../scripts/still-dom.ts'
import { AccountsCall } from '../src/accounts.ts'
import { sureButton } from '../src/assets/next/make.js'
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
  reloadWarning,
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
  post?: { path?: string; body?: Record<string, unknown>; does?: string; text?: string }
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
  it('are every one the machine answers, and the other doors do', () => {
    // Set up is made of the other doors' answers (`setup-board.js`), Shares of `/api/shares`'s,
    // and Projects (`links`) and Groups of `/api/projects`'s (`project-cards.js`, `groups-page.js`).
    // Automations, Branches and Proposed work are read by the side and the Inbox, never places
    // of their own any more: an old address lands in Agents' section or the Inbox (`moved`).
    const parts = ['schedules', 'branches', 'proposals']
    expect([...PLAIN_VIEWS].sort()).toEqual(
      [
        ...PLAIN_PAGES.filter((one) => !parts.includes(one)),
        ...['accounts', 'devices', 'groups', 'links', 'setup', 'shares'],
      ].sort(),
    )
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

  it('sends a server removal only on its confirmed second press, with nothing added to other bodies', () => {
    const had = Object.getOwnPropertyDescriptor(globalThis, 'document')
    const doc = new StillDocument()
    Object.defineProperty(globalThis, 'document', {
      value: doc,
      configurable: true,
      writable: true,
    })
    try {
      const what =
        'the whole mcp.servers.unsampled entry; the kept pasted key; no environment variable, which is never deleted.'
      const press = {
        verb: 'delete',
        typed: { name: 'unsampled', confirm: true },
        was: 'r1',
        about: '',
      }
      const sent: Record<string, unknown>[] = []
      const node = sureButton('Remove', () => sent.push(bodyOf(press, {}, KEY, 4)), {
        sure: 'Remove Unsampled? Press again',
        what,
      })
      doc.body.append(node)
      node.dispatchEvent(new StillEvent('click'))
      expect(sent).toEqual([])
      const confirm = doc.querySelector('dialog.confirm')
      expect(confirm?.textContent).toContain('Remove Unsampled?')
      expect(confirm?.textContent).toContain(what)
      const yes = confirm
        ?.querySelectorAll('button')
        .find((one: { classList: { contains: (name: string) => boolean } }) =>
          one.classList.contains('is-loss'),
        )
      expect(yes).toBeDefined()
      yes?.dispatchEvent(new StillEvent('click'))
      expect(sent).toEqual([
        { name: 'unsampled', confirm: true, was: 'r1', key: KEY, rev: 4, machine: 'here' },
      ])
      expect(verbFor('delete')?.read(sent[0]).ok).toBe(true)
      expect(bodyOf({ typed: { name: 'linear' }, was: 'r2', about: '' }, {}, KEY, 5)).toEqual({
        name: 'linear',
        was: 'r2',
        key: KEY,
        rev: 5,
        machine: 'here',
      })
    } finally {
      if (had) Object.defineProperty(globalThis, 'document', had)
      else Reflect.deleteProperty(globalThis, 'document')
    }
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
    // Which page, and why: a bare "does not say" beside Settings' list read as broken.
    expect(plainWhy('off', 'settings')).toBe(
      'This machine’s Tade does not offer settings to this page.',
    )
    expect(plainWhy('off', 'notes')).toBe('This machine’s Tade does not offer notes to this page.')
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

  it('say that the own sign-in is used where nobody named an account', () => {
    const ownUsed = 'Where no account is named, new agents run as your own sign-in.'
    const said = (answer: typeof ACCOUNTS) =>
      accountsPage(answer).parts.map((one: { said: string }) => one.said)
    expect(said({ ...ACCOUNTS, ownUsed })).toContain(ownUsed)
    expect(said(ACCOUNTS)).not.toContain(ownUsed)
  })

  it('never draw what is not known as nothing used', () => {
    // A plan that has said nothing of its windows says so; a key never has a bar at all.
    const silent = accountsPage({
      ...ACCOUNTS,
      accounts: (ACCOUNTS.accounts ?? []).map((one) => ({ ...one, windows: [] })),
    })
    type Fact = { name: string; words: string; tone: string }
    type Part = { title: string; rows: { facts: Fact[] }[] }
    const facts = (name: string): Fact[] =>
      (silent.parts as Part[]).find((part) => part.title === name)?.rows[0]?.facts ?? []
    expect(facts('work')).toContainEqual({ name: 'Used', words: 'not reported yet', tone: 'quiet' })
    expect(facts('deepseek').some((fact) => fact.name === 'Used')).toBe(false)
    const gone = accountsPage({ ...ACCOUNTS, accounts: null, said: null })
    expect(gone).toMatchObject({ said: 'Its harnesses could not be asked.', parts: [] })
  })

  it('offer the own sign-in back where it is off, and an account where there is none', () => {
    const claude = [{ id: 'anthropic', title: 'Claude', pays: ['subscription', 'api-key'] }]
    const off = accountsPage({ ...ACCOUNTS, accounts: [], own: false, providers: claude })
    const presses = pressesOf(off)
    expect(presses.map((one) => one.post?.body?.do)).toEqual(['add', 'own'])
    // A Claude key's agents run on the own sign-in, so with it off none is offered.
    expect(JSON.stringify(presses[0]?.asks)).not.toContain('api-key')
    const on = accountsPage({
      ...ACCOUNTS,
      own: true,
      accounts: [{ ...(ACCOUNTS.accounts ?? [])[0], name: null } as never],
    })
    expect(pressesOf(on).map((one) => one.post?.body?.do)).toContain('move-own')
  })

  it('say before the second press that a folder of the person’s stays', () => {
    const [own, work] = ACCOUNTS.accounts ?? []
    if (!own || !work) throw new Error('no accounts')
    const theirs = { ...work, kind: 'subscription' as const, folder: '~/.claude-work' }
    const remove = pressesOf(accountsPage({ ...ACCOUNTS, accounts: [own, theirs] })).find(
      (one) => one.post?.body?.do === 'remove',
    )
    expect(remove).toMatchObject({
      sure: expect.stringContaining('~/.claude-work stays, signed in'),
    })
  })

  it('add a custom endpoint by its address, its key and its headers, and ask those of nothing else', () => {
    const add = pressesOf(accountsPage(ACCOUNTS)).find((one) => one.post?.body?.do === 'add')
    const asks = (add?.asks ?? []) as { name: string; kind: string; when?: { is: string[] } }[]
    for (const name of ['endpoint', 'key', 'headers', 'model'])
      expect(asks.find((one) => one.name === name)?.when, name).toEqual({
        ask: 'provider',
        is: ['endpoint'],
      })
    expect(asks.find((one) => one.name === 'key')?.kind).toBe('secret')
    const call = {
      ...add?.post?.body,
      name: 'gpu-box',
      kind: 'endpoint',
      provider: 'endpoint',
      endpoint: 'https://llm.example.com/v1',
      headers: 'X-Team: a\nX-Org: b',
      key: '',
      model: '',
    }
    expect(AccountsCall.safeParse(call).success).toBe(true)
  })

  it('say where a custom endpoint is, never a bar or a sign-in, and change it there', () => {
    const made = accountsPage(ACCOUNTS)
    type Part = { title: string; rows: { facts: { name: string; words: string }[] }[] }
    const card = (made.parts as Part[]).find((part) => part.title === 'gpu-box')
    const facts = card?.rows[0]?.facts ?? []
    expect(facts).toContainEqual(
      expect.objectContaining({ name: 'At', words: 'https://llm.example.com/v1' }),
    )
    expect(facts.map((one) => one.name)).not.toContain('Used')
    const mine = pressesOf(made).filter((one) => one.post?.body?.account === 'gpu-box')
    expect(mine.map((one) => one.post?.body?.do)).toEqual([
      'endpoint',
      'key',
      'headers',
      'rename',
      'remove',
    ])
    const change = mine.find((one) => one.post?.body?.do === 'endpoint')
    expect(change?.asks).toMatchObject([
      { name: 'endpoint', value: 'https://llm.example.com/v1' },
      { name: 'model', value: 'qwen3' },
    ])
  })

  it('say Tade has no account with the own sign-in off and none chosen, and offer one', () => {
    const offers = [{ account: 'work', words: 'work', off: '' }]
    const tade = { account: null, offers, next: [] }
    const said = (own: boolean) => JSON.stringify(accountsPage({ ...ACCOUNTS, own, tade }).parts[0])
    expect(said(false)).toContain('no account yet')
    expect(said(false)).not.toContain('your own sign-in')
    expect(said(false)).toContain('Move Tade')
    expect(said(true)).toContain('your own sign-in')
  })

  it('say where Tade goes on when its plan is full, and change it', () => {
    const made = accountsPage(ACCOUNTS)
    expect(JSON.stringify(made.parts[0])).toContain('it goes on as side')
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
    for (const press of presses.filter((one) => one.post?.path !== undefined)) {
      expect(press.post?.path).toBe('/api/away')
      // What its box asks for is sent with it: a server's address, for Link one.
      const url = press.asks.some((one) => one.name === 'url')
        ? { url: 'https://ipax.example' }
        : {}
      expect(AwayAskSchema.safeParse({ ...press.post?.body, ...url }).success).toBe(true)
    }
    const actions = presses.map((one) => one.post?.does).filter(Boolean)
    expect(actions.filter((one) => one !== 'copy')).toEqual(['sign-out', 'notify'])
    expect(presses.filter((one) => one.post?.does === 'copy').map((one) => one.post?.text)).toEqual(
      ['http://localhost:7777', 'https://tade.example.com'],
    )
    // On, a test can be shown; off, there is nothing to show one with.
    const on = pressesOf(devicesPage(AWAY(NOW), 'phone1', { ...told, on: true }, NOW))
    expect(
      on
        .map((one) => one.post?.does)
        .filter(Boolean)
        .filter((one) => one !== 'copy'),
    ).toEqual(['sign-out', 'notify', 'notify-test'])
  })

  it('draws the laptop and phone as two cards, with the QR and pairing link on the phone card', () => {
    const page = devicesPage(AWAY(NOW), 'phone1', told, NOW)
    const laptop = page.parts.find((one: { key: string }) => one.key === 'laptop')
    const phone = page.parts.find((one: { key: string }) => one.key === 'phone')
    expect(laptop).toMatchObject({ half: true, said: 'No pairing or passkey needed here.' })
    expect(phone).toMatchObject({
      half: true,
      said: 'Public name · pairing and a passkey are required',
    })
    const url = 'https://tade.example.com/pair#t=Qp3vNn1bXg7kQ2mPvR4tLz8'
    const coded = devicesPage(
      { ...AWAY(NOW), code: { url, device: 'new-phone', secondsLeft: 300, qr: ['█▀', '▄█'] } },
      'phone1',
      told,
      NOW,
    )
    const card = coded.parts.find((one: { key: string }) => one.key === 'phone')
    expect(card.blocks).toEqual([
      {
        name: 'Scan this QR code with the phone',
        words: '█▀\n▄█',
        code: true,
        qr: true,
      },
    ])
    expect(card.rows.find((one: { key: string }) => one.key === 'code')).toMatchObject({
      long: url,
      presses: [{ words: 'Copy pairing link', post: { does: 'copy', text: url } }],
    })
  })

  it('keeps an optional localhost QR on the laptop card, never on the phone card', () => {
    const url = 'http://localhost:7777/pair#t=Qp3vNn1bXg7kQ2mPvR4tLz8'
    const page = devicesPage(
      {
        ...AWAY(NOW),
        remote: { url: null, said: 'Install Tailscale and sign in with HTTPS' },
        code: { url, device: 'new-laptop', secondsLeft: 300, qr: ['█▀', '▄█'] },
      },
      'phone1',
      told,
      NOW,
    )
    const laptop = page.parts.find((one: { key: string }) => one.key === 'laptop')
    const phone = page.parts.find((one: { key: string }) => one.key === 'phone')
    expect(laptop.blocks[0]).toMatchObject({
      name: 'Scan this optional pairing QR on this laptop',
      words: '█▀\n▄█',
      qr: true,
    })
    expect(laptop.rows.find((one: { key: string }) => one.key === 'code')).toMatchObject({
      name: 'Optional pairing link for this laptop',
      long: url,
    })
    expect(phone.blocks).toEqual([])
    expect(phone.rows.some((one: { key: string }) => one.key === 'code')).toBe(false)
    expect(phone.presses).toEqual([])
  })

  it('reads the pairing URL’s protocol and hostname, including 127.0.0.1', () => {
    const cardFor = (url: string) =>
      devicesPage(
        {
          ...AWAY(NOW),
          remote: { url: null, said: 'Install Tailscale and sign in with HTTPS' },
          code: { url, device: 'new-laptop', secondsLeft: 300, qr: ['█▀'] },
        },
        'phone1',
        told,
        NOW,
      ).parts
    for (const host of ['localhost', '127.0.0.1']) {
      const parts = cardFor(`http://${host}:7777/pair#t=Qp3vNn1bXg7kQ2mPvR4tLz8`)
      const laptop = parts.find((one: { key: string }) => one.key === 'laptop')
      const phone = parts.find((one: { key: string }) => one.key === 'phone')
      expect(
        laptop.rows.some((one: { key: string }) => one.key === 'code'),
        host,
      ).toBe(true)
      expect(
        phone.rows.some((one: { key: string }) => one.key === 'code'),
        host,
      ).toBe(false)
    }
    const parts = cardFor('https://localhost:7777/pair#t=Qp3vNn1bXg7kQ2mPvR4tLz8')
    expect(parts.find((one: { key: string }) => one.key === 'laptop').rows).toHaveLength(1)
    expect(
      parts
        .find((one: { key: string }) => one.key === 'phone')
        .rows.some((one: { key: string }) => one.key === 'code'),
    ).toBe(true)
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
  it('always offers Reload in Settings, with the panel warning and one confirmation tap', () => {
    expect(reloadPart(0).presses).toMatchObject([
      {
        verb: 'reload',
        words: 'Reload',
        sure: '',
        was: '0',
        typed: { stops: 0, confirm: false },
        post: { does: 'reload' },
      },
    ])
    expect(reloadPart(0).said).toContain(
      'any terminals that would close are named before you confirm',
    )
    expect(reloadPart(0, true).said).toBe('Agents keep working, and the conversation carries on.')
    expect(reloadPart(3, true).presses[0].sure).toBe(
      '3 terminals are open in this window. Reloading closes them. Agents keep working. Reload? Press again',
    )
    expect(reloadPart(3, true).said).toContain('3 terminals are open in this window')
    expect(reloadPart(1, true).said).toContain('1 terminal is open in this window')
    expect(reloadWarning(2)).toBe(panelWarning(2))
    for (const stops of [0, 1, 3]) expect(reloadWarning(stops)).toBe(panelWarning(stops))
  })
})
