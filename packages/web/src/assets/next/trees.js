// A project's work as the Desk says it — what changed, its commits, its checks,
// its reviews, its files — and the readers that ask for each a page or a piece
// at a time. Nothing here touches the page (`test/desk-trees.test.ts`).

import { machineOf, onTree } from './place.js'
import { capital, joined, many, treePath } from './tree-words.js'
import { momentSaid } from './work.js'

export { capital, reviewSaid, treePath } from './tree-words.js'

/** Why there is nothing to read: the machine's own words (`TREE_WHYS`, held equal by a test). */
export const TREE_SAID = {
  early: 'Tade has not looked yet',
  off: 'this Tade does not read it',
  none: 'it is not there',
  gone: 'it is gone',
  moved: 'it changed while it was being read',
  binary: 'it is not text',
  'long line': 'one line of it is too long to read here',
  'not kept': 'only its end was kept',
  nothing: 'it printed nothing',
  unread: 'it could not be read',
  slow: 'it took too long to read',
  busy: 'too much is being read at once',
  'too big': 'it is too big to edit here',
  'kept here':
    'it holds what looks like a key, or names where this machine keeps things, and neither leaves it',
  'line ends': 'its lines end in more than one way',
}

/** A why as a sentence: the machine's own words for one, or somebody else's as they came. */
export function whySaid(why) {
  const said = TREE_SAID[why] ?? why
  return `${capital(said).replace(/[.\s]+$/, '')}.`
}

/** The tree a place is about. */
export const treeOf = (place) => (onTree(place) ? { project: place.project, of: place.of } : null)
export const sameTree = (a, b) =>
  a !== null && b !== null && a.project === b.project && a.of === b.of

// ── reading ─────────────────────────────────────────────────────────────────

/** How long a list drawn on the screen stands before it is read again. */
export const LIST_MS = 30_000
/** The same while a check runs. */
export const RUNNING_MS = 3_000

/**
 * One list, a page at a time. `rows` names the part of the answer that is the
 * list, which the next page is put behind.
 */
export function listReader(ctx, kind, rows, changed) {
  let of = null
  let key = ''
  let held = null
  let turn = 0
  let reading = false
  let failed = false
  let at = 0
  let goodAt = 0

  async function ask(from) {
    const mine = turn
    reading = true
    const answer = await ctx.ask('GET', treePath(of.tree, kind, { ...of.asked, from }))
    if (mine !== turn) return
    reading = false
    at = ctx.now()
    const body = answer.status === 200 ? answer.body : null
    failed = body === null
    if (body !== null) {
      // A page that could not be read takes nothing away that was: the new
      // why sits beside the last good rows, which are still marked as of then.
      if (body.why === null) goodAt = at
      if (from === '' || held === null) {
        held = held !== null && body.why !== null ? { ...held, why: body.why } : body
      } else if (body.why !== null) failed = true
      else held = { ...body, [rows]: [...held[rows], ...body[rows]] }
    }
    changed()
  }

  return {
    held: () => held,
    reading: () => reading,
    failed: () => failed,
    goodAt: () => goodAt,
    /** Read it, where it is not the one that is read already. */
    open(tree, asked = {}) {
      const is = `${machineOf(ctx)} ${treePath(tree, kind, asked)}`
      if (is === key) return
      of = { tree, asked }
      key = is
      held = null
      failed = false
      goodAt = 0
      turn += 1
      void ask('')
    },
    close() {
      turn += 1
      key = ''
      held = null
      of = null
      reading = false
      failed = false
      goodAt = 0
    },
    again() {
      if (of === null) return
      turn += 1
      void ask('')
    },
    /** Read again where it is older than that. A list read on past its first page stays. */
    fresh(now, most = LIST_MS) {
      if (of === null || reading || now - at < most) return
      if (held !== null && held.from > 0) return
      this.again()
    },
    more(from) {
      if (of !== null && !reading) void ask(from)
    },
  }
}

const noPieces = () => ({
  pieces: [],
  next: 0,
  before: null,
  mark: '',
  bytes: null,
  going: false,
  why: null,
  reading: false,
  failed: false,
  moved: false,
})

