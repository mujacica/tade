// The words of what a model wrote, without its markup.
//
// A model answers in Markdown: fences, paths, bold, tables, triple quotes.
// Said as a line that becomes "backtick backtick backtick t s". `speakable`
// takes the markup out and leaves the words. Pure, so what gets said is a diff
// in review rather than a mood.

/**
 * The words of a piece of Markdown: no fences, no code, no paths read out
 * segment by segment, no emphasis, no link targets. Never an empty answer
 * where there were words — only where there was nothing but markup.
 */
export function speakable(markdown: string): string {
  const lines = withoutBlocks(markdown)
    .split('\n')
    .map(speakableLine)
    .filter((line) => line !== '')
  if (lines.length === 0) return ''
  if (lines.length === 1) return lines[0] ?? ''
  // Joined into one breath, so a heading does not run into the line under it.
  return lines
    .map((line, i) => (i === lines.length - 1 || /[.!?:,;]$/.test(line) ? line : `${line}.`))
    .join(' ')
}

/** Fenced and quoted blocks taken out in one pass: what is left to say. */
function withoutBlocks(text: string): string {
  const out: string[] = []
  let from = 0
  let marker: string | null = null
  for (const found of text.matchAll(/```|~~~|"""|'''/g)) {
    const fence = found[0]
    if (marker === null) {
      marker = fence
      out.push(text.slice(from, found.index))
    } else if (fence === marker) {
      marker = null
      from = found.index + fence.length
    }
  }
  // An unterminated block takes the rest with it: nothing else can be said
  // about text we cannot see the end of.
  if (marker === null) out.push(text.slice(from))
  return out.join('')
}

function speakableLine(raw: string): string {
  let line = raw.trim()
  if (line === '') return ''
  // A rule across the page is a pause, not a word.
  if (/^([-*_=])\1{2,}$/.test(line)) return ''
  // The dashes under a table's header, likewise.
  if (/^\|?[\s:|-]+\|[\s:|-]*$/.test(line)) return ''
  if (line.startsWith('|')) {
    line = line
      .split('|')
      .map((cell) => cell.trim())
      .filter((cell) => cell !== '')
      .join(', ')
  }

  line = line
    .replace(/^>+\s?/, '') // quoted
    .replace(/^#{1,6}\s*/, '') // a heading is a sentence
    .replace(/^[-*+]\s+/, '') // a bullet
    .replace(/^\d+[.)]\s+/, '') // a numbered one
    .replace(/^\[[ xX]\]\s*/, '') // a checkbox
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '') // a picture says nothing
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // a link says its words
    .replace(/<https?:\/\/[^>]*>/g, '')
    .replace(/\bhttps?:\/\/\S+/g, '')
    .replace(/`([^`]*)`/g, (_, code: string) => sayCode(code))
    .replace(/<\/?[a-zA-Z][^>]*>/g, '') // html
    .replace(/[`]{1,3}|"""|'''/g, '')
    .replace(/(\*\*|__|~~)(.*?)\1/g, '$2')
    .replace(/(?<![\w*])\*(?!\s)([^*]+?)\*(?![\w*])/g, '$1')
    .replace(/(?<![\w_])_(?!\s)([^_]+?)_(?![\w_])/g, '$1')

  // A censored swear is for reading, never for saying: "f***" read out loud
  // is the word, and "#$%!" is "hash dollar percent". The person decided none
  // is ever spoken (`PERSONALITY_PREAMBLE`), so it goes here, not in a prompt.
  line = line
    .replace(/(?<![\w*])[A-Za-z]{1,2}\*{2,}[A-Za-z]*(?![\w*])/g, '')
    .replace(/(?<!\w)(?=[#$%@&*!]*[#$%@&*])[#$%@&*!]{3,}(?!\w)/g, '')

  line = line.replace(/\S*\/\S*/g, (token) => sayPath(token))

  return line
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/\(\s*\)/g, '')
    .trim()
}

/**
 * Inline code, where it is words. `pnpm check` is a thing to say;
 * `this.opts.speaker.speak(text)` is a thing to look at, and is dropped rather
 * than spelled out.
 */
function sayCode(code: string): string {
  const said = code.trim()
  if (said === '') return ''
  if (said.includes('/')) {
    const path = sayPath(said)
    return path.length <= 40 ? path : ''
  }
  return said.length <= 30 && /^[A-Za-z0-9][\w .@-]*$/.test(said) ? said : ''
}

/**
 * A path, as much of it as is worth hearing: the file's own name. Nobody needs
 * "packages slash app slash source slash app dot t s" read to them.
 *
 * Only where it is really a path — rooted, or deep, or ending in a file. One
 * slash between two words is "and/or" far more often than it is a directory.
 */
function sayPath(token: string): string {
  const [, path = '', tail = ''] = /^(.*?)([.,;:!?)\]]*)$/.exec(token) ?? []
  if (!path.includes('/') || !/[a-zA-Z]/.test(path)) return token
  const parts = path.split('/').filter((part) => part !== '')
  const last = parts.at(-1) ?? ''
  const rooted = /^[~./]?\//.test(path)
  if (parts.length > 2 || rooted || /\.[a-zA-Z0-9]{1,5}$/.test(last)) return `${last}${tail}`
  return token
}
