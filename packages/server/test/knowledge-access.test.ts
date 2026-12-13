import type { Rights } from '@tade/forges-core'
import { expect, it } from 'vitest'
import type { People } from '../src/home.ts'
import { readableFor, rightsKept } from '../src/knowledge-access.ts'

// What a user of a team's server may read of its knowledge (design §13.1):
// the forge's word about their linked account, narrowed by their grants —
// asked of a table here, never of GitHub.

const PEOPLE: People = {
  users: [
    { id: 'u_1', role: 'owner' },
    { id: 'u_2', role: 'member', linked: ['github:bea'] },
    { id: 'u_3', role: 'member' },
    { id: 'u_4', role: 'member', linked: ['github:cy'], disabled: { by: 'u_1', at: 'x' } },
  ],
  grants: { projects: { ledger: { u_3: 'start' } } },
}

const TABLE: Record<string, Rights['kind'] | 'read' | 'write' | 'none'> = {
  'acme/payments:bea': 'write',
  'acme/ledger:bea': 'read',
  'acme/secret:bea': 'none',
  'acme/odd:bea': 'cannot tell',
}
let asked = 0
const rights = async (repo: string, login: string): Promise<Rights> => {
  asked++
  const said = TABLE[`${repo}:${login}`] ?? 'none'
  return said === 'cannot tell'
    ? { kind: 'cannot tell', said: 'no answer' }
    : { kind: 'known', can: said as 'read' | 'write' | 'none' }
}
const REPOS = [
  { repo: 'acme/payments', projects: ['pay'] },
  { repo: 'acme/ledger', projects: ['ledger'] },
  { repo: 'acme/secret', projects: [] },
  { repo: 'acme/odd', projects: [] },
]

it('reads what a member’s GitHub account may read, narrowed by their grants', async () => {
  const bea = await readableFor({
    people: PEOPLE,
    mode: 'team',
    owner: 'u_1',
    user: 'u_2',
    repos: REPOS,
    rights,
  })
  expect(bea).not.toBeNull()
  expect(bea!.repo('acme/payments')).toBe(true)
  expect(bea!.repo('ACME/Payments')).toBe(true)
  // Ledger is restricted to u_3, so its repository is not Bea's, whatever GitHub says.
  expect(bea!.repo('acme/ledger')).toBe(false)
  expect(bea!.project('ledger')).toBe(false)
  expect(bea!.project('pay')).toBe(true)
  expect(bea!.repo('acme/secret')).toBe(false)
  // A forge that could not say is not a yes.
  expect(bea!.repo('acme/odd')).toBe(false)
  expect(bea!.documents?.('notion')).toBe(true)
  // No GitHub account linked reads no repository, and its grants still reach its projects' notes.
  const cy = await readableFor({
    people: PEOPLE,
    mode: 'team',
    owner: 'u_1',
    user: 'u_3',
    repos: REPOS,
    rights,
  })
  expect(cy!.repo('acme/ledger')).toBe(false)
  expect(cy!.project('ledger')).toBe(true)
  // Somebody taken off reads nothing.
  const off = await readableFor({
    people: PEOPLE,
    mode: 'team',
    owner: 'u_1',
    user: 'u_4',
    repos: REPOS,
    rights,
  })
  expect(off!.project('pay')).toBe(false)
  expect(off!.documents?.('notion')).toBe(false)
})

it('asks nothing for the owner or a personal server, which read everything', async () => {
  asked = 0
  expect(
    await readableFor({
      people: PEOPLE,
      mode: 'team',
      owner: 'u_1',
      user: 'u_1',
      repos: REPOS,
      rights,
    }),
  ).toBeNull()
  expect(
    await readableFor({
      people: PEOPLE,
      mode: 'personal',
      owner: 'u_1',
      user: 'u_1',
      repos: REPOS,
      rights,
    }),
  ).toBeNull()
  expect(asked).toBe(0)
})

it('keeps a forge’s answer a while, and never a cannot tell', async () => {
  let now = 0
  asked = 0
  const kept = rightsKept(rights, 1_000, () => now)
  await kept('acme/payments', 'bea')
  await kept('acme/payments', 'BEA')
  expect(asked).toBe(1)
  await kept('acme/odd', 'bea')
  await kept('acme/odd', 'bea')
  expect(asked).toBe(3)
  now = 1_001
  await kept('acme/payments', 'bea')
  expect(asked).toBe(4)
})
