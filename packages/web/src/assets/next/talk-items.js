// The conversation as what is drawn, one item under another: what you said, an
// answer, a run of tool calls, what Tade told the orchestrator, and what has
// not been sent yet. Pure: lines in, items out (`test/desk-talk.test.ts`).

import { toolNamed } from '../glyphs.js'

/** A run of calls longer than this is one line that opens onto all of them. */
export const RUN_FOLDS = 3

/**
 * The items, oldest first. `waiting` is what was typed here and is not in the
 * conversation yet (`outbox.js`), and `gap` the line something unread is before.
 */
export function itemsOf(lines, waiting = [], gap = null) {
  const items = []
  for (const line of lines) {
    if (line.id === gap) items.push({ key: 'gap', kind: 'gap', loose: true })
    if (line.kind !== 'tool') {
      const kind = KINDS[line.kind] ?? 'note'
      if (kind === 'answer' && line.text === null && line.streaming !== true) continue
      items.push({ key: line.id, kind, line })
      continue
    }
    const last = items.at(-1)
    if (last?.kind === 'calls') last.calls.push(line)
    // Named by its first call, so a run that grows stays the one that was opened.
    else items.push({ key: `c${line.id}`, kind: 'calls', calls: [line] })
  }
  for (const one of waiting) items.push({ key: `w${one.key}`, kind: 'waiting', waiting: one })
  // A day is said once, over the first thing said in it.
  let day = null
  for (const item of items) {
    const at = item.line?.at ?? item.calls?.[0].at
    if (at === undefined) continue
    const now = dayOf(at)
    item.day = now === day ? null : now
    day = now
  }
  return items
}

const KINDS = {
  asked: 'you',
  reply: 'answer',
  own: 'answer',
  tade: 'note',
  routed: 'note',
  problem: 'problem',
  suggestion: 'offer',
}

/** The day a line was said, on this device's own clock: `2026-10-08`. */
export function dayOf(at) {
  const when = new Date(at)
  if (Number.isNaN(when.getTime())) return null
  return `${when.getFullYear()}-${two(when.getMonth() + 1)}-${two(when.getDate())}`
}
const two = (n) => String(n).padStart(2, '0')

