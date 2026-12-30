// By file rather than from the package's root, which loads all of pi-tui: a lane starts lighter.
import { Editor } from '@earendil-works/pi-tui/dist/components/editor.js'
import { parseKey } from '@earendil-works/pi-tui/dist/keys.js'
import { CURSOR_MARKER } from '@earendil-works/pi-tui/dist/tui.js'
import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui/dist/utils.js'
import { type HistorySearch, remembered, searchStep, startSearch } from '@tade/core/pure'
import { cellsOf, clipboardKey, LineSelection, putCaret, rowStarts } from '@tade/input'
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
//
// **Selecting is the orchestrator's line's too** — the same class, `@tade/input`'s
// `LineSelection`, laid over the same editor: shift and an arrow, a word, home or end reach;
// ctrl+a takes everything; typing or pasting replaces what is selected and backspace or delete
// takes it out; a move without shift lets it go; Cmd+C or ctrl+shift+c copies it and Cmd+X or
// ctrl+shift+x cuts it. Kept beside the editor rather than replacing it, because the editor
// already wraps, scrolls, collapses a paste and walks the history, and a second editor here would
// be all of that again. The drawing gets the selected cells of each row (`Typed.selected`).
//
// **A message brought back is stepped over whole.** The editor puts the caret at the start of one
// ↑ brought back and at the end of one ↓ did, and only walks on from the first or the last row —
// so ↓ after ↑ went down a long message a row at a time, and looked as if it could never get back
// to the empty box. While what is in the box is still exactly what the history put there, ↑ and ↓
// go straight to the next one, and past the newest to what was being typed; once it is changed
// the arrows move through its rows again (`recalled`).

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
  /** What is selected: the orchestrator's line's own rules, over this editor. */
  private readonly selection: LineSelection
  /** Where copied and cut text goes: the clipboard, in a lane (`terminal.ts`). */
  private readonly copy: (text: string) => void
  /** What ↑ or ↓ last brought back out of the history, while the box still holds exactly that. */
  private recalled: string | null = null
  /** Pictures attached to what is typed (`lane-pictures.ts`): sent with it, by their paths. */
  private pictures: string[] = []

  /**
   * `rows` is the terminal's height, which is what the editor grows against; `copy` is handed
   * what is copied or cut.
   */
  constructor(
    rows: () => number,
    submit: (text: string) => void,
    copy: (text: string) => void = () => {},
  ) {
    this.submit = submit
    this.copy = copy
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
    this.selection = new LineSelection(this.editor)
    this.editor.onSubmit = (text) => {
      this.selection.letGo()
      if (!text.trim()) return
      this.remember([text])
      submit(text)
      this.pictures = []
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
          this.pictures = []
        }
      }
      return
    }
    if (key === 'ctrl+r') {
      this.selection.letGo()
      const started = startSearch(this.history, this.editor.getText())
      this.search = started.search
      this.editor.setText(started.line)
      return
    }
    const clip = clipboardKey(key)
    if (clip) {
      const text = this.selection.text()
      if (text) {
        this.copy(text)
        if (clip === 'cut') this.selection.remove()
      }
      return
    }
    if (this.selection.key(key ?? null)) return
    this.selection.beforeTyping(data, key ?? null)
    const before = this.editor.getText()
    const walking = key === 'up' || key === 'down'
    // Unchanged since the history put it there: the caret goes to the edge the arrow leaves by,
    // so the editor walks on to the next one rather than through this one's rows.
    if (walking && this.recalled !== null && before === this.recalled)
      putCaret(this.editor, key === 'up' ? 0 : before.length)
    this.editor.handleInput(data)
    const after = this.editor.getText()
    if (walking && after !== before) this.recalled = after === '' ? null : after
    else if (after !== this.recalled) this.recalled = null
  }

  /**
   * Escape, with something typed: what is selected is taken out, and with nothing selected all of
   * it is thrown away. False where the box was empty, so the key goes on to stop the turn.
   */
  escape(): boolean {
    if (this.empty) return false
    if (!this.selection.remove()) this.clear()
    return true
  }

  /** What is selected, as its text; null where nothing is. */
  get selected(): string | null {
    return this.selection.text()
  }

  /**
   * What is typed, taken out of the box and handed on as it would be sent — a paste whole — for
   * the key that sends it now (`terminal.ts`); null, and the box left as it is, where it is empty.
   */
  take(): string | null {
    const text = this.editor.getExpandedText().trim()
    if (!text) return null
    this.selection.letGo()
    this.editor.setText('')
    this.remember([text])
    return text
  }

  /** A picture attached to what is typed, by its path: once, however often it is dropped. */
  attach(path: string): void {
    if (!this.pictures.includes(path)) this.pictures = [...this.pictures, path]
  }

  /** The pictures attached, by their paths, in the order they were: what the next send carries. */
  get attached(): readonly string[] {
    return this.pictures
  }

  /** The pictures attached, let go of: they went with words, or were taken off. */
  unattach(): void {
    this.pictures = []
  }

  /** Text pasted, all of it at once, as pi takes a paste. */
  paste(text: string): void {
    // Pasted over a selection, as typing over one: it replaces it.
    this.selection.remove()
    this.editor.handleInput(`\x1b[200~${text}\x1b[201~`)
  }

  /** Everything typed thrown away. */
  clear(): void {
    this.search = null
    this.recalled = null
    this.pictures = []
    this.selection.letGo()
    this.editor.setText('')
  }

  /** Whether anything is typed, or attached. */
  get empty(): boolean {
    return this.editor.getText() === '' && this.pictures.length === 0
  }

  /** What is typed, laid out `width` cells wide. */
  typed(width: number): Typed {
    const drawn = this.editor.render(Math.max(LEAST, width))
    // Its top rule, a row per line in view, its bottom rule; then a menu, which is never opened.
    const bottom = drawn.findIndex((line, i) => i > 0 && /^─/.test(stripTerminalSequences(line)))
    const rows = drawn.slice(1, bottom < 0 ? undefined : bottom)
    // Where each row is in the text, for a selection up or down a row and for drawing one.
    const text = this.editor.getText()
    const starts = rowStarts(rows, text, 0)
    this.selection.rows = starts
    const span = this.selection.span()
    const selected = span ? starts.map((row) => cellsOf(row, text, span, 0)) : []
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
      ...(selected.some((cells) => cells !== null) ? { selected } : {}),
      ...(this.pictures.length > 0
        ? { attached: this.pictures.map((path) => path.split('/').at(-1) ?? path) }
        : {}),
      ...(this.search
        ? { search: { query: this.search.query, missing: this.search.missing } }
        : {}),
    }
  }
}
