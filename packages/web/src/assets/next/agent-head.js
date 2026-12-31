// An agent drawn as the window draws its lane, from `TaskRow.vitals`: the
// banner, the header's model, thinking and context, its steps folded, what it
// is doing (`Thinking · 36s`, `turn 15m 10s`) and the line under its box
// (`worked 15m 10s · ↑ 4.0M ↓ 78k tokens`). Read when an agent is first opened
// (`agent-head-later.js`); `test/desk-agent-head.test.ts`.

import { kindOf, runSummary, standsAlone, tokensSaid, took } from '../call-words.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { agentCost, agentTokens } from '../figures.js'
import { foldedIn, stepIn, stepOf, stepSaid } from './agent-row.js'
import { button, onPocket } from './make.js'
import { doingSaid } from './words.js'

/** The lane's `BANNER_SAYS`. */
export const BANNER_SAYS = 'agent'

/**
 * Its sheet, linked once and waited for so nothing is seen unstyled; at once
 * without a document (a test's). A sheet that did not come is a plainer page.
 */
export function styled() {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function')
    return Promise.resolve()
  // Linked once: by this, by a picture, or by the server's desk with its own
  // scoped copy (`AWAY_STYLES`), each marked `agent-head-sheet`.
  if (document.querySelector?.('.agent-head-sheet')) return Promise.resolve()
  return new Promise((done) => {
    const link = document.createElement('link')
    link.setAttribute('class', 'agent-head-sheet')
    link.setAttribute('rel', 'stylesheet')
    link.setAttribute('href', '/assets/next/agent-head.css')
    link.addEventListener('load', done)
    link.addEventListener('error', done)
    document.head.append(link)
  })
}

/** `opus-5-5`, never `anthropic/claude-opus-5-5`. */
export function modelSaid(model) {
  if (typeof model !== 'string' || model === '') return ''
  return (model.split('/').at(-1) ?? model).replace(/^claude-/, '')
}

const modelOf = (task) => task?.vitals?.model ?? task?.model ?? null

/** The banner's lines; where it works is its project and tree, as no path leaves the machine. */
export function bannerOf(task) {
  if (task === null || task === undefined) return null
  const vitals = task.vitals ?? null
  const model = modelSaid(modelOf(task))
  const thinking = vitals?.thinking ?? ''
  const runs = [
    model === '' ? '' : `${model}${thinking === '' ? '' : ` · ${thinking}`}`,
    vitals?.account?.label ?? '',
  ].filter((one) => one !== '')
  const where =
    task.workspace === 'worktree'
      ? `${task.project} · a worktree of its own${task.branch ? ` on ${task.branch}` : ''}`
      : `${task.project} · its checkout${task.branch ? ` on ${task.branch}` : ''}`
  return { says: BANNER_SAYS, task: task.id, runs: runs.join(' · '), where }
}

export function headOf(task) {
  const vitals = task?.vitals ?? null
  const model = modelSaid(modelOf(task))
  const percent = vitals?.context?.percent ?? null
  const tokens = vitals?.context?.tokens ?? null
  return {
    model: model === '' ? 'its default model' : model,
    thinking: vitals?.thinking ?? null,
    context:
      percent === null
        ? null
        : {
            percent,
            said: `ctx ${percent < 1 && (tokens ?? 0) > 0 ? '<1' : Math.round(percent)}%`,
            tone: percent >= 85 ? 'fail' : percent >= 60 ? 'need' : 'work',
            tokens: tokens === null ? null : tokensSaid(tokens),
          },
    account: accountSaid(vitals?.account ?? null),
  }
}

/** `@personal · 56% of 7d left`. */
export function accountSaid(account) {
  if (account === null || account === undefined) return ''
  const left = account.left
  if (left === null) return account.label
  const ago = left.ago === null ? '' : ` · ${took(left.ago).split(' ')[0]} ago`
  return `${account.label} · ${left.atMost ? '≤' : ''}${left.percent}% of ${left.window} left${ago}`
}

