import { ConfigSchema } from '@tade/core'
import { addTodo } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import { screenOf, until, windowUnderTest } from './harness.ts'

// The list of every to-do through the whole window: counted down the rail, opened by the leader
// and by its tile, and what is added from a narrowed list going where the list was narrowed to.

const LEADER = '\x1d'

describe('every to-do on this machine', () => {
  const wired = windowUnderTest()
  const screen = () => screenOf(wired.terminal.written)
  const shows = (what: string) => screen().some((row) => row.includes(what))
  /** The row of its tile, by the count of two in its box, or -1. */
  const tile = () => screen().findIndex((row) => /^ {2}(?:\[ 2 \]| {2}2 {2}) /.test(row))
  const start = async () => {
    wired.terminal.columns = 120
    wired.terminal.rows = 40
    const { log } = wired.client
    await addTodo(log, { words: 'Call the bank', by: 'you' })
    await addTodo(log, { words: 'Rotate the key', project: 'app', by: 'you' })
    // About a project that is not open: left out of the list and of its count alike.
    await addTodo(log, { words: 'Gone with its project', project: 'closed', by: 'you' })
    await wired.start({
      configExists: true,
      config: ConfigSchema.parse({ projects: { app: { root: wired.repo.root } } }),
    })
  }

  it('is counted down the rail and opens on everything from the leader, with what it left out said', async () => {
    await start()
    await until('the count on its tile', () => tile() >= 0)
    wired.terminal.press(LEADER)
    wired.terminal.press('o')
    await until('both on the list', () => shows('Call the bank') && shows('Rotate the key'))
    expect(shows('Gone with its project')).toBe(false)
    expect(shows('1 to-do left out in closed projects')).toBe(true)
  })

  it('is found by its name in Find, and opens with its filters', async () => {
    await start()
    wired.terminal.press('\x0b')
    await until('Find', () => shows('Find') || shows('Search'))
    for (const key of 'to-do') wired.terminal.press(key)
    await until('it found', () => shows('To-do'))
    const { col, row } = wired.find('To-do')
    wired.click(col, row)
    await until('the list with its filters', () => shows('ctrl+s') && shows('Call the bank'))
  })

  it('opens from its tile, and adds to the project it is narrowed to', async () => {
    await start()
    await until('its tile', () => tile() >= 0)
    wired.click(3, tile())
    await until('the list', () => shows('Call the bank'))
    wired.terminal.press('\x10')
    await until('the projects to choose', () => shows('No project'))
    wired.terminal.press('\x1b[B')
    wired.terminal.press('\r')
    await until('only that project', () => shows('1 found') && !shows('Call the bank'))
    for (const key of 'zz') wired.terminal.press(key)
    await until('what was typed offered', () => shows('to app'))
    wired.terminal.press('\r')
    const added = async () =>
      (await wired.client.log.read({ types: ['todo_added'] })).find(
        (one) => one.detail?.words === 'zz',
      )
    await until('it written down', async () => (await added()) !== undefined)
    expect((await added())?.detail?.project).toBe('app')
  })
})
