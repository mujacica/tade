// The snippets the harness hands a browser, and nothing else.
//
// **Strings, deliberately, and in their own file for the same reason.** They
// execute in a page, where `document` exists and this repository's `lib` has no
// DOM; written as closures they would be code `tsc` has to pretend to
// understand. As strings they are what they are — a payload handed over the
// debugger protocol — and keeping them here leaves `desk-harness.ts` as the
// thing that drives a browser rather than a file half made of another language.
//
// None of them changes anything about the page. Each reads what is on it and
// answers a value: what axe found, what is cut, what runs off the screen.

/**
 * Every animation that ends, ended.
 *
 * What is measured — contrast, the size of a target — is the page a person
 * reads, not a frame into a fade: a box mid-translate measures 43.9999px tall
 * and a label at half opacity fails a contrast it does not have. The ones
 * that never end (an agent breathing, a shimmer) are not waited for.
 */
const SETTLED = `Promise.all(document.getAnimations()
  .filter((one) => one.effect && one.effect.getTiming().iterations !== Infinity)
  .map((one) => one.finished.catch(() => null)))`

/**
 * axe, on the page as it stands, and **serious or critical only**.
 *
 * A harness that failed on every `moderate` is one somebody turns off. What is
 * asked here is the half that is not a matter of taste.
 *
 * **After the page has settled**: contrast measured a frame into a fade is the contrast of
 * text a person never reads at that opacity. So every animation that ends is
 * waited for first; the ones that never do — an agent breathing, a shimmer —
 * are not, and are measured as they are.
 *
 * **A terminal's own rows are not asked their contrast**: what is printed there, in
 * the colour it asked for, is the program's. Every other rule still reads them. Told by
 * the name axe gave it: a terminal that printed since has let that row go.
 */
export const AXE = `${SETTLED}.then(() => axe.run({ runOnly: { type: 'tag',
  values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } })).then((answer) =>
  answer.violations
    .map((one) => one.id !== 'color-contrast' ? one : { ...one,
      nodes: one.nodes.filter((node) => !String(node.target[0]).includes('.term-row')) })
    .filter((one) => one.nodes.length > 0)
    .filter((one) => one.impact === 'serious' || one.impact === 'critical')
    .map((one) => ({ id: one.id, impact: one.impact, nodes: one.nodes.length,
      at: one.nodes.map((node) => node.target.join(' ')).slice(0, 2).join(', ') })))`

/**
 * Every place the page cuts text, but the ones `allowed` names (`CUT_ALLOWED`).
 *
 * **Two halves, because either alone misses one.** What is drawn: every
 * visible element with words of its own, asked for an ellipsis, a line clamp,
 * or a single line clipped at its own box — the last because a rule that loses
 * its ellipsis and keeps `nowrap` and `overflow: hidden` cuts as surely, only
 * without saying so. And what could be: every rule in the page's own
 * stylesheets, so a toast, a palette or a dock that is not open on this screen
 * still answers. An allowed fold must be drawn with its mark right after it,
 * or the whole of it is nobody's press away.
 */
export function CUT(allowed: readonly { selector: string; mark: string | null }[]): string {
  return `${SETTLED}.then(() => {
  const ALLOWED = ${JSON.stringify(allowed)}
  const named = (one) => {
    const classes = typeof one.className === 'string' && one.className !== '' ? '.' + one.className.trim().split(/\\s+/).join('.') : ''
    return one.tagName.toLowerCase() + classes + ' "' + one.textContent.trim().slice(0, 40) + '"'
  }
  const ownWords = (one) => [...one.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim() !== '')
  const cut = []
  let folds = 0
  for (const one of document.body.querySelectorAll('*')) {
    if (one.closest('svg, script, style, template, textarea, input, select, .sr-only')) continue
    if (one.textContent.trim() === '' || one.getClientRects().length === 0) continue
    // Words kept for a screen reader alone, \`.sr-only\`'s way under another name: a pixel, clipped.
    const box = one.getBoundingClientRect()
    if (box.width <= 1 && box.height <= 1) continue
    const style = getComputedStyle(one)
    if (style.visibility === 'hidden') continue
    const clamp = style.webkitLineClamp !== '' && style.webkitLineClamp !== 'none'
    const ellipsis = style.textOverflow === 'ellipsis'
    const hides = (value) => value === 'hidden' || value === 'clip'
    const clipped = ownWords(one) && (
      (hides(style.overflowX) && one.scrollWidth > one.clientWidth + 1) ||
      (hides(style.overflowY) && one.scrollHeight > one.clientHeight + 1))
    if (!clamp && !ellipsis && !clipped) continue
    const allow = ALLOWED.find((rule) => one.matches(rule.selector))
    if (allow === undefined) {
      cut.push((clamp ? 'clamped ' : ellipsis ? 'ellipsis ' : 'clipped ') + named(one))
      continue
    }
    if (allow.mark === null) continue
    const mark = one.nextElementSibling
    if (mark === null || !mark.matches(allow.mark) || mark.hidden || mark.getClientRects().length === 0) {
      cut.push('folded with no mark ' + named(one))
    } else folds += 1
  }
  const rules = []
  const walk = (list) => {
    for (const rule of list) {
      if (rule.cssRules) walk(rule.cssRules)
      if (!rule.style) continue
      const clamp = rule.style.getPropertyValue('-webkit-line-clamp') || rule.style.getPropertyValue('line-clamp')
      const asks = rule.style.textOverflow === 'ellipsis' || !['', 'none', 'unset', 'initial'].includes(clamp)
      if (asks && !ALLOWED.some((one) => one.selector === rule.selectorText)) rules.push(rule.selectorText)
    }
  }
  for (const sheet of document.styleSheets) {
    try { walk(sheet.cssRules) } catch { rules.push('a stylesheet that could not be read: ' + sheet.href) }
  }
  return { cut, rules, folds }
})`
}

