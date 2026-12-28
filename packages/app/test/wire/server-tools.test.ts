import type { TadeEvent } from '@tade/core'
import { describe, expect, it } from 'vitest'
import type { ServerActed, ServerHeld, ServerLine, ServerSource } from '../../src/servers.ts'
import { serverTools } from '../../src/wire/server-tools.ts'

// The orchestrator's linked-server tools, answered by the window over the link
// it already holds (`ServerSource`): what a server has, an agent's and the
// orchestrator's conversation there, a verb on its work, and words said to its
// orchestrator with its answer read back — every act on a line the person
// said, checked against the journal here and never in the tool. The server is
// a source handed over as the CLI hands one, so nothing here dials anybody.

const at = (second: number) => new Date(Date.UTC(2026, 11, 19, 12, 0, second)).toISOString()

const line = (
  seq: number,
  task: string,
  type: string,
  extra: Partial<ServerLine> = {},
): ServerLine => ({
  seq,
  ts: at(seq),
  type,
  task,
  detail: {},
  now: { task: `t${seq}`, project: `p${seq}` },
  ...extra,
})

const talk = (seq: number, role: 'person' | 'tade', text: string): ServerLine => ({
  seq,
  ts: at(seq),
  type: 'said',
  task: null,
  detail: {},
  message: { conversation: 'orchestrator:u_1', role, author: 'u_1', surface: 'desk', text },
})

const IPAX: ServerHeld = {
  name: 'ipax',
  link: 'live',
  said: null,
  asOf: Date.UTC(2026, 11, 19, 12, 1),
  lines: [
    line(1, 'shop/refund', 'task_created'),
    line(2, 'shop/refund', 'turn_started'),
    line(3, 'shop/refund', 'said', {
      message: {
        conversation: 'agent:shop/refund',
        role: 'agent',
        author: 'shop/refund',
        surface: 'agent',
        text: 'the double charge is in the webhook retry',
      },
    }),
  ],
  talk: [talk(4, 'person', 'how is the refund going?'), talk(5, 'tade', 'shop/refund is on it')],
  turn: { seq: 5, busy: false },
}

interface Asked {
  verb: string
  body: Record<string, unknown>
}

/** A server that answers each act with `answer`, and each `say` by `answered`. */
function source(
  held: ServerHeld[],
  answer: (asked: Asked) => ServerActed = () => ({
    outcome: { did: true, rev: 'r2', said: 'done' },
    refused: null,
  }),
): ServerSource & { asked: Asked[]; told: string[]; held: () => ServerHeld[] } {
  const asked: Asked[] = []
  const told: string[] = []
  let now = held
  return {
    asked,
    told,
    open() {},
    held: () => now,
    async act(_server, verb, body) {
      asked.push({ verb, body })
      return answer({ verb, body })
    },
    async say(server, text) {
      told.push(text)
      // The server's orchestrator answers in a turn: its lines arrive later.
      now = now.map((one) =>
        one.name !== server
          ? one
          : {
              ...one,
              talk: [
                ...(one.talk ?? []),
                talk(10, 'person', text),
                talk(11, 'tade', 'started shop/ship'),
              ],
              turn: { seq: 12, busy: false },
            },
      )
    },
    interrupt: () => Promise.reject(new Error('not asked here')),
    terminal: () => 'not asked here',
    peek: () => Promise.reject(new Error('not asked here')),
    forget: () => Promise.reject(new Error('not asked here')),
    async forgotten() {},
    async close() {},
  }
}

/** A journal whose person said these lines. */
function journal(...said: string[]) {
  return {
    read: async () =>
      said.map(
        (text, at) =>
          ({
            ts: new Date(at).toISOString(),
            type: 'said',
            detail: { text },
          }) as unknown as TadeEvent,
      ),
    append: async () => undefined,
  }
}

const tools = (src: ServerSource | undefined, ...said: string[]) =>
  serverTools({ source: src, log: journal(...said), now: Date.now, answerMs: 2_000, pollMs: 5 })

