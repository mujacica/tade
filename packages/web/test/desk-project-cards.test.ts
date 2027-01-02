import { describe, expect, it } from 'vitest'
import { marksOf } from '../src/assets/next/account-marks.js'
import { projectCardsPage } from '../src/assets/next/project-cards.js'

// Projects on the Desk (`project-cards.js`): a card per project, and one
// project's own page. Its rows in Settings, and what its agents reached for
// outside it, are drawn by Settings alone, so its page has to lead there.

type Row = { key: string; name: string; to?: unknown; presses: any[]; said: string; lists?: any[] }

const link = (row: number, account: string, model = '', off = '', thinking = '') => ({
  at: row,
  row,
  account,
  model,
  thinking,
  off,
})
const answer = (work: unknown[][], over: object = {}) => ({
  accounts: ['work', 'home', 'spare'],
  own: 'your own sign-in',
  levels: ['low', 'high', 'max'],
  projects: [
    {
      name: 'ledger',
      company: null,
      group: { id: 'gale', title: 'Gale' },
      runsOn: 'the machine’s sentence',
      accounts: ['home', 'work'],
      linked: true,
      work: ['large', 'medium', 'small'].map((size, at) => ({ size, rows: work[at] ?? [] })),
      offers: [
        { account: 'spare', off: '', models: [{ id: 'big', name: 'Big', levels: [] }] },
        { account: 'theirs', off: 'Zephyr’s', models: [] },
      ],
      uses: [
        {
          account: 'work',
          models: [
            { id: 'big', name: 'Big', levels: ['low', 'high', 'max'] },
            { id: 'quick', name: 'Quick', levels: ['low'] },
          ],
        },
      ],
      ...over,
    },
  ],
})
const every = (one: object) => [[one], [one], [one]]
const rowsOf = (page: any, key: string): Row[] =>
  page.parts.find((one: { key: string }) => one.key === key).rows

