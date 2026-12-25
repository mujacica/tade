import { stripTerminalSequences } from '@earendil-works/pi-tui'
import { describe, expect, it } from 'vitest'
import type { LineComment } from '../src/comments.ts'
import { parseDiff } from '../src/diff.ts'
import { type CommentChoice, composeKey, composeOn, nextTo } from '../src/panels/comment.ts'
import type { PanelContext } from '../src/panels/context.ts'
import { type DiffPanel, diffPanel } from '../src/panels/diff/state.ts'
import { inlineRows } from '../src/panels/file/inline.ts'
import {
  type FilePanel,
  filePanel,
  ON_THE_SOURCE,
  SHARE_KEY,
  selectedPassage,
} from '../src/panels/file/state.ts'
import { fileView } from '../src/panels/file/view.ts'
import { type PanelInputs, panelClick, panelKey } from '../src/panels.ts'
import { PLAIN } from '../src/skin.ts'
import { editFrom, type ViewedFile } from '../src/viewer.ts'

// Writing a comment on a line of a diff, in both panels that draw one: the
// patch reader and the file viewer with its changes on. What a comment becomes
// once kept is `comments.test.ts`'s and the window's (`wire/comments.test.ts`).

const patch = parseDiff(
  [
    '@@ -1,3 +1,4 @@',
    ' one',
    '-two',
    '+TWO',
    '+two and a half',
    ' three',
    '@@ -9,1 +10,1 @@',
    '-nine',
    '+NINE',
  ].join('\n'),
)

const CHOICES: CommentChoice[] = [
  { to: 'tade', label: 'Tade' },
  { to: { agent: 'shop/pay' }, label: 'pay' },
  { to: { agent: 'shop/cart' }, label: 'cart' },
]

const inputs: PanelInputs = { patch, commentTo: CHOICES }

const reader = (over: Partial<DiffPanel> = {}): DiffPanel => ({
  ...diffPanel('shop/pay', ['a.ts', 'b.ts']),
  ...over,
})

const press = (panel: DiffPanel, keys: string[], given: PanelInputs = inputs) => {
  let now: DiffPanel = panel
  for (const key of keys) {
    const out = panelKey(now, key, key.length === 1 ? key : '', given)
    if (out.submit) return out
    now = out.panel as DiffPanel
  }
  return { panel: now, submit: false as const }
}

describe('the box a comment is written in', () => {
  const box = composeOn({ line: 3, side: 'new', git: 3, text: 'TWO' }, null)

  it('opens empty and to Tade, which is the person’s default', () => {
    expect(box).toMatchObject({ words: '', to: 'tade' })
  })

  it('takes what is typed as typed, tab says who, enter keeps and escape does not', () => {
    let now = box
    for (const key of ['w', 'h', 'y', 'space', '?']) {
      const answer = composeKey(
        now,
        key === 'space' ? 'space' : undefined,
        key === 'space' ? ' ' : key,
        CHOICES,
      )
      if (!('composing' in answer)) throw new Error('closed')
      now = answer.composing
    }
    expect(now.words).toBe('why ?')
    const told = composeKey(now, 'tab', '\t', CHOICES)
    expect('composing' in told && told.composing.to).toEqual({ agent: 'shop/pay' })
    expect(composeKey(now, 'enter', '\r', CHOICES)).toEqual({ done: 'keep' })
    expect(composeKey(now, 'escape', '\x1b', CHOICES)).toEqual({ done: 'cancel' })
  })

  it('takes a paste — Cmd+V, or ctrl+v read off the clipboard — as words on one line', () => {
    // Two lines out of Terminal, broken by its bare CR: kept, not sent.
    const answer = composeKey(box, undefined, '\x1b[200~too slow\rsee #418\r\x1b[201~', CHOICES)
    expect(answer).toEqual({ composing: { ...box, words: 'too slow see #418' } })
  })

  it('goes round who could be told and back to Tade', () => {
    expect(nextTo('tade', CHOICES, 1)).toEqual({ agent: 'shop/pay' })
    expect(nextTo({ agent: 'shop/cart' }, CHOICES, 1)).toBe('tade')
    expect(nextTo('tade', CHOICES, -1)).toEqual({ agent: 'shop/cart' })
  })

  it('holds what is already kept on the line, so writing again is changing it', () => {
    const kept = composeOn(
      { line: 3, side: 'new', git: 3, text: 'TWO' },
      { words: 'why caps?', to: { agent: 'shop/pay' } },
    )
    expect(kept).toMatchObject({ words: 'why caps?', to: { agent: 'shop/pay' } })
  })
})

