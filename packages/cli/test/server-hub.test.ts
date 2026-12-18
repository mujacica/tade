import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PlaceOffer } from '@tade/app/servers'
import { placeOfferFor } from '@tade/app/wire/web-place'
import { workFor } from '@tade/app/wire/web-work'
import { runWorkJob } from '@tade/app/wire/work'
import { objectIn, textOf, workIn } from '@tade/harnesses-core'
import { LinkClient } from '@tade/protocol/client'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import { keepLinked } from '@tade/protocol/linked'
import { PlaceView, VIEW_TURNS, VIEW_WORDS } from '@tade/protocol/place'
import { Server } from '@tade/server'
import { WorkKept, workWanted } from '@tade/web'
import type { HereReport } from '@tade/web/reported'
import * as viewed from '@tade/web/viewed'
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
  it('cuts a look here by the protocol’s own caps', () => {
    expect(viewed.VIEW_TURNS).toBe(VIEW_TURNS)
    expect(viewed.VIEW_WORDS).toBe(VIEW_WORDS)
  })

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
    const looked: { server: string; task: string; seen: string | null; by: string }[] = []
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
      view: async (at, task, seen, by) => {
        looked.push({ server: at, task, seen, by })
        if (task !== 'shop/cart') return { agent: null, refused: 'no such agent here' }
        return {
          agent: {
            task,
            here: true,
            screen: {
              lines: ['$ pnpm test', '<b>not markup</b>'],
              at: '2026-12-16T09:12:00.000Z',
              above: 2,
              cut: 0,
              taken: 1,
            },
            why: null,
            conversation: {
              rev: 'c3',
              turns:
                seen === 'c3'
                  ? null
                  : [
                      {
                        id: '1',
                        at: '2026-12-16T09:11:00.000Z',
                        kind: 'reply',
                        text: 'The cart is fixed.',
                        tool: null,
                        brief: null,
                        outcome: null,
                        more: false,
                      },
                    ],
              more: 0,
              earlier: false,
              taken: 0,
            },
            unread: null,
          },
          refused: null,
        }
      },
      read: async () => ({ body: null, refused: 'no reads in this test' }),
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

    // The phone opens that laptop's agent: its own screen and conversation, relayed up whole.
    const seen = await client.view(laptop.id, 'shop/cart')
    expect(seen.refused).toBeNull()
    expect(() => PlaceView.parse(seen.agent)).not.toThrow()
    expect(seen.agent?.screen?.lines).toEqual(['$ pnpm test', '<b>not markup</b>'])
    expect(seen.agent?.conversation?.turns?.[0]?.text).toBe('The cart is fixed.')
    expect(looked).toEqual([{ server: 'ipax', task: 'shop/cart', seen: null, by: phone.id }])
    // Asked again with what it holds, the turns are not sent again.
    expect((await client.view(laptop.id, 'shop/cart', 'c3')).agent?.conversation?.turns).toBeNull()
    // What the laptop would not show is said in its words; a place nobody linked is refused.
    expect(await client.view(laptop.id, 'shop/nothing')).toEqual({
      agent: null,
      refused: 'no such agent here',
    })
    expect((await client.view('nowhere', 'shop/cart')).refused).toMatch(/no such place/)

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
    const unseen = await client.view(laptop.id, 'shop/cart')
    expect(unseen.agent).toBeNull()
    expect(unseen.refused).toMatch(/not linked right now/)
    expect(looked).toHaveLength(3)

    // A place nobody linked is refused, never carried.
    expect(
      (await client.act('park', { ...body, place: 'nowhere', key: 'hub-press-three' })).refused,
    ).toMatch(/no such place/)
  })

  it('relays an agent’s work up as the very page this machine’s own route answers', async () => {
    const server = await Server.open({
      home: tmp('tade-hub-read-'),
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
    })
    stops.push(() => server.close())
    const url = `http://127.0.0.1:${server.port}`
    const key = makeDeviceKey()
    const laptop = await server.linked!.enrol(server.owner, {
      key: key.publicKey,
      label: 'the laptop',
      kind: 'local',
    })
    const here = tmp('tade-hub-read-here-')
    await keepLinked(join(here, 'servers', 'ipax'), {
      name: 'ipax',
      url,
      device: laptop.id,
      user: server.owner,
      key,
      linked: '2026-12-16T08:00:00.000Z',
    })

    // This machine's own work half over a real record: what a paired phone's page reads.
    const record = join(tmp('tade-hub-read-record-'), 'record.jsonl')
    const said = [
      'Reading the cart.',
      'A key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 in it.',
    ]
    writeFileSync(record, said.map((text) => `${JSON.stringify({ text })}\n`).join(''))
    const kept = new WorkKept()
    const work = workFor({
      door: {
        ask: (job, signal) =>
          runWorkJob(
            job,
            {
              adapter: () => ({
                work: (_task, _cwd, ask) =>
                  workIn(record, ask, {
                    read: (line) => {
                      const text = textOf(objectIn(line)?.text)
                      return text === null
                        ? null
                        : [{ kind: 'reply', at: 0, message: null, text, part: null }]
                    },
                  }),
                workThreads: async () => [],
              }),
              wait: async () => {},
              now: () => Date.now(),
              text: null,
              kept,
            },
            () => signal.aborted,
          ),
      },
      source: async (task) => ({
        harness: 'durable',
        task,
        cwd: '/work/shop',
        options: { runDir: 'r', socketDir: 's', approvals: 'bypass' },
        everyMs: 250,
        can: {} as never,
      }),
      known: () => [],
      places: () => ({ work: '/work/shop', tade: here, home: '/home/me' }),
      trouble: (task, err) => {
        throw new Error(`${task}: ${err.message}`)
      },
    })
    const offer = placeOfferFor({
      home: here,
      name: () => 'Amirs-MacBook',
      own: () => null,
      acting: () => {
        throw new Error('no acts in this test')
      },
      asking: () => {
        throw new Error('no words in this test')
      },
      agent: () => {
        throw new Error('no looks in this test')
      },
      work: () => work,
      log: async () => {},
      epoch: 'e1',
      now: () => Date.now(),
    })
    const source = linkedServers(here)
    stops.push(() => source.close())
    source.offer?.({ ...offer, report: () => REPORT })
    source.open(() => {})
    const places = () => server.placesFor(server.owner)?.places() ?? []
    await vi.waitFor(() => expect(places()[1]).toMatchObject({ state: 'live' }), {
      timeout: 10_000,
    })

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

    // The same page, asked here as a paired phone's page asks this machine, and from the server's desk.
    const query = 'limit=100'
    const wanted = workWanted(new URLSearchParams(query))
    if (wanted === null) throw new Error('a query a page sends')
    const local = await work.page('shop/cart', wanted, new AbortController().signal)
    const remote = await client.read(laptop.id, { name: 'work', task: 'shop/cart', n: null, query })
    expect(remote.refused).toBeNull()
    expect(remote.body).toBe(local)
    // Cleaned here before it left: the key is not in what crossed.
    const page = JSON.parse(remote.body ?? '{}') as { events: { text: { words: string } }[] }
    expect(page.events.map((one) => one.text.words)[0]).toBe('Reading the cart.')
    expect(remote.body).not.toContain('sk-ant-api03')
    // A name out of no table is refused at the server, never carried.
    await expect(
      client.read(laptop.id, { name: 'devices', task: 'shop/cart', n: null, query } as never),
    ).rejects.toThrow()
  })
})
