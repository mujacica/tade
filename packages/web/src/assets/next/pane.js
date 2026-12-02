// The reading pane: one agent, queued task or request, whole. Its state, what
// it was asked, what was said, what it wants to run, and the presses.
//
// **Words and steps, never a screen of a terminal**: the conversation is the
// harness's own record (`/api/agent`), asked for while somebody is looking and
// sent again only when it moved. A command waiting to be allowed is drawn whole
// above its presses, and where the machine left any of it out the page says how
// much and only offers Deny.

import { shownWhole } from '../acts.js'
import { callIn, callRow, wordsIn } from '../conversation.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { money, shortClockOf } from '../figures.js'
import { checkMark, originSaid, queueSaid, reviewMark, toolNamed } from '../glyphs.js'
import { icon } from '../icons.js'
import { agentPath } from '../routes.js'
import { headActs, press, standing } from './acts.js'
import { answeredThere } from './answer-there.js'
import { GROUPS, MARK_WORDS } from './folds.js'
import { button, foldable, markIn, markOf, sureButton } from './make.js'
import { machineNamed } from './place.js'
import { agoSaid, doingSaid } from './words.js'

/** How often an open agent's conversation is asked for, while somebody looks. */
export const LOOK_MS = 2_500
/** How near the bottom counts as reading the newest line. */
const FOOT = 60
/** What a person said to an agent, longer than this, folds: Tade's framing is long. */
const SENT_FOLDS = 420

/**
 * A conversation's turns, with each run of tool calls put in one fold.
 * A run is named by its first call, so it stays the same fold as it grows.
 */
export function partsOf(turns) {
  const parts = []
  for (const turn of turns) {
    const last = parts.at(-1)
    if (turn.kind !== 'tool') parts.push({ key: turn.id, kind: turn.kind, turn })
    else if (last?.kind === 'steps') last.calls.push(turn)
    else parts.push({ key: `s${turn.id}`, kind: 'steps', calls: [turn] })
  }
  return parts
}

/** What a run of steps says closed: how many, and the failed ones. */
export function stepsSaid(calls) {
  const failed = calls.filter((one) => one.outcome === 'failed').length
  const said = calls.length === 1 ? '1 step' : `${calls.length} steps`
  return failed === 0 ? said : `${said}, ${failed} failed`
}

