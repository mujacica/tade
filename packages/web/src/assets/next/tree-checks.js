// The checks of one tree: how they stand, each one's answer and its whole log,
// the press that runs them, and what overrules a red one. A run takes its turn
// on its machine like any other; what is overruled stays red.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { button, foldable, markIn, markOf, sureButton } from './make.js'
import { pathOf, treePlace } from './place.js'
import { textPart } from './tree-files.js'
import { findingsPart } from './tree-findings.js'
import { checkGroup, checkSaid, overruledSaid, RUNNING_MS, standSaid, whySaid } from './trees.js'
import { pressOn, standingOn } from './work-acts.js'

/** How long the reason for overruling may be (`BOUNDS.reason`). */
export const REASON_MOST = 1_000

/** The press that runs them, with what came of it, wherever it is drawn. */
export function runPress(ctx, again) {
  const node = el('div', { class: 'run-checks' })
  let view = null
  let sending = false
  const press = button('Run the checks', { does: () => void go() })
  const came = el('p', { class: 'came', attrs: { role: 'status' } })
  came.hidden = true
  into(node, press, came)

  async function go() {
    if (view === null || sending) return
    sending = true
    textIn(came, 'Sending…')
    classOn(came, 'is-bad', false)
    came.hidden = false
    const { host, page, tree } = view
    const got = await pressOn(ctx, host, 'check', { tree: { rev: page.rev, task: tree.of } })
    sending = false
    textIn(came, got.said)
    classOn(came, 'is-bad', !got.ok)
    again()
  }

  return {
    node,
    press: go,
    /** `{ tree, host, page }`: the checks as they were read, and the project's row. */
    update(next) {
      view = next
      const { host, page } = next
      const can = host === null ? { kind: 'no', why: '' } : standingOn(host, 'check', ctx.session())
      const off = page === null || page.why !== null || page.running !== null || page.waiting !== ''
      press.hidden = can.kind !== 'yes' || page === null || page.checks.length === 0
      press.disabled = sending || off
      const words = page?.running ? 'They are running' : 'Run the checks'
      textIn(press.querySelector('.btn-words'), words)
      node.hidden = press.hidden && came.hidden
    },
  }
}

/** How they stand, said once over the list or beside the changes. */
export function standPart() {
  const node = el('div', { class: 'stand' })
  const mark = markOf('idle')
  const word = el('b')
  const said = el('span')
  const note = el('p', { class: 'quiet' })
  const bad = el('p', { class: 'is-bad' })
  into(
    node,
    into(el('p', { class: 'stand-1', attrs: { role: 'status' } }), mark, word, said),
    note,
    bad,
  )
  return {
    node,
    update(page, now) {
      const is = page === null ? { word: 'Reading…', said: '', group: 'idle' } : standSaid(page)
      markIn(mark, is.group)
      textIn(mark.firstChild, '')
      textIn(word, is.word)
      textIn(said, is.said)
      const lines = []
      if (page !== null && page.waiting !== '') lines.push(whySaid(page.waiting))
      if (page !== null) lines.push(overruledSaid(page.overruled, now))
      textIn(note, lines.filter((one) => one !== '').join(' '))
      note.hidden = note.textContent === ''
      const trouble = page === null || page.trouble === '' ? '' : `It did not run: ${page.trouble}`
      textIn(bad, trouble)
      bad.hidden = trouble === ''
    },
  }
}