/** A day in words, against now: `Today`, `Yesterday`, or its date. */
export function daySaid(day, now) {
  if (day === dayOf(now)) return 'Today'
  if (day === dayOf(now - 86_400_000)) return 'Yesterday'
  const [year, month, date] = day.split('-').map(Number)
  const same = year === new Date(now).getFullYear()
  // In the page's own words, as every other one on it is: no two browsers' agree.
  const weekday = WEEKDAYS[new Date(year, month - 1, date).getDay()]
  return `${weekday} ${date} ${MONTHS[month - 1]}${same ? '' : ` ${year}`}`
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = [
  ...['January', 'February', 'March', 'April', 'May', 'June'],
  ...['July', 'August', 'September', 'October', 'November', 'December'],
]

/** What a run of calls shows closed: all of a short one, or only what is still going. */
export function runOf(calls) {
  if (calls.length <= RUN_FOLDS) return { folded: [], shown: calls }
  const going = calls.filter((one) => one.outcome === 'running')
  return { folded: calls.filter((one) => one.outcome !== 'running'), shown: going }
}

/** A folded run in words: how many, and the ones that failed. */
export function runSaid(calls) {
  const failed = calls.filter((one) => one.outcome === 'failed').length
  const said = calls.length === 1 ? '1 step' : `${calls.length} steps`
  return failed === 0 ? said : `${said}, ${failed} failed`
}

/**
 * A call in plain words: what it did, or is doing. What it was handed is beside
 * it, whole. A tool nothing is known of is named: `Used deps check`.
 */
export function callSaid(tool, outcome) {
  const name = toolNamed(tool)
  const going = outcome === 'running'
  for (const [shape, did, doing] of SAID) if (shape.test(name)) return going ? doing : did
  return `${going ? 'Using' : 'Used'} ${name}`
}

const SAID = [
  [/^(read|view|cat|open)\b/i, 'Read', 'Reading'],
  [/^(write|create file)\b/i, 'Wrote', 'Writing'],
  [/^(edit|multi ?edit|apply ?patch|str replace)/i, 'Edited', 'Editing'],
  [/^(bash|shell|exec|run command|command|terminal run)\b/i, 'Ran', 'Running'],
  [/^web ?search/i, 'Searched the web', 'Searching the web'],
  [/^web ?fetch|^fetch\b/i, 'Read a page', 'Reading a page'],
  [/^(grep|glob|search|find|ls|list)\b/i, 'Searched', 'Searching'],
  [/^task create\b|^run start\b|^start\b/i, 'Started work', 'Starting work'],
  [/^steer\b/i, 'Told an agent', 'Telling an agent'],
  [/^plan\b/i, 'Planned', 'Planning'],
  [/^proposal decide\b/i, 'Decided a proposal', 'Deciding a proposal'],
  [/^(status|logs|summary|spend)\b/i, 'Looked at the work', 'Looking at the work'],
  [/^(note|memory remember|remember)\b/i, 'Wrote a note', 'Writing a note'],
  [/^approve\b/i, 'Allowed a command', 'Allowing a command'],
  [/^deny\b/i, 'Denied a command', 'Denying a command'],
  [/^(checks run|check)\b/i, 'Ran the checks', 'Running the checks'],
  [/^agent\b|^task\b/i, 'Started an agent', 'Starting an agent'],
]

/** What a call was handed, in a line: every part of it, whole, with its quotes off. */
export function briefSaid(brief) {
  if (typeof brief !== 'string') return ''
  return brief
    .split(' · ')
    .map((part) => part.replace(/^"|"$/g, '').trim())
    .filter((part) => part !== '')
    .join(' · ')
}

/** Who said a line, where it was not typed on this device; empty where it was. */
export function fromSaid(line, device) {
  const there = typeof line.there === 'string' && line.there !== '' ? line.there : null
  const from = line.from ?? ''
  if (from === 'you') return there === null ? 'At the machine' : `At ${there}`
  if (from === '' || from === device || from === `device ${device}`)
    return there === null ? '' : `On ${there}`
  // The name the person gave it, where this machine knows which device it was.
  const name = line.device ?? 'another device'
  return there === null ? `From ${name}` : `From ${name}, on ${there}`
}

/**
 * The agents an answer names, as rows of the list: by `project/name`, or by a
 * name with a hyphen in it, which no ordinary word is. In the order first named.
 */
export function refsIn(words, rows) {
  if (words === '') return []
  const found = []
  for (const row of rows) {
    if (row.kind !== 'task' && row.kind !== 'queue') continue
    let at = whole(words, row.id)
    if (at === -1 && row.name.includes('-')) at = whole(words, row.name)
    if (at !== -1) found.push({ at, row })
  }
  return found.sort((a, b) => a.at - b.at).map((one) => one.row)
}

/** Where a name is said as itself, and not as a piece of a longer one. */
function whole(words, name) {
  let at = words.indexOf(name)
  while (at !== -1) {
    const before = words[at - 1]
    const after = words[at + name.length]
    const dot = after === '.' && /[\w-]/.test(words[at + name.length + 1] ?? '')
    if (!isName(before) && !isName(after) && !dot) return at
    at = words.indexOf(name, at + 1)
  }
  return -1
}
const isName = (char) => char !== undefined && /[\w/-]/.test(char)

/** Every line whose words have these in them, newest first: what Find looks through. */
export function wordsOf(line) {
  if (line.kind === 'tool')
    return `${callSaid(line.tool, line.outcome)} ${briefSaid(line.call?.brief)}`
  return line.text?.words ?? ''
}
