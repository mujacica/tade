// The terminals beside the orchestrator, on a desk: a tab each in its head, as the window has them
// along the same pane, and the one in front in the conversation's place. Read after the first paint
// and only where that pane stands beside the work (`COMPACT`); a phone and a Duo have the Terminals
// screen. The terminal itself is that screen's own (`shell-screen.js`), so what may be typed, why
// not, and every act on one are said and done the same in both.
//
// They are the machine's one set: the tabs in the window, the orchestrator's `tade_terminal_*` tools
// and these are the same shells, so one opened or closed anywhere is here at the next look.

import { actsOf } from '../acts.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { actionList } from './agent-action-list.js'
import { button } from './make.js'
import { sheetRead } from './pane-later.js'
import { shellPlace } from './place.js'
import { shellAt } from './shells.js'

/** The terminals drawn as tabs: the project's in front, every one where none is, and the one open. */
export const besideIn = (shells, project, at) =>
  shells.filter((one) => project === null || one.project === project || shellAt(one) === at)

/** `deps`: `talk` whose head has the tabs, `terminals` the list (`terminal-count.js`), `read` the terminal screen's files. */
export function besideOf(ctx, { talk, terminals, read: readScreen }) {
  const strip = el('div', {
    class: 'talk-terms',
    attrs: { role: 'group', 'aria-label': 'Terminals' },
  })
  const tabs = el('div', { class: 'talk-terms-in' })
  const add = button('', { kind: 'bare term-add', label: 'New terminal', does: () => void open() })
  textIn(add.lastChild, '+')
  into(strip, tabs, add)
  const node = el('div', { class: 'screen term-beside' })
  const head = el('header')
  const acts = el('div', { class: 'acts' })
  const said = el('p', { class: 'came', attrs: { role: 'status' } })
  said.hidden = true
  const scroll = into(el('div', { class: 'scroll' }), el('div', { class: 'col' }))
  into(node, head, acts, said, scroll)
  const menu = actionList('Terminal')

  /** The one in front, as an address names it; `''` while the conversation is. */
  let at = ''
  /** What it was called when last listed, for saying it closed. */
  let name = ''
  let shown = []
  /** The read of the list it is judged closed by: one opened since the last is in none yet. */
  let known = 0
  let project = null
  /** Whose they are: another machine's page has none of these. */
  let machine = null
  /** An address of theirs opened before the first list was read. */
  let wanted = null
  /** The conversation it stands in now. */
  let stood = null
  let screen = null
  let reading = null

  const mine = {
    ...ctx,
    async ask(...asked) {
      const machine = ctx.place().machine
      const answer = await ctx.ask(...asked)
      if (asked[1] === '/api/shells') terminals.took(answer, machine)
      return answer
    },
    // Where the screen would go to another page, the one in front changes.
    go: (next) => (next.at === '' ? leave() : show(next.at)),
  }

  function ready() {
    if (screen !== null) return Promise.resolve(screen)
    reading ??= readScreen()
      .then((make) => {
        const parts = { node, head, title: el('h2'), sub: el('span'), acts, scroll }
        screen = make(mine, { ...parts, col: scroll.firstChild, over: document.body })
        said.hidden = true
        return screen
      })
      .catch((err) => {
        said.hidden = false
        textIn(said, 'The terminals did not load. The machine may not be answering.')
        ctx.announce(`The terminals could not be read (${err?.message ?? err}).`)
        return null
      })
      .finally(() => {
        reading = null
      })
    return reading
  }

  function show(next) {
    at = next
    const listed = terminals.now(ctx.now()).shells.some((one) => shellAt(one) === next)
    known = listed ? 0 : terminals.again()
    if (document.body.classList.contains('tade-folded')) ctx.foldTade()
    ctx.paint()
    // Once it is drawn: what is hidden takes no focus.
    void ready().then(async () => {
      ctx.paint()
      await drawn()
      tabs.querySelector('.on')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
      if (at === next && !document.querySelector('.agent-actions[open]')) screen?.type()
    })
  }

  function leave() {
    if (at === '') return
    at = ''
    screen?.close()
    ctx.paint()
  }

  /** In the project in front, as the window's `+`; asked which where none is. */
  async function open() {
    const made = await ready()
    if (made === null) return
    await made.make(project)
  }

  const drawn = () =>
    new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))

  /** Its menu is about the one in front, so that is what it is made first. */
  async function more(row, from) {
    const made = await ready()
    if (made === null) return
    if (at !== shellAt(row)) {
      show(shellAt(row))
      await drawn()
    }
    try {
      await sheetRead('agent-pane-sheet', 'agent.css')
    } catch (err) {
      ctx.announce(`The menu could not open (${err?.message ?? err}).`)
      return
    }
    if (menu.open(from, row.name)) menu.draw([made.menu(row)])
  }

  const tabOf = () => {
    const one = el('span', { class: 'talk-term' })
    const tab = el('button', { class: 'talk-tab-h', attrs: { type: 'button' } })
    const dots = button('', { kind: 'bare', icon: 'more', does: () => void more(one.shell, dots) })
    dots.setAttribute('aria-haspopup', 'menu')
    const shut = button('', {
      kind: 'bare',
      icon: 'close',
      does: () => void ready().then((made) => made?.shut(one.shell)),
    })
    tab.addEventListener('click', () => show(shellAt(one.shell)))
    return into(one, tab, dots, shut)
  }

  const api = {
    /** Whether a terminal is in front, rather than the conversation. */
    on: () => at !== '',
    leave,
    type: () => screen?.type(),
    /** An address of the terminals opened on a desk: the one it names, the project's first, or none. */
    to(place) {
      const { shells, read } = terminals.now(ctx.now())
      wanted = read || place.at !== '' ? null : place
      if (wanted !== null) return ctx.paint()
      const first = besideIn(shells, place.list === true ? null : place.project, '')[0]
      if (place.at !== '') show(place.at)
      else if (first !== undefined) show(shellAt(first))
      else {
        ctx.announce('No terminal is open. + beside the orchestrator opens one.')
        add.focus()
      }
    },
    /** `project` is the one in front, null on a place that is no project's. */
    update(view) {
      project = view.project
      const here = ctx.place().machine
      // The first look is no move: an address may have put one in front already.
      if (machine !== null && machine !== here) leave()
      machine = here
      const held = terminals.now(view.now)
      if (held.read && wanted !== null) api.to(wanted)
      shown = besideIn(held.shells, project, at)
      const front = shown.find((one) => shellAt(one) === at)
      if (front !== undefined) name = front.name
      else if (at !== '' && held.read && terminals.reads() >= known) {
        ctx.announce(`${name || 'That terminal'} is closed.`)
        leave()
      }
      const put = talk.front()
      if (stood !== null && stood !== put.node) classOn(stood, 'on-shell', false)
      stood = put.node
      if (strip.parentNode !== put.tabsAt) put.tabsAt.append(strip)
      if (node.parentNode !== put.node) put.node.append(node)
      const acting = actsOf(ctx.session()).steer && held.acts
      add.hidden = !(acting && held.opens)
      keyed(tabs, shown, shellAt, tabOf, (one, row) => {
        one.shell = row
        const [tab, dots, shut] = one.children
        const is = shellAt(row) === at
        textIn(tab, row.project === project ? row.name : `${row.name} · ${row.project}`)
        classOn(tab, 'on', is)
        tab.setAttribute('aria-pressed', String(is))
        for (const [press, words] of [
          [dots, `More about ${row.name}`],
          [shut, `Close ${row.name}`],
        ]) {
          press.hidden = !acting
          if (press.getAttribute('aria-label') !== words) press.setAttribute('aria-label', words)
        }
      })
      classOn(put.node, 'on-shell', at !== '')
      node.hidden = at === ''
      if (at === '' || screen === null) return
      const row = front ?? { project: project ?? '', task: '' }
      screen.update({ place: shellPlace(row.project, row.task, at, ctx.place().machine) })
    },
    /** The window has no room for it beside the work any more. */
    rest() {
      leave()
      if (stood !== null) classOn(stood, 'on-shell', false)
      strip.remove()
      node.remove()
    },
  }
  return api
}
