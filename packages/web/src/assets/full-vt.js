// A terminal emulator for a full terminal on this machine's own page: a lane's
// own bytes in, rows of painted text out, drawn by `shell-grid.js` as the
// cleaned rows are. Read only when a full terminal is opened, never on a first
// visit (`screens.js`), and only at this machine's own door, where the bytes
// never left it.
//
// **Tade's own, not a vendored one.** `assets.test.ts` holds this folder to no
// third-party file — `pnpm notices` cannot see a committed `.js` — and to files
// somebody can read in one sitting. What a shell, an agent's screen, vim, less
// and htop draw with is here: printing with wide glyphs, the C0 controls, CSI
// moves and erases, insert and delete, scroll regions, the alternate screen,
// SGR, saved cursors, bracketed paste and the cursor keys' mode. What draws
// nothing — a title, a bell, a mouse report asked for — is stepped over.
//
// A row comes out as text with SGR in it (`rowsOf`), the shape `runsOf` reads,
// so the full terminal and the cleaned one are painted by one painter.

import { widthOf } from './full-cells.js'

/** Lines kept above the screen. */
export const SCROLLBACK = 2_000

const blank = () => ({ ch: ' ', sgr: '', w: 1 })
const rowOf = (cols) => Array.from({ length: cols }, blank)

/** The pen a cell is painted with, as one SGR sequence's parameters. */
function sgrOf(pen) {
  const out = []
  if (pen.bold) out.push('1')
  if (pen.dim) out.push('2')
  if (pen.italic) out.push('3')
  if (pen.underline) out.push('4')
  if (pen.reverse) out.push('7')
  if (pen.fg !== null) out.push(pen.fg)
  if (pen.bg !== null) out.push(pen.bg)
  return out.join(';')
}

const PEN = () => ({
  bold: false,
  dim: false,
  italic: false,
  underline: false,
  reverse: false,
  fg: null,
  bg: null,
})

/** One SGR sequence's numbers on a pen: colours kept as their own codes, read again by `runsOf`. */
function apply(pen, params) {
  const codes = params.length === 0 ? [0] : params
  for (let i = 0; i < codes.length; i++) {
    const n = codes[i] ?? 0
    if (n === 0) Object.assign(pen, PEN())
    else if (n === 1) pen.bold = true
    else if (n === 2) pen.dim = true
    else if (n === 3) pen.italic = true
    else if (n === 4) pen.underline = true
    else if (n === 7) pen.reverse = true
    else if (n === 22) {
      pen.bold = false
      pen.dim = false
    } else if (n === 23) pen.italic = false
    else if (n === 24) pen.underline = false
    else if (n === 27) pen.reverse = false
    else if ((n >= 30 && n <= 37) || (n >= 90 && n <= 97)) pen.fg = String(n)
    else if (n === 39) pen.fg = null
    else if ((n >= 40 && n <= 47) || (n >= 100 && n <= 107)) pen.bg = String(n)
    else if (n === 49) pen.bg = null
    else if (n === 38 || n === 48) {
      const key = n === 38 ? 'fg' : 'bg'
      if (codes[i + 1] === 5) {
        pen[key] = `${n};5;${codes[i + 2] ?? 0}`
        i += 2
      } else if (codes[i + 1] === 2) {
        pen[key] = `${n};2;${codes[i + 2] ?? 0};${codes[i + 3] ?? 0};${codes[i + 4] ?? 0}`
        i += 4
      }
    }
  }
}

/**
 * A screen of `cols` by `rows`. `print(text)` takes what the lane printed;
 * `answer(bytes)` is handed what the terminal says back to its program (a
 * cursor position asked for), which goes to the lane as typing does.
 */
