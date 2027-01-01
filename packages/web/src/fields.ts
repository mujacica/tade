// Which values in a projection are Tade's own words, and which are somebody's.
//
// `input.ts` carries the argument; this file is the mechanical half of it, so
// that the two kinds can be told apart by a test rather than by a reader.
//
// - **Metadata** — what Tade generated about the work: a name, a count, a
//   state, `deriveState`'s clause, an id, a branch, a check's id, a question's
//   id, a probability, a repository-relative file name. Tade wrote every word,
//   so none of it holds a machine path or a credential, and that is what the
//   leakage tests hold every metadata string to.
// - **Authored free text** — what a person (or an agent, about its own work)
//   typed or spoke, kept verbatim: a title, `intent_spoken`, a note, the
//   sentence accounting for a finding. It is **never scrubbed**, because
//   scrubbing is rewording and the house rule about a note is that it is never
//   reworded. It travels as `Said`, cut to a budget, and is drawn as text and
//   never as markup.
//
// The claim the projection makes, exactly: *the away view adds no path and no
// credential of its own, and it shows what you wrote as you wrote it.*
// Anything stronger is a promise this design cannot keep.

/** One string found in a projection, and where it was. */
export interface Found {
  /** `tasks[].title.words`: array indices flattened, so one path names a field. */
  at: string
  words: string
}

/**
 * Every string in a value, with the path it was at.
 *
 * Indices are flattened to `[]` so that a path names a *field* and a test can
 * talk about fields rather than about rows. Keys are not walked for their own
 * text — a key is this file's own vocabulary — but `keysIn` collects them.
 */
export function stringsIn(value: unknown, at = ''): Found[] {
  if (typeof value === 'string') return [{ at, words: value }]
  if (Array.isArray(value)) return value.flatMap((one) => stringsIn(one, `${at}[]`))
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value as Record<string, unknown>).flatMap(([key, one]) =>
    stringsIn(one, at === '' ? key : `${at}.${key}`),
  )
}

/** Every key name anywhere in a value. */
export function keysIn(value: unknown, into: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) {
    for (const one of value) keysIn(one, into)
    return into
  }
  if (typeof value !== 'object' || value === null) return into
  for (const [key, one] of Object.entries(value as Record<string, unknown>)) {
    into.add(key)
    keysIn(one, into)
  }
  return into
}

/**
 * The paths that hold free text somebody wrote.
 *
 * Every other string in a projection is metadata and is held to carrying no
 * path and no credential. A field added here is a field whose content stops
 * being checked, which is why the list is short, is a list of paths rather than
 * a rule about names, and is asserted in both directions: a path here that the
 * projection never produces is a line that outlived its field.
 */
export const AUTHORED: readonly string[] = [
  'projects[].title.words',
  'projects[].desk.clocks[].name.words',
  'tasks[].finishSaid.words',
  'tasks[].title.words',
  'tasks[].intent.words',
  'tasks[].account.words',
  'tasks[].waitsOn[].why.words',
  'queue[].waitsOn[].why.words',
  'notes[].text.words',
  'notes[].summary.words',
  'plans[].account.words',
  'runs[].steps[].waits[].why.words',
]

/** Whether a string at this path is free text somebody wrote. */
export function authored(at: string): boolean {
  return AUTHORED.includes(at)
}

/**
 * The paths that hold text somebody **outside this machine** wrote.
 *
 * The third kind of value, and the reason it is a list of its own rather than
 * more entries in `AUTHORED`: the two differ in who may read them and in what
 * a reader is told about them, not in whether they are scrubbed.
 *
 * - `AUTHORED` is the owner's, and the page draws it as theirs.
 * - **This is a stranger's.** The body is drawn under `MATERIAL_LABEL` so a
 *   reader is told whose words they are.
 *
 * Neither kind is scrubbed. A note is never reworded because the house rule
 * says so; a request is never reworded because what an agent was handed and
 * what a person reads have to be the same text, or the page is a second
 * version of somebody's words with nobody having decided that.
 *
 * Asserted in both directions, like `AUTHORED`: a path here the projection
 * never produces is a line that outlived its field.
 */