describe('one project’s page', () => {
  it('leads to its own rows in Settings, and to its group', () => {
    const rows = rowsOf(projectCardsPage(answer(every(link(1, 'work'))), 'ledger'), 'rest')
    expect(rows.find((one) => one.name === 'Its other settings')?.to).toEqual({
      page: 'settings',
      at: 'projects/ledger',
    })
    expect(rows.find((one) => one.key === 'group')?.to).toEqual({ page: 'groups', at: 'gale' })
  })

  it('has one row an account, with Remove beside it, in the order they are tried', () => {
    const big = link(1, 'work', 'big')
    const page = projectCardsPage(answer([[big, link(2, 'home')], [link(2, 'home')]]), 'ledger')
    const [first, second, none] = rowsOf(page, 'uses')
    expect([first?.name, first?.said]).toEqual(['work', 'big · Heavy work'])
    expect([second?.name, second?.said]).toEqual(['home', 'any model · Heavy and normal work'])
    expect(none?.name).toBe('Nothing for easy work')
    expect(first?.presses[1]).toMatchObject({
      words: 'Remove',
      off: '',
      post: { body: { do: 'unlink', project: 'ledger', account: 'work', model: 'big' } },
    })
  })

  it('says why its only account stays, before it is pressed', () => {
    const [only] = rowsOf(projectCardsPage(answer(every(link(1, 'work'))), 'ledger'), 'uses')
    expect(only?.said).toBe('any model · every kind of work')
    expect(only?.presses[1].off).toBe('Its only account: add another first.')
  })

  it('changes a link’s model and how hard it thinks, from what it says now', () => {
    const work = every(link(1, 'work', 'quick', '', 'low'))
    const [row] = rowsOf(projectCardsPage(answer(work), 'ledger'), 'uses')
    expect(row?.said).toBe('quick · thinking low · every kind of work')
    const [change] = row?.presses ?? []
    expect(change.words).toBe('Change')
    expect(change.post.body).toEqual({
      do: 'says-relink',
      project: 'ledger',
      row: 1,
      account: 'work',
      was: 'quick',
    })
    const [model, thinking] = change.asks
    expect(model.value).toBe('quick')
    expect(model.options.map((one: any) => one.value)).toEqual(['', 'big', 'quick'])
    expect([thinking.value, thinking.empty]).toEqual(['low', true])
    // A level is offered beside each model but one whose account said it lacks it.
    expect(thinking.options.map((one: any) => [one.value, one.when?.is])).toEqual([
      ['', undefined],
      ['low', undefined],
      ['high', ['', 'big']],
      ['max', ['', 'big']],
    ])
  })

  it('says when each link takes work, and changes it with the rest', () => {
    const second = { ...link(2, 'home'), when: 'unsaid', takes: 'never by itself: say when' }
    const first = { ...link(1, 'work'), when: 'always', takes: 'always' }
    const both = [
      [first, second],
      [first, second],
      [first, second],
    ]
    const [, row] = rowsOf(projectCardsPage(answer(both), 'ledger'), 'uses')
    expect(row?.said).toContain('never by itself')
    const when = row?.presses[0].asks.at(-1)
    expect([when.name, when.value]).toEqual(['when', ''])
    expect(when.options.map((one: any) => one.value)).toEqual(['', 'always', 'full', 'asked'])
    const page = projectCardsPage(answer(both), 'ledger', {
      account: 'home',
      row: 2,
      when: 'full',
      said: 'It will.',
      seen: 'IT WILL',
    })
    const part = page.parts.find((one: { key: string }) => one.key === 'asking')
    expect(part.presses[0].post.body).toMatchObject({ do: 'relink', row: 2, when: 'full' })
  })

  it('keeps a model its account no longer lists among the choices', () => {
    const [row] = rowsOf(projectCardsPage(answer(every(link(1, 'work', 'old'))), 'ledger'), 'uses')
    const [model, thinking] = row?.presses[0].asks ?? []
    expect(model.options.map((one: any) => one.value)).toContain('old')
    expect(thinking.options.at(-1).when.is).toContain('old')
  })

  it('saves a change to a link only as it was read', () => {
    const asking = { account: 'work', row: 1, was: 'quick', model: 'big', thinking: 'max' }
    const page = projectCardsPage(answer(every(link(1, 'work', 'quick'))), 'ledger', {
      ...asking,
      said: 'It will.',
      seen: 'IT WILL',
    })
    const part = page.parts.find((one: { key: string }) => one.key === 'asking')
    expect(part.presses[0].post.body).toEqual({
      do: 'relink',
      project: 'ledger',
      ...asking,
      seen: 'IT WILL',
    })
  })

  it('offers Add beside each account it may have, and why not beside the rest', () => {
    const rows = rowsOf(projectCardsPage(answer(every(link(1, 'work'))), 'ledger'), 'add')
    expect(rows[0]?.presses[0].post.body).toEqual({
      do: 'says',
      project: 'ledger',
      account: 'spare',
    })
    expect([rows[1]?.said, rows[1]?.presses]).toEqual(['Zephyr’s', []])
  })

  it('adds only what was read', () => {
    const asking = { account: 'spare', model: 'big', for: '', said: 'It will.', seen: 'IT WILL' }
    const page = projectCardsPage(answer(every(link(1, 'work'))), 'ledger', asking)
    const part = page.parts.find((one: { key: string }) => one.key === 'asking')
    expect(part.blocks[0].words).toBe('It will.')
    expect(part.presses[0].post.body).toEqual({
      do: 'link',
      project: 'ledger',
      account: 'spare',
      model: 'big',
      seen: 'IT WILL',
    })
  })
})

describe('a project’s card', () => {
  const card = (made: ReturnType<typeof answer>) => projectCardsPage(made, '').parts[0]

  it('is one link to its page, and lists its accounts in the order they are tried', () => {
    const one = card(answer([[link(1, 'work'), link(2, 'home', '', 'signed out')]]))
    expect(one).toMatchObject({ to: { page: 'links', at: 'ledger' }, marks: ['Gale'] })
    const [list] = one.rows[0].lists
    expect(list.items.map((each: any) => [each.words, each.note])).toEqual([
      ['work', undefined],
      ['home', 'not used now'],
    ])
  })

  it('says in the machine’s words why it can run on nothing', () => {
    const one = card(answer([], { accounts: [], linked: false }))
    expect(one.rows[0].facts[0].words).toBe('the machine’s sentence')
    expect(one.rows[0].lists).toEqual([])
  })
})

describe('an account’s mark', () => {
  it('is the same whatever order a page names the accounts in', () => {
    const one = marksOf(['work', 'home', 'spare'])
    expect(marksOf(['spare', 'work', 'home', 'work'])).toEqual(one)
    expect(one.get('work')?.letter).toBe('W')
    expect(new Set([...one.values()].map((each) => each.tone)).size).toBe(3)
  })
})
