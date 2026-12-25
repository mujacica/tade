import { Editor } from '@earendil-works/pi-tui/dist/components/editor.js'
import { describe, expect, it } from 'vitest'
import { clipboardKey, LineSelection, printable, rowStarts } from '../src/index.ts'

// What is selected in a line pi's editor holds: the one set of rules the orchestrator's line and a
// durable agent's box both answer with. Over pi's own editor, as both use it, because every
// change is made by pressing its keys.

function line(text: string) {
  const tui = { terminal: { rows: 30 }, requestRender() {} }
  const plain = (s: string) => s
  const editor = new Editor(tui as never, {
    borderColor: plain,
    selectList: {
      selectedPrefix: plain,
      selectedText: plain,
      description: plain,
      scrollInfo: plain,
      noMatch: plain,
    },
  })
  editor.setText(text)
  return { editor, selection: new LineSelection(editor) }
}

describe('a selection over pi’s editor', () => {
  it('reaches with shift, and selects everything with ctrl+a', () => {
    const { selection } = line('hello world')
    expect(selection.key('shift+left')).toBe(true)
    expect(selection.key('shift+ctrl+left')).toBe(true)
    expect(selection.text()).toBe('world')
    expect(selection.key('ctrl+a')).toBe(true)
    expect(selection.span()).toEqual({ from: 0, to: 11 })
  })

  it('takes the selection out on backspace, and leaves backspace alone without one', () => {
    const { editor, selection } = line('abc')
    expect(selection.key('backspace')).toBe(false)
    selection.key('shift+left')
    expect(selection.key('backspace')).toBe(true)
    expect(editor.getText()).toBe('ab')
  })

  it('collapses to the end it was sent towards without shift', () => {
    const { editor, selection } = line('abcdef')
    selection.key('shift+left')
    selection.key('shift+left')
    expect(selection.key('left')).toBe(true)
    expect(selection.span()).toBeNull()
    editor.handleInput('X')
    expect(editor.getText()).toBe('abcdXef')
    // Nothing selected, the editor's own left is the move.
    expect(selection.key('left')).toBe(false)
  })

  it('replaces what is selected with a letter or a new line, and lets go before anything else', () => {
    const { editor, selection } = line('abc')
    selection.key('ctrl+a')
    selection.beforeTyping('z', 'z')
    expect(editor.getText()).toBe('')
    const other = line('abc')
    other.selection.key('shift+left')
    other.selection.beforeTyping('\x17', 'ctrl+w')
    expect(other.editor.getText()).toBe('abc')
    expect(other.selection.span()).toBeNull()
  })

  it('reaches a row up and down in the rows the line was drawn as', () => {
    const { editor, selection } = line('one\ntwo')
    selection.rows = rowStarts(['one', 'two'], editor.getText(), 0)
    selection.key('shift+up')
    expect(selection.text()).toBe('\ntwo')
    selection.key('shift+up')
    expect(selection.text()).toBe('one\ntwo')
  })
})

describe('the keys that copy and cut', () => {
  it('are Cmd+C and Cmd+X, or ctrl+shift+c and ctrl+shift+x, in any order of modifiers', () => {
    expect(clipboardKey('super+c')).toBe('copy')
    expect(clipboardKey('shift+ctrl+c')).toBe('copy')
    expect(clipboardKey('ctrl+shift+x')).toBe('cut')
    expect(clipboardKey('super+x')).toBe('cut')
    expect(clipboardKey('ctrl+c')).toBeNull()
    expect(clipboardKey('super+v')).toBeNull()
    expect(clipboardKey(undefined)).toBeNull()
  })

  it('leave letters as letters', () => {
    expect(printable('a')).toBe(true)
    expect(printable('\x7f')).toBe(false)
    expect(printable('\x1b[A')).toBe(false)
  })
})
