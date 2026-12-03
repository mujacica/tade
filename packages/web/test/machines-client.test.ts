import { describe, expect, it } from 'vitest'
import { machinesOf, storesDrawn } from '../src/assets/machines.js'

// The person's other machines on the page: which are up, and which closed,
// slept or went quiet — in the window's own words (`seenSaid`), so a phone and
// the orchestrator never say two different things about the same machine.

const AT = '2026-11-22T14:02:00.000Z'

describe('the machines a page draws', () => {
  it('puts the ones that are not up first, then by name, and reads none from an older Tade', () => {
    const rows = machinesOf({
      machines: [
        { name: 'lab', way: 'to', state: 'up', since: AT },
        { name: 'mac', way: 'from', state: 'closed', since: AT },
        { name: 'box', way: 'to', state: 'up', since: AT },
      ],
    })
    expect(rows.map((one) => one.name)).toEqual(['mac', 'box', 'lab'])
    expect(machinesOf({})).toEqual([])
    expect(machinesOf(null)).toEqual([])
  })
})

describe('the stores the overview draws, and the badge', () => {
  const copy = (ids: string[]) => ({
    rows: { tasks: new Map(ids.map((id) => [id, { id, mark: 'needs-you', wantsYou: true }])) },
  })
  const store = {
    rows: { tasks: new Map([['here/a', { id: 'here/a', mark: 'needs-you', wantsYou: true }]]) },
    machines: [
      { name: 'mac', way: 'from', state: 'up', since: AT },
      { name: 'box', way: 'to', state: 'closed', since: AT },
    ],
    copies: new Map([
      ['mac', copy(['app/a', 'app/b'])],
      ['box', copy(['app/z'])],
    ]),
  }

  it('is this machine first and always up, then each copy by name, up where it is', () => {
    expect(storesDrawn(store).map((one) => [one.machine, one.up])).toEqual([
      ['', true],
      ['box', false],
      ['mac', true],
    ])
    expect(storesDrawn(store, 'mac').map((one) => one.machine)).toEqual(['mac'])
  })
})
