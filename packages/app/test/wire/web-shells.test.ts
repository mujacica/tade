import { type IncomingMessage, request } from 'node:http'
import type { LaneId } from '@tade/core'
import { LaneClosedError } from '@tade/drivers-core'
import type { ShellFrame, ShellLines, ShellRow } from '@tade/web'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { shellOf } from '../../src/wire/shell-lane.ts'
import { cleaned, Shells } from '../../src/wire/web-shells.ts'
import {
  COOKIE,
  closeAll,
  DEVICE,
  type Machine,
  type MachineOptions,
  machine,
  paired,
  sendTo,
  waitFor,
} from './away-harness.ts'

// A terminal on the Desk, all the way through: a real shell in a real PTY,
// opened, typed into, resized, scrolled back and closed by real requests.

const SHELL = process.env.SHELL
beforeEach(() => {
  process.env.SHELL = '/bin/sh'
})
const streams: Stream[] = []
afterEach(async () => {
  for (const one of streams.splice(0)) one.end()
  await closeAll()
  process.env.SHELL = SHELL
})

let keys = 0
const act = (
  one: Machine,
  act: Record<string, unknown>,
  key = `key-${String(++keys).padStart(12, '0')}`,
) => sendTo(one.port, '/api/shell/act', { key, act })

async function ready(over: MachineOptions = {}): Promise<Machine> {
  const one = await machine(over)
  await paired(one.home, one.port)
  await one.away.open()
  return one
}

function get(
  one: Machine,
  path: string,
  headers: Record<string, string> = {},
): Promise<IncomingMessage> {
  return new Promise((done, failed) => {
    const asked = request(
      {
        host: '127.0.0.1',
        port: one.port,
        path,
        headers: { host: `127.0.0.1:${one.port}`, cookie: COOKIE, ...headers },
      },
      done,
    )
    asked.on('error', failed)
    asked.end()
  })
}

async function json<T>(one: Machine, path: string): Promise<T> {
  let said = ''
  for await (const chunk of await get(one, path)) said += chunk
  return JSON.parse(said) as T
}

interface Stream {
  frames: ShellFrame[]
  ids: string[]
  text: string
  end(): void
}

/** One page following a terminal. */
async function follow(one: Machine, id: string, since: number, last = ''): Promise<Stream> {
  const res = await get(
    one,
    `/api/shell/stream?id=${encodeURIComponent(id)}&since=${since}`,
    last === '' ? {} : { 'last-event-id': last },
  )
  expect(res.statusCode).toBe(200)
  const stream: Stream = { frames: [], ids: [], text: '', end: () => res.destroy() }
  let left = ''
  res.setEncoding('utf8')
  res.on('error', () => {})
  res.on('data', (chunk: string) => {
    stream.text += chunk
    left += chunk
    const whole = left.split('\n\n')
    left = whole.pop() ?? ''
    for (const frame of whole) {
      const data = /^data: (.*)$/m.exec(frame)?.[1]
      if (!/^event: shell$/m.test(frame) || data === undefined) continue
      stream.frames.push(JSON.parse(data) as ShellFrame)
      stream.ids.push(/^id: (.*)$/m.exec(frame)?.[1] ?? '')
    }
  })
  streams.push(stream)
  return stream
}

