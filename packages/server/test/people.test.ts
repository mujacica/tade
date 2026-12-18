import { describe, expect, it } from 'vitest'
import type { People } from '../src/home.ts'
import {
  acceptInvite,
  activeIn,
  disable,
  emailMatch,
  enable,
  INVITE_MS,
  invite,
  inviteOf,
  LINK_CODE_MS,
  LinkCodes,
  may,
  mayChange,
  nextUserId,
  setRole,
  teamRefusals,
  toPersonal,
  toTeam,
  unlinkIdentity,
  whoIs,
  withdrawInvite,
} from '../src/people.ts'

// Who uses a Tade Server and what each may do (design §7.1, §7.2): the pure
// rules over `people.yaml`. Nobody becomes a user by saying so, the owner is
// nobody's to change, and personal mode is one user whatever the file holds.

const NOW = Date.parse('2026-12-13T10:00:00Z')

const team = (): People => ({
  users: [
    { id: 'u_1', role: 'owner', linked: ['slack:T1:U1'] },
    { id: 'u_2', role: 'admin', email: 'ada@example.test' },
    { id: 'u_3', role: 'member', linked: ['slack:T1:U3'], email: 'bea@example.test' },
    { id: 'u_4', role: 'viewer' },
  ],
})

describe('what each role may do', () => {
  it('is one table: owner everything, admin all but the mode, member reads and starts, viewer reads', () => {
    expect(may('owner', 'mode')).toBe(true)
    expect(may('admin', 'mode')).toBe(false)
    expect(may('admin', 'invite')).toBe(true)
    expect(may('admin', 'settings')).toBe(true)
    expect(may('member', 'start')).toBe(true)
    expect(may('member', 'invite')).toBe(false)
    expect(may('member', 'settings')).toBe(false)
    expect(may('viewer', 'read')).toBe(true)
    expect(may('viewer', 'start')).toBe(false)
  })
})

describe('who uses the server now', () => {
  it('is the owner alone in personal mode, and everybody not taken off in team mode', () => {
    const people = disable(team(), 'u_1', 'u_4', NOW)
    expect(activeIn(people, 'personal').map((one) => one.id)).toEqual(['u_1'])
    expect(activeIn(people, 'team').map((one) => one.id)).toEqual(['u_1', 'u_2', 'u_3'])
  })

  it('names a platform author by what is linked, and nobody while the mode says they do not use it', () => {
    expect(whoIs(team(), 'slack', 'T1:U3', 'team')).toBe('u_3')
    expect(whoIs(team(), 'slack', 'T1:U3', 'personal')).toBeNull()
    expect(whoIs(team(), 'slack', 'T1:U1', 'personal')).toBe('u_1')
    expect(whoIs(team(), 'linear', 'T1:U3', 'team')).toBeNull()
    expect(whoIs(disable(team(), 'u_1', 'u_3', NOW), 'slack', 'T1:U3', 'team')).toBeNull()
  })
})

