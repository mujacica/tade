import type { OpenedPiece, SourcePage, TreeAnswers, TreeKind, TreePiece } from '@tade/web'
import { languageOf } from '../highlight.ts'
import { type DiffLineWords, diffSpans, linesSpans } from '../spans.ts'

// What the away view's own reads are answered with, coloured as the TUI colours code (`spans.ts`):
// a piece of a diff, of a review's patch and of a file, a file opened to edit, and a file opened
// from a path the person was shown — each line's `spans` one for one with its lines, and the
// `language` it was coloured as. The page draws them (`code-colour.js`) and loads no highlighter,
// so its first visit carries none and its colours are the window's own.
//
// Coloured after the words were cleaned, so a place is a place in what is sent. A piece of a long
// file or diff is coloured on its own: a comment opened in the piece before it is not known here,
// which the TUI's viewer, reading the file whole, does know. Colour is decoration: a language
// nobody here colours sends none, and the words are the same either way.

/** The kinds whose answer is code a page draws line by line. */
const CODE: ReadonlySet<TreeKind> = new Set(['diff', 'patch', 'file', 'source'])

/** An answer of `kind`, asked about `path`, with its colours where it is code. */
export function colouredAnswer<K extends TreeKind>(
  kind: K,
  path: string,
  answer: TreeAnswers[K],
): TreeAnswers[K] {
  if (!CODE.has(kind)) return answer
  if (kind === 'source') return colouredSource(answer as SourcePage) as TreeAnswers[K]
  const piece = answer as TreePiece
  return (kind === 'file' ? colouredText(piece, path) : colouredDiff(piece, path)) as TreeAnswers[K]
}

/** All of a file, to be edited, with each of its lines' colours. */
export function colouredSource(page: SourcePage): SourcePage {
  if (page.why !== null) return page
  const language = languageOf(page.path)
  const spans = linesSpans(page.text.split('\n'), language)
  return spans === null ? { ...page, language } : { ...page, language, spans }
}

/** A piece's lines as the page splits them: a piece ends where a line does, its last `\n` no line. */
function linesOf(words: string): string[] {
  const lines = words.split('\n')
  if (lines.at(-1) === '') lines.pop()
  return lines
}

/** A piece of a file, or a file opened from a path, with its lines' colours. */
export function colouredText<P extends TreePiece | OpenedPiece>(piece: P, path: string): P {
  if (piece.why !== null || piece.words === '') return piece
  const language = languageOf(path)
  const spans = linesSpans(linesOf(piece.words), language)
  return spans === null ? { ...piece, language } : { ...piece, language, spans }
}

const HUNK = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/

/**
 * A piece of a unified diff with its lines' colours: each hunk's lines coloured as the TUI colours
 * a changed file, what is there now as the new file and what was taken out as the old one; a
 * header, a hunk's `@@` and git's `\ No newline` left plain. **A diff line's places count from
 * after git's mark** (`+`, `-`, ` `), the words a page draws. A piece that starts past the diff's
 * start starts inside a hunk.
 */
export function colouredDiff(piece: TreePiece, path: string): TreePiece {
  if (piece.why !== null || piece.words === '') return piece
  const language = languageOf(path)
  if (language === null) return { ...piece, language }
  const lines = linesOf(piece.words)
  const spans: number[][] = lines.map(() => [])
  let inHunk = piece.from > 0
  let run: { at: number; line: DiffLineWords }[] = []
  const flush = () => {
    const coloured = diffSpans(
      run.map((one) => one.line),
      language,
    )
    run.forEach((one, n) => {
      spans[one.at] = coloured?.[n] ?? []
    })
    run = []
  }
  lines.forEach((line, at) => {
    if (HUNK.test(line)) {
      flush()
      inHunk = true
      return
    }
    if (line.startsWith('diff --git ')) {
      flush()
      inHunk = false
      return
    }
    const mark = line[0]
    if (!inHunk || (mark !== '+' && mark !== '-' && mark !== ' ' && line !== '')) return
    const kind = mark === '+' ? 'add' : mark === '-' ? 'del' : 'same'
    run.push({ at, line: { kind, text: line.slice(1) } })
  })
  flush()
  return { ...piece, language, spans }
}
