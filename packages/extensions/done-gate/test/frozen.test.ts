import { LinkClient } from '@tade/protocol/client'
import type { Item } from '@tade/protocol/frames'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import { askToLink, pollOnce } from '@tade/protocol/linking'
import { afterEach, describe, expect, it } from 'vitest'
import { FROZEN_REFUSED, frozenRead, serveFrozen } from '../src/frozen.ts'

// The frozen copy a phone app is shot against: what a device would read of
// this machine, served by a throwaway `tade/1` that answers every read from the
// copy and refuses every press, so nothing the app does while it is shot
// reaches the person's real Tade. Held here through the protocol's own client,
// the way the app itself dials it.

const task = (id: string, mark: 'working' | 'needs-you') => ({
  task: id,
  project: 'tade',
  title: null,
  mark,
  reason: mark === 'working' ? 'working' : 'it asked you something',
  wantsYou: mark === 'needs-you',
  question: mark === 'needs-you',
  stalled: false,
  parked: false,
  checks: 'unknown' as const,
  approval: null,
  movedAt: null,
  rev: 'r1',
})

/** A copy as `AwayBackend.frozen` makes one: 60 tasks and a long conversation. */
function copy() {
  const tasks = Array.from({ length: 60 }, (_, n) =>
    task(`tade/t${n}`, n === 0 ? 'needs-you' : 'working'),
  )
  const said = (seq: number, text: string): Item => ({
    seq,
    ts: new Date(Date.UTC(2026, 11, 27, 19, 0, seq)).toISOString(),
    type: 'said_back',
    urgency: 'routine',
    actor: 'system',
    for: 'u_1',
    task: null,
    detail: { conversation: 'orchestrator:u_1' },
    message: {
      conversation: 'orchestrator:u_1',
      role: 'tade',
      author: 'orchestrator:u_1',
      surface: 'local',
      text,
    },
  })
  const lines: unknown[] = [
    ...Array.from({ length: 700 }, (_, n) => said(n + 1, `reply ${n + 1}`)),
    {
      seq: 701,
      ts: '2026-12-27T20:00:00.000Z',
      type: 'task_named',
      urgency: 'notable',
      actor: 'system',
      for: 'u_1',
      task: 'tade/t1',
      detail: { name: 'the copy' },
    },
    // A line no client could parse: left out and said, never sent.
    { seq: 702, type: 'broken' },
  ]
  return {
    at: Date.UTC(2026, 11, 27, 20),
    glance: {
      projects: [],
      projectsMore: 0,
      tasks,
      tasksMore: 0,
      queue: [],
      queueMore: 0,
    },
    standings: {
      tade: {
        project: 'tade',
        queued: [],
        queuedMore: 0,
        schedules: [],
        schedulesMore: 0,
        checks: null,
        checksSaid: null,
      },
      gone: 'there is no project called gone in this Tade',
      // Says it is about another project: not served as this one's.
      'tade-mobile': {
        project: 'tade',
        queued: [],
        queuedMore: 0,
        schedules: [],
        schedulesMore: 0,
        checks: null,
        checksSaid: null,
      },
    },
    lines,
  }
}

const closing: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of closing.splice(0)) await close()
})

/** Link a device the way the app does, and open a client on it. */
async function dial(origin: string): Promise<LinkClient> {
  const key = makeDeviceKey()
  const given = await askToLink({ url: origin, key: key.publicKey, label: 'sim', kind: 'phone' })
  // Let in by the copy itself, with nobody to approve it: polled until it is.
  let linked: string | null = null
  for (let tries = 0; tries < 50 && linked === null; tries++) {
    const polled = await pollOnce(origin, given.device_code)
    if ('linked' in polled) linked = polled.linked.device
    else await new Promise((resolve) => setTimeout(resolve, 50))
  }
  if (linked === null) throw new Error('the copy never let the device in')
  const client = new LinkClient({
    url: origin,
    device: linked,
    sign: (text) => signWith(key.privateKey, text),
    caps: { streams: true, says: true, acts: true, glances: true, looks: true },
    backoff: () => 50,
  })
  client.connect()
  closing.push(() => client.close())
  await client.ready()
  return client
}

describe('the frozen copy', () => {
  it('reads the copy against the protocol and names what it leaves out', () => {
    const read = frozenRead(copy())
    expect(typeof read.glance === 'string' ? read.glance : read.glance.tasks).toHaveLength(60)
    expect([...read.standings.keys()]).toEqual(['tade'])
    expect(read.lines.map((one) => one.seq).at(-1)).toBe(701)
    expect(read.unread).toEqual([
      'tade-mobile’s standing (about another project)',
      '1 journal line',
    ])
    expect(frozenRead({ ...copy(), glance: { tasks: 'no' } }).unread[0]).toMatch(/^its glance/)
    // What could not be said is said as it was, never turned into nothing.
    expect(frozenRead({ ...copy(), glance: 'not looked yet' }).glance).toBe('not looked yet')
  })

  it('lets the app in, serves the copy, and refuses every press', async () => {
    const served = await serveFrozen(copy())
    closing.push(() => served.close())
    expect(served.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    expect(served.backend.askedAt).toBe(0)
    const client = await dial(served.origin)

    const glance = await client.glance()
    expect(glance.tasks.map((one) => one.task)).toContain('tade/t0')
    expect(glance.tasks).toHaveLength(60)
    expect(served.backend.askedAt).toBeGreaterThan(0)
    expect((await client.look('tade')).project).toBe('tade')
    await expect(client.look('gone')).rejects.toThrow(/holds nothing about gone/)

    // The person's conversation: its newest backlog, then caught up for good.
    const heard: Item[] = []
    await new Promise<void>((resolve, reject) => {
      client.subscribe('conversation/orchestrator:u_1', null, {
        item: (item) => heard.push(item),
        caught: () => resolve(),
        refused: (why) => reject(new Error(why)),
      })
    })
    expect(heard).toHaveLength(700)
    expect(heard.at(-1)?.message?.text).toBe('reply 700')

    const pressed = await client.act('park', { task: 'tade/t1', was: 'r1' })
    expect(pressed.outcome).toBeNull()
    expect(pressed.refused ?? '').toMatch(/frozen copy|act/)
    expect(FROZEN_REFUSED).toMatch(/nothing pressed here changes anything/)
    await expect(client.say('orchestrator:u_1', 'hello')).rejects.toThrow()
    expect(served.troubles).toEqual([])
  })
})
