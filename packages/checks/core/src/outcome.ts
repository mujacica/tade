// What a run's output says, read back out of what it printed.
//
// A run already carries a `summary` — one line, read here too (`summaryOf`).
// But "8 failed" is not what a person wants from a red suite: they want how
// many passed, which files the formatter would change, where the type errors
// are. All of that was printed; nothing here asks anything again.
//
// So this is a reader of other people's output, and it obeys the rule every
// other one in Tade does: **nothing is invented**. A number appears here only
// where the command printed it, in a shape we know; an output nothing here
// recognises reads as no counts and no places, which the window says as "it
// printed nothing we can break down" rather than as a green tick. It never
// throws — a tail is a few thousand characters of someone else's format, cut
// mid-line at the front, and a parser that throws on that takes the page with
// it.

/** One number a command printed about itself: `404 passed`, `8 failed`. */
export interface CheckCount {
  /** As the command said it: `passed`, `failed`, `skipped`, `errors`, `files checked`. */
  label: string
  count: number
  /** How it reads: a failure is bad, a pass is good, a count is neither. */
  tone: 'good' | 'bad' | 'quiet'
}

/** A file the command named, and what it said about it. */
export interface CheckPlace {
  path: string
  /** Where in it, as printed: `12:3`. Null where it named no place. */
  at: string | null
  /** What it said: `TS2345: Argument of type…`, `lint/complexity/noForEach`. */
  note: string | null
}

/** What one run's output amounts to: its numbers, and the files it named. */
export interface CheckOutcome {
  counts: readonly CheckCount[]
  places: readonly CheckPlace[]
  /** Files it named beyond the ones kept. */
  more: number
  /** Whether anything here was recognised at all. */
  read: boolean
}

const NOTHING: CheckOutcome = { counts: [], places: [], more: 0, read: false }

/** How many files are kept unless the caller wants fewer or more. */
const PLACES = 6

/**
 * Read a run's output. `places` caps the files kept; the rest are counted in
 * `more`, because a type error in forty files is a fact and forty rows is not
 * a page.
 */
export function readOutcome(tail: string, opts: { places?: number } = {}): CheckOutcome {
  const text = plain(tail)
  if (text.trim() === '') return NOTHING
  const lines = text.split('\n')
  const counts: CheckCount[] = []
  const places: CheckPlace[] = []
  for (const read of READERS) {
    read(lines, counts, places)
  }
  if (counts.length === 0 && places.length === 0) return NOTHING
  const kept = Math.max(1, opts.places ?? PLACES)
  const unique = dedupe(places)
  return {
    counts,
    places: unique.slice(0, kept),
    more: Math.max(0, unique.length - kept),
    read: true,
  }
}

/**
 * A run's one line, read the way the ACTIONS page reads its tail: the counts
 * it printed, as the page says them — `1 failed · 10698 passed · 18 skipped` —
 * and only where it printed none, the last thing it said. Never the last line
 * by itself: vitest ends on a hint that `isolate: false` would be faster, and
 * biome on a colour reset, and each was recorded as the summary.
 *
 * It is the line of a run that did not pass, so counts with no failure in them
 * are not why it is red — a suite that passed, and a coverage floor after it
 * that did not — and the line goes on with what it said below them (`saidAfter`).
 */
export function summaryOf(tail: string): string | null {
  const { counts } = readOutcome(tail)
  const failed = counts.some((one) => one.tone === 'bad' && one.count > 0)
  const line =
    counts.length === 0 && NO_STRIPPING.test(plain(tail))
      ? cannotStrip(tail)
      : counts.length > 0
        ? [
            counts.map((one) => `${one.count} ${one.label}`).join(' · '),
            failed ? null : saidAfter(tail),
          ]
            .filter(Boolean)
            .join(' · ')
        : plain(tail)
            .split('\n')
            .map((part) => part.replace(/\s+$/, ''))
            .filter((part) => part.trim() !== '')
            .at(-1)
  return line ? line.slice(0, 200) : null
}

/**
 * What Node prints when it is handed a `.ts` file it cannot run: one with no
 * type stripping. Ubuntu's own `nodejs` is built that way — 22.22, above every
 * floor, with `process.features.typescript` false — and so is any Node before
 * 22.6. The command never ran at all, and what was recorded was its last line,
 * `Node.js v22.22.1`, which says nothing about why a batch went red.
 */
