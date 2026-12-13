import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Server } from '@tade/server'
import { Command } from 'commander'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { grantLines, registerServerGovern } from '../src/commands/server-govern.ts'

// `tade server grant`, `grants`, `open`, `channel`, `audit`, `export`, `erase`
// and `retention`, run in this worker against a real server listening on its
// real socket, where `server-govern.test.ts` runs the binary through one
// team's day. What is held here is each answer said back as a person reads it
// and as a script does (`--json`), the narrowing the audit takes, and every
// refusal with the exit a script reads.

const running: Server[] = []
afterEach(async () => {
  for (const one of running.splice(0)) await one.close().catch(() => {})
})

/** A team's server, Bea a member of it, listening on its socket. */
async function team(): Promise<{ home: string; server: Server }> {
  const home = tmp('tade-server-govern-here-')
  writeFileSync(
    join(home, 'people.yaml'),
    'users:\n  - id: u_1\n    role: owner\n  - id: u_2\n    role: member\n    name: Bea\n',
  )
  const server = await Server.open({
    home,
    socket: true,
    journal: { batch: { events: 64, ms: 1 } },
    trouble: () => {},
  })
  running.push(server)
  await server.team.setMode('u_1', 'team')
  return { home, server }
}

/** `tade server <args> --home <home>`, as `commands/server.ts` registers it: what it said, and its exit. */
async function tade(home: string, args: string[]) {
  const out: string[] = []
  const err: string[] = []
  let code = 0
  const program = new Command().exitOverride()
  registerServerGovern(
    program.command('server'),
    { out: (line) => out.push(line), err: (line) => err.push(line) },
    (exit) => {
      code = exit
    },
  )
  await program.parseAsync(['node', 'tade', 'server', ...args, '--home', home])
  return { code, out: out.join('\n'), err: err.join('\n'), lines: out }
}

describe('grants, against a running team’s server', () => {
  it('grants, says what a grant was, takes it away, and opens the project again', async () => {
    const { home } = await team()
    expect((await tade(home, ['grants'])).out).toBe(
      'Every project is everybody’s by their role: none is restricted.',
    )
    expect((await tade(home, ['grant', 'pay', 'u_2', 'read'])).out).toBe('u_2 may read in pay now.')
    expect((await tade(home, ['grant', 'pay', 'u_2', 'start'])).out).toBe(
      'u_2 may start in pay now (was read).',
    )
    expect(JSON.parse((await tade(home, ['grants', '--json'])).out)).toEqual({
      projects: { pay: { u_2: 'start' } },
    })
    expect((await tade(home, ['grant', 'pay', 'u_2', 'none'])).out).toBe(
      'u_2 has no grant on pay now (was start).',
    )
    expect((await tade(home, ['grants'])).out).toBe('pay: the owner, admins and nobody else')
    expect((await tade(home, ['open', 'pay'])).out).toBe('pay is everybody’s by their role again.')
    expect((await tade(home, ['open', 'pay'])).out).toBe('pay was not restricted.')
    expect(await tade(home, ['grant', 'pay', 'u_2', 'everything'])).toMatchObject({
      code: 2,
      out: '',
      err: 'a level is read, start or none',
    })
  })

  it('says which projects a channel starts work in, and refuses a channel named with none', async () => {
    const { home } = await team()
    expect(await tade(home, ['channel', 'slack:C0123'])).toMatchObject({
      code: 2,
      err: 'name the projects, or say --any',
    })
    expect((await tade(home, ['channel', 'slack:C0123', 'pay', 'ledger'])).out).toBe(
      'slack:C0123 starts work in pay, ledger and nowhere else.',
    )
    expect((await tade(home, ['grants'])).lines).toContain('slack:C0123 starts work in pay, ledger')
    expect((await tade(home, ['channel', 'slack:C0123', '--any'])).out).toBe(
      'slack:C0123 starts work in any project its speaker may.',
    )
  })
})

