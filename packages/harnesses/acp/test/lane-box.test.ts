import type { LaneId, TaskId } from '@tade/core'
import { PtyDriver } from '@tade/drivers-pty'
import type { RunId, WorkerSpec } from '@tade/harnesses-core'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { AcpAdapter } from '../src/adapter.ts'

// The lane Tade draws itself, run as a lane is — in Tade's own terminal driver — and read off the
// screen that terminal holds: the banner over the conversation, the box with its rule lit while
// the lane has the keyboard and grey when it does not, and more than one line typed into it.

const SCRIPT = new URL('./scripted-agent.ts', import.meta.url).pathname
/** This machine's environment without Tade's own: the suite may itself be run by a Tade agent. */
const ENV = Object.fromEntries(
  Object.entries(process.env).filter(
    (entry): entry is [string, string] => !entry[0].startsWith('TADE_') && entry[1] !== undefined,
  ),
)

let driver: PtyDriver | null = null
let adapter: AcpAdapter | null = null
afterEach(async () => {
  await driver?.shutdown()
  await adapter?.shutdown()
})

async function until(what: string, test: () => Promise<boolean>, ms = 15_000): Promise<void> {
  const start = Date.now()
  while (!(await test())) {
    if (Date.now() - start > ms) throw new Error(`never: ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

describe('the lane Tade draws, in a terminal', () => {
  it('opens on the banner and types into a box that is lit while it has the keyboard', async () => {
    const one = new AcpAdapter({
      runDir: tmp('tade-acp-box-'),
      socketDir: tmp('tacpb-'),
      approvals: 'bypass',
      agents: [
        {
          id: 'scripted',
          title: 'Scripted',
          command: process.execPath,
          args: [SCRIPT],
          install: { instead: 'it is a test' },
        },
      ],
    })
    adapter = one
    const spec: WorkerSpec = {
      run: 'proj/box/agent' as RunId,
      task: 'proj/box' as TaskId,
      cwd: tmp('tade-acp-box-work-'),
      prompt: '',
      model: { provider: 'scripted', id: 'default' },
    }
    await one.supervise(spec)
    const line = one.launchSpec(spec)
    const pty = new PtyDriver({ scrollback: 500 })
    driver = pty
    const lane = spec.run as unknown as LaneId
    await pty.open({
      id: lane,
      cwd: spec.cwd,
      command: line.command,
      args: [...line.args],
      env: { ...ENV, ...line.env },
      cols: 80,
      rows: 30,
    })
    const plain = () => pty.capture(lane, { lines: 60 })
    const styled = () => pty.capture(lane, { lines: 60, styled: true })
    await until('the banner', async () => (await plain()).includes('Tade · Scripted · ACP'))
    expect(await plain()).toContain('proj/box')

    // Nothing has said it has the keyboard yet: a terminal of its own, so the box is lit.
    const rule = (screen: string) => screen.split('\n').find((row) => row.includes('enter sends'))
    await until('the box', async () => rule(await plain()) !== undefined)
    expect(rule(await styled())).toContain('38;5;214')

    // Tade's window took the keyboard elsewhere: grey, and no keys said on it.
    await pty.keyboard(lane, false)
    await until('the rule gone grey', async () => rule(await plain()) === undefined)

    // Back, and two lines typed: shift+enter starts the second rather than sending the first.
    await pty.keyboard(lane, true)
    await until(
      'the rule lit again',
      async () => rule(await styled())?.includes('38;5;214') === true,
    )
    await pty.write(lane, new TextEncoder().encode('first line\x1b[13;2usecond line'))
    await until('two lines in the box', async () => {
      const rows = (await plain()).split('\n')
      const at = rows.findIndex((row) => row.startsWith('❯ first line'))
      return at >= 0 && rows[at + 1]?.startsWith('  second line') === true
    })
  })
})
