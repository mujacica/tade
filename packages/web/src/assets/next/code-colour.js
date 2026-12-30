// Code drawn in the window's colours: the machine colours it with the TUI's own highlighter and
// says, for each line it sends, where each kind of token is (`spans`: `[from, to, kind, …]`,
// `@tade/protocol`'s `spans.ts`); this lays those places over the words as spans with a class a
// kind, which `tree.css` paints in the TUI's palette, dark and light. No highlighter is loaded
// here, on the first visit or after: a line the machine did not colour is drawn plain. Its sheet
// (`code-colour.css`) is linked once, the first time anything is painted, never with the page.

/** The kinds a span may be, by index: `SPAN_KINDS`, said again (held equal by `app/test/spans.test.ts`). */
export const SPAN_KINDS = [
  'keyword',
  'built_in',
  'type',
  'literal',
  'number',
  'string',
  'regexp',
  'subst',
  'symbol',
  'class',
  'function',
  'title',
  'params',
  'comment',
  'doctag',
  'meta',
  'section',
  'tag',
  'name',
  'attr',
  'attribute',
  'variable',
  'template-variable',
  'template-tag',
  'bullet',
  'code',
  'emphasis',
  'strong',
  'link',
  'quote',
  'selector',
  'selector-tag',
  'selector-id',
  'selector-class',
  'selector-attr',
  'selector-pseudo',
  'property',
  'addition',
  'deletion',
]

/**
 * `words` in `node`, coloured by `spans` where there are any: text where nothing covers it, a
 * `<span class="tk tk-<kind>">` where something does. A span past the words' end, or out of
 * order, is dropped rather than drawn wrong; a kind this page does not know is plain.
 */
export function paintCode(node, words, spans) {
  styled()
  node.replaceChildren()
  if (!Array.isArray(spans) || spans.length < 3) {
    node.textContent = words
    return node
  }
  let at = 0
  for (let n = 0; n + 2 < spans.length; n += 3) {
    const from = spans[n]
    const to = Math.min(spans[n + 1], words.length)
    const kind = SPAN_KINDS[spans[n + 2]]
    if (!(from >= at) || !(to > from)) continue
    if (from > at) node.append(words.slice(at, from))
    const one = document.createElement('span')
    one.className = kind === undefined ? 'tk' : `tk tk-${kind}`
    one.textContent = words.slice(from, to)
    node.append(one)
    at = to
  }
  if (at < words.length) node.append(words.slice(at))
  return node
}

/**
 * Which of what was read still has its colours, after somebody typed: the lines the same from
 * the top and from the end keep theirs, and the lines between, which changed, are plain until
 * the file is read again — there is no highlighter here to colour them, and a guess would be
 * wrong where a comment opened or closed. `was` and `now` are lines; `spans` is `was`'s.
 */
export function spansKept(was, now, spans) {
  if (!Array.isArray(spans)) return now.map(() => null)
  const out = now.map(() => null)
  let top = 0
  while (top < was.length && top < now.length && was[top] === now[top]) {
    out[top] = spans[top] ?? null
    top += 1
  }
  let end = 0
  while (
    end < was.length - top &&
    end < now.length - top &&
    was[was.length - 1 - end] === now[now.length - 1 - end]
  ) {
    out[now.length - 1 - end] = spans[was.length - 1 - end] ?? null
    end += 1
  }
  return out
}

/** Its sheet, linked once. */
function styled() {
  if (globalThis.document?.querySelector?.('.code-colour-sheet') !== null) return
  const link = document.createElement('link')
  link.setAttribute('class', 'code-colour-sheet')
  link.setAttribute('rel', 'stylesheet')
  link.setAttribute('href', '/assets/next/code-colour.css')
  document.head.append(link)
}
