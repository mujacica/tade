import type { Button } from '@tade/integrations-core'
import { actionId } from './events.ts'

// What Tade says, as Slack draws it. Tade writes Markdown; Slack's `mrkdwn`
// is its own dialect (https://docs.slack.dev/messaging/formatting-message-text),
// so the few things that differ are turned into Slack's and everything else is
// left as written. Only `&`, `<` and `>` are escaped, as Slack asks, so
// nobody's words become a mention or a link Tade did not make — and nothing
// else is, since escaping more breaks what Slack would draw.
//
// **Code is left alone**: inside a fenced block or an inline span, nothing is
// rewritten but those three characters, so `**kwargs` and a `# comment` read
// as written. Re-written for Tade from Junior's
// `packages/junior/src/chat/slack/mrkdwn.ts` (getsentry/junior@f6836eb,
// Apache-2.0): fence-aware, inline code kept, bare user ids wrapped.
//
// **A long message goes as several** (`splitSlackText`), at a newline or a
// space, a code fence closed at the end of one piece and opened again at the
// start of the next: re-written from Junior's
// `packages/junior/src/chat/slack/output.ts` (`splitSlackText`, `takeChunk`).

/** The most a section block's text may be (Slack's limit for a text object in a section). */
export const SECTION_MOST = 3_000

/**
 * The most one message's text is before it goes as several: Slack's own
 * advice for `text` (https://docs.slack.dev/reference/methods/chat.postMessage),
 * past which it truncates.
 */
export const MESSAGE_MOST = 4_000

