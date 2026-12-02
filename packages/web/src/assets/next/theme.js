// Dark, light, or as the system says. One word kept on this device, under one
// key: a colour, and nothing about anybody's work (`assets.test.ts` holds it).

const THEME_KEY = 'tade.next.theme'

/** The three choices, in the order the press goes through them. */
export const THEMES = ['system', 'dark', 'light']

/** What was chosen here; `system` where nothing was, or the browser keeps nothing. */
export function themeKept() {
  try {
    const kept = globalThis.localStorage?.getItem(THEME_KEY)
    return THEMES.includes(kept) ? kept : 'system'
  } catch {
    // A browser that keeps nothing (a private window) follows the system.
    return 'system'
  }
}

/** Whether a choice draws dark, where the system says `systemDark`. */
export const isDark = (theme, systemDark) => theme === 'dark' || (theme === 'system' && systemDark)

/** The choice after this one. */
export const nextTheme = (theme) => THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]

/** Draw a choice, now. */
export function themeOn(theme, root = document.documentElement) {
  const system = globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches === true
  const dark = isDark(theme, system)
  root.setAttribute('data-theme', dark ? 'dark' : 'light')
  for (const one of document.querySelectorAll('meta[name="theme-color"]')) {
    one.setAttribute('content', dark ? '#1c1c1c' : '#ffffff')
  }
}

/** Keep a choice and draw it. */
export function keepTheme(theme) {
  try {
    globalThis.localStorage?.setItem(THEME_KEY, theme)
  } catch {
    // Not kept: it holds until this page closes.
  }
  themeOn(theme)
}

/** Follow the system as it changes, where that is the choice. */
export function followSystem() {
  globalThis
    .matchMedia?.('(prefers-color-scheme: dark)')
    .addEventListener('change', () => themeOn(themeKept()))
}