export const OUTSIDE: readonly string[] = [
  'intake[].title.words',
  'intake[].who.words',
  'intake[].material.words',
]

/** Whether a string at this path is text somebody outside this machine wrote. */
export function outside(at: string): boolean {
  return OUTSIDE.includes(at)
}

/**
 * Field names that may never appear anywhere in a projection, and the reason
 * each one is named rather than left to judgement.
 *
 * This is the hook for whatever reads work in from outside later — a ticket, a
 * Slack thread, a review comment — and it is a hook in the only shape that
 * holds: **a name that fails a test**, not a reserved column. Nothing here
 * reserves a route, a key or a type for an intake: a reserved thing nobody
 * earned is a setting with no reader by another
 * name. What this does is make the *shape* of the mistake fail.
 *
 * The mistake, specifically. A connector written months from now hands the
 * window an envelope with `verbatim` on it — a stranger's words, written in a
 * system Tade does not control. Somebody spreads it into a row because the type
 * allows it, and it is on a phone and in a service-worker cache with nobody
 * having decided that. What a row about outside work may carry is what *Tade*
 * generated about it: the source, the external id, the requester's handle, the
 * state, the task it became, the grant that allowed it, and a link. The words
 * stay in the task's context file, where the agent reads them under the
 * sentence that says they are material and grant no permission.
 *
 * The same applies to things that are not an intake and never were: a diff
 * body, a lane's bytes, a tool call's arguments, a transcript. None of them is
 * a field on this projection. One of them is read at all — what an agent's
 * screen shows, on its own answer and never on a snapshot, as `lines` after `screen.ts` has taken the machine's
 * paths and keys out — and it is still never a field called `output`: that
 * name is a lane's raw bytes arriving by the name a driver reaches for. The
 * others are each behind a setting of their own in a later phase.
 *
 * **These are field *names*, and nothing here is a word list over values.** A
 * leakage test that searched values for `token` would pass on every credential
 * that does not contain the word, which is most of them — so the tests look
 * for values out of their own fixture instead, and this holds the shape of the
 * row. The two answer different mistakes and neither stands in for the other.
 */
export const NEVER_A_FIELD: Readonly<Record<string, string>> = {
  verbatim: 'an outside request body is a stranger’s words; it stays in the context file',
  body: 'the same thing under the name a connector is most likely to reach for',
  attachments: 'references to files Tade did not download belong to the intake’s own record',
  requester: 'who asked, as a source names them, is the intake’s record and not a task row',
  thread: 'review comments are attacker-controlled text: material, never a page',
  comment: 'one review comment is the same text as a thread of them, and the same answer',
  diff: 'a diff ships source: it is its own answer (`trees.ts`’s `changes` and `diff`), asked when its screen is opened, sent `no-store`, never a row’s field',
  patch: 'a patch is a diff with a different name on it, and ships the same source',
  output: 'a lane’s bytes can carry anything an agent printed by accident',
  // **Still forbidden, and the conversation collection is not an exception to
  // it.** What makes a raw transcript dangerous is what it carries: a tool
  // call's arguments, a tool's answer, a lane's bytes, a machine path, a
  // provider's own envelope — and every one of those is still a name that
  // fails this test (`args`, `payload`, `output`, `root`, `worktree`, `cwd`).
  // `ChatRow` is the hand-written allow-list over one: a few fields, a tool's
  // **name**, an outcome in one word, every line path-elided on the way out,
  // and a call's arguments and answer only as `call` (`CallSchema`), cleaned by
  // the screen's rule, never under one of these names.
  // A field called `transcript` would be the raw thing arriving by the name a
  // harness reaches for, which is the mistake this entry is about.
  transcript: 'the largest, least structured, most injection-prone surface Tade has',
  payload: 'a tool call’s arguments are the call itself, machine paths and all',
  args: 'the arguments of a call under the name a harness is most likely to use',
  root: 'a project’s checkout is an absolute path and names nothing a page can act on',
  worktree: 'a task’s worktree is an absolute path, and a branch name says what it is for',
  cwd: 'a working directory is an absolute path by another name',
  pid: 'a process id is the machine’s own bookkeeping and nothing a page can act on',
  socket: 'the ToolHost is the window’s own children’s and is reachable from nowhere else',
  token: 'nothing that is a credential, and nothing that names where one is kept',
  secret: 'the same, under the word the config itself uses for one',
  cookie: 'a session credential belongs in a header the page never reads',
  env: 'an environment is where credentials live, and all of it stays on the machine',
}

