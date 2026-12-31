// A long list that keeps only what is near the screen on the page.
//
// Each item's height is measured once it is drawn and guessed before, and the
// room of everything not drawn is padding above and below. Three things hold:
//
// - **At the foot, it stays at the foot** while words arrive.
// - **Anywhere else, nothing moves under the reader**: the line at the top of
//   the screen is put back where it was after every change, above or below.
// - **Only a person lets go of the foot.** Words growing never do, and a slow
//   swipe up is never pulled back. A move up with no wheel, touch or key behind
//   it is theirs too (a screen reader's, a scrollbar's) where nothing changed
//   its size: the browser itself only moves a list that did.
//
// `spansOf` and `rangeOf` are pure and measured (`test/desk-vlist.test.ts`).

/** How far past each edge is kept drawn, in pixels: a flick's worth. */
const OVER = 700
/** How near the foot is at it. */
const FOOT = 30
/** How long after a person's own move a scroll is still theirs. */
const THEIRS_MS = 1_500
/** How long a scroll is allowed to settle before the list is measured again. */
const SCROLL_MS = 24

/** The top of every item, and the whole height after the last. */
export function spansOf(heights) {
  const tops = new Float64Array(heights.length + 1)
  for (let at = 0; at < heights.length; at += 1) tops[at + 1] = tops[at] + heights[at]
  return tops
}

/** The item that is at this many pixels down; the last one past the end. */
export function itemAt(tops, y) {
  let low = 0
  let high = tops.length - 2
  while (low < high) {
    const mid = (low + high + 1) >> 1
    if (tops[mid] <= y) low = mid
    else high = mid - 1
  }
  return Math.max(0, low)
}

/**
 * The first and last item to have on the page, `null` where there is none.
 * From the very top it is the first item, never the last of those that have no
 * height yet: they all start at 0.
 */
export function rangeOf(tops, top, room, over = OVER) {
  if (tops.length < 2) return null
  const from = top - over
  return { first: from <= 0 ? 0 : itemAt(tops, from), last: itemAt(tops, top + room + over) }
}

/** Where the line that was at the top is now, so it can be put back; past ones that went. */
export function backTo(anchor, keys, now) {
  for (let at = anchor.at; at < keys.length; at += 1) {
    const found = now.get(keys[at])
    if (found !== undefined) return { at: found, off: at === anchor.at ? anchor.off : 0 }
  }
  return null
}

/**
 * `opts`: `scroll` the region, `node` the list in it, `create(item)`,
 * `fill(node, item)`, `guess(item)` a height, `keeps(node)` whether a node must
 * live on while it is not drawn (something in it is open, or took loading),
 * `moved()` after the foot was let go of or reached, and `follows()` where its
 * foot may not be the end: false while more is to be read on below it.
 */
