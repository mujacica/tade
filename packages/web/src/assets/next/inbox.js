// The Inbox: what waits on the person, and nothing else, in the order it is
// answered — what an agent asks, documents to decide, proposals and requests,
// red checks on live work, agents that failed or went quiet — with what is
// merely running folded at the foot. Working, idle and queued work is drawn in
// each project and on the machine's overview; here it would bury what needs you.
//
// **Rows never move under a finger.** Within a group a row keeps the place it
// was first drawn in (`seenIn`): what was there at the first paint is oldest
// first, and anything that arrives later goes at the foot of its group and is
// counted as new, rather than pushing what is under the thumb down a row.
//
// Pure: rows in, sections out (`test/desk-inbox.test.ts`). The rows are
// `folds.js`'s, and so is every answer about what state work is in.

import { docIdOf, inFilter } from './place.js'

/** Where proposed work is decided: the Proposed work screen, To decide. */
export const PROPOSALS = { view: 'proposals', task: null, at: '' }

/** How a proposed persona is keyed in the fold (`@tade/core`'s `PERSONA_KEY`). */
export const PERSONA_KEY = 'persona:'

import { laneAsked } from './words.js'

/** The groups, in the order they are answered. Only `running` is not counted. */
export const INBOX = [
  // The spike's word for it (16 Dec): what waits on you, of every kind, first.
  { key: 'asks', word: 'Needs you', open: true },
  { key: 'decide', word: 'Documents to decide', open: true },
  { key: 'proposed', word: 'Proposals and requests', open: true },
  { key: 'red', word: 'Red checks', open: true },
  { key: 'stuck', word: 'Failed or stuck', open: true },
  // What the orchestrator decides first (`waitingItems`' owner): shown, never counted.
  { key: 'tade', word: 'With Tade', open: false },
  { key: 'running', word: 'Running', open: false },
]

/** The groups that are not waiting on the person: drawn, and never in a count. */
const UNCOUNTED = new Set(['running', 'tade'])

/** How long a row that came after the first paint is drawn as new. */
export const NEW_MS = 120_000

/** Live work whose checks went red is the person's to look at. */
const LIVE = new Set(['work', 'idle', 'review'])

/** The group a row goes in, or null where it is not the Inbox's at all. */
export function inboxGroupOf(row) {
  // The machine's fold says (`foldedRows`): what waits, and nothing else.
  if (row.folded !== undefined) {
    if (row.folded !== null) return row.folded
    if (row.kind === 'task' && (row.group === 'work' || row.group === 'idle')) return 'running'
    return null
  }
  if (row.kind === 'doc') return 'decide'
  if (row.kind === 'ask' || row.kind === 'review') return 'proposed'
  // Another machine's agent (`thereRows`): what asks, and what failed, as its tile counts.
  if (row.kind === 'there') return row.group === 'need' ? 'asks' : 'stuck'
  if (row.kind !== 'task') return null
  if (row.group === 'need') return 'asks'
  if (row.group === 'fail') return 'stuck'
  if (row.group === 'work' && row.task?.stalled === true) return 'stuck'
  if (LIVE.has(row.group) && row.task?.checks?.state === 'fail') return 'red'
  if (row.group === 'work' || row.group === 'idle') return 'running'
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
    } else if (one.kind !== 'asked' && one.task !== null && !byTask.has(one.task)) {
      byTask.set(one.task, one)
    }
  }
  const out = rows.map((row) => {
    if (row.kind === 'ask' || row.kind === 'review') return row
    const one = row.kind === 'doc' ? byDoc.get(row.id) : byTask.get(row.id)
    const folded = { ...row, folded: one?.group ?? null, waiting: one ?? null }
    // Proposed work is decided on its own screen (`proposal`, with a reason),
    // so its row leads there rather than to a task nobody has started.
    return one?.kind === 'proposal' ? { ...folded, tree: PROPOSALS } : folded
  })
  // A persona the orchestrator proposed: a row of its own, with Tade until it is passed on.
  for (const one of inbox.waiting) {
    if (!one.key.startsWith(PERSONA_KEY)) continue
    const name = one.key.slice(PERSONA_KEY.length)
    out.push({
      kind: 'persona',
      key: keyOf(one.key),
      id: null,
      project: one.project,
      name: `Persona ${name}`,
      persona: name,
      group: 'need',
      task: null,
      queued: null,
      at: one.since,
      what: one.says?.words ?? '',
      folded: one.group,
      waiting: one,
    })
  }
  for (const one of inbox.waiting) {
    if (one.kind !== 'asked') continue
    const id = one.task
    out.push({
      kind: 'asked',
      key: keyOf(one.key),
      id,
      project: one.project,
      name: id === null ? 'Tade' : id.slice(id.indexOf('/') + 1),
      group: 'need',
      task: null,
      queued: null,
      at: one.since,
      what: one.says?.words ?? '',
      folded: one.group,
      waiting: one,
    })
  }
  return out
}