/** The three characters Slack reads as its own, escaped as it asks. */
function escaped(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** A link's address, escaped so it cannot end the `<…|…>` it is in. */
function escapedUrl(url: string): string {
  return url.replace(/&/g, '&amp;').replace(/</g, '%3C').replace(/>/g, '%3E').replace(/\|/g, '%7C')
}

/** A fence's opening or closing line: three or more backticks or tildes, as Markdown has it. */
const FENCE = /^\s*(`{3,}|~{3,})/

/** The inline code span starting at `start`, kept whole: its closing run must match its opening one. */
function codeSpan(line: string, start: number): number | null {
  if (line[start] !== '`') return null
  let n = 1
  while (line[start + n] === '`') n++
  const marker = '`'.repeat(n)
  let from = start + n
  while (from < line.length) {
    const close = line.indexOf(marker, from)
    if (close < 0) return null
    if (line[close + n] !== '`') return close + n
    from = close + n + 1
  }
  return null
}

/** A Markdown link `[label](http…)` starting at `start`: Slack's `<url|label>`, and where it ends. */
function markdownLink(line: string, start: number): { text: string; end: number } | null {
  const found = /^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/.exec(line.slice(start))
  if (!found) return null
  return {
    text: `<${escapedUrl(found[2] ?? '')}|${prose(found[1] ?? '')}>`,
    end: start + found[0].length,
  }
}

/**
 * A bare Slack user id `@U0123ABCD`, written where a mention was meant:
 * Slack's `<@U0123ABCD>`. Only Slack's shape of id — a `U` or `W`, eight or
 * more capitals and digits, one a digit — and never in the middle of a word.
 */
const BARE_USER = /^@([UW](?=[A-Z0-9]*\d)[A-Z0-9]{8,})(?![\w])/

/** Prose outside code: escaped, and Markdown's emphasis as Slack's. */
function prose(text: string): string {
  return escaped(text)
    .replace(/\*\*([^*\n]+)\*\*/g, '*$1*')
    .replace(/~~([^~\n]+)~~/g, '~$1~')
}

/** One line outside a fenced block: inline code and links kept whole, the rest prose. */
function line(text: string): string {
  const heading = /^#{1,6}\s+(.+)$/.exec(text)
  if (heading) return `*${line(heading[1] ?? '').replace(/^\*(.*)\*$/, '$1')}*`
  let out = ''
  let plain = ''
  const flush = () => {
    out += prose(plain)
    plain = ''
  }
  let i = 0
  while (i < text.length) {
    const code = codeSpan(text, i)
    if (code !== null) {
      flush()
      out += escaped(text.slice(i, code))
      i = code
      continue
    }
    const link = markdownLink(text, i)
    if (link) {
      flush()
      out += link.text
      i = link.end
      continue
    }
    if (text[i] === '@' && !/\w/.test(text[i - 1] ?? '')) {
      const user = BARE_USER.exec(text.slice(i))
      if (user) {
        flush()
        out += `<@${user[1]}>`
        i += user[0].length
        continue
      }
    }
    plain += text[i]
    i++
  }
  flush()
  return out
}

/** Markdown as Slack's mrkdwn, leaving code alone. */
export function slackText(markdown: string): string {
  let fence: string | null = null
  return markdown
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((one) => {
      const marker = FENCE.exec(one)?.[1]
      if (marker !== undefined) {
        // A fence closes only on a run of its own character at least as long as the one that opened it.
        if (fence === null) fence = marker
        else if (marker[0] === fence[0] && marker.length >= fence.length && one.trim() === marker)
          fence = null
        return escaped(one)
      }
      return fence !== null ? escaped(one) : line(one)
    })
    .join('\n')
}

/** Where a fence is still open at the end of `text`: its opening line, to open it again with. */
function openFence(text: string): { fence: string; opener: string } | null {
  let open: { fence: string; opener: string } | null = null
  for (const one of text.split('\n')) {
    const marker = FENCE.exec(one)?.[1]
    if (marker === undefined) continue
    if (open === null) open = { fence: marker, opener: one.trimStart() }
    else if (marker[0] === open.fence[0] && one.trim() === marker) open = null
  }
  return open
}

/** The most of `text` that fits in `most`, ended at a newline, else a space, else cut. */
function prefixOf(text: string, most: number): { piece: string; rest: string } {
  const bounded = text.slice(0, most)
  const newline = bounded.lastIndexOf('\n')
  const at = newline > 0 ? newline : bounded.lastIndexOf(' ') > 0 ? bounded.lastIndexOf(' ') : most
  const piece = text.slice(0, at).trimEnd() || text.slice(0, most)
  return { piece, rest: text.slice(piece.length).trimStart() }
}

/**
 * Text cut into pieces of at most `most` characters, each ended at a newline
 * or a space, and a code fence open at a cut closed there and opened again at
 * the start of the next piece, so each piece draws as code where it was.
 */
export function splitSlackText(text: string, most = MESSAGE_MOST): string[] {
  const pieces: string[] = []
  let rest = text
  while (rest.length > most) {
    let { piece, rest: after } = prefixOf(rest, most)
    let open = openFence(piece)
    if (open !== null) {
      // Room for the closing fence, then the cut taken again.
      ;({ piece, rest: after } = prefixOf(rest, most - open.fence.length - 1))
      open = openFence(piece)
      if (open !== null && after !== '') {
        piece = `${piece}\n${open.fence}`
        after = `${open.opener}\n${after}`
      }
    }
    pieces.push(piece)
    // A piece that took nothing would loop for ever: what is left goes whole.
    if (after.length >= rest.length) {
      rest = ''
      break
    }
    rest = after
  }
  if (rest !== '') pieces.push(rest)
  return pieces
}

/**
 * A message's top-level `text` where its blocks hold the whole of it: what a
 * notification and a screen reader show (Slack asks that it stay meaningful,
 * https://docs.slack.dev/reference/methods/chat.postMessage), cut to fit.
 */
export function topText(text: string): string {
  return text.length > MESSAGE_MOST ? `${text.slice(0, MESSAGE_MOST - 1)}…` : text
}

/**
 * A message's blocks: its words, in as many sections as they need, then its
 * buttons. None where it has no buttons and fits in one message, so Slack
 * draws the `text` itself; a longer one edited in place, which cannot become
 * several, is held whole in sections.
 */
export function blocksOf(
  text: string,
  buttons: readonly Button[] | undefined,
): unknown[] | undefined {
  const sections = splitSlackText(text, SECTION_MOST).map((words) => ({
    type: 'section',
    text: { type: 'mrkdwn', text: words },
  }))
  if (!buttons || buttons.length === 0)
    return text.length > MESSAGE_MOST ? sections.slice(0, 49) : undefined
  return [
    // Slack takes 50 blocks a message, and the buttons are one.
    ...sections.slice(0, 49),
    {
      type: 'actions',
      elements: buttons.slice(0, 25).map((button, place) => ({
        type: 'button',
        text: { type: 'plain_text', text: button.label.slice(0, 75), emoji: true },
        action_id: actionId(button.action, place),
        value: button.value.slice(0, 2_000),
        ...(button.url ? { url: button.url } : {}),
        ...(button.style ? { style: button.style } : {}),
      })),
    },
  ]
}
