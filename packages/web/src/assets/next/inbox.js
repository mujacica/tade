// The Inbox: what waits on the person, and nothing else, in the order it is
// answered — what an agent asks, documents to decide, proposals and requests,
// red checks on live work, agents that failed or went quiet — and only that,
// as the window's DECISIONS: what Tade decides first and what was answered are
// folded at the foot, quiet. Working, idle and queued work is drawn in each
// project and on the machine's screen, never here, where it would bury what
// needs you.
//
// **Rows never move under a finger.** Within a group a row keeps the place it
// was first drawn in (`seenIn`): what was there at the first paint is oldest
// first, and anything that arrives later goes at the foot of its group and is
// counted as new, rather than pushing what is under the thumb down a row.
//
// Pure: rows in, sections out (`test/desk-inbox.test.ts`). The rows are
// `folds.js`'s, and so is every answer about what state work is in.

import { byText } from '../store.js'
import { kindWord } from './docs.js'
import { docIdOf, inFilter } from './place.js'
import { isPage, laneAsked } from './words.js'

/** The groups, in the order they are answered: core's `WAITING_GROUPS`. Only `tade` is not counted. */
export const INBOX = [
  // The spike's word for it (16 Dec): what waits on you, of every kind, first.
  { key: 'asks', word: 'Needs you', open: true },
  { key: 'decide', word: 'Documents to decide', open: true },
  { key: 'proposed', word: 'Proposals and requests', open: true },
  { key: 'red', word: 'Red checks', open: true },
  { key: 'stuck', word: 'Failed or stuck', open: true },
  // What the orchestrator decides first (`waitingItems`' owner): shown, never counted.
  { key: 'tade', word: 'With Tade', open: false },
  // What you left for later, quiet until it comes back by itself.
  { key: 'later', word: 'Later', open: false },
]

/** The groups that are not waiting on the person: drawn, and never in a count. */
const UNCOUNTED = new Set(['tade', 'later'])

/** How an item is left for later, in order: core's `LATER_CHOICES` and `LATER_WORDS`. */
export const LATER_CHOICES = [
  { when: 'hour', word: 'In an hour' },
  { when: 'morning', word: 'Tomorrow 9:00' },
  { when: 'monday', word: 'Monday 9:00' },
  { when: 'changes', word: 'Until it changes' },
]

/**
 * When something left for later comes back, in the fewest words — the
 * window's `laterWhen`: `in 40m`, `at 18:00`, `tomorrow 9:00`, `Mon 9:00`, or
 * `when it changes`.
 */