describe('the orchestrator’s tools for a linked server', () => {
  it('reads what a server has: its agents and their verbs, and its orchestrator', async () => {
    const read = JSON.parse(await tools(source([IPAX])).read({ server: null })) as {
      servers: { server: string; link: string; orchestrator: string; projects: unknown[] }[]
    }
    expect(read.servers[0]).toMatchObject({
      server: 'ipax',
      link: 'live',
      orchestrator: 'waiting for you',
      projects: [
        {
          project: 'shop',
          agents: [
            expect.objectContaining({
              task: 'shop/refund',
              can: expect.arrayContaining(['steer']),
            }),
          ],
        },
      ],
    })
  })

  it('reads every machine a server knows of and its labels, and says why where it said none', async () => {
    const labelled: ServerHeld = {
      ...IPAX,
      machines: {
        said: [
          {
            name: 'ipax',
            kind: 'server',
            labels: ['os-linux', 'arch-x64'],
            live: true,
            asOf: null,
          },
          {
            name: 'mac',
            kind: 'laptop',
            labels: ['os-macos', 'arch-arm64', 'xcode'],
            live: false,
            asOf: at(9),
          },
        ],
      },
    }
    const read = JSON.parse(await tools(source([labelled])).read({ server: null })) as {
      servers: { machines: unknown }[]
    }
    expect(read.servers[0]?.machines).toEqual([
      { machine: 'ipax', kind: 'server', labels: ['os-linux', 'arch-x64'], live: true },
      {
        machine: 'mac',
        kind: 'laptop',
        labels: ['os-macos', 'arch-arm64', 'xcode'],
        live: false,
        asOf: at(9),
      },
    ])
    const older: ServerHeld = { ...IPAX, machines: { unsaid: 'it is older than labels' } }
    const said = JSON.parse(await tools(source([older])).read({ server: null })) as {
      servers: { machines: unknown }[]
    }
    expect(said.servers[0]?.machines).toBe('not said: it is older than labels')
    // A server not asked yet says nothing of its machines, never an empty list.
    const unasked = JSON.parse(await tools(source([IPAX])).read({ server: null })) as {
      servers: Record<string, unknown>[]
    }
    expect(unasked.servers[0]).not.toHaveProperty('machines')
  })

  it('reads an agent’s conversation there, and the person’s own with the orchestrator there', async () => {
    const t = tools(source([IPAX]))
    expect(await t.conversation({ server: 'ipax', task: 'shop/refund', most: 40 })).toContain(
      'the double charge is in the webhook retry',
    )
    const talked = await t.conversation({ server: null, task: null, most: 40 })
    expect(talked).toContain('person: how is the refund going?')
    expect(talked).toContain('orchestrator: shop/refund is on it')
  })

  it('reads an agent’s own history there, where the server answers a page of it', async () => {
    const src = source([IPAX])
    const asked: { server: string; ask: unknown }[] = []
    const page = JSON.stringify({
      v: 1,
      harness: 'durable',
      record: 'R',
      events: [
        { n: 7, at: at(6), taken: 0, kind: 'sent', text: { words: 'fix it', more: 0, text: 0 } },
        {
          n: 8,
          at: at(7),
          taken: 0,
          kind: 'reply',
          text: { words: 'found it in the retry loop', more: 0, text: 0 },
        },
      ],
      earlier: null,
      why: null,
    })
    src.read = async (server, ask) => {
      asked.push({ server, ask })
      return { body: page, refused: null }
    }
    const said = await tools(src).conversation({ server: 'ipax', task: 'shop/refund', most: 40 })
    expect(asked).toEqual([
      { server: 'ipax', ask: { name: 'work', task: 'shop/refund', n: null, query: 'limit=100' } },
    ])
    expect(said).toContain('its history there')
    expect(said).toContain('found it in the retry loop')
    expect(said).not.toContain('the double charge is in the webhook retry')

    // A history with nothing in it: the surfaces' words, never "nothing has been said".
    src.read = async () => ({ body: JSON.stringify({ events: [], why: 'off' }), refused: null })
    const fallback = await tools(src).conversation({
      server: 'ipax',
      task: 'shop/refund',
      most: 40,
    })
    expect(fallback).toContain('the double charge is in the webhook retry')
    expect(fallback).toContain('said to it on the server’s surfaces')
    const quiet: ServerHeld = { ...IPAX, lines: IPAX.lines.slice(0, 2) }
    const none = tools(Object.assign(source([quiet]), { read: src.read }))
    const why = await none.conversation({ server: 'ipax', task: 'shop/refund', most: 40 })
    expect(why).toContain('its history there was not read')
    expect(why).not.toMatch(/nothing has been said/i)
  })

  it('steers, starts and queues work there on the person’s words, as the verbs the window presses', async () => {
    const src = source([IPAX])
    const t = tools(src, 'Tell the refund agent on ipax to add a test', 'start ship on ipax')
    expect(
      await t.act({
        server: 'ipax',
        verb: 'steer',
        task: 'shop/refund',
        project: null,
        words: 'add a test for the retry',
        said: 'tell the refund agent on ipax',
      }),
    ).toBe('ipax: done')
    expect(src.asked[0]).toMatchObject({
      verb: 'steer',
      body: { task: 'shop/refund', was: 't3', rev: 3, said: 'add a test for the retry' },
    })
    await t.act({
      server: null,
      verb: 'unpark',
      task: 'shop/refund',
      project: null,
      words: '',
      said: 'start ship on ipax',
    })
    expect(src.asked[1]).toMatchObject({ verb: 'park', body: { parked: false } })
    await t.act({
      server: null,
      verb: 'add',
      task: null,
      project: 'shop',
      words: 'ship it',
      said: 'start ship on ipax',
    })
    expect(src.asked[2]).toMatchObject({ verb: 'add', body: { project: 'shop', words: 'ship it' } })
    // Nothing needed is no field at all, so an older Tade there reads the body it always did.
    expect(src.asked[2]?.body).not.toHaveProperty('needs')
    await t.act({
      server: null,
      verb: 'add',
      task: null,
      project: 'shop',
      words: 'build the ios app',
      needs: ['os-macos', 'xcode'],
      said: 'start ship on ipax',
    })
    expect(src.asked[3]).toMatchObject({ verb: 'add', body: { needs: ['os-macos', 'xcode'] } })
    // A colon would end the link there, so it never leaves this machine.
    await expect(
      t.act({
        server: null,
        verb: 'add',
        task: null,
        project: 'shop',
        words: 'build it',
        needs: ['os:macos'],
        said: 'start ship on ipax',
      }),
    ).rejects.toThrow(/os-macos/)
    expect(src.asked).toHaveLength(4)
  })

  it('refuses an act nobody asked for, and asks the server nothing', async () => {
    const src = source([IPAX])
    const t = tools(src, 'how are things?')
    await expect(
      t.act({
        server: 'ipax',
        verb: 'stop',
        task: 'shop/refund',
        project: null,
        words: '',
        said: 'stop the refund agent',
      }),
    ).rejects.toThrow('ask them, and pass their own words')
    await expect(t.say({ server: 'ipax', text: 'stop everything', said: '' })).rejects.toThrow(
      'work on a linked server is the person’s',
    )
    expect(src.asked).toEqual([])
    expect(src.told).toEqual([])
  })

  it('says the server’s refusal, and an agent it never named', async () => {
    const src = source([IPAX], () => ({ outcome: null, refused: 'it is not running' }))
    const t = tools(src, 'stop the refund agent on ipax')
    await expect(
      t.act({
        server: null,
        verb: 'stop',
        task: 'shop/refund',
        project: null,
        words: '',
        said: 'stop the refund agent',
      }),
    ).rejects.toThrow('ipax: it is not running')
    await expect(
      t.act({
        server: null,
        verb: 'stop',
        task: 'shop/gone',
        project: null,
        words: '',
        said: 'stop the refund agent',
      }),
    ).rejects.toThrow('ipax has not said it has shop/gone')
  })

  it('says something to the orchestrator there and reads its answer back', async () => {
    const src = source([IPAX])
    const t = tools(src, 'ask ipax to start shipping')
    expect(
      await t.say({
        server: 'ipax',
        text: 'start shipping the shop',
        said: 'ask ipax to start shipping',
      }),
    ).toBe('ipax’s orchestrator answered: started shop/ship')
    expect(src.told).toEqual(['start shipping the shop'])
  })

  it('says which server where more than one is linked, and that none is where none is', async () => {
    const two = tools(source([IPAX, { ...IPAX, name: 'vps' }]))
    await expect(two.conversation({ server: null, task: null, most: 5 })).rejects.toThrow(
      'more than one server is linked here (ipax, vps): name which',
    )
    await expect(tools(undefined).read({ server: null })).rejects.toThrow(
      'linked to no Tade Server',
    )
    await expect(tools(source([IPAX])).read({ server: 'nope' })).rejects.toThrow(
      'nope is not a server linked here; linked: ipax',
    )
  })
})
