import { describe, expect, it } from 'vitest'
import {
  accountsOf,
  deviceLine,
  filtersOf,
  initialsOf,
  personLine,
  reachLine,
  reachPressed,
  roleNote,
  seatLine,
  shown,
} from '../src/desk/people.js'

// People and You's words (`desk/people.js`), out of what the server answered.
// Which roles a press may set, and why not, is the server's (`desk-people.ts`,
// held in `desk-people.test.ts`); the page only says it.

const mia = {
  id: 'u_2',
  role: 'member',
  name: 'Mia Kovač',
  linked: ['linear:mia', 'github:mia-k'],
  active: true,
  devices: [{ revoked: false }, { revoked: true }, { revoked: false }],
  tade: { running: true, again: null },
  roles: [
    { role: 'viewer', refused: null },
    { role: 'member', refused: null },
    { role: 'admin', refused: 'only the owner makes an admin' },
  ],
}
const sara = {
  ...mia,
  id: 'u_3',
  role: 'viewer',
  name: null,
  linked: [],
  devices: [],
  active: false,
  roles: [],
}

describe('a person on People', () => {
  it('is a line of what is linked, their devices still linked, and their Tade', () => {
    expect(personLine(mia)).toBe('Linear, GitHub · 2 devices · Tade running')
    expect(personLine({ ...mia, tade: { running: false, again: null } })).toContain(
      'Tade not running',
    )
    // Somebody taken off has no Tade to speak of.
    expect(personLine(sara)).toBe('nothing linked · 0 devices')
  })

  it('has a tile of their initials, or their id’s', () => {
    expect(initialsOf(mia)).toBe('MK')
    expect(initialsOf({ id: 'u_3', name: null })).toBe('U3')
    expect(initialsOf({ id: 'u_4', name: 'Jon' })).toBe('JO')
  })

  it('lists each platform linked, then the ones that could be', () => {
    expect(accountsOf(['slack:T1:U2'])).toEqual([
      { platform: 'Slack', identity: 'slack:T1:U2', account: 'T1:U2' },
      { platform: 'Linear', identity: null, account: null },
      { platform: 'GitHub', identity: null, account: null },
    ])
  })

  it('says the server’s refusal beside the role segment, never one of its own', () => {
    expect(roleNote(mia)).toBe('only the owner makes an admin')
    expect(roleNote({ ...mia, roles: mia.roles.map((one) => ({ ...one, refused: null })) })).toBe(
      null,
    )
    // The role they have is no refusal to speak of.
    expect(
      roleNote({
        ...mia,
        role: 'admin',
        roles: [
          { role: 'viewer', refused: 'only the owner changes an admin' },
          { role: 'member', refused: 'only the owner changes an admin' },
          { role: 'admin', refused: 'only the owner changes an admin' },
        ],
      }),
    ).toBe('only the owner changes an admin')
  })

  it('filters by role and by what is typed, a filter holding nobody left out', () => {
    const users = [mia, sara, { ...mia, id: 'u_1', role: 'owner', name: 'Amir' }]
    expect(filtersOf(users).map((one) => `${one.key} ${one.n}`)).toEqual([
      'all 3',
      'member 1',
      'off 1',
    ])
    expect(users.filter((one) => shown(one, 'off', '')).map((one) => one.id)).toEqual(['u_3'])
    expect(users.filter((one) => shown(one, 'all', 'github')).map((one) => one.id)).toEqual([
      'u_2',
      'u_1',
    ])
    expect(users.filter((one) => shown(one, 'member', 'amir'))).toEqual([])
  })
})

describe('a seat, a device and a reach', () => {
  it('says what is kept by name and whose, or why nothing could be read', () => {
    expect(
      seatLine({
        kept: ['Claude subscription'],
        said: 'their own, used only for work they ask for',
        unread: null,
      }),
    ).toBe('Claude subscription · their own, used only for work they ask for')
    expect(seatLine({ kept: [], said: 'none of their own', unread: null })).toBe(
      'none of their own',
    )
    expect(seatLine({ kept: [], said: '', unread: 'no node here' })).toBe('no node here')
  })

  it('says when a device was linked and last logged in, or that it is revoked', () => {
    expect(
      deviceLine({
        kind: 'browser',
        linked: '2026-12-02T10:00:00.000Z',
        revoked: false,
        login: '2026-12-16T08:00:00.000Z',
      }),
    ).toBe('browser · linked 2026-12-02 · logged in 2026-12-16')
    expect(
      deviceLine({ kind: 'local', linked: '2026-12-09T10:00:00.000Z', revoked: true, login: null }),
    ).toBe('local · revoked')
  })

  it('says how far somebody reaches into a project and what decided it', () => {
    const open = {
      project: 'vrolta',
      restricted: false,
      granted: null,
      reaches: 'start',
      locked: null,
    } as const
    expect(reachLine(open)).toEqual({
      mark: '✓',
      said: 'Start and steer your own work in vrolta',
      by: 'role',
    })
    expect(reachPressed(open)).toBeNull()
    const named = {
      ...open,
      project: 'tade',
      restricted: true,
      granted: 'read',
      reaches: 'read',
    } as const
    expect(reachLine(named)).toEqual({ mark: '✓', said: 'Read tade', by: 'grant · read' })
    expect(reachPressed(named)).toBe('read')
    const out = { ...open, project: 'zz', restricted: true, reaches: null } as const
    expect(reachLine(out).mark).toBe('–')
    expect(reachLine(out).by).toBe('grants')
    expect(reachPressed(out)).toBe('none')
    expect(reachPressed({ ...open, locked: 'an admin reaches every project, by role' })).toBeNull()
  })
})
