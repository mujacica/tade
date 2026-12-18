import { afterEach, describe, expect, it } from 'vitest'
import { type Acted, carryOut } from '../src/acted.ts'
import { AtMachine, type Outcome } from '../src/acting.ts'
import {
  askOf,
  isPlain,
  PLAIN_PAGES,
  PLAIN_ROWS,
  PLAIN_WORDS,
  partOf,
  plainNone,
  plainOut,
  plainPaged,
  plainWanted,
  pressOf,
  rowOf,
  TOO_LONG,
  wholeOf,
} from '../src/plain.ts'
import { Receipts } from '../src/receipts.ts'
import { ACTS } from '../src/routes.ts'
import { verbFor } from '../src/verbs.ts'
import {
  actingStub,
  ask,
  BASE,
  closeAll,
  homeFor,
  oldMachineLink,
  pair,
  said,
  start,
} from './harness.ts'

// The plain screens: what leaves, who may read one, and what a press asks for.

afterEach(closeAll)

/** Made as it is needed, so no scanner takes it for a key somebody lost. */
const KEY = ['ghp', 'aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789'].join('_')

describe('what leaves', () => {
  it('has every key taken out of every word, and no secret in any field', () => {
    const out = plainOut(
      {
        ...plainNone('notes', `why ${KEY}`),
        said: KEY,
        tabs: [{ at: 'a', words: KEY, on: true }],
        by: [{ at: 'b', words: KEY, on: false }],
        parts: [
          partOf('p', KEY, {
            said: KEY,
            presses: [
              pressOf('set', KEY, 'w', {
                sure: KEY,
                off: KEY,
                asks: [
                  askOf('value', KEY, { kind: 'secret', value: 'hidden' }),
                  askOf('line', 'Line', { value: KEY }),
                  askOf('pick', 'Pick', {
                    kind: 'pick',
                    options: [
                      { value: KEY, words: 'one', note: '' },
                      { value: 'fine', words: KEY, note: KEY },
                    ],
                  }),
                ],
              }),
            ],
            rows: [
              rowOf('r', KEY, {
                said: KEY,
                long: KEY,
                url: `https://example.com/${KEY}`,
                facts: [{ name: KEY, words: KEY, tone: '' }],
              }),
            ],
          }),
        ],
      },
      [],
    )
    expect(JSON.stringify(out)).not.toContain(KEY)
    expect(JSON.stringify(out)).not.toContain('hidden')
    const asks = out.parts[0]?.presses[0]?.asks ?? []
    // What cleaning would change is not offered to be saved back.
    expect(asks.map((one) => one.value)).toEqual(['', '', ''])
    expect(asks[2]?.options.map((one) => one.value)).toEqual(['fine'])
    expect(out.parts[0]?.rows[0]?.url).toBe('')
  })

  it('is whole, or says it is not here', () => {
    const long = 'a word '.repeat(1_000)
    const page = (text: string) =>
      plainOut({ ...plainNone('notes', null), parts: [partOf('p', '', { said: text })] }, [])
    expect(page(long).parts[0]?.said).toBe(long)
    expect(page('x'.repeat(PLAIN_WORDS + 1)).parts[0]?.said).toBe(TOO_LONG)
  })

  it('links out only to https', () => {
    const url = (to: string) =>
      plainOut(
        {
          ...plainNone('intake', null),
          parts: [partOf('p', '', { rows: [rowOf('r', 'r', { url: to })] })],
        },
        [],
      ).parts[0]?.rows[0]?.url
    expect(url('https://example.com/1')).toBe('https://example.com/1')
    for (const bad of ['http://example.com', 'javascript:alert(1)', 'https://a b']) {
      expect(url(bad), bad).toBe('')
    }
  })
})

describe('a page of rows', () => {
  const rows = (from: number, to: number) =>
    Array.from({ length: to - from }, (_, n) => rowOf(String(from + n), String(from + n)))

  it('is every row once, over as many pages as it takes', () => {
    const parts = [
      partOf('one', 'One', { rows: rows(0, 150) }),
      partOf('two', 'Two', { rows: rows(150, 420) }),
      partOf('none', 'None'),
    ]
    const seen: string[] = []
    let from: string | null = '0'
    let pages = 0
    while (from !== null) {
      const got: ReturnType<typeof plainPaged> = plainPaged(parts, Number(from))
      for (const part of got.parts) seen.push(...part.rows.map((row) => row.key))
      from = got.next
      pages += 1
    }
    expect(pages).toBe(3)
    expect(seen).toEqual(rows(0, 420).map((row) => row.key))
    expect(PLAIN_ROWS).toBe(200)
  })

  it('keeps a part with nothing in it, since it may say why', () => {
    expect(plainPaged([partOf('none', 'None', { said: 'None.' })], 0).parts).toHaveLength(1)
  })
})

