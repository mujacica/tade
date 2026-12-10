import { readFile, rm } from 'node:fs/promises'
import { remoteDocumentPath } from '@tade/core'
import { type FarEnd, startFarEnd } from '@tade/remotes-core/far'
import { afterEach, describe, expect, it } from 'vitest'
import { type FakeTerminal, screenOf, until, windowUnderTest } from './harness.ts'
import { standingThere } from './standing-there.ts'

// What is reached while standing in a project on another machine, through the
// whole window — so the keys go through the router, as a person's do, rather
// than calling an action by its name: one of its documents, found by search as a document here is, read over the
// link into a copy in this home and opened in the viewer. (Its requests are
// not drawn down the side: this machine draws no INTAKE of its own.)
//
// The far end is a real away view (`far.ts`) carrying it, and the link the
// scripted one.

describe('pressed down the side of a project on another machine', () => {
  let terminal: FakeTerminal
  let home: string
  const fars: FarEnd[] = []
  const wired = windowUnderTest((one) => {
    terminal = one.terminal
    home = one.home
  })

  afterEach(async () => {
    await Promise.all(fars.map((far) => far.close()))
    await Promise.all(fars.map((far) => rm(far.home, { recursive: true, force: true })))
    fars.length = 0
  })

  const rows = () => screenOf(terminal.written)
  const shown = (text: string) => rows().some((row) => row.includes(text))

  /** The window, linked to a far end called `vps` set up by `ready`, standing in its project tade. */
  async function standingOn(ready: (far: FarEnd) => void): Promise<FarEnd> {
    const far = await startFarEnd({ projects: ['tade'] })
    fars.push(far)
    ready(far)
    await standingThere(wired, far)
    return far
  }

  it('finds one of its documents by search, reads it into a copy here and opens it in the viewer', async () => {
    const at = new Date().toISOString()
    const text = '# The plan\n\nRing the doorbell on every delivery.\n'
    await standingOn((one) => {
      one.machine = {
        at,
        version: '0.2.3',
        newer: null,
        public: null,
        problems: [],
        schedules: [],
        documents: [
          {
            task: 'tade/plan',
            project: 'tade',
            name: 'PLAN.md',
            state: 'written',
            at,
            bytes: text.length,
            triaged: false,
          },
        ],
      }
      one.documents.set('tade/plan/PLAN.md', { at, text })
    })
    // Found once it is linked and has said what its work produced, saying whose it is.
    terminal.press('\x0b')
    await until('search', () => shown('Search'), 20_000)
    for (const char of 'PLAN') terminal.press(char)
    await until('its document in search', () => shown('tade on vps'), 20_000)
    expect(shown('PLAN.md')).toBe(true)

    terminal.press('\r')
    await until(
      'the document, in the viewer',
      () => shown('Ring the doorbell on every delivery.'),
      20_000,
    )
    // What was opened is a copy in this home, read over the link — never a path there.
    const copy = remoteDocumentPath(home, 'vps', 'tade/plan', 'PLAN.md')
    expect(await readFile(copy, 'utf8')).toBe(text)
  })
})
