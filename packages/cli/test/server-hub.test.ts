import { join } from 'node:path'
import type { PlaceOffer } from '@tade/app/servers'
import { LinkClient } from '@tade/protocol/client'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import { keepLinked } from '@tade/protocol/linked'
import { Server } from '@tade/server'
import type { HereReport } from '@tade/web/reported'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { linkedServers } from '../src/linked-servers.ts'

// The Server as hub (R2), end to end over a real Tade Server: the window's
// linked servers offer this machine as a place, the server draws its tile from
// what it reports, and a press made at the server by one of the person's
// devices is relayed down and run here — and once this machine has gone, its
// tile is drawn from its last word and nothing more is relayed to it. The
// person's words go down the same way, to its orchestrator, as theirs.

const stops: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop()
})

const REPORT: HereReport = {
  name: 'Amirs-MacBook',
  rev: 40,
  inbox: 1,
  projects: [
    {
      name: 'shop',
      title: 'Shop',
      rev: 'p1',
      can: [],
      cannot: [],
      agents: [
        {
          task: 'shop/cart',
          title: 'Fix the cart',
          mark: 'needs-you',
          reason: 'a command waits on your yes',
          movedAt: '2026-12-16T09:12:00.000Z',
          rev: 'r1',
          queued: false,
          parked: false,
          can: ['park', 'stop', 'answer', 'reply', 'steer'],
          cannot: [],
          approval: { id: 'call_1', tool: 'bash', command: 'pnpm test', notShown: 0 },
          asked: {
            id: 'ask_1',
            kind: 'question',
            says: 'Which store?',
            questions: [
              {
                ask: 'Which store?',
                header: null,
                many: false,
                options: [
                  { label: 'EU', detail: null },
                  { label: 'US', detail: 'the default' },
                ],
              },
            ],
            pressable: true,
            why: null,
          },
        },
      ],
      agentsMore: 0,
    },
  ],
  projectsMore: 0,
  talk: [
    { who: 'tade', text: 'the cart waits on your yes', cut: 0, at: '2026-12-16T09:12:00.000Z' },
  ],
  talkMore: 0,
}

