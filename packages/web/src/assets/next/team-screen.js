// Who is working, beside the conversation with an orchestrator: its own box, a wire to a box for
// each of its agents, and a dot along the wire as words go one way or the other. A box pressed opens
// a line to say something to that agent, the same one its own page has (`boxName`); under it are the
// presses its row in the sidebar has: open, stop or start, remove, and its menu. Where there is no
// room beside the conversation it is a bar over it that opens. The rules are `team.js`'s.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { icon } from '../icons.js'
import { chatOf, talkOf } from '../store.js'
import { press, standing } from './acts.js'
import { leaving } from './agent-lifecycle.js'
import { menuTrigger } from './agent-row-actions.js'
import { SPLIT } from './aside.js'
import { button, markIn, markOf } from './make.js'
import { HOME, pathOf } from './place.js'
import { rowsOfTalk, tadesOf } from './talks.js'
import {
  boxSaid,
  countsSaid,
  doingOf,
  flightsIn,
  LEAVES,
  momentOf,
  teamIn,
  toldBy,
  toldSaid,
} from './team.js'
import { keepTeam, teamKept } from './team-kept.js'
import { boxesOf, boxName } from './unsent.js'
import { STEER_MOST } from './words.js'

/** How long a dot takes from one end to the other, and how far apart two set off. */
const FLY_MS = 900
const APART_MS = 180
/** Down to where a wire meets a box: the middle of its first line (`team.css`). */
const MEETS = 22

const WIDE = '(min-width: 961px)'
/** What a box offers beside Open, each only where the row says it may be pressed now. */
const PRESSES = [
  { verb: 'stop', word: 'Stop', icon: 'stop' },
  { verb: 'start', word: 'Start', icon: 'play' },
  { verb: 'remove', word: 'Remove', icon: 'close' },
]

const mediaIs = (query) => globalThis.matchMedia?.(query)?.matches === true

/**
 * `talk` is the page's conversations (`talksIn`): whose is in front, and the box you type in.
 * `pane` carries out a box's presses and menu, by the rules the sidebar's rows go by.
 */