/**
 * What waits on the person at every other place on the rail, as Inbox rows:
 * each agent there that asks or failed — the two its tile counts
 * (`inboxThere`), so a tile and the Inbox never disagree. Each wears its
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

/** Who answered, in the Inbox's words. */
const WHO = {
  person: 'you',
  orchestrator: 'Tade',
  agent: 'its agent',
  rule: 'a rule',
  unknown: '—',
}

/**
 * What was answered and by whom, newest first, as rows of the Inbox's last
 * section (`snapshot.inbox.answered`): drawn as finished, and never pressed.
 */
export function answeredRows(inbox, keyOf) {
  if (inbox === null || inbox === undefined) return []
  return inbox.answered.map((one) => {
    const by = one.by === 'person' && one.device !== null ? 'a device' : WHO[one.by]
    const answer = one.answer?.words ?? ''
    return {
      kind: 'answered',
      key: keyOf(`${one.key}\u001f${one.at}`),
      id: one.task,
      project: one.task === null ? '' : one.task.slice(0, one.task.indexOf('/')),
      name: one.task === null ? 'Tade' : one.task.slice(one.task.indexOf('/') + 1),
      group: 'done',
      task: null,
      queued: null,
      at: one.at,
      what: answer ? `${answer} · ${by}` : `answered by ${by}`,
    }
  })
}

/** What a row is known by in the order: a row moving group arrives in the new one. */
const seenKey = (group, row) => `${group}\u001f${row.key}`

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const oldestFirst = (a, b) =>
  (a.at ?? Number.POSITIVE_INFINITY) - (b.at ?? Number.POSITIVE_INFINITY) || byText(a.key, b.key)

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
 * project is a section with its rows in the same order, what is running last.
 */
