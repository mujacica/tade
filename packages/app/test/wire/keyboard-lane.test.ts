import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { LaneId } from '@tade/core'
import type { Workbench } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { type FakeTerminal, screenOf, until, windowUnderTest } from './harness.ts'

// A lane with the keyboard is its program's: every key reaches it but the
// leader, talking and Search, and a paste reaches it the way it asked for
// pastes. Search is the window's at a shell's prompt and in an agent, and the
// program's in a full-screen one — nano cuts a line with ctrl+k — and the
// leader then ctrl+k is the other one in each. All through a real pty, to a
// program that writes down every byte it read — nano in miniature: it turns
// bracketed paste and the alternate screen on and off when told, and says so.

/**
 * A program that keeps every byte it reads in `out`, turns bracketed paste on
 * at `on` and off at `off`, and takes the whole screen at `full` and gives it
 * back at `back`.
 */
const RECORDER = `import { appendFileSync } from 'node:fs'
const out = process.argv[2]
process.stdin.setRawMode(true)
process.stdout.write('reading\\r\\n')
let line = ''
process.stdin.on('data', (bytes) => {
  const text = bytes.toString()
  appendFileSync(out, text)
  for (const char of text) {
    if (char !== '\\r') { line += char; continue }
    if (line === 'on') process.stdout.write('\\x1b[?2004hbracketed on\\r\\n')
    if (line === 'off') process.stdout.write('\\x1b[?2004lbracketed off\\r\\n')
    if (line === 'full') process.stdout.write('\\x1b[?1049h\\x1b[2J\\x1b[Hfull screen\\r\\n')
    if (line === 'back') process.stdout.write('\\x1b[?1049lscreen back\\r\\n')
    line = ''
  }
  if (text.includes('\\x04')) process.exit(0)
})
`

