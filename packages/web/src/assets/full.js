// The full view: the window itself, drawn by the phone (§10 T4 of the Duo
// plan). This is the page at `/draw/`, whose import map loads the window's own
// drawing — `view.ts`, the panels, the hit map, the keymap — and it runs that
// drawing on the state the machine sends (`far.ts`), at this screen's size, in
// Tade's tones. Nothing here draws a row the window did not: the rows are
// `FarFace.draw`'s, put into the DOM by `full-grid.js`.
//
// What happens on the phone, at once: drawing at its size and drawing again on
// a rotate, a fold or the keyboard rising (`ResizeObserver` and
// `visualViewport`); a tap, a swipe and a key, answered by the window's own
// face (`FarFace`); opening a link and copying a selection, which the machine
// says it cannot do for a phone (`ON_A_PHONE`). What crosses: where this phone
// looks and how big it is (`POST /api/window/look`), and what the window would
// *do*, one act each (`POST /api/window/act`) — answered on the stream the
// overview reads too, as `window` frames.
//
// **The sidebar is this phone's to size** (`full-side.js`): its edge dragged
// by a finger or the mouse, put away behind the panel's List on a narrow
// screen — where choosing an agent in it puts it away again, as a drawer
// does — and both kept on this device.
//
// **When the machine cannot be reached the last window stays**, marked stale
// over its foot (`FarFace.lost`), and the page asks again on the same bounded
// backoff as the overview (`live.js`); a frame it could not build on asks for
// the window whole.

import { el, into } from './dom.js'
import { drawingOf, epochAgain, olderBar, olderSaid } from './full-face.js'
import { fitOf, foldUnder } from './full-fit.js'
import { gridOn, safeLink } from './full-grid.js'
import { keysOn } from './full-keys.js'
import { panelOn } from './full-panel.js'
import { keepSide, keptSide, sideFor, sideWith } from './full-side.js'
import { touchOn } from './full-touch.js'
import { backoffAt } from './live.js'
import { MODES, modeNow, orientationOf, turns } from './mode.js'
import { restarter } from './restart.js'
import { shellBars } from './shell-bars.js'
import { modeSwitch } from './switch.js'

/** How often a look is renewed while the page is open: well inside the window's `LOOK_MS`. */
const RENEW_MS = 8_000

const held = {
  csrf: null,
  /** This device's session, as `/api/devices` answered it: whether it may ask for a restart. */
  session: null,
  /**
   * Whether Tade must start again before this page can be trusted: said by the
   * machine (`restart` on the stream, `own-code.ts`), or found here, a drawing
   * older than this page (`full-face.js`).
   */
  restart: false,
  /** What an older drawing costs here, in the page's words, or `''`. */
  older: '',
  /** The restart bar's line for it, or `''`. */
  olderLine: '',
  /**
   * Which start of the machine's Tade this page's drawing came from
   * (`tade-epoch`, `drawn.ts`), or `''` until a stream says.
   */
  epoch: document.querySelector('meta[name="tade-epoch"]')?.getAttribute('content') ?? '',
  /** The page's own files changed while a selection was being made: reloaded when it is done. */
  reloadOwed: false,
  /** How many of this page's streams have opened: `epochAgain`'s `unsaid` is an earlier one with no epoch. */
  opens: 0,
  /** The window's own drawing, once it has loaded: `browser.ts`'s namespace. */
  tade: null,
  face: null,
  last: null,
  fit: null,
  /** Acts in the order they were pressed, one after another. */
  sending: Promise.resolve(),
  tries: 0,
  source: null,
  drawing: false,
  /**
   * The agent the overview opened this page on (`/draw/?agent=<id>`, §10 T5
   * of the Duo plan), until the first window has arrived to open it in.
   */
  opening: agentAsked(),
  /** The sidebar as this device keeps it (`full-side.js`), and as it is drawn now. */
  side: {},
  drawnSide: { hidden: false, width: null },
  /** What a finger or the mouse holds down (`FarFace.grab`), and when the edge was last tapped. */
  holding: null,
  /** How far from the finger the edge it took hold of was, which a drag keeps. */
  heldOff: { x: 0, y: 0 },
  edgeTappedAt: 0,
}

