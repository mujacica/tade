// By file rather than from the package's root, which loads all of pi-tui: a lane starts lighter.
import { Editor } from '@earendil-works/pi-tui/dist/components/editor.js'
import { parseKey } from '@earendil-works/pi-tui/dist/keys.js'
import { CURSOR_MARKER } from '@earendil-works/pi-tui/dist/tui.js'
import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui/dist/utils.js'
import { type HistorySearch, remembered, searchStep, startSearch } from '@tade/core/pure'
import type { Typed } from './draw.ts'

// The box you type in, in a lane Tade draws itself: pi's own editor, the one behind the
// orchestrator's line in the window, rather than a second one written here. It wraps what is
// typed over as many rows as it needs, up to three in ten of the terminal's rows and never fewer
// than five, and scrolls past that; shift+enter (or alt+enter, or ctrl+j) starts a new line; a
// long paste becomes `[paste #1 +40 lines]` and is sent whole; the arrows, home and end, word
// moves and deleting by word all work as they do on the orchestrator's line.
//
// The editor draws its own rules and paints its own cursor. Neither is wanted here: the rules
// are the lane's to draw (`boxLines` in `draw.ts`, amber while it has the keyboard, with the keys
// on them), and the cursor is the terminal's own, put where the editor's marker was. So this
// hands the drawing what the editor laid out — its rows, where the cursor is, and how much is out
// of view — and nothing of how the editor would have painted it.
//
// **What was said before comes back as it does on the orchestrator's line**: ↑ and ↓ walk it (the
// editor's own history, as there), and ctrl+r searches back through it — the window's rule, shared
// (`@tade/core`'s `said-history.ts`). It is this agent's: what its record says it was sent
// (`remember`), and what is sent from here.

/** The least the editor is drawn: what it is handed is the lane's width less the `❯ ` before it. */
const LEAST = 8

/** What the editor's rules say of what is out of view: `↑ 3 more`. */
const MORE = /([↑↓]) (\d+) more/

export class LaneInput {
  private readonly editor: Editor
  /** What was said to this agent, oldest first: what ctrl+r searches. */
  private history: string[] = []
  /** A search back through it, while one is under way. */
  private search: HistorySearch | null = null
  private readonly submit: (text: string) => void

  /** `rows` is the terminal's height, which is what the editor grows against. */
  constructor(rows: () => number, submit: (text: string) => void) {
    this.submit = submit
    // The editor asks its TUI two things: how tall the terminal is, and to draw again. The lane
    // draws after every key it is handed anyway, so the second is nothing.
    const tui = {
      terminal: {
        get rows() {
          return rows()
        },
      },
      requestRender() {},
    }
    const plain = (text: string) => text
    this.editor = new Editor(tui as never, {
      borderColor: plain,
      selectList: {
        selectedPrefix: plain,
        selectedText: plain,
        description: plain,
        scrollInfo: plain,
        noMatch: plain,
      },
    })
    // Focused, so it marks where the cursor is (`CURSOR_MARKER`).
    this.editor.focused = true
    this.editor.onSubmit = (text) => {
      if (!text.trim()) return
      this.remember([text])
      submit(text)
    }
  }

  /**
   * What was said to this agent before, oldest first, for ↑, ↓ and ctrl+r. A line said again moves
   * to the newest, as the editor's own history keeps it, so a record replayed again when a view
   * reaches its host again adds nothing.
   */
  remember(lines: readonly string[]): void {
    for (const line of lines) {
      const said = line.trim()
      if (!said) continue
      this.history = remembered(
        this.history.filter((one) => one !== said),
        said,
      )
      this.editor.addToHistory(said)
    }
  }

  /** Whether a search back through what was said has the keys. */
  get searching(): HistorySearch | null {
    return this.search
  }

  /** A key, as the terminal sent it: one whole sequence. */
  key(data: string): void {
    const key = parseKey(data)
    if (this.search) {
      const step = searchStep(this.search, this.history, this.editor.getText(), key, data)
      this.search = step.search
      this.editor.setText(step.line)
      if (step.send) {
        const text = this.editor.getExpandedText().trim()
        this.editor.setText('')
        if (text) {
          this.remember([text])
          this.submit(text)
        }
      }
      return
    }
    if (key === 'ctrl+r') {
      const started = startSearch(this.history, this.editor.getText())
      this.search = started.search
      this.editor.setText(started.line)
      return
    }
    this.editor.handleInput(data)
  }

  /**
   * What is typed, taken out of the box and handed on as it would be sent — a paste whole — for
   * the key that sends it now (`terminal.ts`); null, and the box left as it is, where it is empty.
   */
  take(): string | null {
    const text = this.editor.getExpandedText().trim()
    if (!text) return null
    this.editor.setText('')
    this.remember([text])
    return text
  }

  /** Text pasted, all of it at once, as pi takes a paste. */
  paste(text: string): void {
    this.editor.handleInput(`\x1b[200~${text}\x1b[201~`)
  }

  /** Everything typed thrown away. */
  clear(): void {
    this.search = null
    this.editor.setText('')
  }

  /** Whether anything is typed. */
  get empty(): boolean {
    return this.editor.getText() === ''
  }

  /** What is typed, laid out `width` cells wide. */
  typed(width: number): Typed {
    const drawn = this.editor.render(Math.max(LEAST, width))
    // Its top rule, a row per line in view, its bottom rule; then a menu, which is never opened.
    const bottom = drawn.findIndex((line, i) => i > 0 && /^─/.test(stripTerminalSequences(line)))
    const rows = drawn.slice(1, bottom < 0 ? undefined : bottom)
    let cursor = { row: 0, col: 0 }
    const plain = rows.map((row, i) => {
      const at = row.indexOf(CURSOR_MARKER)
      if (at >= 0) cursor = { row: i, col: visibleWidth(row.slice(0, at)) }
      return stripTerminalSequences(row).trimEnd()
    })
    const more = (line: string | undefined) =>
      Number(MORE.exec(stripTerminalSequences(line ?? ''))?.[2] ?? 0)
    return {
      rows: plain.length > 0 ? plain : [''],
      cursor,
      above: more(drawn[0]),
      below: bottom < 0 ? 0 : more(drawn[bottom]),
      ...(this.search
        ? { search: { query: this.search.query, missing: this.search.missing } }
        : {}),
    }
  }
}