/** What a page that took every frame holds: each line by its number. */
function held(stream: Stream): Map<number, string> {
  const lines = new Map<number, string>()
  for (const frame of stream.frames) {
    if (frame.reset) lines.clear()
    for (const [at, text] of frame.lines) lines.set(at, text)
  }
  return lines
}
// biome-ignore lint/suspicious/noControlCharactersInRegex: the colours of a drawn row
const plain = (text: string) => text.replace(/\x1b\[[0-9;:]*m/g, '').trimEnd()
const shown = (stream: Stream) => [...held(stream).values()].map(plain)

/** A row that ends in it: the shell may have printed its prompt before it. */
const says = (stream: Stream, word: string) => shown(stream).some((row) => row.endsWith(word))

async function until(is: () => boolean, what: () => string = () => ''): Promise<void> {
  const late = Date.now() + 10_000
  while (!is()) {
    if (Date.now() > late) throw new Error(`never: ${is} ${what()}`)
    await new Promise((done) => setTimeout(done, 10))
  }
}

async function opened(one: Machine, task = ''): Promise<{ id: string; since: number }> {
  const answer = await act(one, { do: 'open', project: 'app', task, cols: 60, rows: 12 })
  expect(answer.status).toBe(200)
  const [id = '', since = ''] = String(answer.body.rev).split('@')
  return { id, since: Number(since) }
}

const type = (one: Machine, to: { id: string; since: number }, data: string, pasted = false) =>
  act(one, { do: 'type', ...to, data, pasted })

describe('a terminal on a page', () => {
  it('is opened, typed into, resized, followed again from where it was, and closed', async () => {
    const one = await ready()
    const shell = await opened(one)
    const list = await json<{ shells: ShellRow[]; why: null }>(one, '/api/shells')
    expect(list).toEqual({
      why: null,
      acts: true,
      shells: [{ ...shell, project: 'app', task: '', name: 'terminal 1' }],
    })
    const stream = await follow(one, shell.id, shell.since)
    await until(() => stream.frames.length > 0)
    expect(stream.frames[0]).toMatchObject({ reset: true, cols: 60, rows: 12, own: false })
    await type(one, shell, 'echo o""ne; echo tw""o\r')
    await until(
      () => says(stream, 'two'),
      () => shown(stream).join('|'),
    )
    expect(says(stream, 'one')).toBe(true)
    const last = stream.frames.at(-1) as ShellFrame
    expect(last.cursor.line).toBeLessThan(last.all)
    stream.end()

    // Away, it is typed into; back, what changed since is all that is sent.
    await type(one, shell, 'echo thr""ee\r')
    const again = await follow(one, shell.id, shell.since, stream.ids.at(-1))
    await until(() => says(again, 'three'))
    expect(again.frames[0]?.reset, 'nothing it held is sent again').toBe(false)
    expect(shown(again)).not.toContain('one')

    const sized = await act(one, { do: 'resize', ...shell, cols: 90, rows: 20 })
    expect(sized.body).toMatchObject({ did: true, said: 'resized' })
    await until(() => again.frames.at(-1)?.cols === 90 && again.frames.at(-1)?.rows === 20)
    expect((await act(one, { do: 'resize', ...shell, cols: 90, rows: 20 })).body.did).toBe(false)

    expect((await act(one, { do: 'close', ...shell })).body).toMatchObject({ said: 'closed' })
    await until(() => again.text.includes('event: over'))
    expect(again.text).toContain('This terminal is closed.')
    expect((await json<{ shells: ShellRow[] }>(one, '/api/shells')).shells).toEqual([])
  })

  it('types one act once however often it is sent, and writes down no word of it', async () => {
    const one = await ready()
    const shell = await opened(one)
    const stream = await follow(one, shell.id, shell.since)
    const typed = { do: 'type', ...shell, data: 'echo on""ce-only\r', pasted: false }
    const first = await act(one, typed, 'same-key-0000001')
    const second = await act(one, typed, 'same-key-0000001')
    expect([first.status, second.status]).toEqual([200, 200])
    const other = await act(one, { ...typed, data: 'rm x\r' }, 'same-key-0000001')
    expect(other.body.error).toBe('reused')
    await type(one, shell, 'echo do""ne\r')
    await until(
      () => says(stream, 'done'),
      () => stream.text,
    )
    expect(
      shown(stream).filter((row) => row.endsWith('once-only')),
      shown(stream).join('|'),
    ).toHaveLength(1)
    const lines = JSON.stringify(await waitFor(one.client, 'web_did'))
    expect(lines).toContain('"tool":"shell type"')
    expect(lines).toContain(DEVICE)
    expect(lines).not.toContain('ce-only')
    expect(JSON.stringify(await one.client.events({}))).not.toContain('once-only')
  })

  it('opens beside an agent, pastes as the program asked, and shows no key', async () => {
    const one = await ready()
    const shell = await opened(one, one.task)
    expect(shell.id).toBe(`${one.task}/shell`)
    expect((await opened(one, one.task)).id).toBe(`${one.task}/shell-2`)
    const stream = await follow(one, shell.id, shell.since)
    await type(
      one,
      shell,
      'echo past""ed; echo AWS_SECRET_ACCESS_KEY=abcdEFGH1234abcdEFGH1234abcdEFGH1234abcd',
      true,
    )
    await type(one, shell, '\r')
    await until(() => says(stream, 'pasted'))
    expect(stream.text).not.toContain('abcdEFGH1234')
  })

  it('reads further back a page at a time, meeting what the page holds', async () => {
    const one = await ready()
    const shell = await opened(one)
    const stream = await follow(one, shell.id, shell.since)
    await type(one, shell, 'i=0; while [ $i -lt 400 ]; do echo "row $i"; i=$((i+1)); done\r')
    await until(() => says(stream, 'row 399'))
    const frame = stream.frames.at(-1) as ShellFrame
    expect(frame.lines.length, 'a look is the screen and a little above').toBeLessThanOrEqual(60)
    const lines = held(stream)
    const top = frame.top
    const back = await json<ShellLines>(
      one,
      `/api/shell/lines?id=${shell.id}&since=${shell.since}&before=${top}`,
    )
    expect(back.why).toBeNull()
    expect(back.from + 200).toBe(top)
    expect(back.lines).toHaveLength(204)
    expect(plain(back.lines[200] ?? '')).toBe(plain(lines.get(top) ?? ''))
    const asked = await json<{ error: string }>(one, `/api/shell/lines?id=${shell.id}&before=3`)
    expect(asked.error).toBe('malformed')
  })

  it('does nothing to a shell that is not the one the page drew, or that is no shell', async () => {
    const one = await ready()
    const shell = await opened(one)
    expect((await type(one, { ...shell, since: shell.since - 1 }, 'x')).body.error).toBe('gone')
    await one.client.spawn({
      id: `${one.task}/agent` as LaneId,
      task: one.task as never,
      kind: 'agent',
      cwd: one.root,
      command: '/bin/sh',
      args: ['-l'],
      cols: 80,
      rows: 24,
      title: 'an agent',
    })
    const since = one.client.lane(`${one.task}/agent` as LaneId)?.startedAt ?? 0
    const agent = { id: `${one.task}/agent`, since }
    expect((await type(one, agent, 'x')).body.error).toBe('gone')
    expect((await act(one, { do: 'close', ...agent })).body.error).toBe('gone')
    const lines = await json<ShellLines>(
      one,
      `/api/shell/lines?id=${agent.id}&since=${since}&before=3`,
    )
    expect(lines).toMatchObject({ why: 'gone', lines: [] })
    const refused = await follow(one, agent.id, since)
    await until(() => refused.text.includes('event: over'))
    expect(
      (await act(one, { do: 'open', project: 'other', task: '', cols: 60, rows: 12 })).body.error,
    ).toBe('no_such')
    expect(
      (await act(one, { do: 'open', project: 'app', task: 'other/x', cols: 60, rows: 12 })).body
        .error,
    ).toBe('not_offered')
    expect(
      (await act(one, { do: 'open', project: 'app', task: '', cols: 5, rows: 12 })).body.error,
    ).toBe('malformed')
  })

  it('cannot be acted on with acting off, and still is read', async () => {
    const one = await ready({ acting: false })
    const at = await one.client.openTerminal({ project: 'app', cols: 60, rows: 12 })
    expect((await act(one, { do: 'close', id: at.id, since: at.startedAt })).status).toBe(404)
    const stream = await follow(one, at.id, at.startedAt)
    await until(() => stream.frames.length > 0)
  })

  it('gets its size back once no page has it open, and not a size somebody gave it since', async () => {
    const one = await ready()
    const at = await one.client.openTerminal({ project: 'app', cols: 70, rows: 15 })
    const shell = { id: at.id, since: at.startedAt }
    const size = () => {
      const { cols, rows } = one.client.lane(at.id as LaneId)?.spec ?? {}
      return [cols, rows]
    }
    const stream = await follow(one, shell.id, shell.since)
    await until(() => stream.frames.length > 0)
    await act(one, { do: 'resize', ...shell, cols: 40, rows: 10 })
    await act(one, { do: 'resize', ...shell, cols: 41, rows: 11 })
    expect(size()).toEqual([41, 11])
    stream.end()
    await until(() => size()[0] === 70)
    expect(size()).toEqual([70, 15])
    const again = await follow(one, shell.id, shell.since)
    await act(one, { do: 'resize', ...shell, cols: 40, rows: 10 })
    await one.client.resize(at.id as LaneId, 100, 30)
    again.end()
    await one.away.stop()
    expect(size()).toEqual([100, 30])
  })
})

describe('which lanes are somebody’s own shell', () => {
  const open = new Set(['app'])
  const lane = (id: string, over = {}) =>
    shellOf({ id, kind: 'shell', alive: true, spec: { args: ['-l'] }, ...over } as never, open)

  it('is told by its name, its kind and what runs in it', () => {
    expect(lane('app/fix/shell')).toEqual({ project: 'app', task: 'app/fix' })
    expect(lane('app/fix/shell-12')).toEqual({ project: 'app', task: 'app/fix' })
    expect(lane('app/terminals/3', { kind: 'terminal' })).toEqual({ project: 'app', task: '' })
    // A sign-in is run in a lane named as a shell is, and what runs in it is not one.
    expect(lane('app/fix/shell', { spec: { args: ['-lc', 'login'] } })).toBeNull()
    expect(lane('tade/sign-in/shell')).toBeNull()
    expect(lane('remotes/vps/1', { kind: 'terminal' })).toBeNull()
    expect(lane('app/fix/agent')).toBeNull()
    expect(lane('app/terminals/3')).toBeNull()
    expect(lane('app/fix/shell', { alive: false })).toBeNull()
    expect(lane('app/fix/shell/more')).toBeNull()
  })
})

describe('keys in rows', () => {
  it('leave as many rows as there were, with every row of a key hidden', () => {
    // A row the terminal wrapped is as wide as it is.
    const rows = ['before', 'the key is my-known-', 'key-value', 'after']
    const out = cleaned(rows, ['my-known-key-value'])
    expect(out).toHaveLength(4)
    expect(out.join('')).not.toContain('key-value')
    expect([out[0], out[3]]).toEqual(['before', 'after'])
    const pem = [
      'a',
      '-----BEGIN PRIVATE KEY-----',
      'AAAA',
      'BBBB',
      '-----END PRIVATE KEY-----',
      'b',
    ]
    const without = cleaned(pem, [])
    expect(without).toHaveLength(6)
    expect(without.join('')).not.toMatch(/AAAA|BBBB/)
    expect(cleaned([], [])).toEqual([])
  })
})

// A terminal that keeps only so many lines, read without a real one behind it.
describe('a terminal read', () => {
  const ID = 'app/terminals/1'
  function made(keep = 100) {
    let written: string[] = []
    let dropped = 0
    let heard = () => {}
    let ended = () => {}
    let alive = true
    let broke: Error | 'late' | null = null
    const troubles: string[] = []
    const rows = 10
    const client = {
      lane: () => ({
        id: ID,
        kind: 'terminal',
        alive,
        startedAt: 1,
        title: '',
        spec: { args: ['-l'], cols: 40, rows },
      }),
      lanes: () => [client.lane()],
      watch: async (_id: string, on: () => void, opts: { onExit: () => void }) => {
        heard = on
        ended = opts.onExit
        return { capture: '', stop: () => {} }
      },
      piece: async (_id: string, opts: { lines: number; before?: number }) => {
        if (broke === 'late') return new Promise<never>(() => {})
        if (broke !== null) throw broke
        const all = [...written, '']
        const to = Math.min(all.length, opts.before ?? all.length)
        const from = Math.max(0, to - opts.lines)
        return {
          from,
          rows: all.slice(from, to),
          screen: {
            lines: all.length,
            rows,
            cursor: { back: 0, column: 0 },
            scrolling: 'window' as const,
            pointing: false,
          },
        }
      },
    }
    const shells = new Shells({
      client: client as never,
      projects: () => new Set(['app']),
      worktreeOf: () => null,
      nameOf: (task) => task,
      acting: () => true,
      known: () => [],
      moved: () => {},
      trouble: (err) => troubles.push(err.message),
      now: () => Date.now(),
    })
    return {
      shells,
      troubles,
      print(...lines: string[]) {
        written.push(...lines)
        if (written.length > keep) {
          dropped += written.length - keep
          written = written.slice(-keep)
        }
        heard()
      },
      clear() {
        written = []
        heard()
      },
      breaks: (how: Error | 'late' | null) => {
        broke = how
      },
      end() {
        alive = false
        ended()
      },
      next: (cursor: { record: string; rev: number } | null) =>
        shells.follow(ID, 1, cursor, new AbortController().signal) as Promise<ShellFrame>,
    }
  }
  const numbered = (from: number, n: number) =>
    Array.from({ length: n }, (_, k) => `line ${from + k}`)
  const textAt = (frame: ShellFrame, at: number) => frame.lines.find((one) => one[0] === at)?.[1]

  it('keeps each line its number when its oldest lines go', async () => {
    const one = made(100)
    one.print(...numbered(0, 100))
    const first = await one.next(null)
    expect([first.all, first.reset, textAt(first, 99)]).toEqual([101, true, 'line 99'])
    one.print(...numbered(100, 5))
    const second = await one.next(first)
    expect([second.all, second.reset]).toEqual([106, false])
    expect(second.lines.map((line) => line[1])).toEqual([...numbered(100, 5), ''])
    const back = await one.shells.older(ID, 1, second.top)
    expect(back.from, 'the first five have gone').toBe(5)
    expect(back.lines[0]).toBe('line 5')
    expect(back.lines.slice(-4)).toEqual(numbered(second.top, 4))
    expect(await one.shells.older(ID, 1, 5)).toEqual({ why: null, from: 5, lines: [] })
    one.shells.stop()
  })

  it('is begun again where what was above the screen is something else', async () => {
    const one = made(100)
    one.print(...numbered(0, 100))
    const first = await one.next(null)
    one.print(...numbered(5_000, 90))
    const flood = await one.next(first)
    expect(flood.reset).toBe(true)
    one.clear()
    const cleared = await one.next(flood)
    expect([cleared.reset, cleared.all < flood.all]).toEqual([true, true])
    // A page that holds another reading of it is sent the whole.
    expect((await one.next({ record: 'other', rev: 1 })).reset).toBe(true)
    one.shells.stop()
  })

  it('says it could not be read, and is read again once it can be', async () => {
    const one = made()
    one.breaks(new Error('the driver is gone'))
    expect(await one.shells.follow(ID, 1, null, new AbortController().signal)).toEqual({
      why: 'unread',
    })
    expect((await one.shells.older(ID, 1, 4)).why).toBe('unread')
    expect(one.troubles[0]).toBe(`the away view could not read ${ID}: the driver is gone`)
    one.breaks(null)
    let got: ShellFrame | { why: string } = { why: 'unread' }
    const late = Date.now() + 8_000
    while (got.why !== null && Date.now() < late) {
      got = await one.next(null)
      await new Promise((done) => setTimeout(done, 20))
    }
    expect(got.why).toBeNull()
    one.breaks(new LaneClosedError(ID as LaneId))
    expect((await one.shells.older(ID, 1, 4)).why).toBe('gone')
    one.end()
    expect(await one.next(got as ShellFrame)).toEqual({ why: 'gone' })
    expect(await one.shells.follow(ID, 1, null, AbortSignal.abort())).toEqual({ why: 'gone' })
    one.shells.stop()
  })

  it('does not wait for a driver that does not answer', async () => {
    const one = made()
    one.breaks('late')
    expect((await one.shells.older(ID, 1, 4)).why).toBe('unread')
    one.shells.stop()
  })
})
