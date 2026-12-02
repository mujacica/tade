// The conversation with Tade as this page holds it: the newest lines as the
// stream keeps them, everything read further back, and the order of it all.
//
// **No line is lost and none is drawn twice.** The stream carries the newest
// stretch and is the truth about it. What falls off its end is kept here. A
// page that was away so long that the two no longer touch has a gap, and the
// gap is read (`/api/chat?before=`) until they do.
//
// Nothing here touches the page or a clock (`test/desk-talk.test.ts`).

const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** The lines held, and what is still to read of them. */
export function linesOf() {
  /** Every line, by id. */
  let held = new Map()
  let sorted = []
  let epoch = null
  /** The first line after a gap, or null where the lines are all joined up. */
  let gap = null
  /** The last line before that gap. */
  let edge = null
  /** Whether there is more before the first line, as the last page read back said. */
  let earlier = null
  /** The same as the machine says it of its newest stretch, until one was read. */
  let before = false
  let moves = 0
  /** The newest stretch as it was last taken, so the same one again costs nothing. */
  let was = null

  const settle = () => {
    sorted = [...held.values()].sort(byId)
    moves += 1
  }

  return {
    /**
     * The newest stretch as the store holds it, oldest first. `more` is whether
     * the machine says anything came before it, and `now` is which run of Tade
     * this is: a line's id means nothing across two.
     */
    newest(rows, now, more) {
      const fresh = epoch !== null && now !== epoch
      epoch = now
      before = more
      if (fresh) {
        held = new Map()
        gap = null
        edge = null
        earlier = null
        was = null
      }
      const same =
        was !== null && was.length === rows.length && rows.every((row, at) => row === was[at])
      if (same) return false
      was = rows
      const first = rows[0]?.id
      if (first === undefined) {
        const had = held.size > 0
        held = new Map()
        gap = null
        edge = null
        if (had || fresh) settle()
        return had || fresh
      }
      const last = sorted.at(-1)?.id
      // Nothing held is in the new stretch, and all of it is older: there may
      // be lines between that this page was never sent.
      if (!fresh && last !== undefined && last < first) {
        if (gap === null) {
          gap = first
          edge = last
        } else {
          // Away twice before the first gap was read: what came before this
          // stretch is read again as somebody scrolls to it.
          held = new Map()
          gap = null
          edge = null
          earlier = null
        }
      }
      const kept = new Set(rows.map((row) => row.id))
      // A line that waited is moved to the end as its turn begins, under an id of
      // its new moment: its key is what says the one held is that same line.
      const keys = new Set(rows.flatMap((row) => row.key ?? []))
      for (const [id, row] of held)
        if (!kept.has(id) && (id >= first || keys.has(row.key))) held.delete(id)
      for (const row of rows) held.set(row.id, row)
      settle()
      return true
    },
    /** A page read further back: above everything, or into the gap. */
    older(page) {
      const { rows } = page
      for (const row of rows) if (!held.has(row.id)) held.set(row.id, row)
      if (gap !== null) {
        const first = rows[0]?.id
        if (first === undefined || first <= edge || page.earlier !== true) {
          gap = null
          edge = null
        } else gap = first
      } else earlier = page.earlier === true
      settle()
    },
    all: () => sorted,
    /** What a page further back is asked by, and whether it is the gap that is being read. */
    next() {
      if (gap !== null) return { before: gap, gap: true }
      if ((earlier ?? before) && sorted.length > 0) return { before: sorted[0].id, gap: false }
      return null
    },
    /** The line the gap comes before, or null. */
    gap: () => gap,
    earlier: () => earlier ?? before,
    /** A number that moves whenever anything above does. */
    moves: () => moves,
  }
}

// ── what is sent between two beats ──────────────────────────────────────────

/**
 * Parts of what is being said (`src/parts.ts`), put into the store's own rows,
 * so everything that draws them draws a part like any other change. A part that
 * does not continue what is held is left alone: the next beat carries it whole.
 * True where anything changed.
 *
 * **One event carries part of one message of one thing** (`in`, `id`): an
 * agent's words join with a row in `PLACES`, and nothing else here changes.
 */
export function partsIn(store, parts) {
  if (!store.had || !Array.isArray(parts)) return false
  let moved = false
  for (const part of parts) {
    const rows = PLACES[part?.in]?.(store)
    if (rows === undefined || typeof part.id !== 'string') continue
    if (part.row !== undefined) {
      if (!rows.has(part.id)) {
        early(store).set(part.id, 0)
        // Its turn began: the same line, moved to the end under a new id.
        const { key } = part.row
        if (key !== undefined) for (const [id, row] of rows) if (row.key === key) rows.delete(id)
      }
      rows.set(part.id, part.row)
      moved = true
      continue
    }
    const row = rows.get(part.id)
    if (row === undefined || (row.text?.words.length ?? 0) !== part.was) continue
    rows.set(part.id, {
      ...row,
      text: { ...row.text, words: (row.text?.words ?? '') + part.words },
    })
    moved = true
  }
  return moved
}

/** Where each kind of thing's rows are kept. */
const PLACES = { chat: (store) => store.rows.chat }

/** The rows only a part has told of, and how many beats have not. */
const earlies = new WeakMap()
function early(store) {
  if (!earlies.has(store)) earlies.set(store, new Map())
  return earlies.get(store)
}

/** How many beats a row may be ahead of before it counts as taken away again. */
const BEATS = 2

/**
 * After a beat: a line only a part told of, that two beats since have not, was
 * taken away before any beat saw it. `beat` is the frame that came.
 */
export function beatOver(store, beat, whole) {
  const ahead = earlies.get(store)
  if (ahead === undefined || ahead.size === 0) return
  if (whole) {
    ahead.clear()
    return
  }
  const said = beat?.set?.chat ?? {}
  for (const [id, beats] of [...ahead]) {
    if (id in said || beats + 1 >= BEATS) {
      if (!(id in said)) store.rows.chat.delete(id)
      ahead.delete(id)
    } else ahead.set(id, beats + 1)
  }
}
