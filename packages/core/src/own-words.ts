import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { literalsIn } from './own-literals.ts'
import { inPlainWords, namesTade, OWN_TOOL } from './plain-words.ts'

// Which words in a text are Tade's, where it is mixed with somebody's: a tool's
// answer, a steer, news. Asked only with no attribution (`noAttributionFor`).
//
// **Read out of Tade's own source, never guessed.** A sentence is Tade's where
// Tade's code has it, letter for letter, and only then is its name taken out.
// Whatever else says "Tade" — the person, an agent, a file of a repository
// that is about Tade — is not in that list and is left as it is. What Tade
// quotes ("…", a fence, a `>` line) is somebody's too, and is not looked at.
//
// A whole sentence says whose it is by itself. A piece of one (` missed while
// Tade was closed`) is something a person may say too, so it counts only beside
// the pieces it is written between — or in a text that is all Tade's (`all`).

/** Shorter than this, or fewer words, and words alone do not say whose they are. */
const SURE_CHARS = 24
const SURE_WORDS = 4
/** The least of a piece in a text that is all Tade's, where nobody else could have said it. */
const LOOSE_CHARS = 16
/** From here on nobody else has the same words by chance, a whole sentence or not. */
const LONG_CHARS = 48
const LONG_WORDS = 8
/** The most of a neighbouring piece looked for beside one, and the least that says whose it is. */
const BESIDE = 40
const BESIDE_LEAST = 12
/** The most that stands in one `${…}`. */
const HOLE = '[\\s\\S]{0,2000}?'

interface Own {
  /** Whole sentences. */
  whole: readonly string[]
  /** Pieces long enough to be told by themselves in a text that is all Tade's. */
  pieces: readonly string[]
  between: readonly { has: string; find: RegExp }[]
  tools: ReadonlySet<string>
}

const SOURCE = fileURLToPath(new URL('../../', import.meta.url))
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Every file under a folder of packages with words of Tade's in it: its
 * source, whatever it was published as, and the skills it ships.
 */
function sources(root: string): string[] {
  const out: string[] = []
  const walk = (dir: string, inside: 'src' | 'skills' | null) => {
    for (const one of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, one.name)
      if (one.isDirectory()) {
        if (one.name === 'node_modules' || one.name === 'test' || one.name === 'scripts') continue
        walk(path, inside ?? (one.name === 'src' || one.name === 'skills' ? one.name : null))
      } else if (inside && (inside === 'src' ? /\.[jt]s$/ : /\.md$/).test(one.name)) out.push(path)
    }
  }
  walk(root, null)
  return out
}

