// An agent's Timeline: the moments of its task's life — made, started, a tool it
// was asked about, a check that ran, a commit, finished — oldest first, each in
// Tade's own words. Opened from the tab on an agent's head, read when it is first
// opened (`screens.js`).
//
// What is drawn is the `activity` the agent's own read already answers with
// (`/api/agent/:project/:task`, `agent.ts`): a kind out of a closed list and a
// sentence Tade wrote, never a tool's arguments. The newest stretch is what the
// machine sends; that there was more before it is said, never hidden.
//
// `timelineOf` is pure (`test/desk-timeline.test.ts`).

import { el, into, keyed, textIn } from '../dom.js'
import { whenSaid } from '../figures.js'
import { askInTime, readSaid } from './in-time.js'
import { markIn, markOf } from './make.js'
import { HOME, pathOf } from './place.js'

/** How often what is open is asked again: as often as an agent's own page asks. */
const LOOK_MS = 2_500

/** How a moment went, as its dot is coloured: well, badly, or neither. */
const TONES = {
  failed: 'bad',
  refused: 'bad',
  finished: 'ok',
  committed: 'ok',
}

/** Each tone as the Desk's own marks draw it; a moment that went neither way is a dot. */
const MARKS = { ok: 'pass', bad: 'fail', need: 'need' }

const toneOf = (one) => {
  if (one.kind === 'checked')
    return one.said.endsWith(' passed') ? 'ok' : one.said.endsWith(' failed') ? 'bad' : ''
  if (one.kind === 'turn') return one.said.startsWith('a turn ended') ? 'bad' : ''
  if (one.kind === 'asked') return 'need'
  return TONES[one.kind] ?? ''
}

/** An answer about one agent, as its Timeline draws it: oldest first. */
export function timelineOf(answer, now) {
  if (answer === null) return { rows: [], earlier: false, none: 'Asking the machine…' }
  if (answer.here === false) {
    return { rows: [], earlier: false, none: 'This agent is not on this machine any more.' }
  }
  const rows = [...answer.activity].reverse().map((one) => ({
    key: one.id,
    when: whenSaid(one.at, now),
    at: one.at,
    said: `${one.said[0].toUpperCase()}${one.said.slice(1)}`,
    tone: toneOf(one),
  }))
  return {
    rows,
    earlier: answer.earlier !== null,
    none: rows.length === 0 ? 'Nothing has happened to it yet that Tade keeps.' : '',
  }
}

export function timelineScreen(ctx, shell) {
  const talk = el('a', { class: 'btn', text: 'Conversation' })
  into(shell.acts, talk)
  const before = el('p', {
    class: 'quiet',
    text: 'Earlier moments are kept on the machine, before these.',
  })
  const list = el('ol', { class: 'cks', attrs: { 'aria-label': 'What happened, oldest first' } })
  const none = el('p', { class: 'empty' })
  const said = el('p', { class: 'quiet', attrs: { role: 'status' } })
  into(shell.col, before, list, none, said)

  /** The task shown, what was last read of it, and the conversation revision held. */
  let task = null
  let answer = null
  let seen = null
  let timer = null
  let asking = false
  let latest = { now: Date.now() }

  async function look() {
    if (asking || task === null) return
    asking = true
    const mine = task
    const path = `/api/agent/${mine.split('/').map(encodeURIComponent).join('/')}`
    const got = await askInTime(
      ctx.ask,
      seen === null ? path : `${path}?seen=${encodeURIComponent(seen)}`,
    )
    asking = false
    if (mine !== task) return
    if (got.status !== 200 || got.body === null) {
      textIn(said, readSaid(got, ctx.sentence))
      return
    }
    textIn(said, '')
    answer = got.body
    seen = got.body.conversation?.rev ?? seen
    draw(latest.now)
  }

  function draw(now) {
    const view = timelineOf(answer, now)
    before.hidden = !view.earlier
    keyed(
      list,
      view.rows,
      (one) => one.key,
      () => {
        const words = into(el('div'), el('b'), el('time', { class: 'ck-when' }))
        return into(el('li', { class: 'ck' }), markOf('note'), words)
      },
      (item, one) => {
        const [mark, words] = item.children
        const [what, when] = words.children
        // The glyph is the window's own (`✓` `✕` `!`), and the sentence says it in words.
        markIn(mark, MARKS[one.tone] ?? 'note')
        textIn(mark.lastChild, '')
        textIn(what, one.said)
        textIn(when, one.when)
        when.setAttribute('datetime', one.at)
      },
    )
    list.hidden = view.rows.length === 0
    none.hidden = view.none === ''
    textIn(none, view.none)
  }

  return {
    node: shell.node,
    title: shell.title,
    update(view) {
      latest = view
      const of = view.place.of === '' ? null : view.place.of
      const row = view.rows.find((one) => one.kind === 'task' && one.id === of) ?? null
      textIn(shell.title, row?.name ?? of ?? 'Timeline')
      textIn(shell.sub, row === null ? 'Timeline' : `Timeline · ${row.project}`)
      talk.setAttribute('href', pathOf({ ...HOME, task: of }))
      talk.hidden = of === null
      if (of !== task) {
        task = of
        answer = null
        seen = null
        textIn(said, '')
        void look()
      }
      // Opened again: what happened while it was away is asked for at once.
      if (timer === null) {
        timer = setInterval(() => void look(), LOOK_MS)
        void look()
      }
      draw(view.now)
    },
    close() {
      if (timer !== null) clearInterval(timer)
      timer = null
    },
  }
}
