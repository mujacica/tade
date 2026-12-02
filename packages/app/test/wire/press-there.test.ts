import { rm } from 'node:fs/promises'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { type Answer, LinkError } from '@tade/remotes-core'
import { type FarAgent, type FarEnd, startFarEnd } from '@tade/remotes-core/far'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  maybeDone,
  NotKnown,
  PRESS_MS,
  pressed,
  type pressThere,
} from '../../src/wire/press-there.ts'
import { type FakeTerminal, screenOf, until, windowUnderTest } from './harness.ts'
import { standingThere } from './standing-there.ts'

// A press on another machine's agent whose answer is late: that machine did
// it, and then its Tade answered nothing for a while. The window says it may be
// done and checks, with the press's own key, until that machine says — and
// never that its Tade is not open, nor offers the same press again meanwhile.

const DOOR: FarAgent = { task: 'tade/door', title: 'Doorbell', lane: 'stopped' }
const OTHER: FarAgent = { task: 'tade/other', title: 'Otherone', lane: 'stopped' }

/** The way to a far end, which can have every answer thrown away, and then nothing pass at all. */
async function between(port: number) {
  const open = new Set<Socket>()
  let deaf = false
  const server: Server = createServer((near) => {
    const far = connect({ host: '127.0.0.1', port })
    for (const one of [near, far]) {
      open.add(one)
      one.on('error', () => {})
      one.on('close', () => {
        open.delete(one)
        near.destroy()
        far.destroy()
      })
    }
    near.on('data', (bytes: Buffer) => {
      if (!deaf) far.write(bytes)
    })
    far.on('data', (bytes: Buffer) => {
      if (!deaf) near.write(bytes)
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()))
  const address = server.address()
  return {
    port: typeof address === 'object' && address !== null ? address.port : 0,
    /** Nothing passes either way: a Tade that is blocked. */
    deafen: () => {
      deaf = true
    },
    /** It answers again — and what was open before is cut, as a link that dropped is. */
    hear: () => {
      deaf = false
      for (const one of open) one.destroy()
    },
    close: async () => {
      for (const one of open) one.destroy()
      await new Promise<void>((done) => server.close(() => done()))
    },
  }
}

describe('a press on another machine whose answer is late', () => {
  let terminal: FakeTerminal
  const closing: (() => Promise<unknown>)[] = []
  const wired = windowUnderTest((one) => {
    terminal = one.terminal
  })
  afterEach(async () => {
    for (const close of closing.splice(0).reverse()) await close()
  })
  const rows = () => screenOf(terminal.written)
  const text = () =>
    rows()
      .join(' ')
      .replace(/[│┃\s]+/g, ' ')
  const said = (what: string) => () => `${what}, where the screen shows:\n${rows().join('\n')}`

  async function standing(): Promise<{ far: FarEnd; way: Awaited<ReturnType<typeof between>> }> {
    const far = await startFarEnd({ projects: ['tade'] })
    closing.push(
      () => rm(far.home, { recursive: true, force: true }),
      () => far.close(),
    )
    far.show(['tade'], {}, [DOOR, OTHER])
    const way = await between(far.port)
    closing.push(() => way.close())
    await standingThere(wired, far, { through: way.port })
    await until(said('its agents'), () => text().includes('Doorbell'), 20_000)
    return { far, way }
  }

  it('says it may be done and checks, and closes the question once that machine says it was', async () => {
    const { far, way } = await standing()
    const lines = rows()
    const at = lines.findIndex((line, n) => n > 0 && line.slice(0, 25).includes('Doorbell'))
    const col = (lines[at] ?? '').indexOf('Doorbell')
    terminal.press(`\x1b[<2;${col + 2};${at + 1}M`)
    terminal.press(`\x1b[<2;${col + 2};${at + 1}m`)
    await until(said('its menu'), () => text().includes('Remove agent'), 20_000)
    const item = wired.find('Remove agent')
    wired.click(item.col + 1, item.row)
    await until(said('the question'), () => text().includes('Keep it'), 20_000)
    // Removed there the moment it is asked — and then its Tade answers nothing.
    const asked = far.acted.length
    const watch = setInterval(() => {
      if (far.acted.length > asked) {
        way.deafen()
        far.show(['tade'], {}, [OTHER])
        clearInterval(watch)
      }
    }, 1)
    closing.push(async () => clearInterval(watch))
    const button = wired.find('[ Remove')
    wired.click(button.col + 3, button.row)
    await until(
      said('it being checked'),
      () => text().includes('it may be done there, checking'),
      20_000,
    )
    expect(text()).not.toContain('not open')
    way.hear()
    await until(said('the question answered'), () => !text().includes('checking'), 30_000)
    await until(said('it gone'), () => !text().includes('Doorbell'), 20_000)
    expect(far.acted.filter((one) => one.verb === 'remove')).toHaveLength(1)
  })
})

describe('what is known of a press there', () => {
  const press = (
    answers: (n: number) => Promise<Answer>,
    over: Partial<Parameters<typeof pressThere>[0]> = {},
  ) => {
    const bodies: Record<string, unknown>[] = []
    const checking: string[] = []
    const went = pressed({
      machine: 'ipax',
      reach: () => ({
        live: true,
        remote: { name: 'ipax' } as never,
        link: {
          request: async (_name: string, _path: string, body: Record<string, unknown>) => {
            bodies.push(body)
            return answers(bodies.length)
          },
        } as never,
      }),
      path: '/api/act/stop',
      body: () => ({ key: 'one', rev: bodies.length }),
      checking: (text) => checking.push(text),
      ...over,
    })
    return { went, bodies, checking }
  }
  const OK: Answer = { status: 200, body: { said: 'stopped it' } }

  afterEach(() => {
    vi.useRealTimers()
  })

  it('is asked again with its one key, and the newest picture, until it is answered', async () => {
    const { went, bodies, checking } = press(async (n) => {
      if (n === 1)
        throw new LinkError('failed', 'the connection to ipax dropped before it answered')
      if (n === 2) return { status: 409, body: { error: 'stale' } }
      return OK
    })
    expect(await went).toEqual(OK)
    expect(bodies.map((one) => one.key)).toEqual(['one', 'one', 'one'])
    expect(bodies.map((one) => one.rev)).toEqual([0, 1, 2])
    expect(checking).toEqual(['ipax has not answered yet: it may be done there, checking…'])
  })

  it('is a refusal where that machine refused it, and nothing done where nothing reached it', async () => {
    const no: Answer = { status: 409, body: { error: 'gone', said: 'it moved on' } }
    expect(await press(async () => no).went).toEqual(no)
    const { went, bodies } = press(async () => {
      throw new LinkError('failed', 'ipax is down: no route', false)
    })
    await expect(went).rejects.toThrow('ipax is down: no route, so nothing was done there')
    expect(bodies).toHaveLength(1)
  })

  it('is never said not to be done where nobody can know', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const { went } = press(async () => {
      throw new LinkError('timed out', 'ipax did not answer within 15s')
    })
    const said = went.catch((err: Error) => err)
    await vi.advanceTimersByTimeAsync(PRESS_MS + 5_000)
    const err = await said
    expect(err).toBeInstanceOf(NotKnown)
    expect(String(err)).toContain('it may have been done there')
    expect(String(err)).not.toContain('not open')
    // A record half written there says the same each time, so it is said at once.
    vi.useRealTimers()
    const unsure = press(async () => ({ status: 409, body: { error: 'unsure' } }))
    await expect(unsure.went).rejects.toBeInstanceOf(NotKnown)
    expect(unsure.bodies).toHaveLength(1)
  })

  it('is perhaps done for a write with no key, and not done where nothing arrived', () => {
    const dropped = new LinkError('failed', 'the connection to ipax dropped before it answered')
    expect(maybeDone(dropped, 'ipax').message).toContain('it may have been done there')
    const down = new LinkError('failed', 'ipax is down', false)
    expect(maybeDone(down, 'ipax').message).toBe('ipax is down, so nothing was done there')
  })
})
