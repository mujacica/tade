// A gate's look at an agent's finished work, in that agent's conversation: one
// message after the turn that finished it. While it goes on it says its step and
// how long it has run; once it ended it is one line, in the same place. Pressed,
// it opens onto what was asked, the pictures so far and each point's verdict.
//
// The words are the machine's (`src/gate-looks.ts`), so the page, the window and
// the apps say the same. Only the time is counted here.

import { took } from '../call-words.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { icon } from '../icons.js'
import { markIn, markOf } from './make.js'
import { opensPicture } from './picture-open.js'
import { filesIn } from './talk-row.js'

/** How often one going on is asked for, and how often one that is not. */
export const LOOKS_MS = 2_500
const QUIET_MS = 10_000

const going = (look) => look.state === 'going'

/**
 * Where a look stands: the number of the event it comes before, `Infinity` for
 * the end, or null where its place is not among the events that are here. After
 * the turn it began in, before the turn begun after it (`placeOf`, the lane's).
 */
export function lookPlace(events, at, { start, more }) {
  const first = events[0]
  if (first === undefined) return start && !more ? Infinity : null
  if (!start && Date.parse(first.at) > at) return null
  const turns = events.some((one) => one.kind === 'turn')
  /** What was sent since the last turn was over: it opens the next one. */
  let opens = null
  let over = true
  for (const one of events) {
    const late = Date.parse(one.at) > at
    if (one.kind === 'sent' && over && opens === null) {
      opens = one
      if (late && !turns) return one.n
    } else if (one.kind === 'turn' && one.state === 'started') {
      if (late) return opens?.n ?? one.n
      opens = null
      over = false
    } else if (one.kind === 'turn') {
      over = true
      opens = null
    } else if (!turns) opens = null
  }
  if (turns && opens !== null && Date.parse(opens.at) > at) return opens.n
  return more ? null : Infinity
}

const startOf = (item) => item.n ?? item.calls?.[0]?.n ?? null

/** The items with each look where it stands. Handed back as they are where there is none. */
export function withLooks(items, events, looks, held) {
  if (looks.length === 0) return items
  const out = [...items]
  for (const look of looks) {
    const place = lookPlace(events, look.at, held)
    if (place === null) continue
    // A message not in the record yet was sent after everything that is.
    const at = out.findIndex(
      (item) => item.kind === 'waiting' || (startOf(item) !== null && startOf(item) >= place),
    )
    const item = { key: `look${look.at}`, kind: 'look', look }
    out.splice(at < 0 ? out.length : at, 0, item)
  }
  return out
}

/**
 * One agent's looks, read while its conversation is on the screen. `path` is its
 * `/api/agent/…/looks`; `place` the machine it is on; `pictures` whether this page
 * can draw one from there.
 */
export function looksOf({ ask, path, place, pictures, changed }) {
  let looks = []
  let asked = 0
  let busy = false
  let off = false
  /** What each look opened says, by its `at`. */
  const open = new Map()

  async function read(at) {
    const got = await ask('GET', `${path}?at=${at}`)
    const one = got.status === 200 ? (got.body?.open ?? null) : null
    // One that could not be read keeps what was drawn of it, and says so where nothing was.
    const was = open.get(at) ?? null
    open.set(at, one ?? (was?.trouble === undefined && was !== null ? was : { trouble: true }))
    changed()
  }

  return {
    all: () => looks,
    going: () => looks.some(going),
    /** Ask again where it is time: soon while one goes on or `held` says a gate holds the task. */
    async look(held, now = Date.now()) {
      if (busy || off || now - asked < (held || looks.some(going) ? LOOKS_MS : QUIET_MS)) return
      busy = true
      asked = now
      const got = await ask('GET', path)
      busy = false
      // Another machine that cannot answer now says no looks and why: what is drawn stands.
      if (got.status !== 200 || got.body?.why || !Array.isArray(got.body?.looks)) {
        off = got.body?.why === 'off' || got.body?.why === 'older' || got.status === 404
        return
      }
      const said = JSON.stringify(got.body.looks)
      if (said === JSON.stringify(looks)) return
      const was = new Map(looks.map((one) => [one.at, JSON.stringify(one)]))
      looks = got.body.looks
      changed()
      for (const one of looks)
        if (open.has(one.at) && was.get(one.at) !== JSON.stringify(one)) void read(one.at)
    },
    opened: (at) => open.get(at) ?? null,
    open: (at) => void read(at),
    picture(at, file) {
      if (!pictures) return null
      const query = new URLSearchParams(place === 'here' ? { file } : { file, m: place })
      return `${path}/${at}/picture?${query}`
    },
  }
}

