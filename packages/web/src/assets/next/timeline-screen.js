// An agent's Timeline: the moments of its task's life — made, started, a tool it
// was asked about, a check that ran, a commit, finished — oldest first, each in
// Tade's own words. Opened from the tab on an agent's head, read when it is first
// opened (`screens.js`).
//
// What is drawn is the agent's moments alone (`/api/agent/:project/:task
// ?only=activity`, `activity.ts`): a kind out of a closed list and a sentence
// Tade wrote, never a tool's arguments — and nothing of its screen or
// conversation, which a Timeline never draws and so never makes the machine
// read. The newest stretch is asked again as it moves; scrolled up to the
// oldest moment held, the stretch before it is read (`?before=`) out of the
// whole journal, until its making.
//
// `timelineOf`, `heldWith` and `pathFor` are pure (`test/desk-timeline.test.ts`).

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { whenSaid } from '../figures.js'
import { askInTime, readSaid } from './in-time.js'
import { button, markIn, markOf } from './make.js'
import { HOME, machineOf, pathOf } from './place.js'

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
  if (answer === null)
    return { rows: [], earlier: false, none: 'Asking the machine…', reading: true }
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

/**
 * What the Timeline holds after an answer: every moment it was sent, by id —
 * the journal's own numbers — newest first, and where the ones before the
 * oldest of them are. That cursor is the first answer's and then only a page
 * further back's (`back`): the newest stretch slides on as moments happen while
 * what it was is still held, so its later cursors would skip nothing new and
 * only ask again for what is here. A page that could not be read leaves the
 * cursor where it was, so the next scroll asks again.
 */
export function heldWith(held, answer, back = false) {
  if (answer.here === false) return { here: false, activity: [], earlier: null }
  const byId = new Map((held?.activity ?? []).map((one) => [one.id, one]))
  for (const one of answer.activity) byId.set(one.id, one)
  const activity = [...byId.values()].sort((a, b) => Number(b.id) - Number(a.id))
  const unread = answer.unread === 'could not read'
  const earlier = held === null || (back && !unread) ? answer.earlier : held.earlier
  return { here: true, activity, earlier }
}

/** The address of one agent's moments: the newest, or the stretch before `before`. */
export function pathFor(task, before = null) {
  const path = `/api/agent/${task.split('/').map(encodeURIComponent).join('/')}?only=activity`
  return before === null ? path : `${path}&before=${encodeURIComponent(before)}`
}

export function timelineScreen(ctx, shell) {
  const talk = el('a', { class: 'btn', text: 'Conversation' })
  into(shell.acts, talk)
  // Scrolled into view after a scroll, or pressed, it reads the stretch before.
  const before = button('Earlier moments', { does: () => void back() })
  const list = el('ol', { class: 'cks', attrs: { 'aria-label': 'What happened, oldest first' } })
  const none = el('p', { class: 'empty' })
  const said = el('p', { class: 'quiet', attrs: { role: 'status' } })
  into(shell.col, before, list, none, said)

  /** The task shown, and every moment of it held (`heldWith`). */
  let task = null
  let on = ''
  let held = null
  let timer = null
  let asking = false
  let paging = false
  /** Whether the person scrolled since the last page back, so a page is never read unasked. */
  let moved = false
  let latest = { now: Date.now() }

  async function look() {
    if (asking || task === null) return
    asking = true
    const mine = task
    const its = on
    const got = await askInTime(ctx.ask, pathFor(mine))
    asking = false
    // Another one was opened meanwhile, whose own look this one kept waiting.
    if (its !== on) return look()
    if (mine !== task) return
    if (got.status !== 200 || got.body === null) {
      textIn(said, readSaid(got, ctx.sentence))
      return
    }
    textIn(said, '')
    held = heldWith(held, got.body)
    draw(latest.now)
  }

  /** The stretch before the oldest moment held, read out of the whole journal. */
  async function back() {
    if (paging || task === null || held === null || held.earlier === null) return
    paging = true
    const mine = task
    const its = on
    const got = await askInTime(ctx.ask, pathFor(mine, held.earlier))
    paging = false
    if (mine !== task || its !== on || held === null) return
    if (got.status !== 200 || got.body === null) {
      textIn(said, readSaid(got, ctx.sentence))
      return
    }
    const unread = got.body.unread === 'could not read'
    textIn(said, unread ? 'The machine could not read the earlier moments now.' : '')
    held = heldWith(held, got.body, true)
    draw(latest.now)
  }

  shell.scroll.addEventListener('scroll', () => (moved = true), { passive: true })
  const nearTop =
    globalThis.IntersectionObserver === undefined
      ? null
      : new IntersectionObserver(
          (all) => {
            if (!moved || !all.some((one) => one.isIntersecting)) return
            moved = false
            void back()
          },
          { root: shell.scroll },
        )

  function draw(now) {
    const view = timelineOf(held, now)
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
    classOn(none, 'ld', view.reading === true)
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
      if (of !== task || on !== machineOf(ctx)) {
        task = of
        on = machineOf(ctx)
        held = null
        moved = false
        textIn(said, '')
        void look()
      }
      // Opened again: what happened while it was away is asked for at once.
      if (timer === null) {
        timer = setInterval(() => void look(), LOOK_MS)
        nearTop?.observe(before)
        void look()
      }
      draw(view.now)
    },
    close() {
      if (timer !== null) clearInterval(timer)
      timer = null
      nearTop?.unobserve(before)
    },
  }
}