describe('the patch reader', () => {
  it('starts the keyboard on the first change, and ↑↓ step over a hunk’s own line', () => {
    // The first press lands on the first change, `-two`; the next goes on from it.
    expect((press(reader(), ['down']).panel as DiffPanel).at).toBe(2)
    expect((press(reader(), ['down', 'down']).panel as DiffPanel).at).toBe(3)
    const moved = press(reader({ at: 5 }), ['down']).panel as DiffPanel
    expect(patch.lines[6]?.kind).toBe('hunk')
    expect(moved.at).toBe(7)
    expect((press(reader({ at: 7 }), ['up']).panel as DiffPanel).at).toBe(5)
  })

  it('opens the box with c on the line the keyboard is on, by git’s number and side', () => {
    const open = press(reader({ at: 2 }), ['c']).panel as DiffPanel
    expect(open.composing).toMatchObject({ line: 2, side: 'old', git: 2, text: 'two', to: 'tade' })
    const added = press(reader({ at: 4 }), ['c']).panel as DiffPanel
    expect(added.composing).toMatchObject({ line: 3, side: 'new', git: 3, text: 'two and a half' })
  })

  it('writes, says who, and keeps it with enter — the panel is handed over with the box in it', () => {
    const out = press(reader({ at: 3 }), ['c', 'n', 'o', 'tab', 'enter'])
    expect(out.submit).toBe(true)
    expect(out).toMatchObject({ choice: 'comment' })
    const kept = (out.panel as DiffPanel).composing
    expect(kept).toMatchObject({ words: 'no', to: { agent: 'shop/pay' }, line: 2, side: 'new' })
  })

  it('closes the box on escape and keeps nothing; the next escape closes the panel', () => {
    const open = press(reader({ at: 3 }), ['c', 'x']).panel as DiffPanel
    const shut = panelKey(open, 'escape', '\x1b', inputs)
    expect((shut.panel as DiffPanel).composing).toBeNull()
    expect(panelKey(shut.panel as DiffPanel, 'escape', '\x1b', inputs).panel).toBeNull()
  })

  it('opens the box on a line that is pressed, holding the comment kept there', () => {
    const kept: LineComment = {
      task: 'shop/pay',
      path: 'a.ts',
      line: 10,
      side: 'new',
      hunk: [],
      words: 'louder',
      to: { agent: 'shop/pay' },
    }
    const out = panelClick(reader(), 'line:8', { ...inputs, comments: [kept] })
    expect((out.panel as DiffPanel).at).toBe(8)
    expect((out.panel as DiffPanel).composing).toMatchObject({ words: 'louder', line: 10 })
    // A hunk's own line is nowhere to write.
    expect((panelClick(reader(), 'line:0', inputs).panel as DiffPanel).composing).toBeNull()
  })

  it('sends with s only where something is kept, and the chip says somebody else', () => {
    expect(press(reader(), ['s']).submit).toBe(false)
    expect(press(reader(), ['s'], { ...inputs, drafted: 2 })).toMatchObject({
      submit: true,
      choice: 'send',
    })
    const open = press(reader({ at: 3 }), ['c']).panel as DiffPanel
    const chip = panelClick(open, 'comment-to', inputs).panel as DiffPanel
    expect(chip.composing?.to).toEqual({ agent: 'shop/pay' })
  })

  it('lets go of the line and the box on another file', () => {
    const open = press(reader({ at: 3 }), ['c']).panel as DiffPanel
    const next = panelKey({ ...open, composing: null }, 'right', '', inputs).panel as DiffPanel
    expect(next).toMatchObject({ file: 1, at: null, composing: null })
  })
})

describe('the file viewer', () => {
  const text = ['one', 'TWO', 'two and a half', 'three']
  const changed = filePanel('/repo/a.ts', null, false, true)
  const rows = inlineRows(patch, null, text.length)
  const given: PanelInputs = { text, diffRows: rows, commentTo: CHOICES, body: 10 }

  it('opens the box with c on the first line added in view, in the one bar it has', () => {
    const out = panelKey(changed, 'c', 'c', given).panel as FilePanel
    expect(out.asking).toMatchObject({
      kind: 'comment',
      box: { line: 2, side: 'new', git: 2, text: 'TWO', to: 'tade' },
    })
    expect(out.line).toBe(2)
  })

  it('opens it on a line whose number is pressed, and keeps it with enter', () => {
    const open = panelClick(changed, 'comment:3', given).panel as FilePanel
    expect(open.asking).toMatchObject({ kind: 'comment', box: { line: 4, text: 'three' } })
    let now: FilePanel = open
    for (const key of ['o', 'k']) now = panelKey(now, undefined, key, given).panel as FilePanel
    const out = panelKey(now, 'enter', '\r', given)
    expect(out).toMatchObject({ submit: true, choice: 'comment' })
  })

  it('writes on the caret’s line with ctrl+r while typing, and a line typed since has no number of git’s', () => {
    const edit = editFrom(['added', ...text], 0, 2)
    const typing: FilePanel = { ...changed, edit: { ...edit, from: [-1, 0, 1, 2, 3] } }
    const out = panelKey(typing, 'ctrl+r', '\x12', given).panel as FilePanel
    expect(out.asking).toMatchObject({
      kind: 'comment',
      box: { line: 1, git: null, text: 'added' },
    })
    // The caret stays where it was in the line.
    expect(out.edit?.column).toBe(2)
  })

  it('types into the box and not into the file while it is open', () => {
    const edit = editFrom(text, 0, 0)
    const open = panelKey({ ...changed, edit }, 'ctrl+r', '\x12', given).panel as FilePanel
    const typed = panelKey(open, undefined, 'z', given).panel as FilePanel
    expect(typed.edit?.lines).toEqual(text)
    expect(typed.asking).toMatchObject({ kind: 'comment', box: { words: 'z' } })
  })

  it('sends with s only where something is kept', () => {
    expect(panelKey(changed, 's', 's', given).submit).toBe(false)
    expect(panelKey(changed, 's', 's', { ...given, drafted: 1 })).toMatchObject({
      submit: true,
      choice: 'send',
    })
  })
})

