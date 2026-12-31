import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument, type StillElement } from '../scripts/still-dom.ts'
import { appearancePage, homeRows, PLACES, settingsHome } from '../src/assets/next/settings-home.js'

// Settings' home: its Changed and Safety filters are links, so the one that is
// on is said as current. `aria-pressed` is a button's, and not read on a link.

const was = ['document', 'localStorage'].map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
)
const put = (name: string, value: unknown) =>
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
beforeEach(() => {
  put('document', new StillDocument())
  put('localStorage', { getItem: () => null, setItem() {} })
})
afterEach(() => {
  for (const [name, one] of was)
    if (one) Object.defineProperty(globalThis, name, one)
    else Reflect.deleteProperty(globalThis, name)
})

describe('Settings’ filters', () => {
  it('say which one is on as a link does, and take it back', () => {
    const home = settingsHome()
    const draw = (on: string, typed = '') =>
      home.update({
        tabs: [],
        chips: ['changed', 'safety'].map((at) => ({ at, words: at, on: at === on, n: 2 })),
        typed,
        on: true,
        home: true,
      })
    const said = () =>
      home.node
        .querySelectorAll('.set-chip')
        .map((one: StillElement) => [
          one.getAttribute('aria-current'),
          one.getAttribute('aria-pressed'),
        ])
    draw('changed')
    expect(said()).toEqual([
      ['page', null],
      [null, null],
    ])
    draw('safety')
    expect(said()).toEqual([
      [null, null],
      ['page', null],
    ])
    // A search is over every setting, so neither filter is what is shown.
    draw('safety', 'push')
    expect(said()).toEqual([
      [null, null],
      [null, null],
    ])
  })
})

describe('Groups, Projects and Accounts', () => {
  it('are rows of Settings’ home, each to its own page, drawn as its groups are', () => {
    const home = settingsHome()
    home.update({ tabs: [], chips: [], typed: '', on: true, home: true })
    const rows = home.node.querySelectorAll('[data-key="projects"] .set-group')
    expect(rows.map((one: StillElement) => one.getAttribute('href'))).toEqual([
      '/?v=links',
      '/?v=groups',
      '/?v=accounts',
    ])
    expect(rows.map((one: StillElement) => one.querySelector('b')?.textContent)).toEqual([
      'Projects',
      'Groups',
      'Accounts',
    ])
    expect(PLACES.map((one) => one.view)).toEqual(['groups', 'links', 'accounts'])
    expect(home.node.querySelector('.set-menu')).toBeNull()
  })
})

