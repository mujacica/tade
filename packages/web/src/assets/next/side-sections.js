// What the Agents side draws under AUTOMATIONS, DOCUMENTS, CHANGES, FILES, NOTES and GIT once one is
// opened, as the window's side lists them (`view/sidebar.ts`, `view/schedule.ts`): read the
// first time a section opens or an automation is pressed, never on the first visit. A row
// chosen here opens its detail in the pane beside, in the same window: a diff, a file, a
// commit — never a page of its own (asked for by the person, 30 Dec).

import { actsOf, NEEDS } from '../acts.js'
import { keyOf } from '../controls.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { act, deliver } from './acts.js'
import { actionList } from './agent-action-list.js'
import { docPath } from './docs.js'
import { askInTime, readSaid } from './in-time.js'
import { button, confirmAct } from './make.js'
import { dialogOf } from './over.js'
import { sheetRead } from './pane-later.js'
import { docIdOf, HOME, machineOf, pathOf, treePlace } from './place.js'
import { bodyOf, plainPath } from './plain.js'
import { todoList } from './todos.js'
import { linesSaid, listReader, shortSha, whySaid } from './trees.js'
import { undoable } from './undo.js'
import { agoSaid, whySaid as docWhy } from './words.js'
import { momentSaid } from './work.js'
import { standingOn } from './work-acts.js'

// ── AUTOMATIONS ─────────────────────────────────────────────────────────────

/** New note, by the press the Notes page makes one with, about this project to begin with. */
export const newNote = (ctx, project) =>
  newOf(ctx, project, {
    page: 'notes',
    verb: 'note',
    yes: 'Keep it',
    none: 'This machine does not keep a note from here: tell Tade “remember …”.',
  })

/**
 * New automation, as the window's form asks for one (`newSchedulePart`, the machine's own page): its asks and the
 * revision `schedule` is made at come from `/api/plain/schedules`, so a form drawn before another was made is refused.
 * `does` is what the TUI's press chose (`Every…` an agent, `Watch…` a watch), and can be changed in the form.
 */
export const newClock = (ctx, project, does) =>
  newOf(ctx, project, {
    page: 'schedules',
    verb: 'schedule',
    yes: 'Make it',
    none: 'This machine does not make an automation from here: ask Tade.',
    filled: { does },
  })

/** The form one of a plain page's presses asks for, drawn here: its asks, and its own revision. */
async function newOf(ctx, project, { page, verb, yes, none, filled = {} }) {
  const answer = await ctx.ask('GET', plainPath(page, { at: project }))
  const parts = answer.status === 200 ? (answer.body?.parts ?? []) : []
  const press = parts.flatMap((part) => part.presses ?? []).find((one) => one.verb === verb)
  if (press === undefined) return ctx.announce(none)
  if (press.off !== '') return ctx.announce(press.off)
  const sheet = dialogOf('wmenu', press.words)
  const fields = press.asks.map((ask) => {
    const input =
      ask.kind === 'pick'
        ? into(
            el('select', { attrs: { name: ask.name, 'aria-label': ask.label } }),
            ...ask.options.map((one) =>
              el('option', { text: one.words, attrs: { value: one.value } }),
            ),
          )
        : el(ask.kind === 'text' ? 'textarea' : 'input', {
            class: 'find-in',
            attrs: {
              name: ask.name,
              'aria-label': ask.label,
              autocomplete: 'off',
              placeholder: ask.label,
            },
          })
    input.value = filled[ask.name] ?? ask.value
    return into(
      el('label', { class: 'c-ask' }),
      el('span', { class: 'quiet', text: ask.label }),
      input,
    )
  })
  const save = button(yes, { kind: 'main' })
  save.setAttribute('type', 'submit')
  const problem = el('p', { class: 'is-bad', attrs: { role: 'alert' } })
  const form = into(el('form', { class: 'wmenu-type c-form' }), ...fields, problem, save)
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    const values = Object.fromEntries(new FormData(form).entries())
    const missing = press.asks.filter(
      (ask) => !ask.empty && String(values[ask.name] ?? '').trim() === '',
    )
    textIn(
      problem,
      missing.length === 0 ? '' : `Fill in ${missing.map((ask) => ask.label).join(', ')}.`,
    )
    if (missing.length > 0) return
    save.disabled = true
    const got = await deliver(ctx, press.verb, bodyOf(press, values, keyOf(), ctx.revOf()))
    save.disabled = false
    said(ctx, got)
    if (got.ok) {
      sheet.close()
      ctx.paint()
    } else textIn(problem, got.said)
  })
  const top = into(
    el('div', { class: 'over-head' }),
    el('h2', { text: `${press.words} in ${project}` }),
    button('Close', { does: () => sheet.close() }),
  )
  into(sheet, top, form)
  sheet.addEventListener('close', () => sheet.remove())
  void sheetRead('agent-pane-sheet', 'agent.css')
  document.body.append(sheet)
  sheet.showModal()
  form.querySelector('input, textarea')?.focus()
}