/**
 * One screen on the foldable Duo, measured as a thumb and an eye meet it
 * (`browser-desk.ts`): what runs off an edge, what is under the phone's own
 * bands, what is too small to hit, and what a tap at a press's middle does not
 * reach because something else is drawn over it.
 *
 * **What is measured is what is seen**: each word's own boxes (a `Range` over
 * its text, so a full-bleed bar whose padding holds the inset is not under it
 * while its words are clear), each press, each drawing — clipped by every
 * region that scrolls or clips it, so a row scrolled below the screen's foot is
 * not under the home indicator, and the screen itself ending above the band is
 * what holds it. Words are clipped by their own element too, where it scrolls: a
 * long command's last line is brought up by scrolling it, into the box it is in.
 * What only a screen reader is given is drawn nowhere, so no band is over it.
 * Grounds and rules are not content and may reach the edge.
 */
export function DUO_SHAPE(
  insets: { top: number; right: number; bottom: number; left: number },
  room: number | null,
): string {
  return `${SETTLED}.then(() => (() => {
  const I = ${JSON.stringify(insets)}
  const W = innerWidth
  // With the keyboard up the screen is the room above it, not the window.
  const H = ${room === null ? 'innerHeight' : String(room)}
  const TAP = 44
  const named = (one) => one.tagName.toLowerCase() +
    (typeof one.className === 'string' && one.className.trim() !== ''
      ? '.' + one.className.trim().split(/\\s+/).slice(0, 2).join('.') : '') +
    ' "' + (one.getAttribute('aria-label') || one.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 28) + '"'
  const seen = (one) => one.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
    one.closest('[inert], [hidden], [aria-hidden="true"]:not(svg)') === null
  // Every region between it and the page that clips it, its own box included —
  // what a text's own element hides is not drawn either; the body is the screen.
  const clipOf = (one, page) => {
    let box = { l: -Infinity, t: -Infinity, r: Infinity, b: Infinity }
    for (let up = one; up !== null; up = up.parentElement) {
      if (up === document.body || up === document.documentElement) break
      const style = getComputedStyle(up)
      if (style.overflowX === 'visible' && style.overflowY === 'visible') continue
      const r = up.getBoundingClientRect()
      box = { l: Math.max(box.l, r.left), t: Math.max(box.t, r.top), r: Math.min(box.r, r.right), b: Math.min(box.b, r.bottom) }
    }
    if (page) box = { l: Math.max(box.l, 0), t: Math.max(box.t, 0), r: Math.min(box.r, W), b: Math.min(box.b, H) }
    return box
  }
  const within = (r, box) => {
    const out = { l: Math.max(r.left, box.l), t: Math.max(r.top, box.t), r: Math.min(r.right, box.r), b: Math.min(r.bottom, box.b) }
    return out.r - out.l > 0.5 && out.b - out.t > 0.5 ? out : null
  }
  // A box of its own that hides or scrolls what is in it.
  const ownBox = (one) => {
    const style = getComputedStyle(one)
    if (style.overflowX === 'visible' && style.overflowY === 'visible') return null
    const r = one.getBoundingClientRect()
    return { l: r.left, t: r.top, r: r.right, b: r.bottom }
  }
  // Kept for a screen reader alone, by what is drawn and never by a class: a pixel, or all clipped away.
  const unseen = (one) => {
    for (let up = one; up !== null && up !== document.body; up = up.parentElement) {
      const style = getComputedStyle(up)
      if (style.clipPath === 'inset(50%)') return true
      const r = up.getBoundingClientRect()
      if (r.width <= 1 && r.height <= 1 && style.overflowX !== 'visible' && style.overflowY !== 'visible') return true
    }
    return false
  }
  // A Duo's strip holds its status pill at the right end alone (\`has-brow\`).
  const brow = document.documentElement.classList.contains('has-brow')
  const pill = brow ? W - (W <= 560 ? 192 : 138) : -Infinity
  const drawn = brow ? 76 : I.top
  // A wide touch foot deliberately keeps only min(inset, --home-indicator) below
  // its row. Its contents and the rail's last press share that clearance; everything
  // else, and a foot keeping the whole inset, stays strict.
  const home = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--home-indicator'))
  const clearance = Number.isFinite(home) ? Math.min(I.bottom, home) : I.bottom
  const foot = document.querySelector('body > .footbar')
  const padding = foot === null ? Number.NaN : Number.parseFloat(getComputedStyle(foot).paddingBottom)
  const shortFoot = foot !== null && seen(foot) && clearance < I.bottom - 0.5 &&
    Math.abs(padding - clearance) <= 0.5
  const lastTab = [...document.querySelectorAll('body > .tabs > .tab')].filter(seen).at(-1) ?? null
  const bands = (owner, box) => {
    const own = lastTab !== null && lastTab.contains(owner)
    const bottom = shortFoot && (foot.contains(owner) || own) ? clearance : I.bottom
    return [
      box.t < drawn - 0.5 && box.r > pill + 0.5 ? 'the status bar' : '',
      box.b > H - bottom + 0.5 ? 'the home indicator' : '',
      box.l < I.left - 0.5 ? 'the camera column' : '',
      box.r > W - I.right + 0.5 ? 'the right edge band' : '',
    ].filter((one) => one !== '')
  }
  const off = []
  const under = []
  const small = []
  const covered = []
  const squeezed = []
  const note = (list, line) => { if (!list.includes(line) && list.length < 12) list.push(line) }
  const look = (owner, rects, words) => {
    const page = clipOf(owner, true)
    const own = words ? ownBox(owner) : null
    const drawn = !unseen(owner)
    const free = clipOf(owner, false)
    for (const r of rects) {
      if (r.width < 0.5 || r.height < 0.5) continue
      const unclipped = within(r, free)
      if (unclipped !== null && (unclipped.l < -1 || unclipped.r > W + 1)) {
        note(off, named(owner) + ' reaches ' + Math.round(unclipped.l) + '…' + Math.round(unclipped.r))
      }
      if (!drawn) continue
      const shown = within(r, page)
      const inOwn = shown === null || own === null ? shown : within({ left: shown.l, top: shown.t, right: shown.r, bottom: shown.b }, own)
      if (inOwn === null) continue
      for (const band of bands(owner, inOwn)) note(under, named(owner) + ' under ' + band)
    }
  }
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
    if (text.nodeValue.trim() === '') continue
    const owner = text.parentElement
    if (owner === null || owner.closest('svg.sprite, script, style') !== null || !seen(owner)) continue
    const range = document.createRange()
    range.selectNodeContents(text)
    const boxes = range.getClientRects()
    look(owner, boxes, true)
    // A word given no room breaks a letter or two to a line: four lines and
    // more, none of them wider than two letters, is a column too narrow to read.
    const word = text.nodeValue.trim()
    if (word.length >= 4 && boxes.length >= 4 && [...boxes].every((one) => one.width <= 20)) {
      note(squeezed, named(owner))
    }
  }
  const PRESSES = 'a[href], button, input:not([type="hidden"]), textarea, select, summary, [role="button"], [role="tab"], [role="option"]'
  for (const one of document.querySelectorAll(PRESSES + ', main svg, header svg, nav svg, img, canvas')) {
    if (!seen(one) || one.closest('svg.sprite') !== null) continue
    look(one, [one.getBoundingClientRect()], false)
  }
  // A drawer or a sheet open over its scrim is the one layer a tap reaches;
  // what is under it is meant to be.
  const scrim = document.querySelector('.scrim')
  const layer = scrim !== null && !scrim.hidden
    ? document.querySelector('.side-open .side, .tade-open .dock')
    : null
  for (const one of document.querySelectorAll(PRESSES)) {
    if (!seen(one)) continue
    const r = one.getBoundingClientRect()
    if (r.width === 0 && r.height === 0) continue
    // A link inside somebody's own words is text, not a target.
    if (one.closest('.said') !== null) continue
    // And a link in drawn markdown's sentences: a path made a press (file-links.js) is still a word.
    if (one.matches('.ui-md a') && one.closest('pre') === null) continue
    // So is a line of code: what it opens has presses of their full size for the lines beside it.
    const isLine = one.matches('.is-pick .dl[role="option"]')
    if (!isLine && (r.height < TAP - 0.5 || r.width < TAP - 0.5)) {
      note(small, named(one) + ' ' + Math.round(r.width * 10) / 10 + '×' + Math.round(r.height * 10) / 10)
    }
    const shown = within(r, clipOf(one, true))
    if (shown === null || (layer !== null && !layer.contains(one))) continue
    // A press scrolled all but out of its box shows a sliver no thumb can find, and
    // its middle is a sub-pixel the browser hit-tests as the region under that box:
    // the Inbox card's Allow once, 1.5px of it at the card's foot on a phone on its side.
    if (shown.b - shown.t < 4 || shown.r - shown.l < 4) continue
    const x = (shown.l + shown.r) / 2
    const y = (shown.t + shown.b) / 2
    const hit = document.elementFromPoint(x, y)
    if (hit === null || hit === one || one.contains(hit) || hit.contains(one)) continue
    if (hit.closest('label') !== null && hit.closest('label').contains(one)) continue
    // Newest floats over a conversation's last lines on purpose (phone.css): what is
    // under it scrolls, and one turn of the wheel brings it out from under.
    if (hit.closest('.latest') !== null && one.closest('.talk-scroll, .work-scroll') !== null) continue
    // A Settings section's title stays over its own rows as they scroll by (settings.css).
    const title = hit.closest('.set-sec-title')
    if (title !== null && title.parentElement.contains(one)) continue
    note(covered, named(one) + ' under ' + named(hit))
  }
  const main = document.querySelector('main')
  const sideways = Math.max(
    (document.scrollingElement ? document.scrollingElement.scrollWidth : 0) - W,
    main === null ? 0 : main.scrollWidth - main.clientWidth,
  )
  // The field being typed in and the header, both wholly in the room.
  const whole = (one) => {
    if (one === null) return false
    const r = one.getBoundingClientRect()
    return r.height > 0 && r.top >= -0.5 && r.bottom <= H + 0.5
  }
  const typing = document.activeElement instanceof HTMLTextAreaElement
    ? { field: whole(document.activeElement), head: whole(document.querySelector('header.top')) }
    : null
  return { sideways, off, under, small, covered, squeezed, typing }
})())`
}

