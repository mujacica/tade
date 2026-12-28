// Which of a task's changed files are a UI: the one decision that says whether
// the done-gate looks at a finished task at all.
//
// Decided from the diff, by path, and nothing cleverer: a file is UI when its
// path matches one of the patterns and none of the leave-outs. A model asked
// "is this a UI change" would be a second judgement at the door of the first,
// and one that costs a call on every task that finishes. The defaults are what
// a web project's routes, components and styles are called, and Tade's own
// Away view (`packages/web/src/assets`, `packages/server/src/desk`), and a
// phone app's: Swift, Kotlin and Interface Builder files, because on 27 Dec all
// 24 of tade-mobile's finished tasks were skipped as "not ui" while the app
// they changed could not connect. A project says its own with
// `extensions.done-gate.ui`.
//
// Pure: paths in, paths out.

/** What a UI file is called, unless the settings say otherwise. */
export const UI_PATTERNS: readonly string[] = [
  '**/*.{tsx,jsx,vue,svelte,astro,html,css,scss,sass,less}',
  '**/{routes,components,pages,layouts,views,screens}/**/*.{ts,js,mjs}',
  '**/app/**/{page,layout}.{ts,js}',
  // A phone app: SwiftUI and UIKit, Jetpack Compose and Android views, and Interface Builder.
  '**/*.{swift,kt,xib,storyboard}',
  // Tade's own Away view and the Server's desk: plain JavaScript in the page.
  'packages/web/src/assets/**',
  'packages/server/src/desk/**',
]

/** What is never a UI, whatever it is called: tests, scripts, generated pictures, documents. */
export const NOT_UI: readonly string[] = [
  '**/{test,tests,__tests__,e2e,fixtures,scripts}/**',
  '**/*.{test,spec,stories}.*',
  // Xcode's test targets (`App/Tests`, `TadeKitTests`) and Android's instrumented tests.
  '**/{Tests,UITests,*Tests,androidTest}/**',
  '**/*{Tests,Test}.{swift,kt}',
  '**/*.{md,svg,png,jpg,jpeg,gif,webp,json,lock,yaml,yml}',
]

/**
 * A glob as a regular expression: `**` any folders, `*` within one, `?` one
 * character, `{a,b}` either. Anchored to the whole path, which is always
 * repository-relative with forward slashes.
 */
export function globRegExp(glob: string): RegExp {
  let out = ''
  for (let at = 0; at < glob.length; at++) {
    const c = glob[at] ?? ''
    if (c === '*') {
      if (glob[at + 1] === '*') {
        // `**/` is any number of folders, none included; a bare `**` is anything.
        const slash = glob[at + 2] === '/'
        out += slash ? '(?:.*/)?' : '.*'
        at += slash ? 2 : 1
      } else out += '[^/]*'
    } else if (c === '?') out += '[^/]'
    else if (c === '{') {
      const end = glob.indexOf('}', at)
      if (end < 0) out += '\\{'
      else {
        out += `(?:${glob
          .slice(at + 1, end)
          .split(',')
          .map((one) => one.replace(/[.+^$()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*'))
          .join('|')})`
        at = end
      }
    } else out += c.replace(/[.+^$()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${out}$`)
}

/** The patterns a project's UI is read with: the setting where it says some, else the defaults. */
export function patternsOf(said: unknown): readonly string[] {
  const list = Array.isArray(said) ? said.map(String).filter((one) => one.trim() !== '') : []
  return list.length > 0 ? list : UI_PATTERNS
}

/** The changed files that are a UI, in the order given. */
export function uiFiles(
  paths: readonly string[],
  patterns: readonly string[] = UI_PATTERNS,
): string[] {
  const yes = patterns.map(globRegExp)
  const no = NOT_UI.map(globRegExp)
  return paths.filter((path) => yes.some((re) => re.test(path)) && !no.some((re) => re.test(path)))
}
