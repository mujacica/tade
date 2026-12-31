// How wide the rail, the sidebar and the Inbox's list are, where the
// orchestrator's panel is docked (`dock.js`), and how tall it is along the
// bottom and how wide at a side: dragged by their edges, and kept on this device
// under one key (`assets.test.ts` holds it), so each device keeps its own.
//
// The rules are pure (`test/desk-sizes.test.ts`); the grip is below them.

const SIZES_KEY = 'tade.next.sizes'

/**
 * Each region that can be dragged: the variable on `<body>` its size is, its
 * bounds in pixels, where it starts, which way it is dragged, and its name.
 * The orchestrator's strip is dragged by its top edge, so up makes it taller;
 * docked at a side it has a width of its own, `orchw`, and the height is kept.
 */
export const SIZES = {
  rail: { prop: '--w-rail', min: 56, max: 120, start: 64, axis: 'x', word: 'the machines' },
  side: { prop: '--w-side', min: 208, max: 520, start: 280, axis: 'x', word: 'the sidebar' },
  list: { prop: '--w-list', min: 280, max: 680, start: 400, axis: 'x', word: 'the Inbox list' },
  orch: { prop: '--h-orch', min: 104, max: 2_000, start: 192, axis: 'y', word: 'the orchestrator' },
  orchw: { prop: '--w-orch', min: 320, max: 900, start: 400, axis: 'x', word: 'the orchestrator' },
}

/** Where one starts unkept: with a mouse the agents 22% of the width, the strip 24% of the height. */
export function startIn(name, { width, height, fine }) {
  const most = (start, share, cap) => Math.round(Math.max(start, Math.min(cap, share)))
  if (name === 'side' && fine) return most(SIZES.side.start, width * 0.22, 400)
  if (name === 'orch') return most(SIZES.orch.start, height * 0.24, 280)
  return SIZES[name]?.start ?? 0
}

/** Where the orchestrator's panel may be docked: the first is where it starts. */
export const DOCKS = ['bottom', 'right', 'left']

/** What the pane keeps beside a panel at a side (`dock.css`). */
const PANE_LEAST = 420

/** How far one press of an arrow on a grip moves it. */
export const STEP = 16

/**
 * A size held to its bounds, and to `room` where it is given: the orchestrator
 * never takes the whole height, so whatever it is over keeps 240px.
 */
export function sized(name, px, room = Number.POSITIVE_INFINITY) {
  const one = SIZES[name]
  if (one === undefined || !Number.isFinite(px)) return one?.start ?? 0
  const most = Math.max(one.min, Math.min(one.max, room))
  return Math.round(Math.max(one.min, Math.min(most, px)))
}

/**
 * How much room the window has for one. With the panel along the bottom, the
 * pane keeps 360px beside the rail and a column, and the strip's cover 240px.
 * At a side, the pane keeps `PANE_LEAST` and the column and the panel share the
 * rest: the panel gives way to the column first, as `dock.css` draws them.
 * `column` is the width kept for the column shown, 0 where a screen took its room.
 */
export function roomIn(name, { width, height, rail, column, panel, dock }) {
  if (name === 'orch') return height - 240 - 96
  if (name === 'rail') return Number.POSITIVE_INFINITY
  const free = width - rail - PANE_LEAST
  if (name === 'orchw') return free - column
  if (dock === 'bottom') return width - rail - 360
  return free - sized('orchw', panel, free - column)
}

/**
 * What a kept value reads as: every size it names that is one, each held to its
 * bounds, `dock` where the panel is at a side, and `folded` where ⌘J put it away.
 */
export function sizesIn(text) {
  let read = null
  try {
    read = JSON.parse(text ?? '')
  } catch (err) {
    // A kept value that is not JSON is none: anything else is not ours to hide.
    if (!(err instanceof SyntaxError)) throw err
    return {}
  }
  if (read === null || typeof read !== 'object' || Array.isArray(read)) return {}
  const out = {}
  for (const name of Object.keys(SIZES))
    if (typeof read[name] === 'number') out[name] = sized(name, read[name])
  if (read.dock !== DOCKS[0] && DOCKS.includes(read.dock)) out.dock = read.dock
  if (read.folded === true) out.folded = true
  return out
}

/** The sizes kept on this device; none where nothing was, or the browser keeps nothing. */
export function sizesKept() {
  try {
    return sizesIn(globalThis.localStorage?.getItem(SIZES_KEY))
  } catch {
    // A private window keeps nothing: every region starts where it starts.
    return {}
  }
}

/** Keep them. Where the browser will not, they hold until the page closes. */
function keep(sizes) {
  try {
    globalThis.localStorage?.setItem(SIZES_KEY, JSON.stringify(sizes))
  } catch {
    // Not kept.
  }
}

/** The size a drag of `by` pixels from `from` comes to: the other way round for what is after its edge. */
export const dragged = (name, from, by, room, after = SIZES[name].axis === 'y') =>
  sized(name, after ? from - by : from + by, room)

// A tablet's terminal needs its 45px head, 72px screen, 45px input and 61px
// keys. Less puts the keys over the foot; the conversation keeps its own 72px
// minimum inside the same row. Measured at both iPad orientations.
export const TABLET_ORCH = 223

