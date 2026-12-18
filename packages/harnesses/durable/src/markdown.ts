import { Markdown, type MarkdownTheme } from '@earendil-works/pi-tui/dist/components/markdown.js'
import { setCapabilityOverrides } from '@earendil-works/pi-tui/dist/terminal-image.js'
import { stripTerminalSequences } from '@earendil-works/pi-tui/dist/utils.js'
import { printableLines } from '@tade/core/pure'

// An agent's answer as it reads, in its lane: headings, bold and italic, code spans and blocks,
// lists with hanging indents, tables, quotes and links laid out by the same renderer the window
// draws the orchestrator's answers and its markdown files with (pi-tui's `Markdown`, which
// `app/src/viewer.ts` themes) — not a second renderer. The theme is a copy of the viewer's tones,
// because the lane cannot import the window (the window loads this package, not the other way
// round) and runs in its own terminal, where the skin's derived greys are not known.
//
// Pure: text and a width in, lines out. Somebody else's words, so made text first (`printable`).

/** The viewer's own tones (`app/src/viewer.ts` `TONES`), as xterm-256 numbers. */
export const TONES = {
  heading: 80,
  link: 75,
  linkUrl: 246,
  code: 114,
  codeBlock: 252,
  quote: 248,
  rule: 240,
  bullet: 179,
} as const

const sgr = (codes: string) => (text: string) => (text ? `\x1b[${codes}m${text}\x1b[0m` : text)
const same = (text: string) => text

/** Where a fence was, so its line can be dropped: three backticks are markdown showing through. */
const FENCE = '\u0001tade-fence\u0001'

const COLOUR: MarkdownTheme = {
  heading: sgr(`38;5;${TONES.heading};1`),
  link: sgr(`38;5;${TONES.link};4`),
  linkUrl: sgr(`38;5;${TONES.linkUrl}`),
  code: sgr(`38;5;${TONES.code}`),
  codeBlock: sgr(`38;5;${TONES.codeBlock}`),
  codeBlockBorder: () => FENCE,
  quote: sgr(`38;5;${TONES.quote};3`),
  quoteBorder: sgr(`38;5;${TONES.rule}`),
  hr: sgr(`38;5;${TONES.rule}`),
  listBullet: sgr(`38;5;${TONES.bullet}`),
  bold: sgr('1'),
  italic: sgr('3'),
  strikethrough: sgr('9'),
  underline: sgr('4'),
  codeBlockIndent: '  ',
}

const PLAIN: MarkdownTheme = {
  heading: same,
  link: same,
  linkUrl: same,
  code: same,
  codeBlock: same,
  codeBlockBorder: () => FENCE,
  quote: same,
  quoteBorder: same,
  hr: same,
  listBullet: same,
  bold: same,
  italic: same,
  strikethrough: same,
  underline: same,
  codeBlockIndent: '  ',
}

/** The same answer at the same width is laid out once: a streaming reply asks every frame. */
const laid = new Map<string, string[]>()

/**
 * Markdown laid out at a width. A code span is kept whole where it fits on a line: its spaces
 * are made unbreakable while it is wrapped, and given back as spaces after, so what is copied
 * out of the lane is what the agent wrote.
 */
export function markdownLines(text: string, width: number, colour: boolean): string[] {
  const key = `${colour ? 1 : 0}\0${width}\0${text}`
  const hit = laid.get(key)
  if (hit) return hit
  // A link's address printed after its words, never an OSC 8 hyperlink: the lane is read back as
  // cells (the pty driver's emulator keeps a cell's paint, not its link), so a hyperlink arrives
  // in the window as coloured words with the address gone — and an address printed is one the
  // window finds and makes clickable (`linkedRow`). pi-tui reads this from the environment, and
  // a lane started from Ghostty says it can.
  setCapabilityOverrides({ hyperlinks: false })
  const source = keepSpansWhole(shallowHeadings(printableLines(text.replace(/\t/g, '   '))), width)
  const lines = new Markdown(source, 0, 0, colour ? COLOUR : PLAIN)
    .render(Math.max(10, width))
    .filter((line) => !line.includes(FENCE))
    .map((line) => line.replace(/\u00a0/g, ' ').trimEnd())
  while (lines.length > 0 && stripTerminalSequences(lines.at(-1) ?? '').trim() === '') lines.pop()
  while (lines.length > 0 && stripTerminalSequences(lines[0] ?? '').trim() === '') lines.shift()
  if (laid.size > 200) laid.clear()
  laid.set(key, lines)
  return lines
}

/**
 * Headings below the second level, brought up to it: the renderer prints the hashes of anything
 * deeper (`### Plan` arrived as `### Plan`). Never inside a fence. As the viewer does it.
 */
function shallowHeadings(markdown: string): string {
  let fenced = false
  return markdown
    .split('\n')
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        fenced = !fenced
        return line
      }
      return fenced ? line : line.replace(/^(#{3,6})([ \t]+)/, '## ')
    })
    .join('\n')
}

/** Spaces inside a code span made unbreakable, where the span fits on a line. Never in a fence. */
function keepSpansWhole(markdown: string, width: number): string {
  let fenced = false
  return markdown
    .split('\n')
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        fenced = !fenced
        return line
      }
      if (fenced) return line
      return line.replace(/`([^`\n]+)`/g, (whole, inner: string) =>
        inner.length + 2 < width ? `\`${inner.replace(/ /g, '\u00a0')}\`` : whole,
      )
    })
    .join('\n')
}