export function checksPart(ctx, checks) {
  const node = el('div', { class: 'tree-checks' })
  const top = el('div', { class: 'stand-row' })
  const stand = standPart()
  const run = runPress(ctx, () => checks.again())
  into(top, stand.node, run.node)
  const list = el('ul', { class: 'cks checks-list' })
  const unread = el('p', { class: 'quiet' })
  // What a press on where one runs came to (`where`).
  const moved = el('p', { class: 'came', attrs: { role: 'status' } })
  moved.hidden = true
  const overrule = overrulePart(ctx, () => checks.again())
  const log = logPart(ctx)
  const all = el('div', { class: 'checks-all' })
  const raised = findingsPart(ctx)
  into(all, top, list, moved, unread, overrule.node, raised.node)
  into(node, all, log.node)
  let view = null

  function rowNode() {
    const item = el('li', { class: 'ck check' })
    const words = el('div')
    const failing = el('p', { class: 'check-failing' })
    const command = foldable('check-run', 300)
    const link = el('a', { class: 'btn', text: 'Read its log' })
    into(words, el('b'), el('span', { class: 'q2' }), el('p', { class: 'check-said' }), failing)
    into(words, command.node)
    item.tadeRun = command
    // Whether it runs on this machine or is left to CI, as ACTIONS' own press says.
    const where = button('', { does: () => void moveIt(item.tadeOne) })
    item.tadeWhere = where
    return into(item, markOf('idle'), words, link, where)
  }

  /** Run one here, or leave it to CI: written as the project's own setting. */
  async function moveIt(one) {
    if (view === null || one === undefined || view.host === null) return
    const { host, page, tree } = view
    textIn(moved, 'Sending…')
    classOn(moved, 'is-bad', false)
    moved.hidden = false
    const got = await pressOn(ctx, host, 'where', {
      tree: { rev: page.rev, task: tree.of },
      check: one.id,
      here: one.skip !== '',
    })
    textIn(moved, got.said)
    classOn(moved, 'is-bad', !got.ok)
    checks.again()
  }

  function rowIn(item, one) {
    const [mark, words, link] = item.children
    const [name, said, summary, failing] = words.children
    markIn(mark, checkGroup(one.state))
    textIn(mark.firstChild, '')
    textIn(name, one.title)
    textIn(said, one.skip === '' ? checkSaid(one, view.now) : `Does not run here: ${one.skip}`)
    const red = checkGroup(one.state) === 'fail'
    classOn(said, 'is-bad', red && one.required)
    textIn(summary, one.summary)
    summary.hidden = one.summary === ''
    const more = one.more > 0 ? `, and ${one.more} more` : ''
    textIn(failing, one.failing.length === 0 ? '' : `Failing: ${one.failing.join(', ')}${more}`)
    failing.hidden = one.failing.length === 0
    item.tadeRun.node.hidden = one.run === ''
    item.tadeRun.say(one.run)
    link.hidden = one.log === '' && !one.tail
    link.setAttribute('aria-label', `Read its log: ${one.title}`)
    link.setAttribute('href', pathOf(treePlace(view.place, view.tree, 'checks', logAt(one))))
    item.tadeOne = one
    const where = item.tadeWhere
    const may =
      view.host !== null &&
      view.page?.why === null &&
      standingOn(view.host, 'where', ctx.session()).kind === 'yes'
    where.hidden = !may
    const word = one.skip === '' ? 'Leave it to CI' : 'Run it here'
    textIn(where.querySelector('.btn-words'), word)
    where.setAttribute('aria-label', `${word}: ${one.title}`)
  }

  return {
    node,
    press: () => void run.press(),
    /** `{ tree, place, host, now, page }` */
    update(next) {
      view = next
      const { page, place } = next
      const open = logOf(place.at)
      all.hidden = open !== null
      log.node.hidden = open === null
      if (open !== null) {
        const row = page?.checks.find((one) => one.id === open.check) ?? null
        log.update({ ...next, open, row })
        return
      }
      log.close()
      stand.update(page, next.now)
      run.update(next)
      keyed(list, page?.checks ?? [], (one) => one.id, rowNode, rowIn)
      const said = [...(page?.unread ?? [])]
      if (page !== null && page.source !== '') said.push(`Read from ${page.source}`)
      textIn(unread, said.map((one) => whySaid(one)).join(' '))
      unread.hidden = said.length === 0
      overrule.update(next)
      raised.update(next)
    },
    close() {
      log.close()
      raised.close()
    },
  }
}

/** How one log is written in the address: its check, and the name its run was kept under. */
export const logAt = (one) => (one.log === '' ? one.id : `${one.id} ${one.log}`)

/** The log an address names, or null. */
export function logOf(at) {
  if (at === '') return null
  const [check, log = ''] = at.split(' ')
  return { check, log }
}

function logPart(ctx) {
  const node = el('div', { class: 'log' })
  const back = el('a', { class: 'btn', text: 'All its checks' })
  const name = el('h3')
  const said = el('p', { class: 'quiet' })
  const text = textPart(ctx, () => drawn(), 'It printed nothing.')
  const newer = el('a', { class: 'btn', text: 'It ran again: read the new log' })
  into(node, back, name, said, newer, text.node)
  let view = null
  let is = ''
  let asked = 0
  /** Opened at its end, which is looked at once it is drawn. */
  let toEnd = false

  function drawn() {
    if (view === null) return
    const at = text.reader.held()
    text.update()
    const scroll = node.closest?.('.scroll') ?? null
    if (toEnd && at.pieces.length > 0 && scroll !== null) {
      toEnd = false
      scroll.scrollTop = scroll.scrollHeight
    }
  }

  return {
    node,
    close() {
      view = null
      is = ''
      text.reader.close()
    },
    update(next) {
      view = next
      const { tree, open, row, place, now } = next
      const want = JSON.stringify([tree, open])
      if (want !== is) {
        is = want
        toEnd = true
        asked = now
        const query = open.log === '' ? { check: open.check } : open
        text.reader.open({ tree, kind: 'log', asked: query, end: true })
      }
      back.setAttribute('href', pathOf(treePlace(place, tree, 'checks')))
      textIn(name, row?.title ?? open.check)
      const mine = row !== null && row.log === open.log
      textIn(said, mine ? checkSaid(row, now) : row === null ? '' : 'An earlier run of it.')
      said.hidden = said.textContent === ''
      newer.hidden = row === null || mine || row.log === ''
      if (row !== null)
        newer.setAttribute('href', pathOf(treePlace(place, tree, 'checks', logAt(row))))
      if (text.reader.held().going && now - asked >= RUNNING_MS) {
        asked = now
        text.reader.follow()
      }
      drawn()
    },
  }
}

