// The strings a source file of Tade's writes, as the running program has them:
// a quoted string is one piece, a template the pieces between its `${…}`.
//
// A lexer of the little that takes, and not a parser: this runs in an installed
// Tade, which carries no TypeScript. `test/own-literals.test.ts` holds it to
// what TypeScript's own parser reads out of every file here.

/** After these a `/` begins a regular expression; after anything else that ends a value it divides. */
const BEFORE_REGEX = new Set([
  ...['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'else', 'do'],
  ...['instanceof', 'yield', 'await'],
])

const SIMPLE: Readonly<Record<string, string>> = {
  n: '\n',
  t: '\t',
  r: '\r',
  b: '\b',
  f: '\f',
  v: '\v',
  '0': '\0',
}

/** A string's text with its escapes read. */
function cooked(raw: string): string {
  if (!raw.includes('\\')) return raw
  return raw.replace(
    /\\(?:u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|(\r\n|[\s\S]))/g,
    (_, point?: string, unit?: string, byte?: string, one?: string) => {
      const code = point ?? unit ?? byte
      if (code !== undefined) return String.fromCodePoint(Number.parseInt(code, 16))
      if (one === undefined || /[\r\n\u2028\u2029]/.test(one)) return ''
      return SIMPLE[one] ?? one
    },
  )
}

/** Where a quoted string or a template's piece ends: the index of what closes it. */
function closing(source: string, from: number, quote: string): number {
  for (let at = from; at < source.length; at++) {
    const char = source[at]
    if (char === '\\') at++
    else if (char === quote) return at
    else if (quote === '`' && char === '$' && source[at + 1] === '{') return at
  }
  return source.length
}

/** Where a regular expression that begins at `from` ends, past its closing slash. */
function pastRegex(source: string, from: number): number {
  let set = false
  for (let at = from + 1; at < source.length; at++) {
    const char = source[at]
    if (char === '\\') at++
    else if (char === '[') set = true
    else if (char === ']') set = false
    else if (char === '/' && !set) return at + 1
    else if (char === '\n') return at
  }
  return source.length
}

/** Each string and template of a source file, as its pieces, in the order they begin. */
export function literalsIn(source: string): string[][] {
  const out: string[][] = []
  /** For each `${` still open, how many `{` are open inside it, and the template it is in. */
  const inside: { braces: number; pieces: string[] }[] = []
  /** The last word or mark that was not space or a comment, which says what a `/` is. */
  let last = ''
  const template = (from: number, pieces: string[]): number => {
    const end = closing(source, from, '`')
    pieces.push(cooked(source.slice(from, end)))
    if (source[end] === '$') {
      inside.push({ braces: 0, pieces })
      last = '{'
      return end + 2
    }
    last = '"'
    return end + 1
  }
  let at = 0
  while (at < source.length) {
    const char = source[at] as string
    if (/\s/.test(char)) at++
    else if (char === '/' && source[at + 1] === '/') {
      const end = source.indexOf('\n', at)
      at = end < 0 ? source.length : end
    } else if (char === '/' && source[at + 1] === '*') {
      const end = source.indexOf('*/', at + 2)
      at = end < 0 ? source.length : end + 2
    } else if (char === "'" || char === '"') {
      const end = closing(source, at + 1, char)
      out.push([cooked(source.slice(at + 1, end))])
      last = '"'
      at = end + 1
    } else if (char === '`') {
      const pieces: string[] = []
      out.push(pieces)
      at = template(at + 1, pieces)
    } else if (/[\w$]/.test(char)) {
      const word = /[\w$]+/y
      word.lastIndex = at
      last = word.exec(source)?.[0] ?? char
      at += last.length
    } else if (char === '/' && (BEFORE_REGEX.has(last) || !/[\w$)\]"]$/.test(last))) {
      at = pastRegex(source, at)
      last = '"'
    } else {
      const open = inside.at(-1)
      if (open && char === '{') open.braces += 1
      if (open && char === '}') {
        if (open.braces === 0) {
          inside.pop()
          at = template(at + 1, open.pieces)
          continue
        }
        open.braces -= 1
      }
      last = char
      at++
    }
  }
  return out
}