describe('Settings is one list', () => {
  const tabs = [
    { at: 'agents', words: 'Agents', on: false, said: 'Never push', n: 2 },
    { at: 'talking-to-tade', words: 'Talking to Tade', on: false, said: 'Its default model' },
    { at: 'away-and-notifications', words: 'Away & notifications', on: false, said: 'On, at home' },
    { at: 'projects', words: 'Projects', on: false, said: '2 projects', menu: true },
    { at: 'project-groups', words: 'Project groups', on: false, said: 'none yet', menu: true },
    { at: 'this-machine', words: 'This machine', on: false, said: 'Called ipax' },
    { at: 'tade-itself', words: 'Tade itself', on: false, said: 'Reports nothing', link: true },
  ]
  const screens = [
    { at: 'extensions', words: 'Extensions', on: false, said: '5 on' },
    { at: 'updates', words: 'Updates', on: false, said: 'Up to date' },
  ]
  const away = {
    cannot: null,
    problem: null,
    listening: true,
    devices: [
      { id: 'a', owner: false, live: true },
      { id: 'b', owner: false, live: false },
      { id: 'me', owner: true, live: true },
    ],
  }
  const accounts = { accounts: [{ signedIn: true, problem: null }] }
  const shares = { enabled: true, shares: [{ id: 's' }] }

  it('lists every row in its section, each with a line of where it stands', () => {
    const sections = homeRows({ tabs, screens, facts: { away, accounts, shares, places: [] } })
    expect(sections.map((one) => [one.title, one.rows.map((row) => row.key)])).toEqual([
      ['Agents and Tade', ['agents', 'talking-to-tade']],
      ['Away & notifications', ['away-and-notifications', 'devices', 'shares']],
      ['Projects & accounts', ['links', 'groups', 'accounts']],
      ['This machine', ['this-machine', 'setup']],
      ['Tade itself', ['extensions', 'updates', 'appearance', 'tade-itself']],
    ])
    const said = Object.fromEntries(
      sections.flatMap((one) => one.rows).map((row) => [row.key, row.said]),
    )
    expect(said).toMatchObject({
      devices: '2 devices · 1 here now',
      shares: '1 link out',
      accounts: '1 account signed in',
      links: '2 projects',
      extensions: '5 on',
      updates: 'Up to date',
      setup: 'Everything works',
    })
  })

  it('draws the setup card only while something is not set up, naming what', () => {
    const home = settingsHome()
    const card = () => home.node.querySelector('.set-banner')
    const draw = (facts: object) =>
      home.update({ tabs, chips: [], screens, facts, typed: '', on: true, home: true })
    draw({ away, accounts, shares })
    expect(card()?.hidden).toBe(true)
    draw({ away: { ...away, problem: 'Its port is taken' }, accounts: { accounts: [] }, shares })
    expect(card()?.hidden).toBe(false)
    expect(card()?.textContent).toContain('No account is signed in for agents')
    expect(card()?.textContent).toContain('Its port is taken')
    // A press refused is not a machine that is not set up.
    draw({ away: { ...away, cannot: 'no device is asking now' }, accounts, shares })
    expect(card()?.hidden).toBe(true)
    draw({ away: { ...away, listening: false }, accounts, shares })
    expect(card()?.hidden).toBe(false)
    expect(card()?.textContent).toContain('Away is not running')
    // Nothing read yet is nothing known: no card.
    draw({})
    expect(card()?.hidden).toBe(true)
  })

  it('draws Appearance as every other row, saying what this device chose, to a page of its own', () => {
    put('localStorage', { getItem: () => 'dark', setItem() {} })
    const home = settingsHome()
    home.update({ tabs, chips: [], typed: '', on: true, home: false, at: 'appearance' })
    const row = home.node.querySelector('[data-key="appearance"]')
    expect(row?.getAttribute('href')).toBe('/?v=settings&at=appearance')
    expect(row?.getAttribute('aria-current')).toBe('page')
    expect(row?.querySelector('.quiet')?.textContent).toBe('Dark · on this device')
    expect(home.node.querySelectorAll('[role="radio"]')).toHaveLength(0)
  })

  it('ticks the chosen appearance, and draws and keeps another at once', () => {
    const kept: string[] = []
    put('localStorage', {
      getItem: () => null,
      setItem: (_: string, one: string) => kept.push(one),
    })
    let heard = 0
    const page = appearancePage(() => heard++)
    const presses = page.querySelectorAll('[role="radio"]')
    const ticked = () => presses.map((one: StillElement) => one.getAttribute('aria-checked'))
    expect(presses.map((one: StillElement) => one.querySelector('b')?.textContent)).toEqual([
      'System',
      'Light',
      'Dark',
    ])
    expect(ticked()).toEqual(['true', 'false', 'false'])
    presses[2]?.click()
    expect(ticked()).toEqual(['false', 'false', 'true'])
    const { documentElement } = (globalThis as unknown as { document: StillDocument }).document
    expect(documentElement.getAttribute('data-theme')).toBe('dark')
    expect([kept, heard]).toEqual([['dark'], 1])
  })

  it('never says a nought: a chip that holds none is its word', () => {
    const home = settingsHome()
    home.update({
      tabs,
      chips: [
        { at: 'changed', words: 'Changed', on: false, n: 0 },
        { at: 'safety', words: 'Safety', on: false, n: 15 },
      ],
      typed: '',
      on: true,
      home: true,
    })
    const words = home.node
      .querySelectorAll('.set-chip')
      .map((one: StillElement) => one.textContent)
    expect(words).toEqual(['Changed', 'Safety · 15'])
    expect(home.node.textContent).not.toMatch(/\b0\b/)
  })
})