/** The line over the box: what for how long, and the turn's time. No key here stops a turn, so no `esc stops`. */
export function statusOf(task, doing, since, now) {
  const began = moment(task?.vitals?.worked?.since)
  const what = `${doing} · ${took(Math.max(0, now - (since ?? began ?? now)))}`
  const turn = began === null ? '' : `turn ${took(Math.max(0, now - began))}`
  return { what, right: turn }
}

export function footOf(task, now) {
  const vitals = task?.vitals ?? null
  const parts = []
  const worked = vitals?.worked ?? null
  if (worked !== null) {
    const began = moment(worked.since)
    const ms = worked.ms + (began === null ? 0 : Math.max(0, now - began))
    if (ms > 0) parts.push(`worked ${worked.unknown ? '≥' : ''}${took(ms)}`)
  }
  const tokens = vitals?.tokens ?? null
  if (tokens !== null)
    parts.push(`↑ ${tokensSaid(tokens.input)} ↓ ${tokensSaid(tokens.output)} tokens`)
  return parts.join(' · ')
}

function moment(at) {
  if (typeof at === 'number') return Number.isFinite(at) ? at : null
  if (typeof at !== 'string') return null
  const ms = Date.parse(at)
  return Number.isNaN(ms) ? null : ms
}

/** The phone header's whole pieces, in the order they stand: the last gives way first. */
export function phoneVitalPartsOf(task, now) {
  if (task === null || task === undefined) return []
  const vitals = task.vitals ?? null
  const spend = vitals?.row?.spend ?? task.spend ?? null
  const worked = vitals?.worked ?? null
  let elapsed = null
  if (worked !== null) {
    const began = moment(worked.since)
    const ms = worked.ms + (began === null ? 0 : Math.max(0, now - began))
    if (ms > 0) elapsed = ms
  }
  const tokens =
    spend === null && vitals?.tokens != null
      ? `${tokensSaid(vitals.tokens.input + vitals.tokens.output)} tok`
      : agentTokens(spend)
  return [
    { key: 'model', text: headOf(task).model },
    { key: 'thinking', text: vitals?.thinking ?? '' },
    { key: 'tokens', text: tokens },
    { key: 'time', text: agentCost(null, elapsed, worked?.unknown === true) },
    { key: 'cost', text: agentCost(spend) },
  ].filter((one) => one.text !== '')
}

/** The same pieces as one line, for callers that do not draw the phone header. */
export function phoneVitalsOf(task, now) {
  return phoneVitalPartsOf(task, now)
    .map((one) => one.text)
    .join(' · ')
}

/** What a list draws: a run whose every step runs is the line over the box's. */
export function shownItems(items) {
  return items.filter(
    (item) => item.kind !== 'calls' || item.calls.some((call) => call.outcome !== 'running'),
  )
}

/** What it thinks now: its newest thought's words, where nothing came after it. */
export function thoughtNow(events) {
  let words = ''
  for (const one of events) {
    if (one.kind === 'thought') {
      const more = one.part !== null && one.part !== undefined
      words = (more ? words.slice(0, one.part.from ?? words.length) : '') + one.text.words
    } else if (one.kind !== 'todo') words = ''
  }
  return words
}

/** A running step by its words and its newest output line, else `Thinking` and its newest thought. */
export function doingOf(made, events, task, now) {
  const going = made.items
    .flatMap((item) => (item.kind === 'calls' ? item.calls : []))
    .filter((call) => call.outcome === 'running')
  if (going.length > 0) {
    const call = going[0]
    const others = going.length > 1 ? ` and ${going.length - 1} more` : ''
    const said = call.words?.doing || doingSaid(task?.doing) || 'Working'
    const progress = call.progress ?? null
    const far =
      progress === null || progress.done === null
        ? ''
        : ` (${progress.of === null ? progress.done : `${progress.done} of ${progress.of}`})`
    return {
      ...statusOf(task, `${said}${far}${others}`, moment(call.at), now),
      line: lastLine(progress?.text?.words ?? ''),
    }
  }
  const last = events.findLast((one) => one.kind !== 'todo' && one.kind !== 'thought')
  return {
    ...statusOf(task, 'Thinking', moment(last?.at), now),
    line: lastLine(thoughtNow(events)),
  }
}