/**
 * One diff, log or file, a piece at a time. Written again while it is read, it
 * is started again and says so: two writings are never joined. One opened at its
 * end is read back from there.
 */
export function pieceReader(ctx, changed) {
  let of = null
  let key = ''
  let held = noPieces()
  let turn = 0

  async function ask(asked, take) {
    const mine = turn
    held.reading = true
    held.failed = false
    const query = { ...of.asked, ...asked, mark: held.mark }
    const answer = await ctx.ask('GET', treePath(of.tree, of.kind, query))
    if (mine !== turn) return
    held.reading = false
    const body = answer.status === 200 ? answer.body : null
    if (body === null) held.failed = true
    else if (body.why === 'moved') {
      start(true)
      return
    } else take(body)
    changed()
  }

  function start(moved) {
    turn += 1
    held = { ...noPieces(), moved }
    if (of.end) void ask({ end: '0' }, (body) => put(body, 'last'))
    else void ask({ from: '0' }, (body) => put(body, 'last'))
  }

  function put(body, where) {
    held.why = body.why
    held.mark = body.mark === '' ? held.mark : body.mark
    held.bytes = body.bytes
    held.going = body.going
    // Its lines' colours, where the machine coloured them as the TUI does (`code-colour.js`).
    const piece = { key: `${body.from}`, from: body.from, words: body.words, spans: body.spans }
    if (where === 'first') {
      held.before = body.before
      if (body.words !== '') held.pieces = [piece, ...held.pieces]
      return
    }
    if (held.pieces.length === 0) held.before = body.before
    held.next = body.next
    if (body.words !== '') held.pieces = [...held.pieces, piece]
  }

  return {
    held: () => held,
    /** `{ tree, kind, asked, end }`, where it is not the one open already. */
    open(one) {
      const is = `${machineOf(ctx)} ${one.kind}${treePath(one.tree, one.kind, one.asked)}`
      if (is === key) return
      of = one
      key = is
      start(false)
    },
    close() {
      turn += 1
      of = null
      key = ''
      held = noPieces()
    },
    again: () => {
      if (of !== null) start(false)
    },
    /** The piece after what is here. */
    more() {
      if (of === null || held.reading || held.next === null) return
      void ask({ from: held.next }, (body) => put(body, 'last'))
    },
    /** The piece before it. */
    earlier() {
      if (of === null || held.reading || held.before === null) return
      void ask({ end: held.before }, (body) => put(body, 'first'))
    },
    /** What was written since, of one that is still being written. */
    follow() {
      if (of === null || held.reading || !held.going || held.next !== null) return
      void ask({ from: held.bytes ?? 0 }, (body) => put(body, 'last'))
    },
    retry() {
      if (of === null) return
      if (held.pieces.length === 0) start(held.moved)
      else this.more()
    },
  }
}

// ── a diff's own rows ───────────────────────────────────────────────────────

/** Where the reading of a diff is, before its first line. */
export const freshDiff = () => ({ old: null, now: null })

/**
 * The rows of one piece of a diff: `{ kind, old, now, words }`. `at` carries the
 * line numbers from one piece to the next. Where a key was taken out together
 * with its sign nobody can count on from there, and no number is said.
 */
export function diffRows(words, at, spans = null) {
  const lines = words.split('\n')
  if (lines.at(-1) === '') lines.pop()
  const rows = []
  for (const [n, line] of lines.entries()) {
    // A line's colours count from after git's mark, as the words drawn do.
    const coloured = spans?.[n]?.length > 0 ? { spans: spans[n] } : {}
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/.exec(line)
    if (hunk !== null) {
      at.old = Number(hunk[1])
      at.now = Number(hunk[2])
      at.in = true
      rows.push({ kind: 'at', old: null, now: null, words: hunk[3], line: at.now })
      continue
    }
    if (at.in !== true) {
      const said = headSaid(line)
      if (said !== null) rows.push({ kind: 'note', old: null, now: null, words: said })
      continue
    }
    const sign = line[0]
    const said = line.slice(1)
    if (sign === '+')
      rows.push({ kind: 'add', old: null, now: step(at, 'now'), words: said, ...coloured })
    else if (sign === '-')
      rows.push({ kind: 'del', old: step(at, 'old'), now: null, words: said, ...coloured })
    else if (sign === ' ' || line === '')
      rows.push({
        kind: 'same',
        old: step(at, 'old'),
        now: step(at, 'now'),
        words: said,
        ...coloured,
      })
    else if (sign === '\\') rows.push({ kind: 'note', old: null, now: null, words: said.trim() })
    else {
      at.old = null
      at.now = null
      rows.push({ kind: 'same', old: null, now: null, words: line })
    }
  }
  return rows
}

