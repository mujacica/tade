// The reading pane: one agent, queued task or request, whole. Its state, what
// it was asked, what was said, what it wants to run, and the presses.
//
// What an agent did and says is `agent-work.js`. A command waiting to be allowed
// is drawn whole above its presses, and where the machine left any of it out the
// page says how much and only offers Deny.

import { shownWhole } from '../acts.js'
import { keyOf } from '../controls.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { money, shortClockOf } from '../figures.js'
import { checkMark, originSaid, queueSaid, reviewMark, toolNamed } from '../glyphs.js'
import { icon } from '../icons.js'
import { agentPath } from '../routes.js'
import { isOver, UNSENT_KEY } from '../unsent.js'
import { headActs, press, standing } from './acts.js'
import { agentMenuOf } from './agent-menu.js'
import { agentWork } from './agent-work.js'
import { answeredThere } from './answer-there.js'
import { askFormOf, isOne, pressable } from './asking.js'
import { NOT_KEPT } from './composer.js'
import { GROUPS, MARK_WORDS } from './folds.js'
import { button, foldable, markIn, markOf, sureButton, topHeading } from './make.js'
import { HOME, machineNamed, pathOf, shellPlace, treePlace } from './place.js'
import { unsentOf } from './unsent.js'
import { agoSaid, STEER_MOST } from './words.js'

export { STEER_MOST }

/** Said over the box of an agent that may have what is in it already. */
export const MAYBE_WENT =
  'This may have been sent already. Look whether it is above before you send it again.'