/** A page's mark of each state. Its words are beside it. */
const MARKS = { going: 'work', clear: 'done', found: 'fail', none: 'off' }
const GRADES = { done: 'done', 'not done': 'fail', 'looks wrong': 'fail' }

let made = 0

/** The message: a line that opens, what it means for the task, and what it opens onto. */
export function lookRow() {
  made += 1
  const id = `look${made}`
  const node = el('div', { class: 'look' })
  const press = el('button', {
    class: 'look-press',
    attrs: { type: 'button', 'aria-expanded': 'false', 'aria-controls': id },
  })
  const mark = markOf('off')
  mark.setAttribute('aria-hidden', 'true')
  const words = into(
    el('span', { class: 'look-words' }),
    el('span', { class: 'look-head' }),
    el('span', { class: 'look-step' }),
    el('span', { class: 'look-holds' }),
  )
  into(press, mark, words, icon('chevron'))
  const body = el('div', { class: 'look-body', attrs: { id } })
  body.hidden = true
  press.addEventListener('click', () => {
    body.hidden = !body.hidden
    press.setAttribute('aria-expanded', String(!body.hidden))
    if (!body.hidden) node.tadeLooks.open(node.tadeLook.at)
    bodyIn(body, node.tadeLook, node.tadeLooks)
  })
  return into(node, press, body)
}

export function lookIn(node, { look }, view) {
  // A row made for one look is handed another's only by its key, which is its own.
  node.tadeLook = look
  node.tadeLooks = view.looks
  const [press, body] = node.children
  const [mark, words] = press.children
  const [head, step, holds] = words.children
  markIn(mark, MARKS[look.state] ?? 'off')
  classOn(node, 'is-going', going(look))
  classOn(node, 'is-found', look.state === 'found')
  textIn(head, look.head)
  const now = going(look) ? `${look.step} · ${took(Math.max(0, view.now - look.at))}` : ''
  textIn(step, now)
  step.hidden = now === ''
  textIn(holds, look.holds)
  holds.hidden = look.holds === ''
  bodyIn(body, look, view.looks)
}

function bodyIn(body, look, looks) {
  if (body.hidden) return
  if (body.children.length === 0)
    into(
      body,
      el('p', { class: 'quiet' }),
      el('h4', { text: 'Asked' }),
      el('p', { class: 'look-asked' }),
      el('h4', { text: 'Pictures' }),
      el('div', { class: 'files' }),
      el('h4', { text: 'Points' }),
      el('ul', { class: 'look-points' }),
    )
  const [quiet, askedHead, asked, shotsHead, shots, pointsHead, points] = body.children
  const open = looks.opened(look.at)
  const said = open === null || open.trouble ? { asked: '', shots: [], points: [] } : open
  textIn(
    quiet,
    open === null
      ? 'Reading it…'
      : open.trouble
        ? 'It could not be read just now.'
        : open.cut
          ? 'Some of its words are left out here.'
          : said.asked === '' && said.shots.length === 0 && said.points.length === 0
            ? 'Nothing more was kept of it.'
            : '',
  )
  quiet.hidden = quiet.textContent === ''
  textIn(asked, said.asked)
  for (const one of [askedHead, asked]) one.hidden = said.asked === ''
  shotsHead.hidden = said.shots.length === 0
  filesIn(
    shots,
    said.shots.map((file) => {
      const src = looks.picture(look.at, file)
      return { id: file, name: file, src, picture: src !== null, link: src !== null }
    }),
  )
  pointsHead.hidden = said.points.length === 0
  keyed(
    points,
    said.points,
    (one) => one.point,
    () => {
      const mark = markOf('off')
      mark.setAttribute('aria-hidden', 'true')
      const see = el('a', {
        class: 'look-see',
        text: 'See the picture',
        attrs: { rel: 'noreferrer' },
      })
      const item = el('li')
      opensPicture(see, () => item.tadeShot ?? '')
      return into(
        item,
        mark,
        into(
          el('div'),
          into(el('p'), el('b'), el('span')),
          el('p', { class: 'look-evidence' }),
          see,
        ),
      )
    },
    (item, one) => {
      const [line, evidence, see] = item.children[1].children
      markIn(item.firstChild, GRADES[one.grade] ?? 'off')
      textIn(line.firstChild, one.grade)
      textIn(line.lastChild, ` ${one.point}`)
      textIn(evidence, one.evidence)
      evidence.hidden = one.evidence === ''
      const src = one.shot === '' ? null : looks.picture(look.at, one.shot)
      item.tadeShot = one.shot
      see.hidden = src === null
      if (src !== null && see.getAttribute('href') !== src) see.setAttribute('href', src)
    },
  )
}
