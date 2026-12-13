import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Server } from '@tade/server'
import { Command } from 'commander'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { peopleLines, registerServerPeople } from '../src/commands/server-people.ts'

// `tade server people …` and `tade server mode …`, run in this worker against
// a real server listening on its real socket in a home of its own, where
// `server-people.test.ts` runs the binary. What is held here is every answer
// the server gives said back as a person reads it — a role changed or kept,
// somebody taken off and put back, an account unlinked, the mode switched with
// who came back and who went off — and a server that is not running said in
// its words with the exit a script reads.

const running: Server[] = []
afterEach(async () => {
  for (const one of running.splice(0)) await one.close().catch(() => {})
})

/** A server over a home whose people.yaml says who uses it, listening on its socket. */
async function serving(people: string): Promise<string> {
  const home = tmp('tade-server-people-here-')
  writeFileSync(join(home, 'people.yaml'), people)
  const server = await Server.open({
    home,
    socket: true,
    journal: { batch: { events: 64, ms: 1 } },
    trouble: () => {},
  })
  running.push(server)
  return home
}

/** `tade server <args> --home <home>`, as `commands/server.ts` registers it: what it said, and its exit. */
async function tade(home: string, args: string[]) {
  const out: string[] = []
  const err: string[] = []
  let code = 0
  const program = new Command().exitOverride()
  const server = program.command('server')
  const people = server.command('people')
  registerServerPeople(
    server,
    people,
    { out: (line) => out.push(line), err: (line) => err.push(line) },
    (exit) => {
      code = exit
    },
  )
  await program.parseAsync(['node', 'tade', 'server', ...args, '--home', home])
  return { code, out: out.join('\n'), err: err.join('\n') }
}

const TEAM = [
  'users:',
  '  - id: u_1',
  '    role: owner',
  '  - id: u_2',
  '    role: member',
  '    name: Bea',
  '    email: bea@example.test',
  '    linked: ["slack:T0123:U0456"]',
  '',
].join('\n')