function step(at, side) {
  if (at[side] === null) return null
  at[side] += 1
  return at[side] - 1
}

/** A diff's rows side by side: `{ old, now }`, or `{ whole }` across both. */
export function splitRows(rows) {
  const out = []
  let gone = []
  let come = []
  const flush = () => {
    for (let n = 0; n < Math.max(gone.length, come.length); n++)
      out.push({ old: gone[n] ?? null, now: come[n] ?? null })
    gone = []
    come = []
  }
  for (const row of rows) {
    if (row.kind === 'del') {
      if (come.length > 0) flush()
      gone.push(row)
    } else if (row.kind === 'add') come.push(row)
    else {
      flush()
      out.push(row.kind === 'same' ? { old: row, now: row } : { whole: row })
    }
  }
  flush()
  return out
}

/** What a diff says above its first lines that its row does not already: how it is stored. */
function headSaid(line) {
  if (line.startsWith('Binary files')) return 'It is not text, so git shows no lines of it.'
  const mode = /^(old|new) mode (\d+)$/.exec(line)
  if (mode !== null) return `${mode[1] === 'old' ? 'Its mode was' : 'Its mode is now'} ${mode[2]}.`
  if (/^similarity index 100%$/.test(line)) return 'Renamed, with nothing changed in it.'
  return null
}

// ── words ───────────────────────────────────────────────────────────────────

const WHAT = {
  added: 'new',
  new: 'new, not added',
  removed: 'removed',
  renamed: 'renamed',
  conflict: 'conflict',
  changed: '',
}
/** The tag on a file's row. */
export const tagSaid = (file) => WHAT[file.what] ?? file.what

/** A count of lines as a row says it, or nothing where nobody counted. */
export const linesSaid = (n, sign) => (n === null ? '' : `${sign}${n}`)

/** What changed, in a line. */
export function changesSaid(page) {
  const { tree, all, added, removed } = page
  if (all === 0) return 'Nothing changed'
  const since = tree?.base ? ` since ${tree.base}` : tree === null ? '' : ', not committed'
  return `${many(all, 'file')} changed${since}, ${many(added, 'line')} added, ${removed} removed`
}

/** A commit's own line: whose, when, how much. */
export function commitSaid(one, now) {
  const at = Date.parse(one.at)
  return joined([
    one.task === '' ? 'Nobody says it is theirs' : one.task,
    Number.isNaN(at) ? '' : momentSaid(one.at, now),
    one.files === null ? '' : many(one.files, 'file'),
  ])
}

export const shortSha = (sha) => sha.slice(0, 8)

/** How long something took. */
export function tookSaid(seconds) {
  if (seconds === null) return ''
  if (seconds < 90) return `${Math.round(seconds)} s`
  return `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`
}

/** The mark of one check, by its state: green only where it passed. */
export function checkGroup(state) {
  if (state === 'passed') return 'pass'
  if (state === 'running') return 'work'
  return state === 'failed' || state === 'timed out' ? 'fail' : 'idle'
}

/** How a tree's checks stand: `{ word, said, group }`. Unknown is never green. */
export function standSaid(page) {
  if (page.why !== null) return { word: 'Not known', said: whySaid(page.why), group: 'idle' }
  const { running, state, checks } = page
  if (running !== null) {
    return {
      word: 'Running now',
      said: `${running.done} of ${running.total} done, asked for by ${running.by}.`,
      group: 'work',
    }
  }
  const red = checks.filter((one) => checkGroup(one.state) === 'fail' && one.required)
  if (state === 'fail') {
    const said = red.length === 0 ? '' : `${red.map((one) => one.title).join(', ')}.`
    return { word: 'Red', said, group: 'fail' }
  }
  if (state === 'pass') return { word: 'Green', said: `${passedSaid(checks)}.`, group: 'pass' }
  if (checks.length === 0) {
    return { word: 'Not known', said: 'Tade found no checks to run here.', group: 'idle' }
  }
  const none = checks.every((one) => one.state === 'not run')
  const why = none ? 'Nobody has run them, so Tade does not know' : 'Not all of them have an answer'
  const left = page.pending === '' ? '' : `: ${page.pending}`
  return { word: 'Not known', said: `${why}${left}.`, group: 'idle' }
}