function overrulePart(ctx, again) {
  const node = el('section', { class: 'overrule' })
  const open = button('Overrule the red', { does: () => opens(true) })
  const form = el('div', { class: 'overrule-form' })
  const asks = el('p', {
    text: 'A push is let past the red. It stays red, and your reason is kept with your name.',
  })
  const pick = el('div', {
    class: 'overrule-pick',
    attrs: { role: 'group', 'aria-label': 'How far' },
  })
  const input = el('textarea', {
    attrs: { rows: '2', 'aria-label': 'Why', placeholder: 'Why it is right to go on' },
  })
  const long = el('p', { class: 'came is-bad', attrs: { role: 'status' } })
  const line = el('div', { class: 'row-btn' })
  const yes = sureButton('Overrule it', () => void go(), {
    kind: 'main',
    sure: 'Overrule it? Press again',
  })
  const no = button('Leave it', { does: () => opens(false) })
  const came = el('p', { class: 'came', attrs: { role: 'status' } })
  came.hidden = true
  into(line, yes, no)
  into(form, asks, pick, into(el('div', { class: 'composer' }), input), long, line)
  into(node, open, form, came)
  form.hidden = true
  let view = null
  let key = ''
  let hours = 1
  let sending = false

  /** Every way it can be done here: one push of one task, or the checkout for some hours. */
  const ways = () =>
    view.tree.of === ''
      ? [1, 2, 4].map((n) => ({
          key: `${n}`,
          hours: n,
          word: n === 1 ? 'For 1 hour' : `For ${n} hours`,
        }))
      : [{ key: 'push', hours: 0, word: 'For its next push' }]

  function opens(to) {
    form.hidden = !to
    open.hidden = to
    came.hidden = true
    if (to) input.focus()
    update()
  }
  input.addEventListener('input', () => update())

  async function go() {
    const reason = input.value.trim()
    if (sending || reason === '' || reason.length > REASON_MOST) return
    sending = true
    textIn(came, 'Sending…')
    classOn(came, 'is-bad', false)
    came.hidden = false
    update()
    const { host, page, tree } = view
    const got = await pressOn(ctx, host, 'overrule', {
      tree: { rev: page.rev, task: tree.of },
      scope: tree.of === '' ? 'this project' : 'next push',
      hours: tree.of === '' ? hours : 0,
      reason,
    })
    sending = false
    if (got.ok) {
      input.value = ''
      opens(false)
    }
    textIn(came, got.said)
    classOn(came, 'is-bad', !got.ok)
    came.hidden = false
    update()
    again()
  }

  function update() {
    const { page, host } = view
    const can =
      host === null ? { kind: 'no', why: '' } : standingOn(host, 'overrule', ctx.session())
    const red = page !== null && page.why === null && page.state === 'fail'
    node.hidden = !red || (can.kind !== 'yes' && can.why === '')
    if (node.hidden) return
    open.disabled = can.kind !== 'yes'
    open.title = can.kind === 'yes' ? '' : can.why
    if (can.kind !== 'yes') form.hidden = true
    if (can.kind !== 'yes') open.hidden = false
    keyed(
      pick,
      ways(),
      (one) => one.key,
      () => {
        const item = el('button', { class: 'opt', attrs: { type: 'button' } })
        item.addEventListener('click', () => {
          hours = item.tadeHours
          update()
        })
        return item
      },
      (item, one) => {
        item.tadeHours = one.hours
        const on = one.hours === 0 || one.hours === hours
        textIn(item, one.word)
        classOn(item, 'on', on)
        item.setAttribute('aria-pressed', on ? 'true' : 'false')
      },
    )
    const over = input.value.trim().length - REASON_MOST
    long.hidden = over <= 0
    textIn(long, over > 0 ? `${over} characters too long to send. Nothing is cut.` : '')
    yes.disabled = sending || input.value.trim() === '' || over > 0
  }

  return {
    node,
    update(next) {
      view = next
      const is = JSON.stringify(next.tree)
      if (is !== key) {
        key = is
        input.value = ''
        hours = 1
        form.hidden = true
        open.hidden = false
        came.hidden = true
      }
      update()
    },
  }
}