/** Say what came of a press, as every press on the page does. */
const said = (ctx, came) => came.said && ctx.announce(came.said)

/** ‖ or ▶ on the row: pause it, or turn it back on (`clock`). */
export async function clockTurn(ctx, one) {
  const change = one.paused ? 'resume' : 'pause'
  said(ctx, await act(ctx, one.host.row, 'clock', { clock: one.clock, change }))
  ctx.paint()
}

/** Run now, rename and remove are `timer`'s, which names it by its own revision. */
const timer = (ctx, one, change, name = '') =>
  act(ctx, one.host.row, 'timer', { clock: one.clock, change, name })

/** Made at its first press, never as this is read. */
let menu = null

/**
 * The window's menu for an automation (`scheduleMenuItems`), in its order: Open, Run now,
 * Pause or Resume, Rename…, Remove. Open is the thread it last posted in, where it has one,
 * else the Threads place's automations; each act is off, with why, where this device may not.
 */
export function clockMenu(ctx, one, from) {
  void sheetRead('agent-pane-sheet', 'agent.css')
  menu ??= actionList('Automation actions')
  if (!menu.open(from, one.name)) return
  const session = ctx.session()
  // `clock` is the project's, on its row (`standingOn`); `timer` is a machine verb, offered on
  // the session's grant alone, as the plain screens offer it (`NEEDS`).
  const may = (verb) =>
    verb === 'timer'
      ? actsOf(session)[NEEDS.timer] === true
        ? { kind: 'yes' }
        : { kind: 'off', why: '' }
      : standingOn(one.host, verb, session)
  const why = (verb) => (may(verb).kind === 'yes' ? '' : may(verb).why || 'not from this device')
  const noTimer = one.clock.timer === undefined ? 'this Tade cannot be asked from here' : ''
  // Where it last posted, as the TUI's Open goes there; else the Threads place itself.
  const thread = one.clock.thread ?? ''
  const open = pathOf({ ...HOME, view: 'threads', at: thread, machine: ctx.place().machine })
  menu.draw([
    [
      { label: 'Open', glyph: 'forward', value: one.clock.when, href: open },
      {
        label: 'Run now',
        glyph: 'play',
        off: why('timer') || noTimer,
        pick: () => void timer(ctx, one, 'run').then((came) => said(ctx, came)),
      },
      one.paused
        ? {
            label: 'Resume',
            glyph: 'play',
            off: why('clock'),
            pick: () => void clockTurn(ctx, one),
          }
        : {
            label: 'Pause',
            glyph: 'pause',
            off: why('clock') || (one.clock.next === null ? 'nothing left to run' : ''),
            pick: () => void clockTurn(ctx, one),
          },
      {
        label: 'Rename…',
        glyph: 'edit',
        off: why('timer') || noTimer,
        pick: () => renaming(ctx, one),
      },
    ],
    [
      {
        label: 'Remove',
        glyph: 'close',
        danger: true,
        off: why('timer') || noTimer,
        pick: () => removing(ctx, one),
      },
    ],
  ])
}

