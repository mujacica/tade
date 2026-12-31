import type { EventInput } from '@tade/core/event-input'
import { LinkClient, TerminalRefused } from '@tade/protocol/client'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import type { TerminalSide } from '@tade/protocol/serve'
import { ShellLinesSaid, type ShellLook, ShellsSaid } from '@tade/protocol/shells'
import { Receipts } from '@tade/web'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import type { Lanes } from '../src/link.ts'
import { Server } from '../src/server.ts'
import { NO_NEW_SHELLS, ServerShells } from '../src/shells.ts'

// A Tade Server's agents' screens, as a phone, a browser or an app sees them:
// cleaned rows drawn on the server off the node's bytes, never the bytes, every
// key taken out, each act a line counting keys — and a person who may no longer
// act let go of the keyboard they took.

const LANE = 'pay/fix-refund/agent'
const KEY = 'abcdEFGH1234abcdEFGH1234abcdEFGH1234abcd'
// biome-ignore lint/suspicious/noControlCharactersInRegex: a drawn row's colours
const plain = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, '')

/** A node's lane: what it printed, then what it prints; and what was typed into it. */
function lane(first: string) {
  const typed: string[] = []
  const sized: [number, number][] = []
  let print: (text: string) => void = () => {}
  let end: (why: string) => void = () => {}
  const open = async (
    name: string,
    _mode: 'watch' | 'take',
    bytes: (data: Uint8Array) => void,
    ended: (why: string) => void,
  ): Promise<TerminalSide | string> => {
    if (name !== LANE) return `there is no lane ${name}`
    print = (text) => bytes(new TextEncoder().encode(text))
    end = ended
    queueMicrotask(() => print(first))
    return {
      write: (data) => typed.push(new TextDecoder().decode(data)),
      resize: (cols, rows) => sized.push([cols, rows]),
      close: () => {},
    }
  }
  return {
    typed,
    sized,
    print: (text: string) => print(text),
    end: (why: string) => end(why),
    open,
  }
}

async function shellsOver(one: ReturnType<typeof lane>, may = { read: true, act: true }) {
  const lines: EventInput[] = []
  const receipts = new Receipts({ home: tmp('tade-server-shells-'), epoch: 'e1' })
  await receipts.open()
  const troubles: string[] = []
  const shells = new ServerShells({
    boxes: async () => [{ task: 'pay/fix-refund', lanes: [{ lane: LANE, alive: true }] }],
    open: one.open,
    sees: () => may.read,
    refuses: () =>
      may.act ? null : 'u_1 may not start or steer work in pay: an admin grants start',
    known: () => [],
    append: async (input) => lines.push(input),
    receipts,
    now: Date.now,
    trouble: (message) => troubles.push(message),
  })
  return { shells, lines, troubles, may }
}

/** Every look a follow sends, as a device holds them: lines by number. */
function following(shells: ServerShells, asker: { user: string; device: string }, since: number) {
  const held = new Map<number, string>()
  const looks: ShellLook[] = []
  let over: string | null = null
  const followed = shells.follow(
    asker,
    { id: LANE, since, from: null },
    async (look) => {
      looks.push(look)
      if (look.reset) held.clear()
      for (const [at, text] of look.lines) held.set(at, plain(text))
    },
    (why) => {
      over = why
    },
  )
  if (typeof followed === 'string') throw new Error(followed)
  return {
    looks,
    shown: () => [...held.entries()].sort((a, b) => a[0] - b[0]).map(([, text]) => text),
    over: () => over,
    close: () => followed.close(),
  }
}

