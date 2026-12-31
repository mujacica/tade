import type { LinkAt } from '@tade/web'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { AwayBackend, NOT_TERMINAL_AWAY } from '../../src/wire/away-link.ts'
import { repaintOf, Shells } from '../../src/wire/web-shells.ts'

// What a device may do to an agent's own screen, and which socket is shown a
// lane's own bytes (decided 30 Dec): at this machine's own door a device is the
// window's keyboard, as the TUI is; from anywhere else an agent's screen is
// watched until its keyboard is taken, the taking is its own act, and turning
// acting off gives every take back and ends the follows that held one.

const AGENT = 'app/fix/agent'
const SHELL = 'app/terminals/1'

function made() {
  let acting = true
  const typed: string[] = []
  let heard = () => {}
  const lanes = [
    {
      id: AGENT,
      kind: 'agent',
      alive: true,
      startedAt: 5,
      title: 'fix',
      spec: { cols: 80, rows: 10 },
    },
    {
      id: SHELL,
      kind: 'terminal',
      alive: true,
      startedAt: 7,
      title: '',
      spec: { args: ['-l'], cols: 80, rows: 10 },
    },
  ]
  const client = {
    lane: (id: string) => lanes.find((one) => one.id === id) ?? null,
    lanes: () => lanes,
    watch: async (_id: string, on: () => void) => {
      heard = on
      return { snapshot: '', cols: 80, rows: 10, stop: () => {} }
    },
    piece: async () => ({
      from: 0,
      rows: ['$ ready'],
      screen: { lines: 1, rows: 10, cursor: { back: 0, column: 7 }, scrolling: 'window' as const },
    }),
    write: async (_id: string, data: string) => {
      typed.push(data)
    },
    paste: async () => {},
    resize: async () => {},
  }
  const shells = new Shells({
    client: client as never,
    projects: () => new Set(['app']),
    worktreeOf: () => null,
    nameOf: (task) => task,
    acting: () => acting,
    known: () => [],
    moved: () => {},
    trouble: () => {},
    now: () => Date.now(),
  })
  return {
    shells,
    typed,
    print: () => heard(),
    actingOff() {
      acting = false
    },
  }
}

const phone = { how: 'remote' as const, device: 'd_phone' }
const agentAt = { id: AGENT, since: 5 }

describe('an agent’s keyboard from a device', () => {
  it('is watched from away until it is taken, and typed into once it is', async () => {
    const one = made()
    await expect(
      one.shells.act({ do: 'type', ...agentAt, data: 'ls', pasted: false }, phone),
    ).rejects.toThrow(/take the agent’s keyboard/)
    expect(await one.shells.act({ do: 'take', ...agentAt }, phone)).toMatchObject({
      did: true,
      said: 'taken',
    })
    expect((await one.shells.act({ do: 'take', ...agentAt }, phone)).did).toBe(false)
    expect(one.shells.list('d_phone').find((row) => row.id === AGENT)?.taken).toBe(true)
    // The read carries the agent row marked as such; Away's Terminals list filters it on the device.
    expect(one.shells.list('d_phone').find((row) => row.id === AGENT)?.agent).toBe(true)
    expect(one.shells.list('d_phone').some((row) => row.id === SHELL)).toBe(true)
    // Somebody else's device holds nothing for having been near it.
    expect(one.shells.list('d_other').find((row) => row.id === AGENT)?.taken).toBe(false)
    expect(
      await one.shells.act({ do: 'type', ...agentAt, data: 'ls', pasted: false }, phone),
    ).toMatchObject({ said: 'typed' })
    expect(one.typed).toEqual(['ls'])
    expect(await one.shells.act({ do: 'let go', ...agentAt }, phone)).toMatchObject({
      said: 'given back',
    })
    await expect(
      one.shells.act({ do: 'type', ...agentAt, data: 'x', pasted: false }, phone),
    ).rejects.toThrow()
  })

  it('is the window’s own keyboard at this machine’s door, as the TUI is', async () => {
    const one = made()
    expect(
      await one.shells.act({ do: 'type', ...agentAt, data: 'ls', pasted: false }, phone, true),
    ).toMatchObject({ said: 'typed' })
  })

  it('takes only an agent’s: a shell is a shell, typed into from anywhere', async () => {
    const one = made()
    await expect(one.shells.act({ do: 'take', id: SHELL, since: 7 }, phone)).rejects.toThrow(
      /only an agent’s keyboard/,
    )
    expect(
      await one.shells.act({ do: 'type', id: SHELL, since: 7, data: 'ls', pasted: false }, phone),
    ).toMatchObject({ said: 'typed' })
  })

  it('is given back when acting is turned off, and the follow that held it ends let go', async () => {
    const one = made()
    await one.shells.act({ do: 'take', ...agentAt }, phone)
    const signal = new AbortController().signal
    const first = await one.shells.follow(AGENT, 5, null, signal, 'd_phone')
    expect(first.why).toBeNull()
    const waiting = one.shells.follow(
      AGENT,
      5,
      first.why === null ? { record: first.record, rev: first.rev } : null,
      signal,
      'd_phone',
    )
    one.actingOff()
    one.shells.actingChanged()
    expect(await waiting).toEqual({ why: 'let go' })
    expect(one.shells.holds(AGENT, 5, 'd_phone')).toBe(false)
    // Said once: a page that follows again is shown the screen, not told twice.
    const again = await one.shells.follow(AGENT, 5, null, signal, 'd_phone')
    expect(again.why).toBeNull()
  })
})