/** Rename…: a box with its name in it, and Save, as the window's prompt asks (`rename-schedule`). */
function renaming(ctx, one) {
  const sheet = dialogOf('wmenu', 'Rename automation')
  const input = el('input', {
    class: 'find-in',
    attrs: { type: 'text', 'aria-label': 'Its name', autocomplete: 'off', maxlength: '120' },
  })
  input.value = one.name
  const came = el('p', { class: 'came wmenu-came', attrs: { role: 'status' } })
  came.hidden = true
  const save = button('Save', { kind: 'main' })
  save.setAttribute('type', 'submit')
  const form = into(el('form', { class: 'wmenu-type' }), input, save)
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    const name = input.value.trim()
    if (name === '' || save.disabled) return
    save.disabled = true
    const got = await timer(ctx, one, 'rename', name)
    save.disabled = false
    if (got.ok) {
      sheet.close()
      said(ctx, got)
      ctx.paint()
      return
    }
    textIn(came, got.said)
    came.hidden = false
  })
  const head = into(
    el('div', { class: 'over-head' }),
    el('h2', { text: 'Rename automation' }),
    button('Close', { does: () => sheet.close() }),
  )
  into(sheet, head, form, came)
  sheet.addEventListener('close', () => sheet.remove())
  document.body.append(sheet)
  sheet.showModal()
  input.focus()
  input.select()
}

/**
 * Remove: as the window's `×` removes one, at once — here with a moment to undo it, as a
 * finished agent's close is (`undo.js`). One that is not paused asks first: it would still run.
 */
function removing(ctx, one) {
  const go = () =>
    void undoable(ctx, one.key, `Removed ${one.name}.`, async () => {
      const got = await timer(ctx, one, 'remove')
      if (got.ok) said(ctx, got)
      return got
    })
  if (one.paused) go()
  else confirmAct(`Remove ${one.name}`, go, { what: `It runs ${one.clock.when}.` })
}

// ── CHANGES, FILES, NOTES, GIT ──────────────────────────────────────────────

/** The project's own checkout, whose work the side lists; the pane opens each thing in it. */
const treeOfView = (view) => view.tree
const paneAt = (view, kind, at = '') => pathOf(treePlace(HOME, treeOfView(view), kind, at))

/** A line saying why there is nothing: `rows` names the part of the answer that is the list. */
function noneOf(reader, words, rows) {
  const node = el('p', { class: 'sb-none' })
  return {
    node,
    update() {
      const page = reader.held()
      const why = reader.failed()
        ? 'The machine did not answer.'
        : page === null
          ? 'Loading…'
          : page.why !== null
            ? whySaid(page.why)
            : page[rows].length === 0
              ? words
              : ''
      textIn(node, why)
      classOn(node, 'ld-s', why === 'Loading…')
      node.hidden = why === ''
    },
  }
}

/** A row that opens what it names in the pane: `[mark, name, right]`, lit where it is open. */
function linkRows(list, rows, fill) {
  keyed(
    list,
    rows,
    (one) => one.key,
    () =>
      into(
        el('li'),
        into(
          el('a', { class: 'wr' }),
          el('span', { class: 'wr-m' }),
          el('span', { class: 'wr-n' }),
          el('span', { class: 'wr-r' }),
        ),
      ),
    (item, one) => {
      const link = item.firstChild
      const [mark, name, right] = link.children
      textIn(mark, one.mark)
      mark.className = `wr-m${one.tone ? ` is-${one.tone}` : ''}`
      textIn(name, one.name)
      textIn(right, one.right)
      link.classList.toggle('on', one.on)
      if (one.on) link.setAttribute('aria-current', 'true')
      else link.removeAttribute('aria-current')
      if (link.getAttribute('href') !== one.href) link.setAttribute('href', one.href)
      fill?.(item, one)
    },
  )
}