export function paneOf(ctx) {
  const node = el('main', { class: 'pane', attrs: { id: 'pane', tabindex: '-1' } })
  const head = el('header', { class: 'mh' })
  const back = button('', {
    kind: 'bare back',
    icon: 'back',
    label: 'Back to the list',
    does: () => ctx.back(),
  })
  const title = el('h2')
  const sub = el('span', { class: 'sub' })
  const acts = el('div', { class: 'acts' })
  into(head, back, title, sub, acts)

  const scroll = el('div', {
    class: 'scroll',
    attrs: { tabindex: '0', role: 'region', 'aria-label': 'What was said' },
  })
  const col = el('div', { class: 'col' })
  const facts = el('div', { class: 'facts' })
  const asked = foldable('asked')
  const doing = el('p', { class: 'doing' })
  const talk = el('div', { class: 'talk' })
  const quiet = el('p', { class: 'quiet' })
  const elsewhere = el('p', { class: 'quiet' })
  into(col, facts, asked.node, talk, doing, quiet, elsewhere)
  into(scroll, col)
  const latest = button('Newest', { kind: 'latest', icon: 'chevron', does: () => toFoot() })
  latest.hidden = true

  const decide = decideOf()
  const dock = dockOf()
  const empty = el('p', { class: 'empty pane-empty' })
  into(node, head, scroll, latest, decide.node, dock.node, empty)

  let row = null
  let view = null
  let said = { key: null, rev: null, turns: null, why: null, before: null, taken: 0 }
  let busy = false
  let actsAre = ''

  // ── the bottom of the conversation ────────────────────────────────────────

  let following = true
  const atFoot = () => scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < FOOT
  const toFoot = () => {
    following = true
    scroll.scrollTop = scroll.scrollHeight
    latest.hidden = true
  }
  scroll.addEventListener(
    'scroll',
    () => {
      following = atFoot()
      if (following) latest.hidden = true
    },
    { passive: true },
  )

  // ── what was said ─────────────────────────────────────────────────────────

  function partNode(part) {
    if (part.kind === 'steps') {
      const steps = el('details', { class: 'steps' })
      const line = el('summary')
      into(line, icon('chevron'), el('span', { class: 'steps-said' }))
      into(steps, line, el('div', { class: 'steps-list' }))
      steps.addEventListener('toggle', () => stepsIn(steps))
      return steps
    }
    if (part.kind === 'sent') {
      const fold = foldable('say-you', SENT_FOLDS)
      fold.node.tade = fold
      return fold.node
    }
    return el('div', { class: 'say-it' })
  }

  function stepsIn(steps) {
    const calls = steps.tadeCalls ?? []
    textIn(steps.querySelector('.steps-said'), stepsSaid(calls))
    // A closed run draws none of its calls: a long day is hundreds of them.
    if (!steps.open) return
    keyed(
      steps.lastChild,
      calls,
      (one) => one.id,
      () => callRow(),
      (item, one) => callIn(item, one, null),
    )
  }

  function partIn(item, part) {
    if (part.kind === 'steps') {
      item.tadeCalls = part.calls
      stepsIn(item)
    } else if (part.kind === 'sent') {
      item.tade.say(part.turn.text?.words ?? '')
    } else if (item.tadeSaid !== part.turn.text?.words) {
      item.tadeSaid = part.turn.text?.words
      wordsIn(item, part.turn.text, true)
    }
  }

  async function look() {
    if (busy || row === null || row.kind !== 'task' || row.machine !== '') return
    if (document.visibilityState !== 'visible') return
    busy = true
    const key = row.key
    const path = `/api/agent/${row.id.split('/').map(encodeURIComponent).join('/')}`
    const seen = said.rev === null ? '' : `?seen=${encodeURIComponent(said.rev)}`
    const answer = await ctx.ask('GET', path + seen)
    busy = false
    if (row === null || row.key !== key) return
    if (answer.status !== 200 || answer.body === null) {
      if (said.turns === null) said = { ...said, why: 'The machine did not answer.' }
    } else {
      const talked = answer.body.conversation
      if (talked !== null && talked.turns !== null) {
        said = {
          key,
          rev: talked.rev,
          turns: talked.turns,
          why: null,
          before: talked.before,
          taken: talked.taken,
        }
      } else if (talked === null && said.turns === null) {
        said = {
          ...said,
          why:
            WHY[answer.body.unread] ?? (answer.body.here ? WHY['not read yet'] : WHY['not here']),
        }
      }
    }
    drawTalk()
  }

  const WHY = {
    'not read yet': 'Reading what was said…',
    'could not read': 'What was said is there and could not be read.',
    'not here': 'What was said is not on this machine.',
  }

  function drawTalk() {
    const turns = said.turns ?? []
    const was = scroll.scrollHeight
    keyed(talk, partsOf(turns), (one) => one.key, partNode, partIn)
    const lines = []
    if (said.why !== null) lines.push(said.why)
    else if (said.turns !== null && turns.length === 0) lines.push('Nothing has been said yet.')
    textIn(quiet, lines.join(' '))
    quiet.hidden = lines.length === 0
    const grown = scroll.scrollHeight !== was
    if (following) scroll.scrollTop = scroll.scrollHeight
    else if (grown && said.turns !== null) latest.hidden = atFoot()
  }

  setInterval(() => void look(), LOOK_MS)
  document.addEventListener('visibilitychange', () => void look())

  // ── the presses ───────────────────────────────────────────────────────────

  async function does(verb, typed, where) {
    textIn(where, 'Sending…')
    where.hidden = false
    const came = await press(ctx, row, verb, typed)
    textIn(where, came.said)
    classOn(where, 'is-bad', !came.ok)
    if (came.ok) setTimeout(() => void look(), 400)
    return came.ok
  }

  function decideOf() {
    const box = el('section', {
      class: 'decide',
      attrs: { 'aria-label': 'What it needs from you' },
    })
    const inner = el('div', { class: 'in' })
    const asks = el('h3')
    const cmd = el('pre', {
      class: 'cmdline',
      attrs: { tabindex: '0', 'aria-label': 'What it wants to run' },
    })
    const cut = el('p', { class: 'quiet cut' })
    const line = el('div', { class: 'row-btn' })
    const came = el('p', { class: 'came', attrs: { role: 'status' } })
    came.hidden = true
    const allow = (ok) => {
      if (row?.task?.approval && !line.hidden) void answers(ok)
    }
    /** An answer there may be known minutes later, with another row open by then. */
    async function answers(ok) {
      if (row.machine === '') return does('answer', { allow: ok }, came)
      const key = row.key
      const here = (said) => {
        if (row?.key !== key) return
        textIn(came, said.said)
        classOn(came, 'is-bad', !said.ok)
        came.hidden = false
        draw()
      }
      here(await press(ctx, row, 'answer', { allow: ok }, here))
    }
    const yes = button('Allow once', { kind: 'main', key: 'Y', does: () => allow(true) })
    const no = button('Deny', { key: 'N', does: () => allow(false) })
    into(line, yes, no)
    into(inner, asks, cmd, cut, line, came)
    into(box, inner)
    return {
      node: box,
      came,
      yes: () => {
        if (!box.hidden && !yes.hidden) allow(true)
      },
      no: () => {
        if (!box.hidden && !no.hidden) allow(false)
      },
      reset() {
        came.hidden = true
      },
      update: () => draw(),
    }

    function draw() {
      const task = row?.task ?? null
      const approval = task?.approval ?? null
      box.hidden = row === null || row.group !== 'need'
      if (box.hidden) return
      const can = standing(row, 'answer', ctx.session())
      const command = approval?.command ?? null
      const whole = shownWhole(task)
      textIn(asks, askedSaid(row))
      cmd.hidden = command === null
      textIn(cmd, command?.text ?? '')
      const notes = []
      if (approval !== null && command === null)
        notes.push(`Tade was told the tool, ${approval.tool}, and not what it would do.`)
      if (command !== null && command.notShown > 0)
        notes.push(`${command.notShown} more characters were not sent here.`)
      if (approval !== null && can.kind !== 'yes' && can.why !== '') notes.push(`${can.why}.`)
      else if (approval !== null && !whole) notes.push('You can allow it only at the machine.')
      if (row.kind === 'ask') {
        notes.push('What it says is somebody else’s words.')
        notes.push('Approve it at the machine, or ask Tade to.')
      }
      textIn(cut, notes.join(' '))
      cut.hidden = notes.length === 0
      // One answered from this page already says so, and has no press beside it.
      const answered = answeredThere(row)
      if (answered !== null) {
        textIn(came, answered.said)
        classOn(came, 'is-bad', !answered.ok)
        came.hidden = false
      }
      line.hidden = approval === null || can.kind !== 'yes' || answered !== null
      yes.hidden = !whole
    }
  }

  function dockOf() {
    const box = el('form', { class: 'dock' })
    const why = el('p', { class: 'quiet dock-why' })
    const field = el('div', { class: 'composer' })
    const input = el('textarea', {
      attrs: { rows: '1', 'aria-label': 'Say something to this agent', enterkeyhint: 'send' },
    })
    const send = button('', { kind: 'send', icon: 'send', label: 'Send' })
    send.setAttribute('type', 'submit')
    const came = el('p', { class: 'came', attrs: { role: 'status' } })
    came.hidden = true
    into(field, input, send)
    into(box, field, came, why)
    const kept = new Map()
    const fit = () => {
      // Empty, it is one line by its own rule: nothing hidden has a height to read.
      input.style.height = ''
      if (input.value !== '') input.style.height = `${Math.min(input.scrollHeight, 180)}px`
    }
    const go = async () => {
      const words = input.value
      if (words.trim() === '' || send.disabled || row === null) return
      const key = row.key
      send.disabled = true
      const ok = await does('steer', { said: words }, came)
      send.disabled = false
      if (!ok) return
      kept.delete(key)
      if (row?.key === key) {
        input.value = ''
        fit()
        toFoot()
      }
    }
    box.addEventListener('submit', (event) => {
      event.preventDefault()
      void go()
    })
    input.addEventListener('input', () => {
      kept.set(row?.key, input.value)
      fit()
    })
    input.addEventListener('keydown', (event) => {
      // Enter sends where there is a keyboard with a shift to hold; on a phone it is a new line.
      const keyboard = globalThis.matchMedia?.('(pointer: fine)').matches === true
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing || !keyboard) return
      event.preventDefault()
      void go()
    })
    return {
      node: box,
      focus: () => input.focus(),
      /** Another row: what was typed for it comes back, and what was typed here is kept. */
      reset() {
        input.value = kept.get(row?.key) ?? ''
        came.hidden = true
        fit()
      },
      update() {
        const can = row === null ? { kind: 'no', why: '' } : standing(row, 'steer', ctx.session())
        box.hidden = row === null || row.kind !== 'task' || (can.kind !== 'yes' && can.why === '')
        field.hidden = can.kind !== 'yes'
        why.hidden = can.kind === 'yes'
        textIn(why, can.kind === 'yes' ? '' : `You cannot message it from here: ${can.why}.`)
        const words = row?.task?.approval
          ? 'Or say what to do instead'
          : row?.group === 'need'
            ? 'Answer it'
            : `Message ${row?.name ?? ''}`
        if (input.getAttribute('placeholder') !== words) input.setAttribute('placeholder', words)
      },
    }
  }

  function actsIn() {
    const list = row === null ? [] : headActs(row, ctx.session())
    const is = `${row?.key}|${list.map((one) => `${one.verb}${one.word}`).join(',')}`
    // Rebuilt only when the presses change, so one being asked twice keeps its question.
    if (is === actsAre) return
    actsAre = is
    acts.replaceChildren(
      ...list.map((one) =>
        one.sure
          ? sureButton(one.word, () => void does(one.verb, one.typed, headSaid), {
              sure: `${one.word}? Press again`,
            })
          : button(one.word, { does: () => void does(one.verb, one.typed, headSaid) }),
      ),
    )
  }
  const headSaid = el('p', { class: 'came head-came', attrs: { role: 'status' } })
  headSaid.hidden = true
  head.after(headSaid)

  // ── the facts ─────────────────────────────────────────────────────────────

  const stateMark = markOf('off')
  const stateWord = el('b')
  const factList = el('dl')
  into(facts, into(el('p', { class: 'state' }), stateMark, stateWord), factList)

  function factsIn() {
    markIn(stateMark, row.group)
    textIn(stateWord, stateSaid(row, view.now))
    const list = factsOf(row, view.now)
    keyed(
      factList,
      list,
      (one) => one.key,
      () => into(el('div'), el('dt'), el('dd')),
      (item, one) => {
        textIn(item.firstChild, one.key)
        const held = item.lastChild
        if (one.href === undefined) {
          textIn(held, one.said)
          return
        }
        if (held.firstElementChild === null) {
          held.replaceChildren(
            el('a', { attrs: { rel: 'noreferrer', target: one.out ? '_blank' : null } }),
          )
        }
        held.firstElementChild.setAttribute('href', one.href)
        textIn(held.firstElementChild, one.said)
      },
    )
  }

  return {
    node,
    /** Draw what is open. `now` ages it; a different row starts the reading again. */
    update(next) {
      view = next
      const was = row?.key ?? null
      row = next.row
      const key = row?.key ?? null
      for (const one of [head, scroll]) one.hidden = row === null
      empty.hidden = row !== null
      textIn(empty, next.none)
      if (row === null) {
        latest.hidden = true
        headSaid.hidden = true
      }
      if (key !== was) {
        said = { key, rev: null, turns: null, why: null, before: null, taken: 0 }
        talk.replaceChildren()
        headSaid.hidden = true
        decide.reset()
        dock.reset()
        following = true
        latest.hidden = true
        void look()
      }
      decide.update()
      dock.update()
      actsIn()
      if (row === null) return
      textIn(title, row.name)
      textIn(
        sub,
        row.machine === '' ? row.project : `${row.project} on ${machineNamed(row.machine)}`,
      )
      factsIn()
      const words = wantedSaid(row)
      asked.node.hidden = words === ''
      asked.say(words)
      const now = row.group === 'work' ? doingSaid(row.task?.doing) : ''
      doing.hidden = now === ''
      textIn(doing, now)
      elsewhere.hidden = row.kind !== 'task'
      elsewhereIn(elsewhere, row, said)
      if (key !== was || said.turns === null) drawTalk()
      if (following) scroll.scrollTop = scroll.scrollHeight
    },
    /** The keys the pane answers: allow, deny, and the message box. */
    allow: () => decide.yes(),
    deny: () => decide.no(),
    type: () => dock.focus(),
  }
}

