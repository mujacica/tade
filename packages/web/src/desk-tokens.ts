// Away's tokens, for another page to draw with: Tade Server's desk links them
// (`/desk/tokens.css`, `packages/server/src/desk.ts`) and the pictures of it
// draw with the same text (`scripts/still-css.ts`), so the two pages share one
// palette by reading one file rather than by a copy a test holds equal.
//
// What is taken from the away view's `next/desk.css` is its fonts and its
// `:root` rules — the tokens, and the theme a device chose (`data-theme`) —
// and nothing else: its resets and components are the away view's, and the
// desk's own rules are written for its own markup.

/** Where the fonts are, for a page that serves them somewhere else than beside the sheet. */
export interface TokensAt {
  /** Prefix for each `url(fonts/<name>)`, the away view's own place by default. */
  fonts?: string
}

/** The `@font-face` and `:root` rules of a stylesheet, in its order, and nothing else. */
export function deskTokens(css: string, at: TokensAt = {}): string {
  const kept: string[] = []
  let from = 0
  while (from < css.length) {
    const open = css.indexOf('{', from)
    if (open < 0) break
    let depth = 0
    let end = open
    for (; end < css.length; end++) {
      if (css[end] === '{') depth++
      else if (css[end] === '}' && --depth === 0) break
    }
    const rule = css.slice(from, end + 1)
    const head = rule
      .slice(0, open - from)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .trim()
    if (head === '@font-face' || head.startsWith(':root'))
      kept.push(`${head} ${rule.slice(open - from)}`)
    from = end + 1
  }
  const fonts = at.fonts
  const text = kept.join('\n')
  return `${fonts === undefined ? text : text.replace(/url\(fonts\//g, `url(${fonts}`)}\n`
}