/** A piece's sentences that carry the name, each with the space around it. */
function sentences(piece: string): string[] {
  return piece.split(/(?<=[.!?]["”’)]?\s)|(?<=\n)/).filter(namesTade)
}

function sure(text: string): boolean {
  return text.length >= SURE_CHARS && text.split(/\s+/).length >= SURE_WORDS
}

/** Whether it begins and ends as a sentence does, or is as good as one. */
function isWhole(text: string): boolean {
  if (text.length >= LONG_CHARS && text.split(/\s+/).length >= LONG_WORDS) return true
  return /^["“(*`#-]*\s*(?:[A-Z]|tade_)/.test(text) && /[.!?:]["”’)*`]*$/.test(text)
}

/** Words too few to say whose they are, unless they are all there is on a line. */
const wholeLine = (one: string) => ({
  has: one,
  find: new RegExp(`(^[ \\t]*)(${literal(one)})(?=[ \\t]*$)`, 'dgm'),
})

/** One sentence of a piece, as it is found by what stands on either side of it; null where too little does. */
function besideOf(pieces: readonly string[], at: number, one: string) {
  const piece = pieces[at] ?? ''
  const where = piece.indexOf(one)
  const end = where + one.length
  const before =
    piece.slice(Math.max(0, where - BESIDE), where) || (pieces[at - 1] ?? '').slice(-BESIDE)
  const after = piece.slice(end, end + BESIDE) || (pieces[at + 1] ?? '').slice(0, BESIDE)
  if (before.trim().length + after.trim().length < BESIDE_LEAST) return null
  const lead = where > 0 ? '' : HOLE
  const trail = end < piece.length ? '' : HOLE
  const pattern = `(${before ? literal(before) + lead : ''})(${literal(one)})(?=${after ? trail + literal(after) : ''})`
  return { pattern, has: one, find: new RegExp(pattern, 'dg') }
}

/** What a source tree says of Tade, as `ownWords` looks for it. */
export function ownIn(files: readonly string[]): Own {
  const whole = new Set<string>()
  const loose = new Set<string>()
  const tools = new Set<string>()
  const between = new Map<string, { has: string; find: RegExp }>()
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    // A skill is Tade's from end to end, and its description is read out of its first lines.
    if (file.endsWith('.md')) {
      for (const line of text.split('\n')) {
        const one = line.replace(/^description:\s*/, '').trim()
        if (!namesTade(one)) continue
        if (sure(one)) whole.add(one)
        else between.set(one, wholeLine(one))
      }
      continue
    }
    for (const pieces of literalsIn(text)) {
      pieces.forEach((piece, at) => {
        if (!namesTade(piece)) return
        if (piece.startsWith(OWN_TOOL) && /^[a-z_]+$/.test(piece)) tools.add(piece)
        for (const said of sentences(piece)) {
          const one = said.trim()
          if (sure(one) && isWhole(one)) {
            whole.add(one)
            continue
          }
          if (one.length >= LOOSE_CHARS && one.split(/\s+/).length >= SURE_WORDS) loose.add(one)
          // A heading of its own, which is a whole line wherever it is said.
          if (pieces.length === 1 && piece === said && /\S \S.*:$/.test(said))
            between.set(said, wholeLine(said))
          // How a line of Tade's begins, before what is put in it.
          if (at === 0 && piece.startsWith(said) && sure(one) && /^[A-Z]/.test(one))
            between.set(said, {
              has: said,
              find: new RegExp(`(^(?:- )?)(${literal(said)})`, 'dgm'),
            })
          const beside = besideOf(pieces, at, said)
          if (beside) between.set(beside.pattern, beside)
        }
      })
    }
  }
  return { whole: [...whole], pieces: [...loose], between: [...between.values()], tools }
}

let read: { own: Own; at: number } | null = null
/** Read the first time it is asked: a process with the setting off reads nothing. */
const known = (): Own => {
  read ??= { own: ownIn(sources(SOURCE)), at: Date.now() }
  return read.own
}

/** How long what was read stands before somebody starting reads it again. */
const STANDS_MS = 60_000

/** An agent begins: Tade's source may have moved since this process, which may live for days, read it. */
export function readOwnWordsAgain(now = Date.now()): void {
  if (read && now - read.at > STANDS_MS) read = null
}

/** What is a file's, in a text of Tade's: fenced, or a `>` line. */
const FILES = /^(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^\1[^\n]*$|(?![\s\S]))|^>[^\n]*$/gm
/** And what somebody said, in quotes. */
const QUOTED = /"[^"\n]*"/g

type Span = readonly [from: number, to: number]
const spansOf = (text: string, what: RegExp): Span[] =>
  [...text.matchAll(what)].map((one) => [one.index, one.index + one[0].length])

export interface OwnWordsOptions {
  /** Nobody else's words are in it but in quotes: pieces of sentences count, and the tools it names. */
  all?: boolean
}

/** A text Tade composed, with its name out of the words that are Tade's and nobody else's touched. */
export function ownWords(text: string, how: OwnWordsOptions = {}): string {
  if (!namesTade(text)) return text
  const { whole, pieces, between, tools } = known()
  // Found in the text as it stands, all of them, and only then reworded: one
  // piece is known by its neighbour, which may name Tade itself.
  const mine: Span[] = []
  for (const one of how.all ? [...whole, ...pieces] : whole)
    for (let at = text.indexOf(one); at >= 0; at = text.indexOf(one, at + one.length))
      mine.push([at, at + one.length])
  for (const { has, find } of between) {
    if (!text.includes(has)) continue
    for (const one of text.matchAll(find)) if (one.indices?.[2]) mine.push(one.indices[2])
  }
  if (how.all)
    for (const one of text.matchAll(/\btade_[a-z_]+\b/g))
      if (tools.has(one[0])) mine.push([one.index, one.index + one[0].length])
  const files = spansOf(text, FILES)
  const quoted = spansOf(text, QUOTED)
  const kept = mine
    .filter(
      ([from, to]) =>
        !files.some(([start, end]) => from < end && to > start) &&
        // Inside a quote it is somebody's; a sentence of Tade's that quotes holds the marks too.
        !quoted.some(([start, end]) => from > start && to < end),
    )
    .sort((a, b) => a[0] - b[0] || b[1] - a[1])
  let said = ''
  let at = 0
  for (let i = 0; i < kept.length; i++) {
    const [from, to] = kept[i] as Span
    if (to <= at) continue
    let end = to
    while (i + 1 < kept.length && (kept[i + 1] as Span)[0] < end)
      end = Math.max(end, (kept[++i] as Span)[1])
    said += text.slice(at, from) + inPlainWords(text.slice(from, end))
    at = end
  }
  return said + text.slice(at)
}
