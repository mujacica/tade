import { ConfigSchema, type LaneId, mayRead, TADE } from '@tade/core'
import type { Workbench } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import { ON_ANOTHER_MACHINE } from '../../src/faces.ts'
import type { Orchestrators } from '../../src/wire/orchestrators.ts'
import { FakeTerminal, SPAWNING_MS, until, windowUnderTest } from './harness.ts'

// What a window nobody sits at (`tade serve`) reads of the agent in front of
// it. Each read is a program started under tmux, which holds the thread its
// phones and its queue wait on, so it reads nothing until somebody looks.

describe('a window with no screen', () => {
  let client: Workbench
  const wired = windowUnderTest((one) => {
    client = one.client
  })

  /** How many times a lane was read, by either way the window reads one. */
  function reading(): () => number {
    let reads = 0
    const capture = client.capture.bind(client)
    const screen = client.screen.bind(client)
    client.capture = (...args) => {
      reads += 1
      return capture(...args)
    }
    client.screen = (...args) => {
      reads += 1
      return screen(...args)
    }
    return () => reads
  }

  const agent = () =>
    client.spawn({
      id: 'app/refunds/agent' as LaneId,
      task: 'app/refunds',
      kind: 'agent',
      cwd: wired.repo.root,
      command: process.execPath,
      args: ['-e', 'let n = 0; setInterval(() => console.log("line", ++n), 20)'],
    })

  it('reads no agent while nobody looks, reads the one in front once another terminal does, and stops when it goes', async () => {
    const reads = reading()
    const window = await wired.start({}, { looked: false, unseen: true })
    await agent()
    await wired.beats(4)
    expect(reads()).toBe(0)

    const face = window.attach(new FakeTerminal(), { capabilities: ON_ANOTHER_MACHINE })
    await until('the agent in front to be read', () => reads() > 0, SPAWNING_MS)

    face.detach()
    // A look already begun as it left may still read.
    await wired.beats(1)
    const left = reads()
    await wired.beats(4)
    expect(reads()).toBe(left)
  })

  // Its frame goes nowhere, and making one lays the whole window out again —
  // the conversation wrapped anew each time — for a screen nobody has.
  it('draws nothing on its own terminal while nobody looks, and draws again once somebody does', async () => {
    const window = await wired.start({}, { looked: false, unseen: true })
    // The one frame it opens with, written whenever pi-tui gets to it.
    await until('the opening frame', () => wired.terminal.written.includes('T A D E'))
    await wired.beats(2)
    const opened = wired.terminal.written.length
    await agent()
    await wired.beats(4)
    expect(wired.terminal.written.length).toBe(opened)

    window.attach(new FakeTerminal(), { capabilities: ON_ANOTHER_MACHINE })
    await until('its own terminal drawn again', () => wired.terminal.written.length > opened)
  })

  it('reads it all the same where somebody sits at the window', async () => {
    const reads = reading()
    await wired.start()
    await agent()
    await until('the agent in front to be read', () => reads() > 0, SPAWNING_MS)
  })

  // A line that does not say whom it was said to is read by no orchestrator where there are
  // several, so what the person said was refused as not theirs when it was passed on.
  it('writes down whom the person’s words were said to, from their device and from the line', async () => {
    const config = ConfigSchema.parse({
      orchestrator: { per_company: true },
      projects: { app: { root: wired.repo.root } },
    })
    const window = await wired.start({ config }, { looked: false, unseen: true })
    const { orchestrators } = (window as unknown as { heart: { orchestrators: Orchestrators } })
      .heart
    orchestrators.of(TADE).theirSaid('watch the rehearsal requests')
    orchestrators.of(TADE).say('round the totals in app')
    const said = async () => client.events({ types: ['said'] })
    await until('both lines', async () => (await said()).length === 2)
    const lines = await said()
    expect(lines.map((one) => one.detail)).toEqual([
      expect.objectContaining({ text: 'watch the rehearsal requests', with: TADE }),
      expect.objectContaining({ text: 'round the totals in app', with: TADE }),
    ])
    expect(lines.every((one) => mayRead(config, TADE, one))).toBe(true)
  })
})
