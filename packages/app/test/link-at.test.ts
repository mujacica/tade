import { describe, expect, it } from 'vitest'
import { linkAtOf, linkHere, linkThere, pickAtOf, shareAtOf } from '../src/link-at.ts'
import { searchKey, searchPanel } from '../src/panels/search/state.ts'
import { LINK_CHOICE, type SearchEntry } from '../src/search.ts'

// Where a link handed out by the window goes (roam P1), and ctrl+l in Search.

describe('where a link handed out here goes', () => {
  const task = { kind: 'task', task: 'tade/fix' } as const
  const servers = [
    { name: 'old', device: 'dev_0' },
    { name: 'ipax', url: 'https://tade.example.com', device: 'dev_1' },
  ]

  it('is the linked Server’s address, this machine named as its tile there', () => {
    const at = linkAtOf(servers, 'http://localhost:7777')
    expect(at).toEqual({ base: 'https://tade.example.com', machine: 'dev_1', server: 'ipax' })
    expect(linkHere(at, task)).toBe('https://tade.example.com/t/tade/fix?m=dev_1')
  })

  it('is this machine’s away view where no Server is linked, and nothing where that is off', () => {
    const at = linkAtOf([], 'https://studio.tail.ts.net')
    expect(linkHere(at, task)).toBe('https://studio.tail.ts.net/t/tade/fix')
    expect(linkAtOf([], null)).toBeNull()
    expect(linkHere(null, task)).toBeNull()
  })

  it('is, for a share, the first linked Server that keeps this machine’s shares and is up now', () => {
    expect(shareAtOf(servers)).toBeNull()
    const keeping = [
      { name: 'down', url: 'https://down.example.com', keepsShares: true, link: 'down' },
      { name: 'older', url: 'https://older.example.com', keepsShares: false, link: 'live' },
      { name: 'ipax', url: 'https://tade.example.com/desk', keepsShares: true, link: 'live' },
    ]
    expect(shareAtOf(keeping)).toBe('https://tade.example.com')
    expect(shareAtOf(keeping.slice(0, 2))).toBeNull()
  })

  it('hands a share to the people of that same Server alone, where its welcome said `picks`', () => {
    const ipax = { name: 'ipax', url: 'https://tade.example.com', keepsShares: true, link: 'live' }
    expect(pickAtOf([{ ...ipax, takesPicks: true }])).toBe('ipax')
    // An older Server keeps the shares and hands them to nobody: the link alone.
    expect(pickAtOf([ipax])).toBeNull()
    // Never a second Server's people for a link that opens at the first.
    expect(pickAtOf([ipax, { ...ipax, name: 'other', takesPicks: true }])).toBeNull()
    expect(pickAtOf([{ ...ipax, takesPicks: true, link: 'down' }])).toBeNull()
  })

  it('is a Server’s own address for its own work, with no machine named', () => {
    expect(linkThere(servers, 'ipax', task)).toBe('https://tade.example.com/t/tade/fix')
    expect(linkThere(servers, 'old', task)).toBeNull()
  })
})

describe('ctrl+l in Search', () => {
  const agent: SearchEntry = {
    id: 'task:tade/fix',
    kind: 'agent',
    label: 'fix',
    mark: '●',
    address: { of: { kind: 'task', task: 'tade/fix' } },
  }
  const action: SearchEntry = { id: 'run:spend', kind: 'action', label: 'Spend', mark: '›' }

  it('asks for the chosen result’s link, and leaves search open', () => {
    const panel = searchPanel('fix')
    expect(searchKey(panel, 'ctrl+l', '', [agent])).toEqual({
      panel,
      submit: true,
      choice: `${LINK_CHOICE}task:tade/fix`,
    })
  })

  it('does nothing on a result with no address', () => {
    const panel = searchPanel('spend')
    expect(searchKey(panel, 'ctrl+l', '', [action])).toMatchObject({ panel })
    expect(searchKey(panel, 'ctrl+l', '', [action])).not.toHaveProperty('submit', true)
  })
})