const NO_STRIPPING = /Unknown file extension "\.[mc]?ts"/

/** The line for a run whose Node could not run TypeScript, naming that Node where it said. */
function cannotStrip(tail: string): string {
  const node = /Node\.js (v\d+\.\d+\.\d+\S*)/.exec(plain(tail))?.[1]
  return `${node ? `Node ${node}` : 'This Node'} cannot run .ts files: it has no type stripping (process.features.typescript is false)`
}

/**
 * The first line of the last paragraph a run printed below its counts:
 * `packages/extensions/checks covers 83.1% of its lines, under its floor of 89.`,
 * whose last line, once recorded on its own, was `argument somebody has to
 * make.` A paragraph that opens indented is the counting tool's own table —
 * vitest's `Isolate` hint — and one that counts is its summary, where the
 * search stops: nothing printed above the counts is why they went red.
 */
function saidAfter(tail: string): string | null {
  const paragraphs = plain(tail)
    .split(/\n\s*\n/)
    .reverse()
  for (const paragraph of paragraphs) {
    if (readOutcome(paragraph).counts.length > 0) return null
    const first = paragraph
      .split('\n')
      .map((part) => part.replace(/\s+$/, ''))
      .find((part) => part !== '')
    if (first && /^\S/.test(first)) return first
  }
  return null
}

/** Every reader, tried in turn: an output can be two tools' at once (`pnpm check`). */
const READERS: ((lines: readonly string[], counts: CheckCount[], places: CheckPlace[]) => void)[] =
  [readVitest, readJest, readBun, readBiome, readTsc]

/**
 * `bun test`: ` 2925 pass`, ` 1 skip`, ` 1 fail`, ` 1 error`, counted only
 * under the `Ran 2927 tests across 222 files.` that closes them, so a stray
 * indented ` 3 pass` elsewhere is not a count. Its failures are the places, each
 * in the file whose header it was under (`failureReader`).
 */
function readBun(lines: readonly string[], counts: CheckCount[], places: CheckPlace[]): void {
  const ran = lines.findLastIndex((line) => /^Ran \d+ tests? across \d+ files?\./.test(line))
  if (ran !== -1) {
    let start = ran
    while (start > 0 && BUN_COUNT.test(lines[start - 1] ?? '')) start -= 1
    for (const line of lines.slice(start, ran)) {
      const one = BUN_COUNT.exec(line)
      const word = one?.[2] ? BUN_WORDS[one[2]] : undefined
      if (one?.[1] && word) counts.push({ label: word, count: Number(one[1]), tone: toneOf(word) })
    }
  }
  const reader = failureReader()
  for (const [i, line] of lines.entries()) {
    const failure = reader.read(line, i)?.failure
    if (failure?.file && failure.test !== null) {
      places.push({ path: failure.file, at: failure.where, note: failure.test })
    }
  }
}

const BUN_COUNT = /^\s+(\d+) (pass|fail|skip|todo|error|snapshots?|expect\(\) calls)\b/
const BUN_WORDS: Record<string, string> = {
  pass: 'passed',
  fail: 'failed',
  skip: 'skipped',
  todo: 'todo',
  error: 'errors',
}

/**
 * One failure as the output named it, wherever in the run it was printed, in
 * the output's own shape so that what keeps it (`keepTail`) can write it back
 * and every reader here still reads it.
 */
export interface NamedFailure {
  /** The file it was in, where the output said; null where it named none. */
  file: string | null
  /** The test, as printed: `adds > two and two`, `(unnamed)`. Null for vitest's line, which is its own name. */
  test: string | null
  /** Where in the file, from bun's stack: `4:62`. */
  where: string | null
  /** The lines that say it, in the output's shape: the header, what it said, the `(fail)`. */
  lines: string[]
  /** The same, as short as still names it: the header and the `(fail)`. */
  short: string[]
  /** The position the caller gave for its first line: where its file was named. */
  at: number
}

/** What one line said: a file named as failing, and a failure whose last line it was. */
export interface FailureRead {
  file: string | null
  failure: NamedFailure | null
}

/** How many of bun's lines a failure keeps of what it said, and how long each. */
const SAID_LINES = 8
const SAID_CHARS = 160
/** How long one kept name may be: its file and test, never a page of it. */
const NAME_CHARS = 200

