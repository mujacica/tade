import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { taskDocumentsDir } from '@tade/core'
import { describe, expect, it } from 'vitest'
import type { App } from '../../src/app.ts'
import type { Files } from '../../src/wire/files.ts'
import { type FakeTerminal, type Repo, screenOf, until, windowUnderTest } from './harness.ts'

// An HTML document pressed in the window: a page in the browser, or why not and
// where else to open it. Never its source, which is not what was pressed.

describe('an HTML document pressed', () => {
  let terminal: FakeTerminal
  let repo: Repo
  const { start, opened } = windowUnderTest((wired) => {
    terminal = wired.terminal
    repo = wired.repo
  })

  function page(): string {
    const path = join(taskDocumentsDir(repo.home, 'app/refunds'), 'mock.html')
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, '<title>Mock</title><p>the source of it</p>')
    return path
  }
  /** Every press on a document comes to this one opener. */
  const press = (app: App, path: string): void =>
    (app as unknown as { files: Files }).files.openDocument(path)
  const shown = () => screenOf(terminal.written).join(' ').replace(/\s+/g, ' ')

  it('opens in the browser, with nothing of its source drawn', async () => {
    const path = page()
    const app = await start()
    terminal.written = ''
    press(app, path)
    await until('the opener', () => opened.length === 1)
    expect(opened[0]?.args.at(-1)).toBe(path)
    await until('what it said', () => shown().includes('opened mock.html in the browser'))
    expect(terminal.written).not.toContain('the source of it')
  })

  it('says why, and what would give a link, where no browser would be in front of anybody', async () => {
    const path = page()
    const app = await start({ browser: () => false })
    terminal.written = ''
    press(app, path)
    await until('why', () => shown().includes('no browser would open'))
    expect(shown()).toContain('away')
    expect(opened).toEqual([])
    expect(terminal.written).not.toContain('the source of it')
  })

  it('opens from search as a page, and a project’s own HTML file as its source', async () => {
    const path = page()
    repo.commit('a page of the app’s', { 'index.html': '<p>the app’s own</p>\n' })
    const app = await start()
    const files = (app as unknown as { files: Files }).files
    files.openFound(path, null)
    await until('the opener', () => opened.length === 1)
    expect(opened[0]?.args.at(-1)).toBe(path)
    terminal.written = ''
    files.openFound(join(repo.root, 'index.html'), null)
    await until('its source', () => shown().includes('own</p>'))
    expect(opened).toHaveLength(1)
  })

  it('says why where the browser would not start', async () => {
    const path = page()
    const app = await start({
      open: async () => {
        throw new Error('xdg-open is not installed')
      },
    })
    terminal.written = ''
    press(app, path)
    await until('why', () => shown().includes('xdg-open is not installed'))
    expect(terminal.written).not.toContain('the source of it')
  })
})