/**
 * Every visible button, box and field whose edge is a line of its own, and
 * whose edge is under 3:1 on the ground behind it: as `selector colour on
 * ground ratio`. The ground is the nearest ancestor's opaque background; a
 * control filled with a ground of its own is told apart by that, and passes,
 * as does a filled press whose words name it at 4.5:1 or icon at 3:1.
 */
export const EDGE_CONTRAST = `(() => {
  const rgb = (one) => (one.match(/[\\d.]+/g) ?? []).map(Number)
  const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 })
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
  const groundOf = (node) => {
    for (let at = node.parentElement; at !== null; at = at.parentElement) {
      const one = rgb(getComputedStyle(at).backgroundColor)
      if (one.length === 3 || one[3] === 1) return one.slice(0, 3)
    }
    return rgb(getComputedStyle(document.body).backgroundColor).slice(0, 3)
  }
  const out = []
  for (const node of document.querySelectorAll('button, input:not([type=hidden]), textarea, select, .btn')) {
    if (!node.checkVisibility() || node.getClientRects().length === 0) continue
    const style = getComputedStyle(node)
    const width = Number.parseFloat(style.borderTopWidth)
    const edge = rgb(style.borderTopColor)
    if (width < 1 || style.borderTopStyle === 'none' || edge.length < 3 || edge[3] === 0) continue
    const fill = rgb(style.backgroundColor)
    const ground = groundOf(node)
    const filled = fill.length === 3 || fill[3] === 1
    // Filled with a ground of its own that stands apart: the fill is the boundary.
    if (filled && ratio(fill.slice(0, 3), ground) >= 3) continue
    // Filled, and its words (4.5:1) or icon (3:1) identify it on that fill:
    // WCAG asks no boundary of a press its own content identifies.
    const mark = node.querySelector('svg.ic')
    const ink = rgb(getComputedStyle(mark ?? node).color)
    const needed = node.textContent.trim() !== '' ? 4.5 : mark === null ? 0 : 3
    if (filled && needed > 0 && ratio(ink.slice(0, 3), fill.slice(0, 3)) >= needed) continue
    const r = ratio(edge.slice(0, 3), ground)
    if (r < 3) out.push((node.className || node.tagName).toString().slice(0, 40) + ' ' + style.borderTopColor + ' on rgb(' + ground.join(', ') + ') ' + r.toFixed(2))
  }
  return [...new Set(out)]
})()`
