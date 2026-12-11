import { chmodSync, existsSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { LaneId } from '@tade/core'
import { until } from '@tade/drivers-core/conformance'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { TmuxDriver } from '../src/index.ts'
import { caughtUp, OutputFolder } from '../src/pipe.ts'

// A pane tmux calls dead is not one whose output has been written down.
//
// tmux says a pane is dead once it has handed the last of what it printed to
// the pipe, and `cat` writes that to the file the driver reads some time
// after. Here `cat` is a fifth of a second late, which a loaded machine can
// make it. The bytes have to be in before the exit is reported, because
// whoever listens stops at the exit — on every tmux: where tmux closes the
// pipe as the pane dies (3.8 on) `cat` says when it is done, and where it
// keeps a dead pane's pipe open (3.3a–3.7, Ubuntu's and CI's) the dead pane's
// own last line is what is waited for (`caughtUp`). Under 3.6 this lane said
// it exited with nothing heard, every time.

describe('a lane whose pipe is slow to write', () => {
  const drivers: TmuxDriver[] = []
  afterEach(async () => {
    for (const driver of drivers.splice(0)) await driver.shutdown()
  })

  it('is heard before it is said to have exited, whichever tmux keeps the pipe', async () => {
    const dir = tmp('tade-tmux-cat-')
    writeFileSync(join(dir, 'cat'), '#!/bin/sh\nsleep 0.2\nexec /bin/cat "$@"\n')
    chmodSync(join(dir, 'cat'), 0o755)
    // The server's own environment is what its pipes run in.
    const env = { ...process.env, PATH: `${dir}:${process.env.PATH ?? ''}` }
    const socket = `tade-pipe-${process.pid}`
    const driver = new TmuxDriver({ socket, session: 'pipe', env })
    drivers.push(driver)

    const id = 'pipe/quick' as LaneId
    await driver.open({ id, cwd: dir, command: '/bin/sh', args: ['-c', 'printf said-late'] })
    let heard = ''
    let atExit: string | null = null
    driver.onOutput(id, (c) => (heard += Buffer.from(c).toString()), { replay: true })
    driver.onExit(id, () => (atExit = heard))
    await until(() => atExit !== null)
    expect(atExit).toContain('said-late')
  })
})

describe('what a dead pane drew, against what its pipe wrote', () => {
  const dead = 'Pane is dead (status 0, Thu Dec 11 05:40:00 2026)'

  it('is caught up once the last line it drew is written, however it was coloured or laid out', () => {
    const rows = ['said-early', 'name\tsize', '', dead, '']
    expect(caughtUp(rows, 'said-early\r\n')).toBe(false)
    expect(caughtUp(rows, 'said-early\r\n\x1b[1mname\x1b[0m\tsize\r\n')).toBe(true)
    // A row drawn as tmux lays a tab out is the same row.
    expect(caughtUp(['said-early', 'name    size', dead], 'name\tsize')).toBe(true)
  })

  it('has nothing to wait for where nothing was drawn but tmux’s own word', () => {
    expect(caughtUp(['', '', dead, ''], '')).toBe(true)
    expect(caughtUp([], '')).toBe(true)
  })
})

describe('the folder lanes write their output to', () => {
  // Made by the first lane and not by the driver, because a driver is made
  // just to be asked whether tmux is here, and one nobody let go of again left
  // an empty folder in the temp folder each time it was asked.
  it('is not made for a driver that is only asked, and goes when it is let go of', async () => {
    const was = process.env.TMPDIR
    const here = tmp('tade-tmux-ask-')
    process.env.TMPDIR = here
    try {
      const outputs = new OutputFolder()
      const asked = new TmuxDriver({ socket: `tade-ask-${process.pid}`, session: 'ask' })
      await asked.available()
      expect(readdirSync(here)).toEqual([])

      const first = outputs.next()
      expect(dirname(first).startsWith(join(here, 'tade-tmux-'))).toBe(true)
      expect(dirname(outputs.next())).toBe(dirname(first))
      outputs.remove(false)
      expect(readdirSync(here)).toEqual([])
      // Let go of and used again, it makes another.
      expect(existsSync(dirname(outputs.next()))).toBe(true)
      outputs.remove(true)
      await asked.detach()
      expect(readdirSync(here)).toEqual([])
    } finally {
      process.env.TMPDIR = was
    }
  })
})
