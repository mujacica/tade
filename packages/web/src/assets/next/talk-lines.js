// The conversation with Tade as this page holds it: the newest lines as the
// stream keeps them, everything read further back, and the order of it all.
//
// **No line is lost and none is drawn twice.** The stream carries the newest
// stretch and is the truth about it. What falls off its end is kept here. A
// page that was away so long that the two no longer touch has a gap, and the
// gap is read (`/api/chat?before=`) until they do.
//
// A line found far back opens as a **stretch** of the record (`stretch`), held
// before the newest lines with the gap between them. From there it is read
// both ways, by places in the record (`/api/chat/page`): `far` is those places.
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
  /** The stretch's places: before it, and after it (the nearest last). Null for none held. */
  let far = null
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
        far = null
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
        far = null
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
        } else if (far !== null) {
          // Somebody is reading the stretch: what was between is read again.
          for (const id of [...held.keys()]) if (id > edge) held.delete(id)
          gap = first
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
    /**
     * A stretch of the record around a line that was found. `newer` is the
     * places between it and the newest lines, the newest of them first. What was
     * held before a gap goes: there is one gap at a time.
     */
    stretch(page, newer) {
      if (gap !== null) for (const id of [...held.keys()]) if (id < gap) held.delete(id)
      const after = [...held.keys()].sort()[0] ?? null
      for (const row of page.rows) if (!held.has(row.id)) held.set(row.id, row)
      const last = page.rows.at(-1)?.id ?? null
      const apart = after !== null && last !== null && last < after
      gap = apart ? after : null
      edge = apart ? last : null
      far = { older: page.older, newer: [...newer, ...(page.newer === null ? [] : [page.newer])] }
      settle()
    },
    /** A page read on from the stretch: `older` before it, or after it into the gap. */
    on(page, older) {
      for (const row of page.rows) if (!held.has(row.id)) held.set(row.id, row)
      if (older) far.older = page.older
      else {
        far.newer.pop()
        if (page.newer !== null) far.newer.push(page.newer)
        const last = page.rows.at(-1)?.id
        if (last !== undefined && last > edge) edge = last
        if (edge >= gap) {
          gap = null
          edge = null
        }
      }
      settle()
    },
    /** The place to read on from the stretch, or null. `older` is before it. */
    further(older) {
      if (far === null) return null
      if (older) return far.older === null ? null : far.older
      if (gap === null || far.newer.length === 0) return null
      // A page is read from its start, where the place names no line in it.
      const place = far.newer.at(-1)
      return /[~^]/.test(place) ? place : `${place}^`
    },
    all: () => sorted,
    has: (id) => held.has(id),
    /** The first line of the newest lines there is no gap in. */
    from: () => gap ?? sorted[0]?.id ?? null,
    /** What a page further back is asked by, and whether it is the gap that is being read. */
    next() {
      if (gap !== null) return { before: gap, gap: true }
      if (far !== null) return null
      if ((earlier ?? before) && sorted.length > 0) return { before: sorted[0].id, gap: false }
      return null
    },
    /** The line the gap comes before, or null. */
    gap: () => gap,
    earlier: () => (far === null ? (earlier ?? before) : far.older !== null),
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
    if (part?.in === 'writing') {
      writings.set(store, { said: part.said ?? null, beats: 0 })
      moved = true
      continue
    }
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

/** What a part said of the call being written, and how many beats since. */
const writings = new WeakMap()

/** What the call being written is about to do, or null: a part's word until the beats have it. */
export function writingOf(store) {
  const talk = store.you?.talk
  if (talk?.busy !== true) return null
  const part = writings.get(store)
  return part === undefined ? (talk.writing ?? null) : part.said
}

/** How many beats a row may be ahead of before it counts as taken away again. */
const BEATS = 2

/**
 * After a beat: a line only a part told of, that two beats since have not, was
 * taken away before any beat saw it. `beat` is the frame that came.
 */
export function beatOver(store, beat, whole) {
  // A part may be lost, so what one said of a call gives way to the beats, as a row does.
  const part = writings.get(store)
  if (part !== undefined && (whole || ++part.beats >= BEATS)) writings.delete(store)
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
