// The terminals: the ones there are, and one of them open. A real shell on this
// machine, drawn and typed into, with the keys a phone's keyboard does not have.
// Beside a task, its agent's own lane is the first of them, called Screen: typed
// into the same way, and never closed here (stopping it is the agent's menu's).
//
// What may be typed is decided by the machine at every act (`shells.ts`). What
// is here only says why not before somebody tries.
//
// **Two ways of being shown one, and the machine says which** (`mode`): `full`
// at its own door — the lane's own bytes, drawn by a VT read on the first one
// opened (`shell-full.js`), and an agent's screen typed into as the window's —
// and `cleaned` anywhere else, the drawn rows with keys taken out, an agent's
// screen watched until its keyboard is taken. Its acts are the window's own and
// under its words: New terminal, Rename…, Clear, Close.

import { actsOf } from '../acts.js'
import { keyOf } from '../controls.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { button } from './make.js'
import { dialogOf } from './over.js'
import { HOME, pathOf, shellPlace } from './place.js'
import { fullOf } from './shell-full.js'
import { gridOf } from './shell-grid.js'
import {
  bytesFor,
  followOf,
  heldBytes,
  heldLines,
  KEYS,
  linesPathOf,
  MORE_KEYS,
  pressed,
  refusalSaid,
  shellAt,
  shellNamed,
  shellOfAt,
  shellsIn,
  sizeIn,
  typingOf,
} from './shells.js'
import { hostsOf } from './work.js'

/** How often the list of them is asked for while it is looked at. */
const LIST_MS = 5_000
/** How long a size has to stand before the terminal is told. */
const SETTLE_MS = 250

export const NO_ACTS = {
  clear: 'This page was paired over a plain connection, so it can read but not type.',
  off: 'Acting from this page is off on this machine, so a terminal can be read but not typed into.',
  watching: 'Watching. Take the keyboard to type into the agent’s screen.',
}

/** The quiet word for how a terminal is shown: never a banner. */
export const MODE_WORDS = { full: 'full', cleaned: 'cleaned' }
const ENDED = 'This terminal is closed.'