function lastLine(words) {
  return (
    words
      .split('\n')
      .map((one) => one.trim())
      .filter((one) => one !== '')
      .at(-1) ?? ''
  )
}

/** On the head's line, after its tabs: model and thinking, each a press onto its list where offered, context and sign-in. */
export function runsOf(on) {
  const node = el('div', { class: 'mruns' })
  const pick = (title, does) => {
    const press = button('', { kind: 'bare run-pick', does: () => does(press) })
    press.setAttribute('title', title)
    return press
  }
  const model = pick('Switch its model', on.model)
  const thinking = pick('How hard it thinks', on.thinking)
  // The same two again in its box, beside the microphone (`pane.js`).
  const box = [pick('Switch its model', on.model), pick('How hard it thinks', on.thinking)]
  const context = el('span', { class: 'ctx' })
  into(
    context,
    el('span', { class: 'ctx-meter', attrs: { 'aria-hidden': 'true' } }),
    el('span', { class: 'ctx-said' }),
  )
  const account = el('span', { class: 'macct' })
  into(node, model, thinking, context, account)
  return {
    node,
    box,
    update(task) {
      node.hidden = task === null
      account.hidden = true
      for (const one of box) one.hidden = true
      if (task === null) return
      const said = headOf(task)
      const can = (verb) => task.can.some((one) => one.verb === verb)
      const set = (press, words, verb) => {
        textIn(press.querySelector('.btn-words'), can(verb) ? `${words} ▾` : words)
        press.disabled = !can(verb)
        press.hidden = words === ''
      }
      set(model, said.model, 'model')
      set(thinking, said.thinking ?? '', 'thinking')
      // A phone's and a Duo's box is for words: there both are in its ⋯.
      set(box[0], onPocket() ? '' : said.model, 'model')
      set(box[1], onPocket() ? '' : (said.thinking ?? ''), 'thinking')
      context.hidden = said.context === null
      if (said.context !== null) {
        context.className = `ctx is-${said.context.tone}`
        context.style.setProperty('--ctx', `${Math.min(100, Math.max(0, said.context.percent))}%`)
        textIn(context.lastChild, said.context.said)
        const held = said.context.tokens === null ? '' : `, ${said.context.tokens} tokens`
        context.setAttribute('title', `Its context is ${said.context.said.slice(4)} full${held}`)
      }
      textIn(account, said.account)
      account.hidden = said.account === ''
    },
  }
}

export function doingRow() {
  const node = el('div', { class: 'doing', attrs: { role: 'status' } })
  into(
    node,
    el('span', { class: 'doing-mark', attrs: { 'aria-hidden': 'true' } }),
    el('span', { class: 'doing-what' }),
    el('span', { class: 'doing-turn' }),
    el('span', { class: 'doing-line' }),
  )
  return node
}

export function doingIn(node, item) {
  const [, what, turn, line] = node.children
  textIn(what, item.what)
  textIn(turn, item.right ?? '')
  turn.hidden = (item.right ?? '') === ''
  textIn(line, item.line ?? '')
  line.hidden = (item.line ?? '') === ''
}

export function bannerRow() {
  const node = el('div', { class: 'banner' })
  const mark = el('span', { class: 'banner-mark', attrs: { 'aria-hidden': 'true' } })
  const words = el('div', { class: 'banner-words' })
  const head = el('p', { class: 'banner-head' })
  into(head, el('b', { text: 'Tade' }), ' · ', el('span'))
  into(
    words,
    head,
    el('p', { class: 'banner-task' }),
    el('p', { class: 'banner-runs' }),
    el('p', { class: 'banner-where' }),
  )
  return into(node, mark, words)
}

