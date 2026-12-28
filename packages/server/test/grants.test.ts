import type { Rights } from '@tade/forges-core'
import { describe, expect, it } from 'vitest'
import {
  actRefusal,
  levelIn,
  openProject,
  setChannel,
  setGrant,
  startRefusal,
  steerRefusal,
  withoutUser,
} from '../src/grants.ts'
import type { People } from '../src/home.ts'
import { decideStart, githubLogins } from '../src/start-gate.ts'

// Grants and the start gate (design §7.1, §7.2): pure over people.yaml, and
// the forge asked about the person — here a scripted one, never a real GitHub.

const PEOPLE: People = {
  users: [
    { id: 'u_1', role: 'owner' },
    { id: 'u_2', role: 'admin' },
    { id: 'u_3', role: 'member', linked: ['github:bea', 'slack:T1:U3'] },
    { id: 'u_4', role: 'viewer' },
    { id: 'u_5', role: 'member', disabled: { by: 'u_1', at: '2026-12-01T00:00:00Z' } },
    { id: 'u_6', role: 'member' },
  ],
}

describe('grants', () => {
  it('reads a project nobody restricted as everybody’s by their role', () => {
    expect(levelIn(PEOPLE, 'team', 'u_3', 'pay')).toBe('start')
    expect(levelIn(PEOPLE, 'team', 'u_4', 'pay')).toBe('read')
    expect(levelIn(PEOPLE, 'team', 'u_5', 'pay')).toBeNull()
    // Personal mode is the owner alone, who reaches everything.
    expect(levelIn(PEOPLE, 'personal', 'u_1', 'pay')).toBe('start')
    expect(levelIn(PEOPLE, 'personal', 'u_3', 'pay')).toBeNull()
  })

  it('restricts a project to whom it names, never past their role', () => {
    let people = setGrant(PEOPLE, 'team', 'u_2', 'pay', 'u_3', 'start').people
    people = setGrant(people, 'team', 'u_2', 'pay', 'u_4', 'start').people
    expect(levelIn(people, 'team', 'u_3', 'pay')).toBe('start')
    // A viewer granted start still reads: a grant narrows a role and never widens it.
    expect(levelIn(people, 'team', 'u_4', 'pay')).toBe('read')
    expect(levelIn(people, 'team', 'u_6', 'pay')).toBeNull()
    expect(levelIn(people, 'team', 'u_2', 'pay')).toBe('start')
    expect(levelIn(people, 'team', 'u_6', 'ledger')).toBe('start')
    expect(startRefusal(people, 'team', 'u_6', 'pay')).toMatch(/no grant on pay/)
    // Opened again, it is everybody's by role.
    const open = openProject(people, 'team', 'u_1', 'pay')
    expect(open.was).toBe(true)
    expect(levelIn(open.people, 'team', 'u_6', 'pay')).toBe('start')
    // Erasing somebody takes them out of every grant.
    expect(withoutUser(people, 'u_3').grants?.projects?.pay).toEqual({ u_4: 'start' })
  })

  it('is changed by who may manage people, in a team, and never about the owner or an admin', () => {
    expect(() => setGrant(PEOPLE, 'team', 'u_3', 'pay', 'u_6', 'read')).toThrow(
      /may not change grants/,
    )
    expect(() => setGrant(PEOPLE, 'personal', 'u_1', 'pay', 'u_6', 'read')).toThrow(/personal/)
    expect(() => setGrant(PEOPLE, 'team', 'u_1', 'pay', 'u_2', 'read')).toThrow(/an admin/)
    expect(() => setGrant(PEOPLE, 'team', 'u_1', '../x', 'u_6', 'read')).toThrow(/project's name/)
  })

  it('starts work from a channel only in the projects it names', () => {
    const people = setChannel(PEOPLE, 'team', 'u_2', 'slack:C9', ['ledger'])
    expect(startRefusal(people, 'team', 'u_3', 'pay', 'slack:C9')).toMatch(/starts work in ledger/)
    expect(startRefusal(people, 'team', 'u_3', 'ledger', 'slack:C9')).toBeNull()
    expect(startRefusal(people, 'team', 'u_3', 'pay', 'slack:C1')).toBeNull()
    expect(setChannel(people, 'team', 'u_2', 'slack:C9', null).grants?.channels).toEqual({})
  })

  it('lets a device act for an active user whose role starts work, and steer only their own task', () => {
    expect(actRefusal(PEOPLE, 'team', 'u_4', null)).toMatch(/viewer only reads/)
    expect(actRefusal(PEOPLE, 'team', 'u_5', 'pay/x')).toMatch(/does not use this server now/)
    expect(actRefusal(PEOPLE, 'team', 'u_3', 'pay/x')).toBeNull()
    expect(steerRefusal(PEOPLE, 'team', 'u_1', 'u_3', { id: 'pay/x', for: 'u_6' })).toMatch(
      /u_6's, so only they steer/,
    )
    expect(steerRefusal(PEOPLE, 'team', 'u_1', 'u_3', { id: 'pay/x', for: 'u_3' })).toBeNull()
    expect(steerRefusal(PEOPLE, 'team', 'u_1', 'u_1', { id: 'pay/x' })).toBeNull()
  })
})

describe('the start gate', () => {
  // What the forge says of each person, as the scripted forge's own table does.
  const TABLE: Record<string, 'write' | 'read' | 'cannot tell'> = {
    'acme/pay:bea': 'write',
    'acme/ledger:bea': 'read',
    'acme/odd:bea': 'cannot tell',
  }
  const forge = {
    rights: async (name: string, login: string): Promise<Rights> => {
      const said = TABLE[`${name}:${login}`] ?? 'none'
      return said === 'cannot tell'
        ? { kind: 'cannot tell', said: `the table does not answer for ${login} on ${name}` }
        : { kind: 'known', can: said }
    },
  }
  const repo = (name: string) => async () => ({
    name,
    rights: (login: string) => forge.rights(name, login),
  })
  const base = {
    people: PEOPLE,
    mode: 'team' as const,
    owner: 'u_1',
    channel: null,
  }

  it('asks a member’s linked GitHub account for write access, and writes what it found', async () => {
    expect(githubLogins(PEOPLE, 'u_3')).toEqual(['bea'])
    const ok = await decideStart({ ...base, user: 'u_3', task: 'pay/fix', repo: repo('acme/pay') })
    expect(ok.refused).toBeNull()
    expect(ok.line).toMatchObject({
      type: 'access_checked',
      for: 'u_3',
      detail: { asked: 'write', repo: 'acme/pay', login: 'bea', can: 'write', started: true },
    })
    const read = await decideStart({
      ...base,
      user: 'u_3',
      task: 'pay/fix',
      repo: repo('acme/ledger'),
    })
    expect(read.refused).toMatch(/may not write to acme\/ledger \(bea may only read\)/)
    expect(read.line?.detail).toMatchObject({ started: false })
    // A forge that could not say is a refusal, never a pass.
    const odd = await decideStart({ ...base, user: 'u_3', task: 'pay/fix', repo: repo('acme/odd') })
    expect(odd.refused).toMatch(/does not answer for bea/)
  })

  it('refuses a member with no GitHub account linked, and one whose repository could not be placed', async () => {
    const none = await decideStart({
      ...base,
      user: 'u_6',
      task: 'pay/fix',
      repo: repo('acme/pay'),
    })
    expect(none.refused).toMatch(/no GitHub account linked/)
    // A sign-in answers it: the server turns this into a Connect GitHub button.
    expect(none.needs).toBe('github')
    expect(none.line?.detail).toMatchObject({ needs: 'github', started: false })
    const lost = await decideStart({
      ...base,
      user: 'u_3',
      task: 'pay/fix',
      repo: async () => ({ problem: 'no forge serves it' }),
    })
    expect(lost.refused).toMatch(/could not be asked \(no forge serves it\)/)
  })

  it('asks the forge nothing for the owner, an answer, or a personal server', async () => {
    const never = async () => {
      throw new Error('the forge was asked')
    }
    expect(
      (await decideStart({ ...base, user: 'u_1', task: 'pay/fix', repo: never })).refused,
    ).toBeNull()
    expect(
      (await decideStart({ ...base, user: 'u_3', task: 'pay/q', kind: 'answer', repo: never }))
        .refused,
    ).toBeNull()
    const personal = await decideStart({
      ...base,
      mode: 'personal',
      user: 'u_1',
      task: 'pay/fix',
      repo: never,
    })
    expect(personal).toEqual({ refused: null, line: null })
    // A viewer is refused on its grant, before any forge.
    const viewer = await decideStart({ ...base, user: 'u_4', task: 'pay/fix', repo: never })
    expect(viewer.refused).toMatch(/viewer only reads/)
    expect(viewer.line?.detail).toMatchObject({ asked: 'grant', started: false })
  })
})