/** The agent named in the address, taken out of it as it is read so a reload does not open it again. */
function agentAsked() {
  const asked = new URLSearchParams(location.search).get('agent')
  if (location.search !== '') history.replaceState(history.state, '', location.pathname)
  return asked === null || asked === '' ? null : asked
}

/* ── the page ─────────────────────────────────────────────────────────────── */

// The window has the whole of the glass: everything else is in the panel
// pulled out of the right edge (`full-panel.js`), and Copy and Done float over
// the window only while a selection is being made.
const copy = el('button', { class: 'fv-tap', text: 'Copy', attrs: { type: 'button' } })
const done = el('button', { class: 'fv-tap', text: 'Done', attrs: { type: 'button' } })
const choosing = el('div', {
  class: 'fv-select ui-panel',
  attrs: { role: 'group', 'aria-label': 'Selection' },
})
into(choosing, copy, done)
choosing.hidden = true
const typeButton = el('button', {
  class: 'fv-tap',
  text: 'Type',
  attrs: { type: 'button', 'aria-label': 'Show the keyboard' },
})
const listButton = el('button', {
  class: 'fv-tap fv-list',
  text: 'List',
  attrs: { type: 'button', 'aria-pressed': 'true', 'aria-label': 'The projects list' },
})
const views = el('div', { class: 'fv-views' })
into(views, listButton, typeButton)
const room = el('main', { class: 'fv-room', attrs: { id: 'main' } })
const grid = gridOn(room)
// The restart bar, above the window and never over it: a window drawn under it
// would lose its top rows to a sentence. Hidden, it takes no room at all.
const bar = el('div', { class: 'fv-bar ui-panel', attrs: { role: 'status' } })
bar.hidden = true
document.body.replaceChildren(bar, room, choosing)
document.body.classList.add('fv')
const panel = panelOn(document.body, [modeSwitch('full'), views])
const keys = keysOn(panel.keys, document.body, (bytes) => key(bytes), { desk: () => !turns() })

/** What the page is doing, or what went wrong, in its own sentence: in the panel, and briefly over the window. */
function say(words) {
  panel.say(words)
}

/* ── the restart bar ──────────────────────────────────────────────────────── */

// The overview's restart bar (`shell-bars.js`), in this page: the same words
// and the same press (`restart.js`), so restarting Tade from the full view is
// what it is from the overview. What an older drawing costs here is said in
// place of the bar's general line, because that is the line somebody needs.
const restarting = restarter({ ask, session: () => held.session }, () => paintBar())

function paintBar() {
  const [said] = shellBars(
    {
      refused: null,
      restart: held.restart,
      restarting: restarting.standing(),
      changed: false,
      newer: false,
    },
    { restart: () => restarting.press(), reload: () => {}, update: () => {} },
  )
  const was = bar.hidden
  bar.hidden = said === undefined
  if (was !== bar.hidden) refit()
  if (said === undefined) return
  const under =
    said.key === 'restart' && held.olderLine !== '' ? held.olderLine : (said.under ?? '')
  const wanted = `${said.key}|${said.lead}|${under}`
  if (bar.dataset.said === wanted) return
  bar.dataset.said = wanted
  bar.dataset.bar = said.key
  const words = el('p', { class: 'fv-bar-words' })
  into(words, el('strong', { text: said.lead }))
  if (under !== '') words.append(' ', under)
  const glyph = el('span', {
    class: 'fv-bar-glyph',
    text: said.glyph,
    attrs: { 'aria-hidden': 'true' },
  })
  bar.replaceChildren(glyph, words)
  if (said.press !== undefined) {
    const press = el('button', {
      class: 'fv-tap fv-bar-press',
      text: said.press.said,
      attrs: { type: 'button' },
    })
    press.addEventListener('click', said.press.does)
    bar.append(press)
  }
}