describe('the server as hub', () => {
  it('draws a linked laptop from its report, relays a press down to it, and keeps its last word', async () => {
    const server = await Server.open({
      home: tmp('tade-hub-real-'),
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
    })
    stops.push(() => server.close())
    const url = `http://127.0.0.1:${server.port}`

    // This machine, linked as the person would approve it.
    const key = makeDeviceKey()
    const laptop = await server.linked!.enrol(server.owner, {
      key: key.publicKey,
      label: 'the laptop',
      kind: 'local',
    })
    const here = tmp('tade-hub-here-')
    await keepLinked(join(here, 'servers', 'ipax'), {
      name: 'ipax',
      url,
      device: laptop.id,
      user: server.owner,
      key,
      linked: '2026-12-16T08:00:00.000Z',
    })
    const ran: { server: string; verb: string; body: unknown; by: string }[] = []
    const heard: { server: string; text: string; key: string; by: string }[] = []
    const offer: PlaceOffer = {
      tell: async (at, text, key, by) => {
        heard.push({ server: at, text, key, by })
        return {
          outcome: { did: true, rev: 'c1', said: 'Tade is answering' },
          again: false,
          refused: null,
        }
      },
      report: () => REPORT,
      act: async (at, verb, body, by) => {
        ran.push({ server: at, verb, body, by })
        return {
          outcome: { did: true, rev: 'r2', said: 'set aside here' },
          again: false,
          refused: null,
        }
      },
    }
    const source = linkedServers(here)
    let open = true
    stops.push(async () => {
      if (open) await source.close()
    })
    source.offer?.(offer)
    source.open(() => {})

    // The server's rail: itself, then this laptop, live, as it reported itself.
    const places = () => server.placesFor(server.owner)?.places() ?? []
    // Live as soon as it links, and drawn as it said once its first report lands.
    await vi.waitFor(() => expect(places()[1]).toMatchObject({ state: 'live', rev: 40 }), {
      timeout: 10_000,
    })
    const tile = places()[1]!
    expect(tile).toMatchObject({
      id: laptop.id,
      name: 'Amirs-MacBook',
      kind: 'local',
      inbox: 1,
      rev: 40,
    })
    expect(tile.projects[0]?.agents[0]).toMatchObject({
      task: 'shop/cart',
      rev: 'r1',
      can: ['park', 'stop', 'answer', 'reply', 'steer'],
      // What it waits on, so the desk can answer it there.
      approval: { id: 'call_1', command: 'pnpm test', notShown: 0 },
      asked: { id: 'ask_1', pressable: true },
    })
    expect(tile.talk).toEqual([
      {
        who: 'tade',
        text: 'the cart waits on your yes',
        at: Date.parse('2026-12-16T09:12:00.000Z'),
      },
    ])

    // A phone of the person's, at the server, presses Set aside on that laptop's agent.
    const phoneKey = makeDeviceKey()
    const phone = await server.linked!.enrol(server.owner, {
      key: phoneKey.publicKey,
      label: 'phone',
      kind: 'phone',
    })
    const client = new LinkClient({
      url,
      device: phone.id,
      sign: (text) => signWith(phoneKey.privateKey, text),
      backoff: () => 50,
    })
    stops.push(() => client.close())
    client.connect()
    await client.ready()
    const body = {
      place: laptop.id,
      task: 'shop/cart',
      was: 'r1',
      key: 'hub-press-one',
      rev: 40,
      parked: true,
    }
    expect(await client.act('park', body)).toEqual({
      outcome: { did: true, rev: 'r2', said: 'set aside here' },
      again: false,
      refused: null,
    })
    // Carried as it was sent, less `place`, by the device that pressed it.
    const { place: _, ...sent } = body
    expect(ran).toEqual([{ server: 'ipax', verb: 'park', body: sent, by: phone.id }])
    // The same key again is the first answer, and the laptop is not asked twice.
    expect(await client.act('park', body)).toMatchObject({ outcome: { did: true }, again: true })
    expect(ran).toHaveLength(1)

    // The phone says something to that laptop's Tade: relayed down as the person's, once.
    expect(await client.tell(laptop.id, 'What is the cart waiting on?', 'hub-tell-one')).toEqual({
      outcome: { did: true, rev: 'c1', said: 'Tade is answering' },
      again: false,
      refused: null,
    })
    expect(heard).toEqual([
      { server: 'ipax', text: 'What is the cart waiting on?', key: 'hub-tell-one', by: phone.id },
    ])
    expect(
      await client.tell(laptop.id, 'What is the cart waiting on?', 'hub-tell-one'),
    ).toMatchObject({ again: true })
    expect(heard).toHaveLength(1)
    // The same key with other words is refused, never said.
    expect((await client.tell(laptop.id, 'Something else', 'hub-tell-one')).refused).toMatch(
      /other words/,
    )
    expect(heard).toHaveLength(1)

    // The laptop goes to sleep: drawn from its last word, and nothing relayed.
    await source.close()
    open = false
    await vi.waitFor(() => expect(places()[1]?.state).toBe('stale'), { timeout: 10_000 })
    expect(places()[1]).toMatchObject({ name: 'Amirs-MacBook', inbox: 1 })
    const asleep = await client.act('park', { ...body, key: 'hub-press-two' })
    expect(asleep.outcome).toMatchObject({ did: false })
    expect(asleep.outcome?.said).toMatch(/not linked right now/)
    expect(ran).toHaveLength(1)
    const unheard = await client.tell(laptop.id, 'Are you there?', 'hub-tell-two')
    expect(unheard.outcome?.said).toMatch(/not linked right now/)
    expect(heard).toHaveLength(1)

    // A place nobody linked is refused, never carried.
    expect(
      (await client.act('park', { ...body, place: 'nowhere', key: 'hub-press-three' })).refused,
    ).toMatch(/no such place/)
  })
})
