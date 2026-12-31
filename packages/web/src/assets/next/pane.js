// The reading pane: one agent, queued task or request, whole, and the presses. What an agent did
// and says is `agent-work.js`. A command waiting to be allowed is drawn whole above its presses,
// and where any of it was left out the page says how much and only offers Deny.

import { shownWhole } from '../acts.js'
import { keyOf } from '../controls.js'
import { classOn, el, into, keyed, placeholderOn, textIn } from '../dom.js'
import { money, shortClockOf } from '../figures.js'
import { checkMark, originSaid, queueSaid, reviewMark, toolNamed } from '../glyphs.js'
import { icon } from '../icons.js'
import { primaryOf } from '../pane-primary.js'
import { maybes, press, standing, sureOf } from './acts.js'
import { agentHead } from './agent-head-later.js'
import { cleanupAgents, historyOnly, paneActs } from './agent-lifecycle.js'
import { agentMenuOf, composerActs, openSkills, toWhom } from './agent-menu.js'
import { dockRoomOn, phoneNow, seatStop } from './agent-phone.js'
import { menuTrigger } from './agent-row-actions.js'
import { agentWork } from './agent-work.js'
import { askFormOf, commandIn, isOne, pressable } from './asking.js'
import { boxClipOf } from './box-clip.js'
import { fitWords, micOf, NOT_KEPT } from './composer.js'
import { GROUPS, MARK_WORDS, rowMark } from './folds.js'
import { handedFrom, handing, handSaid, handTo, wantSaid } from './hand.js'
import { handButtonOf, handLineOf } from './hand-line.js'
import { button, foldable, markIn, markOf, sureButton, topHeading } from './make.js'
import { paneFrame } from './pane-later.js'
import { HOME, pathOf, shellPlace, timelinePlace, treePlace } from './place.js'
import { dockSendOn, historyOf, saidKeysOf, sendsNow } from './said-keys.js'
import { triggerOn } from './trigger.js'
import { boxesOf, boxName } from './unsent.js'
import { agoSaid, STEER_MOST } from './words.js'

/**
 * Too low for more than one line over the work (`agent.css`): a phone on its side
 * and the Duo's screens too, whose pane under the top bar and the strip is 360 to
 * 450px — two lines of head, the tabs and the box left the work under 72px.
 */
const LOW = '(max-width: 1100px) and (max-height: 700px)'
/** A small Duo on its side or in a tab: as low, and too narrow for that line. */
const LOW_NARROW = '(max-width: 720px) and (max-height: 520px)'
/** Longer than fits beside the presses on that line in two rows. */
const LONG_NAME = 30

export { STEER_MOST }

/** Said over the box of an agent that may have what is in it already. */
export const MAYBE_WENT =
  'This may have been sent already. Look whether it is above before you send it again.'

/** Whether what is typed to an agent can be sent, and why not. */
export function steerSaid(words) {
  const n = words.length - STEER_MOST
  if (n > 0)
    return {
      goes: false,
      said: `${n} character${n === 1 ? '' : 's'} too long to send. Nothing is cut.`,
    }
  return { goes: words.trim() !== '', said: '' }
}

