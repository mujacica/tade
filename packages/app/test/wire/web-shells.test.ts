import { type IncomingMessage, request } from 'node:http'
import type { LaneId } from '@tade/core'
import { LaneClosedError } from '@tade/drivers-core'
import type { ShellFrame, ShellLines, ShellRow } from '@tade/web'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { agentScreenOf, shellOf, typeableOf } from '../../src/wire/shell-lane.ts'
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

/**
 * The window harness's one deadline (`until` in `./harness.ts`), not a guess of
 * this file's own: a page reads a terminal again three of its last reads later,
 * so on a loaded laptop 400 rows took longer than the ten seconds that were here.
 */
async function until(is: () => boolean, what: () => string = () => ''): Promise<void> {
  const late = Date.now() + 45_000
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
      opens: true,
      // At this machine's own door: drawn from its own bytes by a VT on the page.
      mode: 'full',
      shells: [{ ...shell, project: 'app', task: '', name: 'terminal 1', agent: false }],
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
    // Typing lands on the prompt's line. Between `two\n` and the prompt the shell has left the
    // cursor on the empty row under the last line written (`cursor.back` of -1, the driver's
    // conformance suite), and a loaded runner can read that frame first: wait for the prompt.
    const last = () => stream.frames.at(-1) as ShellFrame
    await until(
      () => last().cursor.line < last().all,
      () => JSON.stringify({ cursor: last().cursor, all: last().all }),
    )
    expect(last().cursor.line).toBeLessThan(last().all)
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

    // Called something else, as the window's own Rename… does.
    const renamed = await act(one, { do: 'rename', ...shell, name: 'deploys' })
    expect(renamed.body).toMatchObject({ did: true, said: 'renamed' })
    const listed = await json<{ shells: ShellRow[] }>(one, '/api/shells')
    expect(listed.shells.map((row) => row.name)).toEqual(['deploys'])
    expect((await act(one, { do: 'rename', ...shell, name: 'deploys' })).body.did).toBe(false)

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
    // The terminal's opening is a `web_did` too and is written first: wait for the typing's own.
    let lines = ''
    const late = Date.now() + 5_000
    while (!lines.includes('"tool":"shell type"') && Date.now() < late) {
      lines = JSON.stringify(await waitFor(one.client, 'web_did'))
      if (!lines.includes('"tool":"shell type"')) await new Promise((done) => setTimeout(done, 10))
    }
    expect(lines).toContain('"tool":"shell type"')
    expect(lines).toContain(DEVICE)
    expect(lines).not.toContain('ce-only')
    expect(JSON.stringify(await one.client.events({}))).not.toContain('once-only')
  })

  it('opens where an agent works as one of its project’s terminals, pastes as the program asked, and shows no key', async () => {
    const one = await ready()
    const shell = await opened(one, one.task)
    expect(shell.id).toBe('app/terminals/1')
    expect((await opened(one, one.task)).id).toBe('app/terminals/2')
    expect(one.client.terminals('app')[0]?.name).toContain('shell')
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

  it('types into an agent’s own screen, counts the keys and writes down none, and never closes it', async () => {
    const one = await ready()
    await one.client.spawn({
      id: `${one.task}/agent` as LaneId,
      task: one.task as never,
      kind: 'agent',
      cwd: one.root,
      command: '/bin/sh',
      args: [],
      cols: 80,
      rows: 24,
      title: 'an agent',
    })
    const since = one.client.lane(`${one.task}/agent` as LaneId)?.startedAt ?? 0
    const agent = { id: `${one.task}/agent`, since }
    const list = await json<{ shells: ShellRow[] }>(one, '/api/shells')
    expect(list.shells).toEqual([
      { ...agent, project: 'app', task: one.task, name: 'an agent', agent: true, taken: false },
    ])
    const stream = await follow(one, agent.id, since)
    await until(() => stream.frames.length > 0)
    const typed = await type(one, agent, 'echo ag""ent-heard\r')
    expect(typed.body).toMatchObject({ did: true, said: 'typed' })
    await until(
      () => says(stream, 'agent-heard'),
      () => shown(stream).join('|'),
    )
    expect((await act(one, { do: 'resize', ...agent, cols: 70, rows: 20 })).body).toMatchObject({
      said: 'resized',
    })
    expect((await act(one, { do: 'close', ...agent })).body.error).toBe('not_offered')
    expect(one.client.lane(agent.id as LaneId)?.alive).toBe(true)
    // The line is written as the act is answered, so it is waited for rather than assumed.
    const typedLines = async () =>
      (await one.client.events({ types: ['web_did'] })).filter(
        (event) => event.detail?.tool === 'shell type',
      )
    let did = await typedLines()
    for (let n = 0; did.length === 0 && n < 3_000; n++) {
      await new Promise((done) => setTimeout(done, 10))
      did = await typedLines()
    }
    expect(did.map((event) => event.detail)).toEqual([
      expect.objectContaining({ about: agent.id, keys: 19, pasted: false, why: 'done' }),
    ])
    expect(JSON.stringify(await one.client.events({}))).not.toContain('ent-heard')
    const back = await json<ShellLines>(
      one,
      `/api/shell/lines?id=${agent.id}&since=${since}&before=3`,
    )
    expect(back.why).toBeNull()
  })

  it('does nothing to a shell that is not the one the page drew, or that is no shell', async () => {
    const one = await ready()
    const shell = await opened(one)
    expect((await type(one, { ...shell, since: shell.since - 1 }, 'x')).body.error).toBe('gone')
    // A server's lane beside the agent is neither a shell nor its screen.
    await one.client.spawn({
      id: `${one.task}/server` as LaneId,
      task: one.task as never,
      kind: 'server',
      cwd: one.root,
      command: '/bin/sh',
      args: ['-l'],
      cols: 80,
      rows: 24,
      title: 'a server',
    })
    const since = one.client.lane(`${one.task}/server` as LaneId)?.startedAt ?? 0
    const server = { id: `${one.task}/server`, since }
    expect((await type(one, server, 'x')).body.error).toBe('gone')
    expect((await act(one, { do: 'close', ...server })).body.error).toBe('gone')
    const lines = await json<ShellLines>(
      one,
      `/api/shell/lines?id=${server.id}&since=${since}&before=3`,
    )
    expect(lines).toMatchObject({ why: 'gone', lines: [] })
    const refused = await follow(one, server.id, since)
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

  it('is an agent’s own screen by its name and kind, whatever runs in it', () => {
    const agent = (id: string, over = {}) =>
      agentScreenOf({ id, kind: 'agent', alive: true, ...over } as never, open)
    expect(agent('app/fix/agent')).toEqual({ project: 'app', task: 'app/fix' })
    expect(agent('app/fix/agent', { kind: 'shell' })).toBeNull()
    expect(agent('app/fix/agent', { alive: false })).toBeNull()
    expect(agent('other/fix/agent')).toBeNull()
    expect(agent('app/fix/agent/more')).toBeNull()
    expect(agent('app/fix/agents')).toBeNull()
    expect(agent('remotes/vps/agent')).toBeNull()
    const typeable = (id: string, kind: string, args: string[]) =>
      typeableOf({ id, kind, alive: true, spec: { args } } as never, open)
    expect(typeable('app/fix/agent', 'agent', ['--mode', 'rpc'])).toEqual({
      project: 'app',
      task: 'app/fix',
      agent: true,
    })
    expect(typeable('app/fix/shell', 'shell', ['-l'])).toMatchObject({ agent: false })
    expect(typeable('app/fix/server', 'server', ['-l'])).toBeNull()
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

  const KEY = 'abcdEFGH1234abcdEFGH1234abcdEFGH1234abcd'
  const ECHO = 'echo past""ed; echo'
  const PRINTED = [`AWS_SECRET_ACCESS_KEY=${KEY.slice(0, 38)}`, 'cd']
  // The rows a 60-column terminal had, read from it before anything was cleaned:
  // a command pasted before the shell had drawn its prompt, which draws it again.
  const RECORDED: [string, string[], string[]][] = [
    [
      'bash on macOS, its prompt on a row of its own',
      [
        `${ECHO} AWS_SECRET_ACCESS_KEY=${KEY.slice(0, 18)}`,
        KEY.slice(18),
        `Box:tmp someone$ ${ECHO} AWS_SECRET_ACCESS_KEY=a`,
        KEY.slice(1),
        'pasted',
        ...PRINTED,
        'Box:tmp someone$',
      ],
      [
        `${ECHO} AWS_SECRET_ACCESS_KEY=…`,
        '…',
        `Box:tmp someone$ ${ECHO} AWS_SECRET_ACCESS_KEY=…`,
        '…',
        'pasted',
        'AWS_SECRET_ACCESS_KEY=…',
        '…',
        'Box:tmp someone$',
      ],
    ],
    [
      'bash on macOS, its prompt at the end of the key, and the key over its name',
      [
        `${ECHO} AWS_SECRET_ACCESS_KEY=${KEY.slice(0, 18)}`,
        `${KEY.slice(18)}Box:repo someone$ ${ECHO}`,
        KEY,
        'pasted',
        ...PRINTED,
        'Box:repo someone$',
      ],
      [
        `${ECHO} AWS_SECRET_ACCESS_KEY=…`,
        `… someone$ ${ECHO}`,
        '…',
        'pasted',
        'AWS_SECRET_ACCESS_KEY=…',
        '…',
        // Its first word ran on from the key above, so under that key's end it is not told from it.
        '… someone$',
      ],
    ],
    [
      'zsh on macOS, the name at the end of one row and its key on the next',
      [
        `${ECHO} AWS_SECRET_ACCESS_KEY=${KEY.slice(0, 18)}`,
        KEY.slice(18),
        `someone@Box /tmp % ${ECHO} AWS_SECRET_ACCESS_KEY`,
        `=${KEY}`,
        'pasted',
        ...PRINTED,
        'someone@Box /tmp %',
      ],
      [
        `${ECHO} AWS_SECRET_ACCESS_KEY=…`,
        '…',
        `someone@Box /tmp % ${ECHO} AWS_SECRET_ACCESS_KEY`,
        '=…',
        'pasted',
        'AWS_SECRET_ACCESS_KEY=…',
        '…',
        'someone@Box /tmp %',
      ],
    ],
  ]
  it.each(RECORDED)('show none of a key drawn twice: %s', (_, rows, out) => {
    expect(cleaned(rows, [], { widths: [60] })).toEqual(out)
    // Coloured, as a prompt and a row of it are, with every colour kept.
    const red = rows.map((row) => `\x1b[31m${row}\x1b[0m`)
    expect(cleaned(red, [], { widths: [60] })).toEqual(out.map((row) => `\x1b[31m${row}\x1b[0m`))
    // And every stretch of it, as a page further back is read from where it is.
    for (let to = 1; to <= rows.length; to += 1) {
      expect(cleaned(rows.slice(0, to), [], { widths: [60] })).toEqual(out.slice(0, to))
    }
  })

  const MADE = 'Zq9LmN4rT7wXy2KdVb8HgJ3sPf6c'
  /** Every two characters of the key, which nothing else here has. */
  const leaks = (rows: readonly string[]) =>
    Array.from({ length: MADE.length - 1 }, (_, n) => MADE.slice(n, n + 2)).filter((two) =>
      rows.join('\n').includes(two),
    )
  const wrapped = (line: string, cols: number) =>
    Array.from({ length: Math.ceil(line.length / cols) }, (_, n) =>
      line.slice(n * cols, (n + 1) * cols).trimEnd(),
    )
  const KINDS: [string, string][] = [
    ['one after a name', `API_KEY=${MADE}`],
    ['one after a name in a list', `"token": "${MADE}"`],
    ['a header’s', `Authorization: Bearer ${MADE}`],
    ['an issuer’s own', `sk-${MADE}`],
    ['another issuer’s', `ghp_${MADE}`],
    ['a Google key', `AIza${MADE}${MADE}`],
    ['a password in an address', `https://me:${MADE}@host.example`],
  ]
  it.each(KINDS)('show none of a key at any width, typed or printed: %s', (_, said) => {
    for (let cols = 20; cols <= 90; cols += 1) {
      const line = `me@host dir $ echo ${said}`
      // Typed: each character is a look at it, the cursor on its last row.
      for (let n = 1; n <= line.length; n += 1) {
        const rows = ['before', ...wrapped(line.slice(0, n), cols)]
        const out = cleaned(rows, [], { widths: [cols], open: rows.length - 1 })
        expect(leaks(out), `${cols} wide, ${line.slice(0, n)}`).toEqual([])
        expect(out[0]).toBe('before')
      }
      // Printed, with rows after it, where how wide the terminal is is not known.
      const rows = ['-'.repeat(cols), ...wrapped(said, cols), 'an ordinary line', 'me@host dir $']
      const out = cleaned(rows, [])
      expect(leaks(out), `${cols} wide`).toEqual([])
      expect(out).toHaveLength(rows.length)
      expect(out[0]).toBe(rows[0])
      expect(out.at(-1)).toBe('me@host dir $')
    }
  })

  it('show none but the first three characters of a known key as it is typed', () => {
    const known = [`one2-${MADE}`]
    for (let n = 4; n <= known[0]!.length; n += 1) {
      const rows = wrapped(`$ echo ${known[0]!.slice(0, n)}`, 24)
      expect(cleaned(rows, known, { widths: [24], open: rows.length - 1 }).join('')).toBe(
        n > 17 ? '$ echo ……' : '$ echo …',
      )
    }
  })

  it('show no private key whose own first line is wrapped', () => {
    const pem = [
      '-----BEGIN OPENSSH PRIVATE KEY-----',
      ...['Ab3+/Cd4Ab3+/Cd4Ab3+/Cd4Ab3+', 'Ef5='],
      '-----END OPENSSH PRIVATE KEY-----',
    ].flatMap((line) => wrapped(line, 24))
    const out = cleaned(['$ cat key', ...pem, '$ ls'], [], { widths: [24] })
    expect([out[0], out.at(-1)]).toEqual(['$ cat key', '$ ls'])
    expect(out.slice(1, -1).join('')).toMatch(/^…+$/)
  })

  it('leave ordinary rows as they were, with a key on the screen too', () => {
    const rows = [
      `export API_KEY=${MADE}`,
      'commit 3f9a1c2b7d8e6f5a4b3c2d1e0f9a8b7c6d5e4f3a',
      ' packages/web/src/screen.ts        | 198 ++++++++++++++++',
      'const token = readTokenFrom(env)',
      'function readTokenFrom(where) {',
      'GET https://localhost:3000/api/tokens?limit=20 200 12ms',
      '✓ 1234 tests passed in 12.4s',
      'me@host dir $ git status',
    ]
    expect(cleaned(rows, [], { widths: [60], open: rows.length - 1 })).toEqual([
      'export API_KEY=…',
      ...rows.slice(1, 3),
      'const token = …',
      ...rows.slice(4),
    ])
  })
})

// A terminal that keeps only so many lines, read without a real one behind it.
describe('a terminal read', () => {
  const ID = 'app/terminals/1'

  it('declares whether the machine opens project terminals, never inferring it from the lanes', () => {
    expect(made().shells.opens()).toBe(true)
    expect(made(100, Promise.resolve(), { user: 'u_1', owner: true }).shells.opens()).toBe(false)
  })

  function made(keep = 100, watching: Promise<void> = Promise.resolve(), scope: unknown = null) {
    let written: string[] = []
    // What the cursor is on the last row of.
    let typing: string[] = ['']
    let dropped = 0
    let heard = () => {}
    let ended = () => {}
    let alive = true
    let broke: Error | 'late' | null = null
    let cols = 40
    const troubles: string[] = []
    const rows = 10
    const client = {
      scope,
      lane: () => ({
        id: ID,
        kind: 'terminal',
        alive,
        startedAt: 1,
        title: '',
        spec: { args: ['-l'], cols, rows },
      }),
      lanes: () => [client.lane()],
      // As the workbench's does: what it prints is heard only once its first capture is back.
      watch: async (_id: string, on: () => void, opts: { onExit: () => void }) => {
        await watching
        heard = on
        ended = opts.onExit
        return { capture: '', stop: () => {} }
      },
      piece: async (_id: string, opts: { lines: number; before?: number }) => {
        if (broke === 'late') return new Promise<never>(() => {})
        if (broke !== null) throw broke
        const all = [...written, ...typing]
        const to = Math.min(all.length, opts.before ?? all.length)
        const from = Math.max(0, to - opts.lines)
        return {
          from,
          rows: all.slice(from, to),
          screen: {
            lines: all.length,
            rows,
            cursor: { back: 0, column: typing.at(-1)?.length ?? 0 },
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
      type(...rows: string[]) {
        typing = rows
        heard()
      },
      /** The rows drawn again at another width. */
      resize(to: number, ...rows: string[]) {
        cols = to
        written = rows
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

  it('reads again what it printed while it was still being watched for the first time', async () => {
    // A starting emulator thread answers the watch's first capture seconds late (CI run 47734764931).
    let watched = () => {}
    const one = made(100, new Promise((done) => (watched = done)))
    one.print('$')
    const first = await one.next(null)
    one.print('$ echo done', 'done', '$')
    watched()
    const next = await Promise.race([
      one.next(first),
      new Promise<null>((done) => setTimeout(() => done(null), 5_000)),
    ])
    expect(next?.lines.map((line) => line[1])).toContain('done')
    one.shells.stop()
  })

  const KEY = 'Zq9LmN4rT7wXy2KdVb8HgJ3sPf6c'
  const pieces = Array.from({ length: KEY.length - 1 }, (_, n) => KEY.slice(n, n + 2))
  const none = (of: ShellFrame | ShellLines) =>
    // The lines alone: a record's made-up name may have two of its characters.
    expect(pieces.filter((two) => JSON.stringify(of.lines).includes(two))).toEqual([])

  /** All of it, once a page is sent this row; every page before then has none of the key either. */
  async function whole(one: ReturnType<typeof made>, row: string): Promise<ShellFrame> {
    const late = Date.now() + 8_000
    for (;;) {
      const frame = await one.next(null)
      none(frame)
      if (frame.lines.some((line) => line[1] === row)) return frame
      if (Date.now() > late) throw new Error(`never: ${row} in ${JSON.stringify(frame.lines)}`)
      await new Promise((done) => setTimeout(done, 5))
    }
  }

  it('shows none of a key typed, drawn over its name, scrolled back to or at another width', async () => {
    const one = made(300)
    one.print(...numbered(0, 20))
    let last = await one.next(null)
    const line = `$ echo hello to everybody API_KEY=${KEY}`
    for (let n = 1; n <= line.length; n += 3) {
      const typed = line.slice(0, n)
      one.type(...(n <= 40 ? [typed] : [typed.slice(0, 40), typed.slice(40)]))
      last = await one.next(last)
      none(last)
    }
    // Drawn again with the key over its name, and nothing on the screen that says what it is.
    one.type('')
    one.clear()
    one.print(...numbered(0, 20), '$ echo hello to everybody', KEY, 'done')
    last = await one.next(last)
    none(last)
    // The page that resumes, and one that has none of it.
    last = await whole(one, 'done')
    const done = last.lines.findIndex((line) => line[1] === 'done')
    expect(last.lines[done - 1]?.[1]).toBe('…')
    expect(last.lines[done - 2]?.[1]).toBe('$ echo hello to everybody')
    one.print(...numbered(20, 120))
    last = await whole(one, 'line 139')
    const back = await one.shells.older(ID, 1, last.top)
    none(back)
    expect(back.lines[21]).toBe('…')
    expect(back.lines[20]).toBe('$ echo hello to everybody')
    // Narrower, its rows as they were: they end where the terminal was once.
    const wide = `${'-'.repeat(12)} TOKEN=${'Q8'.repeat(2)}`
    const other = 'Kx7VnQ2pRm5JtW9cYb4GdH6fLs3a'
    const first = `${wide}${other}`.slice(0, 40)
    one.resize(60, '='.repeat(60), first, `${wide}${other}`.slice(40), '$')
    last = await whole(one, '$')
    const rest = other.slice(first.length - wide.length)
    expect(rest.length).toBeGreaterThan(8)
    expect(JSON.stringify(last)).not.toContain(rest)
    expect(last.lines.map((line) => line[1]).slice(-3)).toEqual(['…', '$', ''])
    one.shells.stop()
  })

  it('shows none of a key to a page further back that meets the row being written', async () => {
    const one = made(300)
    one.print(...numbered(0, 20))
    one.type('$ export TOKEN=Zq9L')
    none(await one.shells.older(ID, 1, 20))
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
