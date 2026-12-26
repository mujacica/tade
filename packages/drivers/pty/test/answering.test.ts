import type { LaneId } from '@tade/core'
import { until } from '@tade/drivers-core/conformance'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PtyDriver } from '../src/index.ts'

// A lane is a terminal, and a terminal answers what its program asks it.
//
// gh's hidden prompt ("? Paste your secret") asks where the cursor is
// (`ESC [ 6 n`) before it reads a key, and waits for the answer for ever:
// a lane that never answered was a prompt that took no paste and no typing,
// which is what somebody pasting a token into a terminal along the bottom of
// the window saw (26 Dec). The same lane says how its program wants its cursor
// drawn and whether a command is running in it, which no capture's text holds.

const sh = (script: string) => ({ cwd: process.cwd(), command: '/bin/sh', args: ['-c', script] })

/** Ask the terminal where the cursor is, in raw mode as a prompt does, and print what came back. */
const ASKS = `stty raw -echo; printf 'asking\\033[6n'; r=$(dd bs=1 count=6 2>/dev/null | od -An -c | tr -d ' \\n'); stty sane; printf '\\nanswer:%s\\n' "$r"; read -r line; echo "typed:$line"; sleep 5`

describe('a lane, as the terminal its program asks things of', () => {
  let driver: PtyDriver
  beforeEach(() => {
    driver = new PtyDriver()
  })
  afterEach(async () => {
    await driver.shutdown()
  })

  const said = (id: LaneId) => {
    let out = ''
    driver.onOutput(id, (bytes) => (out += bytes.toString()), { replay: true })
    return () => out
  }

  it('answers where its cursor is, so a prompt that asks goes on to read what is typed', async () => {
    const id = 'answering/dsr' as LaneId
    await driver.open({ id, ...sh(ASKS), cols: 80, rows: 24 })
    const out = said(id)
    // `asking` leaves the cursor on the first row, after six columns.
    await until(async () => out().includes('answer:'))
    expect(out()).toContain('answer:033[1;7R')
    // And the program, answered, takes the paste it was waiting for.
    await driver.paste(id, 'ghp_secret\n')
    await until(async () => out().includes('typed:ghp_secret'))
  })

  it('takes a paste of many lines, hundreds of kilobytes of it, whole, into a prompt that hides it', async () => {
    const id = 'answering/big-paste' as LaneId
    const lines = 3000
    const paste = `${'k'.repeat(99)}\n`.repeat(lines)
    // Raw and silent, as a password prompt reads, and with bracketed paste on
    // so the paste comes as it was copied: counted, then said.
    await driver.open({
      id,
      ...sh(
        `stty raw -echo; printf '\\033[?2004hready'; n=$(head -c ${paste.length + 12} | wc -c | tr -d ' '); stty sane; printf '\\ntook:%s\\n' "$n"; sleep 5`,
      ),
    })
    const out = said(id)
    await until(async () => out().includes('ready'))
    await driver.paste(id, paste)
    // Every byte of it, and the twelve of the two markers round it.
    await until(async () => out().includes('took:'), { timeout: 10_000 })
    expect(out()).toContain(`took:${paste.length + 12}`)
  })

  it('says how its program wants the cursor drawn: shown or hidden, its shape, whether it blinks', async () => {
    const id = 'answering/cursor' as LaneId
    await driver.open({
      id,
      ...sh(
        'printf ready; read -r a; printf "\\033[?25l\\033[5 q"; read -r b; printf "\\033[?25h\\033[4 q"; sleep 5',
      ),
    })
    const out = said(id)
    await until(async () => out().includes('ready'))
    expect((await driver.screen(id)).cursorStyle).toEqual({
      shown: true,
      shape: 'block',
      blinks: false,
    })
    await driver.write(id, new TextEncoder().encode('\r'))
    await until(async () => (await driver.screen(id)).cursorStyle?.shown === false)
    expect((await driver.screen(id)).cursorStyle).toEqual({
      shown: false,
      shape: 'bar',
      blinks: true,
    })
    await driver.write(id, new TextEncoder().encode('\r'))
    await until(async () => (await driver.screen(id)).cursorStyle?.shown === true)
    expect((await driver.screen(id)).cursorStyle).toEqual({
      shown: true,
      shape: 'underline',
      blinks: false,
    })
  })

  it('is busy from a command starting to its end, where the shell marks them', async () => {
    const id = 'answering/marks' as LaneId
    // A shell that marks its prompts as zsh's and fish's integrations do.
    await driver.open({
      id,
      ...sh(
        'printf "\\033]133;A\\007$ \\033]133;B\\007"; read -r a; printf "\\033]133;C\\007running\\n"; read -r b; printf "\\033]133;D;0\\007\\033]133;A\\007$ "; sleep 5',
      ),
    })
    const out = said(id)
    await until(async () => out().includes('$ '))
    await driver.write(id, new TextEncoder().encode('\r'))
    await until(async () => (await driver.screen(id)).busy === true)
    await driver.write(id, new TextEncoder().encode('\r'))
    await until(async () => (await driver.screen(id)).busy === false)
  })

  it('is busy while something other than its own program has the foreground, where nothing marks it', async () => {
    const id = 'answering/foreground' as LaneId
    // An interactive shell runs what it is told in a process group of its own.
    await driver.open({
      id,
      cwd: process.cwd(),
      command: '/bin/sh',
      args: ['-i'],
      env: { PS1: 'at-prompt$ ' },
    })
    const out = said(id)
    await until(async () => out().includes('at-prompt$ '))
    await until(async () => (await driver.screen(id)).busy === false)
    await driver.write(id, new TextEncoder().encode('sleep 30\r'))
    await until(async () => (await driver.screen(id)).busy === true)
    // ctrl+c ends it, and the shell is back at its prompt.
    await driver.write(id, new TextEncoder().encode('\x03'))
    await until(async () => (await driver.screen(id)).busy === false)
  })
})
