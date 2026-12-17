import { describe, expect, it } from 'vitest'
import { NOBODY_LOOKING, ON_ANOTHER_MACHINE, ON_THIS_MACHINE } from '../../src/faces.ts'
import { focusTask, initialState } from '../../src/model.ts'
import { diffPanel } from '../../src/panels/diff/state.ts'
import { diffBody } from '../../src/panels/diff/view.ts'
import { COLOUR } from '../../src/skin.ts'
import { copySaying, type Subject, type Wiring } from '../../src/wire/context.ts'
import { panelInputsOf } from '../../src/wire/frame.ts'
import { FakeTerminal, screenOf, until, windowUnderTest } from './harness.ts'

// A heart that takes faces (`Heart.attach`, `App.attach`): the window drawn
// again on another terminal, at its size and from its own place in the window,
// over the heart the machine's own window already beats.

/** The widest row a terminal shows, and how many rows have something on them. */
function extent(written: string): { columns: number; rows: number } {
  const rows = screenOf(written)
  return {
    columns: Math.max(0, ...rows.map((row) => row.trimEnd().length)),
    rows: rows.filter((row) => row.trim() !== '').length,
  }
}

/** A terminal of its own size, as a second face is drawn on. */
function sized(columns: number, rows: number): FakeTerminal {
  const terminal = new FakeTerminal()
  terminal.columns = columns
  terminal.rows = rows
  return terminal
}

