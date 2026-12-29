import { describe, expect, it } from 'vitest'
import { groupsPage } from '../src/assets/next/groups-page.js'

// Groups on the Desk (`groups-page.js`): Tade's own card first, then a card a group, and one
// group's page. The settings half is Settings' own page of the group, placed and not rewritten:
// `packages/app/scripts/browser-groups.ts` holds the two together over the real rows.

const press = (words: string, value: string, asks: unknown[] = []) => ({
  words,
  asks,
  verb: 'set',
  typed: { value },
})
const row = (key: string, name: string, presses: unknown[] = [], facts: unknown[] = []) => ({
  key,
  name,
  said: '',
  long: 'the long of it',
  presses,
  facts,
})
const SETTINGS = {
  parts: [
    {
      key: 'project-groups:Project groups',
      rows: [
        row('new_group', 'New group', [press('Make a group', '', [{ name: 'value', label: 'x' }])]),
        row('groups.gale.title', 'Called'),
      ],
    },
    {
      key: 'project-groups:Projects in it',
      rows: [
        row(
          'a',
          'docs',
          [press('Put it in', 'true')],
          [
            {
              name: 'Put in, what changes',
              words: 'Company: unset → Gale; Its agents run on: x → y',
            },
            { name: 'Default', words: 'Not in it' },
          ],
        ),
        row(
          'b',
          'shop',
          [press('Take it out', 'false')],
          [{ name: 'Taken out, what changes', words: 'no value changes' }],
        ),
      ],
    },
    {
      key: 'project-groups:Its orchestrator',
      rows: [row('groups.gale.orchestrator.model', 'Its orchestrator’s model')],
    },
    { key: 'project-groups:Removing it', rows: [row('remove', 'Remove Gale')] },
  ],
}
const GALE = {
  id: 'gale',
  title: 'Gale',
  company: true,
  projects: ['shop'],
  runs: ['gale-team'],
  owns: [{ account: 'gale-team', name: 'gale-team' }],
  offers: [
    { account: 'spare', name: 'spare', off: '' },
    { account: 'keyed', name: 'keyed', off: 'can’t yet: a key account' },
  ],
  tade: { account: 'gale-team', hears: false },
}
const answer = (over: object = {}, several = true) => ({
  groups: [{ ...GALE, ...over }],
  accounts: ['gale-team', 'spare', 'mine'],
  tade: { name: 'Tade', projects: ['docs'], account: 'mine', held: '' },
  several,
})
const partOf = (page: any, key: string) => page.parts.find((one: any) => one.key === key)
const page = (over: object = {}, asking: unknown = null, several = true) =>
  groupsPage(answer(over, several), SETTINGS, 'gale', asking)

describe('the groups', () => {
  const all = groupsPage(answer(), SETTINGS, '')

  it('are cards that lead to their pages, Tade’s own first', () => {
    expect(all.parts.map((one: any) => one.key)).toEqual(['new', 'tade-own', 'group:gale'])
    expect(partOf(all, 'group:gale').to).toEqual({ page: 'groups', at: 'gale' })
    expect(partOf(all, 'tade-own').to).toEqual({ page: 'settings', at: 'talking-to-tade' })
  })

  it('say on Tade’s own why it cannot answer, and nothing where it can', () => {
    expect(partOf(all, 'tade-own').said).toBe('')
    const held = { ...answer(), tade: { ...answer().tade, held: 'Tade runs on mine, which…' } }
    expect(partOf(groupsPage(held, SETTINGS, ''), 'tade-own').said).toBe(
      'Tade runs on mine, which…',
    )
  })

  it('begin with New group, whose name is asked for only once it is pressed', () => {
    const [make] = partOf(all, 'new').presses
    expect([make.words, make.verb, make.asks[0].label]).toEqual([
      'New group',
      'set',
      'What to call it',
    ])
  })
})

describe('one group’s page', () => {
  it('has the projects in it first, and what moving one would change where anything would', () => {
    const { rows } = partOf(page(), 'projects')
    expect(rows.map((one: any) => one.name)).toEqual(['shop', 'docs'])
    expect(rows[0].facts).toEqual([])
    expect(rows[1].facts.map((one: any) => one.words)).toEqual(['Its agents run on: x → y'])
  })

  it('gives and takes accounts, each read first', () => {
    const { rows } = partOf(page(), 'accounts')
    expect(rows.map((one: any) => one.presses[0]?.post.body)).toEqual([
      { do: 'says-group', change: { do: 'give', account: 'gale-team', company: null } },
      { do: 'says-group', change: { do: 'give', account: 'spare', company: 'gale' } },
      undefined,
    ])
    const change = { do: 'give', account: 'spare', company: 'gale' }
    const asked = page({}, { change, said: 'It will.', seen: 'IT WILL' })
    expect(partOf(asked, 'asking').presses[0].post.body).toEqual({
      do: 'group',
      change,
      seen: 'IT WILL',
    })
  })

  it('sets up its own Tade, and opens the conversation with it', () => {
    const tade = partOf(page(), 'tade')
    expect(tade.rows.map((one: any) => one.name)).toEqual(['Model'])
    expect(tade.presses[0]).toMatchObject({
      words: 'Talk to Gale',
      post: { does: 'talk', id: 'gale' },
    })
  })

  it('offers an ordinary group a Tade of its own, and a company one while there is one for all', () => {
    const plain = partOf(page({ company: false, tade: null, owns: [], offers: [] }), 'tade')
    expect(plain.presses.map((one: any) => one.post.body.change)).toEqual([
      { do: 'company', group: 'gale', on: true },
    ])
    const shared = partOf(page({ tade: null }, null, false), 'tade')
    expect(shared.presses[0].post.body.change).toEqual({ do: 'orchestrators', each: true })
  })
})