describe('an invitation', () => {
  it('keeps a digest, never the secret, and is taken up once into a new user with its role', () => {
    const made = invite(
      team(),
      { by: 'u_2', role: 'member', name: 'Cy', email: 'CY@example.test' },
      NOW,
    )
    expect(JSON.stringify(made.people)).not.toContain(made.secret)
    expect(made.invite.until).toBe(new Date(NOW + INVITE_MS).toISOString())
    expect(made.invite.email).toBe('cy@example.test')
    expect(inviteOf(made.people, made.secret, NOW)?.id).toBe(made.invite.id)

    const taken = acceptInvite(made.people, 'team', made.secret, NOW + 1)
    expect(taken.user).toEqual({ id: 'u_5', role: 'member', name: 'Cy', email: 'cy@example.test' })
    expect(taken.people.invites).toEqual([])
    expect(() => acceptInvite(taken.people, 'team', made.secret, NOW + 2)).toThrow(
      /lapsed, was used/,
    )
  })

  it('is refused past its week, on a personal server, and by a guess', () => {
    const made = invite(team(), { by: 'u_1', role: 'viewer' }, NOW)
    expect(() => acceptInvite(made.people, 'team', made.secret, NOW + INVITE_MS)).toThrow(/lapsed/)
    expect(() => acceptInvite(made.people, 'personal', made.secret, NOW)).toThrow(/personal/)
    expect(() => acceptInvite(made.people, 'team', 'ti_guess', NOW)).toThrow(/lapsed/)
    expect(inviteOf(made.people, 42, NOW)).toBeNull()
  })

  it('is made by an admin or the owner only, and an admin only by the owner', () => {
    expect(() => invite(team(), { by: 'u_3', role: 'member' }, NOW)).toThrow(
      /member may not invite/,
    )
    expect(() => invite(team(), { by: 'u_2', role: 'admin' }, NOW)).toThrow(
      /only the owner invites an admin/,
    )
    expect(invite(team(), { by: 'u_1', role: 'admin' }, NOW).invite.role).toBe('admin')
    expect(() => invite(team(), { by: 'u_1', role: 'member', email: 'nope' }, NOW)).toThrow(
      /not an address/,
    )
  })

  it('is taken back by whoever may invite, and lapsed ones go as another is made', () => {
    const first = invite(team(), { by: 'u_1', role: 'member' }, NOW)
    const later = invite(first.people, { by: 'u_1', role: 'member' }, NOW + INVITE_MS + 1)
    expect(later.people.invites?.map((one) => one.id)).toEqual([later.invite.id])
    expect(() => withdrawInvite(later.people, 'u_3', later.invite.id)).toThrow(/may not/)
    expect(withdrawInvite(later.people, 'u_2', later.invite.id).invites).toEqual([])
  })

  it('never gives an id twice, even past somebody erased from the file', () => {
    expect(
      nextUserId({
        users: [
          { id: 'u_1', role: 'owner' },
          { id: 'u_7', role: 'member' },
        ],
      }),
    ).toBe('u_8')
  })
})

describe('roles and taking people off', () => {
  it('leaves the owner alone, an admin to the owner, and makes nobody owner', () => {
    expect(() => setRole(team(), 'u_2', 'u_1', 'member')).toThrow(/owner is nobody’s to change/)
    expect(() => setRole(team(), 'u_2', 'u_2', 'member')).toThrow(/only the owner changes an admin/)
    expect(() => setRole(team(), 'u_2', 'u_3', 'admin')).toThrow(/only the owner makes an admin/)
    expect(() => setRole(team(), 'u_1', 'u_3', 'owner')).toThrow(/one owner/)
    expect(() => setRole(team(), 'u_3', 'u_4', 'member')).toThrow(/member may not/)
    const changed = setRole(team(), 'u_2', 'u_4', 'member')
    expect(changed.from).toBe('viewer')
    expect(changed.people.users.find((one) => one.id === 'u_4')?.role).toBe('member')
  })

  it('takes somebody off by whom and when, and puts them back', () => {
    expect(() => disable(team(), 'u_3', 'u_3', NOW)).toThrow(/nobody takes themselves off/)
    const off = disable(team(), 'u_2', 'u_3', NOW)
    expect(off.users.find((one) => one.id === 'u_3')?.disabled).toEqual({
      by: 'u_2',
      at: new Date(NOW).toISOString(),
    })
    expect(
      enable(off, 'u_1', 'u_3').users.find((one) => one.id === 'u_3')?.disabled,
    ).toBeUndefined()
    // Somebody taken off asks nothing any more.
    expect(() =>
      invite(disable(team(), 'u_1', 'u_2', NOW), { by: 'u_2', role: 'member' }, NOW),
    ).toThrow(/does not use this server/)
  })

  it('unlinks an account by its own user, or whoever manages them', () => {
    expect(unlinkIdentity(team(), 'u_3', 'u_3', 'slack:T1:U3').users[2]?.linked).toEqual([])
    expect(() => unlinkIdentity(team(), 'u_4', 'u_3', 'slack:T1:U3')).toThrow(/viewer may not/)
    expect(() => unlinkIdentity(team(), 'u_3', 'u_3', 'slack:T1:U9')).toThrow(/not linked/)
  })
})

