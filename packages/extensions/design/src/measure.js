// What a page has on it, read inside the browser that drew it and judged
// outside it (`rules.ts`): the words with their size, colour and what is behind
// them, and every box drawn in a way one of the rules is about. Facts alone —
// no threshold is here but what makes a thing worth reporting at all.
//
// Handed to the browser as it is (`photograph.mjs`), so it reaches nothing
// outside itself.

/** The most of each kind carried out: a page of more is judged on its first. */
export function measure(root) {
  const MOST = 3000
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const pen = canvas.getContext('2d', { willReadFrequently: true })
  const colours = new Map()
  /** Any colour CSS can say, as red, green, blue and how solid. */
  const colourOf = (said) => {
    const kept = colours.get(said)
    if (kept) return kept
    pen.clearRect(0, 0, 1, 1)
    pen.fillStyle = '#000'
    pen.fillStyle = said
    pen.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data
    const made = [r, g, b, a / 255]
    colours.set(said, made)
    return made
  }
  const over = (top, under) =>
    [0, 1, 2].map((n) => Math.round(top[n] * top[3] + under[n] * (1 - top[3])))

  /** What is behind an element's words, or null where that is a picture or a gradient. */
  const behind = (node) => {
    const layers = []
    for (let at = node; at; at = at.parentElement) {
      const style = getComputedStyle(at)
      if (style.backgroundImage !== 'none') return null
      const colour = colourOf(style.backgroundColor)
      if (colour[3] > 0) layers.push(colour)
      if (colour[3] === 1) break
    }
    const dark = matchMedia('(prefers-color-scheme: dark)').matches
    const scheme = getComputedStyle(document.documentElement).colorScheme
    let out = dark && scheme.includes('dark') ? [18, 18, 18] : [255, 255, 255]
    for (const layer of layers.reverse()) out = over(layer, out)
    return out
  }
  const opacityOf = (node) => {
    let out = 1
    for (let at = node; at; at = at.parentElement) out *= Number(getComputedStyle(at).opacity)
    return out
  }
  const said = (node) => node.textContent.replace(/\s+/g, ' ').trim().slice(0, 60)
  const nameOf = (node) => {
    const name = node.getAttribute('class')?.trim().split(/\s+/)[0]
    return `${node.tagName.toLowerCase()}${name ? `.${name}` : ''}`
  }

  /** How many pixels of a line of words are cut away by what it is in, and cannot be scrolled to. */
  const cutOf = (node, rect) => {
    let cut = 0
    let across = true
    let down = true
    for (let at = node; at && at !== document.body; at = at.parentElement) {
      const style = getComputedStyle(at)
      const box = at.getBoundingClientRect()
      // Put out of sight on purpose, for a screen reader alone.
      if (style.overflow !== 'visible' && (box.width <= 2 || box.height <= 2)) return null
      if (/auto|scroll/.test(style.overflowX)) across = false
      if (/auto|scroll/.test(style.overflowY)) down = false
      if (across && /hidden|clip/.test(style.overflowX))
        cut = Math.max(cut, rect.right - box.right, box.left - rect.left)
      if (down && /hidden|clip/.test(style.overflowY))
        cut = Math.max(cut, rect.bottom - box.bottom, box.top - rect.top)
      if (style.position === 'fixed') break
    }
    return Math.round(cut)
  }
  const floats = (node) => {
    for (let at = node; at; at = at.parentElement)
      if (/fixed|sticky/.test(getComputedStyle(at).position)) return true
    return false
  }

  const texts = []
  const boxes = []
  const lines = []
  const all = [root, ...root.querySelectorAll('*')].filter(
    (node) => !node.closest('svg') || node.tagName.toLowerCase() === 'text',
  )
  for (const node of all) {
    if (!node.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
    const style = getComputedStyle(node)
    const svg = Boolean(node.closest('svg'))
    const code = Boolean(node.closest('pre, code, kbd, samp'))
    const own = [...node.childNodes].filter((one) => one.nodeType === 3 && one.data.trim() !== '')
    if (own.length > 0 && texts.length < MOST) {
      const rects = own.flatMap((one) => {
        const range = document.createRange()
        range.selectNodeContents(one)
        return [...range.getClientRects()].filter((rect) => rect.width > 1 && rect.height > 1)
      })
      const cuts = rects.map((rect) => cutOf(node, rect))
      if (rects.length > 0 && !cuts.includes(null)) {
        const colour = colourOf(svg ? style.fill : style.color)
        const under = behind(node)
        const solid = colour[3] * opacityOf(node)
        // An SVG drawn smaller than its own units draws its words smaller too.
        const scale = svg ? (node.getScreenCTM()?.a ?? 1) : 1
        texts.push({
          at: nameOf(node),
          words: said(node),
          size: Number.parseFloat(style.fontSize) * scale,
          weight: Number(style.fontWeight),
          italic: style.fontStyle === 'italic',
          family: style.fontFamily,
          upper: style.textTransform === 'uppercase',
          spacing: Number.parseFloat(style.letterSpacing) || 0,
          heading: Number(/^H([1-6])$/.exec(node.closest('h1,h2,h3,h4,h5,h6')?.tagName)?.[1] ?? 0),
          colour: under === null ? colour.slice(0, 3) : over([...colour.slice(0, 3), solid], under),
          // What is behind a picture's own words is the picture.
          behind: svg ? null : under,
          cut: Math.max(...cuts),
          code,
          svg,
        })
        if (!svg && !floats(node)) for (const rect of rects) lines.push({ node, rect })
      }
    }
    if (svg || boxes.length >= MOST) continue
    const side = (name) => ({
      width:
        style[`border${name}Style`] === 'none' ? 0 : Number.parseFloat(style[`border${name}Width`]),
      colour: colourOf(style[`border${name}Color`]),
    })
    const shadows = (text) => (text === 'none' ? [] : text.split(/,(?![^(]*\))/))
    const shadow = (text) =>
      shadows(text).map((one) => {
        const colour = /(?:rgb|color|oklch|oklab|lab|lch|hsl)a?\([^)]*\)|#[0-9a-f]+/i.exec(one)?.[0]
        const sizes = one.replace(colour ?? '', '').match(/-?[\d.]+px/g) ?? []
        return {
          colour: colourOf(colour ?? 'transparent'),
          inset: one.includes('inset'),
          sizes: sizes.map(Number.parseFloat),
        }
      })
    const rect = node.getBoundingClientRect()
    const fill = colourOf(style.backgroundColor)
    const box = {
      at: nameOf(node),
      words: said(node),
      glass: `${style.backdropFilter ?? ''}`.includes('blur') && fill[3] < 1,
      clipText:
        `${style.webkitBackgroundClip} ${style.backgroundClip}`.includes('text') &&
        style.backgroundImage.includes('gradient'),
      shadows: shadow(style.boxShadow),
      textShadows: own.length > 0 ? shadow(style.textShadow) : [],
      left: side('Left'),
      right: side('Right'),
      top: side('Top'),
      bottom: side('Bottom'),
      fill,
      radius: Number.parseFloat(style.borderTopRightRadius) || 0,
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      code,
    }
    if (
      box.glass ||
      box.clipText ||
      box.shadows.length > 0 ||
      box.textShadows.length > 0 ||
      box.left.width > 0 ||
      box.right.width > 0 ||
      box.top.width > 0 ||
      box.bottom.width > 0 ||
      fill[3] > 0
    )
      boxes.push(box)
  }

  // Two lines of words in one place, each to be seen: found from top to bottom.
  const overlaps = []
  lines.sort((a, b) => a.rect.top - b.rect.top)
  const seen = new Set()
  /** Whether nothing solid is between the two where they meet. */
  const bothShow = (one, other, x, y) => {
    one.scrollIntoView({ block: 'center', inline: 'nearest' })
    const moved = one.getBoundingClientRect()
    const stack = document.elementsFromPoint(x + moved.left, y + moved.top)
    const first = stack.findIndex((node) => node === one || node === other)
    const last = stack.findLastIndex((node) => node === one || node === other)
    if (first < 0 || first === last) return false
    return !stack.slice(first, last).some((node) => {
      const style = getComputedStyle(node)
      return colourOf(style.backgroundColor)[3] === 1 || style.backgroundImage !== 'none'
    })
  }
  for (let at = 0; at < lines.length && overlaps.length < 20; at++) {
    const one = lines[at]
    for (let next = at + 1; next < lines.length; next++) {
      const other = lines[next]
      if (other.rect.top > one.rect.bottom) break
      if (one.node === other.node || one.node.contains(other.node) || other.node.contains(one.node))
        continue
      const left = Math.max(one.rect.left, other.rect.left)
      const right = Math.min(one.rect.right, other.rect.right)
      const top = Math.max(one.rect.top, other.rect.top)
      const bottom = Math.min(one.rect.bottom, other.rect.bottom)
      const least = Math.min(one.rect.height, other.rect.height)
      if (right - left < 4 || bottom - top < least * 0.4) continue
      const key = `${said(one.node)}|${said(other.node)}`
      if (seen.has(key)) continue
      seen.add(key)
      const home = { x: scrollX, y: scrollY }
      // Where they meet, from the corner of the first: it is scrolled to before it is looked at.
      const box = one.node.getBoundingClientRect()
      const dx = (left + right) / 2 - box.left
      const dy = (top + bottom) / 2 - box.top
      const shows = bothShow(one.node, other.node, dx, dy)
      scrollTo(home.x, home.y)
      if (shows) overlaps.push({ one: said(one.node), other: said(other.node) })
    }
  }

  // A small label just above a heading, by how the two are drawn.
  const headings = [...root.querySelectorAll('h1,h2,h3')]
    .filter((node) => node.checkVisibility())
    .map((node) => {
      const before = node.previousElementSibling
      if (!before?.checkVisibility() || before.matches('h1,h2,h3,h4,h5,h6'))
        return { words: said(node), label: null }
      const style = getComputedStyle(before)
      const words = said(before)
      const inner = before.querySelector('*') ? getComputedStyle(before.querySelector('*')) : style
      return {
        words: said(node),
        label:
          words === '' || words.length > 40 || before.getBoundingClientRect().height > 48
            ? null
            : {
                words,
                size: Number.parseFloat(style.fontSize),
                of: Number.parseFloat(getComputedStyle(node).fontSize),
                upper: [style, inner].some((one) => one.textTransform === 'uppercase'),
                spacing: Math.max(
                  ...[style, inner].map((one) => Number.parseFloat(one.letterSpacing) || 0),
                ),
              },
      }
    })

  return {
    width: innerWidth,
    pageWidth: document.scrollingElement.scrollWidth,
    paper: behind(root),
    texts,
    boxes,
    overlaps,
    headings,
  }
}
