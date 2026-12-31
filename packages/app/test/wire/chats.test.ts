import { isChatTask } from '@tade/core'
import type { Workbench } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import {
  durableConversation,
  durableLaunchOf,
  durableStoreOf,
} from '../../../../test/fixtures/durable.ts'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { type FakeTerminal, screenOf, until, windowUnderTest } from './harness.ts'

// Opening something in the lower pane from the `+` at the end of its tabs: a
// thread, a thread with an agent of its own in it — what a chat was — or a
// shell (THREADS-FLOW.md §6). A thread is drawn in the one Threads tab.

/**
 * The workbench, with every agent with no task these tests start redirected to
 * a folder of its own.
 *
 * A thread agent stands in the person's home directory unless told (D1), which
 * `workbench/test/chats.test.ts` asserts. A suite may not start a real agent
 * there, so the one argument that would put it in somebody's home is replaced
 * on the way through — and only for an agent with no task, so an agent on a
 * task still goes to its worktree.
 */
function chatsIn(client: Workbench, cwd: string): Workbench {
  return new Proxy(client, {
    get(target, key) {
      const value = Reflect.get(target, key) as unknown
      if (typeof value !== 'function') return value
      if (key !== 'startAgent') return value.bind(target)
      return (req: { task: string }) =>
        target.startAgent({ ...req, ...(isChatTask(req.task) ? { cwd } : {}) } as never)
    },
  }) as Workbench
}

/** The thread agent running among the lanes, if one is. */
const threadAgent = (client: Workbench) =>
  client.lanes().find((one) => one.id.startsWith('here/') && one.id.endsWith('/agent'))

