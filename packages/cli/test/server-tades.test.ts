import { Server } from '@tade/server'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import type { ServerTade, ServerTadeOptions } from '../src/server-tade.ts'
import { armOf } from '../src/server-tade.ts'
import { ServerTades } from '../src/server-tades.ts'

// One Tade per user (design §4.2): the owner's always, and on a team's server
// one for each user using it, opened as they join or come back and closed as
// they are taken off or the server goes personal. Opened here by a stand-in
// that records who, since what one Tade is, is `server-orchestrator.test.ts`'s.

const open: Array<{ close(): Promise<unknown> }> = []
afterEach(async () => {
  for (const one of open.splice(0).reverse()) await one.close()
})

async function world() {
  const server = await Server.open({
    home: tmp('tade-tades-'),
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
  })
  open.push(server)
  const opened: string[] = []
  const closed: string[] = []
  const tades = await ServerTades.open({
    server,
    trouble: () => {},
    open: async (opts: ServerTadeOptions) => {
      const user = opts.user as string
      opened.push(user)
      return {
        user,
        close: async () => {
          closed.push(user)
          return []
        },
      } as unknown as ServerTade
    },
  })
  open.push(tades)
  return { server, tades, opened, closed }
}

describe('every user’s own Tade on a server', () => {
  it('is the owner’s alone on a personal server', async () => {
    const { tades, opened } = await world()
    expect(opened).toEqual(['u_1'])
    expect(tades.owner.user).toBe('u_1')
  })

  it('opens one as somebody joins, closes it as they are taken off, and follows the mode', async () => {
    const { server, tades, opened, closed } = await world()
    await server.team.setMode('u_1', 'team')
    const bea = await server.team.accept(
      (await server.team.invite('u_1', { role: 'member' })).secret,
    )
    await tades.settled()
    expect(tades.users()).toEqual(['u_1', bea.id])

    await server.team.disable('u_1', bea.id)
    await tades.settled()
    expect(closed).toEqual([bea.id])
    await server.team.enable('u_1', bea.id)
    await tades.settled()
    expect(opened).toEqual(['u_1', bea.id, bea.id])

    await server.team.setMode('u_1', 'personal')
    await tades.settled()
    expect(tades.users()).toEqual(['u_1'])
    await tades.close()
    expect(closed.at(-1)).toBe('u_1')
  })
})

describe('starting a user’s Tade again, from the desk', () => {
  it('closes theirs and opens it anew, through the hold the server reads', async () => {
    const { server, tades, opened, closed } = await world()
    await server.team.setMode('u_1', 'team')
    const bea = await server.team.accept(
      (await server.team.invite('u_1', { role: 'member' })).secret,
    )
    await tades.settled()
    // The desk's People asks the server, which asks whatever holds the Tades: this.
    const restarts = (server as unknown as { tadesAgain: (user: string) => Promise<void> })
      .tadesAgain
    await restarts(bea.id)
    expect(closed).toEqual([bea.id])
    expect(opened).toEqual(['u_1', bea.id, bea.id])
    expect(tades.users()).toEqual(['u_1', bea.id])
  })

  it('refuses the owner’s, and anybody not using the server, in words', async () => {
    const { server, tades, opened } = await world()
    await expect(tades.again('u_1')).rejects.toThrow('it starts again with the server')
    await expect(tades.again('u_9')).rejects.toThrow('they do not use the server now')
    // A refusal leaves what comes after it to go on.
    await server.team.setMode('u_1', 'team')
    const bea = await server.team.accept(
      (await server.team.invite('u_1', { role: 'member' })).secret,
    )
    await tades.settled()
    expect(opened).toEqual(['u_1', bea.id])
  })

  it('lets go of the hold as it closes', async () => {
    const { server, tades } = await world()
    await tades.close()
    expect((server as unknown as { tadesAgain: unknown }).tadesAgain).toBeNull()
  })
})

describe('how a user’s turn is armed', () => {
  it('is the keyboard’s for the owner, carries anybody else’s role, and is nothing for somebody not using it', () => {
    expect(armOf('owner', 'd1')).toEqual({ how: 'owner', device: 'd1', theirs: true })
    expect(armOf('member', 'd1')).toEqual({
      how: 'owner',
      device: 'd1',
      theirs: true,
      role: 'member',
    })
    expect(armOf(null, 'd1')).toBeNull()
  })
})
