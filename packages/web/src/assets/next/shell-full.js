// A full terminal on this machine's own page: the lane's own bytes, drawn by a
// VT here (`full-vt.js`, read on the first one opened and never on a first
// visit), exactly as the window draws it — full-screen programs and all. Only
// where the machine said `full` (`/api/shells`), which it says at its own door
// alone; anywhere else the page is sent cleaned rows (`followOf`).

/** Where one's bytes are followed. */
export const rawPathOf = ({ id, since }) =>
  `/api/shell/raw?id=${encodeURIComponent(id)}&since=${since}`

/** The VT, read once, on the first full terminal. */
let reading = null
const vtRead = () => {
  reading ??= import('../full-vt.js')
  return reading
}

/**
 * A screen as a VT is told it from nothing: its rows, then the cursor put where
 * typing appears — `web-shells.ts`'s `repaintOf`, which the `terminal` channel's
 * first bytes are.
 */
export function repaintOf({ rows, height, cursor }) {
  const top = Math.max(0, rows.length - height)
  const row = Math.max(1, cursor.line - top + 1)
  return `${rows.join('\x1b[0m\r\n')}\x1b[0m\x1b[${row};${cursor.column + 1}H`
}

/**
 * What the grid draws, out of a VT: the shape `heldLines` hands it, so the
 * cleaned terminal and the full one are drawn by one grid.
 */
function heldOf(vt) {
  let frame = null
  let lines = []
  return {
    took() {
      const next = vt.frame()
      const anew = frame === null || next.reset !== frame.reset || next.all !== lines.length
      lines = next.lines.map(([, text]) => text)
      frame = next
      return { anew, touched: new Set(next.touched) }
    },
    first: () => 0,
    lines: () => lines,
    frame: () => frame,
    more: () => false,
    trim: () => 0,
    forget() {
      frame = null
      lines = []
    },
  }
}

/** How long before a stream that ended for good is asked for again. */
const BACK_MS = [1_000, 2_000, 5_000, 10_000]

/**
 * One full terminal followed: what it shows now, then every byte it prints.
 *
 * `opts`: `one`, `drawn(held, changed)`, `over(why, said)`, `lost(is)`, and for
 * the tests `source(path)`, `vt()` and `later(does, ms)`. The answer resizes the
 * VT to what the lane was made and says which keys its program asked for.
 */
export function fullOf(opts) {
  const makes = opts.source ?? ((path) => new EventSource(path))
  const later = opts.later ?? ((does, ms) => setTimeout(does, ms))
  const vtMade = opts.vt ?? vtRead
  let source = null
  let vt = null
  let held = null
  let tries = 0
  let closed = false
  let early = []

  const draw = () => {
    if (held === null) return
    opts.drawn(held, held.took())
  }
  const take = (text) => {
    if (vt === null) early.push(text)
    else {
      vt.print(text)
      draw()
    }
  }

  function again() {
    source?.close()
    source = null
    if (closed) return
    opts.lost(true)
    later(
      () => {
        if (!closed) open()
      },
      BACK_MS[Math.min(tries, BACK_MS.length - 1)],
    )
    tries += 1
  }

  function open() {
    const mine = makes(rawPathOf(opts.one))
    source = mine
    mine.addEventListener('screen', async (event) => {
      if (source !== mine) return
      let screen = null
      try {
        screen = JSON.parse(event.data)
      } catch (err) {
        if (!(err instanceof SyntaxError)) throw err
        return again()
      }
      early = []
      vt = null
      const { vtOf } = await vtMade()
      if (source !== mine) return
      vt = vtOf({ cols: screen.cols, rows: screen.height })
      held = heldOf(vt)
      vt.print(repaintOf(screen))
      for (const text of early) vt.print(text)
      early = []
      tries = 0
      opts.lost(false)
      draw()
    })
    mine.addEventListener('bytes', (event) => {
      if (source !== mine) return
      try {
        take(JSON.parse(event.data))
      } catch (err) {
        if (!(err instanceof SyntaxError)) throw err
      }
    })
    mine.addEventListener('over', (event) => {
      if (source !== mine) return
      let said = { why: 'unread', said: '' }
      try {
        said = JSON.parse(event.data)
      } catch (err) {
        if (!(err instanceof SyntaxError)) throw err
      }
      mine.close()
      source = null
      opts.over(said.why, said.said)
      if (said.why === 'unread') again()
    })
    for (const kind of ['notice', 'revoked']) {
      mine.addEventListener(kind, () => {
        if (source === mine) again()
      })
    }
    mine.addEventListener('too_many', () => {
      if (source !== mine) return
      mine.close()
      source = null
      opts.over('too_many', 'This device has too many terminals open. Close one of its pages.')
    })
    // Bytes missed cannot be asked for again: the screen is read anew.
    mine.addEventListener('error', () => {
      if (source === mine) again()
    })
  }

  open()
  return {
    /** The lane was made this size: its VT follows, and its program repaints. */
    resized(cols, rows) {
      vt?.resize(cols, rows)
      draw()
    },
    /** The keys the program asked for: arrows as SS3 where it turned that on. */
    keyed(bytes) {
      if (vt?.modes().cursorKeys !== true) return bytes
      const arrow = bytes.length === 3 && bytes.startsWith('\x1b[') ? bytes[2] : ''
      return 'ABCDHF'.includes(arrow) && arrow !== '' ? `\x1bO${arrow}` : bytes
    },
    close() {
      closed = true
      source?.close()
      source = null
    },
  }
}
