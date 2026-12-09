import { describe, expect, it } from 'vitest'
import type { ServerActed, ServerHeld, ServerSource } from '../../src/servers.ts'
import { type FakeTerminal, screenOf, until, windowUnderTest } from './harness.ts'
import { pressRow } from './standing-there.ts'

// A Tade Server this machine is linked to, in the window's project list
// (design §8.5), through the whole window: its name and its projects along
// the top after this machine's, its tasks down the side once a tab is pressed,
// an agent there opened on its conversation, and acted on — parked from its
// menu, steered from enter. The server is a source handed over as the CLI
// hands one, so nothing here dials anybody.

const at = (second: number) => new Date(Date.UTC(2026, 11, 9, 12, 0, second)).toISOString()

const NEXT: ServerHeld = {
  name: 'next',
  link: 'live',
  said: null,
  asOf: Date.UTC(2026, 11, 9, 12, 1),
  lines: [
    { seq: 1, ts: at(1), type: 'task_created', task: 'shop/refund', detail: {} },
    { seq: 2, ts: at(2), type: 'turn_started', task: 'shop/refund', detail: {} },
    {
      seq: 3,
      ts: at(3),
      type: 'said',
      task: 'shop/refund',
      detail: {},
      message: {
        conversation: 'agent:shop/refund',
        role: 'person',
        author: 'u_1',
        surface: 'desk',
        text: 'look at the double charge first',
      },
    },
  ],
}

/** One act the window asked of the server: its verb, its body, and whether it asked for the passkey. */
interface Asked {
  verb: string
  body: Record<string, unknown>
  pressed: boolean
}

function source(
  held: readonly ServerHeld[],
): ServerSource & { opened: number; closed: number; asked: Asked[] } {
  return {
    opened: 0,
    closed: 0,
    asked: [],
    open() {
      this.opened++
    },
    held: () => held,
    async act(_server, verb, body, press): Promise<ServerActed> {
      this.asked.push({ verb, body, pressed: press !== undefined })
      return { outcome: { did: true, rev: 'r2', said: `${verb} done there` }, refused: null }
    },
    async close() {
      this.closed++
    },
  }
}

/** The same server, saying where its task and project stand on every line, as a held Tade does. */
const STANDING: ServerHeld = {
  ...NEXT,
  lines: NEXT.lines.map((line) => ({ ...line, now: { task: 'r1', project: 'p1' } })),
}

describe('a linked server in the project list', () => {
  let terminal: FakeTerminal
  const wired = windowUnderTest((one) => {
    terminal = one.terminal
  })
  const rows = () => screenOf(terminal.written)
  const top = () => rows()[0] ?? ''
  const said = (what: string) => () => `${what}, where the screen shows:\n${rows().join('\n')}`

  it('names the server and its projects along the top, and opens an agent there on its conversation', async () => {
    const servers = source([NEXT])
    await wired.start({ linkedServers: servers })
    await until(said('the server along the top'), () => top().includes('next'), 20_000)
    expect(servers.opened).toBe(1)
    // A server's orchestrator has no tab of its own here: it is talked to at its desk.
    expect(rows().some((row) => row.includes('[ orchestrator ]   next'))).toBe(false)

    // Its projects are its chip's menu where the row has no room for their tabs.
    wired.click(top().indexOf('next') + 1, 0)
    await until(said('its projects in the menu'), () =>
      rows()
        .slice(1)
        .some((row) => row.includes('shop')),
    )
    const project = wired.find('shop')
    wired.click(project.col + 1, project.row)
    // Its own agent, not this machine's `refunds`.
    await until(said('its agents down the side'), () => /refund(?!s)/.test(wired.sidebar()), 20_000)

    pressRow(wired, 'refund')
    await until(
      said('its conversation in the pane'),
      () => rows().some((row) => row.includes('look at the double charge first')),
      20_000,
    )
    expect(rows().some((row) => row.includes('u_1 · desk'))).toBe(true)
  })

  /** Right-click a row down the side: its menu, as a right-click on an agent here opens it. */
  function menuOf(label: string): void {
    const at = wired.find(label)
    terminal.press(`\x1b[<2;${at.col + 2};${at.row + 1}M`)
    terminal.press(`\x1b[<2;${at.col + 2};${at.row + 1}m`)
  }

  it('acts on an agent there — a park from its menu, a sentence steered from enter — with the `was` it sent', async () => {
    const servers = source([STANDING])
    await wired.start({ linkedServers: servers })
    await until(said('the server along the top'), () => top().includes('next'), 20_000)
    wired.click(top().indexOf('next') + 1, 0)
    await until(said('its projects in the menu'), () =>
      rows()
        .slice(1)
        .some((row) => row.includes('shop')),
    )
    const project = wired.find('shop')
    wired.click(project.col + 1, project.row)
    await until(said('its agents down the side'), () => /refund(?!s)/.test(wired.sidebar()), 20_000)

    menuOf('refund')
    await until(said('its menu'), () => rows().some((row) => row.includes('Park')), 20_000)
    const park = wired.find('Park')
    wired.click(park.col + 1, park.row)
    await until(said('the park asked there'), () =>
      servers.asked.some((one) => one.verb === 'park'),
    )
    expect(servers.asked[0]).toMatchObject({
      verb: 'park',
      body: { task: 'shop/refund', was: 'r1', rev: 3, parked: true },
      pressed: false,
    })
    expect(typeof servers.asked[0]?.body.key).toBe('string')
    await until(said('what came of it'), () =>
      rows().some((row) => row.includes('next: park done there')),
    )

    // Enter on it: no terminal here, the line that steers it.
    pressRow(wired, 'refund')
    await until(said('its conversation'), () =>
      rows().some((row) => row.includes('look at the double charge first')),
    )
    terminal.press('\r')
    await until(said('the steer line'), () =>
      rows().some((row) => row.includes('Tell shop/refund on next')),
    )
    terminal.press('refund it twice')
    terminal.press('\r')
    await until(said('the steer asked there'), () =>
      servers.asked.some((one) => one.verb === 'steer'),
    )
    expect(servers.asked.find((one) => one.verb === 'steer')?.body).toMatchObject({
      task: 'shop/refund',
      was: 'r1',
      said: 'refund it twice',
    })
  })
})
