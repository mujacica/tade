import { describe, expect, it } from 'vitest'
import { ConfigSchema } from '../src/config.ts'
import { groupCards, tadeCard } from '../src/group-cards.ts'

// What the Groups page says of each group (`group-cards.ts`), by the separation rules' own answers.

const config = (over: object = {}) =>
  ConfigSchema.parse({
    projects: {
      shop: { root: '/s', group: 'gale', links: [{ account: 'gale-team' }] },
      docs: { root: '/d', group: 'side', links: [{ account: 'mine' }] },
      own: { root: '/o' },
    },
    accounts: {
      'gale-team': { harness: 'durable', company: 'gale' },
      mine: { harness: 'durable' },
      spare: { harness: 'durable' },
      keyed: { harness: 'durable', kind: 'api-key', provider: 'deepseek' },
    },
    groups: {
      gale: { title: 'Gale', company: true, orchestrator: { account: 'gale-team' } },
      side: { title: 'Side' },
    },
    orchestrator: { account: 'mine', per_company: true },
    workers: { own_sign_in: false },
    ...over,
  })

describe('a group’s card', () => {
  it('says a company’s projects, its own accounts and the Tade it has', () => {
    const [gale] = groupCards(config())
    expect(gale).toMatchObject({
      id: 'gale',
      company: true,
      projects: ['shop'],
      owns: [{ account: 'gale-team', name: 'gale-team' }],
      tade: { account: 'gale-team' },
    })
    // What may be given to it, and why the rest may not.
    const off = Object.fromEntries(gale!.offers.map((one) => [one.account, one.off]))
    expect(off.spare).toBe('')
    expect(off.keyed).toBe('can’t yet: a key account')
    expect(off['gale-team']).toBeUndefined()
  })

  it('says a company’s Tade has no account rather than borrowing one', () => {
    const [gale] = groupCards(
      config({ groups: { gale: { title: 'Gale', company: true }, side: {} } }),
    )
    expect(gale?.tade).toMatchObject({ account: null })
  })

  it('gives an ordinary group no Tade, and where its projects run', () => {
    const side = groupCards(config())[1]
    expect(side).toMatchObject({ company: false, owns: [], tade: null, runs: ['mine'] })
  })

  it('gives no group a Tade of its own while there is one for everybody', () => {
    const one = config({ orchestrator: { account: 'mine', per_company: false } })
    expect(groupCards(one).map((each) => each.tade)).toEqual([null, null])
    expect(tadeCard(one).projects).toEqual(['shop', 'docs', 'own'])
  })

  it('leaves Tade’s own with every project that is no company’s', () => {
    expect(tadeCard(config())).toEqual({ name: 'Tade', projects: ['docs', 'own'], account: 'mine' })
  })
})