/** Any name in a projection that must never be one. */
export function forbidden(keys: Iterable<string>): string[] {
  return [...keys].filter((key) => key in NEVER_A_FIELD)
}

/** What stands in for something taken out of one of Tade's own sentences. */
export const ELIDED = '…'

/**
 * One of Tade's own sentences, with anything shaped like an absolute path
 * taken out of it.
 *
 * **Which sentences, and why one of them needed this.** The projection's claim
 * is *the away view adds no path and no credential of its own*,
 * and every metadata field honours it by construction —
 * `away.ts` writes each one out and `root`, `worktree` and `cwd` are names a
 * projection may never have. `Freshness.warnings` is the exception, and it is
 * the exception because it is the one metadata field whose text is **composed
 * elsewhere**: `collectStatus` writes `<project>: <its root>: <what git said>`
 * when a project's checkout will not answer, and the away view carries what it
 * is handed. A leakage test over a fixture whose warning happens to have no
 * path in it passes while the claim is false — which is the failure
 * that happened.
 *
 * So the claim is kept **here**, at the boundary that makes it, rather than by
 * asking every present and future warning to be written carefully. What a page
 * needs of a warning is that something could not be read and roughly what; the
 * path is for the person at the machine, and `tade status` still prints it.
 *
 * A **word at a time**, because a path in a sentence is a whitespace-delimited
 * token with punctuation around it, and a regex over the whole string either
 * eats `and/or` or stops at the first space. Repository-relative names
 * (`tasks/x/task.yaml`, `src/a.ts`) are kept: they name nothing of the machine
 * and they are most of what a warning is for.
 */
export function withoutPaths(said: string, roots: MachineRoots = pathRoots()): string {
  const home = shownUnder(roots)
  if (home !== null) return homeShortened(said, home)
  return said.replace(/\S+/g, (word) => elide(word, roots) ?? word)
}

/**
 * **Whether the person's own devices see the machine's paths.** Amir, 22 Dec:
 * "Yes show file paths. And make them clickable etc for the docs I can read."
 * A local Tade's away view is read by the person's own devices alone (every
 * paired device is theirs, behind its passkey off this machine), so its
 * listener says so (`webServer`'s `pathsShown`) and every cleaner shows a path
 * as it is, its home folder spelt `~`. Keys still go, everywhere. A Tade
 * Server's held Tade never says so, and what a local Tade relays up to a server
 * is elided again on the way (`hidePathsIn`), so a shared or team view never
 * has one.
 *
 * **Carried in the roots**, as one entry no folder can be called (it holds a
 * NUL), because the roots are already what every thread that cleans is handed
 * (`cleaning.ts`, `record.ts`, `work.ts`): so no thread can clean one way while
 * the window cleans another.
 */
const SHOWN = '\u0000shown:'

/** The home folder paths are shown under, or null where they are taken out. */
export function shownUnder(roots: MachineRoots = pathRoots()): string | null {
  for (const one of roots) if (one.startsWith(SHOWN)) return one.slice(SHOWN.length)
  return null
}

/** The same roots, with paths shown under `home` (null: taken out). */
export function withShown(roots: MachineRoots, home: string | null): MachineRoots {
  const kept = [...roots].filter((one) => !one.startsWith(SHOWN))
  const at = (home ?? '').replace(/\/+$/, '')
  return new Set(home === null || at === '' ? kept : [...kept, `${SHOWN}${at}`])
}

