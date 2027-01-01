import { describe, expect, it } from 'vitest'
import { ChannelActBody, threadsToldTo } from '../src/threads.ts'

// Whose a channel is, on the wire: said only to a device whose hello reads it (`threadOwners`),
// since an older one refuses a field it does not know, and asked for only by the acts that take it.

const told = (name: string, body: unknown, threadOwners: boolean, threadModels = true) =>
  JSON.parse(
    threadsToldTo(name, JSON.stringify(body), {
      threadModels,
      threadOwners,
      attachments: true,
      channelStream: true,
      threadUpdates: true,
      catchUp: true,
    }),
  )
const owners = [{ id: 'northwind', name: 'Northwind', accounts: ['nw-team'] }]

describe('a channel’s owner, told', () => {
  const places = { channels: [{ key: 'channel:a', owner: 'northwind' }], archived: [], owners }
  const thread = { key: 'topic:a', owner: 'northwind', last: null }
  const view = { thread, lines: [{ seq: 1, by: 'orchestrator', owner: 'northwind' }] }

  it('is whole for a device that reads it, its models or not', () => {
    expect(told('places', places, true)).toEqual(places)
    expect(told('places', places, true, false)).toEqual(places)
    expect(told('thread', view, true)).toEqual(view)
  })

  it('is nowhere for one that does not', () => {
    for (const [name, body] of [
      ['places', places],
      ['threads', { threads: [thread], archived: [thread] }],
      ['thread', view],
      ['recent threads', { threads: [{ thread, how: 'wrote' }] }],
    ] as const)
      expect(JSON.stringify(told(name, body, false)), name).not.toMatch(/owner|northwind/i)
  })
})

describe('a channel’s owner, asked for', () => {
  const common = { machine: 'here', was: 'new', key: 'a-key-of-one-act', rev: 3 }
  const body = { ...common, change: 'make', channel: '', name: 'refunds' }
  const ok = (over: Record<string, unknown>) =>
    ChannelActBody.safeParse({ ...body, ...over }).success

  it('goes with making one or giving one, needed to give, and with nothing else', () => {
    expect(ok({})).toBe(true)
    expect(ok({ owner: 'northwind' })).toBe(true)
    const given = { change: 'owner', channel: 'channel:refunds', name: '' }
    expect(ok({ ...given, owner: '@tade' })).toBe(true)
    expect(ok(given)).toBe(false)
    expect(ok({ change: 'mute', channel: 'channel:refunds', name: '', owner: 'northwind' })).toBe(
      false,
    )
  })
})