export function paneOf(ctx, frame = paneFrame(ctx)) {
  const { node, none } = frame
  const head = el('header', { class: 'mh' })
  const back = button('', {
    kind: 'bare back',
    icon: 'back',
    label: 'Back to the list',
    does: () => ctx.back(),
  })
  const title = el('h2')
  // Its state in a word, on its tone, and the press onto what is known of it (`aboutOn`).
  const statePill = el('button', { class: 'pill head-state', attrs: { disabled: '' } })
  const sub = el('span', { class: 'sub' })
  // The persona it runs as: a quiet mark, never a banner (`TaskFile.persona`).
  const persona = el('span', { class: 'persona-mark' })
  const acts = el('div', { class: 'acts' })
  const tools = el('div', { class: 'mtools' })
  const search = button('', {
    kind: 'bare',
    icon: 'search',
    label: 'Search this conversation',
    does: () => work.search(),
  })
  const more = menuTrigger(
    button('', { kind: 'bare', icon: 'more', label: 'More about this agent' }),
    (from, edge) => menu.open(row, from, { own: ownActs(), edge }),
  )
  // Tabs as the window's (`laneLabels`); its Timeline is in its menu.
  const tabs = el('nav', { class: 'tree-nav mtabs', attrs: { 'aria-label': 'This agent' } })
  const talking = el('span', {
    class: 'tree-tab on',
    text: 'agent',
    attrs: { 'aria-current': 'page' },
  })
  const terminal = el('a', { class: 'tree-tab to-shells', text: 'terminal' })
  const changes = el('a', { class: 'tree-tab to-changes', text: 'actions' })
  const timeline = el('a', { class: 'tree-tab to-timeline', text: 'Timeline' })
  into(tabs, talking, terminal, changes)
  let runs = null
  let mobile = null
  let stopSeat = null
  /** Its model and thinking, each onto its own list, wherever the head says them. */
  const picks = {
    model: (from) => menu.open(row, from, { own: ownActs(), at: 'model' }),
    thinking: (from) => menu.open(row, from, { own: ownActs(), at: 'thinking' }),
  }
  const runsNow = (task) => {
    // Nothing to hide and no agent open: `agent-head.js` is not read for it.
    if (task === null && runs === null && row?.kind !== 'task') return
    const made = agentHead(() => {
      if (view !== null) pane.update(view)
    })
    if (made === null) return
    if (mobile === null) {
      mobile = made.mobileHeaderOf({
        ctx,
        over,
        head,
        about,
        tools,
        title,
        row: () => row,
        on: picks,
      })
      made.aboutOn(statePill, about)
      // Said now, not at the next paint: a page opened on an agent and one turned
      // into it are drawn the same (`on-agent`), whichever came first.
      mobile.update({ agent: row?.kind === 'task' && !row.queued, open: row?.kind === 'task' })
      seat()
    }
    if (runs === null) {
      runs = made.runsOf(picks)
      acts.before(runs.node)
      stopSeat.before(...runs.box)
    }
    runs.update(task)
  }
  into(tools, search, more)
  into(head, back, title, statePill, persona, sub, tabs, acts, tools)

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
  const aboutName = el('div', { class: 'about-name' })
  const who = el('p', { class: 'about-who' })
  into(aboutBody, who)
  into(about, into(aboutLine, icon('chevron'), aboutName), aboutBody)
  const state = el('p', { class: 'state' })
  const facts = el('div', { class: 'facts' })
  const asked = foldable('asked')
  const notes = el('div', { class: 'about-notes' })

  const boxes = boxesOf(ctx, () => {
    dock.again()
    decide.again()
  })
  const work = agentWork(ctx, { changed: () => row !== null && aroundIn() })
  const menu = agentMenuOf(ctx, {
    report(said, verb, of, ok) {
      if (row?.key === of.key && !node.hidden) saidIn(headSaid, said, ok)
      else ctx.announce(said)
      if (ok && verb === 'remove') boxes.forget(boxName(of.key))
    },
  })
  const decide = decideOf()
  const dock = dockOf()
  const over = into(el('div', { class: 'wtop' }), head, about)
  into(node, over, scroll, work.node, decide.node, work.todo, dock.node, none)
  const todoList = work.todo.lastElementChild
  const low = globalThis.matchMedia?.(LOW)
  low?.addEventListener?.('change', () => {
    if (row === null) return
    seat()
    actsIn()
  })
  // There they take room from the work, so one at a time.
  for (const [one, other] of [
    [about, work.todo],
    [work.todo, about],
  ])
    one.addEventListener('toggle', () => {
      if (one.open && over.classList.contains('is-line')) other.open = false
    })

  let row = null
  let view = null
  let actsAre = ''
  /** The row that had something to ask at the last paint. */
  let asking = null

  function saidIn(where, words, ok) {
    textIn(where, words)
    classOn(where, 'is-bad', !ok)
    where.hidden = words === ''
  }

  /** `to` is the agent, where it is not the open one: `where` is then its own line. */
  async function does(verb, typed, where, key = undefined, to = null) {
    saidIn(where, 'Sending…', true)
    const of = to ?? row
    const mine = of.key
    const came = await press(ctx, of, verb, typed, key)
    // Said on the agent it was about, and nowhere else.
    if (to !== null || row?.key === mine) saidIn(where, came.said, came.ok)
    // Nobody could clear what was typed to one that is gone.
    if (came.ok && verb === 'remove') boxes.forget(boxName(mine))
    return came
  }

  /** The message to each agent that got no answer, with its key. */
  const lost = new Map()
  /** The keys of those in the air, and of those the machine cannot tell about. */
  const inAir = new Set()
  const unsure = new Set()
  /** Sent by a page that was closed, or left, before the answer. */
  const maybeWent = (name) =>
    boxes
      .of(name)
      .waiting()
      .some((one) => !inAir.has(one.key))
  /**
   * Say something to the agent that is open, and have its work show it as sent.
   * Words of the box `name` are written down there first, so a page closed before
   * the answer still knows they may have gone, and by which key.
   */
  async function told(words, where, name, done = '', now = false, files = [], other = null) {
    const to = other ?? row
    const kept = boxes.of(name)
    const typed = boxes.words(name)
    const before = [lost.get(to.key), ...kept.waiting()]
    const was = before.find((one) => one?.words === words && !unsure.has(one.key))
    const key = was?.key ?? keyOf()
    if (was !== undefined) maybes.add(key)
    for (const one of kept.waiting()) if (one.key !== key) kept.drop(one.key)
    const one = { key, words, at: Date.now(), files: 0, maybe: true, state: 'maybe', said: '' }
    if (typed !== '' && kept.keys()?.has(key) === false) kept.add(one)
    const mark = row?.key === to.key ? work.mark() : -1
    inAir.add(key)
    // `now`: read at once, its turn stopped (ctrl+enter or ctrl+s); `files` by id (`steerFiles`).
    const got = await does('steer', { said: words, now, files }, where, key, other)
    inAir.delete(key)
    // Handed to Tade, it is the conversation's to say, and never waited for in its record.
    if (got.handed !== undefined) {
      kept.drop(key)
      if (got.ok && boxes.words(name) === typed) boxes.keep(name, '')
      return got
    }
    // Not known is not the same message again: it may have it, so somebody looks first.
    if (got.lost === true) lost.set(to.key, { words, key })
    else lost.delete(to.key)
    if (got.unsure === true) unsure.add(key)
    if (got.lost !== true && got.unsure !== true) kept.drop(key)
    // What was typed since is kept.
    if (got.ok && boxes.words(name) === typed) boxes.keep(name, '')
    const here = other !== null || row?.key === to.key
    if (here && got.lost === true) saidIn(where, `${got.said} Your words are still here.`, false)
    if (here && got.unsure === true)
      saidIn(where, `${got.said} Look whether it is above before you send it again.`, false)
    if (!got.ok) return got
    work.sent(to.key, words, key, mark)
    if (here && done !== '') saidIn(where, `${done}: ${words}`, true)
    return got
  }

  /** Why an agent takes no message from here, where Tade can take it instead; null where it does. */
  function asleep(of) {
    if (of === null || of.kind !== 'task' || !handing()) return null
    const can = standing(of, 'steer', ctx.session())
    return can.kind !== 'yes' && can.why !== '' ? can.why : null
  }

  /** Words to one that takes none from here, handed to Tade to start it again with them. */
  function throughTade(to, words, came) {
    const want = `${wantSaid('steer', { said: words }, { task: to.id })}. It cannot take a message from the Desk now (${asleep(to)}), so start it again with this, or tell me why it cannot be`
    const got = handTo(handSaid({ project: to.project, want }), to.project)
    handedFrom(to.key, got.key)
    saidIn(came, got.said, got.ok)
    if (got.ok) boxes.keep(boxName(to.key), '')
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
    const form = askFormOf({
      send: (words, name) => told(words, came, name, 'Answered'),
      words: boxes.words,
      keep(name, words) {
        boxes.keep(name, words)
        dock.loose()
      },
    })
    let ended
    const cut = el('p', { class: 'quiet cut' })
    const line = el('div', { class: 'row-btn' })
    const came = el('p', { class: 'came', attrs: { role: 'status' } })
    came.hidden = true
    const allow = (ok) => {
      if (row?.task?.approval && !line.hidden) void does('answer', { allow: ok }, came)
    }
    const yes = button('Allow once', { kind: 'main', key: 'Y', does: () => allow(true) })
    const no = button('Deny', { key: 'N', does: () => allow(false) })
    into(line, yes, no)
    const tade = handButtonOf(ctx, '')
    into(inner, asks, cmd, form.node, form.line, cut, line, tade.node, came)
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
      again: form.again,
      update: () => draw(),
    }

    function draw() {
      const task = row?.task ?? null
      const approval = task?.approval ?? null
      // Only an agent has a conversation to ask from, and only its own.
      const open = row?.kind !== 'task' || approval !== null ? null : work.asked()
      box.hidden = row === null || (row.group !== 'need' && open === null)
      const type = row !== null && standing(row, 'steer', ctx.session()).kind === 'yes'
      const ends = work.ends()
      const askName = (...call) => boxName(row.key, 'ask', ...call)
      // Words for a question that is gone go with it.
      if (ends !== undefined && ends !== ended) boxes.forget(askName(), askName(ends))
      ended = ends
      const name = open === null ? null : askName(open.call)
      const other = form.update(open, open === null ? null : work.askedView(), type, name)
      if (other && maybeWent(name)) saidIn(came, MAYBE_WENT, false)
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
      commandIn(cmd, command?.text ?? '')
      const notes = []
      if (approval !== null && command === null)
        notes.push(`Tade was told the tool, ${approval.tool}, and not what it would do.`)
      if (command !== null && command.notShown > 0)
        notes.push(`${command.notShown} more characters were not sent here.`)
      if (approval !== null && can.kind !== 'yes' && can.why !== '') notes.push(`${can.why}.`)
      else if (approval !== null && !whole)
        notes.push(
          'Not all of it is shown here, so it is allowed only once you have seen it whole.',
        )
      if (row.kind === 'ask') notes.push('What it says is somebody else’s words.')
      if (open !== null) {
        notes.push(
          !type
            ? 'Its agent cannot take a message from here now: Tade can put the question to you and pass your answer on.'
            : !pressable(open)
              ? 'Answer it in the box below.'
              : isOne(open)
                ? 'Press your answer, or write other words below.'
                : 'Pick or write an answer to each, or write to it below.',
        )
      }
      textIn(cut, notes.join(' '))
      cut.hidden = notes.length === 0
      // Its words only say how to answer what has its answers to press: where the
      // room is the conversation's, they and the heading are a screen reader's.
      classOn(box, 'only-how', open !== null && type && pressable(open) && notes.length === 1)
      line.hidden = approval === null || can.kind !== 'yes'
      yes.hidden = !whole
      // What the Desk cannot do itself here, asked of Tade in words.
      const hand = handOf(approval, can, whole, open, type)
      tade.update(
        hand === null ? null : `${row.key}|${hand.what}`,
        () => hand.words,
        row?.project ?? null,
      )
      if (hand !== null) textIn(tade.node.querySelector('.btn-words'), hand.label)
    }

    /** The one thing about this row the Desk hands to Tade, or null. */
    function handOf(approval, can, whole, open, type) {
      if (!handing() || row === null) return null
      const said = (want) => handSaid({ project: row.project, want })
      if (approval !== null && can.kind === 'yes' && !whole)
        return {
          what: 'show',
          label: 'Ask Tade to show all of it',
          words: said(wantSaid('show', {}, { task: row.id })),
        }
      if (row.kind === 'ask')
        return {
          what: 'intake',
          label: 'Ask Tade to approve it',
          words: said(wantSaid('intake', { title: row.name }, { task: row.id })),
        }
      if (open !== null && !type)
        return {
          what: 'question',
          label: 'Ask Tade to put it to you',
          words: said(wantSaid('question', {}, { task: row.id })),
        }
      return null
    }
  }

  function dockOf() {
    const box = el('form', { class: 'dock' })
    const why = el('p', { class: 'quiet dock-why' })
    const field = el('div', { class: 'composer talk-field' })
    const chips = el('div', { class: 'agent-composer-files' })
    const line = el('div', { class: 'talk-row' })
    const input = el('textarea', {
      attrs: { rows: '1', 'aria-label': 'Say something to this agent', enterkeyhint: 'send' },
    })
    const placeholder = placeholderOn(input)
    const send = button('', { kind: 'send', icon: 'send', label: 'Send' })
    dockSendOn(input, send)
    let sendNowShown = false
    const came = el('p', { class: 'came', attrs: { role: 'status' } })
    came.hidden = true
    const long = el('p', { class: 'came', attrs: { role: 'status' } })
    long.hidden = true
    stopSeat = el('span', { class: 'agent-dock-stop' })
    stopSeat.hidden = true
    const put = (words) => {
      input.value = words
      if (row !== null) boxes.keep(boxName(row.key), input.value)
      loose()
      tell()
      fit()
    }
    const mic = micOf({ input, put, say: (w, bad) => saidIn(came, w, !bad) }).node
    // What this agent was sent, back on ↑, ↓ and ctrl+r, as on Tade's box and the window's line.
    const said = saidKeysOf(input, {
      history: () => historyOf(work.said()),
      put,
      send: () => void go(),
    })
    // What this agent can be asked for by name, listed on a slash.
    const slash = triggerOn(input, {
      opens: /^\s*\//,
      sources: (list) => [
        list.slashOf(
          ctx,
          () => `/api/agent/${row.id.split('/').map(encodeURIComponent).join('/')}/skills`,
        ),
      ],
      over: field,
      put,
      failed: (why) => saidIn(came, why, false),
    })
    const files = boxClipOf(ctx, came).intoRow(field, line, chips, input, mic, stopSeat, send)
    into(field, chips, line)
    const loosely = el('p', { class: 'quiet', text: NOT_KEPT, attrs: { role: 'status' } })
    const loose = () => {
      loosely.hidden = !boxes.isLoose(boxName(row?.key))
    }
    const foot = el('p', { class: 'dock-foot' })
    into(box, field, said.node, long, came, loosely, why, foot)
    dockRoomOn(box)
    const draftOf = (key) => boxes.words(boxName(key))
    const fit = () => fitWords(field, input)
    const go = async (now = false) => {
      const words = input.value
      if (!steerSaid(words).goes || send.disabled || row === null) return
      slash.close()
      const to = row
      if (asleep(to) !== null) {
        if (throughTade(to, words, came).ok) {
          input.value = ''
          fit()
        }
        return
      }
      send.disabled = true
      const got = await files.send((ids) => told(words, came, boxName(to.key), '', now, ids))
      send.disabled = false
      if (!got.ok) return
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
    input.addEventListener('input', (event) => {
      said.typed()
      put(input.value)
      slash.typed(event)
    })
    const tell = () => {
      const can = steerSaid(input.value)
      saidIn(long, can.said, false)
      classOn(send, 'is-quiet', !can.goes)
      sendNowShown = can.goes && row?.group === 'work' && asleep(row) === null
    }
    input.addEventListener('keydown', (event) => {
      if (slash.key(event) || said.key(event)) return
      // Enter sends where there is a shift to hold (on a phone a new line); ctrl+enter, read now:
      // on an empty box, what it was told and has not read yet (`hurry`).
      const fine = globalThis.matchMedia?.('(pointer: fine)').matches === true
      const now = sendsNow(event)
      if (!now && (event.key !== 'Enter' || event.shiftKey || event.isComposing || !fine)) return
      event.preventDefault()
      void (now && input.value.trim() === '' && row ? does('hurry', {}, came) : go(now))
    })
    return {
      node: box,
      focus: () => input.focus(),
      skills: () => openSkills(input, put, slash),
      composing: () => !field.hidden,
      sendNow: () => void go(true),
      sendNowShown: () => sendNowShown,
      /** More words for one agent, after what is in its box already. */
      put(key, words) {
        const was = draftOf(key).trimEnd()
        boxes.keep(boxName(key), was === '' ? words : `${was}\n${words}`)
        if (row?.key === key) this.reset()
      },
      loose,
      again() {
        if (input.value !== draftOf(row?.key)) this.reset()
      },
      reset() {
        slash.close()
        input.value = draftOf(row?.key)
        came.hidden = true
        loose()
        if (maybeWent(boxName(row?.key))) saidIn(came, MAYBE_WENT, false)
        tell()
        fit()
      },
      foot(now) {
        const said = row?.kind === 'task' ? (agentHead()?.footOf(row.task, now) ?? '') : ''
        textIn(foot, said)
        foot.hidden = said === ''
      },
      update() {
        const can = row === null ? { kind: 'no', why: '' } : standing(row, 'steer', ctx.session())
        const live = row?.kind === 'task' && !historyOnly(row)
        box.hidden = !live || (can.kind !== 'yes' && can.why === '')
        const tade = asleep(row) !== null
        field.hidden = can.kind !== 'yes' && !tade
        why.hidden = can.kind === 'yes'
        textIn(
          why,
          can.kind === 'yes'
            ? ''
            : tade
              ? `It takes no message from here now (${can.why}), so yours goes to Tade, which starts it again with it.`
              : `You cannot message it from here: ${can.why}.`,
        )
        // Where it goes through Tade the box says so too, so a screen too low for
        // the line under it (`is-via`, agent.css) still says where words go.
        classOn(why, 'is-via', tade)
        const through = tade ? ' through Tade' : ''
        const words = row?.task?.approval
          ? `Or say what to do instead${through}`
          : row?.group === 'need'
            ? `Answer it${through}`
            : `Message ${toWhom(row, through)}`
        placeholder(words, row?.group === 'need' || row?.task?.approval ? 'Answer' : 'Message')
        tell()
      },
    }
  }

  /** On a low screen: the name, the state and the to-do list on the line of the presses. */
  function seat() {
    // An agent's alone: a queued one's fold is hidden, and its title would go with it.
    const one =
      row?.kind === 'task' &&
      !row.queued &&
      low?.matches === true &&
      globalThis.matchMedia?.('(min-width: 721px)').matches === true
    classOn(over, 'is-long', one && row.name.length > LONG_NAME)
    // **Where each part stands is said again on every call**, never only on a
    // change: the head may be read after the line was laid out (`agent-head.js`),
    // and a page turned into this shape is drawn as one that opened in it.
    classOn(over, 'is-line', one)
    // What it asks is laid out close there, and scrolls in itself (`agent.css`).
    classOn(decide.node, 'is-tight', one || globalThis.matchMedia?.(LOW_NARROW).matches === true)
    if (one) {
      if (title.parentNode !== aboutName) aboutName.prepend(title)
      if (over.firstChild !== about) over.prepend(about, work.todo)
      if (aboutBody.parentNode !== over) over.append(aboutBody, todoList)
    } else {
      if (title.parentNode === aboutName && mobile === null) back.after(title)
      // Off the line, its fold goes back under the head, where it first stood.
      if (over.firstChild === about) {
        headSaid.after(about)
        decide.node.after(work.todo)
      }
      if (aboutBody.parentNode !== about) about.append(aboutBody)
      if (todoList.parentNode !== work.todo) work.todo.append(todoList)
    }
    // Its own head takes the title back off the line, so after the line moved.
    mobile?.seat(one)
  }

  /** What can be done to it. Closing one for good is in the machine's menu, where there is one. */
  const listed = () => paneActs(row, ctx.session())
  /** The one press its head offers, for the state it is in; everything else is in its menu. */
  const kept = (list) => primaryOf(row, list)

  /** What its menu has that its head does not. */
  function ownActs() {
    const list = row === null ? [] : listed()
    const line = over.classList.contains('is-line')
    const links = [...(line || phoneNow() ? [terminal, changes] : []), timeline]
      .filter((one) => !one.hidden && row?.kind === 'task')
      .map((one) => ({ word: one.textContent, href: one.getAttribute('href') }))
    const find = { word: 'Search this conversation', does: () => work.search() }
    const composing = row?.kind === 'task' && !row.queued && !dock.node.hidden && dock.composing()
    const extras = composing ? composerActs(dock) : []
    return [
      ...links,
      ...extras,
      ...(line && over.classList.contains('is-long') && !search.hidden ? [find] : []),
      ...list.filter((one) => one !== kept(list) && (!row?.queued || one.verb !== 'queue')),
    ]
  }

  const primaryOpts = (one) => ({
    kind: `head-primary${one.verb === 'stop' ? ' is-stop talk-stop' : ''}`,
    icon: one.verb === 'stop' ? 'stop' : undefined,
    label: one.word,
  })

  function actsIn() {
    const all = row === null ? [] : listed()
    const line = over.classList.contains('is-line')
    const one = kept(all)
    const list = one === null ? [] : [one]
    more.hidden = row === null || !(menuOf(row) || line || all.length > list.length)
    const phone = phoneNow()
    const is = `${row?.key}|${line}|${phone}|${row?.task?.finished}|${list.map((one) => `${one.verb}${one.word}`).join(',')}`
    // Only when they change, so one being asked twice keeps its question.
    if (is === actsAre) return
    actsAre = is
    const presses = list.map((one) =>
      one.sure
        ? sureButton(one.word, () => void does(one.verb, one.typed, headSaid), {
            ...primaryOpts(one),
            sure: sureOf(one.verb, one.word, row.task),
          })
        : button(one.word, {
            ...primaryOpts(one),
            does: () => void does(one.verb, one.typed, headSaid),
          }),
    )
    seatStop(acts, stopSeat, list, presses)
  }
  const headSaid = el('p', { class: 'came head-came', attrs: { role: 'status' } })
  headSaid.hidden = true
  head.after(headSaid)
  /** What came of the last press on this one that went to Tade. */
  const handLine = handLineOf(ctx)
  handLine.node.classList.add('head-came')
  headSaid.after(handLine.node)

  /** Whether its own menu can be asked for: an agent's. */
  const menuOf = (one) => one.kind === 'task'

  const stateMark = markOf('off')
  const stateWord = el('b')
  const factList = el('dl')
  into(state, stateMark, stateWord)
  into(facts, factList)

  function factsIn() {
    markIn(stateMark, rowMark(row))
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

  /** An agent's facts are in the fold over its work. */
  function placeIn(agent) {
    const want = agent ? aboutBody : col
    if (facts.parentNode !== want) {
      if (agent) into(aboutName, state)
      else col.append(state)
      into(want, facts, asked.node, notes)
    }
  }

  /** What follows from the work having been read: what is not told, and what it waits on. */
  function aroundIn() {
    pillIn(statePill, row, row.kind === 'task' ? work.doing() : null)
    dock.foot(Date.now())
    decide.update()
    seat()
    actsIn()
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

  const pane = {
    node,
    /** Draw what is open. `now` ages it; a different row starts the reading again. */
    update(next) {
      view = next
      const was = row?.key ?? null
      row = next.row
      const key = row?.key ?? null
      const agent = row?.kind === 'task' && !row.queued
      mobile?.update({ agent, open: row?.kind === 'task' })
      head.hidden = row === null
      about.hidden = !agent
      work.node.hidden = !agent
      scroll.hidden = row === null || agent
      frame.show(next)
      topHeading(title, next.alone)
      if (key !== was) {
        headSaid.hidden = true
        about.open = false
        decide.reset()
        dock.reset()
      }
      if (row !== null) {
        textIn(title, row.name)
        textIn(sub, row.project)
        // The persona it was told as, a quiet mark beside its project: never a
        // banner, and nothing to dismiss (`TaskFile.persona`).
        const told = row.task?.persona ?? ''
        textIn(persona, told === '' ? '' : `as ${told}`)
        persona.hidden = told === ''
        if (told === '') persona.removeAttribute('title')
        else persona.setAttribute('title', `It runs as the persona ${told}`)
        textIn(who, row.project)
        placeIn(agent)
        factsIn()
        const words = wantedSaid(row)
        asked.node.hidden = words === ''
        asked.say(words)
        seat()
        tabs.hidden = !agent
        changes.hidden = !agent
        if (agent) changes.setAttribute('href', changesOf(row))
        runsNow(agent ? row.task : null)
        timeline.hidden = !agent
        if (agent) timeline.setAttribute('href', pathOf(timelinePlace(row.project, row.id)))
        // Its own screen first, and the terminals where it works beside it.
        terminal.hidden = !agent || historyOnly(row)
        if (agent) {
          terminal.setAttribute('href', pathOf(shellPlace(row.project, row.id)))
          // What is spoken starts with what is shown, the tab's own word.
          terminal.setAttribute('aria-label', `terminal of ${row.name ?? row.id}`)
        }
      } else {
        tabs.hidden = true
        runsNow(null)
      }
      handLine.update(row?.key ?? null)
      // Before the work is drawn, so what is over and under it has its room already.
      dock.update()
      dock.foot(Date.now())
      actsIn()
      menu.update(row)
      work.update({ ...next, row: agent ? row : null }, true)
      if (row === null) decide.update()
      else aroundIn()
    },
    /** The pane is not on the screen: nothing is followed. */
    rest: () => {
      mobile?.rest()
      if (view !== null) work.update({ ...view, row: row?.kind === 'task' ? row : null }, false)
    },
    /** The keys the pane answers. */
    allow: () => decide.yes(),
    deny: () => decide.no(),
    type: () => dock.focus(),
    put: (key, words) => dock.put(key, words),
    /**
     * Its box, drawn somewhere else (`team-graph.js`): the same draft, and the same way of sending
     * it. `say` puts what came of it in `came`, and keeps the words where they did not go.
     */
    boxFor: {
      asleep,
      goes: steerSaid,
      words: (key) => boxes.words(boxName(key)),
      keep(key, words) {
        boxes.keep(boxName(key), words)
        if (row?.key === key) dock.again()
      },
      async say(to, words, came) {
        const got =
          asleep(to) !== null
            ? throughTade(to, words, came)
            : await told(words, came, boxName(to.key), '', false, [], to)
        if (row?.key === to.key) dock.again()
        return got
      },
    },
    search: (words) => work.search(words),
    cleanup: (rows) => cleanupAgents(ctx, rows, (key) => boxes.forget(boxName(key))),
    rowMenu: (one, href, from, edge) => menu.open(one, from, { href, edge }),
    rowQuick: (one, action, from) => void menu.quick(one, action, from),
    menu: () => {
      if (row !== null && !more.hidden) menu.open(row, more, { own: ownActs() })
    },
  }
  return pane
}

/** What its work has changed, on the screen for that. */
const changesOf = (row) => pathOf(treePlace(HOME, { project: row.project, of: row.id }, 'changes'))

/** What a row needs from you, as the heading over the presses. */
function askedSaid(row) {
  if (row.kind === 'ask') return 'A request from outside'
  if (row.task?.approval) {
    const { tool } = row.task.approval
    return tool === 'Bash' ? 'Run this command?' : `Allow ${toolNamed(tool)}?`
  }
  return row.what
}

/** The state in words, with how long it has been that way. */
function stateSaid(row, now) {
  const word = GROUPS.find((one) => one.key === row.group)?.word ?? ''
  const ago = agoSaid(row.at, now)
  const said = word === '' ? '' : word[0].toUpperCase() + word.slice(1)
  return ago === '' ? said : `${said}, ${ago === 'now' ? 'just now' : `for ${ago}`}`
}

/** What it was asked to do, in the person's own words, or its title. */
function wantedSaid(row) {
  if (row.kind === 'ask') return row.asked.material?.words ?? row.asked.materialSays ?? ''
  const words = row.task?.intent?.words ?? row.task?.title?.words ?? ''
  return row.task?.intent?.more === true ? `${words} …` : words
}

/** The checks in words: what is red, and what nobody ran. */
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

/** The facts under the state: only what is known. */
/** The tone of each state's pill in an agent's head; the rest are drawn quiet. */
const PILL_TONES = {
  need: 'is-need',
  work: 'is-work',
  stall: 'is-work',
  fail: 'is-fail',
  done: 'is-done',
}

/** Its state in a word, on its tone (`MARK_WORDS`), or what it is doing now; nothing for none. */
export function pillIn(node, row, doing = null) {
  const group = rowMark(row)
  const word = MARK_WORDS[group] ?? ''
  textIn(node, doing?.what ?? (word === '' ? '' : word.charAt(0).toUpperCase() + word.slice(1)))
  node.className = `pill head-state ${PILL_TONES[group] ?? ''}`.trim()
}

export function factsOf(row, now) {
  const list = []
  const add = (key, said, more = {}) => {
    if (said !== null && said !== undefined && said !== '') list.push({ key, said, ...more })
  }
  if (row.group !== 'need' && row.group !== 'work') add('Why', row.what)
  for (const [at, one] of (row.docs ?? []).entries()) {
    const href = pathOf({ ...HOME, task: one.id })
    add(at === 0 ? 'Wrote' : `Wrote (${at + 1})`, `${one.name}, to decide`, { href })
  }
  if (row.queued !== null) {
    // The queue's own sentence is often the row's Why already: said once.
    const queue = queueSaid(row.queued.state, shortClockOf)
    if (queue.toLowerCase() !== (row.what ?? '').toLowerCase()) add('Queue', queue)
    // What it waits for, each a way to that task, with the reason somebody gave.
    const open = row.queued.state.kind === 'waiting' ? row.queued.state.on : []
    for (const one of row.queued.waitsOn ?? []) {
      const name = one.task.startsWith(`${row.project}/`)
        ? one.task.slice(row.project.length + 1)
        : one.task
      const why = one.why?.words || 'no reason was written down'
      add(
        `Waits for ${name}`,
        open.includes(one.task) ? why : `finished: ${why}`,
        one.task.includes(':') ? {} : { href: pathOf({ ...HOME, task: one.task }) },
      )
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
  // The model alone, never the harness: there is one, and it is Tade's business.
  add('Model', task.model ?? '')
  add('Told as', task.persona ?? '')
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

export { primaryOf }