/** A test file's header in bun's run: `packages/judge/test/key.test.ts:`, alone on its line. */
const BUN_HEADER = /^(\S+?(?:[._](?:test|spec))\.[cm]?[jt]sx?):$/
/** `(fail) adds > two and two [0.14ms]`, the time optional. */
const BUN_FAIL = /^\(fail\) (.*?)(?: \[[\d.]+m?s\])?\s*$/
/** A recap at the end: `7 tests failed:`, `1 tests skipped:`. Its lines repeat ones named above. */
const BUN_RECAP = /^\d+ tests? (?:failed|skipped|todo):$/
/**
 * A line naming a failure the vitest and jest way: the `FAIL` that heads one,
 * and vitest's listing as each file finishes — `❯ file (8 tests | 1 failed)`
 * and the `× test` under it. A run stopped before its summary (timed out,
 * killed) only ever printed the listing.
 */
const NAMES_FAILURE = /^\s*(?:FAIL\s+\S|[×✗]\s+\S|❯\s+\S.*\(\d+ tests?\b.*\b\d+ failed\))/

/**
 * Read a run's failures line by line, in order, holding what a line cannot say
 * alone. Vitest names a failure on one line, file and all (`failingFileIn`);
 * bun names the file once, as a header, prints what went wrong, and then
 * `(fail) test` — or `(fail) (unnamed)` for a hook that failed, the header the
 * only place its file is said. And a bun run that ends prints its failures
 * again with no file at all, so that recap is passed over: what it names was
 * read where it was first printed.
 *
 * `at` is the caller's position for the line, handed back as the failure's
 * start, so a keeper can tell whether the start is still in what it kept.
 * Given plain text (`plain`); never throws.
 */
export function failureReader(): { read(line: string, at: number): FailureRead | null } {
  let file: string | null = null
  let fileAt = 0
  let said: string[] = []
  let where: string | null = null
  // Collecting what it said: from an `error:` to the stack under it.
  let saying = false
  let unhandled = 0
  let recap = false
  let last: NamedFailure | null = null
  const reset = () => {
    said = []
    where = null
    saying = false
  }
  const failed = (test: string, at: number): NamedFailure => {
    const header = file ? [`${file}:`] : []
    const close = `(fail) ${test}`.slice(0, NAME_CHARS)
    last = {
      file,
      test,
      where,
      lines: [...header, ...said, close],
      short: [...header, close],
      at: file ? fileAt : at,
    }
    reset()
    return last
  }
  return {
    read(line, at) {
      const text = line.replace(/\s+$/, '')
      const vitest = failingFileIn(text)
      if (NAMES_FAILURE.test(text)) {
        const name = text.slice(0, NAME_CHARS)
        return {
          file: vitest,
          failure: { file: vitest, test: null, where: null, lines: [name], short: [name], at },
        }
      }
      if (vitest) return { file: vitest, failure: null }
      const header = BUN_HEADER.exec(text)?.[1]
      if (header) {
        file = header
        fileAt = at
        recap = false
        unhandled = 0
        last = null
        reset()
        return null
      }
      if (BUN_RECAP.test(text) || /^Ran \d+ tests? across /.test(text)) {
        recap = true
        file = null
        last = null
        reset()
        return null
      }
      if (recap) return null
      const fail = BUN_FAIL.exec(text)
      if (fail) return { file, failure: failed(fail[1] || '(unnamed)', at) }
      // `  ^ a beforeEach/afterEach hook timed out for this test.` belongs to
      // the `(fail)` just above it, which has been handed out already.
      const note = /^\s+\^ (\S.*)$/.exec(text)?.[1]
      if (note && last) {
        const said = `  ^ ${note}`.slice(0, SAID_CHARS)
        last.lines.push(said)
        last.short.push(said)
        last = null
        return null
      }
      last = null
      if (/^\((?:pass|skip|todo)\) /.test(text)) {
        reset()
        return null
      }
      if (text === '# Unhandled error between tests') {
        reset()
        unhandled = 1
        saying = true
        return null
      }
      if (unhandled > 0 && /^-{5,}$/.test(text)) {
        if (said.length === 0) return null
        unhandled = 0
        return { file, failure: failed('(unhandled error between tests)', at) }
      }
      if (/^error: /.test(text)) saying = true
      if (!saying) return null
      const stack = /^\s+at .*?:(\d+:\d+)\)?$/.exec(text)
      if (stack) {
        if (!where && file && text.includes(file)) where = stack[1] ?? null
        if (unhandled === 0) saying = false
        return null
      }
      if (text.trim() === '' || /^@@ /.test(text) || said.length >= SAID_LINES) return null
      said.push(text.slice(0, SAID_CHARS))
      return null
    },
  }
}