export function teamOn(ctx, node, talk, pane) {
  const kept = teamKept()
  const boxes = boxesOf(ctx, () => ctx.paint())
  /** What was said to each agent, by whom, from the conversation or from here. */
  const told = new Map()
  let front = null
  let was = null
  let open = null
  let showing = false
  let gone = false

  const bar = el('button', {
    class: 'team-bar',
    attrs: { type: 'button', 'aria-expanded': 'false', 'aria-controls': 'team-body' },
  })
  const barWords = el('span', { class: 'team-counts' })
  into(bar, el('b', { text: 'Agents' }), barWords, el('span', { class: 'team-fold' }))
  bar.addEventListener('click', () => shows(!showing))

  const body = el('div', { class: 'scroll team-body', attrs: { id: 'team-body' } })
  const canvas = el('div', { class: 'team-canvas' })
  const boss = el('button', { class: 'team-boss', attrs: { type: 'button' } })
  const tile = el('span', { class: 'team-tile', attrs: { 'aria-hidden': 'true' } })
  const name = el('b')
  const state = el('span', { class: 'team-state' })
  const doing = el('span', { class: 'team-now' })
  const counts = el('span', { class: 'team-counts' })
  into(boss, tile, name, state, doing, counts)
  boss.addEventListener('click', () => {
    shows(false)
    talk.type()
  })
  const list = el('ul', { class: 'team-list' })
  const foot = el('div', { class: 'team-foot' })
  const more = button('', {
    kind: 'quiet',
    does: () => {
      gone = !gone
      ctx.paint()
    },
  })
  const leave = el('label', { class: 'team-leave' })
  const pick = el('select')
  for (const minutes of LEAVES)
    into(
      pick,
      el('option', {
        text: minutes === null ? 'Never' : `${minutes} min`,
        attrs: { value: String(minutes) },
      }),
    )
  pick.value = String(kept.minutes)
  pick.addEventListener('change', () => {
    kept.minutes = pick.value === 'null' ? null : Number(pick.value)
    keepTeam(kept, ctx.now())
    ctx.paint()
  })
  into(leave, 'Finished ones leave after ', pick)
  into(foot, more, leave)
  into(canvas, boss, list)
  into(body, canvas, foot)
  into(node, bar, body)

  function shows(on) {
    showing = on
    classOn(node, 'is-open', on)
    classOn(document.body, 'team-over', on)
    bar.setAttribute('aria-expanded', on ? 'true' : 'false')
  }

  // ── one agent ───────────────────────────────────────────────────────────────

  function boxNode() {
    const item = el('li', { class: 'team-agent' })
    const head = el('button', {
      class: 'team-head',
      attrs: { type: 'button', 'aria-expanded': 'false' },
    })
    const parts = {
      mark: markOf('idle'),
      name: el('b'),
      project: el('span', { class: 'team-project' }),
      state: el('span', { class: 'team-state' }),
      what: el('span', { class: 'team-now' }),
      told: el('span', { class: 'team-told' }),
    }
    const by = el('b')
    const words = el('span')
    into(parts.told, by, ' ', words)
    into(head, ...Object.values(parts))
    const form = el('form', { class: 'team-say' })
    const input = el('textarea', { attrs: { rows: '1' } })
    const send = button('Send', { kind: 'main' })
    send.setAttribute('type', 'submit')
    const field = into(el('div', { class: 'team-field' }), input, send)
    const said = el('p', { class: 'team-came', attrs: { role: 'status' } })
    into(form, field, said)
    const link = el('a', { class: 'btn bare team-open' })
    into(link, icon('forward'), el('span', { class: 'btn-words', text: 'Open' }))
    const presses = PRESSES.map((one) => {
      const made = button(one.word, {
        kind: 'bare',
        icon: one.icon,
        does: () => pane?.rowQuick(box.row, { verb: one.verb, word: one.word }, made),
      })
      return { verb: one.verb, word: one.word, made }
    })
    const more = menuTrigger(button('', { kind: 'bare team-more', icon: 'more' }), (from, edge) =>
      pane?.rowMenu(box.row, link.getAttribute('href'), from, edge),
    )
    const acts = into(
      el('div', { class: 'team-acts' }),
      link,
      ...presses.map((one) => one.made),
      more,
    )
    into(item, head, form, acts)
    const box = {
      item,
      head,
      ...parts,
      by,
      words,
      form,
      input,
      send,
      field,
      said,
      link,
      presses,
      more,
      row: null,
      look: '',
    }
    item.tadeBox = box

    head.addEventListener('click', () => {
      open = open === box.row.key ? null : box.row.key
      textIn(said, '')
      fill(item, box.row)
      if (open !== null && !field.hidden) input.focus()
    })
    input.addEventListener('input', () => {
      boxes.keep(boxName(box.row.key), input.value)
      fits(box)
    })
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        open = null
        fill(item, box.row)
        head.focus()
        return
      }
      // As an agent's own box: Enter sends where there is a shift to hold.
      const sends = event.key === 'Enter' && !event.shiftKey && !event.isComposing
      if (!sends || !mediaIs('(pointer: fine)')) return
      event.preventDefault()
      void say(box)
    })
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      void say(box)
    })
    return item
  }

  function fits({ input }) {
    input.style.height = ''
    if (input.value !== '') input.style.height = `${Math.min(input.scrollHeight, 160)}px`
  }

  /** Say it to the agent. The words stay until it is known that they went. */
  async function say(box) {
    const { row, input, send, said } = box
    const words = input.value
    if (words.trim() === '' || send.disabled) return
    if (words.length > STEER_MOST) {
      textIn(said, `${words.length - STEER_MOST} characters too long to send. Nothing is cut.`)
      return
    }
    send.disabled = true
    textIn(said, 'Sending…')
    const came = await press(ctx, row, 'steer', { said: words })
    send.disabled = false
    textIn(said, came.said)
    if (!came.ok) return
    if (boxes.words(boxName(row.key)) === words) boxes.keep(boxName(row.key), '')
    if (box.row.key === row.key && input.value === words) input.value = ''
    fits(box)
    told.set(row.key, { by: 'You', words, at: ctx.now() })
    fly([{ from: 'tade', to: row.key, tone: 'you' }])
    ctx.paint()
  }

  function fill(item, row) {
    const box = item.tadeBox
    box.row = row
    const { mark, state: word, what } = boxSaid(row)
    markIn(box.mark, mark)
    textIn(box.name, row.name)
    textIn(box.project, row.project)
    textIn(box.state, word)
    textIn(box.what, what)
    box.what.hidden = what === ''
    if (box.look !== mark) {
      item.classList.remove(`is-${box.look}`)
      item.classList.add(`is-${mark}`)
      box.look = mark
    }
    const last = told.get(row.key)
    box.told.hidden = last === undefined || last.words === ''
    if (last !== undefined) {
      textIn(box.by, `${last.by}:`)
      textIn(box.words, toldSaid(last.words, open === row.key))
      classOn(box.by, 'is-you', last.by === 'You')
    }
    const href = pathOf({ ...HOME, task: row.id })
    if (box.link.getAttribute('href') !== href) box.link.setAttribute('href', href)
    box.link.setAttribute('aria-label', `Open ${row.name}`)
    for (const { verb, word, made } of box.presses) {
      made.hidden = standing(row, verb, ctx.session()).kind !== 'yes'
      made.setAttribute('aria-label', `${word} ${row.name}`)
    }
    box.more.setAttribute('aria-label', `More about ${row.name}`)
    const on = open === row.key
    classOn(item, 'is-open', on)
    box.head.setAttribute('aria-expanded', on ? 'true' : 'false')
    box.form.hidden = !on
    if (!on) return
    const can = standing(row, 'steer', ctx.session())
    box.field.hidden = can.kind !== 'yes'
    if (can.kind !== 'yes' && can.why !== '')
      textIn(box.said, `It takes no message now: ${can.why}.`)
    const asks = `${row.group === 'need' ? 'Answer' : 'Tell'} ${row.name}`
    if (box.input.getAttribute('aria-label') !== asks) {
      box.input.setAttribute('aria-label', asks)
      box.input.setAttribute('placeholder', asks)
    }
    // The words its own page's box holds too, but never over what is being typed.
    const draft = boxes.words(boxName(row.key))
    if (box.input.value !== draft && document.activeElement !== box.input) {
      box.input.value = draft
      fits(box)
    }
  }

  function countsIn(at, team) {
    keyed(
      at,
      countsSaid(team),
      (one) => one.key,
      (one) => el('span', { class: `tc-${one.key}` }),
      (item, one) => textIn(item, one.said),
    )
  }

  // ── what goes along the wires ───────────────────────────────────────────────

  /** Where one end is, in the canvas: the conversation, the orchestrator's foot, or a box's edge. */
  function pathOfFlight({ from, to }) {
    const at = canvas.getBoundingClientRect()
    const top = boss.getBoundingClientRect()
    const left = top.left - at.left
    const line = top.top - at.top + MEETS + 6
    if (from === 'you')
      return [
        [-left, line],
        [left, line],
      ]
    if (to === 'you')
      return [
        [left, line],
        [-left, line],
      ]
    const key = from === 'tade' ? to : from
    const item = [...list.children].find((one) => one.getAttribute('data-key') === key)
    if (item === undefined) return null
    const box = item.getBoundingClientRect()
    const trunk = left + MEETS
    const y = box.top - at.top + MEETS
    const way = [
      [trunk, top.bottom - at.top],
      [trunk, y],
      [box.left - at.left, y],
    ]
    return from === 'tade' ? way : way.reverse()
  }

  function fly(flights) {
    // Nothing moves for somebody who asked for that: each box still says its state in words.
    if (mediaIs('(prefers-reduced-motion: reduce)') || body.clientHeight === 0) return
    for (const [n, flight] of flights.entries()) {
      const path = pathOfFlight(flight)
      if (path === null) continue
      const dot = el('i', { class: `team-dot is-${flight.tone}`, attrs: { 'aria-hidden': 'true' } })
      if (typeof dot.animate !== 'function') return
      canvas.append(dot)
      const long = path.slice(1).map(([x, y], i) => Math.hypot(x - path[i][0], y - path[i][1]))
      const whole = long.reduce((sum, one) => sum + one, 0) || 1
      let gone = 0
      const steps = path.map(([x, y], i) => {
        gone += i === 0 ? 0 : long[i - 1]
        return { transform: `translate(${x}px, ${y}px)`, offset: Math.min(1, gone / whole) }
      })
      const how = { duration: FLY_MS, delay: n * APART_MS, fill: 'both', easing: 'ease-in-out' }
      const away = () => dot.remove()
      dot.animate(steps, how).finished.then(away, away)
    }
  }

  // ── the paint ───────────────────────────────────────────────────────────────

  /** What the lines say was told to whom, by the orchestrator's own calls. */
  function heard(lines, byId, by) {
    for (const line of lines) {
      const to = toldBy(line, byId)
      if (to === null) continue
      const at = Date.parse(line.at) || 0
      if ((told.get(to.row.key)?.at ?? -1) < at) told.set(to.row.key, { by, words: to.words, at })
    }
  }

  return {
    /** `on` is whether the conversation has the page; `store` is the machine's that is drawn. */
    look({ on, store, rows, now }) {
      if (!on) {
        // What happens meanwhile is not played back.
        was = null
        shows(false)
        node.hidden = true
        for (const one of ['has-team', 'team-beside']) classOn(document.body, one, false)
        return
      }
      const all = talk.here(store) ? talk.shown() : []
      const tades = tadesOf(all, rows)
      const tade = tades.find((one) => one.on) ?? tades[0]
      // One being removed is gone while its Undo is held, as it is from the sidebar.
      const here = rowsOfTalk(rows, all, tade.id).filter((row) => !leaving.has(row.key))
      draw({ tade, rows: here, store: talk.store(store), now })
    },
  }

  /** `tade` is who is in front, `rows` the agents that are its, `store` its conversation's. */
  function draw({ tade, rows, store, now }) {
    // Each orchestrator's conversation is a store of its own, and each machine's is.
    if (store !== front) {
      front = store
      was = null
      open = null
      gone = false
    }
    const lines = chatOf(store)
    const byId = new Map(rows.map((row) => [row.id, row]))
    const looked = document.visibilityState !== 'hidden'
    let first = false
    for (const row of looked ? rows : [])
      if (row.group === 'done' && !((kept.seen.get(row.key) ?? 0) >= (row.at ?? 1))) {
        kept.seen.set(row.key, now)
        first = true
      }
    if (first) keepTeam(kept, now)
    const team = teamIn(rows, { ...kept, now, open })
    heard(lines, byId, tade.name)

    const busy = talkOf(store)?.busy === true
    const is = doingOf(team, lines, busy, byId)
    textIn(tile, tade.mono)
    const tone = `team-tile tone-${tade.tone}`
    if (tile.className !== tone) tile.className = tone
    textIn(name, tade.name)
    textIn(state, is.state)
    textIn(doing, is.now)
    const look = `team-boss is-${is.tone}`
    if (boss.className !== look) boss.className = look
    countsIn(counts, team)
    countsIn(barWords, team)

    const shown = gone ? [...team.boxes, ...team.gone] : team.boxes
    keyed(list, shown, (row) => row.key, boxNode, fill)
    // The wire to the last one that needs you is lit all the way down.
    const last = shown.findLastIndex((row) => row.group === 'need')
    for (const [at, item] of [...list.children].entries()) classOn(item, 'is-past', at < last)

    more.hidden = team.gone.length === 0
    textIn(
      more.querySelector('.btn-words'),
      gone ? 'Hide finished earlier' : `${team.gone.length} finished earlier`,
    )
    more.setAttribute('aria-expanded', gone ? 'true' : 'false')
    leave.hidden = team.done === 0 && team.gone.length === 0

    const beside = mediaIs(WIDE) && !mediaIs(SPLIT)
    if (beside) shows(false)
    classOn(document.body, 'team-beside', beside)
    classOn(document.body, 'has-team', beside || shown.length > 0)
    node.hidden = !beside && shown.length === 0

    // Only once the page has the machine's rows: the first ones are where things stood.
    if (!store.had) return
    if (was !== null) fly(flightsIn(was, rows, lines))
    was = momentOf(rows, lines)
  }
}