/** git's letter for a change, as the window's CHANGES draws it (`changeRow`). */
const LETTER = { added: 'A', new: '?', removed: 'D', conflict: 'U', renamed: 'R', changed: 'M' }
/** How stale DOCUMENTS may be while it is open before it is read again. */
const DOCS_AGAIN_MS = 15_000

const TONE = { added: 'good', new: 'good', removed: 'bad', conflict: 'bad' }

/** One section's rows, by its key, with their sheet (`side-sections.css`) and the menu's. */
export function sectionOf(ctx, key) {
  void sheetRead('side-sections-sheet', 'side-sections.css')
  return { todos, docs, changes, files, notes, git }[key](ctx)
}

/** TO-DO: what was asked for in this project (`todos.js`). */
function todos(ctx) {
  const list = todoList(ctx)
  return { node: list.node, update: (view) => list.update(view.project) }
}

/** How many documents the side lists before `All documents`. */
const DOCS_SHOWN = 8

/** DOCUMENTS: what this project's agents wrote, the undecided first, each opening in the pane. */
function docs(ctx) {
  const list = el('ul', { class: 'w-rows' })
  const none = el('p', { class: 'sb-none', attrs: { role: 'status' } })
  const all = el('a', { class: 'wr wr-up' })
  const held = { of: null, body: null, at: 0, why: '', reading: false }
  async function read(project) {
    const key = held.of
    held.reading = true
    held.at = ctx.now()
    const answer = await askInTime(ctx.ask, docPath('list', { from: '0', of: `p:${project}` }))
    held.reading = false
    if (held.of !== key) return ctx.paint()
    if (answer.status === 200) held.body = answer.body
    held.why = answer.status === 200 ? '' : readSaid(answer, ctx.sentence)
    ctx.paint()
  }
  return {
    node: into(el('div'), list, none, all),
    update({ project }) {
      const key = `${machineOf(ctx)} ${project}`
      if (held.of !== key) Object.assign(held, { of: key, body: null, at: 0, why: '' })
      if (!held.reading && ctx.now() - held.at >= DOCS_AGAIN_MS) void read(project)
      const documents = held.body?.documents ?? []
      const place = { ...HOME, view: 'docs', at: `p:${project}` }
      linkRows(
        list,
        documents.slice(0, DOCS_SHOWN).map((doc) => {
          const task = docIdOf(doc.task, doc.name)
          return {
            key: task,
            mark: doc.loose || doc.decided !== null ? '' : '!',
            tone: 'warn',
            name: doc.title?.words || doc.name,
            right: agoSaid(Date.parse(doc.at), ctx.now()),
            on: false,
            href: pathOf({ ...place, task }),
          }
        }),
      )
      const why = held.why || (held.body?.why ? docWhy(held.body.why) : '')
      const said = why || (held.body === null ? 'Loading…' : 'No agent has written one yet.')
      textIn(none, said)
      none.hidden = documents.length > 0
      all.hidden = documents.length === 0
      textIn(all, `All ${held.body?.all ?? ''} documents`)
      all.setAttribute('href', pathOf(place))
    },
  }
}

function changes(ctx) {
  const reader = listReader(ctx, 'changes', 'files', () => ctx.paint())
  const list = el('ul', { class: 'w-rows is-paths' })
  const none = noneOf(reader, 'Nothing changed.', 'files')
  const node = into(el('div'), list, none.node)
  return {
    node,
    update(view) {
      reader.open(treeOfView(view))
      reader.fresh(ctx.now())
      const page = reader.held()
      const place = view.place
      linkRows(
        list,
        (page?.files ?? []).map((one) => ({
          key: one.path,
          mark: LETTER[one.what] ?? 'M',
          tone: TONE[one.what] ?? 'warn',
          name: one.path,
          right: [linesSaid(one.added, '+'), linesSaid(one.removed, '−')].filter(Boolean).join(' '),
          on: place.view === 'changes' && place.of === '' && place.at === one.path,
          href: paneAt(view, 'changes', one.path),
        })),
      )
      none.update()
    },
  }
}