describe('tade server people, against a running server', () => {
  it('changes a role once, says a role it already had, and refuses one that is not a role', async () => {
    const home = await serving(TEAM)
    expect((await tade(home, ['mode', 'team'])).code).toBe(0)
    const made = await tade(home, ['people', 'role', 'u_2', 'admin'])
    expect(made).toMatchObject({ code: 0, out: 'u_2 is a admin now, not a member.' })
    expect((await tade(home, ['people', 'role', 'u_2', 'admin'])).out).toBe(
      'u_2 was a admin already.',
    )
    expect(await tade(home, ['people', 'role', 'u_2', 'boss'])).toMatchObject({
      code: 2,
      out: '',
      err: 'a role is admin, member or viewer',
    })
  })

  it('takes somebody off and puts them back, and lists them as they stand each time', async () => {
    const home = await serving(TEAM)
    await tade(home, ['mode', 'team'])
    expect((await tade(home, ['people', 'list'])).out).toBe(
      [
        'This server is a team’s.',
        'u_1  owner',
        'u_2  member  Bea <bea@example.test>; slack:T0123:U0456',
      ].join('\n'),
    )
    expect((await tade(home, ['people', 'disable', 'u_2'])).out).toBe(
      'u_2 is off the server: nothing they say runs, and what they did is kept.',
    )
    expect((await tade(home, ['people', 'list'])).out).toContain(
      'u_2  member  Bea <bea@example.test>; slack:T0123:U0456 — taken off by u_1',
    )
    expect((await tade(home, ['people', 'enable', 'u_2'])).out).toBe('u_2 is back on the server.')
    const listed = JSON.parse((await tade(home, ['people', 'list', '--json'])).out)
    expect(listed.mode).toBe('team')
    expect(listed.users.find((one: { id: string }) => one.id === 'u_2')).toMatchObject({
      id: 'u_2',
      role: 'member',
      active: true,
    })
    expect(listed.invites).toEqual([])
  })

  it('unlinks an account so that what it says is nobody’s', async () => {
    const home = await serving(TEAM)
    expect(await tade(home, ['people', 'unlink', 'u_2', 'slack', 'T0123:U0456'])).toMatchObject({
      code: 0,
      out: 'slack T0123:U0456 is nobody’s on this server now.',
    })
    expect((await tade(home, ['people', 'list'])).out).not.toContain('slack:T0123:U0456')
  })

  it('invites somebody, and withdraws the invitation before it is taken up', async () => {
    const home = await serving(TEAM)
    await tade(home, ['mode', 'team'])
    const invited = await tade(home, [
      'people',
      'invite',
      'member',
      '--name',
      'Cal',
      '--email',
      'cal@example.test',
    ])
    expect(invited.code).toBe(0)
    const id = /withdraw (i_[0-9a-f]{8})/.exec(invited.out)?.[1] as string
    expect(id).toBeDefined()
    expect((await tade(home, ['people', 'list'])).out).toMatch(
      new RegExp(`${id} {2}invited as member \\(Cal\\) by u_1, until `),
    )
    expect((await tade(home, ['people', 'withdraw', id])).out).toBe(`${id} is withdrawn.`)
    expect((await tade(home, ['people', 'list'])).out).not.toContain(id)
    expect(await tade(home, ['people', 'invite', 'owner'])).toMatchObject({
      code: 2,
      err: 'a role is admin, member or viewer',
    })
  })

  it('says who went off going personal and who came back going to team again, and a mode it was already', async () => {
    const home = await serving(TEAM)
    expect((await tade(home, ['mode', 'personal'])).out).toBe('This server was personal already.')
    expect((await tade(home, ['mode', 'team'])).out).toBe(
      [
        'This server is a team’s now: each user has their own orchestrator, and nobody runs on the owner’s subscription but the owner.',
        'Invite people with `tade server people invite member`.',
      ].join('\n'),
    )
    expect((await tade(home, ['mode', 'personal'])).out).toBe(
      [
        'This server is personal now: its owner is its one user.',
        'Off it, their records kept until it is a team’s again: u_2.',
      ].join('\n'),
    )
    expect((await tade(home, ['people', 'list'])).out).toContain(
      'u_2  member  Bea <bea@example.test>; slack:T0123:U0456 — off while the server is personal',
    )
    expect((await tade(home, ['mode', 'team'])).out).toContain('Back on it: u_2.')
    expect(await tade(home, ['mode', 'shared'])).toMatchObject({
      code: 2,
      err: 'a mode is personal or team',
    })
  })

  it('says, with exit 1, what the server refused and that a server is not running', async () => {
    const home = await serving(TEAM)
    expect(await tade(home, ['people', 'disable', 'u_9'])).toMatchObject({
      code: 1,
      out: '',
      err: expect.stringContaining('u_9'),
    })
    const nowhere = tmp('tade-server-none-')
    const none = await tade(nowhere, ['people', 'list'])
    expect(none.code).toBe(1)
    expect(none.err).toMatch(/^no server is listening at .*: `tade server run` starts one$/)
  })
})

describe('the people, one line each', () => {
  it('says who is not using a personal server, and an invitation with no name', () => {
    expect(
      peopleLines({
        mode: 'personal',
        users: [
          { id: 'u_1', role: 'owner', linked: [], active: true },
          { id: 'u_3', role: 'viewer', email: 'dee@example.test', linked: [], active: false },
        ],
        invites: [{ id: 'i_0000abcd', role: 'viewer', by: 'u_1', until: '2026-12-21' }],
      }),
    ).toEqual([
      'This server is personal.',
      'u_1  owner',
      'u_3  viewer  <dee@example.test> — not using it while the server is personal',
      'i_0000abcd  invited as viewer by u_1, until 2026-12-21',
    ])
  })
})