/** Where the rest of a conversation is, and how much was kept back. */
function elsewhereIn(node, row, said) {
  if (node.firstElementChild === null) {
    into(node, el('span'), el('a'))
  }
  const [words, link] = node.children
  const lines = []
  if (row.machine !== '') lines.push(`What it says is on ${row.machine}.`)
  else if (said.before !== null && said.before !== undefined)
    lines.push('These are its newest messages.')
  if (said.taken > 0)
    lines.push(`${said.taken} secret${said.taken === 1 ? ' was' : 's were'} taken out.`)
  textIn(words, lines.length === 0 ? '' : `${lines.join(' ')} `)
  textIn(link, 'Open its whole screen')
  link.setAttribute('href', agentPath(row.id, row.machine))
}

/** What a row needs from you, as the heading over the presses. */
function askedSaid(row) {
  if (row.kind === 'ask') return 'A request from outside'
  if (row.task?.approval) {
    const { tool } = row.task.approval
    const on = row.machine === '' ? '' : ` on ${row.machine}`
    return tool === 'Bash' ? `Run this command${on}?` : `Allow ${toolNamed(tool)}${on}?`
  }
  return row.what
}

/** The state in words, with how long it has been that way. */
function stateSaid(row, now) {
  const word =
    row.group === 'away'
      ? MARK_WORDS.away
      : (GROUPS.find((one) => one.key === row.group)?.word ?? '')
  const ago = agoSaid(row.at, now)
  const said = word === '' ? '' : word[0].toUpperCase() + word.slice(1)
  return ago === '' ? said : `${said}, ${ago === 'now' ? 'just now' : `for ${ago}`}`
}

