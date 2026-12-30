// GENERATED from @tade/core's slack-markdown.ts by packages/web/scripts/talk-words.ts:
// change that file and run the script, never this one. Its types are taken
// off so a browser can import it, and it is laid out by the formatter.
// A thread's words as Slack draws them, said as the Markdown the window and the page lay out.
//
// A thread reads like Slack, and what is said in one is written two ways: a person in Slack, or
// on the Desk as they would in Slack, writes Slack's `mrkdwn`
// (https://docs.slack.dev/messaging/formatting-message-text) — `*bold*`, `_italic_`, `~struck~`,
// `<https://…|words>`, `<@U0123ABCD>`, `&lt;` — and an agent or the orchestrator writes Markdown,
// tables and all. Both renderers read Markdown (`viewer.ts`'s `markdownLines` in the window,
// `markdown.js` on the page), so this turns the few things Slack says differently into Markdown
// and leaves everything else as written. Where the two disagree, a thread reads as Slack does: a
// single `*` is bold, a `>` quotes its own line only, and every line break is a line break.
//
// **Code is left alone**: inside a fence or a code span nothing is rewritten but Slack's three
// escaped characters. The page's copy is `slack-markdown.js` in `@tade/web`'s assets, generated
// from this file (`packages/web/scripts/talk-words.ts`), held to the same bytes by
// `test/talk-words-client.test.ts` there.
//
// Pure: no imports, no clock. Somebody else's words in and out; the renderers make them text.

/** A fence's line: three or more backticks or tildes, and what follows them. */
const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/

/** What a fence may say it is: one word, else what follows the backticks is Slack's code. */
const LANG = /^[\w+#.-]{1,20}$/

/** Slack's three escaped characters, read back: `&amp;` last, so `&amp;lt;` stays `&lt;`. */
function unescaped(text) {
  return text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
}

/**
 * One of Slack's `<…>`, as Markdown: a link with its words, a mention by its name, or a channel —
 * or null where it is not one of Slack's, which is left as written.
 */
function angled(inner) {
  const bar = inner.indexOf('|')
  const target = bar < 0 ? inner : inner.slice(0, bar)
  const label = bar < 0 ? '' : unescaped(inner.slice(bar + 1))
  if (/^(?:https?:\/\/|mailto:)\S+$/i.test(target)) {
    const address = unescaped(target)
    if (label === '' || label === address) return `<${address}>`
    return `[${label.replace(/([[\]])/g, '\\$1')}](${address.replace(/([()])/g, '\\$1')})`
  }
  if (/^@[UW][A-Z0-9]+$/.test(target)) return label ? `@${label.replace(/^@/, '')}` : target
  if (/^#C[A-Z0-9]+$/.test(target)) return label ? `#${label.replace(/^#/, '')}` : target
  if (target.startsWith('!')) {
    if (label) return label
    const word = target.slice(1).split('^')[0] ?? ''
    return /^(?:here|channel|everyone)$/.test(word) ? `@${word}` : null
  }
  return null
}

/** Whether the character can stand beside an emphasis mark on its outside. */
const EDGE = /[\s!"'(),.:;?\]}>-]/

/** A single `*` or `~` from `at` closed on the same line: where it closes, or -1. */
function closing(text, at, mark) {
  const after = text[at + 1] ?? ''
  if (after === '' || /\s/.test(after) || after === mark) return -1
  if (at > 0 && !EDGE.test(text[at - 1] ?? '')) return -1
  for (let n = at + 2; n < text.length; n += 1) {
    if (text[n] === '`') return -1
    if (text[n] !== mark) continue
    if (text[n + 1] === mark || text[n - 1] === mark) return -1
    if (/\s/.test(text[n - 1] ?? '')) continue
    const next = text[n + 1] ?? ''
    if (next === '' || EDGE.test(next)) return n
  }
  return -1
}

/** One line outside a fence: code spans and addresses kept, Slack's marks as Markdown's. */
function lineOf(text) {
  let out = ''
  let at = 0
  while (at < text.length) {
    const one = text[at] ?? ''
    if (one === '`') {
      const run = /^`+/.exec(text.slice(at))?.[0] ?? '`'
      const close = text.indexOf(run, at + run.length)
      if (close > at) {
        out += unescaped(text.slice(at, close + run.length))
        at = close + run.length
        continue
      }
      out += run
      at += run.length
      continue
    }
    if (one === '<' || text.startsWith('&lt;', at)) {
      const open = one === '<' ? 1 : 4
      const end = text.indexOf(one === '<' ? '>' : '&gt;', at + open)
      const inner = end < 0 ? null : text.slice(at + open, end)
      const said = inner === null || /[\s<]/.test(inner.split('|')[0] ?? '') ? null : angled(inner)
      if (said !== null && end >= 0) {
        out += said
        at = end + (one === '<' ? 1 : 4)
        continue
      }
    }
    if ((one === 'h' || one === 'H') && !/\w/.test(text[at - 1] ?? '')) {
      // A bare address is copied whole: a `~` or `*` in it is the address's.
      const bare = /^https?:\/\/[^\s<>]+/i.exec(text.slice(at))
      if (bare !== null) {
        out += unescaped(bare[0])
        at += bare[0].length
        continue
      }
    }
    if (one === '[') {
      // A Markdown link's address, likewise.
      const link = /^\[[^\]\n]*\]\([^)\s]*\)/.exec(text.slice(at))
      if (link !== null) {
        out += unescaped(link[0])
        at += link[0].length
        continue
      }
    }
    if (one === '*' || one === '~') {
      if (text[at + 1] === one) {
        // Markdown's own `**` or `~~`, as written.
        const run = /^[*~]+/.exec(text.slice(at))?.[0] ?? one
        out += run
        at += run.length
        continue
      }
      const close = closing(text, at, one)
      if (close > 0) {
        out += `${one}${one}${lineOf(text.slice(at + 1, close))}${one}${one}`
        at = close + 1
        continue
      }
    }
    if (one === '&') {
      const entity = /^&(?:lt|gt|amp);/.exec(text.slice(at))
      if (entity !== null) {
        out += unescaped(entity[0])
        at += entity[0].length
        continue
      }
    }
    out += one
    at += 1
  }
  return out
}

/** A quote's mark at the start of a line, as Slack writes one (`>` or `&gt;`). */
const QUOTE = /^ {0,3}(?:>|&gt;) ?/

/** A list's item, as Markdown writes one. */
const ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])\s/