describe('the audit, against a running team’s server', () => {
  it('reads every privileged act, narrowed by whom, by where it starts and by how many', async () => {
    const { home } = await team()
    await tade(home, ['grant', 'pay', 'u_2', 'read'])
    await tade(home, ['channel', 'slack:C0123', 'pay'])
    const all = await tade(home, ['audit'])
    expect(all.code).toBe(0)
    expect(all.out).toMatch(/#\d+ {2}u_1 → u_2 {2}u_2 on pay: none → read/)
    expect(all.out).toContain('channel slack:C0123 starts work in pay')

    const json = (await tade(home, ['audit', '--json'])).lines.map((line) => JSON.parse(line))
    expect(json.length).toBe(all.lines.length)
    const seqs = json.map((one: { seq: number }) => one.seq)
    expect((await tade(home, ['audit', '--limit', '1'])).lines).toHaveLength(1)
    const after = (await tade(home, ['audit', '--after', String(seqs[0]), '--json'])).lines.map(
      (line) => JSON.parse(line).seq,
    )
    expect(after).toEqual(seqs.slice(1))
    const bea = (await tade(home, ['audit', '--user', 'u_2'])).lines
    expect(bea.length).toBeGreaterThan(0)
    expect(bea.every((line) => line.includes('u_2'))).toBe(true)
    expect((await tade(home, ['audit', '--after', String(Math.max(...seqs))])).out).toBe(
      'Nothing in the audit there.',
    )
  })

  it('walks the journal’s chain again and says every segment holds', async () => {
    const { home } = await team()
    expect((await tade(home, ['audit', '--verify'])).out).toMatch(
      /^All \d+ segments walk to the chain they say\.$/,
    )
    const json = JSON.parse((await tade(home, ['audit', '--verify', '--json'])).out)
    expect(json).toMatchObject({ wrong: [] })
    expect(json.segments).toBeGreaterThan(0)
  })
})

describe('export, erasure and retention, against a running team’s server', () => {
  it('writes out a person, erases them only once taken off and only on --yes, and lets go of nothing young', async () => {
    const { home, server } = await team()
    const to = join(tmp('tade-govern-export-'), 'bea')
    const exported = await tade(home, ['export', 'u_2', '--to', to])
    expect(exported.out).toMatch(
      new RegExp(`^u_2’s \\d+ journal lines and 2 files are in ${to}\\.$`),
    )
    expect(readdirSync(to).sort()).toEqual(['journal.jsonl', 'person.json'])

    expect(await tade(home, ['erase', 'u_2'])).toMatchObject({
      code: 2,
      out: '',
      err: 'erasing u_2 cannot be undone: `tade server export u_2 --to <dir>` first if anything should be kept, then say --yes',
    })
    const early = await tade(home, ['erase', 'u_2', '--yes'])
    expect(early.code).toBe(1)
    expect(early.err).toContain('take them off first')

    await server.team.disable('u_1', 'u_2')
    const erased = await tade(home, ['erase', 'u_2', '--yes'])
    expect(erased.code).toBe(0)
    expect(erased.lines).toEqual([
      expect.stringMatching(
        /^u_2 is erased: \d+ journal lines and \d+ messages blanked, \d+ devices revoked, their folder and entry gone\.$/,
      ),
      'The journal began a new epoch, so every copy of it starts its streams again.',
    ])
    expect((await tade(home, ['retention'])).out).toBe(
      'Nothing has outlived transcripts.keep_days.',
    )
  })

  it('says, with exit 1, that no server is listening', async () => {
    const none = await tade(tmp('tade-server-none-'), ['grants'])
    expect(none.code).toBe(1)
    expect(none.err).toMatch(/^no server is listening at .*: `tade server run` starts one$/)
  })
})

describe('the grants, as `tade server grants` says them', () => {
  it('says a personal server waits for a team, and a channel that starts work nowhere', () => {
    expect(
      grantLines({
        mode: 'personal',
        grants: { projects: { pay: { u_2: 'read', u_3: 'start' } }, channels: { 'slack:C9': [] } },
      }),
    ).toEqual([
      'This server is personal: its owner reaches every project, and grants wait for a team.',
      'pay: the owner, admins, u_2 read, u_3 start',
      'slack:C9 starts work in no project',
    ])
  })
})