/** Every file `text` names as failing, each once, in the order first named. */
export function failingFilesIn(text: string): string[] {
  const reader = failureReader()
  const out: string[] = []
  for (const [i, line] of plain(text).split('\n').entries()) {
    const read = reader.read(line, i)
    const file = read?.failure?.file ?? read?.file
    if (file && !out.includes(file)) out.push(file)
  }
  return out
}

/**
 * Vitest, which says it twice — files and tests — and is read for the tests,
 * since that is the number somebody asked for. Its failures are the `❯` and
 * `FAIL` lines above the summary.
 */
function readVitest(lines: readonly string[], counts: CheckCount[], places: CheckPlace[]): void {
  const summary = lines.filter((line) => /^\s*Tests\s{2,}/.test(line)).at(-1)
  if (summary) counts.push(...bars(summary.replace(/^\s*Tests\s+/, '')))
  const files = lines.filter((line) => /^\s*Test Files\s{2,}/.test(line)).at(-1)
  if (files) {
    const failed = bars(files.replace(/^\s*Test Files\s+/, '')).find(
      (one) => one.label === 'failed',
    )
    // Only the failing file count: "152 passed" twice over is noise.
    if (failed) counts.push({ ...failed, label: 'files failed' })
  }
  // The listing as each file finishes — `❯ file (12 tests | 3 failed)` — is
  // read whether or not a summary came: a run stopped before it (timed out,
  // killed) printed nothing else, and that file is still what failed. A file
  // a `FAIL` line names already is not named again by its listing.
  const listed: CheckPlace[] = []
  for (const line of lines) {
    const one = LISTED_FAILING.exec(line)
    if (one?.[1]) listed.push({ path: one[1], at: null, note: one[2]?.trim() || null })
  }
  const failed: CheckPlace[] = []
  if (summary || files) {
    for (const line of lines) {
      const fail = /^\s*(?:FAIL|❯)\s+(\S+\.[A-Za-z]\w*)(?::(\d+:\d+))?(?:\s*>\s*(.*))?\s*$/.exec(
        line,
      )
      if (fail?.[1]) {
        failed.push({ path: fail[1], at: fail[2] ?? null, note: (fail[3] ?? '').trim() || null })
      }
    }
  }
  const named = new Set(failed.map((one) => one.path))
  places.push(...failed, ...listed.filter((one) => !named.has(one.path)))
}

/**
 * Vitest's line as a file finishes with a failure in it: `❯ file (12 tests |
 * 3 failed) 4567ms`, the path and what is in the brackets. A file still
 * running (`❯ file 3/12`) and one that passed (`✓`) are not it.
 */
const LISTED_FAILING = /^\s*❯\s+(\S+\.[A-Za-z]\w*)\s+\((\d+ tests?\b[^)]*\b\d+ failed[^)]*)\)/

/**
 * The file a line names as failing, wherever in a run it was printed: the
 * `FAIL` that heads a failure, as vitest and jest print it, and vitest's
 * listing of a file that finished with one. Null for every other line. What a
 * run's record keeps of its whole output (`keepTail`), so no file it named is
 * lost to the length of the tail.
 */
export function failingFileIn(line: string): string | null {
  const listed = LISTED_FAILING.exec(line)?.[1]
  if (listed) return listed
  return /^\s*FAIL\s+(\S+\.[A-Za-z]\w*)(?=\s|$)/.exec(line)?.[1] ?? null
}

/** `Tests:  3 failed, 40 passed, 43 total` — jest, and everything that copied it. */
function readJest(lines: readonly string[], counts: CheckCount[], _places: CheckPlace[]): void {
  if (counts.length > 0) return
  const line = lines.filter((one) => /^\s*Tests:\s/.test(one)).at(-1)
  if (!line) return
  for (const part of line.replace(/^\s*Tests:\s*/, '').split(',')) {
    const one = /^\s*(\d+)\s+([a-z]+)\s*$/.exec(part)
    if (one?.[1] && one[2] && one[2] !== 'total') {
      counts.push({ label: one[2], count: Number(one[1]), tone: toneOf(one[2]) })
    }
  }
}