/** The sizes, put on `<body>` and kept as they change. */
export function sizesOn(body, tablet = false) {
  const held = sizesKept()
  const shape = () => ({
    width: globalThis.innerWidth ?? 0,
    height: globalThis.innerHeight ?? 0,
    fine: globalThis.matchMedia?.('(pointer: fine)').matches === true,
  })
  const opened = shape()
  let orchOpened = opened
  const start = (name) => {
    const basic = startIn(name, name === 'orch' ? orchOpened : opened)
    return name === 'orch' && tablet ? Math.max(TABLET_ORCH, basic) : basic
  }
  const now = (name) => {
    const value = held[name] ?? start(name)
    return name === 'orch' && tablet ? Math.max(TABLET_ORCH, value) : value
  }
  const dock = () => held.dock ?? DOCKS[0]
  const is = (name) => body.classList.contains(name)
  /** How much the window has for one now, read at the moment it is dragged. */
  const room = (name) => {
    const side = is('tade-side')
    // What is drawn of the rail: a desk may have none, whatever is kept for it.
    const drawn = side ? body.querySelector('.rail')?.getBoundingClientRect().width : undefined
    return roomIn(name, {
      width: globalThis.innerWidth ?? Number.POSITIVE_INFINITY,
      height: globalThis.innerHeight ?? Number.POSITIVE_INFINITY,
      rail: drawn ?? now('rail'),
      column: is('on-screen') ? 0 : now(is('on-inbox') ? 'list' : 'side'),
      panel: now('orchw'),
      dock: side ? dock() : DOCKS[0],
    })
  }
  const put = (name) => body.style.setProperty(SIZES[name].prop, `${now(name)}px`)
  for (const name of Object.keys(SIZES)) put(name)
  const set = (name, px, kept = true) => {
    const was = now(name)
    const next = sized(name, px, room(name))
    held[name] = name === 'orch' && tablet ? Math.max(TABLET_ORCH, next) : next
    if (held[name] !== was) put(name)
    if (kept) keep(held)
    return held[name]
  }
  return {
    now,
    set,
    /** The size it is drawn at: what is kept for it, held to the room there is. */
    shown: (name) => sized(name, now(name), room(name)),
    /** Where the panel was put, whether or not the window has room for it there. */
    dock,
    /** Follow a turn while automatic; a height somebody kept or dragged still wins. */
    tabletShape(on) {
      const next = shape()
      const changed =
        tablet !== on ||
        next.width !== orchOpened.width ||
        next.height !== orchOpened.height ||
        next.fine !== orchOpened.fine
      tablet = on
      orchOpened = next
      if (changed) put('orch')
    },
    dockTo(at) {
      held.dock = at
      keep(held)
    },
    /** ⌘J: the orchestrator folded to a bar, kept on this device (design §6, D8). */
    folded: () => held.folded === true,
    fold(on) {
      if (on) held.folded = true
      else delete held.folded
      keep(held)
    },
    /** Back where it starts, and nothing kept for it. */
    reset(name) {
      delete held[name]
      put(name)
      keep(held)
      return now(name)
    },
    /** A grip that drags one of them: a separator, by pointer and by keys. */
    grip(name) {
      const after = () => (name === 'orchw' ? dock() === 'right' : SIZES[name].axis === 'y')
      return gripOf(name, { set, reset: this.reset, shown: this.shown, room, after })
    },
  }
}

/**
 * The edge one region is dragged by: a separator a screen reader says with its
 * size, moved by a pointer, by the arrows a step at a time, and set back where
 * it starts by Home or a double press.
 */
function gripOf(name, on) {
  const one = SIZES[name]
  const node = document.createElement('div')
  node.className = `grip grip-${name}`
  node.setAttribute('role', 'separator')
  node.setAttribute('tabindex', '0')
  node.setAttribute('aria-label', `Resize ${one.word}`)
  node.setAttribute('aria-orientation', one.axis === 'x' ? 'vertical' : 'horizontal')
  node.setAttribute('aria-valuemin', String(one.min))
  const said = () => {
    node.setAttribute('aria-valuenow', String(on.shown(name)))
    node.setAttribute('aria-valuemax', String(sized(name, one.max, on.room(name))))
  }
  said()
  // The window, the screen and the other regions move what it may be.
  node.addEventListener('focus', said)
  let from = null
  node.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    event.preventDefault()
    node.setPointerCapture?.(event.pointerId)
    from = { at: one.axis === 'x' ? event.clientX : event.clientY, size: on.shown(name) }
    document.body.classList.add('dragging', `dragging-${one.axis}`)
  })
  node.addEventListener('pointermove', (event) => {
    if (from === null) return
    const at = one.axis === 'x' ? event.clientX : event.clientY
    from.moved = true
    on.set(name, dragged(name, from.size, at - from.at, on.room(name), on.after()), false)
    said()
  })
  const end = () => {
    if (from === null) return
    const { moved } = from
    from = null
    document.body.classList.remove('dragging', 'dragging-x', 'dragging-y')
    // A press that moved nothing keeps nothing: what is drawn may be less than was asked for.
    if (moved === true) on.set(name, on.shown(name))
    said()
  }
  node.addEventListener('pointerup', end)
  node.addEventListener('pointercancel', end)
  node.addEventListener('dblclick', () => {
    on.reset(name)
    said()
  })
  node.addEventListener('keydown', (event) => {
    const keys = one.axis === 'x' ? ['ArrowRight', 'ArrowLeft'] : ['ArrowDown', 'ArrowUp']
    const [grow, shrink] = on.after() ? keys.reverse() : keys
    if (event.key === grow) on.set(name, on.shown(name) + STEP)
    else if (event.key === shrink) on.set(name, on.shown(name) - STEP)
    else if (event.key === 'Home') on.reset(name)
    else return
    event.preventDefault()
    said()
  })
  return node
}