describe('a full terminal’s start', () => {
  it('clears, draws the rows with their colour and puts the cursor where typing appears', () => {
    const drawn = repaintOf({
      rows: ['one', '\x1b[31mtwo\x1b[0m', '$ '],
      height: 2,
      cursor: { line: 2, column: 2 },
    })
    expect(drawn.startsWith('\x1b[0m\x1b[2J\x1b[3J\x1b[H')).toBe(true)
    expect(drawn).toContain('one\x1b[0m\r\n\x1b[31mtwo')
    // The third row is the screen's second: the cursor goes on it.
    expect(drawn.endsWith('\x1b[2;3H')).toBe(true)
  })
})

describe('which socket is shown a lane’s own bytes', () => {
  const backend = (shells: boolean) =>
    new AwayBackend({
      home: tmp('tade-shell-door-'),
      passkeyMs: () => 0,
      epoch: () => 'e1',
      journal: { read: async () => [], subscribe: () => () => {} },
      server: () => null,
      own: () => null,
      asked: () => {},
      ...(shells
        ? {
            shells: {
              follow: async () => ({ why: 'off' as const }),
              older: async (_id: string, _since: number, before: number) => ({
                why: 'off' as const,
                from: before,
                lines: [],
              }),
              lane: async () => 'none',
            },
          }
        : {}),
    })
  const here: LinkAt = {
    at: 'http://127.0.0.1:7654',
    origin: { scheme: 'http', host: '127.0.0.1', listener: 'loopback' },
  }
  const lan: LinkAt = {
    at: 'https://mac.local:7654',
    origin: { scheme: 'https', host: 'mac.local', listener: 'public' },
  }
  const proxied: LinkAt = {
    at: 'https://mac.example.ts.net',
    origin: { scheme: 'https', host: 'mac.example.ts.net', listener: 'loopback' },
  }
  const asker = (door: LinkAt, kind: 'local' | 'phone' = 'phone') => ({
    user: 'u_1',
    device: 'd_1',
    kind,
    door,
  })

  it('is this machine’s own door alone, whatever the device calls itself', () => {
    const one = backend(true)
    expect(one.capabilities.terminal).toBe(true)
    expect(one.capabilities.shells).toBe(true)
    expect(one.terminalFor(asker(here))).toBe(true)
    expect(one.terminalFor(asker(lan, 'local'))).toBe(NOT_TERMINAL_AWAY)
    // A proxy in front of the loopback listener is somebody else's door.
    expect(one.terminalFor(asker(proxied, 'local'))).toBe(NOT_TERMINAL_AWAY)
    expect(one.terminalFor({ user: 'u_1', device: 'd_1', kind: 'local' })).toBe(NOT_TERMINAL_AWAY)
  })

  it('is no terminal and no shells where the window shows none', () => {
    const one = backend(false)
    expect(one.capabilities.terminal).toBe(false)
    expect(one.capabilities.shells).toBe(false)
    expect(one.capabilities.why.shells).toBeTruthy()
    expect(one.terminalFor(asker(here))).not.toBe(true)
  })
})