describe('a document a task produced, in the file viewer', () => {
  const text = ['# Plan', '', 'Use SQLite for the index.', 'It is fast.']
  const doc = filePanel('/home/t/projects/app/documents/plan/plan.md', null, true)
  const own: CommentChoice[] = [{ to: { agent: 'app/plan' }, label: 'plan' }]
  const given: PanelInputs = { text, commentTo: own, body: 10, passages: true }
  /** Typing in it, with `from` to `to` selected. */
  const selected = (from: number, to: number): FilePanel => {
    const edit = editFrom(text, 0, 0)
    const end = text.join('\n').slice(0, to).split('\n')
    const caret = { ...edit, row: end.length - 1, column: end.at(-1)?.length ?? 0 }
    return { ...doc, formatted: false, edit: caret, anchor: from }
  }

  it('says where a comment is written while it is laid out, rather than doing nothing', () => {
    expect(panelKey(doc, 'c', 'c', given).panel).toMatchObject({ said: ON_THE_SOURCE })
  })

  it('takes what is selected as the passage, on the line it starts on, to the task that wrote it', () => {
    const at = text.join('\n').indexOf('SQLite')
    const panel = selected(at, at + 'SQLite for the index.\nIt is'.length)
    expect(selectedPassage(panel)).toEqual({ text: 'SQLite for the index.\nIt is', line: 2 })
    const out = panelKey(panel, 'ctrl+r', '\x12', given).panel as FilePanel
    expect(out.asking).toMatchObject({
      kind: 'comment',
      box: { line: 3, text: 'SQLite for the index.\nIt is', to: { agent: 'app/plan' } },
    })
  })

  it('takes the line where nothing but blanks is selected, and holds the comment kept on that passage', () => {
    const blank = selected(text.join('\n').indexOf('\n'), text.join('\n').indexOf('\n') + 1)
    expect(selectedPassage(blank)).toBeNull()
    const reading = { ...doc, formatted: false, line: 3 }
    const kept = {
      task: 'app/plan',
      path: doc.path,
      line: 3,
      side: 'new' as const,
      hunk: [],
      passage: 'Use SQLite for the index.',
      document: 'plan.md',
      words: 'Why?',
      to: { agent: 'app/plan' },
    }
    const out = panelKey(reading, 'c', 'c', { ...given, comments: [kept] }).panel as FilePanel
    expect(out.asking).toMatchObject({
      box: { line: 3, text: 'Use SQLite for the index.', words: 'Why?' },
    })
    // Another passage on that line is another comment.
    const at = text.join('\n').indexOf('SQLite')
    const other = panelKey(selected(at, at + 6), 'ctrl+r', '\x12', {
      ...given,
      comments: [kept],
    }).panel as FilePanel
    expect(other.asking).toMatchObject({ box: { text: 'SQLite', words: '' } })
  })

  it('shares itself on l or its Share, and only where it is a task’s document', () => {
    const share = { submit: true, choice: 'share' }
    expect(panelKey(doc, SHARE_KEY, SHARE_KEY, given)).toMatchObject(share)
    expect(panelClick(doc, 'share', given)).toMatchObject(share)
    // Any other file has nothing to share from here, and typing, l is a letter.
    const other = { ...given, passages: false }
    expect(panelKey(doc, SHARE_KEY, SHARE_KEY, other).submit).toBe(false)
    expect(panelClick(doc, 'share', other).submit).toBe(false)
    const typing = { ...doc, formatted: false, edit: editFrom(text, 0, 0) }
    expect(panelKey(typing, SHARE_KEY, SHARE_KEY, given).submit).toBe(false)
  })

  it('draws its Share in the footer, with the key that presses it, and none on another file', () => {
    const file: ViewedFile = {
      path: doc.path,
      text: text.join('\n'),
      size: text.join('\n').length,
      binary: false,
      truncated: false,
      language: 'markdown',
      mtimeMs: 0,
      error: null,
    }
    const footOf = (passages: boolean) => {
      const ctx = {
        width: 120,
        height: 30,
        skin: PLAIN,
        pointer: { hover: null, pressed: null },
        homeDir: '/home/t',
        diff: null,
        comments: { here: [], total: 0, ...(passages ? { passages } : {}) },
        viewing: { file, source: text, text, formatted: text, inline: null },
      } as unknown as PanelContext
      const rows = fileView(doc, ctx).rows.map((row) => stripTerminalSequences(row))
      return rows[rows.length - 2] ?? ''
    }
    expect(footOf(true)).toContain('Share')
    expect(footOf(true)).toContain(`${SHARE_KEY} shares`)
    expect(footOf(false)).not.toContain('Share')
  })
})
