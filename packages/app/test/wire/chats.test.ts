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

// The `+` at the end of the lower pane's tabs opens a terminal and nothing else, and a thread with
// an agent of its own in it — what a chat was — opens in the Threads place, never beside the
// orchestrator (the person, 31 Dec: "Threads live in threads").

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
  const { start, click } = windowUnderTest((wired) => {
    terminal = wired.terminal
    client = wired.client
    home = wired.home
  })

  /** Press `+` on the lower pane's row of tabs, past the orchestrator's own. */
  async function pressPlus(): Promise<void> {
    await until('the tabs', () =>
      screenOf(terminal.written).some((row) => row.includes('orchestrator')),
    )
    const rows = screenOf(terminal.written)
    const at = rows.findIndex((row) => row.includes('orchestrator') && row.includes('━'))
    const row = rows[at] ?? ''
    click(row.lastIndexOf('+', row.indexOf('↑') > 0 ? row.indexOf('↑') : row.length), at)
  }

  /** One of Search's rows, by what it is called. */
  async function fromSearch(words: string): Promise<void> {
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.press('\x0b')
    await until('search', () => terminal.written.includes('Search'))
    for (const char of words) terminal.press(char)
    await until('the row', () =>
      screenOf(terminal.written).some((row) => row.toLowerCase().includes(words)),
    )
    terminal.press('\r')
  }

  /** The lower pane's row of tabs. */
  const tabs = () =>
    screenOf(terminal.written).find((row) => row.includes('orchestrator') && row.includes('━')) ??
    ''

  it('opens a terminal from the `+`, in one press', async () => {
    await start()
    await pressPlus()
    await until('a terminal on the tabs', () => tabs().includes('terminal 1'), 40_000)
    expect(client.lanes().some((lane) => lane.kind === 'terminal' && lane.alive)).toBe(true)
    expect(screenOf(terminal.written).some((row) => row.includes('New thread'))).toBe(false)
  })

  it('starts a thread from Search in the Threads place, with no tab beside the orchestrator', async () => {
    await start()
    await fromSearch('new thread')
    await until('the Threads place', () =>
      screenOf(terminal.written).some((row) => row.includes('THREADS')),
    )
    for (const char of 'look at the fan') terminal.press(char)
    terminal.press('\r')
    await until('the thread in Threads', () =>
      screenOf(terminal.written).some((row) => row.includes('look at the fan')),
    )
    expect(tabs()).not.toContain('#')
    expect(tabs()).not.toContain('fan')
    // A thread, and no agent: one is started only when asked for.
    expect(threadAgent(client)).toBeUndefined()
  })

  it('opens a thread with an agent in Threads, stops it there, and brings it back by typing', async () => {
    const somewhere = tmp('tade-chat-cwd-')
    await start({ client: chatsIn(client, somewhere) })
    await fromSearch('new thread with an agent')
    await until('its agent', () => threadAgent(client)?.alive === true, 60_000)
    // A real agent in a lane of its own, named by its topic, with no project and no worktree.
    const task = threadAgent(client)?.task ?? ''
    expect(task).toMatch(/^here\/[0-9a-f]{8}$/)
    expect(threadAgent(client)?.spec.cwd).toBe(somewhere)
    await until('its thread in Threads', () =>
      screenOf(terminal.written).some((row) => row.includes('THREADS')),
    )
    expect(tabs()).not.toContain('New thread')
    expect(tabs()).not.toContain(task)

    for (const char of '/stop') terminal.press(char)
    terminal.press('\r')
    await until('the agent stopped', () => threadAgent(client)?.alive !== true, 40_000)

    // A conversation in its store, as a model would have left one; then a line asking it in its thread.
    await durableConversation(home, task, somewhere, 'why is my fan running at night')
    for (const char of '@agent carry on') terminal.press(char)
    terminal.press('\r')
    await until('the agent back', () => threadAgent(client)?.alive === true, 60_000)
    const lane = threadAgent(client)
    expect(lane?.task).toBe(task)
    expect(durableLaunchOf(lane?.spec.args ?? []).store).toBe(durableStoreOf(home, task))
    expect(lane?.spec.cwd).toBe(somewhere)
  })
})