export function vlistOf(opts) {
  const { scroll, node } = opts
  /** What is on the page, by key. */
  const drawn = new Map()
  /** Nodes not on the page that hold something a person opened or a picture. */
  const kept = new Map()
  const measured = new Map()
  let items = []
  let keys = []
  let index = new Map()
  let heights = []
  let tops = spansOf([])
  let pinned = true
  let theirs = -Infinity
  let lastTop = 0
  let lastAll = 0
  let lastRoom = 0
  let due = 0
  let scrollDue = null
  let width = 0

  for (const kind of ['wheel', 'touchstart', 'touchmove', 'pointerdown', 'keydown']) {
    scroll.addEventListener(
      kind,
      () => {
        theirs = performance.now()
      },
      { passive: true },
    )
  }
  // The listener only schedules a trailing settle. Measurement, pinning and
  // read-back all wait until the finger has stopped, never run per scroll frame.
  scroll.addEventListener('scroll', later, { passive: true })
  // A picture that loaded, a fold that opened, the window or the keyboard.
  const sizes = globalThis.ResizeObserver === undefined ? null : new ResizeObserver(() => later())
  sizes?.observe(scroll)

  /** How much there is under the screen, in pixels. */
  const below = () => scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight

  /** Whether the foot was let go of, or reached, by a move not looked at yet. */
  function heed() {
    const top = scroll.scrollTop
    const byHand =
      performance.now() - theirs < THEIRS_MS ||
      (scroll.scrollHeight === lastAll && scroll.clientHeight === lastRoom)
    if (top < lastTop - 0.5 && byHand) pinned = false
    else if (top > lastTop && below() < FOOT && opts.follows?.() !== false) pinned = true
    lastTop = top
  }

  function later() {
    if (scrollDue !== null) clearTimeout(scrollDue)
    scrollDue = setTimeout(() => {
      scrollDue = null
      const was = pinned
      heed()
      if (was !== pinned) opts.moved?.()
      paint()
    }, SCROLL_MS)
  }

  function soon() {
    if (scrollDue !== null) {
      later()
      return
    }
    if (due !== 0) return
    due = requestAnimationFrame(() => {
      due = 0
      paint()
    })
  }

  function respan() {
    heights = items.map((item) => measured.get(item.key) ?? opts.guess(item))
    tops = spansOf(heights)
  }

  /** Put the right nodes on the page, in order, filled. */
  function place(range) {
    const want = new Set()
    if (range !== null) for (let at = range.first; at <= range.last; at += 1) want.add(keys[at])
    for (const [key, one] of drawn) {
      if (want.has(key)) continue
      sizes?.unobserve(one)
      // The keys stay in the conversation when the row they were on scrolls away.
      if (one.contains(document.activeElement)) scroll.focus({ preventScroll: true })
      one.remove()
      drawn.delete(key)
      if (index.has(key) && opts.keeps(one)) kept.set(key, one)
    }
    if (range === null) return
    let next = node.firstChild
    for (let at = range.first; at <= range.last; at += 1) {
      const item = items[at]
      let one = drawn.get(item.key)
      if (one === undefined) {
        one = kept.get(item.key) ?? opts.create(item)
        kept.delete(item.key)
        drawn.set(item.key, one)
        sizes?.observe(one)
      }
      opts.fill(one, item)
      one.setAttribute('aria-posinset', String(at + 1))
      one.setAttribute('aria-setsize', String(items.length))
      if (one === next) next = next.nextSibling
      else node.insertBefore(one, next)
    }
    node.style.setProperty('padding-top', `${tops[range.first]}px`)
    node.style.setProperty('padding-bottom', `${tops[items.length] - tops[range.last + 1]}px`)
  }

  /** The heights as they came out. True where one was not what it was taken to be. */
  function measure() {
    let moved = false
    for (const [key, one] of drawn) {
      const height = one.getBoundingClientRect().height
      if (Math.abs((measured.get(key) ?? -1) - height) < 0.5) continue
      measured.set(key, height)
      moved = true
    }
    if (moved) respan()
    return moved
  }

  function anchorNow() {
    if (pinned || items.length === 0) return null
    let at = itemAt(tops, scroll.scrollTop)
    // A line that only says more is coming stays where it is while what it
    // says is put in: the line after it is the one being read.
    if (items[at].loose === true && at + 1 < items.length) at += 1
    return { at, off: scroll.scrollTop - tops[at] }
  }

  function settle(want) {
    if (Math.abs(scroll.scrollTop - want) >= 1) scroll.scrollTop = want
    lastTop = scroll.scrollTop
    lastAll = scroll.scrollHeight
    lastRoom = scroll.clientHeight
  }

  /** `anchor` is taken before the items change; here where only the view did. */
  function paint(anchor = anchorNow(), was = keys) {
    const room = scroll.clientHeight
    if (room === 0) return
    const wide = node.clientWidth
    const spot = anchor === null ? null : backTo(anchor, was, index)
    /** How far into its line the reader is: in another width, the same share of it. */
    let into = () => spot.off
    if (wide !== width) {
      // Another width is another height for everything not on the page.
      width = wide
      if (spot !== null && heights[spot.at] > 0) {
        const share = spot.off / heights[spot.at]
        into = () => share * heights[spot.at]
      }
      measured.clear()
      respan()
    }
    for (let round = 0; round < 4; round += 1) {
      const top = pinned
        ? Math.max(0, tops[items.length] - room)
        : spot === null
          ? scroll.scrollTop
          : tops[spot.at] + into()
      place(rangeOf(tops, top, room))
      const moved = measure()
      settle(pinned ? scroll.scrollHeight - room : spot === null ? top : tops[spot.at] + into())
      if (!moved) break
      // Measured: the padding is now the rest of it exactly.
      const range = rangeOf(tops, scroll.scrollTop, room)
      place(range)
      settle(pinned ? scroll.scrollHeight - room : spot === null ? top : tops[spot.at] + into())
    }
    opts.moved?.()
  }

  return {
    /** The items now, oldest first. */
    update(next) {
      // A move still settling is the reader's already: painted without it, they are put back at the foot.
      if (scrollDue !== null) heed()
      const anchor = anchorNow()
      const was = keys
      items = next
      keys = next.map((item) => item.key)
      index = new Map(keys.map((key, at) => [key, at]))
      for (const key of kept.keys()) if (!index.has(key)) kept.delete(key)
      for (const key of measured.keys()) if (!index.has(key)) measured.delete(key)
      respan()
      paint(anchor, was)
    },
    soon,
    /** Do what gives it other room, with the line being read left where it was. */
    through(does) {
      if (scrollDue !== null) heed()
      const anchor = anchorNow()
      does()
      paint(anchor)
    },
    toFoot() {
      const was = pinned
      pinned = true
      paint()
      // The foot was reached: what waits on it (`Newest`) hears so, as it does from a scroll.
      if (!was) opts.moved?.()
    },
    /** Put one item a third of the way down the screen. */
    reveal(key) {
      const at = index.get(key)
      if (at === undefined) return null
      pinned = false
      scroll.scrollTop = Math.max(0, tops[at] - scroll.clientHeight / 3)
      paint()
      return drawn.get(key) ?? null
    },
    pinned: () => pinned,
    /** How far the reader is from the top, in pixels, and from the foot. */
    top: () => scroll.scrollTop,
    below,
    /** How many are on the page, for the test that holds it to few. */
    size: () => drawn.size,
  }
}
