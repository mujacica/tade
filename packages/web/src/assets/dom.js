// Building the page, and the one thing that is hard about it: changing it
// without taking somebody's place in it away.
//
// **Every value reaches the DOM through `textContent`.** There is no markup
// path here at all — no template string that becomes HTML, no attribute built
// by concatenation, and the one reader of markdown (`markdown.js`) builds its
// own nodes from a closed list and puts every character in a text node — so a
// note somebody pasted a `<script>` into is a note that says `<script>`. The content policy has no
// `unsafe-inline` to fall back on and `test/assets.test.ts` asserts no file in
// this folder so much as reaches for `innerHTML`, but the reason those two hold
// is that nothing here wants them.
//
// **A delta must not move the page under somebody's hands.** Two rules do that
// work:
//
// 1. **A screen is built once and then patched.** Each one returns its node and
//    an `update` that writes text and classes into the nodes it already made.
//    Nothing re-creates a region because a figure moved, so focus stays where
//    the keyboard put it, a half-made text selection survives, and the scroll
//    position is the browser's own business.
// 2. **A list is reconciled by key, and a row is only moved when the order
//    actually changed.** Re-inserting a node blurs what is focused inside it in
//    some browsers, so `keyed` compares what is already at each position first
//    and leaves it alone when it is right.
//
// `textIn` writes only when the text differs, for the same reason: assigning
// `textContent` collapses a selection inside the node even when the bytes are
// identical.

/**
 * One element. `class` and `text` because they are nine in ten of the calls,
 * `attrs` for the rest, and no child list — a parent appends, which keeps the
 * reading order of the code the reading order of the page.
 */
export function el(tag, props = {}) {
  const node = document.createElement(tag)
  if (props.class !== undefined) node.className = props.class
  if (props.text !== undefined) node.textContent = props.text
  for (const [name, value] of Object.entries(props.attrs ?? {})) {
    if (value === null || value === undefined) continue
    node.setAttribute(name, String(value))
  }
  return node
}

/** Several children at once, in order, skipping the nulls a caller passes. */
export function into(parent, ...children) {
  for (const child of children) if (child !== null && child !== undefined) parent.append(child)
  return parent
}

/**
 * Text, written only when it changed.
 *
 * The guard is not an optimisation: assigning `textContent` replaces the node's
 * children, which collapses a text selection inside it and scrolls a long
 * region back to the top — even when the bytes are the same. On a page that
 * redraws every two seconds that is a selection nobody can make.
 */
export function textIn(node, said) {
  const want = said === null || said === undefined ? '' : String(said)
  if (node.textContent !== want) node.textContent = want
  return node
}

/** A class, on or off, written only when it changed. */
export function classOn(node, name, on) {
  if (node.classList.contains(name) !== on) node.classList.toggle(name, on)
}

/** The tone class of a mark, swapped without disturbing the others. */
const TONES = [
  't-wants',
  't-failed',
  't-working',
  't-done',
  't-here',
  't-quiet',
  'is-live',
  'is-stale',
  'is-reconnecting',
  'is-gone',
  'is-closed',
]

export function toneOn(node, tone) {
  for (const name of TONES) classOn(node, name, name === tone)
}

/**
 * A list, reconciled by key.
 *
 * `create` makes a row's node and `fill` writes a row into one, so a row that
 * was already here is **filled and not rebuilt** — which is what keeps focus,
 * a text selection and the scroll where they were. A node is moved only when
 * what is already at its position is the wrong one: re-inserting an element
 * blurs whatever is focused inside it in some browsers, and a list that
 * reordered nothing would otherwise blur the row somebody was on twice a
 * second.
 *
 * **The parent is the list and holds nothing else.** The rows are placed at
 * the front, so a child without a `data-key` is not removed but does end up
 * after them — which is almost never what somebody who put it there meant. A
 * sentence that belongs beside a list goes next to the list's parent, not
 * inside it. `test/dom.test.ts` pins that behaviour so it is a decision rather
 * than a surprise.
 */
export function keyed(parent, rows, keyOf, create, fill) {
  const held = new Map()
  for (const node of parent.children) {
    const key = node.getAttribute('data-key')
    if (key !== null) held.set(key, node)
  }
  let at = 0
  for (const row of rows) {
    // As the page keeps it: a number's node was never found, and was made anew at every draw.
    const key = String(keyOf(row))
    let node = held.get(key)
    if (node === undefined) {
      node = create(row)
      node.setAttribute('data-key', key)
    } else {
      held.delete(key)
    }
    fill(node, row)
    const here = parent.children[at]
    if (here !== node) {
      if (here === undefined) parent.append(node)
      else parent.insertBefore(node, here)
    }
    at += 1
  }
  // Whatever is left was not in the new rows. Removed last, so the comparison
  // above is against a list that still has them and never shuffles twice.
  for (const node of held.values()) node.remove()
}

/**
 * A press that did something, felt: one short tick where the device can give
 * one (Android's vibration; iOS gives none to a page, and that is fine).
 */
export function felt() {
  try {
    navigator.vibrate?.(8)
  } catch {
    // A browser that has the method and refuses it has nothing to feel.
  }
}

// Fit a placeholder whole, in shorter words the narrower its box is.
/** Fit `input`'s placeholder again on every resize: the first of the forms it is given that fits, else the last. */
export function placeholderOn(input) {
  let full = input.getAttribute('placeholder') ?? ''
  let briefs = []
  let pen = null
  const fit = () => {
    const style = globalThis.getComputedStyle?.(input)
    const room =
      input.clientWidth -
      (Number.parseFloat(style?.paddingLeft) || 0) -
      (Number.parseFloat(style?.paddingRight) || 0) -
      2
    let words = full
    if (room > 0 && briefs.length > 0) {
      pen ??= globalThis.document?.createElement('canvas')?.getContext?.('2d') ?? null
      if (pen !== null) {
        pen.font = `${style?.fontStyle ?? ''} ${style?.fontWeight ?? ''} ${style?.fontSize ?? ''} ${style?.fontFamily ?? ''}`
        const fits = (one) => pen.measureText(one).width <= room
        words = [full, ...briefs].find(fits) ?? briefs.at(-1)
      }
    }
    if (input.getAttribute('placeholder') !== words) input.setAttribute('placeholder', words)
  }
  if (typeof globalThis.ResizeObserver === 'function')
    new globalThis.ResizeObserver(fit).observe(input)
  return (words, ...shorter) => {
    full = words
    briefs = shorter
    fit()
  }
}
