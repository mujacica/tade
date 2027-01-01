import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { THINKING_LEVELS } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { asPaste } from '../../src/images.ts'
import { type FakeTerminal, screenOf, until, windowUnderTest } from './harness.ts'

// The whole window at 80 by 24, written in as a person does: a press or `n` puts the cursor in the
// channel's own box, tab goes to Tade's line and back, and sending starts a thread there.

describe('writing in the Threads place', () => {
  let terminal: FakeTerminal
  const { start, newTerminal, click, find } = windowUnderTest((wired) => {
    terminal = wired.terminal
  })
  const shown = (what: RegExp) => screenOf(terminal.written).some((row) => what.test(row))
  const see = (what: string, row: RegExp) => until(what, () => shown(row))
  const type = (text: string) => {
    for (const char of text) terminal.press(char)
  }

  it('puts the cursor in the channel’s box, keeps each draft, and starts a thread', async () => {
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.press('\x1f')
    type('/threads')
    terminal.press('\r')
    await see('the channel’s box', /╭─ New thread/)
    await see('the line being Tade’s', /↳ Tade/)

    const box = find('click or n to write')
    click(box.col + 1, box.row)
    await see('the cursor in the box', /╭─ New thread ─ To Tade/)
    type('hello there')
    await see('the words in the box', /││ *hello there *│/)

    terminal.press('\t')
    await see('the cursor on Tade’s line', /↳ Tade.*enter sends/)
    type('for tade')
    await see('both drafts', /^\s*for tade/)
    expect(shown(/││ *hello there *│/)).toBe(true)

    terminal.press('\t')
    await see('the cursor back in the box', /╭─ New thread ─ To Tade/)
    terminal.press('\x1b')
    await see('the box left with its words', /click or n to write/)
    expect(shown(/││ *hello there *│/)).toBe(true)

    terminal.press('n')
    await see('the box again', /╭─ New thread ─ To Tade/)
    terminal.press('\r')
    await see('the thread it began, in the channel, and who is asked', /Tade is thinking/)
    // Sent from the box, which stays open and empty for the next one.
    expect(shown(/hello there/)).toBe(true)
    expect(shown(/││ *hello there *│/)).toBe(false)
    expect(shown(/╭─ New thread ─ To Tade/)).toBe(true)
    expect(shown(/^\s*for tade/)).toBe(true)
  })
  it('takes a paste and a picture in the channel’s box, and sends neither from Tade’s line', async () => {
    const shot = join(tmp('tade-shot-'), 'shot.png')
    writeFileSync(shot, Buffer.from('89504e470d0a1a0a', 'hex'))
    terminal.rows = 40
    await start({
      clipboard: {
        watch: (told) => {
          told({ copy: '7', image: true })
          return { stop: () => {} }
        },
        image: async () => shot,
        text: async () => '',
      },
    })
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.press('\x1f')
    type('/threads')
    terminal.press('\r')
    await see('the channel’s box', /╭─ New thread/)
    terminal.press('\x1b')
    terminal.press('n')
    await see('the cursor in the box', /╭─ New thread ─ To Tade/)
    terminal.press(asPaste('pasted words'))
    await see('the paste in the box', /││ *pasted words *│/)
    // Once it is offered there, as a picture taken before the clipboard was seen is offered again.
    await see('the picture offered in the box', /╰─.*▣ Screenshot/)
    terminal.press(asPaste(''))
    await see('the picture in the box', /││ *▣ shot\.png/)

    terminal.press('\t')
    await see('the cursor on Tade’s line', /↳ Tade.*enter sends/)
    // Still the channel's, and only there.
    const pictures = screenOf(terminal.written).filter((row) => row.includes('▣ shot.png'))
    expect(pictures).toHaveLength(1)
    expect(pictures[0]).toMatch(/││ *▣ shot\.png/)

    terminal.press('\t')
    await see('the cursor back in the box', /╭─ New thread ─ To Tade/)
    terminal.press('\r')
    await see('the thread it began, and who is asked', /Tade is thinking/)
    await until('the box emptied', () => !shown(/││ *(▣ shot\.png|pasted words)/))
    expect(shown(/pasted words/)).toBe(true)
  })

  const atChannel = async () => {
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.press('\x1f')
    type('/threads')
    terminal.press('\r')
    await see('the channel’s box', /╭─ New thread/)
    terminal.press('\x1b')
    terminal.press('n')
    await see('the cursor in the box', /╭─ New thread ─ To Tade/)
  }

  it('begins a thread with a dropped file alone, and draws it there by its name', async () => {
    const log = join(tmp('tade-log-'), 'build.log')
    writeFileSync(log, 'it failed')
    terminal.rows = 40
    await start()
    await atChannel()
    terminal.press(asPaste(log))
    // Asked who it is for, on the box being typed in.
    await see('who it is for', /Send build\.log to/)
    terminal.press('\r')
    await see('the file in the box', /││ *▣ build\.log/)
    terminal.press('\r')
    await see('who is asked', /Tade is thinking/)
    await until('the box emptied', () => !shown(/││ *▣ build\.log/))
    await see('the file under the message', /▣ build\.log/)
  })

  it('brings back what was said there on ↑, as Tade’s line does', async () => {
    await start()
    await atChannel()
    type('what is left')
    terminal.press('\r')
    await see('who is asked', /Tade is thinking/)
    await until('the box emptied', () => !shown(/││ *what is left/))
    terminal.press('\x1b[A')
    await see('the words again', /││ *what is left/)
  })

  it('keeps what is half written past a restart', async () => {
    const first = await start()
    await atChannel()
    type('half a question')
    await see('the words', /││ *half a question/)
    await first.stop()
    terminal = newTerminal()
    await start()
    await atChannel()
    await see('the words again', /││ *half a question/)
  })

  it('stops the answer in the open thread on escape, and leaves what is typed there alone', async () => {
    // Wide enough that the thread's box says whom it asks beside its name.
    terminal.columns = 160
    terminal.rows = 40
    let stopped = 0
    let fail = (_: Error) => {}
    await start({
      thinker: {
        onEvent: () => () => {},
        offers: {
          harness: 'pi',
          interrupt: { shown: true, support: 'live', note: null },
          levels: THINKING_LEVELS,
        },
        ask: async () => '',
        askAlone: (_text, _images, opts) => {
          opts?.began?.()
          return new Promise<string>((_, reject) => {
            fail = reject
          })
        },
        interrupt: async () => {
          stopped++
          fail(new Error('it was stopped before it said anything'))
        },
      },
    })
    await atChannel()
    type('a long question')
    terminal.press('\r')
    await see('who is asked', /Tade is thinking/)
    // The message in the channel, not the same words in Tade's own conversation under it.
    const root = find('     a long question')
    click(root.col + 6, root.row)
    await see('the thread’s box', /Reply in this thread/)
    const box = find('Reply in this thread')
    click(box.col + 1, box.row + 1)
    await see('the cursor in the thread’s box', /╭─ Reply in this thread ─ To Tade/)
    type('half a reply')
    await see('the words', /││ *half a reply/)
    const before = stopped
    terminal.press('\x1b')
    await until('the answer stopped', () => stopped === before + 1)
    expect(shown(/││ *half a reply/)).toBe(true)
  })
})