export function bannerIn(node, item) {
  const [head, task, runs, where] = node.lastChild.children
  textIn(head.lastChild, item.banner.says)
  textIn(task, item.banner.task)
  textIn(runs, item.banner.runs)
  runs.hidden = item.banner.runs === ''
  textIn(where, item.banner.where)
}

// Routine steps fold into one grey line (`runSummary`) that opens onto each; a
// write or a tool stands alone (`● Write(PLAN.md)`); what failed is never folded;
// what runs is the line over the box's.
export function callsRow() {
  return el('div', { class: 'calls' })
}

export function callsIn(node, item, view) {
  const parts = runParts(item.calls)
  keyed(
    node,
    parts,
    (part) => part.key,
    (part) => (part.kind === 'fold' ? foldOf() : blockOf()),
    (made, part) => (part.kind === 'fold' ? foldIn(made, part, view) : blockIn(made, part, view)),
  )
}

export function runParts(calls) {
  const parts = []
  let routine = []
  const flush = () => {
    if (routine.length > 0) parts.push({ kind: 'fold', key: `f${routine[0].n}`, calls: routine })
    routine = []
  }
  for (const call of calls) {
    if (call.outcome === 'running') continue
    if (alone(call)) {
      flush()
      parts.push({ kind: 'block', key: `b${call.n}`, call })
    } else routine.push(call)
  }
  flush()
  return parts
}

const kindOfCall = (call) => call.words?.kind ?? (call.tool === null ? 'other' : kindOf(call.tool))

const alone = (call) => call.tool !== null && standsAlone({ kind: kindOfCall(call) })

const counted = (call) => ({
  kind: kindOfCall(call),
  words: call.words ?? { name: '', arg: '', did: stepSaid(call), doing: stepSaid(call) },
  state: call.outcome === 'running' ? 'running' : call.outcome === 'failed' ? 'failed' : 'ok',
})

function tookSaid(calls) {
  const starts = calls.map((one) => Date.parse(one.at ?? '')).filter(Number.isFinite)
  // When each answered (`call.done`), or began where its answer was never seen here.
  const ends = calls.map((one) => Date.parse(one.done ?? one.at ?? '')).filter(Number.isFinite)
  if (starts.length === 0 || ends.length === 0) return ''
  const ms = Math.max(...ends) - Math.min(...starts)
  return ms >= 1000 ? took(ms) : ''
}

function foldOf() {
  const node = el('details', { class: 'steps fold' })
  const line = el('summary')
  into(
    line,
    el('span', { class: 'steps-said' }),
    el('span', { class: 'steps-took' }),
    el('span', { class: 'steps-bad' }),
  )
  into(node, line, el('div', { class: 'steps-list' }))
  node.addEventListener('toggle', () => foldedIn(node))
  const failed = el('div', { class: 'steps-failed' })
  return into(el('div', { class: 'fold-run' }), node, failed)
}

function foldIn(made, part, view) {
  const [steps, failedList] = made.children
  const [said, time, bad] = steps.firstChild.children
  textIn(said, runSummary(part.calls.map(counted)))
  const failed = part.calls.filter((one) => one.outcome === 'failed')
  const tookIt = tookSaid(part.calls)
  textIn(time, tookIt === '' ? '' : ` · ${tookIt}`)
  textIn(bad, failed.length === 0 ? '' : ` · ${failed.length} failed`)
  steps.tadeCalls = part.calls
  steps.tadeView = view
  foldedIn(steps)
  keyed(
    failedList,
    failed,
    (one) => `${one.n}`,
    () => stepOf(),
    (row, one) => stepIn(row, one, view),
  )
}

function blockOf() {
  const node = el('div', { class: 'block' })
  const head = el('p', { class: 'block-head' })
  into(head, el('span', { class: 'block-dot', attrs: { 'aria-hidden': 'true' } }), el('span'))
  const step = stepOf()
  step.classList.add('block-step')
  return into(node, head, step)
}