function files(ctx) {
  const reader = listReader(ctx, 'folder', 'entries', () => ctx.paint())
  const list = el('ul', { class: 'w-rows' })
  const up = el('a', { class: 'wr wr-up' })
  const none = noneOf(reader, 'It is empty.', 'entries')
  const node = into(el('div'), up, list, none.node)
  return {
    node,
    update(view) {
      const place = view.place
      const on = place.view === 'files' && place.of === '' ? place.at : ''
      // The folder the file open is in, or the one open; the project's top where nothing is.
      const folder = on.endsWith('/') ? on.slice(0, -1) : on.split('/').slice(0, -1).join('/')
      reader.open(treeOfView(view), { path: folder })
      reader.fresh(ctx.now())
      up.hidden = folder === ''
      const parent = folder.split('/').slice(0, -1).join('/')
      textIn(up, `‹ ${folder}/`)
      up.setAttribute('href', paneAt(view, 'files', parent === '' ? '' : `${parent}/`))
      const page = reader.held()
      linkRows(
        list,
        (page?.entries ?? []).map((one) => {
          const path = `${folder === '' ? '' : `${folder}/`}${one.name}`
          const isFolder = one.what === 'folder'
          return {
            key: path,
            mark: isFolder ? '▸' : '',
            tone: isFolder ? 'warn' : '',
            name: isFolder ? `${one.name}/` : one.name,
            right: '',
            on: on === path || on === `${path}/`,
            href: paneAt(view, 'files', isFolder ? `${path}/` : path),
          }
        }),
      )
      none.update()
    },
  }
}

function notes(ctx) {
  const list = el('ul', { class: 'w-rows' })
  const none = el('p', { class: 'sb-none', text: 'Tell Tade “remember …”.' })
  const all = el('a', { class: 'wr wr-up', text: 'Every note' })
  const node = into(el('div'), list, none, all)
  return {
    node,
    update(view) {
      const rows = [...(ctx.store().rows?.notes?.values() ?? [])]
        .filter((one) => one.scope === null || one.scope === view.project)
        .sort((a, b) => (b.at > a.at ? 1 : -1))
      none.hidden = rows.length > 0
      all.setAttribute('href', pathOf({ ...HOME, view: 'notes', at: view.project }))
      linkRows(
        list,
        rows.map((one) => ({
          key: one.id,
          mark: '',
          tone: '',
          // A note is never reworded: its headline where it has one, else its own words.
          name: (one.summary?.words || one.text?.words || '').replace(/\s+/g, ' ').trim(),
          right: one.scope === null ? 'all' : '',
          on: false,
          href: pathOf({ ...HOME, view: 'notes', at: view.project }),
        })),
      )
    },
  }
}

/**
 * GIT: the checkout's branch, its last commits (each opening in the pane), and the branches of
 * agents with folders of their own, with Rename and Push — what the Branches page had, read from
 * the machine's same answer (`/api/plain/branches`).
 */