describe('the window, opening something in the lower pane', () => {
  let terminal: FakeTerminal
  let client: Workbench
  let home: string
  const { start, click, find } = windowUnderTest((wired) => {
    terminal = wired.terminal
    client = wired.client
    home = wired.home
  })

  /** Open the `+` menu at the end of the lower pane's tabs. */
  async function openPlus(): Promise<void> {
    await until('the tabs', () =>
      screenOf(terminal.written).some((row) => row.includes('orchestrator')),
    )
    // The `+` on the tab row, found past the orchestrator's own tab: the ones
    // beside AGENTS and the projects are a different `+` on a different row.
    const rows = screenOf(terminal.written)
    const at = rows.findIndex((row) => row.includes('orchestrator') && row.includes('━'))
    const row = rows[at] ?? ''
    click(row.lastIndexOf('+', row.indexOf('↑') > 0 ? row.indexOf('↑') : row.length), at)
    await until('the menu', () =>
      screenOf(terminal.written).some((row) => row.includes('Terminal')),
    )
  }

  /** A thread with an agent, from the `+`: the third row. */
  async function threadWithAgent(): Promise<void> {
    await openPlus()
    terminal.press('\x1b[B')
    terminal.press('\x1b[B')
    terminal.press('\r')
    await until('its agent', () => threadAgent(client)?.alive === true, 60_000)
  }

  it('offers a terminal, a thread and a thread with an agent, and no chat to bring back', async () => {
    await start()
    await openPlus()
    const rows = screenOf(terminal.written)
    for (const item of ['Terminal', 'New thread', 'New thread with an agent'])
      expect(rows.some((row) => row.includes(item))).toBe(true)
    expect(rows.some((row) => row.includes('ctrl+t'))).toBe(true)
    expect(rows.some((row) => row.includes('Bring a chat back'))).toBe(false)
    expect(rows.some((row) => /\bChat\b/.test(row))).toBe(false)
  })

  it('opens a terminal when that is what was chosen', async () => {
    await start()
    await openPlus()
    // The first item, already highlighted where the menu opens.
    terminal.press('\r')
    await until(
      'a terminal on the tabs',
      () => screenOf(terminal.written).some((row) => row.includes('terminal 1')),
      40_000,
    )
    expect(client.lanes().some((lane) => lane.kind === 'terminal' && lane.alive)).toBe(true)
  })

  it('starts a thread with an agent in it, in the Threads tab, with no task and no tab of its own', async () => {
    const somewhere = tmp('tade-chat-cwd-')
    await start({ client: chatsIn(client, somewhere) })
    await threadWithAgent()
    // A real agent in a lane of its own, named by its topic, with no project
    // and no worktree: it stands where it was told to and nowhere a repository is.
    const lane = threadAgent(client)
    expect(lane).toMatchObject({ kind: 'agent', alive: true })
    expect(lane?.task).toMatch(/^here\/[0-9a-f]{8}$/)
    expect(lane?.spec.cwd).toBe(somewhere)
    // Its thread is the tab in front, under its home; its lane is no tab below.
    await until('the Threads tab', () =>
      screenOf(terminal.written).some((row) => row.includes('# New thread')),
    )
    expect(screenOf(terminal.written).some((row) => row.includes(`${lane?.task}/agent`))).toBe(
      false,
    )
    await until('its head, with Stop', () =>
      screenOf(terminal.written).some(
        (row) => row.includes(`agent ${lane?.task}`) && row.includes('Stop'),
      ),
    )
  })

  it('starts a thread from the search box too, because the `+` is a menu', async () => {
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.press('\x0b')
    await until('search', () => terminal.written.includes('Search'))
    for (const char of 'new thread') terminal.press(char)
    await until('the row', () => terminal.written.includes('New thread'))
    terminal.press('\r')
    // A draft below, on the line: nothing is a thread until its first line is sent.
    await until('the draft below', () =>
      screenOf(terminal.written).some((row) => row.includes('Send the first line to start it')),
    )
    // A thread, and no agent: one is started only when asked for.
    expect(threadAgent(client)).toBeUndefined()
  })

  it('comes back to the Threads tab on ctrl+j, and opens its thread in Threads from its menu', async () => {
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.press('\x0b')
    await until('search', () => terminal.written.includes('Search'))
    for (const char of 'new thread') terminal.press(char)
    await until('the row', () => terminal.written.includes('New thread'))
    terminal.press('\r')
    // A draft until its first line is sent, which makes the thread and keeps it in front.
    await until('the draft below', () =>
      screenOf(terminal.written).some((row) => row.includes('Send the first line to start it')),
    )
    for (const char of 'look at the fan') terminal.press(char)
    terminal.press('\r')
    // Named by its first line, as a new thread is; the line says its channel, then the thread.
    await until('the line in the thread', () =>
      screenOf(terminal.written).some((row) => row.includes('↳ # general › look at the')),
    )
    // Off to the orchestrator's tab, and back with ctrl+j from its empty line.
    const tab = find('orchestrator')
    click(tab.col + 1, tab.row)
    // Its own legend below; the line still names the thread the Threads place above is open on.
    await until('the orchestrator in front', () =>
      screenOf(terminal.written).some((row) => row.includes('◆ the orchestrator')),
    )
    terminal.press('\x1b[106;5u')
    // The person's line is its own block: `you` and the time over the words (`a2d96312a`).
    await until('the Threads tab back', () => {
      const rows = screenOf(terminal.written)
      return (
        rows.every((row) => !row.includes('◆ the orchestrator')) &&
        rows.some(
          (row, at) =>
            row.trimStart().startsWith('▌ you') &&
            (rows[at + 1] ?? '').trimStart().startsWith('look at the'),
        )
      )
    })
    // Its menu, from the ≡ beside its tab: Open in Threads is the first item.
    const label = find('# look at the fan')
    const line = screenOf(terminal.written)[label.row] ?? ''
    click(line.indexOf('≡', label.col), label.row)
    await until('its menu', () =>
      screenOf(terminal.written).some((row) => row.includes('Open in Threads')),
    )
    terminal.press('\r')
    await until('the Threads place', () => terminal.written.includes('THREADS'))
  })

  it('stops the agent from its thread, which stays, and typing in it brings the agent back', async () => {
    const somewhere = tmp('tade-chat-cwd-')
    await start({ client: chatsIn(client, somewhere) })
    await threadWithAgent()
    const task = threadAgent(client)?.task ?? ''
    await until('Stop', () => screenOf(terminal.written).some((row) => row.includes('Stop')))
    const stop = find('Stop')
    click(stop.col + 1, stop.row)
    await until('the agent stopped', () => threadAgent(client)?.alive !== true, 40_000)
    // Stopped, and the door that brings it back: in a pane this narrow its head
    // cuts "type to bring it back", which the wide drawing says whole
    // (`view/thread-below.test.ts`).
    await until('said it stopped, with Start agent', () =>
      screenOf(terminal.written).some(
        (row) => row.includes(`agent ${task} stopped`) && row.includes('Start agent'),
      ),
    )
    // The thread is still the tab in front.
    expect(screenOf(terminal.written).some((row) => row.includes('# New thread'))).toBe(true)

    // A conversation in its store, as a model would have left one; then a line typed in its thread.
    await durableConversation(home, task, somewhere, 'why is my fan running at night')
    for (const char of 'carry on') terminal.press(char)
    terminal.press('\r')
    await until('the agent back', () => threadAgent(client)?.alive === true, 60_000)
    // The same agent, on the same store: what carries its conversation on.
    const lane = threadAgent(client)
    expect(lane?.task).toBe(task)
    expect(durableLaunchOf(lane?.spec.args ?? []).store).toBe(durableStoreOf(home, task))
    expect(lane?.spec.cwd).toBe(somewhere)
  })
})