function blockIn(node, part, view) {
  const { call } = part
  const [head, step] = node.children
  const words = call.words
  const name = words?.name ? `${words.name}${words.arg ? `(${words.arg})` : ''}` : stepSaid(call)
  textIn(head.lastChild, name)
  classOn(node, 'is-failed', call.outcome === 'failed')
  stepIn(step, call, view)
}

/** Its state's pill opens and closes what is known of it, and says which. */
export function aboutOn(pill, about) {
  pill.setAttribute('type', 'button')
  pill.setAttribute('title', 'What is known of it')
  pill.setAttribute('aria-expanded', 'false')
  pill.disabled = false
  pill.addEventListener('click', () => {
    about.open = !about.open
  })
  about.addEventListener('toggle', () => pill.setAttribute('aria-expanded', String(about.open)))
}

const VITALS = ['model', 'thinking', 'tokens', 'time', 'cost']
/** What of the line opens a list, and what a screen reader hears before its words. */
const PICKS = { model: 'Switch its model', thinking: 'How hard it thinks' }

/** The model or the thinking as a press onto the list the desk's head opens (`runsOf`). */
function vitalPick(key, on) {
  if (!(key in PICKS)) return null
  const node = el('button', { class: 'vital-pick', attrs: { type: 'button' } })
  const said = el('span', { class: 'vital-said' })
  into(
    node,
    el('span', { class: 'sr-only', text: `${PICKS[key]}, ` }),
    said,
    el('span', { class: 'vital-more', text: ' ▾', attrs: { 'aria-hidden': 'true' } }),
  )
  node.addEventListener('click', () => on[key]?.(node))
  return { node, said }
}

