// What an Inbox item says, in two parts: the question alone (`asks`), which
// every surface draws large, and everything else that was written with it
// (`more`), which comes after the answers and folds when it is long.
//
// Agents write both in one run — "The mock is ready: /Users/…/mock.html. Which
// direction should be built? All three show …" (2 Jan 2027) — so the question
// is found in it. **The words are divided, never rewritten**: every sentence is
// in one part or the other, as it was written. The one thing changed is where a
// document is on this machine, which is shown as the document's name: the
// document itself is drawn above, to open.

/** An item's words, divided. */
export interface AskWords {
  /** The question alone. */
  asks: string
  /** What was written round it, in its order, or ''. */
  more: string
}

/** Past this, words that ask nothing with a question mark are divided too. */
const SHORT = 200
/** The most several questions written apart are, drawn together. */
const ASKS_MOST = 280
/** A question shorter than this says too little alone: the sentence before it is kept with it. */
const ALONE = 24
/** More than this is folded behind More, on every surface. */
export const MORE_FOLDS = 200

/** Whether what was written round the question is long enough to fold. */
export const moreFolds = (more: string): boolean => more.length > MORE_FOLDS

interface Sentence {
  from: number
  to: number
  asks: boolean
}

/** Shortened words whose full stop ends no sentence. */
const SHORTENED = /(?:^|[\s(])(?:e\.g|i\.e|etc|vs|cf|approx|no|mr|ms|dr|\d+)\.$/i
/** What a sentence that asks for a decision without a question mark begins with. */
const ASKING =
  /^(?:please |so |then )?(?:say|tell|choose|pick|decide|confirm|approve|let me know)\b/i

/** The sentences of some words, each where it is in them. A line of its own is one too. */
function sentencesOf(words: string): Sentence[] {
  const out: Sentence[] = []
  let from = 0
  const end = (to: number): void => {
    const said = words.slice(from, to).trim()
    if (said !== '') {
      const start = from + (words.slice(from, to).length - words.slice(from, to).trimStart().length)
      out.push({ from: start, to: start + said.length, asks: /\?["'”’)\]*_`]*$/.test(said) })
    }
    from = to
  }
  for (const stop of words.matchAll(/\n+|[.!?]+["'”’)\]*_`]*(?=\s)/g)) {
    const at = stop.index + stop[0].length
    if (!stop[0].startsWith('\n')) {
      const next = words.slice(at).trimStart().charAt(0)
      const small = next !== '' && next !== next.toUpperCase()
      // `e.g. this`, `"Close it?" is its button`, `1. The first`: the sentence goes on.
      if (small && (stop[0].startsWith('.') || /["'”’)\]*_`]$/.test(stop[0]))) continue
      if (SHORTENED.test(words.slice(from, at))) continue
    }
    end(at)
  }
  end(words.length)
  return out
}

/**
 * The question in some words, and what is round it. Several written apart are
 * drawn together where they are short, so none is missed; where there is none,
 * short words are the question as they stand, and long ones are divided at the
 * sentence that asks for a decision, else at the first.
 */
export function askWords(said: string, details = ''): AskWords {
  const words = said.trim()
  const whole = { asks: words, more: details.trim() }
  const all = sentencesOf(words)
  if (all.length < 2) return whole
  let picked = all.filter((one) => one.asks)
  if (picked.length === 0) {
    if (words.length <= SHORT) return whole
    const one = all.find(({ from, to }) => ASKING.test(words.slice(from, to))) ?? all[0]
    picked = one ? [one] : []
  }
  const long = picked.reduce((n, one) => n + one.to - one.from, 0)
  if (long > ASKS_MOST) picked = picked.slice(-1)
  const first = all.indexOf(picked[0] as Sentence)
  const before = all[first - 1]
  const only = picked[0]
  if (picked.length === 1 && only && before && only.to - only.from < ALONE) picked = [before, only]
  const kept = new Set(picked)
  // Each run of sentences is one piece of the words as written, its own lines and spaces with it.
  const piecesOf = (mine: boolean): string => {
    const runs: { from: number; to: number }[] = []
    let on = false
    for (const one of all) {
      const of = kept.has(one) === mine
      const last = runs.at(-1)
      if (of && on && last) last.to = one.to
      else if (of) runs.push({ from: one.from, to: one.to })
      on = of
    }
    return runs.map((run) => words.slice(run.from, run.to)).join(mine ? ' ' : '\n\n')
  }
  return {
    asks: piecesOf(true),
    more: [piecesOf(false), details.trim()].filter((one) => one !== '').join('\n\n'),
  }
}

/** A place in Tade's documents folder, written as it is or under `~` or `…`: its last name is kept. */
const DOCUMENT_PLACE =
  /(?:~|…|[A-Za-z]:)?(?:[\\/][^\s\\/"'`()<>]+)*[\\/]projects[\\/][^\s\\/"'`()<>]+[\\/]documents[\\/][^\s\\/"'`()<>]+[\\/](?:[^\s\\/"'`()<>]+[\\/])*(?=[^\s\\/"'`()<>])/g

/** Words with each document named as it is called and never by where it is on this machine. */
export function namedDocuments(words: string, paths: readonly string[] = []): string {
  let out = words
  // One known to be there first: its name may have a space in it.
  for (const path of paths) {
    const name = path.split(/[\\/]/).at(-1) ?? path
    const folder = Math.max(path.lastIndexOf('/documents/'), path.lastIndexOf('\\documents\\'))
    if (name !== '' && out.includes(path)) out = out.split(path).join(name)
    if (folder < 0 || name === '') continue
    const end = path.slice(folder)
    for (let at = out.indexOf(end); at >= 0; at = out.indexOf(end)) {
      const start = /\S*$/.exec(out.slice(0, at))?.index ?? at
      const mark = /^[("'`[<]*/.exec(out.slice(start, at))?.[0] ?? ''
      out = `${out.slice(0, start)}${mark}${name}${out.slice(at + end.length)}`
    }
  }
  return out.replace(DOCUMENT_PLACE, '')
}

/** Words with every place on a disk said by its last name: what a notification may say. */
export function withoutPlaces(words: string): string {
  return words.replace(
    /(^|[\s("'`[])(?:~|…|[A-Za-z]:)?(?:[\\/][^\s\\/"'`()<>\]]+)+[\\/]([^\s\\/"'`()<>\]]+)/g,
    '$1$2',
  )
}