function git(ctx) {
  const facts = el('dl', { class: 'w-facts' })
  const commits = listReader(ctx, 'commits', 'commits', () => ctx.paint())
  const list = el('ul', { class: 'w-rows' })
  const none = noneOf(commits, 'There are no commits.', 'commits')
  const branches = branchesOf(ctx)
  const node = into(el('div'), facts, list, none.node, branches.node)
  return {
    node,
    update(view) {
      branches.update(view)
      const branch = view.branch
      keyed(
        facts,
        [
          ['branch', branch?.name ?? 'unknown'],
          ['from', (branch?.base ?? '').replace(/^origin\//, '')],
          ['ahead', branch?.ahead ? `${branch.ahead} commits` : ''],
        ].filter(([, words]) => words !== ''),
        ([label]) => label,
        () => into(el('div'), el('dt'), el('dd')),
        (item, [label, words]) => {
          textIn(item.firstChild, label)
          textIn(item.lastChild, words)
        },
      )
      commits.open(treeOfView(view))
      commits.fresh(ctx.now())
      const place = view.place
      linkRows(
        list,
        (commits.held()?.commits ?? []).slice(0, 20).map((one) => ({
          key: one.sha,
          mark: shortSha(one.sha).slice(0, 7),
          tone: '',
          name: one.subject,
          right: momentSaid(one.at, ctx.now()),
          on: place.view === 'commits' && place.at === one.sha,
          href: paneAt(view, 'commits', one.sha),
        })),
      )
      none.update()
    },
  }
}

/** How long the agents' branches stand before they are read again. */
const BRANCHES_MS = 30_000

/** The agents' own branches, each with Rename… and Push, as the machine offers them. */
function branchesOf(ctx) {
  const head = el('p', { class: 'w-sub', text: 'Agents’ branches' })
  const list = el('ul', { class: 'w-rows' })
  const node = into(el('div'), head, list)
  node.hidden = true
  let project = ''
  let on = ''
  let page = null
  let at = 0
  async function read(name) {
    const mine = on
    at = ctx.now()
    const answer = await ctx.ask('GET', plainPath('branches', { at: name }))
    if (name !== project || mine !== on) return
    page = answer.status === 200 ? answer.body : null
    ctx.paint()
  }
  return {
    node,
    update(view) {
      if (view.project !== project || on !== machineOf(ctx)) {
        project = view.project
        on = machineOf(ctx)
        page = null
        void read(project)
      } else if (ctx.now() - at > BRANCHES_MS) void read(project)
      const rows = (page?.parts ?? []).flatMap((part) => part.rows)
      node.hidden = rows.length === 0
      keyed(
        list,
        rows,
        (one) => one.key,
        () => {
          const item = el('li', { class: 'wb' })
          const words = into(el('span', { class: 'wb-w' }), el('b'), el('span', { class: 'wr-r' }))
          return into(item, words, el('span', { class: 'wb-acts' }))
        },
        (item, one) => {
          const [words, acts] = item.children
          textIn(words.firstChild, one.name)
          textIn(words.lastChild, one.said)
          acts.replaceChildren(
            ...one.presses.map((press) => branchPress(ctx, press, () => read(project))),
          )
        },
      )
    },
  }
}

/** Rename asks for the new name in a box; Push asks once; each is the machine's own press. */
function branchPress(ctx, press, again) {
  const go = (filled) => async () => {
    const got = await deliver(ctx, press.verb, bodyOf(press, filled, keyOf(), ctx.revOf()))
    said(ctx, got)
    await again()
  }
  const made = button(press.words.replace(/ its branch$/, '…').replace(/ it$/, ''), {
    kind: 'quiet',
    does: () => {
      if (press.asks.length > 0) return asking(ctx, press, (filled) => void go(filled)())
      if (press.sure !== '')
        return confirmAct(press.words, () => void go({})(), { sure: press.sure })
      return void go({})()
    },
  })
  if (press.off !== '') {
    made.disabled = true
    made.title = press.off
  }
  return made
}

/** One box for what a press asks, filled in where it already says something, and Save. */
function asking(ctx, press, done) {
  const ask = press.asks[0]
  const sheet = dialogOf('wmenu', press.words)
  const input = el('input', {
    class: 'find-in',
    attrs: { type: 'text', 'aria-label': ask.label, autocomplete: 'off' },
  })
  input.value = ask.value
  const save = button('Save', { kind: 'main' })
  save.setAttribute('type', 'submit')
  const form = into(el('form', { class: 'wmenu-type' }), input, save)
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    if (input.value.trim() === '') return
    sheet.close()
    done({ [ask.name]: input.value.trim() })
  })
  const top = into(
    el('div', { class: 'over-head' }),
    el('h2', { text: press.words }),
    button('Close', { does: () => sheet.close() }),
  )
  into(sheet, top, form)
  sheet.addEventListener('close', () => sheet.remove())
  void sheetRead('agent-pane-sheet', 'agent.css')
  document.body.append(sheet)
  sheet.showModal()
  input.focus()
  input.select()
}
