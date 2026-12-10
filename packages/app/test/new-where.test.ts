import { describe, expect, it } from 'vitest'
import { type Machine, type Machines, NO_DETAIL } from '../src/machines.ts'
import { placesOffered } from '../src/wire/new-where.ts'

// Where the `+` opens a new agent once a server is linked: this machine first,
// so enter does what it always did, then a row per project on each server,
// and a server that takes nothing now off with why.

function machine(name: string, over: Partial<Machine> = {}): Machine {
  return {
    name,
    link: 'live',
    rev: 1,
    said: null,
    asOf: null,
    heard: true,
    projects: [
      {
        name: 'hello',
        title: null,
        agents: [],
        more: 0,
        rev: 'p',
        can: [],
        cannot: [],
      },
      {
        name: 'tade',
        title: 'Tade itself',
        agents: [],
        more: 0,
        rev: 'p',
        can: [],
        cannot: [],
      },
    ],
    talk: null,
    detail: NO_DETAIL,
    ...over,
  }
}

const machines = (...remotes: Machine[]): Machines => ({ here: 'this Mac', remotes })

describe('where the + opens something', () => {
  it('offers this machine first, then every project on each server', () => {
    const rows = placesOffered(
      machines(machine('ipax')),
      { label: 'New agent on this Mac', note: 'app' },
      'New agent',
      'there:',
    )
    expect(rows.map((one) => one.id)).toEqual(['here', 'there:ipax hello', 'there:ipax tade'])
    expect(rows[0]).toMatchObject({ label: 'New agent on this Mac', note: 'app' })
    expect(rows[0]?.off).toBeUndefined()
    // What a project there is called there is what its row says.
    expect(rows[2]).toMatchObject({ label: 'New agent on ipax', note: 'Tade itself' })
    expect(rows[1]?.divider).toBe(true)
    expect(rows[2]?.divider).toBe(false)
  })

  it('lists a machine that is down, or has nothing open, greyed with why', () => {
    const rows = placesOffered(
      machines(
        machine('vps', { link: 'down', said: 'ssh: connect to host vps: Connection refused' }),
        machine('lab', { link: 'down' }),
        machine('box', { projects: [] }),
        machine('new', { projects: [], heard: false, link: 'linking' }),
      ),
      { label: 'here' },
      'New agent',
      'there:',
    )
    expect(rows.slice(1).map((one) => [one.label, one.off])).toEqual([
      ['New agent on vps', 'ssh: connect to host vps: Connection refused'],
      ['New agent on lab', 'lab is not linked right now'],
      ['New agent on box', 'no project is open there'],
      ['New agent on new', 'new is not linked right now'],
    ])
  })
})