function passedSaid(checks) {
  const asked = checks.filter((one) => one.required && one.skip === '')
  return asked.length === 1
    ? 'The one that is required passed'
    : `All ${asked.length} required passed`
}

/** One check's line: what it answered, when, for whom and where. */
export function checkSaid(one, now) {
  const when = one.state === 'running' ? one.since : one.at
  const word = {
    passed: 'Passed',
    failed: 'Failed',
    running: 'Running',
    queued: 'Waits its turn',
    'not run': 'Not run',
  }[one.state]
  return joined([
    word ?? capital(one.state),
    when === '' ? '' : momentSaid(when, now),
    one.seconds === null ? '' : `took ${tookSaid(one.seconds)}`,
    one.by === '' ? '' : `asked for by ${one.by}`,
    one.commit === '' ? '' : one.carried ? 'the same files as now' : `at ${shortSha(one.commit)}`,
    one.required ? '' : 'not required',
  ])
}

/** What was overruled, in a sentence. */
export function overruledSaid(one, now) {
  if (one === null) return ''
  const what = one.until === '' ? 'the next push' : `pushes until ${momentSaid(one.until, now)}`
  const who = one.by === '' ? 'Somebody' : `${one.by[0].toUpperCase()}${one.by.slice(1)}`
  return `${who} let ${what} through anyway: ${one.reason.replace(/[.\s]+$/, '')}. The check is still red.`
}

/** A review's mark. */
export function reviewGroup(one) {
  if (one.state === 'merged') return 'done'
  if (one.state === 'closed') return 'off'
  if (one.checks === 'failed' || one.conflicts) return 'fail'
  return one.waitingOnYou ? 'need' : 'review'
}

/** The review a tree is out for: its task's, or the branch it is on. */
export function reviewFor(page, tree, branch) {
  if (page === null || page.why !== null) return null
  const open = page.reviews.filter((one) => one.state === 'open' || one.state === 'draft')
  const mine = tree.of === '' ? undefined : open.find((one) => one.task === tree.of)
  if (mine !== undefined) return mine
  if (branch === '') return null
  return open.find((one) => one.branch === branch) ?? null
}

/**
 * How the checks stand here: `{ side, said, names }`.
 * `side` is `red` where anything required failed, and `green` only where all of
 * it is known to have passed. `page` is null where nothing could be read.
 */
function hereSaid(page) {
  if (page === null || page.why !== null) return { side: '', said: 'not known here', names: [] }
  const names = page.checks
    .filter((one) => one.required && checkGroup(one.state) === 'fail')
    .map((one) => one.title)
  if (page.state === 'fail' || names.length > 0) {
    return { side: 'red', said: 'red here', names }
  }
  if (page.running !== null) return { side: '', said: 'still running here', names }
  if (page.state === 'pass') return { side: 'green', said: 'green here', names }
  const none = page.checks.every((one) => one.state === 'not run')
  return { side: '', said: `${none ? 'not run' : 'not all run'} here`, names }
}

/** The same at the forge, by the name a person knows it by. */
function thereSaid(review) {
  const host = review.url === '' ? '' : new URL(review.url).host
  const at = host === '' ? 'where the review is' : `on ${host === 'github.com' ? 'GitHub' : host}`
  const said = { passed: 'green', failed: 'red', running: 'still running' }[review.checks]
  return `${said ?? 'not known'} ${at}`
}

/**
 * What a merge band says. `kind` is `no` where it cannot be merged, `red` where
 * the forge would take it and a required check is red where the work is, and
 * `ready`. Both sides are named wherever they do not both say green.
 */