export function inboxOf(rows, place, seen, now, answered = []) {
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
        word: name,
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
  if (done.length > 0) {
    sections.push({ key: 'answered', word: 'Answered', open: false, rows: done, fresh: 0 })
  }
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
 * or on the item it is about: `{ id, options, recommended }`, or null.
 */
export function questionOf(row) {
  const one = row.waiting ?? null
  if (one === null || one.asked === null || one.asked === undefined) return null
  if (row.kind !== 'asked' && one.options.length === 0) return null
  return { id: one.asked, options: one.options, recommended: one.recommended ?? null }
}

/** A form up in an agent's lane with one question and one pick: its options, or null. */
function formOf(row) {
  const up = row.task?.inLane ?? null
  if (up === null || up.kind !== 'question' || up.pressable !== true) return null
  if (up.questions.length !== 1 || up.questions[0].many) return null
  return { asked: up.id, options: up.questions[0].options.map((one) => one.label) }
}

/**
 * The press a row offers, by what answers it: `allow` a command the row shows
 * whole, `answer` a question (its box, in its pane), `permission` a yes/no only
 * its lane can take (handed to Tade), `decide` a document, and `open` for the
 * rest, whose answer is reading it. **Answered on the row** (`choices`, each
 * `{ word, typed, main }`): a question put with `tade_ask` (`question`), a form
 * in a lane with one question (`reply`) and a proposed persona (`persona`),
 * as the window's DECISIONS answers them — each where its answers are few and
 * short enough to be presses (`ROW_CHOICES`, `ROW_CHOICE`); a question that is
 * not opens its sheet (`ask`).
 */
export function rowPressOf(row, now = null) {
  const group = row.inbox ?? inboxGroupOf(row)
  // Its harness gave up waiting: nothing is up to press any more, only to look at.
  if (now !== null && deadlineOf(row, now)?.lapsed === true) return { kind: 'open', word: 'Look' }
  // A proposed persona: used or left, as DECISIONS' Use it and Leave.
  if (row.kind === 'persona') {
    return {
      kind: 'persona',
      word: 'Use it',
      choices: [
        { word: 'Use it', typed: { decision: 'use' }, main: true },
        { word: 'Leave', typed: { decision: 'leave' }, main: false },
      ],
    }
  }
  // A question put with `tade_ask`: answered here, by its options or in words.
  const question = questionOf(row)
  if (question !== null) {
    const fits = onTheRow(question.options)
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
  if (group === 'tade') return { kind: 'open', word: 'Look' }
  if (group === 'decide') return { kind: 'decide', word: 'Decide' }
  if (group === 'proposed' && row.waiting?.kind === 'proposal')
    return { kind: 'open', word: 'Decide' }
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
  // A harness's own yes/no this machine can answer in its lane (`inLane`, the `reply` verb).
  const up = row.task?.inLane ?? null
  if (up !== null && up.kind === 'permission') {
    const line = (up.says ?? '').replace(/\s+/g, ' ').trim()
    return line !== '' && line.length <= ROW_COMMAND
      ? { kind: 'reply', word: 'Allow', asked: up.id, picks: [[0]] }
      : { kind: 'open', word: 'Review' }
  }
  // A form with one question and one pick: its options are the row's presses.
  const form = formOf(row)
  const fits = form === null ? null : onTheRow(form.options)
  if (form !== null && fits !== null) {
    return {
      kind: 'reply',
      word: fits[0],
      asked: form.asked,
      picks: [[0]],
      choices: fits.map((word, at) => ({
        word,
        typed: { asked: form.asked, picks: [[at]] },
        main: at === 0,
      })),
    }
  }
  const lane = laneAsked(row.task)
  if (up === null && lane !== null && !lane.form)
    return { kind: 'permission', word: 'Ask Tade', what: lane.what }
  return { kind: 'answer', word: 'Answer' }
}

/**
 * How long is left to answer what is up in a row's lane before its harness
 * gives up by itself (`inLane.waits`, which the harness declares), or null
 * where it waits as long as it takes or did not say.
 */
export function deadlineOf(row, now) {
  const up = row.task?.inLane ?? null
  if (up === null || typeof up.waits !== 'number' || typeof up.since !== 'number') return null
  const left = up.since + up.waits - now
  return { left: Math.max(0, left), waits: up.waits, lapsed: left <= 0 }
}

/** The deadline in words: `Answer within 2 min · 1:42 left`, then that it gave up. */
export function deadlineSaid(deadline) {
  if (deadline === null) return ''
  if (deadline.lapsed) return 'It gave up waiting'
  const within =
    deadline.waits >= 60_000
      ? `${Math.round(deadline.waits / 60_000)} min`
      : `${Math.round(deadline.waits / 1_000)} s`
  const seconds = Math.ceil(deadline.left / 1_000)
  const left = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
  return `Answer within ${within} · ${left} left`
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
  if (group === 'decide') return { glyph: '¶', tone: 'work', said: 'document to decide' }
  if (group === 'proposed') {
    if (row.kind === 'review') return { glyph: '◇', tone: 'work', said: 'review to read' }
    if (row.kind === 'ask') return { glyph: '◇', tone: 'work', said: 'request from outside' }
    return { glyph: '◇', tone: 'work', said: 'proposes work' }
  }
  if (group === 'red') return { glyph: '✗', tone: 'fail', said: 'checks are red' }
  if (group === 'stuck')
    return { glyph: '✗', tone: 'fail', said: row.group === 'fail' ? 'failed' : 'gone quiet' }
  if (group === 'tade') return { glyph: '◆', tone: 'idle', said: 'with Tade' }
  if (row.kind === 'persona') return { glyph: '◇', tone: 'work', said: 'proposes a persona' }
  const there = row.there?.agent
  if (row.task?.approval || there?.approval)
    return { glyph: '!', tone: 'need', said: 'wants to run' }
  if (there?.asked?.kind === 'permission')
    return { glyph: '!', tone: 'need', said: 'wants permission' }
  if (row.task?.inLane?.kind === 'permission' || laneAsked(row.task)?.form === false)
    return { glyph: '!', tone: 'need', said: 'wants permission' }
  return { glyph: '?', tone: 'need', said: 'asks you' }
}

/** The agent an item came from, by name: a document's is the task that wrote it. */
export function agentOf(row) {
  if (row.kind === 'doc' && row.doc) return row.doc.task.slice(row.doc.task.indexOf('/') + 1)
  return row.name
}

/** What an item asks, whole: the machine's words for it where there are some, else its row's line. */
export function askedOf(row) {
  if (row.kind === 'doc' && row.doc) return row.doc.asked?.words ?? row.doc.summary?.words ?? ''
  // Another machine's: the command it wants to run, or what it put up, as that place let them out.
  const there = row.there?.agent
  if (there?.approval?.command) return there.approval.command
  if (there?.asked?.says) return there.asked.says
  const said = row.waiting?.says?.words ?? ''
  return said !== '' ? said : (row.what ?? '')
}

/** What the empty Inbox says: nothing waits, as of when the machine last said so. */
export function emptySaid(filtered, at) {
  const when = at === '' ? '' : ` · as of ${at}`
  return filtered ? `Nothing needs you inside this filter${when}` : `Nothing needs you${when}`
}
