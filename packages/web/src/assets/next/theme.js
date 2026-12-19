// Light, dark, or what the system says: chosen in Settings and kept on this
// device under one key — a word, and nothing about anybody's work
// (`assets.test.ts` holds it). The page follows the system until somebody
// chooses (`desk.css`'s `light-dark()` under `color-scheme: light dark`), and
// a choice is `data-theme` on `<html>`, which narrows `color-scheme` to it.
//
// Each device its own: a phone in the sun may want light while the laptop beside
// it stays dark, so it is never a setting of the machine's.

const THEME_KEY = 'tade.next.theme'

/** The choices, in the order Settings offers them, each with its word. */
export const THEMES = [
  { value: 'system', word: 'System' },
  { value: 'light', word: 'Light' },
  { value: 'dark', word: 'Dark' },
]

/** A kept value as a choice: anything else is the system's. */
export const themeIn = (kept) => (THEMES.some((one) => one.value === kept) ? kept : 'system')

/** What this device chose; `system` where it chose nothing, or the browser keeps nothing. */
export function themeKept() {
  try {
    return themeIn(globalThis.localStorage?.getItem(THEME_KEY))
  } catch {
    return 'system'
  }
}

/** Draw the page in a choice: `system` takes `data-theme` away, so the system's answer holds. */
export function themeOn(root, theme) {
  const chosen = themeIn(theme)
  if (chosen === 'system') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', chosen)
  // The browser's own bar takes the page's ground: each of the page's two bars
  // (`index.html`, one per system answer) says the chosen one, or its own.
  for (const bar of root.ownerDocument?.querySelectorAll?.('meta[name="theme-color"]') ?? []) {
    const own = /light/.test(bar.getAttribute('media') ?? '') ? LIGHT_GROUND : DARK_GROUND
    const ground = chosen === 'light' ? LIGHT_GROUND : chosen === 'dark' ? DARK_GROUND : own
    if (bar.getAttribute('content') !== ground) bar.setAttribute('content', ground)
  }
  return chosen
}

/** The two grounds, as `desk.css`'s `--bg` has them, for the browser's own bar. */
export const LIGHT_GROUND = '#fafafb'
export const DARK_GROUND = '#16171a'

/** Keep a choice on this device and draw it. Where the browser will not keep it, it holds for this page. */
export function keepTheme(root, theme) {
  const chosen = themeOn(root, theme)
  try {
    globalThis.localStorage?.setItem(THEME_KEY, chosen)
  } catch {
    // Not kept: the page is drawn in it until it closes.
  }
  return chosen
}