async function until(done: () => boolean, what: string): Promise<void> {
  const end = Date.now() + 5_000
  while (!done()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

const me = { user: 'u_1', device: '0a1b2c3d4e5f6a7b', kind: 'phone' }

describe('a Tade Server’s agents’ screens, as cleaned rows', () => {
  it('keeps an agent’s lane out of the shells read, and draws its own Screen with every key taken out', async () => {
    const one = lane(`agent ready\r\n$ export AWS_SECRET_ACCESS_KEY=${KEY}\r\n$ `)
    const { shells } = await shellsOver(one)
    const publicList = ShellsSaid.parse(await shells.list(me))
    expect(publicList.shells).toEqual([])
    expect(publicList.acts).toBe(false)
    const listed = ShellsSaid.parse(await shells.list(me, true))
    expect(listed).toMatchObject({ why: null, acts: true, opens: false, mode: 'cleaned' })
    expect(listed.shells).toEqual([
      expect.objectContaining({ id: LANE, project: 'pay', task: 'pay/fix-refund', agent: true }),
    ])
    const since = listed.shells[0]?.since ?? -1
    const seen = following(shells, me, since)
    await until(() => seen.shown().some((text) => text.includes('agent ready')), 'the screen')
    expect(seen.looks[0]?.reset).toBe(true)
    expect(JSON.stringify(seen.looks)).not.toContain(KEY)
    expect(seen.shown().join('\n')).toContain('AWS_SECRET_ACCESS_KEY=')
    // What it prints after comes as what changed, not the whole screen again.
    one.print('ls\r\nREADME.md\r\n$ ')
    await until(() => seen.shown().includes('README.md'), 'what it printed after')
    const last = seen.looks.at(-1)
    expect(last?.reset).toBe(false)
    expect(last?.lines.length).toBeLessThan(seen.shown().length)
    // Further back, cleaned as the screen is.
    const back = ShellLinesSaid.parse(
      JSON.parse(
        (
          await shells.read(me, {
            name: 'shell lines',
            task: 'here',
            n: null,
            query: `id=${encodeURIComponent(LANE)}&since=${since}&before=3`,
          })
        ).body ?? 'null',
      ),
    )
    expect(back.why).toBeNull()
    expect(back.lines.map(plain)[0]).toBe('agent ready')
    expect(JSON.stringify(back)).not.toContain(KEY)
    // The lane ending ends the follow, said `gone`.
    one.end('the agent exited')
    await until(() => seen.over() === 'gone', 'the follow ending')
  })

  it('types into an agent’s screen only once this device took its keyboard, counting keys and never saying them', async () => {
    const one = lane('$ ')
    const { shells, lines } = await shellsOver(one)
    const since = (await shells.list(me, true)).shells[0]?.since ?? -1
    const act = (
      act: Record<string, unknown>,
      key = `k-${Math.random().toString(36).slice(2, 12)}`,
    ) => shells.act(me, { key, act })
    const untaken = await act({ do: 'type', id: LANE, since, data: 'ls', pasted: false })
    expect(untaken.refused).toMatch(/take the agent’s keyboard/)
    expect((await act({ do: 'take', id: LANE, since })).outcome).toMatchObject({ said: 'taken' })
    expect((await shells.list(me, true)).shells[0]?.taken).toBe(true)
    // Another device does not hold it.
    expect((await shells.list({ ...me, device: 'ffffffffffffffff' }, true)).shells[0]?.taken).toBe(
      false,
    )
    const typed = await act(
      { do: 'type', id: LANE, since, data: 'hunter2\r', pasted: false },
      'k-typed-01',
    )
    expect(typed.outcome).toMatchObject({ did: true, said: 'typed' })
    expect(one.typed).toEqual(['hunter2\r'])
    // The same key again is the first answer, and nothing typed twice.
    const again = await act(
      { do: 'type', id: LANE, since, data: 'hunter2\r', pasted: false },
      'k-typed-01',
    )
    expect(again).toMatchObject({ again: true, outcome: { said: 'typed' } })
    expect(one.typed).toEqual(['hunter2\r'])
    // A paste goes as a terminal sends one.
    await act({ do: 'type', id: LANE, since, data: 'two\nlines', pasted: true })
    expect(one.typed.at(-1)).toBe('\x1b[200~two\nlines\x1b[201~')
    // Made the device's size, on the node too.
    expect((await act({ do: 'resize', id: LANE, since, cols: 70, rows: 20 })).outcome?.said).toBe(
      'resized',
    )
    expect(one.sized).toEqual([[70, 20]])
    expect((await act({ do: 'let go', id: LANE, since })).outcome?.said).toBe('given back')
    expect(
      (await act({ do: 'type', id: LANE, since, data: 'x', pasted: false })).refused,
    ).toBeTruthy()
    // Each act a line: a count of keys, never what was typed.
    const typing = lines.find((line) => line.detail?.tool === 'shell type')
    expect(typing).toMatchObject({ actor: 'u_1', task: 'pay/fix-refund', lane: LANE })
    expect(typing?.detail).toMatchObject({
      device: '0a1b2c3d4e5f6a7b',
      keys: 8,
      pasted: false,
      state: 'typed',
    })
    expect(lines.map((line) => line.detail?.tool)).toEqual(
      expect.arrayContaining(['shell take', 'shell type', 'shell resize', 'shell let go']),
    )
    expect(JSON.stringify(lines)).not.toContain('hunter2')
  })

  it('opens, renames and closes no terminal from a device', async () => {
    const one = lane('$ ')
    const { shells } = await shellsOver(one)
    const since = (await shells.list(me, true)).shells[0]?.since ?? -1
    for (const act of [
      { do: 'open', project: 'pay', task: '', cols: 60, rows: 12 },
      { do: 'rename', id: LANE, since, name: 'mine' },
      { do: 'close', id: LANE, since },
    ])
      expect((await shells.act(me, { key: `k-${act.do}-0001`, act })).refused).toBe(NO_NEW_SHELLS)
  })

  it('lets go of a take, and ends the follow holding it, once the person may no longer act', async () => {
    const one = lane('$ ')
    const { shells, may } = await shellsOver(one)
    const since = (await shells.list(me, true)).shells[0]?.since ?? -1
    expect(
      (await shells.act(me, { key: 'k-take-0001', act: { do: 'take', id: LANE, since } })).outcome
        ?.said,
    ).toBe('taken')
    const seen = following(shells, me, since)
    await until(() => seen.looks.length > 0, 'the first look')
    may.act = false
    one.print('more\r\n')
    await until(() => seen.over() === 'let go', 'the take let go of')
    expect((await shells.list(me, true)).acts).toBe(false)
    const typed = await shells.act(me, {
      key: 'k-type-0001',
      act: { do: 'type', id: LANE, since, data: 'x', pasted: false },
    })
    expect(typed.refused).toMatch(/may not start or steer/)
  })

  it('lists, follows and reads nothing in a project the person may not read', async () => {
    const one = lane('$ ')
    const { shells } = await shellsOver(one, { read: false, act: false })
    expect((await shells.list(me)).shells).toEqual([])
    expect(
      shells.follow(
        me,
        { id: LANE, since: 0, from: null },
        async () => {},
        () => {},
      ),
    ).toMatch(/no terminal/)
  })

  it('says it could not list rather than listing nothing, where a node could not say', async () => {
    const one = lane('$ ')
    const { shells, troubles } = await shellsOver(one)
    ;(shells as unknown as { doors: { boxes: () => Promise<string> } }).doors.boxes = async () =>
      'n_1: it did not answer'
    expect(await shells.list(me)).toMatchObject({ shells: [], why: 'unread' })
    expect(troubles[0]).toContain('it did not answer')
  })
})

describe('a Tade Server’s terminals to a phone', () => {
  const running: Server[] = []
  afterEach(async () => {
    for (const one of running.splice(0)) await one.close().catch(() => {})
  })

  it('offers a phone cleaned rows (`shells`) and never a lane’s raw bytes', async () => {
    const opened: string[] = []
    const lanes: Lanes = {
      boxes: async () => [{ task: 'pay/fix-refund', lanes: [{ lane: LANE, alive: true }] }],
      open: async (name, _mode, bytes) => {
        opened.push(name)
        queueMicrotask(() => bytes(new TextEncoder().encode('$ ')))
        return { write: () => {}, resize: () => {}, close: () => {} }
      },
    }
    const server = await Server.open({
      home: tmp('tade-server-shells-'),
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0, lanes },
    })
    running.push(server)
    const key = makeDeviceKey()
    const device = await server.linked!.enrol(server.owner, {
      key: key.publicKey,
      label: 'phone',
      kind: 'phone',
    })
    const client = new LinkClient({
      url: `http://127.0.0.1:${server.port}`,
      device: device.id,
      sign: (text) => signWith(key.privateKey, text),
    })
    client.connect()
    try {
      await client.ready()
      expect(client.welcome?.caps.shells).toBe(true)
      expect(client.welcome?.caps.terminal).toBe(false)
      expect(client.welcome?.why.terminal).toMatch(/cleaned rows/)
      const refused = await client.open(LANE, 'watch', { bytes: () => {} }).then(
        () => null,
        (error: unknown) => error,
      )
      expect(refused).toBeInstanceOf(TerminalRefused)
      expect(opened).toEqual([])
      const read = await client.read('here', { name: 'shells', task: 'here', n: null, query: '' })
      expect(read.refused).toBeNull()
      expect(ShellsSaid.parse(JSON.parse(read.body ?? 'null'))).toMatchObject({
        opens: false,
        mode: 'cleaned',
        shells: [],
      })
    } finally {
      await client.close()
    }
  })
})