export function vtOf({ cols, rows, answer = () => {} }) {
  let main = { lines: Array.from({ length: rows }, () => rowOf(cols)), above: [] }
  let alt = null
  let x = 0
  let y = 0
  let wrapNext = false
  let top = 0
  let bottom = rows - 1
  let saved = { x: 0, y: 0, pen: PEN() }
  const pen = PEN()
  const modes = { cursorKeys: false, paste: false, cursor: true, wrap: true, origin: false }
  let state = 'text'
  let params = ''
  let osc = ''
  /** Numbers that only ever count up: a whole new picture, and a change to rows. */
  let reset = 0
  let rev = 0
  const touched = new Set()

  const screen = () => alt ?? main
  const lines = () => screen().lines
  const touch = (row) => {
    touched.add(row)
    rev += 1
  }

  function scrollUp(n = 1) {
    const s = screen()
    for (let k = 0; k < n; k++) {
      const gone = s.lines.splice(top, 1)[0]
      s.lines.splice(bottom, 0, rowOf(cols))
      // Only the main screen keeps what went off its top, and only a whole-screen region.
      if (alt === null && top === 0 && gone !== undefined) {
        main.above.push(gone)
        if (main.above.length > SCROLLBACK) main.above.shift()
        reset += 1
      }
    }
    for (let r = top; r <= bottom; r++) touch(r)
  }

  function scrollDown(n = 1) {
    const s = screen()
    for (let k = 0; k < n; k++) {
      s.lines.splice(bottom, 1)
      s.lines.splice(top, 0, rowOf(cols))
    }
    for (let r = top; r <= bottom; r++) touch(r)
  }

  function newline() {
    if (y === bottom) scrollUp()
    else if (y < rows - 1) y += 1
  }

  function put(ch) {
    const w = Math.min(2, widthOf(ch))
    if (wrapNext && modes.wrap) {
      x = 0
      newline()
    }
    wrapNext = false
    if (x + w > cols) {
      if (!modes.wrap) x = cols - w
      else {
        x = 0
        newline()
      }
    }
    const row = lines()[y]
    const sgr = sgrOf(pen)
    row[x] = { ch, sgr, w }
    if (w === 2 && x + 1 < cols) row[x + 1] = { ch: '', sgr, w: 0 }
    touch(y)
    x += w
    if (x >= cols) {
      x = cols - 1
      wrapNext = true
    }
  }

  function erase(row, from, to) {
    const line = lines()[row]
    if (line === undefined) return
    for (let c = Math.max(0, from); c < Math.min(cols, to); c++)
      line[c] = { ch: ' ', sgr: pen.bg === null ? '' : pen.bg, w: 1 }
    touch(row)
  }

  function csi(final, raw) {
    const priv = raw.startsWith('?')
    const nums = (priv ? raw.slice(1) : raw)
      .split(';')
      .map((one) => (one === '' ? null : Number(one.split(':')[0])))
    const n = (i, d = 1) => nums[i] ?? d
    wrapNext = false
    switch (final) {
      case 'A':
        y = Math.max(y < top ? 0 : top, y - n(0))
        break
      case 'B':
        y = Math.min(y > bottom ? rows - 1 : bottom, y + n(0))
        break
      case 'C':
        x = Math.min(cols - 1, x + n(0))
        break
      case 'D':
        x = Math.max(0, x - n(0))
        break
      case 'E':
        x = 0
        y = Math.min(rows - 1, y + n(0))
        break
      case 'F':
        x = 0
        y = Math.max(0, y - n(0))
        break
      case 'G':
      case '`':
        x = Math.min(cols - 1, n(0) - 1)
        break
      case 'd':
        y = Math.min(rows - 1, n(0) - 1)
        break
      case 'H':
      case 'f':
        y = Math.min(rows - 1, Math.max(0, n(0) - 1 + (modes.origin ? top : 0)))
        x = Math.min(cols - 1, Math.max(0, n(1) - 1))
        break
      case 'J': {
        const how = n(0, 0)
        if (how === 0) {
          erase(y, x, cols)
          for (let r = y + 1; r < rows; r++) erase(r, 0, cols)
        } else if (how === 1) {
          erase(y, 0, x + 1)
          for (let r = 0; r < y; r++) erase(r, 0, cols)
        } else {
          for (let r = 0; r < rows; r++) erase(r, 0, cols)
          if (how === 3 && alt === null) {
            main.above = []
            reset += 1
          }
        }
        break
      }
      case 'K': {
        const how = n(0, 0)
        if (how === 0) erase(y, x, cols)
        else if (how === 1) erase(y, 0, x + 1)
        else erase(y, 0, cols)
        break
      }
      case 'X':
        erase(y, x, x + n(0))
        break
      case '@': {
        const line = lines()[y]
        for (let k = 0; k < n(0); k++) {
          line.splice(x, 0, blank())
          line.length = cols
        }
        touch(y)
        break
      }
      case 'P': {
        const line = lines()[y]
        line.splice(x, n(0))
        while (line.length < cols) line.push(blank())
        touch(y)
        break
      }
      case 'L':
        if (y >= top && y <= bottom) {
          const was = top
          top = y
          scrollDown(n(0))
          top = was
        }
        break
      case 'M':
        if (y >= top && y <= bottom) {
          const was = top
          top = y
          const keep = alt
          // Lines deleted inside the screen are never scrollback.
          alt = alt ?? main
          scrollUp(n(0))
          alt = keep
          top = was
        }
        break
      case 'S':
        scrollUp(n(0))
        break
      case 'T':
        scrollDown(n(0))
        break
      case 'r':
        top = Math.max(0, n(0) - 1)
        bottom = Math.min(rows - 1, n(1, rows) - 1)
        if (bottom <= top) {
          top = 0
          bottom = rows - 1
        }
        x = 0
        y = modes.origin ? top : 0
        break
      case 's':
        saved = { x, y, pen: { ...pen } }
        break
      case 'u':
        x = saved.x
        y = saved.y
        Object.assign(pen, saved.pen)
        break
      case 'm':
        if (!priv)
          apply(pen, raw === '' ? [] : raw.split(';').map((one) => Number(one.split(':')[0]) || 0))
        break
      case 'n':
        if (n(0, 0) === 6) answer(`\x1b[${y + 1};${x + 1}R`)
        else if (n(0, 0) === 5) answer('\x1b[0n')
        break
      case 'c':
        if (!priv && n(0, 0) === 0) answer('\x1b[?1;2c')
        break
      case 'h':
      case 'l':
        if (priv) for (const m of nums) mode(m, final === 'h')
        break
      default:
        break
    }
  }

  function mode(m, on) {
    if (m === 1) modes.cursorKeys = on
    else if (m === 6) modes.origin = on
    else if (m === 7) modes.wrap = on
    else if (m === 25) modes.cursor = on
    else if (m === 2004) modes.paste = on
    else if (m === 47 || m === 1047 || m === 1049) {
      if (on && alt === null) {
        if (m === 1049) saved = { x, y, pen: { ...pen } }
        alt = { lines: Array.from({ length: rows }, () => rowOf(cols)), above: [] }
      } else if (!on && alt !== null) {
        alt = null
        if (m === 1049) {
          x = saved.x
          y = saved.y
        }
      }
      reset += 1
      for (let r = 0; r < rows; r++) touch(r)
    }
  }

  function esc(ch) {
    if (ch === '7') saved = { x, y, pen: { ...pen } }
    else if (ch === '8') {
      x = saved.x
      y = saved.y
      Object.assign(pen, saved.pen)
    } else if (ch === 'D') newline()
    else if (ch === 'E') {
      x = 0
      newline()
    } else if (ch === 'M') {
      if (y === top) scrollDown()
      else y = Math.max(0, y - 1)
    } else if (ch === 'c') {
      Object.assign(pen, PEN())
      main = { lines: Array.from({ length: rows }, () => rowOf(cols)), above: [] }
      alt = null
      x = 0
      y = 0
      top = 0
      bottom = rows - 1
      reset += 1
    }
  }

  function print(text) {
    for (const ch of text) {
      if (state === 'text') {
        const code = ch.codePointAt(0) ?? 0
        if (ch === '\x1b') state = 'esc'
        else if (ch === '\r') {
          x = 0
          wrapNext = false
        } else if (ch === '\n' || ch === '\v' || ch === '\f') newline()
        else if (ch === '\b') {
          x = Math.max(0, x - 1)
          wrapNext = false
        } else if (ch === '\t') x = Math.min(cols - 1, (Math.floor(x / 8) + 1) * 8)
        else if (code < 0x20 || code === 0x7f) {
          // A bell, a shift: nothing drawn.
        } else if (widthOf(ch) === 0 && x > 0) {
          // A mark that joins the glyph before it.
          const row = lines()[y]
          const at = wrapNext ? x : x - 1
          if (row[at] !== undefined) row[at].ch += ch
          touch(y)
        } else put(ch)
      } else if (state === 'esc') {
        if (ch === '[') {
          state = 'csi'
          params = ''
        } else if (ch === ']') {
          state = 'osc'
          osc = ''
        } else if (ch === 'P' || ch === '_' || ch === '^') state = 'string'
        else if (ch === '(' || ch === ')' || ch === '#' || ch === '%') state = 'charset'
        else {
          esc(ch)
          state = 'text'
        }
      } else if (state === 'charset') state = 'text'
      else if (state === 'csi') {
        if (/[@-~]/.test(ch)) {
          csi(ch, params)
          state = 'text'
        } else if (params.length < 64) params += ch
      } else if (state === 'osc' || state === 'string') {
        if (ch === '\x07') state = 'text'
        else if (ch === '\x1b') state = `${state}-esc`
        else if (osc.length < 4096) osc += ch
      } else if (state === 'osc-esc' || state === 'string-esc') state = 'text'
    }
  }

  /** One row as text with SGR in it, its trailing blanks gone. */
  function textOf(line) {
    let out = ''
    let was = ''
    let end = line.length
    while (end > 0 && line[end - 1].ch === ' ' && line[end - 1].sgr === '') end--
    for (let c = 0; c < end; c++) {
      const cell = line[c]
      if (cell.w === 0) continue
      if (cell.sgr !== was) {
        out += `\x1b[0${cell.sgr === '' ? '' : `;${cell.sgr}`}m`
        was = cell.sgr
      }
      out += cell.ch
    }
    return was === '' ? out : `${out}\x1b[0m`
  }

  function resize(nextCols, nextRows) {
    for (const s of [main, alt]) {
      if (s === null) continue
      for (const line of [...s.lines, ...s.above]) {
        while (line.length < nextCols) line.push(blank())
        line.length = nextCols
      }
      while (s.lines.length > nextRows) {
        const gone = s.lines.shift()
        if (s === main && gone !== undefined) s.above.push(gone)
      }
      while (s.lines.length < nextRows) s.lines.push(rowOf(nextCols))
    }
    cols = nextCols
    rows = nextRows
    top = 0
    bottom = rows - 1
    x = Math.min(x, cols - 1)
    y = Math.min(y, rows - 1)
    reset += 1
  }

  return {
    print,
    resize,
    /** What a page draws: the lines kept above and the screen, as `heldLines` holds them. */
    frame() {
      const s = screen()
      const above = alt === null ? main.above : []
      const all = [...above, ...s.lines]
      const out = {
        reset,
        rev,
        all: all.length,
        top: 0,
        cols,
        rows,
        own: alt !== null,
        cursor: { line: above.length + y, column: x, shown: modes.cursor },
        lines: all.map((line, n) => [n, textOf(line)]),
        touched: [...touched].map((row) => above.length + row),
      }
      touched.clear()
      return out
    },
    modes: () => ({ ...modes }),
    size: () => ({ cols, rows }),
  }
}