describe('switching mode', () => {
  it('to personal takes everybody but the owner off by the switch, and to team puts back only those', () => {
    const byAdmin = disable(team(), 'u_2', 'u_4', NOW)
    const withInvite = invite(byAdmin, { by: 'u_1', role: 'member' }, NOW).people
    const personal = toPersonal(withInvite, NOW)
    expect(personal.off).toEqual(['u_2', 'u_3'])
    expect(personal.people.invites).toEqual([])
    const back = toTeam(personal.people)
    expect(activeIn(back, 'team').map((one) => one.id)).toEqual(['u_1', 'u_2', 'u_3'])
    expect(back.users.find((one) => one.id === 'u_4')?.disabled?.by).toBe('u_2')
  })

  it('to team is refused in words while a node runs boxes with no walls', () => {
    expect(teamRefusals({ unbounded: [] })).toEqual([])
    expect(teamRefusals({ unbounded: ['ipax'] })[0]).toMatch(/ipax runs boxes with no walls/)
  })
})

describe('a verified address', () => {
  it('suggests the one user whose address it is, for an identity nobody has, and nothing else', () => {
    expect(emailMatch(team(), 'team', 'slack:T1:U8', 'BEA@example.test')).toBe('u_3')
    expect(emailMatch(team(), 'team', 'slack:T1:U3', 'bea@example.test')).toBeNull()
    expect(emailMatch(team(), 'personal', 'slack:T1:U8', 'bea@example.test')).toBeNull()
    expect(emailMatch(team(), 'team', 'slack:T1:U8', undefined)).toBeNull()
    expect(emailMatch(team(), 'team', 'slack:T1:U8', 'nobody@example.test')).toBeNull()
  })
})

describe('a link code', () => {
  it('is taken once, for the user it was minted for, until it lapses', () => {
    const codes = new LinkCodes()
    const { code } = codes.mint('u_3', NOW)
    expect(code).toMatch(/^[B-DF-HJ-NP-TV-XZ]{4}-[B-DF-HJ-NP-TV-XZ]{4}$/)
    expect(codes.take(code, NOW + 1)).toBe('u_3')
    expect(codes.take(code, NOW + 2)).toBeNull()
    const late = codes.mint('u_3', NOW).code
    expect(codes.take(late, NOW + LINK_CODE_MS)).toBeNull()
  })

  it('keeps three a person at most: a fourth lets the oldest go', () => {
    const codes = new LinkCodes()
    const first = codes.mint('u_3', NOW).code
    codes.mint('u_3', NOW)
    codes.mint('u_3', NOW)
    const fourth = codes.mint('u_3', NOW).code
    expect(codes.take(first, NOW)).toBeNull()
    expect(codes.take(fourth, NOW)).toBe('u_3')
  })
})

describe('whether somebody may change what is somebody else’s', () => {
  it('says why not in the words the rule throws, and nothing where they may', () => {
    expect(mayChange(team(), 'u_1', 'u_2')).toBeNull()
    expect(mayChange(team(), 'u_2', 'u_3')).toBeNull()
    expect(mayChange(team(), 'u_2', 'u_1')).toBe('the owner is nobody’s to change')
    expect(mayChange(team(), 'u_3', 'u_4')).toBe('a member may not change who uses the server')
    expect(
      mayChange({ users: [...team().users, { id: 'u_5', role: 'admin' }] }, 'u_2', 'u_5'),
    ).toBe('only the owner changes an admin')
    expect(mayChange(team(), 'u_1', 'u_9')).toBe('u_9 does not use this server')
  })
})
