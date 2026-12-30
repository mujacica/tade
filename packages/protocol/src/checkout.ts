import { z } from 'zod'
import { LineSpans, SpanLanguage } from './spans.ts'

// One file in a checkout, as `tade/1` reads it (`place.ts`'s `file` read): what
// a device's FILES opens a file to, in place beside the side it was chosen in —
// as the TUI's side opens one in its viewer — made by the machine that holds
// the checkout, out of the very read its own Desk opens a file with
// (`web-trees.ts`'s `file`), cleaned there: a line its cleaning would change
// is withheld whole, and where the machine keeps things is shortened.
//
// **Bounded, never paged**: the top `FILE_READ_MOST` bytes and at most
// `FILE_LINES_MOST` lines, and `more` says there was more. The whole file is
// the machine's: read there, in its Desk.

/** The most lines of one file one `file` read answers. */
export const FILE_LINES_MOST = 600

/** The most bytes of a file's words one `file` read answers: well inside a frame. */
export const FILE_READ_MOST = 40 * 1024

/** A `file` read's answer: the file's path, its top lines, or why there are none to say. */
export const FileSaid = z.strictObject({
  path: z.string().max(1_000),
  /** Its first lines, cleaned there; empty where there is nothing to draw. */
  lines: z.array(z.string().max(FILE_READ_MOST)).max(FILE_LINES_MOST),
  /** There was more of it than these, which is read at the machine. */
  more: z.boolean(),
  /** It is not text: there are no lines to draw. */
  binary: z.boolean(),
  /** How long it is on the disk, or null where nobody counted. */
  bytes: z.int().nonnegative().nullable(),
  /** Why nothing could be said, in words; null where the lines are the answer, empty or not. */
  why: z.string().max(300).nullable(),
  /** The language its lines were coloured as, to a device whose hello says `spans`. */
  language: SpanLanguage.optional(),
  /** Each line's colours, one for one with `lines`, to a device whose hello says `spans`. */
  spans: z.array(LineSpans).max(FILE_LINES_MOST).optional(),
})
export type FileSaid = z.infer<typeof FileSaid>

/** An answer that says there is nothing, and why. */
export function noFile(path: string, why: string): FileSaid {
  return { path, lines: [], more: false, binary: false, bytes: null, why: why.slice(0, 300) }
}

/**
 * A file's top as a `file` read answers it: its words cut to `FILE_READ_MOST`
 * bytes and `FILE_LINES_MOST` lines, the last line dropped where the words
 * were cut inside it. `cut` says the words given were already only its top.
 */
export function fileFrom(
  path: string,
  words: string,
  of: { cut: boolean; bytes: number | null },
): FileSaid {
  let text = words.replace(/\r\n?/g, '\n')
  let more = of.cut
  const encoded = new TextEncoder().encode(text)
  if (encoded.length > FILE_READ_MOST) {
    text = new TextDecoder().decode(encoded.subarray(0, FILE_READ_MOST))
    more = true
  }
  if (more) {
    // Words read only so far end in a line cut short: not a line.
    const end = text.lastIndexOf('\n')
    text = end < 0 ? '' : text.slice(0, end + 1)
  }
  const lines = text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  if (lines.length > FILE_LINES_MOST) more = true
  return {
    path,
    lines: lines.slice(0, FILE_LINES_MOST),
    more,
    binary: false,
    bytes: of.bytes,
    why: null,
  }
}