export function readySaid(page, may, checks) {
  const { review } = page
  if (review === null) return { kind: 'no', word: '', said: '' }
  if (review.state === 'merged') return { kind: 'no', word: '', said: 'It is merged.' }
  const here = hereSaid(checks)
  const there = thereSaid(review)
  const both = `The checks are ${there} and ${here.said}.`
  // Not ready because checks are red, here or at the forge: the band is red when its words are.
  const red = here.side === 'red' || review.checks === 'failed'
  const no = (said) => ({ kind: 'no', word: 'Not ready to merge', said, ...(red && { red }) })
  if (page.unmerged !== '') {
    const differ = here.side === 'red' || (here.side === 'green' && review.checks === 'failed')
    return no(differ ? `${page.unmerged} ${both}` : page.unmerged)
  }
  if (may.kind !== 'yes') return no(may.why === '' ? 'You cannot merge it here.' : whySaid(may.why))
  if (here.side === 'red') {
    const said = here.names.length === 0 ? '' : `Failed here: ${here.names.join(', ')}.`
    return { kind: 'red', word: capital(`${here.said}, ${there}`), said }
  }
  const said = here.side === 'green' ? review.title : both
  return { kind: 'ready', word: 'Ready to merge', said }
}

/** What its agent said about a finding, or that it has not. */
export function answerSaid(one) {
  if (one.account === null) return 'Its agent has not answered.'
  const did = one.account.did === 'fixed' ? 'it fixed it' : 'it is not real'
  return `Its agent says ${did}: ${one.account.said}`
}

/** Which way a finding was judged, or the empty string where nobody has. */
export function verdictSaid(one, now) {
  if (one.verdict === null) return ''
  const was = one.verdict.was === 'confirmed' ? 'it is real' : 'it was a false alarm'
  return `Judged ${momentSaid(one.verdict.at, now)}: ${was}.`
}

/** Where and when a finding was raised, and whether the newest reading still raises it. */
export function raisedSaid(one, now, ofProject) {
  return joined([
    one.file,
    one.at === '' ? '' : momentSaid(one.at, now),
    ofProject ? one.task : '',
    one.stands ? '' : 'no longer raised',
  ])
}

/**
 * What was read of a change, a line each. Nothing read, part read and could not
 * look are never "nothing found", and each says so.
 */
export function readingSaid(page, tree, now) {
  if (page.why !== null) return [whySaid(page.why)]
  const { read, part, all, trouble } = page
  const stop = (said) => said.replace(/[.\s]+$/, '')
  if (page.judge === 'none' && trouble === '') {
    return ['Nothing on that machine reads changes automatically.']
  }
  const lines = trouble === '' ? [] : [`It could not look: ${stop(trouble)}.`]
  if (tree.of === '') {
    if (all === 0 && trouble === '') lines.push('It raised nothing in what it has read.')
    return lines
  }
  if (read === null) {
    if (trouble === '') lines.push('It has not read this change.')
    return lines
  }
  const when = read.at === '' ? '' : `, ${momentSaid(read.at, now)}`
  lines.push(`It read ${many(read.files, 'file')}${when}.`)
  if (part !== '') lines.push(`It read only part of it: ${stop(part)}.`)
  if (read.moved) lines.push('It has not read the newest work.')
  if (all === 0) {
    const whole = part === '' && !read.moved && trouble === ''
    lines.push(whole ? 'It raised nothing.' : 'It raised nothing in what it read.')
  }
  return lines
}

/** A folder's path in pieces, each with the folder it opens. */
export function crumbsOf(path) {
  const parts = path.split('/').filter((one) => one !== '')
  return parts.map((name, at) => ({
    name,
    at: `${parts.slice(0, at + 1).join('/')}${at === parts.length - 1 && !path.endsWith('/') ? '' : '/'}`,
  }))
}

/** The files an answer opens by itself: the first few, while they are short. */
export function opensFirst(files, most = 300) {
  const open = new Set()
  let lines = 0
  for (const file of files.slice(0, 6)) {
    lines += (file.added ?? 80) + (file.removed ?? 0)
    if (lines > most && open.size > 0) break
    if (lines > most * 2) break
    open.add(file.path)
  }
  return open
}
