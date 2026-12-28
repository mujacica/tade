import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TadeEvent } from '@tade/core/events'
import { until } from '@tade/integrations-core/conformance'
import { ScriptedIntegration } from '@tade/integrations-scripted'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { socketPath } from '../src/home.ts'
import { Server } from '../src/server.ts'
import { ask } from '../src/socket.ts'
import { journalFor } from '../src/user-journal.ts'

// A Tade Server's people, changed (design §7.1, §7.2): over the server's own
// socket as `tade server people` and `tade server mode` ask, each change
// written to `people.yaml` beside a journal line that names ids and roles and
// nothing personal; and on a platform, in team mode, where somebody nobody
// linked is told how to link and nothing runs, a link code said back links the
// platform's own author, and a verified address is offered to its user.

const open: Array<{ close(): Promise<unknown> }> = []
afterEach(async () => {
  for (const one of open.splice(0).reverse()) await one.close()
})

async function server(home = tmp('tade-team-')): Promise<Server> {
  const one = await Server.open({ home, socket: true, journal: { batch: { events: 64, ms: 1 } } })
  open.push(one)
  return one
}

const people = (s: Server, asked: Parameters<typeof ask>[1]) => ask(socketPath(s.home), asked)

const lines = (s: Server, type: TadeEvent['type']) => s.journal.read({ types: [type] })