/**
 * Biome: `Checked 493 files in 297ms.`, `Found 9 errors.`, and a header line
 * per diagnostic — `packages/app/src/view.ts:12:1 lint/… ━━━`. The `ci ━━━`
 * banner at the end is the command naming itself, not a file.
 */
function readBiome(lines: readonly string[], counts: CheckCount[], places: CheckPlace[]): void {
  const checked = lines.map((line) => /^Checked (\d+) files? in /.exec(line)).find(Boolean)
  if (checked?.[1]) {
    counts.push({ label: 'files checked', count: Number(checked[1]), tone: 'quiet' })
  }
  for (const word of ['errors', 'warnings', 'infos']) {
    const one = lines
      .map((line) => new RegExp(`^Found (\\d+) (?:${word}|${word.slice(0, -1)})\\.`).exec(line))
      .find(Boolean)
    if (one?.[1]) {
      counts.push({
        label: word,
        count: Number(one[1]),
        tone: word === 'errors' ? 'bad' : 'quiet',
      })
    }
  }
  if (!checked) return
  for (const line of lines) {
    const one =
      /^(\S*[./]\S*?)(?::(\d+:\d+))?\s+((?:format|lint|assist|organizeImports)\S*)\s+/.exec(line)
    if (one?.[1])
      places.push({ path: one[1].replace(/^\.\//, ''), at: one[2] ?? null, note: one[3] ?? null })
  }
}

/** `packages/app/src/view.ts(12,3): error TS2345: …`, and `Found 5 errors in 2 files.` */
function readTsc(lines: readonly string[], counts: CheckCount[], places: CheckPlace[]): void {
  const errors: CheckPlace[] = []
  for (const line of lines) {
    const one = /^(\S+)\((\d+),(\d+)\): error (TS\d+: .*)$/.exec(line)
    if (one?.[1]) errors.push({ path: one[1], at: `${one[2]}:${one[3]}`, note: one[4] ?? null })
  }
  const found = lines
    .map((line) => /^Found (\d+) errors? in (\d+) files?\./.exec(line))
    .find(Boolean)
  if (found?.[1]) {
    counts.push({ label: 'type errors', count: Number(found[1]), tone: 'bad' })
  } else if (errors.length > 0) {
    // What the tail holds, which may be the end of a longer list: said as
    // what it is rather than as the total, which nobody printed.
    counts.push({ label: 'type errors', count: errors.length, tone: 'bad' })
  }
  places.push(...errors)
}

/** `4 failed | 2072 passed | 3 skipped (2079)` → the three numbers, in that order. */
function bars(text: string): CheckCount[] {
  const out: CheckCount[] = []
  for (const part of text.split('|')) {
    const one = /^\s*(\d+)\s+([a-z]+)\s*(?:\(\d+\))?\s*$/.exec(part)
    if (one?.[1] && one[2]) out.push({ label: one[2], count: Number(one[1]), tone: toneOf(one[2]) })
  }
  return out
}

function toneOf(word: string): CheckCount['tone'] {
  if (word === 'passed') return 'good'
  if (word === 'failed') return 'bad'
  return 'quiet'
}

/** One row per file and place: the same error printed twice is one place. */
function dedupe(places: readonly CheckPlace[]): CheckPlace[] {
  const seen = new Set<string>()
  const out: CheckPlace[] = []
  for (const place of places) {
    const key = `${place.path}:${place.at ?? ''}:${place.note ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(place)
  }
  return out
}

// Built from character codes rather than written as escapes: an escape in a
// regex literal is usually a mistake, and here it is the whole point.
const ESC = String.fromCharCode(27)
const BEL = String.fromCharCode(7)
const SEQUENCES = [
  new RegExp(`${ESC}\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)`, 'g'),
  new RegExp(`${ESC}\\[[0-9;?]*[A-Za-z]`, 'g'),
  new RegExp(`${ESC}[()][A-Za-z0-9]`, 'g'),
]

/**
 * The text without what a terminal would have eaten: colour, cursor moves and
 * the carriage returns a progress line rewrites itself with.
 */
export function plain(text: string): string {
  let out = text
  for (const sequence of SEQUENCES) out = out.replace(sequence, '')
  return out.replace(/\r/g, '\n')
}
