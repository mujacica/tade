import { describe, expect, it } from 'vitest'
import type { ServerHeld, ServerSource } from '../../src/servers.ts'
import { type FakeTerminal, screenOf, until, windowUnderTest } from './harness.ts'
import { pressRow } from './standing-there.ts'

// A Tade Server this machine is linked to, in the window's project list
// (design §8.5), through the whole window: its name and its projects along
// the top after this machine's, its tasks down the side once a tab is pressed,
// and an agent there opened on its conversation. The server is a source handed
// over as the CLI hands one, so nothing here dials anybody.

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

function source(held: readonly ServerHeld[]): ServerSource & { opened: number; closed: number } {
  return {
    opened: 0,
    closed: 0,
    open() {
      this.opened++
    },
    held: () => held,
    async close() {
      this.closed++
    },
  }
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
    // A server's orchestrator has no tab of its own here: it is only read.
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
})