/** The phone's compact header, loaded with the rest of an agent's head. */
export function mobileHeaderOf({
  ctx,
  over,
  head,
  about,
  tools,
  title,
  row,
  on = {},
  now = () => Date.now(),
}) {
  const name = el('div', { class: 'agent-name' })
  const vitals = el('div', {
    class: 'agent-vitals',
    attrs: { role: 'region', tabindex: '0', 'aria-label': 'How this agent is doing' },
  })
  // A low screen may already have seated the title in About before this lazy
  // header arrives. Put the wrapper in the header anyway; `seat()` then moves
  // only the title back, rather than leaving the vitals outside `.agent-bar`.
  const back = [...head.children].find((one) => one.classList.contains('back'))
  if (title.parentNode === head) title.before(name)
  else if (back !== undefined) back.after(name)
  else head.append(name)
  into(name, title, vitals)
  // Each piece is one node for as long as the head is: the time moves every second, and
  // a press made again under a finger would lose the tap and the list it opened.
  const rows = VITALS.map((key, at) => {
    const sep = el('span', { class: 'agent-vital-sep', text: at === 0 ? '' : ' · ' })
    const node = el('span', { class: 'agent-vital', attrs: { 'data-vital': key } })
    return { key, sep, node, pick: vitalPick(key, on) }
  })
  into(vitals, ...rows.flatMap((one) => [one.sep, one.node]))
  let parts = []
  let signature = ''
  let measured = ''
  const draw = (kept) => {
    let before = false
    for (const row of rows) {
      const shown = kept.includes(row.key)
      row.sep.hidden = !shown || !before
      row.node.hidden = !shown
      if (shown) before = true
    }
  }
  const fit = () => {
    const titleBox = title.getBoundingClientRect()
    const vitalsBox = vitals.getBoundingClientRect()
    const offset =
      titleBox.width > 0 && vitalsBox.width > 0
        ? Math.max(0, Math.round(titleBox.left - vitalsBox.left))
        : 0
    const aligned = offset > 0 ? `${offset}px` : ''
    if (vitals.style.getPropertyValue('--vitals-title-offset') !== aligned) {
      if (aligned === '') vitals.style.removeProperty('--vitals-title-offset')
      else vitals.style.setProperty('--vitals-title-offset', aligned)
    }
    const style = globalThis.getComputedStyle?.(vitals)
    const room =
      vitals.clientWidth -
      (Number.parseFloat(style?.paddingLeft) || 0) -
      (Number.parseFloat(style?.paddingRight) || 0)
    const mark = `${signature}|${room}|${offset}`
    if (!Number.isFinite(room) || room <= 0 || mark === measured) return
    measured = mark
    const fits = () =>
      rows.reduce((width, row) => {
        if (row.node.hidden) return width
        return (
          width +
          row.node.getBoundingClientRect().width +
          (row.sep.hidden ? 0 : row.sep.getBoundingClientRect().width)
        )
      }, 0) <=
      room + 1
    let kept = parts.map((one) => one.key)
    draw(kept)
    // Measured as wide as its words are: the model's own giving way would say all of it fits.
    vitals.classList.add('is-measuring')
    // Give up whole pieces from the end, never a figure cut in two. The model is
    // never given up: past the whole line, its own words end in an ellipsis.
    for (const key of VITALS.slice(1).reverse()) {
      if (fits()) break
      kept = kept.filter((one) => one !== key)
      draw(kept)
    }
    vitals.classList.remove('is-measuring')
  }
  if (typeof globalThis.ResizeObserver === 'function')
    new globalThis.ResizeObserver(fit).observe(vitals)
  const aboutToggle = button('', {
    kind: 'bare about-toggle',
    icon: 'chevron',
    label: 'About this agent',
    does: () => {
      about.open = !about.open
    },
  })
  aboutToggle.setAttribute('aria-expanded', 'false')
  into(tools, aboutToggle)
  about.addEventListener('toggle', () => {
    aboutToggle.setAttribute('aria-expanded', String(about.open))
    classOn(aboutToggle, 'is-open', about.open)
  })
  const machine = button('', {
    kind: 'bare agent-machine',
    label: 'Open machines and screens',
    does: () => ctx.openSheet(),
  })
  machine.setAttribute('aria-haspopup', 'dialog')
  machine.setAttribute('aria-controls', 'phone-drawer')
  machine.prepend(el('span', { class: 'brand', attrs: { 'aria-hidden': 'true' } }))
  head.prepend(machine)
  const bar = el('div', { class: 'agent-bar is-compact' })
  over.prepend(bar)
  // Its tabs are on the head's own line (`pane.js`), so the bar is that line alone.
  into(bar, head)
  return {
    aboutToggle,
    seat(low) {
      classOn(bar, 'is-compact', !low)
      if (!low && title.parentNode !== name) name.prepend(title)
      // Built while the line held the title, the name went with it: back beside
      // the way back, so the head reads the same however the page came to it.
      const back = [...head.children].find((one) => one.classList.contains('back')) ?? null
      if (!low && back !== null && name.previousSibling !== back) back.after(name)
    },
    update({ agent, open = agent }) {
      document.body.classList.toggle('on-agent', open)
      aboutToggle.hidden = !agent
      const task = row()?.task ?? null
      const next = (agent ? phoneVitalPartsOf(task, now()) : []).map((one) => ({
        ...one,
        // Pressed only where the machine offers it; else it is plain words.
        press: one.key in PICKS && task.can?.some(({ verb }) => verb === one.key) === true,
      }))
      const saidParts = JSON.stringify(next)
      vitals.hidden = next.length === 0
      if (saidParts !== signature) {
        signature = saidParts
        measured = ''
        parts = next
        for (const { key, node, pick } of rows) {
          const part = parts.find((one) => one.key === key)
          if (part?.press) {
            textIn(pick.said, part.text)
            if (pick.node.parentNode !== node) node.replaceChildren(pick.node)
          } else textIn(node, part?.text)
        }
        draw(parts.map((one) => one.key))
      }
      fit()
      const said = row()?.name ?? ''
      if (title.title !== said) title.title = said
    },
    rest() {
      document.body.classList.remove('on-agent')
    },
  }
}