/** `>>>`: everything from here to the end is quoted. */
const QUOTE_ALL = /^ {0,3}(?:>>>|&gt;&gt;&gt;) ?/

/** A fence's closing line, for the fence it closes. */
function shuts(line, fence) {
  const found = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)
  return found?.[1] !== undefined && found[1][0] === fence[0] && found[1].length >= fence.length
}

/**
 * Words as Slack draws them, as Markdown: Slack's marks as Markdown's, its `<…>` as links and
 * names, its escapes read back, `•` bullets as a list's, `>>>` as a quote of all that follows,
 * a quote ended where its lines end, and code with its backticks on lines of their own.
 */
export function fromSlack(text) {
  const out = []
  let fence = null
  let quoteAll = false
  let wasQuote = false
  let wasItem = false
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (fence !== null) {
      const body = fence.prefix === '' || quoteAll ? raw : raw.replace(QUOTE, '')
      if (shuts(body, fence.marks)) {
        out.push(fence.prefix + body)
        fence = null
      } else if (fence.marks[0] === '`' && body.trimEnd().endsWith('```')) {
        // Slack closes a block at the end of its last line.
        out.push(fence.prefix + unescaped(body.trimEnd().slice(0, -3)), fence.prefix + fence.marks)
        fence = null
      } else out.push(fence.prefix + unescaped(body))
      continue
    }
    let line = raw
    const all = quoteAll ? null : QUOTE_ALL.exec(line)
    if (all !== null) {
      quoteAll = true
      line = line.slice(all[0].length)
    }
    const quote = quoteAll || QUOTE.test(line)
    if (quote) line = line.replace(QUOTE, '')
    // A quote in Slack is its own lines: what follows is not carried into it.
    if (quote !== wasQuote && out.length > 0 && out.at(-1)?.trim() !== '' && line.trim() !== '')
      out.push('')
    wasQuote = quote
    const prefix = quote ? '> ' : ''
    const open = FENCE.exec(line)
    if (open !== null) {
      const [, indent = '', marks = '```', rest = ''] = open
      const said = rest.trim()
      if (marks[0] === '`' && said.length > marks.length && said.endsWith(marks)) {
        // Slack's code on one line: ```words```.
        const code = unescaped(said.slice(0, -marks.length))
        out.push(prefix + indent + marks, prefix + code, prefix + indent + marks)
        continue
      }
      fence = { marks, prefix }
      if (said === '' || LANG.test(said) || marks[0] !== '`') out.push(prefix + line)
      // Slack's code from the backticks on: the words after them are code, not a language.
      else out.push(prefix + indent + marks, prefix + unescaped(said))
      continue
    }
    const bullet = /^(\s*)[•◦▪‣]\s+/.exec(line)
    if (bullet !== null) line = `${bullet[1]}- ${line.slice(bullet[0].length)}`
    // A line under a list that is not one of its items is not carried into the last of them.
    const item = ITEM.test(line)
    if (wasItem && !item && !/^\s/.test(line) && line.trim() !== '') out.push(prefix.trimEnd())
    wasItem = item || (wasItem && /^\s+\S/.test(line))
    out.push(prefix + lineOf(line))
  }
  return out.join('\n')
}