/** What the send press says about what is typed to an agent: whether it goes, and why not. */
export function steerSaid(words) {
  const n = words.length - STEER_MOST
  if (n > 0)
    return {
      goes: false,
      said: `${n} character${n === 1 ? '' : 's'} too long to send. Nothing is cut.`,
    }
  return { goes: words.trim() !== '', said: '' }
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
  const tools = el('div', { class: 'mtools' })
  const search = button('', {
    kind: 'bare',
    icon: 'search',
    label: 'Search this conversation',
    does: () => work.search(),
  })
  const more = button('', {
    kind: 'bare',
    icon: 'more',
    label: 'More about this agent',
    does: () => menu.open(row),
  })
  const changes = el('a', { class: 'btn to-changes', text: 'Changes' })
  const terminal = el('a', { class: 'btn', text: 'Terminal' })
  into(tools, search, more)
  into(head, back, title, sub, tools, acts)

  /** A queued task or a request, which has no work to show. */
  const scroll = el('div', {
    class: 'scroll',
    attrs: { tabindex: '0', role: 'region', 'aria-label': 'What it is' },
  })
  const col = el('div', { class: 'col' })
  into(scroll, col)
  /** An agent: what is known of it folds over its work. */
  const about = el('details', { class: 'about' })
  const aboutLine = el('summary')
  const aboutBody = el('div', {
    class: 'about-body scrolls',
    attrs: { tabindex: '0', role: 'region', 'aria-label': 'What is known of it' },
  })
  into(about, into(aboutLine, icon('chevron')), aboutBody)

  const state = el('p', { class: 'state' })
  const facts = el('div', { class: 'facts' })
  const asked = foldable('asked')
  const notes = el('div', { class: 'about-notes' })
  const elsewhere = el('p', { class: 'quiet' })

  const work = agentWork(ctx, { changed: () => row !== null && aroundIn() })
  const menu = agentMenuOf(ctx, {
    done(said, verb, of) {
      saidIn(headSaid, said, true)
      if (verb === 'remove') unsentTo(of.key).forget()
    },
  })
  const decide = decideOf()
  const dock = dockOf()
  const empty = el('p', { class: 'empty pane-empty' })
  into(node, head, about, scroll, work.node, decide.node, work.todo, dock.node, empty, menu.node)

  let row = null
  let view = null
  let actsAre = ''
  /** The row that had something to ask at the last paint. */
  let asking = null

  // ── the presses ───────────────────────────────────────────────────────────

  function saidIn(where, words, ok) {
    textIn(where, words)
    classOn(where, 'is-bad', !ok)
    where.hidden = words === ''
  }

  async function does(verb, typed, where, key = keyOf()) {
    saidIn(where, 'Sending…', true)
    const mine = row.key
    const came = await press(ctx, row, verb, typed, undefined, key)
    // Said on the agent it was about, and nowhere else.
    if (row?.key === mine) saidIn(where, came.said, came.ok)
    // One that is gone can be told nothing, and nobody could clear what was typed to it.
    if (came.ok && verb === 'remove') unsentTo(mine).forget()
    return came
  }

  /** What this browser keeps of what was typed to one agent. */
  const unsentTo = (key) => unsentOf(`agent:${key}`, () => ctx.session()?.device ?? null)
  /** The message to each agent that got no answer, and its key: sent again as it is, it is the same one. */
  const lost = new Map()
  /** The keys of those in the air, and of those the machine cannot tell about. */
  const inAir = new Set()
  const unsure = new Set()
  /**
   * Say something to the agent that is open, and have its work show it as sent.
   * `kept` is where it is written down before it is asked, so a page closed
   * before the answer still knows it may have gone, and by which key.
   */
  async function told(words, where, { done = '', kept = null } = {}) {
    const to = row
    const before = [lost.get(to.key), ...(kept?.waiting() ?? [])]
    const was = before.find((one) => one?.words === words && !unsure.has(one.key))
    const key = was?.key ?? keyOf()
    for (const one of kept?.waiting() ?? []) if (one.key !== key) kept.drop(one.key)
    const one = { key, words, at: Date.now(), files: 0, maybe: true, state: 'maybe', said: '' }
    if (kept !== null && kept.keys()?.has(key) === false) kept.add(one)
    const mark = work.mark()
    inAir.add(key)
    const got = await does('steer', { said: words }, where, key)
    inAir.delete(key)
    // Not known is not the same message again: it may have it, so somebody looks first.
    if (got.lost === true) lost.set(to.key, { words, key })
    else lost.delete(to.key)
    if (got.unsure === true) unsure.add(key)
    if (got.lost !== true && got.unsure !== true) kept?.drop(key)
    const here = row?.key === to.key
    if (here && got.lost === true)
      saidIn(
        where,
        'The machine is not answering. Your words are still here: send them again.',
        false,
      )
    if (here && got.unsure === true)
      saidIn(where, `${got.said} Look whether it is above before you send it again.`, false)
    if (!got.ok) return got
    work.sent(to.key, words, key, mark)
    if (here && done !== '') saidIn(where, `${done}: ${words}`, true)
    return got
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
    const form = askFormOf({ send: (words) => told(words, came, { done: 'Answered' }) })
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
    into(inner, asks, cmd, form.node, form.line, cut, line, came)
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
      const open = row === null || approval !== null ? null : work.asked()
      box.hidden = row === null || (row.group !== 'need' && open === null)
      const type = row !== null && standing(row, 'steer', ctx.session()).kind === 'yes'
      form.update(box.hidden ? null : open, open === null ? null : work.askedView(), type, row?.key)
      if (box.hidden) return
      const can = standing(row, 'answer', ctx.session())
      const command = approval?.command ?? null
      const whole = shownWhole(task)
      textIn(
        asks,
        open === null
          ? askedSaid(row)
          : open.plan === null
            ? 'It asks you'
            : 'Its plan waits for you',
      )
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
      if (open !== null) {
        notes.push(
          !type
            ? 'Answer it at the machine, or in its whole screen.'
            : !pressable(open)
              ? 'Answer it in the box below.'
              : isOne(open)
                ? 'Press your answer, or write other words below.'
                : 'Pick or write an answer to each, or write to it below.',
        )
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
    const long = el('p', { class: 'came', attrs: { role: 'status' } })
    long.hidden = true
    into(field, input, send)
    /** What this browser would not keep, by agent: there while this page is open, and nowhere else. */
    const loose = new Map()
    const loosely = el('p', { class: 'quiet', text: NOT_KEPT, attrs: { role: 'status' } })
    loosely.hidden = true
    into(box, field, long, came, loosely, why)
    const draftOf = (key) => loose.get(key) ?? unsentTo(key).draft().words
    const keep = (key, words) => {
      const there = unsentTo(key)
      if (there.setDraft(words, 0) || words === '') loose.delete(key)
      else loose.set(key, words)
      // Cleared, one that may have gone is cleared with it.
      if (words === '') for (const one of there.waiting()) there.drop(one.key)
      if (row?.key === key) loosely.hidden = !loose.has(key)
    }
    const fit = () => {
      // Empty, it is one line by its own rule: nothing hidden has a height to read.
      input.style.height = ''
      if (input.value !== '') input.style.height = `${Math.min(input.scrollHeight, 180)}px`
    }
    const go = async () => {
      const words = input.value
      if (!steerSaid(words).goes || send.disabled || row === null) return
      const to = row
      send.disabled = true
      const got = await told(words, came, { kept: unsentTo(to.key) })
      send.disabled = false
      if (!got.ok) return
      // What was typed since is kept.
      if (draftOf(to.key) === words) keep(to.key, '')
      if (row?.key === to.key && input.value === words) {
        input.value = ''
        came.hidden = true
        fit()
      }
    }
    box.addEventListener('submit', (event) => {
      event.preventDefault()
      void go()
    })
    input.addEventListener('input', () => {
      if (row !== null) keep(row.key, input.value)
      tell()
      fit()
    })
    const tell = () => {
      const can = steerSaid(input.value)
      saidIn(long, can.said, false)
      classOn(send, 'is-quiet', !can.goes)
    }
    // What is typed to an agent is kept past the page (`unsent.js`), but not by
    // every browser, and not once it is full.
    globalThis.addEventListener('beforeunload', (event) => {
      if ([...loose.values()].some((words) => words.trim() !== '')) event.preventDefault()
    })
    // Another tab sent it, cleared it or typed on: this box is the same one.
    globalThis.addEventListener('storage', (event) => {
      if (event.key !== null && event.key !== UNSENT_KEY) return
      if (row === null || isOver() || input.value === draftOf(row.key)) return
      input.value = draftOf(row.key)
      tell()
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
      /** More words for one agent, after what is in its box already. Sent on a press alone. */
      put(key, words) {
        const was = draftOf(key).trimEnd()
        keep(key, was === '' ? words : `${was}\n${words}`)
        if (row?.key === key) this.reset()
      },
      /** Another row: what was typed for it comes back, and what was typed here is kept. */
      reset() {
        input.value = row === null ? '' : draftOf(row.key)
        came.hidden = true
        loosely.hidden = row === null || !loose.has(row.key)
        // Sent by a page that was closed, or left, before it was answered.
        if (
          row !== null &&
          unsentTo(row.key)
            .waiting()
            .some((one) => !inAir.has(one.key))
        )
          saidIn(came, MAYBE_WENT, false)
        tell()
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
    // Closing one for good is in its menu, where there is a menu.
    const list =
      row === null
        ? []
        : headActs(row, ctx.session()).filter((one) => one.verb !== 'remove' || !menuOf(row))
    const is = `${row?.key}|${list.map((one) => `${one.verb}${one.word}`).join(',')}`
    // Rebuilt only when the presses change, so one being asked twice keeps its question.
    if (is === actsAre) return
    actsAre = is
    // With the presses, so on a phone the head has one row of them.
    acts.replaceChildren(
      changes,
      terminal,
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

  /** Whether its own menu can be asked for: an agent on this machine. */
  const menuOf = (one) => one.kind === 'task' && one.machine === ''

  // ── the facts ─────────────────────────────────────────────────────────────

  const stateMark = markOf('off')
  const stateWord = el('b')
  const factList = el('dl')
  into(state, stateMark, stateWord)
  into(facts, factList)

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

  /** An agent's facts are in the fold over its work; anything else's are all there is to read. */
  function placeIn(agent) {
    const want = agent ? aboutBody : col
    if (facts.parentNode !== want) {
      if (agent) into(aboutLine, state)
      else col.append(state)
      into(want, facts, asked.node, notes, elsewhere)
    }
  }

  /** What follows from the work having been read: what is not told, and what it waits on. */
  function aroundIn() {
    decide.update()
    // On a screen too short for all of it, what it asks is what is seen first.
    // Its question comes a moment after the row, so it is seen again then.
    const whole = work.asked() === null ? '' : ' whole'
    const asks = decide.node.hidden ? null : `${row.key}${whole}`
    if (asks !== null && asks !== asking) node.scrollTop = node.scrollHeight
    asking = asks
    search.hidden = row.kind !== 'task' || !work.searches()
    const taken = work.taken()
    const lines = row.kind === 'task' ? work.cannot() : []
    if (taken > 0) lines.push(`${taken} secret${taken === 1 ? ' was' : 's were'} taken out.`)
    keyed(
      notes,
      lines.map((said, at) => ({ said, at })),
      (one) => `${one.at}`,
      () => el('p', { class: 'quiet' }),
      (line, one) => textIn(line, one.said),
    )
    notes.hidden = lines.length === 0
  }

  return {
    node,
    /** Draw what is open. `now` ages it; a different row starts the reading again. */
    update(next) {
      view = next
      const was = row?.key ?? null
      row = next.row
      const key = row?.key ?? null
      const agent = row?.kind === 'task'
      head.hidden = row === null
      about.hidden = !agent
      work.node.hidden = !agent
      scroll.hidden = row === null || agent
      empty.hidden = row !== null
      textIn(empty, next.none)
      topHeading(title, next.alone)
      // Nothing to title the page by but that it is not here.
      if (next.alone && row === null && next.none !== '') empty.setAttribute('role', 'heading')
      else empty.removeAttribute('role')
      topHeading(empty, next.alone && row === null && next.none !== '')
      if (key !== was) {
        headSaid.hidden = true
        about.open = false
        decide.reset()
        dock.reset()
      }
      if (row !== null) {
        textIn(title, row.name)
        const on = row.machine === '' ? '' : ` on ${machineNamed(row.machine)}`
        textIn(sub, `${row.project}${on}`)
        placeIn(agent)
        factsIn()
        const words = wantedSaid(row)
        asked.node.hidden = words === ''
        asked.say(words)
        elsewhere.hidden = !agent
        elsewhereIn(elsewhere, row)
        more.hidden = !menuOf(row)
        changes.hidden = !agent
        if (agent) changes.setAttribute('href', changesOf(row))
        // A shell where it works, on this machine alone.
        terminal.hidden = !agent || row.machine !== ''
        if (agent) terminal.setAttribute('href', pathOf(shellPlace(row.project, row.id)))
      }
      // Before the work is drawn, so what is over and under it has its room already.
      dock.update()
      actsIn()
      menu.update(row)
      work.update({ ...next, row: agent ? row : null }, true)
      if (row === null) decide.update()
      else aroundIn()
    },
    /** The pane is not on the screen: nothing is followed. */
    rest: () => {
      if (view !== null) work.update({ ...view, row: row?.kind === 'task' ? row : null }, false)
    },
    /** The keys the pane answers: allow, deny, the message box, the search and the menu. */
    allow: () => decide.yes(),
    deny: () => decide.no(),
    type: () => dock.focus(),
    put: (key, words) => dock.put(key, words),
    search: () => work.search(),
    menu: () => {
      if (row !== null && menuOf(row)) menu.open(row)
    },
  }
}

/** What its work has changed, on the screen for that. */
const changesOf = (row) =>
  pathOf(treePlace(HOME, { project: row.project, of: row.id, on: row.machine }, 'changes'))

/** Where the rest of it is. */
function elsewhereIn(node, row) {
  if (node.firstElementChild === null) into(node, el('a', { text: 'Open its whole screen' }))
  node.firstElementChild.setAttribute('href', agentPath(row.id, row.machine))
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
  for (const [at, one] of (row.docs ?? []).entries()) {
    const href = pathOf({ ...HOME, task: one.id, machine: one.machine })
    add(at === 0 ? 'Wrote' : `Wrote (${at + 1})`, `${one.name}, to decide`, { href })
  }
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