describe('asking for one', () => {
  it('reads a tab, a search and a place to go on from, and nothing else', () => {
    const wanted = (query: string) => plainWanted(new URLSearchParams(query))
    expect(wanted('')).toEqual({ at: '', find: '', from: 0 })
    expect(wanted('at=a/b&find=x&from=200')).toEqual({ at: 'a/b', find: 'x', from: 200 })
    for (const bad of ['from=-1', 'from=1e3', 'zz=1', `at=${'x'.repeat(301)}`]) {
      expect(wanted(bad), bad).toBeNull()
    }
    expect(PLAIN_PAGES.every(isPlain)).toBe(true)
    expect(isPlain('constructor')).toBe(false)
  })

  const listening = async () => {
    const asked: string[] = []
    const one = await start(
      { acting: true },
      {
        plain: {
          read: async (page, wanted) => {
            asked.push(`${page} ${wanted.at}`)
            return { ...plainNone(page, null), said: 'read' }
          },
        },
      },
    )
    return { one, asked }
  }

  it('is answered to a person’s own device, and to nobody who has not paired', async () => {
    const { one, asked } = await listening()
    expect((await ask(one, '/api/plain/settings')).status).toBe(401)
    const phone = await pair(one)
    const get = (path: string) => ask(one, path, { headers: { cookie: phone.cookie } })
    expect(said(await get('/api/plain/settings?at=agents'))).toMatchObject({ said: 'read' })
    expect((await get('/api/plain/nothing')).status).toBe(404)
    expect((await get('/api/plain/settings?zz=1')).status).toBe(400)
    expect(asked).toEqual(['settings agents'])
  })

  it('says a machine does not say, where its window has no such door', async () => {
    const one = await start({ acting: true })
    const phone = await pair(one)
    const got = await ask(one, '/api/plain/notes', { headers: { cookie: phone.cookie } })
    expect(said(got)).toMatchObject({ page: 'notes', why: 'off', parts: [] })
  })

  it('is refused to an old machine link, whose session is none', async () => {
    const { one, asked } = await listening()
    const { headers } = await oldMachineLink(one)
    const got = await ask(one, '/api/plain/settings', { headers })
    expect(got.status).toBe(401)
    expect(asked).toEqual([])
  })
})

describe('a press on this machine', () => {
  const rest = { machine: 'here', was: 'r1', key: 'abcdefgh12345678', rev: 4 }
  const reads = (verb: string, body: object) => verbFor(verb)?.read(body).ok

  it('turns a tool off and has no body that means on', () => {
    const body = { ...rest, kind: 'server', name: 'linear' }
    expect(reads('tool', { ...body, on: false })).toBe(true)
    for (const on of [true, 'true', 1, null, undefined]) {
      expect(reads('tool', { ...body, on }), String(on)).toBe(false)
    }
  })

  it('turns one on by its name alone, and carries nothing to turn on', () => {
    const body = { ...rest, kind: 'server', name: 'linear' }
    expect(reads('enable', body)).toBe(true)
    for (const more of [{ command: 'sh' }, { url: 'https://x' }, { on: true }, { tools: ['x'] }]) {
      expect(reads('enable', { ...body, ...more }), JSON.stringify(more)).toBe(false)
    }
    // This machine's own, never another's through it; and a name, never a place.
    expect(reads('enable', { ...body, machine: 'cellar' })).toBe(false)
    for (const name of ['', '../linear', 'a/b', 'a.b']) {
      expect(reads('enable', { ...body, name }), name).toBe(false)
    }
    for (const kind of ['account', 'key', 'provider', 'persona', '']) {
      expect(reads('enable', { ...body, kind }), kind).toBe(false)
    }
  })

  it('publishes a template by its name alone, and carries none of it', () => {
    const body = { ...rest, name: 'one-change' }
    expect(reads('publish', body)).toBe(true)
    expect(reads('publish', { ...body, name: 'one.change_2' })).toBe(true)
    for (const more of [{ text: 'x' }, { version: 2 }, { machine: 'cellar' }, { name: '../x' }]) {
      expect(reads('publish', { ...body, ...more }), JSON.stringify(more)).toBe(false)
    }
  })

  it('changes a draft and has no body that publishes one', () => {
    const body = { ...rest, name: 'fix', step: -1, field: '', value: '' }
    expect(reads('template', { ...body, change: 'add' })).toBe(true)
    expect(reads('template', { ...body, change: 'publish' })).toBe(false)
  })

  it('says which note it is about, unless it adds one', () => {
    const note = (over: object) => reads('note', { ...rest, scope: '', ...over })
    expect(note({ change: 'add', note: '', words: 'one' })).toBe(true)
    expect(note({ change: 'forget', note: 'n1', words: '' })).toBe(true)
    expect(note({ change: 'add', note: 'n1', words: 'one' })).toBe(false)
    expect(note({ change: 'forget', note: '', words: '' })).toBe(false)
    expect(note({ change: 'forget', note: 'n1', words: 'one' })).toBe(false)
    expect(note({ change: 'words', note: 'n1', words: ' ' })).toBe(false)
  })

  it('says in the journal what was done, and never the words it carried', () => {
    const got = (verb: string, over: object) => {
      const read = verbFor(verb)?.read({ ...rest, ...over })
      if (read === undefined || !read.ok) throw new Error(`${verb} did not parse`)
      return read.asked
    }
    const set = got('set', { setting: 'sentry.token', value: KEY })
    expect(set.said).not.toContain(KEY)
    expect(got('update', { what: 'all' }).said).toBe('ran an update')
    expect(got('chat', { change: 'close', chat: 'open:1' }).said).toBe('closed a chat')
  })
})