/** Text with the home folder spelt `~` wherever it begins a path. */
export function homeShortened(text: string, home: string): string {
  if (home === '' || !text.includes(home)) return text
  const escaped = home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return text.replace(new RegExp(`(?<![\\w.~/-])${escaped}(?=/|$|[^\\w.-])`, 'g'), '~')
}

/**
 * Every string in a value with its paths taken out, whatever this process
 * shows: what leaves for somewhere that is not the person's own device — a
 * Tade Server's desk, which a team reads (`web-place.ts`). `~/x` is a path
 * by `pathIn`'s own rule, so a path already shortened goes too.
 */
export function hidePathsIn<T>(value: T, roots: MachineRoots = pathRoots()): T {
  const hidden = withShown(roots, null)
  const walk = (one: unknown): unknown => {
    if (typeof one === 'string') return withoutPaths(one, hidden)
    if (Array.isArray(one)) return one.map(walk)
    if (typeof one !== 'object' || one === null) return one
    return Object.fromEntries(Object.entries(one).map(([key, inner]) => [key, walk(inner)]))
  }
  return walk(value) as T
}

/** The machine's top-level folder names, lowercased. */
export type MachineRoots = ReadonlySet<string>

/** The generous list used when the machine's own folders cannot be read. */
export const FALLBACK_ROOTS: MachineRoots = new Set([
  'users',
  'home',
  'root',
  'tmp',
  'var',
  'private',
  'etc',
  'opt',
  'usr',
  'volumes',
  'mnt',
  'media',
  'srv',
  'library',
  'system',
  'applications',
  'cores',
  'nix',
  'run',
  'proc',
  'sys',
  'dev',
  'bin',
  'sbin',
  'lib',
  'lib32',
  'lib64',
  'boot',
  'snap',
  'net',
  'network',
  'afs',
  'data',
  'scratch',
  'workspace',
  'workspaces',
  'github',
  'builds',
])

let currentRoots = FALLBACK_ROOTS
let rootsVersion = 0

/** The roots this process cleans with, read once when its server starts. */
export function pathRoots(): MachineRoots {
  return currentRoots
}

/** What cleaned-text caches key by, so a different machine read cleans again. */
export function pathRootsVersion(): number {
  return rootsVersion
}

/** Set the roots for this process; an unchanged set does not invalidate caches. */
export function usePathRoots(roots: MachineRoots): void {
  const next = new Set(
    [...roots].map((root) => (root.startsWith(SHOWN) ? root : root.toLowerCase())),
  )
  if (next.size === currentRoots.size && [...next].every((root) => currentRoots.has(root))) return
  currentRoots = next
  rootsVersion += 1
}

/** One word as it goes out, or null where it was not a path at all. */
function elide(word: string, roots: MachineRoots): string | null {
  const at = pathIn(word, roots)
  if (at === null) return null
  return `${word.slice(0, at.from)}${ELIDED}${word.slice(at.to)}`
}

/**
 * Where in one whitespace-free word a machine path is, or null.
 *
 * `withoutPaths`' own rule as offsets, for the one caller that has to mark
 * what it takes out rather than rewrite a sentence: a lane's screen
 * (`screen.ts`), where a path the terminal wrapped onto two rows is one word
 * only once the rows are joined again — so the decision is this one and the
 * cutting is that file's.
 *
 * **A path is often glued to what is around it**: `readFile('/Users/x/.ssh/id')`,
 * `--out=/home/x/y`, `{"cwd":"/Users/x/y"}` — a call's arguments and an
 * agent's screen are mostly this. So a path may begin at the word's start, past
 * its opening brackets and quotes, or anywhere inside it right after one of
 * `OPENS`, and what is taken is from there to the word's closing punctuation.
 * That can take a little after the path with it (`","n":1}` behind a path in
 * JSON), which is the direction this is allowed to be wrong in. A `:` before
 * `//` is a URL's scheme rather than a field's end, so `https://x/a/b` stays —
 * except `file://`, whose URL is a machine path (`fileScheme`).
 */