/** What it was asked to do, in the person's own words; the title where that is all there is. */
function wantedSaid(row) {
  if (row.kind === 'ask') return row.asked.material?.words ?? row.asked.materialSays ?? ''
  const words = row.task?.intent?.words ?? row.task?.title?.words ?? ''
  return row.task?.intent?.more === true ? `${words} …` : words
}

/** The checks in words: red with what is red, and what nobody ran named rather than passed over. */
function checksSaid(checks) {
  if (checks?.state === undefined) return ''
  const failed = checks.failed ?? []
  const missing = checks.missing ?? []
  const parts = []
  if (checks.state !== 'unknown' || missing.length === 0) parts.push(checkMark(checks.state).word)
  if (failed.length > 0) parts.push(`red: ${failed.join(', ')}`)
  if (missing.length > 0) parts.push(`not run: ${missing.join(', ')}`)
  return parts.join(', ')
}

/** The facts under the state: only what is known, each said once. */
export function factsOf(row, now) {
  const list = []
  const add = (key, said, more = {}) => {
    if (said !== null && said !== undefined && said !== '') list.push({ key, said, ...more })
  }
  if (row.group !== 'need' && row.group !== 'work') add('Why', row.what)
  if (row.queued !== null) {
    add('Queue', queueSaid(row.queued.state, shortClockOf))
    for (const one of row.queued.waitsOn ?? []) {
      add(`Waits on ${one.task}`, one.why?.words ?? 'no reason was written down')
    }
  }
  if (row.kind === 'ask') {
    add('From', row.asked.who?.words ?? row.asked.source)
    if (row.asked.url !== null)
      add('Where', row.asked.externalId, { href: row.asked.url, out: true })
    return list
  }
  const task = row.task
  if (task === null) return list
  add('Model', [task.harness, task.model].filter((one) => one !== null && one !== '').join(', '))
  add('Branch', task.branch)
  const checks = checksSaid(task.checks)
  add('Checks', checks)
  if (task.review !== null && task.review !== undefined) {
    const url = task.review.url
    const said = reviewMark(task.review.state).word
    add('Review', said, url === null || url === '' ? {} : { href: url, out: true })
  }
  add('Spent', money(task.spend).said === '—' ? 'not recorded' : money(task.spend).said)
  if (task.origin !== null && task.origin !== undefined) add('Started by', originSaid(task.origin))
  add('Made', `${agoSaid(Date.parse(task.createdAt), now)} ago`.replace('now ago', 'just now'))
  return list
}