describe('a second face on a running heart', () => {
  let terminal: FakeTerminal
  const { start } = windowUnderTest((wired) => {
    terminal = wired.terminal
  })

  it('draws the window at its own size while the first keeps drawing at its', async () => {
    const app = await start()
    const second = sized(132, 39)
    const attached = app.attach(second, { capabilities: ON_ANOTHER_MACHINE })
    await until('the second face to draw the agents', () =>
      screenOf(second.written).some((row) => row.includes('refunds')),
    )
    const drawn = extent(second.written)
    expect(drawn.columns, 'the second face is as wide as its own terminal').toBeGreaterThan(80)
    expect(drawn.columns).toBeLessThanOrEqual(132)
    expect(drawn.rows, 'and as tall').toBeGreaterThan(24)

    // The first keeps drawing, at a size of its own, with the second there.
    const from = terminal.written.length
    terminal.resize(100, 30)
    await until('the first face to draw again at its new size', () => {
      const rows = screenOf(terminal.written.slice(from))
      return rows.some((row) => row.includes('refunds'))
    })
    expect(extent(second.written).columns, 'and the second stays at its own').toBeGreaterThan(100)
    attached.detach()
  })

  it('looks where it looks, and the machine’s own window stays where it was', async () => {
    const app = await start()
    const second = sized(132, 39)
    const attached = app.attach(second, { capabilities: ON_ANOTHER_MACHINE })
    await until('the second face to draw', () => second.written.includes('refunds'))
    const here = attached.face.state.focused
    const elsewhere = attached.face.state.panes.find((pane) => pane.task !== here)?.task
    expect(elsewhere, 'two agents to stand at').toBeDefined()

    attached.face.put(focusTask(attached.face.state, elsewhere ?? ''))
    attached.draw()
    expect(attached.face.state.focused).toBe(elsewhere)
    // A face that comes now starts where the machine's own window is: which
    // is where it was, because the second face's focus was its own.
    const third = app.attach(sized(90, 30), { capabilities: ON_ANOTHER_MACHINE })
    expect(third.face.state.focused).toBe(here)
    // And the facts are the same objects on every face.
    expect(third.face.state.panes).toBe(attached.face.state.panes)
    third.detach()
    attached.detach()
  })

  it('is drawn no more once it has gone, and cannot be served', async () => {
    const app = await start()
    const second = sized(120, 36)
    const attached = app.attach(second, { capabilities: ON_ANOTHER_MACHINE })
    await until('the second face to draw', () => second.written.includes('refunds'))
    attached.detach()
    const after = second.written.length
    const from = terminal.written.length
    terminal.resize(90, 28)
    await until('the first face to draw again', () => terminal.written.length > from)
    // Left as it was found, and then nothing more.
    const cleared = second.written.length
    expect(cleared).toBeGreaterThanOrEqual(after)
    terminal.resize(96, 30)
    await until('the first face to draw once more', () => terminal.written.length > from + 1)
    expect(second.written.length).toBe(cleared)
    expect(() => attached.face.as(() => 0)).toThrow('that face has gone from this heart')
  })

  it('is painted in the skin declared for its terminal, the line you type on included, and the window keeps its own', async () => {
    // The window here paints nothing (a pipe); the face says its terminal
    // shows colour. What a subject paints into the frame itself — the line's
    // rules, in the colour of something you can act on — is the face's.
    const app = await start()
    const second = sized(120, 36)
    const attached = app.attach(second, { capabilities: ON_ANOTHER_MACHINE, skin: COLOUR })
    const line = 'a line both faces draw'
    attached.face.put({ ...attached.face.state, dictation: line })
    attached.draw()
    await until('the second face to draw the line', () => second.written.includes(line))
    await until('the window to draw it too', () => terminal.written.includes(line))
    const rule = COLOUR.signal('─')
    const opening = rule.slice(0, rule.indexOf('─'))
    expect(second.written, 'the face draws the line’s rules in colour').toContain(opening)
    expect(terminal.written, 'and the window its own, in none').not.toContain(opening)
    attached.detach()
  })

  it('follows the window’s skin when its terminal says its colours, though it came before the answer', async () => {
    // A window whose terminal shows true colour: it draws the designed 256
    // until the terminal says its ground and text, then steps its greys off
    // that ground. A face that declared no skin is drawn in whichever it is.
    const app = await start({
      skinFrom: { env: { TERM: 'xterm-ghostty', COLORTERM: 'truecolor' }, tty: true },
    })
    const second = sized(120, 36)
    const attached = app.attach(second, { capabilities: ON_ANOTHER_MACHINE })
    await until('the second face to draw', () => second.written.includes('refunds'))
    expect(second.written, 'in the designed 256 before the answer').toContain('\x1b[38;5;')
    expect(second.written, 'and nothing in true colour yet').not.toContain('\x1b[38;2;')

    // Ghostty's defaults, as it says them, and DA to say the replies are over.
    const from = second.written.length
    terminal.press('\x1b]10;rgb:ffff/ffff/ffff\x1b\\')
    terminal.press('\x1b]11;rgb:2828/2c2c/3434\x07')
    terminal.press('\x1b[?62;22c')
    await until('the window to draw in the derived greys', () =>
      terminal.written.includes('\x1b[38;2;'),
    )
    await until('the second face to follow it', () =>
      second.written.slice(from).includes('\x1b[38;2;'),
    )
    attached.detach()
  })

  it('lays a panel’s body out at the size of the face it is drawn for, not the machine’s terminal', async () => {
    // A diff or a file opened on a phone folds at the phone's width: what a
    // subject sizes inside a frame asks the face being served (`Heart.room`).
    const app = await start()
    terminal.resize(200, 60)
    const small = app.attach(sized(80, 24), { capabilities: ON_ANOTHER_MACHINE })
    const large = app.attach(sized(200, 60), { capabilities: ON_ANOTHER_MACHINE })
    const subjects = (app as unknown as { subjects: readonly Subject[] }).subjects
    const open = diffPanel('app/refunds', ['a.ts'])
    const body = (face: typeof small) =>
      face.face.as(() => {
        face.face.put({ ...face.face.state, panel: open })
        return panelInputsOf(subjects, open).body
      })
    expect(body(small), 'the small face’s diff body').toBe(diffBody(80, 24))
    expect(body(large), 'and the large one’s').toBe(diffBody(200, 60))
    expect(diffBody(80, 24)).toBeLessThan(diffBody(200, 60))
    large.detach()
    small.detach()
  })
})

describe('what a face can do on its machine', () => {
  /** A wire as one face sees it, recording what would have been copied. */
  function wireFor(face: Wiring['face']): { wire: Wiring; copied: string[] } {
    const copied: string[] = []
    let state = initialState()
    const wire = {
      face,
      opts: {
        clipboard: {
          write: async (text: string) => {
            copied.push(text)
            return true
          },
        },
      },
      get state() {
        return state
      },
      put: (next: typeof state) => {
        state = next
      },
      now: () => 0,
      draw: () => {},
    } as unknown as Wiring
    return { wire, copied }
  }

  it('copies to the clipboard only where that clipboard is in front of the face', async () => {
    const here = wireFor(ON_THIS_MACHINE)
    await copySaying(here.wire, 'a branch', () => {})
    expect(here.copied).toEqual(['a branch'])

    for (const face of [ON_ANOTHER_MACHINE, NOBODY_LOOKING]) {
      const there = wireFor(face)
      await copySaying(there.wire, 'a branch', () => {})
      expect(there.copied, 'nothing copied on a clipboard nobody there has').toEqual([])
      expect(there.wire.state.notice).toBe(face.why.clipboard)
    }
  })
})