export function pathIn(
  word: string,
  roots: MachineRoots = pathRoots(),
): { from: number; to: number } | null {
  const head = /^[([<"'`«]*/.exec(word)?.[0] ?? ''
  // Walked back from the end: a pattern for it starts again at every comma in a
  // word, and a minified line is one word.
  let to = word.length
  while (to > 0 && CLOSES.has(word[to - 1] ?? '')) to -= 1
  for (let from = head.length; from < to; from += 1) {
    if (from > head.length && !opensAt(word, from)) continue
    if (absolute(word, from, to, roots)) return { from, to }
  }
  return null
}

/** What a word ends in that is no part of a path in it. */
const CLOSES = new Set([')', ']', '}', '>', '"', "'", '`', '»', ',', ';', ':', '.'])

/** What a path glued into a word is found right after. */
const OPENS = new Set(['(', '[', '<', '{', '"', "'", '`', '«', '=', ',', ':'])

function opensAt(word: string, at: number): boolean {
  const before = word[at - 1] ?? ''
  if (!OPENS.has(before)) return false
  return before !== ':' || !word.startsWith('//', at) || fileScheme(word, at - 1)
}

/**
 * Whether the `:` at `colon` ends a `file` scheme — the one URL whose host and
 * path are somewhere on a machine (`file:///Users/x`, `file://host/share/x`), so
 * what follows its `//` is taken like any other path. Four characters compared
 * where they stand, because `opensAt` is asked at every opening in a word; and
 * only where `file` is the whole scheme, so `profile://x/y` is still a URL.
 */
function fileScheme(word: string, colon: number): boolean {
  const from = colon - 4
  if (from < 0 || word.slice(from, colon).toLowerCase() !== 'file') return false
  return !/[A-Za-z0-9+.-]/.test(word[from - 1] ?? '')
}

const SEPARATOR = /[/\\]/

/**
 * Whether `word[from, to)` names somewhere on a machine rather than somewhere
 * in a repository.
 *
 * `~/x` and `C:\x` say so in their first character. A word starting with `/`
 * needs one of the machine's own top-level folders after it (`roots`) and a
 * second separator, so that `/` on its own, the `/` somebody wrote between two
 * words and a URL's route are left where they are. Read without slicing and
 * stopping as soon as it can say, because `pathIn` asks it at every opening
 * inside a word, and a minified line is one word.
 */
function absolute(word: string, from: number, to: number, roots: MachineRoots): boolean {
  const first = word[from] ?? ''
  const second = word[from + 1] ?? ''
  if (from + 1 < to && first === '~' && SEPARATOR.test(second)) return true
  if (
    from + 2 < to &&
    /[A-Za-z]/.test(first) &&
    second === ':' &&
    SEPARATOR.test(word[from + 2] ?? '')
  ) {
    return true
  }
  if (!SEPARATOR.test(first)) return false
  // A backslash first is Windows' (`\\host\share`, `\Users\x`): always somewhere on a machine.
  // After `file:` it is a machine's whatever its root (`fileScheme`).
  if (first === '\\' || (from > 0 && fileScheme(word, from - 1)))
    return twoSeparators(word, from, to)
  // A slash first is a machine's only under a folder actually at its top.
  // `/srv2/x` is hidden where `/srv2` exists; `/api/v1/x` stays a route where
  // no `/api` folder does. The reader, not this rule, chooses the fallback.
  return roots.has(rootOf(word, from + 1, to)) && twoSeparators(word, from, to)
}

/** The first name under a leading slash, lowercased. */
function rootOf(word: string, from: number, to: number): string {
  let end = from
  while (end < to && !SEPARATOR.test(word[end] ?? '')) end += 1
  return word.slice(from, end).toLowerCase()
}

/**
 * Whether there are two separators and something else in `word[from, to)`.
 * Separators and nothing else name nowhere: `//` is a comment on an agent's
 * screen and a rule in somebody's sentence, and taking it out says nothing was
 * there when something was.
 */
function twoSeparators(word: string, from: number, to: number): boolean {
  let separators = 0
  let other = false
  for (let at = from; at < to; at += 1) {
    if (SEPARATOR.test(word[at] ?? '')) separators += 1
    else other = true
    if (other && separators >= 2) return true
  }
  return false
}