describe('all of it', () => {
  const blocks = [
    { name: 'What it runs', words: 'linear-mcp\n"--stdio"' },
    { name: 'Tools', words: 'mcp_linear_search' },
  ]

  it('is a word that moves with any of it', () => {
    const was = wholeOf(blocks, [])
    expect(was).toMatch(/^w[0-9a-f]{40}$/)
    expect(wholeOf(blocks, [])).toBe(was)
    for (const other of [
      [blocks[0], { name: 'Tools', words: 'mcp_linear_searc' }],
      [blocks[0], { name: 'Tool', words: 'mcp_linear_search' }],
      [blocks[0]],
      [blocks[1], blocks[0]],
    ]) {
      expect(wholeOf(other as typeof blocks, [])).not.toBe(was)
    }
  })

  it('is nothing where any of it would be changed on its way out', () => {
    for (const words of [
      KEY,
      '/usr/local/bin/linear-mcp',
      'a\ttab',
      'one\u202etwo',
      'a\u200bb',
      'mine-is-hidden-here',
      'x'.repeat(PLAIN_WORDS),
    ]) {
      expect(wholeOf([...blocks, { name: 'n', words }], ['hidden-here']), words.slice(0, 20)).toBe(
        null,
      )
    }
  })
})

describe('a press on this machine, at either door', () => {
  // Two doors (decided 16 Dec): no press asks a passkey of its own. The door
  // asked it once — nothing at this machine's own, the login anywhere else
  // (`proven`, `guard.ts`) — and a device past it is the terminal.
  const NOW = Date.parse('2026-12-03T09:00:00.000Z')
  const body = { machine: 'here', was: 'r1', key: 'abcdefgh12345678', rev: 4 }
  const routeOf = (verb: string) => ACTS.find((one) => one.verb === verb) as (typeof ACTS)[number]
  const on = { ...body, kind: 'server', name: 'linear' }
  const DOORS = {
    'this machine': { scheme: 'http', host: '127.0.0.1', listener: 'loopback' },
    'the public name': { scheme: 'https', host: 'tade.example.com', listener: 'public' },
  } as const

  async function context(what: string, origin: Acted['origin']) {
    const asked: string[] = []
    const did = (verb: string) => (): Promise<Outcome> => {
      asked.push(verb)
      return Promise.resolve({ did: true, rev: 'r2', said: 'done' })
    }
    const receipts = new Receipts({ home: await homeFor(what), epoch: 'one' })
    await receipts.open()
    const ctx: Acted = {
      acting: actingStub({
        enable: did('enable'),
        tool: did('tool'),
        publish: did('publish'),
        set: did('set'),
        update: did('update'),
      }),
      receipts,
      surface: {
        ...BASE,
        acting: true,
        publicName: 'tade.example.com',
        passkeyMs: 12 * 3_600_000,
        trustedHosts: ['tade.example.com'],
      },
      unlocked: true,
      rev: 4,
      origin,
      device: '00112233445566aa',
      now: NOW,
      request: 'req-1',
    }
    return { ctx, asked }
  }

  for (const [door, origin] of Object.entries(DOORS)) {
    it(`turns on, off, publishes, sets and updates from ${door}, with no passkey of its own`, async () => {
      const presses = [
        ['enable', on],
        ['tool', { ...on, key: 'abcdefgh12345679', on: false }],
        ['publish', { ...body, key: 'abcdefgh1234567a', name: 'fix' }],
        [
          'set',
          { ...body, key: 'abcdefgh1234567b', setting: 'surfaces.web.passkey_hours', value: '4' },
        ],
        ['update', { ...body, key: 'abcdefgh1234567c', what: 'check' }],
      ] as const
      const { ctx, asked } = await context(`press-${door.replace(/ /g, '-')}`, origin)
      for (const [verb, sent] of presses) {
        expect((await carryOut(routeOf(verb), sent, ctx)).refusal, verb).toBeNull()
      }
      expect(asked).toEqual(presses.map(([verb]) => verb))
    })
  }

  it('says do it at the machine where the machine says so', async () => {
    const { ctx } = await context('press-at', DOORS['the public name'])
    ctx.acting = actingStub({ enable: () => Promise.reject(new AtMachine('not all of it')) })
    const got = await carryOut(routeOf('enable'), on, ctx)
    expect(got.refusal?.error).toBe('at_machine')
  })

  it('takes no passkey’s answer in a body: a proof is no field of one', async () => {
    expect(verbFor('enable')?.read({ ...on, proof: 'good' }).ok).toBe(false)
    expect(verbFor('note')?.read({ ...body, proof: 'good' }).ok).toBe(false)
  })
})