describe('the people of a server, asked on its machine', () => {
  it('is personal until its owner says team, and invites nobody before', async () => {
    const s = await server()
    await expect(
      people(s, { op: 'people', ask: { do: 'invite', role: 'member' } }),
    ).rejects.toThrow(/this server is personal/)
    const switched = await people(s, { op: 'people', ask: { do: 'mode', mode: 'team' } })
    expect(switched).toMatchObject({ from: 'personal', to: 'team', off: [], back: [] })
    expect(s.identity.mode).toBe('team')
    expect(JSON.parse(readFileSync(join(s.home, 'server.json'), 'utf8')).mode).toBe('team')
    expect((await lines(s, 'mode_changed'))[0]).toMatchObject({
      actor: 'u_1',
      detail: { from: 'personal', to: 'team' },
    })
  })

  it('invites, takes an invitation up once, and writes nothing personal in the journal', async () => {
    const s = await server()
    await s.team.setMode('u_1', 'team')
    const made = await people(s, {
      op: 'people',
      ask: { do: 'invite', role: 'member', name: 'Bea Secret', email: 'bea@example.test' },
    })
    expect(made.secret).toMatch(/^ti_/)
    // No desk here (no listener), so no link — but the invitation holds.
    expect(made.url).toBeNull()
    expect(readFileSync(join(s.home, 'people.yaml'), 'utf8')).not.toContain(String(made.secret))
    const joined = await s.team.accept(made.secret)
    expect(joined).toMatchObject({ id: 'u_2', role: 'member', name: 'Bea Secret' })
    await expect(s.team.accept(made.secret)).rejects.toThrow(/lapsed, was used/)

    const listed = await people(s, { op: 'people', ask: { do: 'list' } })
    expect(listed.users).toEqual([
      expect.objectContaining({ id: 'u_1', role: 'owner', active: true }),
      expect.objectContaining({ id: 'u_2', role: 'member', active: true }),
    ])
    const written = JSON.stringify([
      ...(await lines(s, 'user_invited')),
      ...(await lines(s, 'user_joined')),
    ])
    expect(written).toContain('"role":"member"')
    expect(written).not.toContain('Bea Secret')
    expect(written).not.toContain('bea@example.test')
    expect(written).not.toContain(String(made.secret))
  })

  it('lets one of two takers of one invitation in at once, and refuses the other', async () => {
    const s = await server()
    await s.team.setMode('u_1', 'team')
    const { secret } = await s.team.invite('u_1', { role: 'member' })
    const both = await Promise.allSettled([s.team.accept(secret), s.team.accept(secret)])
    expect(both.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(s.team.active().map((one) => one.id)).toEqual(['u_1', 'u_2'])
  })

  it('changes a role and takes somebody off; back to personal takes everybody off, and team again puts them back', async () => {
    const s = await server()
    await s.team.setMode('u_1', 'team')
    const bea = await s.team.accept((await s.team.invite('u_1', { role: 'member' })).secret)
    const seen: string[][] = []
    s.team.onChange((now) =>
      seen.push(now.users.filter((one) => !one.disabled).map((one) => one.id)),
    )

    await people(s, { op: 'people', ask: { do: 'role', user: bea.id, role: 'viewer' } })
    expect((await lines(s, 'role_changed'))[0]).toMatchObject({
      for: bea.id,
      detail: { from: 'member', to: 'viewer' },
    })
    const personal = await people(s, { op: 'people', ask: { do: 'mode', mode: 'personal' } })
    expect(personal.off).toEqual([bea.id])
    expect(s.team.user(bea.id)).toBeNull()
    const team = await people(s, { op: 'people', ask: { do: 'mode', mode: 'team' } })
    expect(team.back).toEqual([bea.id])
    expect(s.team.user(bea.id)?.role).toBe('viewer')

    await people(s, { op: 'people', ask: { do: 'disable', user: bea.id } })
    expect(s.team.user(bea.id)).toBeNull()
    expect(await lines(s, 'user_disabled')).toHaveLength(1)
    await expect(
      people(s, { op: 'people', ask: { do: 'role', user: 'u_1', role: 'member' } }),
    ).rejects.toThrow(/owner is nobody’s to change/)
    expect(seen.length).toBeGreaterThanOrEqual(4)
  })
})

describe('somebody on a platform, on a team’s server', () => {
  it('is told how to link, once, with no proposal, and starts nothing', async () => {
    const s = await server()
    await s.team.setMode('u_1', 'team')
    // The owner is linked here already, so P2 is a stranger and not perhaps the owner (`mayBeTheOwner`).
    await s.linkIdentity('u_1', 'scripted:P1')
    const platform = new ScriptedIntegration()
    await s.surfaces.add(platform)
    const at = platform.direct('deploy everything', 'P2')
    await s.surfaces.settled()
    await until('the link message', () => platform.shown(at).length === 1)
    expect(platform.shown(at)[0]?.text).toContain('take a link code')
    expect(platform.told).toEqual([])
    expect(await lines(s, 'said')).toEqual([])
  })

  it('is linked by a link code said back, to whoever minted it, and is that user from then on', async () => {
    const s = await server()
    await s.team.setMode('u_1', 'team')
    const bea = await s.team.accept((await s.team.invite('u_1', { role: 'member' })).secret)
    const platform = new ScriptedIntegration()
    await s.surfaces.add(platform)
    const { code } = s.team.linkCode(bea.id)
    const at = platform.direct(`link ${code.toLowerCase()}`, 'P2')
    await until('the answer', () => platform.shown(at).length === 1)
    expect(platform.shown(at)[0]?.text).toContain('linked to you')
    expect(s.users.users.find((one) => one.id === bea.id)?.linked).toEqual(['scripted:P2'])
    expect((await lines(s, 'identity_linked'))[0]).toMatchObject({
      actor: bea.id,
      for: bea.id,
      detail: { integration: 'scripted', external: 'P2' },
    })
    // The code is spent: the same words again link nobody.
    const again = platform.direct(`link ${code}`, 'P1')
    await until('the refusal', () => platform.shown(again).length === 1)
    expect(platform.shown(again)[0]?.text).toContain('was not linked')
  })

  it('links nobody from another organisation, whatever code they say', async () => {
    const s = await server()
    await s.team.setMode('u_1', 'team')
    const platform = new ScriptedIntegration()
    platform.outside.add('P2')
    await s.surfaces.add(platform)
    const { code } = s.team.linkCode('u_1')
    platform.command(`link ${code}`, 'P2')
    await until('the answer', () => platform.answers.length === 1)
    expect(platform.answers[0]?.text).toContain('linked to nobody here')
    expect(s.users.users[0]?.linked).toBeUndefined()
  })

  it('offers its user the link where the platform verified the address they typed themselves, and links it only when they confirm', async () => {
    const s = await server()
    await s.team.setMode('u_1', 'team')
    // Her own unchecked word as she joined: only offered (one an admin wrote links by itself, link-seamless).
    const bea = await s.team.accept((await s.team.invite('u_1', { role: 'member' })).secret, {
      email: 'bea@example.test',
    })
    await s.linkIdentity('u_1', 'scripted:P1')
    const platform = new ScriptedIntegration()
    platform.emails.set('P2', 'Bea@Example.test')
    await s.surfaces.add(platform)
    platform.direct('hello', 'P2')
    await until('the offer', () => s.team.offers(bea.id).length === 1)
    expect(s.users.users.find((one) => one.id === bea.id)?.linked).toBeUndefined()
    await s.team.confirm(bea.id, 'scripted:P2', true)
    expect(s.users.users.find((one) => one.id === bea.id)?.linked).toEqual(['scripted:P2'])
    expect(s.team.offers(bea.id)).toEqual([])
  })

  it('in personal mode is still a proposal for the owner', async () => {
    const s = await server()
    await s.linkIdentity('u_1', 'scripted:P1')
    const platform = new ScriptedIntegration()
    await s.surfaces.add(platform)
    const at = platform.direct('deploy everything', 'P2')
    await until('the proposal', () => platform.shown(at).length === 1)
    expect(platform.shown(at)[0]?.text).toContain('I’ve asked them first')
  })
})

describe('a member’s own Tade, on the one journal', () => {
  it('reads only the lines that are theirs, and what it writes is theirs', async () => {
    const s = await server()
    await s.team.setMode('u_1', 'team')
    const bea = await s.team.accept((await s.team.invite('u_1', { role: 'member' })).secret)
    const owners = journalFor(s, 'u_1', true)
    const beas = journalFor(s, bea.id, false)
    await owners.append({ type: 'warning', detail: { message: 'the owner’s' } })
    await beas.append({ type: 'warning', detail: { message: 'Bea’s' } })
    const read = (store: typeof owners) =>
      store.read({ types: ['warning'] }).then((all) => all.map((one) => one.detail.message))
    expect(await read(beas)).toEqual(['Bea’s'])
    expect(await read(owners)).toEqual(['the owner’s', 'Bea’s'])
  })
})
