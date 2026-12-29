import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { THINKING_LEVELS } from '@tade/core'
import type { Workbench } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import type { ThinkerEvent } from '../../src/transcript.ts'
import { type FakeTerminal, screenOf, until, windowUnderTest } from './harness.ts'

/**
 * What the person actually said, out of the message the orchestrator is handed:
 * the window puts where they are standing above their words, under a heading,
 * and every test here is about the words.
 */
const theirWords = (message: string | undefined): string =>
  (message ?? '').split('What they said:\n').at(-1) ?? ''

/**
 * The conversation saying the orchestrator is on a turn. Not the strip's
 * `thinking ▾`, which names the level it thinks at and is there whether or not
 * it is thinking now.
 */
const THINKING = /thinking(?! ▾)/

// Where a key goes and what it does there: the line you type on, what is
// selected on it, the two keys that stop things, and what you said before.

describe('the window, taking a keystroke', () => {
  let terminal: FakeTerminal
  let client: Workbench
  const { start, click, find } = windowUnderTest((wired) => {
    terminal = wired.terminal
    client = wired.client
  })

  it('types into a shell what Terminal would, from a terminal speaking the kitty protocol', async () => {
    // What Ghostty sends with the flags the window asks it for: a letter as
    // itself and then its release, ctrl+c as `ESC [ 99 ; 5 u`. Handed on as it
    // came, the shell printed every release after every letter and took
    // ctrl+c for more of them.
    const opened = await client.openTerminal({ project: 'app' })
    await client.write(opened.id, 'echo ready\r')
    terminal.rows = 40
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    const tab = find('terminal 1')
    click(tab.col + 1, tab.row)
    /** The shell's own lines, without the bar down their right or the caret. */
    const said = (line: string) =>
      screenOf(terminal.written).some((row) => row.replace(/[\s▕█]+$/, '') === line)
    await until('the shell in front', () => said('ready'), 20_000)
    const typing = (text: string) => {
      for (const char of text) {
        terminal.press(char)
        terminal.press(`\x1b[${char.codePointAt(0)};1:3u`)
      }
    }
    /**
     * One look at the screen: the row the last `text` on it ends on, and the
     * row the shell's caret is on — a block with the shell's text before it
     * and only the bar after. From the same look, because a shell at the
     * bottom of a full pane moves every row up as it prints. The rows are read
     * as one run without the bar down their right, so a prompt that wraps
     * what was typed onto the next row — a runner's hostname, a path under
     * `/var/folders` — wraps it here too. Only the bar comes off, never the
     * spaces before it: a line the shell wrapped at a space ends in that
     * space, and taking it off read `echo one` as `echoone` on a runner whose
     * hostname put the wrap there.
     */
    const look = (text: string) => {
      const rows = screenOf(terminal.written)
      let run = ''
      const ends = rows.map((row) => {
        run += row.replace(/[▕█]$/, '')
        return run.length
      })
      const at = run.lastIndexOf(text)
      return {
        ends: at < 0 ? -1 : ends.findIndex((end) => end >= at + text.length),
        caret: rows.findLastIndex((row) => /\S *█ +[▕█]$/.test(row)),
      }
    }
    /** A wait that failed, with what was on screen and where the tab it clicked was. */
    const onScreen = (error: Error): never => {
      const screen = screenOf(terminal.written).join('\n')
      throw new Error(
        `${error.message}, terminal 1 at ${tab.row}:${tab.col}, on screen:\n${screen}`,
      )
    }
    // A line thrown away with ctrl+c, and one run — typed at the prompt
    // ctrl+c gives back, as a person types it. Bash 5 handed `echo two` while
    // it is still taking ctrl+c loses the first letter and runs `cho two`:
    // the shell's own race, the same with no Tade in between, and one no hand
    // is quick enough to lose.
    typing('echo one')
    await until('the shell to show what was typed', () => look('echo one').ends >= 0).catch(
      onScreen,
    )
    terminal.press('\x1b[99;5u')
    terminal.press('\x1b[99;5:3u')
    await until('a fresh prompt below the line thrown away', () => {
      const { ends, caret } = look('echo one')
      return caret > ends
    }).catch(onScreen)
    typing('echo two')
    terminal.press('\r')
    await until('the shell to say two', () => said('two'), 20_000).catch(onScreen)
    expect(said('one')).toBe(false)
    const rows = screenOf(terminal.written)
    expect(rows.join('\n')).not.toContain(';1:3u')
    expect(rows.join('\n')).not.toContain('99;5u')
  })

  it('pastes the clipboard’s text on ctrl+v where only Tade reads it, however it is spelt', async () => {
    let clipboard = 'from the clipboard'
    await start({
      clipboard: {
        watch: () => ({ stop: () => {} }),
        image: async () => null,
        text: async () => clipboard,
      },
    })
    await until('the first frame', () => terminal.written.includes('refunds'))
    // At the orchestrator's line, ctrl+v as Ghostty sends it under kitty, and
    // its release. pi's editor has no ctrl+v of its own: it did nothing.
    terminal.press('\x1f')
    await until('the line', () => terminal.written.includes('enter sends'))
    terminal.press('\x1b[118;5u')
    terminal.press('\x1b[118;5:3u')
    await until('the text on the line', () =>
      screenOf(terminal.written).some((row) => row.includes('from the clipboard')),
    )
    // In the search box, as Terminal sends it: the byte, which used to take a
    // picture or say there was none.
    clipboard = 'readme'
    terminal.press('\x0b')
    await until('search', () => terminal.written.includes('Search'))
    terminal.press('\x16')
    await until('what the pasted words find', () => terminal.written.includes('□ README.md'))
  })

  it('hands ctrl+v to a program in a lane as the byte Terminal sends', async () => {
    // A program that says what it reads, so what arrives is seen whatever the
    // shell would have made of it.
    const script = join(tmp('tade-ctrl-v-'), 'read.mjs')
    writeFileSync(
      script,
      `process.stdin.setRawMode(true)
console.log('reading')
process.stdin.on('data', (bytes) => {
  console.log('read ' + JSON.stringify(bytes.toString()))
  if (bytes.includes(4)) process.exit(0)
})
`,
    )
    const opened = await client.openTerminal({ project: 'app' })
    await client.write(opened.id, `'${process.execPath}' '${script}'\r`)
    terminal.rows = 40
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    const tab = find('terminal 1')
    click(tab.col + 1, tab.row)
    const shown = (text: string) => screenOf(terminal.written).some((row) => row.includes(text))
    await until('the program reading', () => shown('reading'), 20_000)
    terminal.press('\x1b[118;5u')
    terminal.press('\x1b[118;5:3u')
    await until('ctrl+v read as 0x16', () => shown('read "\\u0016"'), 20_000)
    // Its release is nothing, and Cmd+V with nothing to paste is nothing too.
    terminal.press('\x1b[118;9u')
    terminal.press('\x04')
    await until('the end of what it read', () => shown('read "\\u0004"'), 20_000)
    const read = screenOf(terminal.written).flatMap((row) => row.match(/read "[^"]*"/g) ?? [])
    expect(read).toEqual(['read "\\u0016"', 'read "\\u0004"'])
  })

  it('takes a keystroke and opens the line', async () => {
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.written = ''
    // ctrl+/, the window's key for the line.
    terminal.press('\x1f')
    await until('the dictation line', () => terminal.written.includes('enter sends'))
  })

  it('holds a line addressed to Tade rather than typing it at the agent', async () => {
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.written = ''
    for (const char of 'tade par') terminal.press(char)
    await until('the held line', () => terminal.written.includes('◌'))
  })

  it('moves between agents on tab', async () => {
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.written = ''
    terminal.press('\t')
    // The marker has to land somewhere; which task is the model's business.
    await until('a redraw with the focus marker', () => terminal.written.includes('▌'))
  })

  it('selects the whole line with ctrl+a, and one backspace takes it', async () => {
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.press('\x1f') // opens the line you type into
    for (const char of 'why is refunds slow') terminal.press(char)
    await until('what was typed', () =>
      screenOf(terminal.written).some((row) => row.includes('why is refunds slow')),
    )

    terminal.press('\x01') // ctrl+a: all of it
    terminal.press('\x7f') // backspace: the selection, not the last character
    await until('the line to be empty again', () =>
      screenOf(terminal.written).every((row) => !row.includes('why is refunds')),
    )
    // Emptied, not closed: the keyboard is still on the orchestrator's line.
    expect(screenOf(terminal.written).some((row) => row.includes('enter sends'))).toBe(true)
  })

  it('replaces what is selected with what you type next', async () => {
    const asked: string[] = []
    await start({
      thinker: {
        ask: async (text: string) => {
          asked.push(text)
          return 'ok'
        },
      },
    })
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.press('\x1f')
    for (const char of 'why is refunds slow') terminal.press(char)
    await until('what was typed', () =>
      screenOf(terminal.written).some((row) => row.includes('why is refunds slow')),
    )

    terminal.press('\x01') // ctrl+a
    for (const char of 'and search') terminal.press(char)
    terminal.press('\r')
    await until('the question', () => asked.length === 1)
    expect(theirWords(asked[0])).toBe('and search')
  })

  it('keeps the keyboard on the orchestrator after sending, until you leave it', async () => {
    const asked: string[] = []
    await start({
      thinker: {
        ask: async (text: string) => {
          asked.push(text)
          return 'ok'
        },
      },
    })
    await until('the first frame', () => terminal.written.includes('refunds'))

    terminal.press('\x1f') // opens the line you type into
    for (const char of 'why is refunds slow') terminal.press(char)
    terminal.press('\r')
    await until('the first question', () => asked.length === 1)

    // Nothing reopens the line: sending emptied it, it did not close it, so
    // the next sentence goes to the orchestrator and not to the agent in front.
    for (const char of 'and what about search') terminal.press(char)
    terminal.press('\r')
    await until('the second question', () => asked.length === 2)
    expect(asked.map(theirWords)).toEqual(['why is refunds slow', 'and what about search'])

    // Escape is the way out, and then the keyboard is the agent's again.
    terminal.written = ''
    terminal.press('\x1b')
    await until('the line to close', () =>
      screenOf(terminal.written).some((row) => row.includes('Ask Tade anything')),
    )
    for (const char of 'typed at the agent') terminal.press(char)
    terminal.press('\r')
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(asked).toHaveLength(2)
  })

  it('leaves the caret where it was when focus goes to an agent and comes back', async () => {
    const asked: string[] = []
    await start({
      thinker: {
        ask: async (text: string) => {
          asked.push(text)
          return 'ok'
        },
      },
    })
    await until('the first frame', () => terminal.written.includes('refunds'))

    terminal.press('\x1f') // opens the line you type into
    for (const char of 'why refunds slow') terminal.press(char)
    // Left, back to in front of "refunds": where the missing word goes.
    for (let i = 0; i < 'refunds slow'.length; i++) terminal.press('\x1b[D')
    await until('what was typed', () =>
      screenOf(terminal.written).some((row) => row.includes('why refunds slow')),
    )

    // Away and back. The line is not drawn meanwhile and is not emptied
    // either: the words, the caret and what is selected on them are the
    // orchestrator's, not the focus's.
    terminal.press('\t')
    await until('the line to close', () =>
      screenOf(terminal.written).every((row) => !row.includes('why refunds slow')),
    )
    terminal.press('\x1b[Z') // shift+tab, back to the orchestrator
    await until('the line, back as it was', () =>
      screenOf(terminal.written).some((row) => row.includes('why refunds slow')),
    )

    // Typed where the caret was left, not at the end of the line.
    for (const char of 'is ') terminal.press(char)
    terminal.press('\r')
    await until('the question', () => asked.length === 1)
    expect(asked.map(theirWords)).toEqual(['why is refunds slow'])
  })

  it('stops the orchestrator on escape, and leaves what you typed alone', async () => {
    const stops: number[] = []
    const listeners: Array<(event: ThinkerEvent) => void> = []
    await start({
      thinker: {
        onEvent: (listener) => {
          listeners.push(listener)
          return () => {}
        },
        offers: {
          harness: 'pi',
          interrupt: { shown: true, support: 'live', note: null },
          levels: THINKING_LEVELS,
        },
        interrupt: async () => {
          stops.push(1)
          for (const listener of listeners) listener({ type: 'idle' })
        },
        // Never answers: this is the turn you get tired of waiting for.
        ask: () => new Promise<string>(() => {}),
      },
    })
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.press('\x1f')
    for (const char of 'why is refunds slow') terminal.press(char)
    terminal.press('\r')
    await until('it to be thinking', () =>
      screenOf(terminal.written).some((row) => THINKING.test(row)),
    )

    // The next sentence, half written, while it is still working.
    for (const char of 'and also search') terminal.press(char)
    await until('the half-written line', () =>
      screenOf(terminal.written).some((row) => row.includes('and also search')),
    )

    terminal.press('\x1b')
    await until('the turn to be stopped', () => stops.length === 1)
    await until('it to stop saying it is thinking', () =>
      screenOf(terminal.written).every((row) => !THINKING.test(row)),
    )

    // The whole point: the half-written message is still there, still being
    // typed, and the next character lands on the end of it.
    terminal.written = ''
    terminal.press('!')
    await until('the line to have kept what you typed', () =>
      screenOf(terminal.written).some((row) => row.includes('and also search!')),
    )
  })

  it('says so rather than swallowing escape, where its harness cannot be stopped', async () => {
    await start({
      thinker: {
        offers: {
          harness: 'codex',
          interrupt: { shown: false, support: 'none', note: 'runs a turn to the end' },
          levels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
        },
        ask: () => new Promise<string>(() => {}),
      },
    })
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.press('\x1f')
    for (const char of 'why is refunds slow') terminal.press(char)
    terminal.press('\r')
    await until('it to be thinking', () =>
      screenOf(terminal.written).some((row) => THINKING.test(row)),
    )
    terminal.written = ''
    terminal.press('\x1b')
    await until('the reason', () =>
      screenOf(terminal.written).some((row) => row.includes('runs a turn to the end')),
    )
  })

  it('throws away what you typed on ctrl+c, and keeps the line open', async () => {
    const asked: string[] = []
    await start({
      thinker: {
        ask: async (text: string) => {
          asked.push(text)
          return 'ok'
        },
      },
    })
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.press('\x1f')
    for (const char of 'why is refunds slow') terminal.press(char)
    await until('what was typed', () =>
      screenOf(terminal.written).some((row) => row.includes('why is refunds slow')),
    )

    terminal.written = ''
    terminal.press('\x03') // ctrl+c: the line, not Tade
    await until('the line to be empty', () =>
      screenOf(terminal.written).every((row) => !row.includes('why is refunds slow')),
    )
    // Emptied, not closed, and Tade is still open: the next sentence goes to
    // the orchestrator without reopening anything.
    for (const char of 'and search') terminal.press(char)
    terminal.press('\r')
    await until('the question', () => asked.length === 1)
    expect(theirWords(asked[0])).toBe('and search')
  })

  it('brings back what you said with up, and finds it with ctrl+r, in the next window too', async () => {
    const asked: string[] = []
    const thinker = {
      ask: async (text: string) => {
        asked.push(text)
        return 'ok'
      },
    }
    const first = await start({ thinker })
    await until('the first frame', () => terminal.written.includes('refunds'))
    for (const line of ['why is refunds slow', 'what changed in search']) {
      terminal.press('\x1f')
      for (const char of line) terminal.press(char)
      terminal.press('\r')
    }
    await until('both to be asked', () => asked.length === 2)
    await until(
      'both journaled',
      async () => (await client.events({ types: ['said'] })).length === 2,
    )
    // The line as pi's editor draws it: the words, then the cursor after them.
    const onLine = (text: string) => () =>
      screenOf(terminal.written).some((row) => row.trimEnd() === ` ${text}`)

    // Up twice is the one before last; down comes back.
    terminal.press('\x1f')
    terminal.press('\x1b[A')
    terminal.press('\x1b[A')
    await until('the older line back', onLine('why is refunds slow'))
    terminal.press('\x1b[B')
    await until('the newer line back', onLine('what changed in search'))
    terminal.press('\x1b')

    // A new window finds it in the journal: ctrl+r, a few letters, enter.
    await first.stop()
    terminal.written = ''
    await start({ thinker })
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.press('\x1f')
    terminal.press('\x12')
    for (const char of 'refunds') terminal.press(char)
    await until('the match', () =>
      screenOf(terminal.written).some(
        (row) => row.includes('search: refunds▏') && row.includes('why is refunds slow'),
      ),
    )
    terminal.press('\r')
    await until('it sent again', () => asked.length === 3)
    expect(theirWords(asked[2])).toBe('why is refunds slow')
  })

  it('types to the orchestrator when no agent has focus', async () => {
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    // Tab past every pane to the orchestrator, which is one of the things you
    // can focus precisely so that there is always somewhere to type.
    terminal.press('\t')
    terminal.press('\t')
    terminal.written = ''
    terminal.press('h')
    terminal.press('i')
    await until('the typed line', () => terminal.written.includes('hi'))
  })

  it('offers its commands when you type a slash', async () => {
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.press('\t')
    terminal.press('\t')
    terminal.written = ''
    terminal.press('/')
    await until('the command list', () => terminal.written.includes('/new'))
    expect(terminal.written).toContain('/settings')
  })

  it('moves through its commands with the arrows, and enter carries out the one picked', async () => {
    // 24 rows leave the menu far fewer rows than it has commands: the arrows
    // scroll it, and what is below is said on its last row.
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.press('\t')
    terminal.press('\t')
    terminal.press('/')
    await until('the command list', () =>
      screenOf(terminal.written).some((row) => /↓ \d+ command/.test(row)),
    )
    // Down to /help, near the end, a row at a time: the menu scrolls to keep
    // the pick in view, and the rows that went off the top are counted.
    const picked = () => screenOf(terminal.written).find((row) => row.startsWith('›')) ?? ''
    for (let i = 0; i < 40 && !picked().startsWith('›/help'); i++) {
      const was = picked()
      terminal.press('\x1b[B')
      await until('the pick moved', () => picked() !== was)
    }
    expect(picked()).toMatch(/^›\/help/)
    expect(screenOf(terminal.written).some((row) => /↑ \d/.test(row))).toBe(true)
    terminal.written = ''
    terminal.press('\r')
    // /help, and not /new, the first its word begins: it says the keys.
    await until('what /help says', () => terminal.written.includes('/ lists commands'))
  })

  it('puts the caret where you click in what you have typed', async () => {
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    // Clicking the line opens it; then it takes what you type.
    const line = find('Ask Tade anything')
    click(line.col, line.row)
    await until('the line open', () =>
      screenOf(terminal.written).some((row) => row.includes('enter sends')),
    )
    for (const char of 'abcdef') terminal.press(char)
    await until('what was typed', () =>
      screenOf(terminal.written).some((row) => row.includes('abcdef')),
    )
    // A click in the middle of it, and then a letter: it lands where the click was.
    const typed = find('abcdef')
    click(typed.col + 2, typed.row)
    terminal.press('X')
    await until('the caret moved', () =>
      screenOf(terminal.written).some((row) => row.includes('abXcdef')),
    )
  })

  it('answers the Inbox card by its keys, and in a box once you type: digits pick, words wrap and grow, enter sends', async () => {
    terminal.rows = 40
    const ask = (id: string, question: string) =>
      client.log.append({
        type: 'question_asked',
        detail: { id, question, options: ['one row', 'two rows'], to: 'person' },
      })
    await ask('q1', 'Which spacing?')
    await ask('q2', 'Which colour?')
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    const shown = (text: string) =>
      Array.from(screenOf(terminal.written), (row) => row ?? '').some((row) => row.includes(text))
    /** The card's side of each row on screen. */
    const card = () =>
      Array.from(screenOf(terminal.written), (row) => (row ?? '').split('│').at(-1) ?? '')
    /** The box's last row of words: the one above the rule that ends it. */
    const boxEnd = () => {
      const rows = card()
      const from = rows.findIndex((row) => row.includes('none of those'))
      const foot = rows.findIndex((row, at) => at > from && /─{5}/.test(row))
      return from < 0 || foot < 0 ? '' : (rows[foot - 1] ?? '')
    }
    terminal.written = ''
    terminal.press('\x1f')
    for (const char of '/decisions') terminal.press(char)
    terminal.press('\r')
    await until(
      'the card and its box',
      () => shown('Which spacing?') && shown('Answer in your own'),
    )
    // Escape leaves the line for the card, which has the keys: its foot says them.
    terminal.press('\x1b')
    await until('the card’s keys', () => shown('1–2 pick') && shown('j/k next'))
    // A digit at an empty box is the answer it numbers, and the next comes in front.
    terminal.press('2')
    const answered = async () =>
      (await client.events({ types: ['question_answered'], limit: 10 })).map(
        (one) => one.detail.answer,
      )
    // Paced by the answer and the card, never by the question's words: UP NEXT
    // titles each row by what it asks, so "Which colour?" is on screen before
    // the press, and waiting on it waited on nothing.
    let said: unknown[] = []
    await until('the answer written', () => {
      void answered().then((now) => {
        said = now
      })
      return said.length > 0
    })
    expect(said).toEqual(['two rows'])
    await until('the next one in front', () => !shown('Which spacing?'))
    // Words typed there, a line break with shift+enter, and a line long
    // enough to wrap: the box grows to every row of them.
    const long =
      'a warmer grey than the rule, and darker where it is pressed so it reads as a press'
    // Typing a word takes the box, its first letter kept: `n` is no key of the card's.
    for (const char of 'none of those') terminal.press(char)
    await until('the box with the keys', () => shown('esc back to the keys'))
    terminal.press('\x1b[13;2u')
    for (const char of long) terminal.press(char)
    await until('both lines in the box', () => shown('none of those') && /press *$/.test(boxEnd()))
    const rows = card()
    const first = rows.findIndex((row) => row.includes('none of those'))
    const last = rows.findIndex((row) => row.includes('a warmer grey'))
    expect(last).toBe(first + 1)
    // Wrapped: more rows of it under the second line before the box's rule.
    expect(rows[last + 1]).not.toMatch(/─{5}/)
    // A digit with words in the box is a digit typed.
    terminal.press('3')
    await until('the digit typed', () => /press3 *$/.test(boxEnd()))
    terminal.press('\r')
    await until('the answer written down', async () => (await answered()).length === 2)
    expect((await answered())[1]).toBe(`none of those\n${long}3`)
    expect(screenOf(terminal.written).join('\n')).not.toContain('Your answer')
  })

  it('steps with j, takes the recommendation with y, and leaves one for later with l', async () => {
    terminal.rows = 40
    const ask = (id: string, question: string, recommended?: number) =>
      client.log.append({
        type: 'question_asked',
        detail: {
          id,
          question,
          options: ['one row', 'two rows'],
          to: 'person',
          ...(recommended === undefined ? {} : { recommended }),
        },
      })
    await ask('q1', 'Which spacing?')
    await ask('q2', 'Which colour?', 1)
    await ask('q3', 'Which font?')
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    const shown = (text: string) =>
      Array.from(screenOf(terminal.written), (row) => row ?? '').some((row) => row.includes(text))
    /** The card's head, where `n of m` says which is in front. */
    const front = (n: number) => shown(`${n} of `)
    terminal.press('\x1f')
    for (const char of '/decisions') terminal.press(char)
    terminal.press('\r')
    await until('the card', () => shown('Answer in your own'))
    terminal.press('\x1b')
    await until('the card’s keys', () => shown('j/k next') && front(1))
    terminal.press('j')
    await until('the next one', () => front(2) && shown('y recommended'))
    terminal.press('y')
    const lines = async (type: 'question_answered' | 'inbox_later') =>
      (await client.events({ types: [type], limit: 10 })).map((one) => one.detail)
    let got: Record<string, unknown>[] = []
    await until('the recommendation taken', () => {
      void lines('question_answered').then((now) => {
        got = now
      })
      return got.length > 0
    })
    expect(got[0]).toMatchObject({ id: 'q2', answer: 'two rows', picked: 1 })
    // Later: its choices on the card, then one by its number.
    terminal.press('l')
    await until('the Later choices', () => shown('Tomorrow 9:00') && shown('leave it until then'))
    terminal.press('4')
    got = []
    await until('left for later', () => {
      void lines('inbox_later').then((now) => {
        got = now
      })
      return got.length > 0
    })
    expect(got[0]).toMatchObject({ until: null })
    await until('the Later group', () => shown('LATER'))
  })

  it('reads on down a card longer than its pane with page down and the arrows, and a digit still picks', async () => {
    terminal.rows = 24
    // A question that wraps to more rows than the pane has: its answers are
    // under the fold until the card is scrolled.
    const long = Array.from({ length: 24 }, (_, i) => `clause-${i} of a long question`).join(' ')
    await client.log.append({
      type: 'question_asked',
      detail: { id: 'q1', question: long, options: ['first-answer', 'last-answer'], to: 'person' },
    })
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    // The card's side of the screen only: the list down the left titles the item by its words too.
    const shown = (text: string) =>
      Array.from(screenOf(terminal.written), (row) => (row ?? '').split('│').at(-1) ?? '').some(
        (row) => row.includes(text),
      )
    terminal.press('\x1f')
    for (const char of '/decisions') terminal.press(char)
    terminal.press('\r')
    await until('the card', () => shown('clause-0 of'))
    terminal.press('\x1b')
    expect(shown('last-answer')).toBe(false)
    // Page down reads on to the answers; up an arrow at a time goes back.
    // One press a drawn frame: several pages before a frame can skip the window the answers are in.
    for (let left = 10; left > 0 && !(shown('last-answer') && !shown('clause-0 of')); left--) {
      const drawn = terminal.written.length
      terminal.press('\x1b[6~')
      await until('the card to page', () => terminal.written.length > drawn)
    }
    expect(shown('last-answer') && !shown('clause-0 of')).toBe(true)
    terminal.press('\x1b[5~')
    terminal.press('\x1b[5~')
    for (const _ of Array(30)) terminal.press('\x1b[A')
    await until('back at its top', () => shown('clause-0 of'))
    // Down an arrow at a time reaches the answers too, and stays on this card.
    for (const _ of Array(40)) terminal.press('\x1b[B')
    await until('the answers again', () => shown('last-answer'))
    // A digit picks while it is scrolled.
    terminal.press('2')
    let said: unknown[] = []
    await until('the answer written', () => {
      void client.events({ types: ['question_answered'], limit: 10 }).then((now) => {
        said = now.map((one) => one.detail.answer)
      })
      return said.length > 0
    })
    expect(said).toEqual(['last-answer'])
  })

  it('takes the Threads place’s keys: n asks for a new thread, and T opens the line to Tade', async () => {
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    // Into the place by its command, as anybody without a mouse gets there.
    terminal.press('\x1f')
    for (const char of '/threads') terminal.press(char)
    terminal.press('\r')
    await until('the Threads place', () =>
      screenOf(terminal.written).some((row) => row.includes('THREADS')),
    )
    // Off the line, now empty, so the window has the keys.
    terminal.press('\x1b')
    await until(
      'the line left',
      () => !screenOf(terminal.written).some((row) => row.includes('enter sends')),
    )
    // n is the place's, never the first letter of a line to Tade: a draft, with the line open
    // on it for its first line, and the n not typed into it.
    terminal.press('n')
    await until('the draft', () =>
      screenOf(terminal.written).some((row) => row.includes('Nothing is kept until')),
    )
    expect(screenOf(terminal.written).some((row) => /enter sends/.test(row))).toBe(true)
    expect(screenOf(terminal.written).some((row) => /❯\s*n\s*$/.test(row))).toBe(false)
    // Put away unsent: nothing was written, and the line is left.
    terminal.press('\x1b')
    await until(
      'the line left',
      () => !screenOf(terminal.written).some((row) => row.includes('enter sends')),
    )
    // T, as a kitty terminal spells it too: the line, open and empty.
    terminal.press('\x1b[116;2u')
    await until('the line open', () =>
      screenOf(terminal.written).some((row) => row.includes('enter sends')),
    )
  })
})