describe('a lane with the keyboard', () => {
  let terminal: FakeTerminal
  let client: Workbench
  const wired = windowUnderTest((bound) => {
    terminal = bound.terminal
    client = bound.client
  })
  const { start, click, find } = wired

  it('gets a paste as its program asked for one, and every key but the leader', async () => {
    const dir = tmp('tade-lane-keys-')
    const script = join(dir, 'record.mjs')
    const out = join(dir, 'read')
    writeFileSync(script, RECORDER)
    const read = () => (existsSync(out) ? readFileSync(out, 'utf8') : '')
    const opened = await client.openTerminal({ project: 'app' })
    await client.write(opened.id, `'${process.execPath}' '${script}' '${out}'\r`)
    // Wide enough for the strip to say how to reach the window from the lane.
    terminal.columns = 140
    terminal.rows = 40
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    const tab = find('terminal 1')
    click(tab.col + 1, tab.row)
    const shown = (text: string | RegExp) =>
      screenOf(terminal.written).some((row) =>
        typeof text === 'string' ? row.includes(text) : text.test(row),
      )
    await until('the program reading', () => shown('reading'), 20_000)
    /** What the program read after this many bytes, once it has read `ending`. */
    const after = async (from: number, ending: string) => {
      await until(`the program to read ${JSON.stringify(ending)}`, () =>
        read().slice(from).endsWith(ending),
      )
      return read().slice(from)
    }

    // It never asked for bracketed paste, so the paste is the text, typed —
    // a line break as Enter — and no `~` either side of it.
    terminal.press('\x1b[200~one\ntwo\x1b[201~')
    expect(await after(0, 'two')).toBe('one\rtwo')

    // Asked, it gets the markers round the paste, and the text as it came.
    let mark = read().length
    terminal.type('\ron\r')
    await until('bracketed paste on', () => shown('bracketed on'), 20_000)
    mark = read().length
    terminal.press('\x1b[200~three\nfour\x1b[201~')
    expect(await after(mark, '\x1b[201~')).toBe('\x1b[200~three\nfour\x1b[201~')

    terminal.type('\roff\r')
    await until('bracketed paste off', () => shown('bracketed off'), 20_000)
    mark = read().length
    terminal.press('\x1b[200~five\x1b[201~')
    expect(await after(mark, 'five')).toBe('five')

    // Tade's own keys are the program's while it has the keyboard: tab and
    // shift+tab; ctrl+t, ctrl+n and ctrl+/, which open a terminal, start an
    // agent and go to Tade anywhere else.
    await until('search, said at a prompt', () => shown(/\bk\W+search/))
    mark = read().length
    for (const key of ['\t', '\x1b[Z', '\x14', '\x0e', '\x1f']) terminal.press(key)
    terminal.press('.')
    expect(await after(mark, '.')).toBe('\t\x1b[Z\x14\x0e\x1f.')
    expect(shown('terminal 2')).toBe(false)

    // At its prompt ctrl+k is Search, in legacy bytes and as kitty spells it
    // with its release, and the program reads none of it.
    for (const key of ['\x0b', '\x1b[107;5u']) {
      mark = read().length
      terminal.press(key)
      if (key.startsWith('\x1b')) terminal.press('\x1b[107;5:3u')
      await until('search', () => shown('Search'))
      terminal.press('\x1b')
      await until('search closed', () => !shown('Search'))
      terminal.press(',')
      expect(await after(mark, ',')).toBe(',')
    }
    // The leader, and ctrl+k is the program's own.
    mark = read().length
    terminal.press('\x1d')
    await until('the leader, lit', () => shown('now a key'))
    terminal.press('\x0b')
    terminal.press('.')
    expect(await after(mark, '.')).toBe('\x0b.')
    expect(shown('Search')).toBe(false)

    // A full-screen program keeps ctrl+k: nano's cut. The strip names the
    // leader instead, which is the way to Search from here.
    terminal.type('\rfull\r')
    await until('the screen taken', () => shown('full screen'), 20_000)
    await until('the way back to the window, said', () => shown('to Tade'))
    mark = read().length
    terminal.press('\x0b')
    terminal.press('\x1b[107;5u')
    terminal.press('\x1b[107;5:3u')
    terminal.press('.')
    expect(await after(mark, '.')).toBe('\x0b\x0b.')
    expect(shown('Search')).toBe(false)
    // The leader, and the next key is the window's: ctrl+k is Search. The
    // program reads neither.
    mark = read().length
    terminal.press('\x1d')
    await until('the leader, lit', () => shown('now a key'))
    terminal.press('\x0b')
    await until('search', () => shown('Search'))
    terminal.press('\x1b')
    await until('search closed', () => !shown('Search') && shown('to Tade'))
    // Twice, it is the program's after all; a release in between is nothing.
    terminal.press('\x1b[93;5u')
    terminal.press('\x1b[93;5:3u')
    terminal.press('\x1d')
    terminal.press('\x04')
    expect(await after(mark, '\x04')).toBe('\x1d\x04')
  })

  // An agent is the window's to search from even where it draws its own
  // screen, as Claude Code does: ctrl+k there is Search, and the leader first
  // is the agent's own.
  it('opens Search on ctrl+k from an agent selected on top', async () => {
    const dir = tmp('tade-agent-keys-')
    const script = join(dir, 'record.mjs')
    const out = join(dir, 'read')
    writeFileSync(script, RECORDER)
    const read = () => (existsSync(out) ? readFileSync(out, 'utf8') : '')
    await client.spawn({
      id: 'app/refunds/agent' as LaneId,
      task: 'app/refunds',
      kind: 'agent',
      cwd: wired.repo.root,
      command: process.execPath,
      args: [script, out],
    })
    terminal.columns = 140
    terminal.rows = 40
    await start()
    const shown = (text: string | RegExp) =>
      screenOf(terminal.written).some((row) =>
        typeof text === 'string' ? row.includes(text) : text.test(row),
      )
    await until('the agent', () => shown('refunds'))
    const agent = find('refunds')
    click(agent.col + 1, agent.row)
    await until('the agent reading', () => shown('reading'), 20_000)
    terminal.type('full\r')
    await until('its own screen', () => shown('full screen'), 20_000)
    await until('search, said', () => shown(/\bk\W+search/))
    const mark = read().length
    terminal.press('\x0b')
    await until('search', () => shown('Search'))
    terminal.press('\x1b')
    await until('search closed', () => !shown('Search'))
    terminal.press('\x1d')
    await until('the leader, lit', () => shown('now a key'))
    terminal.press('\x0b')
    terminal.press('.')
    await until('the agent to read the key', () => read().slice(mark).endsWith('.'))
    expect(read().slice(mark)).toBe('\x0b.')
    expect(shown('Search')).toBe(false)
  })
})
