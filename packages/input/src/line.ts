import {
  caretOf,
  cutSpan,
  type Held,
  type LineKey,
  lineKey,
  putCaret,
  type RowStart,
  type Selection,
  type Span,
  sequenceFor,
  spanOf,
} from './input.ts'

// What is selected in a line pi's editor holds, and what a key does to it.
//
// The orchestrator's line in the window and the box you type in, in a lane a
// durable agent draws, are both pi's editor, and neither knows there is a
// selection. So what is selected is kept here, beside the editor: the anchor,
// where the selection was started — the head is the editor's own caret, read
// back out of it rather than remembered, so the two can never disagree. One
// class for both, because two copies of "shift and an arrow reach, ctrl+a
// takes all of it, typing replaces it" would drift the day one was fixed.
//
// Everything is done to the editor by pressing the keys a person would press
// (`putCaret`, `cutSpan`, `sequenceFor`), never by reaching into its state.

/** A printable key, which is somebody typing rather than a shortcut. */
export function printable(data: string): boolean {
  return data.length === 1 && data >= ' ' && data !== '\x7f'
}

export class LineSelection {
  private readonly editor: Held
  /** Where the selection was started, or nothing when nothing is selected. */
  anchor: number | null = null
  /**
   * The line's rows as they were last drawn, and where each starts in the
   * text: what a selection up or down a row is counted in (`rowStarts`).
   */
  rows: RowStart[] = []

  constructor(editor: Held) {
    this.editor = editor
  }

  /** Nothing selected any more; the caret stays where it is. */
  letGo(): void {
    this.anchor = null
  }

  /** What is selected, in reading order, or nothing. */
  span(): Span | null {
    if (this.anchor === null) return null
    const length = this.editor.getText().length
    const selection: Selection = {
      anchor: Math.max(0, Math.min(this.anchor, length)),
      head: caretOf(this.editor),
    }
    return spanOf(selection)
  }

  /** What is selected, as its text. */
  text(): string | null {
    const selected = this.span()
    if (!selected) return null
    return this.editor.getText().slice(selected.from, selected.to)
  }

  /** Take out what is selected, if anything is. Whether anything was. */
  remove(): boolean {
    const selected = this.span()
    this.anchor = null
    if (!selected) return false
    cutSpan(this.editor, selected)
    return true
  }

  /**
   * Before a key that is the editor's own reaches it: a letter or a line
   * break replaces what is selected; anything else the editor has its own
   * mind about, and a selection nobody can see the point of any more is let
   * go of.
   */
  beforeTyping(data: string, key: string | null): void {
    if (printable(data) || key === 'shift+enter' || key === 'alt+enter') this.remove()
    else this.anchor = null
  }

  /**
   * The keys a selection changes the meaning of, answered against what is
   * selected. True when the key was spent here and the editor must not also
   * see it. `key` is the key's name, as `parseKey` gives it.
   */
  key(key: string | null): boolean {
    const what: LineKey | null = lineKey(key)
    if (!what) return false
    const text = this.editor.getText()
    const selected = this.span()
    switch (what.do) {
      case 'select all':
        this.anchor = 0
        putCaret(this.editor, text.length)
        return true
      case 'delete':
        // With nothing selected it is the editor's own backspace, a grapheme
        // or a whole paste marker at a time.
        if (!selected) {
          this.anchor = null
          return false
        }
        this.remove()
        return true
      case 'move':
        return this.moveOrExtend(what, selected, text)
    }
  }

  /**
   * An arrow, home or end, with or without shift. Shift takes the selection
   * with the caret; without it a selection is let go of, and collapses to the
   * end the caret was sent towards rather than moving on from where it was.
   */
  private moveOrExtend(
    what: Extract<LineKey, { do: 'move' }>,
    selected: Span | null,
    text: string,
  ): boolean {
    if (!what.extend) {
      this.anchor = null
      if (!selected || what.by !== 'char') return false
      putCaret(this.editor, what.back ? selected.from : selected.to)
      return true
    }
    if (this.anchor === null) this.anchor = caretOf(this.editor)
    if (what.by === 'row') {
      putCaret(this.editor, this.rowStep(what.back, text))
      return true
    }
    // A page is more than this line has, however many rows it wraps to: it
    // reaches the end it was sent towards, which is what a text box shorter
    // than a page does.
    if (what.by === 'page') {
      putCaret(this.editor, what.back ? 0 : text.length)
      return true
    }
    const key =
      what.by === 'word'
        ? what.back
          ? 'alt+left'
          : 'alt+right'
        : what.by === 'line'
          ? what.back
            ? 'home'
            : 'end'
          : what.back
            ? 'left'
            : 'right'
    // The move itself is the editor's: it knows what a word is to it, and
    // where its own lines wrap.
    this.editor.handleInput(sequenceFor(key))
    return true
  }

  /**
   * Where the caret lands a row up or down: the same column of the row
   * before or after the one it is on, counted in the rows the line was last
   * drawn as — past the first is the very start, past the last is the very
   * end, which is what a text box does. The editor's own up and down are not
   * used here: on the first row up is how you reach what you said last, and
   * shift held is no reason to go looking through the history.
   */
  private rowStep(back: boolean, text: string): number {
    const at = caretOf(this.editor)
    const rows = this.rows.filter((row) => row.at !== null)
    let index = -1
    rows.forEach((row, i) => {
      if ((row.at ?? 0) <= at) index = i
    })
    const to = rows[index + (back ? -1 : 1)]
    if (index < 0 || !to || to.at === null) return back ? 0 : text.length
    const column = at - (rows[index]?.at ?? 0)
    return Math.min(to.at + column, to.at + to.length)
  }
}

/**
 * Whether a key copies or cuts: Cmd+C and Cmd+X, or ctrl+shift+c and
 * ctrl+shift+x where Cmd does not reach. `key` is its name with its modifiers
 * in any order, as `parseKey` gives it.
 */
export function clipboardKey(key: string | null | undefined): 'copy' | 'cut' | null {
  if (!key) return null
  const parts = key.toLowerCase().split('+')
  const name = parts.pop()
  const mods = [...new Set(parts)].sort().join('+')
  if (mods !== 'super' && mods !== 'ctrl+shift') return null
  return name === 'c' ? 'copy' : name === 'x' ? 'cut' : null
}