/* ── talking to the machine ───────────────────────────────────────────────── */

async function ask(method, path, body) {
  const headers = {}
  if (body !== undefined) headers['content-type'] = 'application/json'
  if (held.csrf !== null) headers['x-tade-csrf'] = held.csrf
  try {
    const answer = await fetch(path, {
      method,
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    let got = null
    try {
      got = await answer.json()
    } catch (problem) {
      // An answer that is not JSON is still its status; what it was is said
      // where a refusal is, so a broken answer is never a silent one.
      got = { said: `The machine’s answer could not be read: ${String(problem).slice(0, 120)}` }
    }
    return { status: answer.status, body: got }
  } catch (problem) {
    // Unreachable, which is a state and not an exception: said with its why.
    return {
      status: 0,
      body: { said: `The machine is not answering: ${String(problem).slice(0, 120)}` },
    }
  }
}

/** Where this phone looks and how big it is; `whole` asks for the window whole. */
async function look(whole = false) {
  if (held.face === null || held.fit === null) return
  const answer = await ask('POST', '/api/window/look', {
    own: held.face.looking() ?? undefined,
    columns: held.fit.columns,
    rows: held.fit.rows,
    rev: whole ? null : held.face.rev,
  })
  if (answer.status === 401 || answer.status === 403) location.replace('/pair')
  else if (answer.status === 404) {
    say('This machine draws no window to share: its Tade has no window open.')
  } else if (answer.status !== 200) say(refusalOf(answer))
}

/** One act: what the window would do, in the order it was pressed. */
function act(intent) {
  const own = held.face?.looking() ?? undefined
  held.sending = held.sending.then(async () => {
    const answer = await ask('POST', '/api/window/act', { key: keyOf(), intent, own })
    if (answer.status !== 200) say(refusalOf(answer))
  })
}

/** Tade's own sentence for a refusal, or the page's for one it cannot name. */
function refusalOf(answer) {
  if (typeof answer.body?.said === 'string') return answer.body.said
  if (answer.status === 0) return 'The machine is not answering.'
  if (typeof answer.body?.error === 'string') return `Refused: ${answer.body.error}`
  return 'Something went wrong here.'
}

/** A fresh idempotency key, out of this browser's own randomness. */
function keyOf() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID().replaceAll('-', '')
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return [...bytes].map((one) => one.toString(16).padStart(2, '0')).join('')
}

function openStream() {
  // The window and nothing else: this page reads no snapshot or delta, so the
  // stream sends none (`windowOnlyOf`).
  const source = new EventSource('/api/stream?only=window')
  held.source = source
  source.addEventListener('open', () => {
    held.opens += 1
    held.tries = 0
    if (held.older === '') say('')
    // What arrived while the stream was down is not here: the window whole.
    void look(true)
  })
  source.addEventListener('window', (event) => {
    let message = null
    try {
      message = JSON.parse(event.data)
    } catch (problem) {
      say(`A frame from the machine could not be read: ${String(problem).slice(0, 120)}`)
      return
    }
    if (held.face === null) return
    if (!held.face.take(message)) void look(true)
    else if (held.opening !== null) opened()
    soon()
  })
  source.addEventListener('revoked', () => {
    source.close()
    location.replace('/pair')
  })
  // Which start of Tade this stream is from, first on it: another than the
  // drawing's is a Tade that went and came back, however it went, and the page
  // is drawn again from the new one's drawing. A blink is the same start.
  source.addEventListener('epoch', (event) => {
    let told = ''
    try {
      told = JSON.parse(event.data)?.epoch ?? ''
    } catch (problem) {
      say(`Which Tade answered could not be read: ${String(problem).slice(0, 120)}`)
      return
    }
    // `open` is heard before this on the same stream, so an earlier one is `opens > 1`.
    const now = epochAgain(held.epoch, told, held.opens > 1)
    held.epoch = now.epoch
    if (now.reload) location.reload()
  })
  // The page's own files changed on the machine (`reloading.ts`, from the
  // repository only), as `boot.js` hears it. Nothing typed is held here — a
  // key goes to the window as it is pressed — so the page reloads at once,
  // unless a selection is being made: then when it is done.
  source.addEventListener('reload', () => {
    if (selecting()) held.reloadOwed = true
    else location.reload()
  })
  // Tade's code changed since it started (`own-code.ts`, `reloading.ts`): sent
  // to every stream as it opens and as it happens, this page's included.
  source.addEventListener('restart', () => {
    held.restart = true
    paintBar()
  })
  const lost = (words) => {
    held.face?.lost(Date.now())
    say(words)
    soon()
  }
  source.addEventListener('notice', () => {
    source.close()
    lost('Tade is closing on the machine.')
    setTimeout(openAgain, backoffAt(held.tries))
  })
  source.addEventListener('too_many', () => {
    source.close()
    lost('This device has too many pages of Tade open.')
  })
  source.addEventListener('error', () => {
    if (restarting.going()) restarting.ended()
    if (source.readyState !== 2) return
    source.close()
    lost('Reconnecting…')
    setTimeout(openAgain, backoffAt(held.tries))
  })
}

function openAgain() {
  held.tries += 1
  openStream()
}

/** The agent the overview asked for, opened as a tap on its row would open it. */
function opened() {
  const task = held.opening
  held.opening = null
  const press = held.face.open(task)
  if (press.intents.length === 0 && !press.draw) say('That agent is not in the window any more.')
  pressed(press)
}

/* ── drawing ──────────────────────────────────────────────────────────────── */

/** Draw on the next frame the browser paints, once however often it is asked. */
function soon() {
  if (held.drawing) return
  held.drawing = true
  requestAnimationFrame(() => {
    held.drawing = false
    paint()
  })
}

function paint() {
  const { tade, face, fit } = held
  if (tade === null || face === null || fit === null) return
  const drawn = face.draw(
    { width: fit.columns, height: fit.rows, skin: tade.skin.COLOUR, now: Date.now() },
    held.last,
  )
  if (drawn === null) return
  grid.paint(drawn.rows)
  choosing.hidden = !selecting()
}

/** Fit the window to the room it has now; a new size is told to the machine. */
function refit() {
  handleSide()
  const box = room.getBoundingClientRect()
  // What floats over the window starts at its top, under the restart bar.
  document.body.style.setProperty('--fv-top', `${Math.round(box.top)}px`)
  if (box.width < 1 || box.height < 1) return
  const measured = grid.measure()
  const screen = { width: globalThis.innerWidth, height: globalThis.innerHeight }
  const fitted = fitOf({
    width: box.width,
    height: box.height,
    screen,
    touch: turns(),
    ...measured,
  })
  grid.size(fitted)
  // The fold is the centre of the glass, and the grid sits beside the handle:
  // the edge goes on the column the centre is over, read off where it is laid.
  const fit = fitted.book
    ? {
        ...fitted,
        sidebar: foldUnder({
          glass: screen.width,
          left: grid.node.getBoundingClientRect().left,
          cell: fitted.font * measured.ratio,
          columns: fitted.columns,
        }),
      }
    : fitted
  const was = held.fit
  held.fit = fit
  sideNow()
  document.body.classList.toggle('fv-book', fit.book)
  held.last = held.tade === null ? null : new held.tade.LastFrame()
  if (was === null || was.columns !== fit.columns || was.rows !== fit.rows) void look()
  soon()
}

/** What the safe area is on each side: a probe the stylesheet pads with it, never seen. */
const insets = el('div', { class: 'fv-insets', attrs: { 'aria-hidden': 'true' } })
document.body.append(insets)

/**
 * The handle on whichever side the phone's own inset is the wider, so the
 * gutter it needs costs the window nothing there: the right unless the left
 * is wider (`full.css`'s `fv-start`). Read again at every refit: turning the
 * phone moves the camera's side.
 */
function handleSide() {
  const style = getComputedStyle(insets)
  const left = Number.parseFloat(style.paddingLeft) || 0
  const right = Number.parseFloat(style.paddingRight) || 0
  document.body.classList.toggle('fv-start', left > right)
}

/* ── the sidebar ──────────────────────────────────────────────────────────── */

/** The way up this screen is held now, which the sidebar is kept for. */
function heldWay() {
  return orientationOf(globalThis.innerWidth, globalThis.innerHeight)
}

/** The sidebar drawn as this device keeps it for this way up, and the List press saying so. */
function sideNow() {
  if (held.fit === null) return
  const now = sideFor(held.side, heldWay(), { narrow: held.fit.narrow, fold: held.fit.sidebar })
  held.drawnSide = now
  held.face?.hideSidebar(now.hidden)
  held.face?.holdSidebar(now.width)
  listButton.setAttribute('aria-pressed', now.hidden ? 'false' : 'true')
  held.last = held.tade === null ? null : new held.tade.LastFrame()
}

/** A browser that lends the page no store: the sidebar is as it is put until the page closes, and that is said. */
function sideUnkept(problem) {
  say(
    `This browser keeps nothing for the page (${String(problem).slice(0, 80)}): the sidebar is as you put it until this page closes.`,
  )
}

/** A choice about the sidebar this way up, kept and drawn. */
function sideChosen(change) {
  held.side = sideWith(held.side, heldWay(), change, held.drawnSide)
  keepSide(held.side, sideUnkept)
  sideNow()
  soon()
}

listButton.addEventListener('click', () => sideChosen({ hidden: !held.drawnSide.hidden }))

/**
 * What a press at a point takes hold of. A mouse takes what is under it —
 * an edge or a scrollbar — and a finger an edge within a cell or two of it,
 * since no finger is one cell wide; a finger on a bar swipes, as everywhere
 * else on the window, rather than dragging its thumb the other way.
 */
function grabAt(clientX, clientY, how) {
  const face = held.face
  const cell = grid.cellAt(clientX, clientY)
  if (face === null || cell === null) return null
  if (how === 'mouse') return withOff(face.grab(cell.x, cell.y), 0, 0)
  for (const dy of [0, -1, 1]) {
    for (const dx of [0, -1, 1, -2, 2]) {
      const shape = face.shapeAt(cell.x + dx, cell.y + dy)
      if (shape === 'ew-resize' || shape === 'ns-resize') {
        return withOff(face.grab(cell.x + dx, cell.y + dy), dx, dy)
      }
    }
  }
  return null

  function withOff(took, x, y) {
    return took === null ? null : { ...took, off: { x, y } }
  }
}

/* ── what a finger and a key do ───────────────────────────────────────────── */

/** What a press came to: send what it asks, tell where it moved, draw. */
function pressed(press) {
  for (const intent of press.intents) act(intent)
  if (press.looked) void look()
  if (press.draw) soon()
}

function key(bytes) {
  if (held.face === null) return
  if (selecting()) stopSelecting()
  pressed(held.face.key(bytes))
}

function selecting() {
  return document.body.classList.contains('fv-selecting')
}

/** A long press: the row under the finger selected, for the phone's handles to widen. */
function startSelecting(clientX, clientY) {
  const cell = grid.cellAt(clientX, clientY)
  const line = cell === null ? null : grid.rowAt(cell.y)
  if (line === null) return
  document.body.classList.add('fv-selecting')
  const selection = globalThis.getSelection()
  selection?.selectAllChildren(line)
  choosing.hidden = false
}

function stopSelecting() {
  document.body.classList.remove('fv-selecting')
  globalThis.getSelection()?.removeAllRanges()
  choosing.hidden = true
  if (held.reloadOwed) location.reload()
}

copy.addEventListener('click', async () => {
  const text = String(globalThis.getSelection() ?? '').replace(/\s+$/gm, '')
  try {
    await navigator.clipboard.writeText(text)
    say('Copied.')
  } catch (problem) {
    say(
      `This browser would not let the page copy (${String(problem).slice(0, 80)}): hold the selection and copy from its menu.`,
    )
    return
  }
  stopSelecting()
})
done.addEventListener('click', stopSelecting)
typeButton.addEventListener('click', () => {
  if (keys.up()) keys.drop()
  else keys.raise()
})

// On a desk the window is where the keys go: a click on it gives them back to
// the field, which on a phone would raise the keyboard over it (`full-keys.js`).
grid.node.addEventListener('pointerup', (event) => {
  if (event.pointerType === 'mouse' && !turns() && !selecting()) keys.raise()
})

// What is under a mouse lights, as under the machine's own pointer: the
// phone's face is told where the mouse is (`FarFace.hover`), and a finger,
// which never hovers, tells it nothing.
grid.node.addEventListener('pointermove', (event) => {
  if (event.pointerType !== 'mouse' || held.face === null || held.holding !== null) return
  const cell = grid.cellAt(event.clientX, event.clientY)
  pressed(cell === null ? held.face.hover(null) : held.face.hover(cell.x, cell.y))
})
grid.node.addEventListener('pointerleave', (event) => {
  if (event.pointerType === 'mouse' && held.face !== null) pressed(held.face.hover(null))
})

touchOn(grid.node, {
  cellAt: (x, y) => grid.cellAt(x, y),
  rowPx: () => grid.rowPx(),
  selecting,
  longPress: startSelecting,
  grab: (clientX, clientY, how) => {
    const took = grabAt(clientX, clientY, how)
    if (took === null) return false
    held.holding = took.hold
    held.heldOff = took.off
    pressed(took.press)
    return true
  },
  drag: (clientX, clientY) => {
    if (held.face === null || held.holding === null) return
    const cell = grid.cellNear(clientX, clientY)
    pressed(held.face.drag(cell.x + held.heldOff.x, cell.y + held.heldOff.y))
  },
  letGo: (moved) => {
    const was = held.holding
    held.holding = null
    if (held.face === null || was === null) return
    pressed(held.face.letGo())
    if (was !== 'sidebar') return
    if (moved) {
      // Kept at the column it was drawn at, which is the layout's clamp of where it was let go.
      soon()
      requestAnimationFrame(() => sideChosen({ width: held.face.sidebarDrawn() }))
      return
    }
    // Two taps on the edge give the width back: the window's own, or the fold's.
    const at = performance.now()
    if (at - held.edgeTappedAt < 400) {
      held.edgeTappedAt = 0
      sideChosen({ width: null })
    } else held.edgeTappedAt = at
  },
  shapeAt: (clientX, clientY) => {
    const cell = grid.cellAt(clientX, clientY)
    const shape =
      cell === null || held.face === null ? 'default' : held.face.shapeAt(cell.x, cell.y)
    // Nothing on the glass selects under a mouse dragged over it: a caret would promise it.
    return shape === 'text' ? 'default' : shape
  },
  tap: (clientX, clientY, cell, clicks) => {
    if (held.face === null) return
    // The panel out, a tap on the window puts it back and is nothing else.
    if (panel.isOpen()) {
      panel.close()
      return
    }
    // A link drawn as one is this phone's to open, wherever it is.
    const drawnLink = grid.linkAt(clientX, clientY)
    if (drawnLink !== null) {
      open(drawnLink)
      return
    }
    if (cell === null) return
    const target = held.face.targetAt(cell.x, cell.y)
    const tapped = held.face.tap(cell.x, cell.y, { clicks })
    if (tapped.link !== undefined) {
      open(tapped.link)
      return
    }
    pressed(tapped)
    // On a narrow screen the list is a drawer: an agent chosen in it puts it away.
    if (held.fit?.narrow && !held.drawnSide.hidden && target?.kind === 'task') {
      sideChosen({ hidden: true })
    }
  },
  swipe: (x, y, rows) => {
    if (held.face !== null) pressed(held.face.swipe(x, y, rows))
  },
})

/** A link, opened on this phone: never in this page, which is the window. */
function open(url) {
  const safe = safeLink(url)
  if (safe === null) {
    say('That link is not one this page opens.')
    return
  }
  globalThis.open(safe, '_blank', 'noopener,noreferrer')
}

/* ── starting ─────────────────────────────────────────────────────────────── */

/** The overview, when the way up the screen is held says so: a phone turned upright, never a desk. */
function followMode() {
  let way = orientationOf(globalThis.innerWidth, globalThis.innerHeight)
  addEventListener('resize', () => {
    // A desk's window resized is not a phone turned (`turns`): it stays here.
    if (!turns()) return
    const now = orientationOf(globalThis.innerWidth, globalThis.innerHeight)
    if (now === way) return
    way = now
    if (modeNow(globalThis.innerWidth, globalThis.innerHeight) === 'overview') {
      location.assign(MODES.overview)
    }
  })
}

async function start() {
  say('Loading the window…')
  const mine = await ask('GET', '/api/devices')
  if (mine.status === 401 || mine.status === 403) {
    location.replace('/pair')
    return
  }
  if (mine.status !== 200 || mine.body === null) {
    say('The machine is not answering. Reload this page to try again.')
    return
  }
  held.session = mine.body.you ?? null
  held.csrf = held.session?.csrf ?? null
  held.side = keptSide(sideUnkept)
  const root = document.querySelector('meta[name="tade-drawing"]')?.getAttribute('content') ?? ''
  const tade = await import(root)
  // The drawing is the running window's and this page is the checkout's: where
  // the drawing is older, what it lacks is said and Tade is asked to restart,
  // never a TypeError in place of the window (`full-face.js`).
  const drawn = drawingOf(tade, (from) => {
    from.setCapabilities({ images: null, trueColor: true, hyperlinks: true })
    return new from.FarFace({ machine: 'the machine' })
  })
  held.older = olderSaid(drawn)
  held.olderLine = olderBar(drawn)
  if (held.older !== '') {
    held.restart = true
    say(held.older)
    paintBar()
  }
  if (drawn.face === null) {
    // Nothing to draw with, but the stream still says when Tade is back.
    openStream()
    return
  }
  held.tade = tade
  held.face = drawn.face
  followMode()
  new ResizeObserver(() => refit()).observe(room)
  globalThis.visualViewport?.addEventListener('resize', () => {
    // The room above the keyboard — at the zoom the page is at: a pinch makes
    // the visual viewport smaller by its scale, which is no room taken away,
    // and drawing the window that much shorter cut its foot off at every pinch.
    const view = globalThis.visualViewport
    document.documentElement.style.setProperty(
      '--fv-room',
      `${Math.round(view.height * Math.max(1, view.scale ?? 1))}px`,
    )
    refit()
  })
  refit()
  if (!turns()) keys.raise()
  openStream()
  setInterval(() => void look(), RENEW_MS)
  void colours()
}

/**
 * Code coloured as the machine colours it: highlight.js's core and the
 * languages the window knows, through the same import map, registered after
 * the first draw so the window is not waiting on a language list.
 */
async function colours() {
  const map = JSON.parse(document.querySelector('script[type="importmap"]')?.textContent ?? '{}')
  const mapped = map.imports ?? {}
  // Through a variable: a bare specifier is the import map's to resolve.
  const load = (specifier) => import(specifier)
  try {
    const core = (await load('highlight.js/lib/core')).default
    for (const language of held.tade.languagesNamed()) {
      const specifier = `highlight.js/lib/languages/${language}`
      if (specifier in mapped) core.registerLanguage(language, (await load(specifier)).default)
    }
    held.tade.colourWith(() => core)
    held.last = new held.tade.LastFrame()
    soon()
  } catch (problem) {
    // Code is plain where highlight.js did not load, as on a machine without
    // it — and said, so plain code is never mistaken for the colours.
    say(`Code is drawn plain here: highlight.js did not load (${String(problem).slice(0, 80)}).`)
  }
}

start().catch((problem) => {
  say(`The window could not be drawn here: ${String(problem).slice(0, 160)}`)
})
