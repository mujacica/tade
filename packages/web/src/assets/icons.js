// The icons: one `<use>` of a symbol in the document's sprite (`next/index.html`).
//
// **Why a sprite in the document and not a file or a string.** The content
// policy has no `unsafe-inline` and no module may build markup, so an icon is
// two elements made with `createElementNS` and an `href` — and the namespace
// they are made in is read off the sprite the HTML parser already put in the
// SVG namespace, so no file here spells a URL (`test/assets.test.ts` holds
// that nothing on the page names anything off this machine).
//
// **An icon is never the only statement of anything.** Every one sits beside a
// word, or is inside a button whose `aria-label` is the word, and every one is
// `aria-hidden` so a screen reader reads the word once rather than the drawing.

/** The sprite's namespace, read once off the element the parser made. */
function spaceOf() {
  return document.querySelector('svg.sprite')?.namespaceURI ?? null
}

/** One icon, as a node: `<svg class="ic"><use href="#i-name"/></svg>`. */
export function icon(name, extra = '') {
  const klass = extra === '' ? `ic ic-${name}` : `ic ic-${name} ${extra}`
  return drawn(`i-${name}`, klass, '0 0 24 24')
}

/**
 * One `<use>` of a symbol: `<svg class="…"><use href="#id"/></svg>`.
 *
 * Without a sprite — a page some test built without the shell — an empty span
 * of the same size, so the layout holds and nothing throws.
 */
function drawn(id, klass, box) {
  const space = spaceOf()
  if (space === null) {
    const none = document.createElement('span')
    none.className = klass
    none.setAttribute('aria-hidden', 'true')
    return none
  }
  const svg = document.createElementNS(space, 'svg')
  svg.setAttribute('class', klass)
  svg.setAttribute('viewBox', box)
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  const use = document.createElementNS(space, 'use')
  use.setAttribute('href', `#${id}`)
  svg.append(use)
  return svg
}