export function laterWhen(until, now) {
  if (until === null) return 'when it changes'
  const minutes = Math.max(1, Math.round((until - now) / 60_000))
  if (minutes < 60) return `in ${minutes}m`
  const at = new Date(until)
  const time = `${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}`
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  const days = Math.floor((until - day.getTime()) / 86_400_000)
  if (days <= 1) return days === 0 ? `at ${time}` : `tomorrow ${time}`
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][at.getDay()]} ${time}`
}

/**
 * An item's `was` for the `later` verb: its rev folded short (FNV-1a), as the
 * machine folds it (`@tade/web`'s `itemRev`).
 */
export function itemRev(rev) {
  let hash = 0x811c9dc5
  for (let i = 0; i < rev.length; i++) hash = Math.imul(hash ^ rev.charCodeAt(i), 0x01000193)
  return `i${(hash >>> 0).toString(36)}`
}

/** How one agent's leftovers are keyed in the fold (`LEFTOVERS_KEY`): `leftovers:<task>`. */
export const LEFTOVERS_KEY = 'leftovers:'

/** Whether a row is one agent's leftovers, answered Start each or Leave all. */
export const isLeftovers = (row) => row.waiting?.key?.startsWith(LEFTOVERS_KEY) === true

/** Whether a row is an agent that failed or stopped, asking nothing: core's `dismissable`. */
export const isDismissable = (row) =>
  (row.waiting?.kind === 'stuck'
    ? row.waiting.key?.startsWith('stuck:') === true
    : row.waiting?.kind === 'blocked' &&
      !/^(?:wants approval|wants permission|asks you)\b/.test(row.waiting.rev)) &&
  !row.waiting.asked &&
  row.waiting.owner !== 'orchestrator'

/** How a reminder that came due is keyed in the fold (core's `REMINDER_KEY`): `reminder:<to-do>`. */
export const REMINDER_KEY = 'reminder:'

/** How long a row that came after the first paint is drawn as new. */
export const NEW_MS = 120_000

/** Live work whose checks went red is the person's to look at. */
const LIVE = new Set(['work', 'idle', 'review'])

/** The group a row goes in, or null where it is not the Inbox's at all. */
export function inboxGroupOf(row) {
  // The machine's fold says (`foldedRows`): what waits, and nothing else.
  if (row.folded !== undefined) return row.folded
  if (row.kind === 'doc') return 'decide'
  if (row.kind === 'ask' || row.kind === 'review') return 'proposed'
  // Another machine's agent (`thereRows`): what asks, and what failed, as its tile counts.
  if (row.kind === 'there') return row.group === 'need' ? 'asks' : 'stuck'
  if (row.kind !== 'task') return null
  if (row.group === 'need') return 'asks'
  if (row.group === 'fail') return 'stuck'
  if (row.group === 'work' && row.task?.stalled === true) return 'stuck'
  if (LIVE.has(row.group) && row.task?.checks?.state === 'fail') return 'red'
  return null
}

/**
 * The machine's fold laid over the page's rows (`snapshot.inbox`, core's
 * `waitingItems`): each task and document row takes the group the fold put it
 * in, or none, and each question put with `tade_ask` is a row of its own — so
 * the Inbox, this machine's tile and the window's DECISIONS are one list. A
 * request from outside is grouped by the page as before. Null `inbox` is an
 * older Tade, and the rows are as they were.
 */
export function foldedRows(rows, inbox, keyOf) {
  if (inbox === null || inbox === undefined) return rows
  const byTask = new Map()
  const byDoc = new Map()
  for (const one of inbox.waiting) {
    if (one.kind === 'document') {
      if (one.task !== null && one.doc !== null) byDoc.set(docIdOf(one.task, one.doc), one)
    } else if (
      one.kind !== 'asked' &&
      one.kind !== 'guest' &&
      one.task !== null &&
      !byTask.has(one.task)
    ) {
      byTask.set(one.task, one)
    }
  }
  const out = rows.map((row) => {
    // A review that waits on you and is no task's (`review-rows.js`) is the
    // page's own read of the forge, never an item of the machine's fold: the
    // window lists it under REVIEWS and on its strip, never in DECISIONS, so it
    // is in no group here either (`folded: null`) and stays on a project's
    // overview and its Reviews screen. One list, the fold's, on both.
    if (row.kind === 'review') return { ...row, folded: null, waiting: null }
    if (row.kind === 'ask') return row
    const one = row.kind === 'doc' ? byDoc.get(row.id) : byTask.get(row.id)
    const folded = { ...row, folded: one?.group ?? null, waiting: one ?? null }
    // A document somebody asked a question about is one item: the question
    // is its title, and the document is what it is about (`askedOf`).
    if (row.kind === 'doc' && one?.group === 'asks') {
      const asked = titleOf(questionIn(one))
      const on = row.doc === undefined ? row.what : docSaid(folded, row.doc).name
      if (asked !== '') return { ...folded, name: asked, what: on }
    }
    // Proposed work is decided where it waits, Start or Leave, as the window's Inbox decides it.
    return folded
  })

  // And a reader's comments on something shared, answered on its card (`inbox-press.js`).
  for (const one of inbox.waiting) {
    // A reminder that came due: it opens its to-do, and is ticked off from here.
    if (one.key.startsWith(REMINDER_KEY)) {
      const about = { view: 'todos', at: one.project ? `p:${one.project}` : '', task: null }
      out.push({
        kind: 'reminder',
        key: keyOf(one.key),
        id: null,
        project: one.project,
        name: titleOf(one.says?.words ?? '') || 'A reminder',
        from: one.from,
        group: 'need',
        task: null,
        queued: null,
        at: one.since,
        what: 'reminder',
        tree: { ...about, item: one.key.slice(REMINDER_KEY.length) },
        folded: one.group,
        waiting: one,
      })
      continue
    }
    if (one.kind !== 'asked' && one.kind !== 'guest') continue
    const id = one.task
    const agent = id === null ? '' : id.slice(id.indexOf('/') + 1)
    // Its title is what it asks; under it, the agent that asked, where one
    // did — never "Tade" twice for a question Tade put.
    out.push({
      kind: one.kind,
      key: keyOf(one.key),
      id,
      project: one.project,
      name: titleOf(questionIn(one)) || agent || 'Tade asks',
      // Which orchestrator asked, where there are several: the answer goes to it.
      from: one.from,
      group: 'need',
      task: null,
      queued: null,
      at: one.since,
      // With the document it is about, by its title, where there is one.
      what: [
        agent || (one.from ? `${one.from} asks` : ''),
        one.about ? docSaid({ waiting: one }, one.about).name : '',
      ]
        .filter(Boolean)
        .join(' · '),
      folded: one.group,
      waiting: one,
    })
  }
  return out
}

/** The question alone, as the machine divided its words (`Waiting.asks`), else all of them. */
export const questionIn = (waiting) => (waiting?.asks ?? waiting?.says)?.words ?? ''

/** What a row's title says of what it asks: one line, its whitespace folded. */
export const titleOf = (words) => (words ?? '').replace(/\s+/g, ' ').trim()

/**
 * What waits on the person at every other place on the rail, as Inbox rows:
 * each agent there that asks or failed — beside its questions, which this
 * machine's fold carries — so a tile (`inboxThere`) and the Inbox agree. Each wears its
 * machine (`machine`, `mono`) and carries the place and the agent as that
 * place said them (`there`), which is all a press there needs (`thereActs`).
 * `places` is the rail's; this machine's own are the page's other rows.
 */
export function thereRows(places, keyOf, monoOf) {
  const out = []
  for (const place of places) {
    if (place.id === 'here') continue
    for (const project of place.projects)
      for (const agent of project.agents) {
        if (agent.mark !== 'needs-you' && agent.mark !== 'failed') continue
        // One that asked a question is that question, in this machine's fold (`forAway`).
        if (place.asked?.some((one) => one.task === agent.task)) continue
        const at = agent.movedAt === null ? Number.NaN : Date.parse(agent.movedAt)
        out.push({
          kind: 'there',
          // A place id has no `:` (`PLACE_ID`), so two machines' same task are two items.
          key: keyOf(`there:${place.id}:${agent.task}`),
          id: null,
          project: project.name,
          name: agent.title ?? agent.task.slice(agent.task.indexOf('/') + 1),
          group: agent.mark === 'needs-you' ? 'need' : 'fail',
          task: null,
          queued: null,
          at: Number.isNaN(at) ? null : at,
          what: agent.reason,
          machine: place.name,
          mono: monoOf(place.name),
          there: { place, agent },
        })
      }
  }
  return out
}

/** Who answered, in the Inbox's words: core's `answeredWho`, the window's. */
export function answeredWho(one) {
  if (one.by === 'person') return one.device !== null ? 'a device' : 'you'
  if (one.by === 'orchestrator') return one.said ? 'you, through Tade' : 'Tade'
  if (one.by === 'agent') return 'its agent'
  if (one.by === 'rule') return 'a rule'
  return one.mine === false ? '—' : 'you'
}

/** The day an answer falls in against `now`, by the page's own calendar: core's `answeredDay`. */
export function answeredDayOf(at, now) {
  const today = new Date(now)
  today.setHours(0, 0, 0, 0)
  if (at >= today.getTime()) return 'today'
  const back = (days) => {
    const one = new Date(today)
    one.setDate(one.getDate() - days)
    return one.getTime()
  }
  if (at >= back(1)) return 'yesterday'
  return at >= back(6) ? 'week' : null
}

/** The headings Answered is grouped under, in order. */
export const ANSWERED_DAYS = [
  { key: 'today', word: 'Today' },
  { key: 'yesterday', word: 'Yesterday' },
  { key: 'week', word: 'This week' },
]

/**
 * What was answered and by whom, newest first, as rows of the Inbox's last
 * sections (`snapshot.inbox.answered`): drawn as finished, and never pressed.
 * Each carries `mine` — the person's, or Tade's own decision — and `day`.
 */
export function answeredRows(inbox, keyOf, now = Date.now()) {
  if (inbox === null || inbox === undefined) return []
  return inbox.answered.map((one) => {
    const answer = one.answer?.words ?? ''
    const by = answeredWho({ ...one, said: one.said?.words ?? '' })
    return {
      kind: 'answered',
      key: keyOf(`${one.key}\u001f${one.at}`),
      id: one.task,
      project: one.task === null ? '' : one.task.slice(0, one.task.indexOf('/')),
      name: one.task === null ? (one.from ?? 'Tade') : one.task.slice(one.task.indexOf('/') + 1),
      group: 'done',
      task: null,
      queued: null,
      at: one.at,
      what: answer ? `${answer} · ${by}` : `answered by ${by}`,
      followed: followedSaid(one.followed),
      mine: one.mine !== false,
      day: answeredDayOf(one.at, now) ?? 'week',
    }
  })
}

/**
 * What followed an answer, in one line under it — `→ told its agent · queued
 * next (waits)` — or `◌ nothing done yet`, or '' where nothing was to follow.
 */
export function followedSaid(followed) {
  if (followed === undefined || followed === null) return ''
  if (followed.lines.length > 0) return `→ ${followed.lines.join(' · ')}`
  return followed.nothingYet ? '◌ nothing done yet' : ''
}

/**
 * Answered as sections at the Inbox's foot, folded: the person's own by day —
 * Today, Yesterday, This week — then what Tade decided by itself as one
 * section. What the machine did not carry is read on at the section's foot
 * (`paged`: which kind, the person's or Tade's, `/api/inbox/answered`), never
 * said as a number nobody can open: every answer can be read here.
 */
export function answeredSections(done, left = null) {
  const out = []
  const mine = done.filter((one) => one.mine !== false)
  for (const day of ANSWERED_DAYS) {
    const rows = mine.filter((one) => one.day === day.key)
    if (rows.length === 0) continue
    out.push({
      key: `answered:${day.key}`,
      word: `Answered · ${day.word}`,
      open: false,
      rows,
      fresh: 0,
    })
  }
  // The person's own past the bound are the oldest: read on under the last of their days.
  if (left?.mine && out.length) Object.assign(out.at(-1), { paged: 'mine', left: left.mine })
  const tade = done.filter((one) => one.mine === false)
  const more = left?.tade ?? 0
  if (tade.length + more > 0) {
    out.push({
      key: 'answered:tade',
      word: 'Tade decided',
      open: false,
      rows: tade,
      fresh: 0,
      paged: more && 'tade',
      left: more,
    })
  }
  return out
}

/** What a row is known by in the order: a row moving group arrives in the new one. */
const seenKey = (group, row) => `${group}\u001f${row.key}`

const oldestFirst = (a, b) => (a.at ?? Infinity) - (b.at ?? Infinity) || byText(a.key, b.key)

/**
 * Write down where each row is first drawn: `seen` is the page's own map, kept
 * across paints. The first time, everything is old; after it, a row is new.
 */
export function seenIn(seen, rows, now) {
  const first = seen.size === 0
  const fresh = []
  for (const row of rows) {
    const group = inboxGroupOf(row)
    if (group === null) continue
    const key = seenKey(group, row)
    if (!seen.has(key)) fresh.push({ key, row })
  }
  fresh.sort((a, b) => oldestFirst(a.row, b.row))
  for (const one of fresh) seen.set(one.key, { n: seen.size, at: first ? null : now })
  return seen
}

/**
 * The Inbox's sections inside the filter: each group with its rows in the order
 * they were first drawn, `fresh` how many of them are new. By project, each
 * project is a section with its rows in the same order, what is with Tade last.
 */
export function inboxOf(rows, place, seen, now, answered = [], left = null) {
  const held = []
  for (const row of rows) {
    if (!inFilter(place, row)) continue
    const group = inboxGroupOf(row)
    if (group === null) continue
    const was = seen.get(seenKey(group, row))
    const fresh = was?.at !== null && was?.at !== undefined && now - was.at < NEW_MS
    held.push({ ...row, inbox: group, n: was?.n ?? Number.MAX_SAFE_INTEGER, fresh })
  }
  held.sort((a, b) => a.n - b.n || byText(a.key, b.key))
  if (place.byProject) {
    const rank = new Map(INBOX.map((group, at) => [group.key, at]))
    const names = [...new Set(held.map((row) => row.project))].sort(byText)
    return names.map((name) => {
      const mine = held
        .filter((row) => row.project === name)
        .sort((a, b) => rank.get(a.inbox) - rank.get(b.inbox) || a.n - b.n)
      return {
        key: `p:${name}`,
        // Of no project: Tade's, as the window names it (`waitingName`).
        word: name || 'Tade',
        open: true,
        project: true,
        rows: mine.filter((row) => !UNCOUNTED.has(row.inbox)),
        rest: mine.filter((row) => UNCOUNTED.has(row.inbox)),
        fresh: mine.filter((row) => row.fresh && !UNCOUNTED.has(row.inbox)).length,
      }
    })
  }
  const sections = INBOX.map((group) => {
    const mine = held.filter((row) => row.inbox === group.key)
    return {
      key: group.key,
      word: group.word,
      open: group.open,
      rows: mine,
      fresh: UNCOUNTED.has(group.key) ? 0 : mine.filter((row) => row.fresh).length,
    }
  }).filter((section) => section.rows.length > 0)
  // What was answered and by whom, folded at the foot: the trace, never a count.
  const done = answered.filter((one) => inFilter(place, one))
  sections.push(...answeredSections(done, left))
  return sections
}

/** How many rows wait on the person: the badge, the tab's title and the sidebar's count. */
export function needCount(rows, place = null) {
  return rows.filter((row) => {
    const group = inboxGroupOf(row)
    return group !== null && !UNCOUNTED.has(group) && (place === null || inFilter(place, row))
  }).length
}

/**
 * The longest command a row may allow: short enough that the row shows it whole
 * in a few lines at a phone's width. A longer one is a line of its row, cut,
 * and is reviewed where all of it is.
 */
export const ROW_COMMAND = 80

/** The most answers a row offers on itself: more are answered in a sheet. */
export const ROW_CHOICES = 4
/** The longest answer a row offers on itself, in characters. */
export const ROW_CHOICE = 32

/** Answers short and few enough to be the row's own presses, or null. */
const onTheRow = (words) =>
  words.length > 0 &&
  words.length <= ROW_CHOICES &&
  words.every((one) => one.trim() !== '' && one.length <= ROW_CHOICE)
    ? words
    : null

/**
 * A question put with `tade_ask` that waits on the person, on a row of its own
 * or on the item it is about: `{ id, options, recommended, sets }`, or null —
 * `sets` what each option changes when pressed, or null (`tade_ask`'s `sets`).
 */
export function questionOf(row) {
  const one = row.waiting ?? null
  if (one === null || one.asked === null || one.asked === undefined) return null
  // A document with a question on it is answered by the question, which decides it too.
  const joined = row.kind === 'asked' || (row.kind === 'doc' && one.group === 'asks')
  if (!joined && one.options.length === 0) return null
  return {
    id: one.asked,
    options: one.options,
    recommended: one.recommended ?? null,
    sets: one.sets ?? null,
  }
}

/**
 * The press a row offers, by what answers it: `allow` a command the row shows
 * whole, `answer` a question (its box, in its pane), `permission` a yes/no only
 * its lane can take (handed to Tade), `decide` a document, and `open` for the
 * rest, whose answer is reading it. **Answered on the row** (`choices`, each
 * `{ word, typed, main }`): a question put with `tade_ask` (`question`),
 * as the window's DECISIONS answers it — each where its answers are few and
 * short enough to be presses (`ROW_CHOICES`, `ROW_CHOICE`); a question that is
 * not opens its sheet (`ask`).
 */
export function rowPressOf(row) {
  // A file beside the documents, that nobody handed over: opened by its row, and nothing to press.
  if (row.doc?.loose) return null
  const group = row.inbox ?? inboxGroupOf(row)

  // A question put with `tade_ask`: answered here, by its options or in words.
  const question = questionOf(row)
  if (question !== null) {
    // An option that changes settings is pressed where its changes are drawn, never bare on a row.
    const fits = question.sets === null ? onTheRow(question.options) : null
    if (fits === null) return { kind: 'ask', word: 'Answer', question }
    const main = question.recommended ?? 0
    return {
      kind: 'question',
      word: fits[main] ?? fits[0],
      question,
      choices: fits.map((word, at) => ({
        word,
        typed: { id: question.id, picked: at },
        main: at === main,
      })),
    }
  }
  if (row.kind === 'asked') return { kind: 'open', word: 'Answer' }
  if (row.kind === 'reminder') return { kind: 'tick', word: 'Tick it off' }
  // An agent's leftovers: a new agent for each thing it left, or all of them left (`waitingAnswers`).
  if (isLeftovers(row)) return { kind: 'leftovers', word: 'Start each' }
  // Proposed work, the person's or Tade's to decide first: Start or Leave, as DECISIONS has it.
  if (row.waiting?.kind === 'proposal') return { kind: 'propose', word: 'Start' }
  if (group === 'tade') return { kind: 'open', word: 'Look' }
  if (group === 'decide') return { kind: 'decide', word: 'Decide' }
  if (group === 'proposed') return { kind: 'open', word: row.kind === 'review' ? 'Review' : 'Look' }
  if (group === 'stuck') return { kind: 'open', word: 'Look' }
  if (group === 'red') return { kind: 'checks', word: 'Checks' }
  if (group !== 'asks') return null
  const approval = row.task?.approval ?? null
  if (approval !== null) {
    const line = (approval.command?.text ?? '').replace(/\s+/g, ' ').trim()
    return line !== '' && line.length <= ROW_COMMAND
      ? { kind: 'allow', word: 'Allow' }
      : { kind: 'open', word: 'Review' }
  }
  const lane = laneAsked(row.task)
  if (lane !== null && !lane.form) return { kind: 'permission', word: 'Ask Tade', what: lane.what }
  return { kind: 'answer', word: 'Answer' }
}

// ── the card ────────────────────────────────────────────────────────────────
//
// One item in front at a readable width, answered in turn: the design chosen
// for the window's Inbox (`view/decisions.ts`), drawn on the page by
// `inbox-card.js`. What is pure about it is here.

/** What an item is called in the address (`?i=`): its row's key, without the mark keys begin with. */
export const itemIdOf = (row) => (row.key.startsWith('\u001f') ? row.key.slice(1) : row.key)

/** The groups whose items are the person's to answer in turn: every counted one. */
const ANSWERED_IN_TURN = new Set(INBOX.map((one) => one.key).filter((key) => !UNCOUNTED.has(key)))

/**
 * The items the card steps through, in the order the Inbox draws them: what
 * waits on the person, and never what Tade decides first or what merely runs.
 * `skip` is what was answered here and is still on its way out.
 */
export function cardQueue(sections, skip = new Set()) {
  return sections
    .flatMap((section) => section.rows)
    .filter((row) => ANSWERED_IN_TURN.has(row.inbox) && !skip.has(itemIdOf(row)))
}

/**
 * Which item is in front: the one the address names, or — where it is gone,
 * answered here or anywhere — the one that came after it the last time the
 * queue was drawn (`before`), else the one before, else the first. Null where
 * nothing waits.
 */
export function cardIn(queue, id, before = []) {
  if (queue.length === 0) return null
  const named = id === null ? undefined : queue.find((row) => itemIdOf(row) === id)
  if (named !== undefined) return named
  const at = before.indexOf(id)
  if (at !== -1) {
    const still = new Set(queue.map(itemIdOf))
    const after = before.slice(at + 1).find((one) => still.has(one))
    const above = before.slice(0, at).findLast((one) => still.has(one))
    const found = after ?? above
    if (found !== undefined) return queue.find((row) => itemIdOf(row) === found) ?? queue[0]
  }
  return queue[0]
}

/** The item after `id`, or the one before it where it was the last, or null: what an answer puts in front. */
export function nextOf(queue, id) {
  const at = queue.findIndex((row) => itemIdOf(row) === id)
  if (at === -1) return queue[0] ?? null
  return queue[at + 1] ?? queue[at - 1] ?? null
}

/**
 * The thread an item is in, as the window's card draws it (`threadOf`): what
 * else in the card's turn waits on the person from the same task, this one
 * first. Joined by the task the fold carries, never by text; one on another
 * machine is a thread of one.
 */
export function threadIn(queue, row) {
  const task = row.waiting?.task ?? null
  if (task === null || row.kind === 'there') return [row]
  const rest = queue.filter(
    (one) =>
      one.key !== row.key &&
      one.kind !== 'there' &&
      one.waiting?.owner === 'person' &&
      one.waiting?.task === task,
  )
  return [row, ...rest]
}

/** What comes after the item in front, in order: Up next, `most` of them, and how many follow in all. */
export function upNextOf(queue, id, most = 3) {
  const at = queue.findIndex((row) => itemIdOf(row) === id)
  const after = at === -1 ? queue : queue.slice(at + 1)
  return { rows: after.slice(0, most), all: after.length }
}

/**
 * What kind of thing an item is, as the window's DECISIONS says it
 * (`waitingGlyph`): its glyph, the tone it is drawn in, and the words after
 * where it came from — `? asks you`, `! wants to run`, `¶ document to decide`.
 */
export function kindOf(row) {
  const group = row.inbox ?? inboxGroupOf(row)
  // Who holds it, where that is news: the window's `ownedWords`.
  if (row.waiting?.handed) return { glyph: '◆', tone: 'idle', said: 'with Tade: you handed it' }
  if (row.waiting?.back === true) {
    const was = kindOf({ ...row, waiting: { ...row.waiting, back: false } })
    return { ...was, said: `↺ back from Tade, unsettled · ${was.said}` }
  }
  // Left for later, or back from it by itself: the window's words.
  if (row.waiting?.later) {
    // What it is under the Later: its own kind, read as if nothing held it.
    const was = kindOf({ ...row, inbox: undefined, folded: undefined, waiting: null })
    return { glyph: '◷', tone: 'idle', said: `left for later · ${was.said}` }
  }
  if (row.waiting?.returned === true) {
    const was = kindOf({ ...row, waiting: { ...row.waiting, returned: false } })
    return { ...was, said: `↺ back from later · ${was.said}` }
  }
  if (row.kind === 'reminder') return { glyph: '◷', tone: 'need', said: 'your reminder' }
  if (group === 'decide')
    return {
      glyph: '¶',
      tone: 'work',
      said: pageOf(row) ? 'page to open and decide' : 'document to read and decide',
    }
  if (row.kind === 'doc') return { glyph: '?', tone: 'need', said: 'asks you about a document' }
  if (group === 'proposed') {
    if (row.kind === 'review') return { glyph: '◇', tone: 'work', said: 'review to read' }
    if (row.kind === 'ask') return { glyph: '◇', tone: 'work', said: 'request from outside' }
    return { glyph: '◇', tone: 'work', said: 'proposes work' }
  }
  if (group === 'red') return { glyph: '✗', tone: 'fail', said: 'checks are red' }
  if (group === 'stuck')
    return { glyph: '✗', tone: 'fail', said: row.group === 'fail' ? 'failed' : 'gone quiet' }
  if (group === 'tade') return { glyph: '◆', tone: 'idle', said: 'with Tade' }
  if (row.kind === 'guest') return { glyph: '✎', tone: 'need', said: 'a reader commented' }
  const there = row.there?.agent
  if (row.task?.approval || there?.approval)
    return { glyph: '!', tone: 'need', said: 'wants to run' }
  if (laneAsked(row.task)?.form === false)
    return { glyph: '!', tone: 'need', said: 'wants permission' }
  return { glyph: '?', tone: 'need', said: `${row.from ? `${row.from} ` : ''}asks you` }
}

/** The agent an item came from, by name: a document's is the task that wrote it, and a question's who put it. */
export function agentOf(row) {
  if (row.kind === 'asked')
    return row.id ? row.id.slice(row.id.indexOf('/') + 1) : row.from || 'Tade'
  if (row.kind === 'doc' && row.doc) return row.doc.task.slice(row.doc.task.indexOf('/') + 1)
  return row.name
}

/** What an item asks, whole: the machine's words for it where there are some, else its row's line. */
export function askedOf(row) {
  // A question about it says what is asked; else what its agent asked, or its summary.
  const question = row.waiting?.asked ? questionIn(row.waiting) : ''
  if (row.kind === 'doc' && question !== '') return question
  if (row.kind === 'doc' && row.doc) {
    // The brief carries the completion summary when there is one; do not
    // draw the same words twice as the question and as Tade's read.
    // A page is opened, never summed up.
    const own = row.waiting?.asks?.words ?? row.doc.asked?.words
    if (saysItself(row)) return own ?? row.doc.summary?.words ?? ''
    return isPage(row.doc.name) ? 'Open it and decide' : 'Read and decide'
  }
  // Another machine's: the command it wants to run, as that place let it out.
  const there = row.there?.agent
  if (there?.approval?.command) return there.approval.command
  const said = questionIn(row.waiting)
  return said !== '' ? said : (row.what ?? '')
}

/** Whether a document's card asks in its own words: its agent's question, or its summary where no brief has it. */
const saysItself = (row) =>
  Boolean(row.doc.asked?.words) || (!isPage(row.doc.name) && !row.waiting?.brief?.words)

/** Everything written with what an item asks, or '': after its answers, folded where it is long. */
export function moreOf(row) {
  if (row.kind === 'doc' && row.doc && !row.waiting?.asked && !saysItself(row)) return ''
  return row.waiting?.more?.words ?? ''
}

/** Past this, what was written with a question is folded behind More: `@tade/core`'s `MORE_FOLDS`. */
export const MORE_FOLDS = 200

/** Tade's short read of a document, a reader's comments, or '': the fold sends no other. */
export function briefOf(row) {
  return row.waiting?.brief?.words ?? ''
}

/** The document an item is, or is about: `{ task, name }`, or null. */
export const aboutOf = (row) => (row.kind === 'doc' ? row.doc : row.waiting?.about) ?? null

/** Whether what an item is, or is about, is an HTML page. */
const pageOf = (row) => isPage(aboutOf(row)?.name)

/** What an item's document is called, by its own title, and what it is: its kind, and its file where the title is not it. */
export function docSaid(row, about) {
  const file = about.name.split('/').at(-1)
  const name = row.waiting?.pageTitle?.words || about.title?.words || file
  return { name, kind: [kindWord(file), name === file ? '' : file].filter(Boolean).join(' · ') }
}

/** What the empty Inbox says: nothing waits, as of when the machine last said so. */
export function emptySaid(filtered, at) {
  const when = at === '' ? '' : ` · as of ${at}`
  return filtered ? `Nothing needs you inside this filter${when}` : `Nothing needs you${when}`
}
