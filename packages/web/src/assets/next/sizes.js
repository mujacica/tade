// How wide the rail, the sidebar and the Inbox's list are, and how tall the
// orchestrator's strip is: dragged by their edges, and kept on this device
// under one key (`assets.test.ts` holds it), so each device keeps its own.
//
// The rules are pure (`test/desk-sizes.test.ts`); the grip is below them.

const SIZES_KEY = 'tade.next.sizes'

/**
 * Each region that can be dragged: the variable on `<body>` its size is, its
 * bounds in pixels, where it starts, which way it is dragged, and its name.
 * The orchestrator's strip is dragged by its top edge, so up makes it taller.
 */
export const SIZES = {
  rail: { prop: '--w-rail', min: 56, max: 120, start: 64, axis: 'x', word: 'the machines' },
  side: { prop: '--w-side', min: 208, max: 520, start: 280, axis: 'x', word: 'the agents' },
  list: { prop: '--w-list', min: 280, max: 680, start: 400, axis: 'x', word: 'the Inbox list' },
  orch: { prop: '--h-orch', min: 104, max: 2_000, start: 184, axis: 'y', word: 'the orchestrator' },
}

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

/** What a kept value reads as: every size it names that is one, each held to its bounds. */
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

/** The size a drag of `by` pixels from `from` comes to, the strip's the other way round. */
export const dragged = (name, from, by, room) =>
  sized(name, SIZES[name].axis === 'y' ? from - by : from + by, room)

/**
 * The sizes, put on `<body>` and kept as they change. `room(name)` is how much
 * the window has for one now, read at the moment it is dragged.
 */
export function sizesOn(body, room = () => Number.POSITIVE_INFINITY) {
  const held = sizesKept()
  const now = (name) => held[name] ?? SIZES[name].start
  const put = (name) => body.style.setProperty(SIZES[name].prop, `${now(name)}px`)
  for (const name of Object.keys(SIZES)) put(name)
  const set = (name, px, kept = true) => {
    const was = now(name)
    held[name] = sized(name, px, room(name))
    if (held[name] !== was) put(name)
    if (kept) keep(held)
    return held[name]
  }
  return {
    now,
    set,
    /** Back where it starts, and nothing kept for it. */
    reset(name) {
      delete held[name]
      put(name)
      keep(held)
      return now(name)
    },
    /** A grip that drags one of them: a separator, by pointer and by keys. */
    grip(name) {
      return gripOf(name, { now, set, reset: this.reset, room })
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
    node.setAttribute('aria-valuenow', String(on.now(name)))
    node.setAttribute('aria-valuemax', String(sized(name, one.max, on.room(name))))
  }
  said()
  let from = null
  node.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    event.preventDefault()
    node.setPointerCapture?.(event.pointerId)
    from = { at: one.axis === 'x' ? event.clientX : event.clientY, size: on.now(name) }
    document.body.classList.add('dragging', `dragging-${one.axis}`)
  })
  node.addEventListener('pointermove', (event) => {
    if (from === null) return
    const at = one.axis === 'x' ? event.clientX : event.clientY
    on.set(name, dragged(name, from.size, at - from.at, on.room(name)), false)
    said()
  })
  const end = () => {
    if (from === null) return
    from = null
    document.body.classList.remove('dragging', 'dragging-x', 'dragging-y')
    on.set(name, on.now(name))
    said()
  }
  node.addEventListener('pointerup', end)
  node.addEventListener('pointercancel', end)
  node.addEventListener('dblclick', () => {
    on.reset(name)
    said()
  })
  node.addEventListener('keydown', (event) => {
    const grow = one.axis === 'x' ? 'ArrowRight' : 'ArrowUp'
    const shrink = one.axis === 'x' ? 'ArrowLeft' : 'ArrowDown'
    if (event.key === grow) on.set(name, on.now(name) + STEP)
    else if (event.key === shrink) on.set(name, on.now(name) - STEP)
    else if (event.key === 'Home') on.reset(name)
    else return
    event.preventDefault()
    said()
  })
  return node
}