export function shellScreen(ctx, shell) {
  const { node, title, sub, acts, scroll, col } = shell
  const tabs = el('nav', { class: 'tree-nav term-tabs', attrs: { 'aria-label': 'Terminals' } })
  const came = el('p', { class: 'came head-came', attrs: { role: 'status' } })
  came.hidden = true
  shell.head.after(tabs, came)
  const groups = el('div', { class: 'parts' })
  const none = el('p', { class: 'empty' })
  into(col, none, groups)

  const panel = el('div', { class: 'term' })
  panel.hidden = true
  into(node, panel)

  // New terminal always asks which project; the place it was opened from is the default.
  const picker = dialogOf('wmenu term-picker', 'New terminal')
  const projectPick = el('select', { attrs: { 'aria-label': 'Which project' } })
  const openPick = button('Open terminal', { kind: 'main' })
  openPick.setAttribute('type', 'submit')
  const cancelPick = button('Cancel', { kind: 'sheet-close', does: () => closePicker() })
  const picking = el('form', { class: 'over-body term-picker-body' })
  into(
    picking,
    into(el('label', { class: 'term-project' }), el('span', { text: 'Project' }), projectPick),
    openPick,
  )
  into(
    picker,
    into(el('div', { class: 'over-head' }), el('h2', { text: 'New terminal' }), cancelPick),
    picking,
  )
  picker.hidden = true
  picker.addEventListener('close', () => {
    picker.hidden = true
  })
  // Beside the orchestrator the terminal is put away while another tab is in front: the page has it.
  into(shell.over ?? node, picker)
  let pickerFrom = null
  function closePicker() {
    if (picker.open) picker.close()
    picker.hidden = true
  }
  picking.addEventListener('submit', (event) => {
    event.preventDefault()
    const project = projectPick.value
    if (project === '') return
    const task = pickerFrom?.of?.startsWith(`${project}/`) ? pickerFrom.of : ''
    closePicker()
    void open(project, task)
  })

  let place = null
  let list = null
  let listAt = 0
  let on = false
  /** The one that is open, as the machine names it, and what is held of it. */
  let one = null
  /** The place it was opened for: the address, but for which of them is open. */
  let oneIn = ''
  let follow = null
  /** A full terminal's follow, where the machine said `full`: its VT, and the keys its program asked for. */
  let full = null
  /** What the grid draws now: the cleaned lines held, or a full terminal's VT. */
  let shown = null
  let over = ''
  let ctrl = false
  let backing = false
  let sized = ''
  let sizing = null
  const held = heldLines()

  const say = (words, bad = false) => {
    came.hidden = words === ''
    textIn(came, words)
    classOn(came, 'is-bad', bad)
  }

  const typing = typingOf({
    ask: ctx.ask,
    keyOf,
    one: () => ({ id: one.id, since: one.since }),
    sentence: ctx.sentence,
    said: (words) => say(words, words !== ''),
  })

  // ── the terminal itself ───────────────────────────────────────────────────

  const grid = gridOf({
    follows: (is) => {
      newest.hidden = is
    },
    back: () => void back(),
  })
  const newest = button('Newest', { kind: 'term-newest', icon: 'chevron', does: () => grid.end() })
  newest.hidden = true
  const lost = el('p', { class: 'term-lost', attrs: { role: 'status' } })
  lost.hidden = true
  const field = el('textarea', {
    class: 'term-type',
    attrs: {
      'aria-label': 'Type in the terminal. Ctrl and ] leaves it.',
      autocapitalize: 'off',
      autocomplete: 'off',
      autocorrect: 'off',
      spellcheck: 'false',
      enterkeyhint: 'send',
      placeholder: 'Tap here to type',
      rows: '1',
    },
  })
  const keys = el('div', { class: 'term-keys', attrs: { role: 'toolbar', 'aria-label': 'Keys' } })
  const screen = el('div', { class: 'term-screen' })
  into(screen, lost, grid.node, newest)
  const why = el('p', { class: 'quiet term-why' })
  why.hidden = true
  const hint = el('p', {
    class: 'quiet term-hint',
    text: 'Click the terminal to type. Ctrl and ] leaves it.',
  })
  into(panel, screen, why, hint, field, keys)

  const send = (data, pasted = false) => {
    if (one === null || over !== '' || whyNot() !== '') return
    grid.end()
    typing.type(full === null || pasted ? data : full.keyed(data), pasted)
  }
  const hold = (is) => {
    ctrl = is
    holdKey?.setAttribute('aria-pressed', is ? 'true' : 'false')
  }
  let holdKey = null
  const keyOfRow = (key) => {
    const made = button(key.label, {
      kind: 'term-key',
      label: key.name,
      does: () => {
        if (key.holds) {
          hold(!ctrl)
          return
        }
        hold(false)
        if (key.paste) void paste()
        else send(bytesFor(key))
      },
    })
    // The field keeps the focus, so a phone's keyboard stays up.
    made.addEventListener('pointerdown', (event) => event.preventDefault())
    if (key.holds) {
      holdKey = made
      made.setAttribute('aria-pressed', 'false')
    }
    return made
  }
  const rest = el('div', { class: 'term-more' })
  rest.hidden = true
  const fold = button('more', { kind: 'term-key', label: 'More keys' })
  fold.setAttribute('aria-expanded', 'false')
  fold.addEventListener('pointerdown', (event) => event.preventDefault())
  fold.addEventListener('click', () => {
    rest.hidden = !rest.hidden
    fold.setAttribute('aria-expanded', rest.hidden ? 'false' : 'true')
    // Where the screen is too short for all of them, the new ones are what is seen.
    if (!rest.hidden) keys.scrollIntoView?.({ block: 'end' })
  })
  into(keys, ...KEYS.map(keyOfRow), fold, rest)
  into(rest, ...MORE_KEYS.map(keyOfRow))
  if (typeof navigator.clipboard?.readText === 'function') {
    into(rest, keyOfRow({ label: 'paste', name: 'Paste', paste: true }))
  }

  async function paste() {
    try {
      send((await navigator.clipboard.readText()).replace(/\r?\n/g, '\r'), true)
    } catch (err) {
      const no = err?.name === 'NotAllowedError'
      say(
        no
          ? 'The browser did not allow pasting. Hold your finger on the field and paste there.'
          : 'The browser did not hand over what was copied.',
        true,
      )
    }
  }

  const letters = (data) => {
    if (ctrl && [...data].length === 1) {
      hold(false)
      send(heldBytes(data))
    } else send(data.replace(/\r?\n/g, '\r'))
  }
  field.addEventListener('beforeinput', (event) => {
    if (event.isComposing) return
    const kinds = {
      deleteContentBackward: 'Backspace',
      deleteContentForward: 'Delete',
      insertLineBreak: 'Enter',
      insertParagraph: 'Enter',
    }
    const key = kinds[event.inputType]
    if (key !== undefined) {
      event.preventDefault()
      send(bytesFor({ key }))
      return
    }
    const data = event.data ?? ''
    if (data === '' || !event.cancelable) return
    event.preventDefault()
    letters(data)
  })
  // What got past it lands in the field, which is emptied: a word put together on the way.
  const landed = () => {
    const words = field.value
    field.value = ''
    if (words !== '') letters(words)
  }
  field.addEventListener('input', (event) => {
    if (!event.isComposing) landed()
  })
  field.addEventListener('compositionend', landed)
  field.addEventListener('paste', (event) => {
    event.preventDefault()
    const words = event.clipboardData?.getData('text/plain') ?? ''
    send(words.replace(/\r?\n/g, '\r'), true)
  })
  field.addEventListener('keydown', (event) => {
    if (event.isComposing) return
    const key = pressed(event)
    // Every key here is the terminal's and none is the page's, but the way out.
    event.stopPropagation()
    if (key === null) return
    event.preventDefault()
    hold(false)
    if (key.leave) grid.node.focus()
    else send(key.bytes)
  })
  field.addEventListener('focus', () => {
    classOn(panel, 'is-typing', true)
    fit()
  })
  field.addEventListener('blur', () => classOn(panel, 'is-typing', false))
  const focus = () => field.focus({ preventScroll: true })
  grid.node.addEventListener('click', (event) => {
    // A link is followed and a selection is kept; anything else is somebody about to type.
    if (event.target.closest?.('a') !== null) return
    if (String(getSelection() ?? '') === '') focus()
  })
  grid.node.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    focus()
  })

  /** The terminal told the size of the box, where this page may tell it anything. */
  function fit() {
    clearTimeout(sizing)
    sizing = setTimeout(async () => {
      const frame = shown?.frame() ?? null
      if (!on || one === null || over !== '' || frame === null || whyNot() !== '') return
      const box = grid.node
      // Cells are measured and never guessed: a face may still be on its way.
      const size = sizeIn(box.clientWidth - 16, box.clientHeight - 12, grid.measure())
      if (box.clientHeight === 0) return
      grid.draw(shown, { anew: false, touched: new Set() })
      const want = `${shellAt(one)}:${size.cols}x${size.rows}`
      if (size.cols === frame.cols && size.rows === frame.rows) return
      if (want === sized && frame.cols === size.cols) return
      sized = want
      // A full terminal's VT is made the new size before the lane is: its program's repaint comes
      // down the stream, and may come before this act is answered, drawn at the size it was drawn for.
      full?.resized(size.cols, size.rows)
      await typing.send({ do: 'resize', id: one.id, since: one.since, ...size })
    }, SETTLE_MS)
  }
  if (typeof ResizeObserver === 'function') new ResizeObserver(fit).observe(grid.node)

  async function back() {
    if (backing || one === null || !held.more()) return
    backing = true
    const mine = one
    const answer = await ctx.ask('GET', linesPathOf(one, held.first()))
    if (mine === one && answer.status === 200 && answer.body.why === null) {
      const n = held.back(answer.body)
      // What is there is not what came before this any more: read again from where it is.
      if (n === null) start(one)
      else grid.back(held, n)
    }
    backing = false
  }

  /** It ended, or could not be read: said over what it showed, and the list asked again. */
  function ended(reason, words) {
    over = reason === 'unread' ? '' : words || ENDED
    textIn(lost, words)
    lost.hidden = false
    if (reason === 'gone' || reason === 'let go') listAt = 0
    // Acting went off on the machine: the keyboard it took was given back, and it is watched again.
    if (reason === 'let go') {
      over = ''
      setTimeout(() => one !== null && start(one), 0)
    }
    ctx.paint()
  }
  const connected = (is) => {
    if (over !== '') return
    if (is) textIn(lost, 'Not connected. What is here may be old.')
    lost.hidden = !is
  }

  function start(next) {
    stop()
    one = next
    naming.hidden = true
    over = ''
    say('')
    held.forget()
    grid.clear()
    grid.label(
      next.agent === true ? 'What the agent shows' : `What ${next.name ?? 'the terminal'} shows`,
    )
    if (list?.mode === 'full') {
      let had = false
      full = fullOf({
        one: next,
        drawn: (vt, changed) => {
          shown = vt
          if (!had) grid.measure()
          grid.draw(vt, changed)
          if (!had) fit()
          had = true
          lost.hidden = true
        },
        over: ended,
        lost: connected,
      })
      return
    }
    shown = held
    follow = followOf({
      one: next,
      took: (frame) => {
        const had = held.frame() !== null
        const changed = held.took(frame)
        // Only what is read at its end is let go of.
        if (grid.follows()) held.trim()
        if (!had) grid.measure()
        grid.draw(held, changed)
        if (!had) fit()
        lost.hidden = true
      },
      over: ended,
      lost: connected,
      ended: () => ctx.freshen(),
    })
  }

  function stop() {
    follow?.close()
    follow = null
    full?.close()
    full = null
    shown = null
    one = null
    sized = ''
    typing.clear()
    hold(false)
    clearTimeout(sizing)
    newest.hidden = true
    lost.hidden = true
  }

  // ── which there are ───────────────────────────────────────────────────────

  async function look() {
    listAt = ctx.now()
    const answer = await ctx.ask('GET', '/api/shells')
    if (answer.status === 200) list = answer.body
    else if (list === null)
      list = { shells: [], why: ctx.sentence(answer), acts: false, opens: false }
    ctx.paint()
  }

  function whyNot() {
    if (!actsOf(ctx.session()).steer) return NO_ACTS.clear
    if (list !== null && list.acts !== true) return NO_ACTS.off
    return untaken(one) ? NO_ACTS.watching : ''
  }

  /** An agent's screen, shown cleaned, whose keyboard this device has not taken. */
  const untaken = (shell) =>
    shell?.agent === true && list?.mode !== 'full' && listed(shell)?.taken !== true
  const listed = (shell) => (list?.shells ?? []).find((each) => shellAt(each) === shellAt(shell))

  /** Take an agent's keyboard, or give it back: an act of its own, written down. */
  async function keyboard(take) {
    const mine = one
    if (mine === null) return
    const answer = await typing.send({
      do: take ? 'take' : 'let go',
      id: mine.id,
      since: mine.since,
    })
    if (answer.status !== 200) {
      say(refusalSaid(answer, ctx.sentence), true)
      return
    }
    await look()
    if (take && one === mine) focus()
  }

  async function open(project, task) {
    say('Opening…')
    const box = panel.hidden ? scroll : grid.node
    const cell = panel.hidden ? { width: 8, height: 18 } : grid.measure()
    // Not drawn yet, it has no size to be: a usual one, until it is (`fit`).
    const size =
      box.clientWidth > 0
        ? sizeIn(box.clientWidth - 16, box.clientHeight - 12, cell)
        : { cols: 100, rows: 30 }
    const answer = await typing.send({ do: 'open', project, task, ...size })
    if (answer.status !== 200) {
      say(refusalSaid(answer, ctx.sentence), true)
      return
    }
    say('')
    await look()
    // Its project's, wherever it starts: the window has it along its bottom with the others.
    ctx.go(
      shellPlace(project, '', answer.body.rev, place?.machine),
      place?.project === project && place.of === '' ? 'replace' : 'push',
    )
    focus()
  }

  async function close(mine = one) {
    if (mine === null) return
    const answer = await typing.send({ do: 'close', id: mine.id, since: mine.since })
    if (answer.status !== 200) {
      say(refusalSaid(answer, ctx.sentence), true)
      return
    }
    await look()
    if (one === null || shellAt(one) !== shellAt(mine)) return
    stop()
    ctx.go(shellPlace(place.project, place.of, '', place.machine), 'replace')
  }

  // Call it something else, as the window's own Rename… does: a box, then Save.
  const naming = el('form', { class: 'term-name' })
  const nameBox = el('input', {
    attrs: { type: 'text', maxlength: '80', 'aria-label': 'What it is called' },
  })
  const save = button('Save', { kind: 'main' })
  save.setAttribute('type', 'submit')
  into(naming, nameBox, save)
  naming.hidden = true
  naming.addEventListener('submit', (event) => {
    event.preventDefault()
    void rename()
  })

  async function rename() {
    const mine = one
    const name = nameBox.value.trim()
    if (mine === null || name === '') return
    const answer = await typing.send({ do: 'rename', id: mine.id, since: mine.since, name })
    if (answer.status !== 200) {
      say(refusalSaid(answer, ctx.sentence), true)
      return
    }
    naming.hidden = true
    await look()
  }

  /** Every project a terminal may be opened in, including one only a listed screen names. */
  function projectNames() {
    return [
      ...new Set([
        ...hostsOf(ctx.store(), HOME).map((host) => host.project),
        ...(list?.shells ?? []).map((one) => one.project),
      ]),
    ].sort((a, b) => a.localeCompare(b))
  }

  function askOpen() {
    const names = projectNames()
    if (names.length === 0) {
      say('No project is open here.', true)
      return
    }
    pickerFrom = place
    const chosen = names.includes(place?.project) ? place.project : names[0]
    projectPick.replaceChildren(
      ...names.map((name) => {
        const option = el('option', { text: name, attrs: { value: name } })
        if (name === chosen) option.setAttribute('selected', '')
        return option
      }),
    )
    projectPick.value = chosen
    picker.hidden = false
    if (!picker.open) picker.showModal()
    projectPick.focus()
  }

  function mayOpen() {
    const no = whyNot()
    return (
      list?.opens === true &&
      list.why === null &&
      (no === '' || no === NO_ACTS.watching) &&
      projectNames().length > 0
    )
  }

  // The window's own words for a terminal's acts (`terminalMenuItems`, the `+` menu's New terminal).
  const another = button('New terminal', { does: () => askOpen() })
  function askName() {
    naming.hidden = !naming.hidden
    if (!naming.hidden) {
      nameBox.value = (one === null ? null : listed(one))?.name ?? one?.name ?? ''
      nameBox.focus()
    }
  }
  const renamed = button('Rename…', { does: askName })
  // As the window's Clear: the shell's own `clear`, typed as the window types it.
  const cleared = button('Clear', { does: () => send('clear\r') })
  const take = button('Take the keyboard', { does: () => void keyboard(true) })
  const giveBack = button('Give it back', { does: () => void keyboard(false) })
  const shut = button('Close', { kind: 'danger', does: () => void close() })
  into(acts, another, take, giveBack, renamed, cleared, shut, naming)

  const named = (task) => ctx.rows().find((row) => row.id === task)?.name

  function listIn() {
    title.textContent !== 'Terminals' && textIn(title, 'Terminals')
    // Only terminals a person opened. An agent's Screen stays reachable from its own page.
    const shells = (list?.shells ?? []).filter((one) => one.agent !== true)
    // No nought: an empty list says nothing in the count, and the quiet word for how they are shown.
    const count =
      shells.length === 0 ? '' : shells.length === 1 ? '1 open' : `${shells.length} open`
    const how = list === null ? '' : (MODE_WORDS[list.mode] ?? MODE_WORDS.cleaned)
    textIn(sub, [count, how].filter((one) => one !== '').join(' · '))
    // Empty projects stay out of the list; they remain choices in New terminal's picker.
    const names = [...new Set(shells.map((one) => one.project))].sort((a, b) => a.localeCompare(b))
    const mine = names.map((project) => ({ key: project, project }))
    none.hidden = list !== null && list.why === null && shells.length > 0
    textIn(
      none,
      list === null
        ? 'Asking the machine…'
        : noneSaid(list.why) || (shells.length === 0 ? 'No terminal is open.' : ''),
    )
    classOn(none, 'ld', list === null)
    another.hidden = !mayOpen()
    keyed(
      groups,
      list !== null && list.why === null ? mine : [],
      (host) => host.key,
      () => {
        const part = el('section', { class: 'sec term-group' })
        const head = el('header', { class: 'term-head' })
        into(head, el('h3'))
        return into(part, head, el('ul', { class: 'plain-rows' }))
      },
      (part, host) => {
        const [head, rows] = part.children
        textIn(head.firstChild, host.project)
        keyed(
          rows,
          shells.filter((one) => one.project === host.project),
          shellAt,
          () =>
            into(
              el('li', { class: 'plain-row' }),
              el('a', { class: 'plain-name' }),
              el('span', { class: 'plain-said' }),
            ),
          (row, shown) => {
            const task = named(shown.task) ?? (shown.agent === true ? shown.name : shown.task)
            textIn(
              row.firstChild,
              shown.agent === true ? `Screen · ${task || shown.name}` : shown.name,
            )
            row.firstChild.setAttribute(
              'href',
              pathOf(shellPlace(shown.project, shown.task, shellAt(shown), place.machine)),
            )
            row.lastChild.hidden = shown.task === ''
            textIn(
              row.lastChild,
              shown.task === ''
                ? ''
                : `${shown.agent === true ? 'Agent’s screen · ' : ''}Beside ${task}`,
            )
          },
        )
        rows.hidden = rows.childElementCount === 0
      },
    )
  }

  function openIn() {
    const own = shellsIn(list?.shells ?? [], place.project, place.of)
    const asked = shellOfAt(place.at)
    // The one that is shown stays, ended or not, until another is chosen: the next
    // one's screen in its place would be typed into by somebody typing to this one.
    const here = pathOf(shellPlace(place.project, place.of, '', place.machine))
    const stays = one !== null && oneIn === here && (asked === null || shellAt(one) === place.at)
    const want = stays
      ? one
      : asked === null
        ? (own[0] ?? null)
        : (own.find((each) => shellAt(each) === place.at) ?? (list === null ? null : asked))
    textIn(title, place.of === '' ? place.project : (named(place.of) ?? place.of))
    const screen = want?.agent === true
    // How it is shown, in a quiet word beside where it is: full or cleaned, never a banner.
    const mode = list === null ? '' : ` · ${MODE_WORDS[list.mode] ?? MODE_WORDS.cleaned}`
    textIn(
      sub,
      `${place.of === '' ? 'Terminals' : `${screen ? 'Screen' : 'Terminals'}, ${place.project}`}${mode}`,
    )
    tabs.hidden = own.every((each) => want !== null && shellAt(each) === shellAt(want))
    keyed(
      tabs,
      own,
      shellAt,
      () => el('a', { class: 'tree-tab' }),
      (tab, each) => {
        textIn(tab, shellNamed(each))
        tab.setAttribute(
          'href',
          pathOf(shellPlace(place.project, place.of, shellAt(each), place.machine)),
        )
        const is = want !== null && shellAt(each) === shellAt(want)
        classOn(tab, 'on', is)
        if (is) tab.setAttribute('aria-current', 'page')
        else tab.removeAttribute('aria-current')
      },
    )
    if (want === null) {
      if (one !== null) stop()
    } else if (one === null || shellAt(one) !== shellAt(want)) {
      start(want)
      oneIn = here
    }
    const no = whyNot()
    const watching = no === NO_ACTS.watching
    panel.hidden = want === null
    scroll.hidden = want !== null
    none.hidden = want !== null
    textIn(
      none,
      list === null ? 'Asking the machine…' : noneSaid(list.why) || 'No terminal is open here.',
    )
    keyed(groups, [], () => '')
    const mayAct = (no === '' || watching) && list !== null
    another.hidden = !mayOpen()
    renamed.hidden = !mayAct || want === null || screen
    cleared.hidden = no !== '' || want === null || over !== '' || screen
    take.hidden = !watching || over !== ''
    giveBack.hidden = !(screen && list?.mode !== 'full' && listed(want)?.taken === true)
    shut.hidden = no !== '' || want === null || over !== '' || screen
    why.hidden = no === '' || list === null
    textIn(why, no)
    const quiet = no !== '' || over !== ''
    // Once it ended its notice has a row of its own, over nothing it showed.
    classOn(panel, 'is-over', over !== '')
    field.hidden = quiet
    hint.hidden = quiet
    keys.hidden = quiet
  }

  return {
    node,
    title,
    type: () => {
      if (!panel.hidden) focus()
    },
    /** For the tabs beside the orchestrator (`shell-beside.js`): a new one, one closed, and a tab's menu. */
    make: (project) => (project === null ? askOpen() : open(project, '')),
    shut: (row) => close(row),
    menu(row) {
      const off = whyNot()
      return [
        { label: 'Rename…', glyph: 'edit', off, pick: askName },
        { label: 'Clear', glyph: 'terminal', off, pick: () => send('clear\r') },
        { label: 'Close', glyph: 'close', danger: true, pick: () => void close(row) },
      ]
    },
    update(view) {
      on = true
      const was = place
      place = view.place
      if (was !== place) closePicker()
      if (
        was === null ||
        was.project !== place.project ||
        was.of !== place.of ||
        was.list !== place.list
      )
        say('')
      // Asked again where the screen is opened, and now and then while it is looked at.
      if (ctx.now() - listAt > LIST_MS) void look()
      tabs.hidden = true
      if (place.project === null || place.list === true) {
        if (one !== null) stop()
        panel.hidden = true
        scroll.hidden = false
        for (const press of [another, renamed, cleared, take, giveBack, shut]) press.hidden = true
        listIn()
      } else openIn()
    },
    /** Not the screen any more: nothing is followed, and the next look asks again. */
    close() {
      if (!on) return
      on = false
      listAt = 0
      closePicker()
      stop()
      panel.hidden = true
    },
  }
}

const noneSaid = (why) =>
  why === null ? '' : why === 'off' ? 'This Tade does not show its terminals here.' : why
