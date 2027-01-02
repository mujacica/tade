import { cpSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  assetFor,
  assetsDir,
  etagOf,
  folderIn,
  matchesEtag,
  readAssets,
  typeOf,
  VENDORED,
  WORKER_FILE,
} from '../src/assets.ts'
import { CSP } from '../src/headers.ts'
import { importsIn } from './imports.ts'

// The rules about what may be in `src/assets/`, each one a bug that would
// otherwise appear only on somebody else's machine or only in a browser.

const DIR = assetsDir()

function files(dir = DIR, prefix = ''): string[] {
  const out: string[] = []
  for (const entry of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const at = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    if (entry.isDirectory()) out.push(...files(dir, at))
    else out.push(at)
  }
  return out
}

const ALL = files()
const TEXT = ALL.filter((name) => /\.(html|css|js|json|webmanifest|svg)$/.test(name))

/** The documents: the Desk, and pairing. */
const PAGES = ['next/index.html', 'next/pair.html']

/** The files that keep something on a device, and the one key each keeps it under. */
const KEEPERS = new Map([
  ['next/sizes.js', 'SIZES_KEY'],
  ['next/restart-hidden.js', 'RESTART_HIDDEN_KEY'],
  ['next/copy-hidden.js', 'COPY_HIDDEN_KEY'],
  ['next/theme.js', 'THEME_KEY'],
  ['next/agent-lifecycle.js', 'DONE_FILTER'],
  ['next/agents-at.js', 'AGENTS_AT_KEY'],
  ['next/machine-at.js', 'MACHINE_AT_KEY'],
  ['next/side-folds.js', 'FOLDS_KEY'],
  ['next/threads.js', 'THREADS_KEY'],
  ['next/team-kept.js', 'TEAM_KEY'],
  ['unsent.js', 'UNSENT_KEY'],
  ['next/unsent.js', 'UNSENT_KEY'],
])

describe('what may be in the folder', () => {
  it('has the shell, the tokens and the entry in it', () => {
    for (const page of PAGES) expect(ALL).toContain(page)
    expect(ALL).toContain('next/boot.js')
    // The worker, the manifest and the icons: generated beside each other by
    // `node packages/web/scripts/icons.ts`, and all four checked by the rules
    // below like any other file here.
    expect(ALL).toContain(WORKER_FILE)
    expect(ALL).toContain('tade.webmanifest')
    expect(ALL).toContain('icon-180.png')
    expect(ALL).toContain('next/frame.css')
    expect(ALL).toContain('next/desk.css')
  })

  it('keeps every module small enough to be read rather than trusted', () => {
    // The whole away view is here and it is still meant to be read in an
    // afternoon. A file over this is a file that has stopped being one thing.
    // A warning, never a failure (Amir, 2026-12-30: "Keep all, but make the
    // agent-made ones warnings that never fail CI"): it still measures and says
    // which file, so whoever touches it next splits it.
    for (const name of TEXT) {
      const lines = readFileSync(join(DIR, name), 'utf8').split('\n').length
      if (lines >= 950)
        console.warn(`warning: ${name} is ${lines} lines, over the 950-line cap: split it`)
    }
  })

  it('has no .ts file, ever', () => {
    // `stage.ts` renames `.ts` to `.js` when it builds the published tarball,
    // so a `.ts` asset is served under one name here and another after
    // publishing — a bug that appears only on somebody else's machine.
    expect(ALL.filter((name) => name.endsWith('.ts'))).toEqual([])
  })

  it('has no file of a kind that would be served as something it is not', () => {
    for (const name of ALL) expect(typeOf(name), name).not.toBeNull()
  })

  it('has no third-party file in it', () => {
    // `pnpm notices` is generated from the lockfile and cannot see a committed
    // `.js`, so a vendored library would make the notices file quietly untrue.
    for (const name of TEXT) {
      const text = readFileSync(join(DIR, name), 'utf8')
      for (const smell of ['Copyright (c)', 'Licensed under the', '@license', 'sourceMappingURL'])
        expect(text, `${name} contains ${smell}`).not.toContain(smell)
    }
  })

  it('has no file so large that it must have got in by accident', () => {
    for (const name of ALL) expect(statSync(join(DIR, name)).size, name).toBeLessThan(1024 * 1024)
  })
})

describe('what the client may never do', () => {
  it('never touches innerHTML, outerHTML or insertAdjacentHTML', () => {
    // The page renders text a person typed, text an agent wrote and — later —
    // text from a forge. Every value reaches the DOM through `textContent` or
    // `setAttribute`, and this is the line that holds it, because the content
    // policy has no `unsafe-inline` to fall back on.
    for (const name of TEXT) {
      const text = readFileSync(join(DIR, name), 'utf8')
      // Reached, not mentioned: `.innerHTML` or `['innerHTML']`, never the
      // word. The files themselves name it in the comment that forbids it,
      // and a test that failed on its own explanation is one somebody deletes.
      for (const banned of [
        'innerHTML',
        'outerHTML',
        'insertAdjacentHTML',
        'write',
        'writeln',
        'eval',
        'Function',
      ]) {
        // The whole name, so `navigator.clipboard.writeText` — copying a
        // branch's name — is not `document.write`; nor is `clipboard.write`,
        // which Share copies a link with while it is still being made (`make.js`).
        expect(text, `${name} reaches .${banned}`).not.toMatch(
          new RegExp(`(?<!clipboard)\\.${banned}\\b`),
        )
        for (const reached of [`['${banned}']`, `["${banned}"]`])
          expect(text, `${name} reaches ${reached}`).not.toContain(reached)
      }
      expect(text, `${name} calls eval`).not.toMatch(/\beval\s*\(/)
      expect(text, `${name} builds a function`).not.toMatch(/\bnew Function\b/)
    }
  })

  it('has no inline script and no inline style, which the policy forbids anyway', () => {
    for (const page of PAGES) {
      const html = readFileSync(join(DIR, page), 'utf8')
      // A `<script>` with a body, as against one with a `src`.
      expect(/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/.test(html), page).toBe(false)
      expect(/\sstyle\s*=/.test(html), page).toBe(false)
      expect(/<style[\s>]/.test(html), page).toBe(false)
      expect(/\son[a-z]+\s*=/.test(html), page).toBe(false)
    }
    // And the policy that would have refused them, so the two cannot drift.
    expect(CSP).not.toContain('unsafe-inline')
  })

  it('reaches nothing off this machine', () => {
    for (const name of TEXT) {
      const text = readFileSync(join(DIR, name), 'utf8')
      for (const off of ['http://', 'https://', '//cdn', 'fonts.googleapis'])
        expect(text, `${name} reaches ${off}`).not.toContain(off)
    }
  })

  it('every src and href resolves to a file that is here', () => {
    for (const page of PAGES) {
      const html = readFileSync(join(DIR, page), 'utf8')
      const referenced = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((one) => one[1] ?? '')
      expect(referenced.length, page).toBeGreaterThan(1)
      for (const url of referenced) {
        expect(url, url).toMatch(/^\/assets\//)
        expect(ALL, url).toContain(url.slice('/assets/'.length))
      }
    }
  })

  it('every import between the modules resolves to a file that is here', () => {
    // The HTML's `src` is checked above, but a module the page pulls in
    // through another module is not in the HTML at all — and a relative
    // import that does not resolve is a page with no script, in a browser,
    // with the policy refusing to tell anybody why.
    for (const name of TEXT.filter((one) => one.endsWith('.js'))) {
      const text = readFileSync(join(DIR, name), 'utf8')
      for (const spec of importsIn(text)) {
        // A bare specifier has no importmap behind it and would be a network
        // request the policy refuses: relative, always.
        expect(spec, `${name} imports ${spec}`).toMatch(/^\.\.?\//)
        expect(spec, `${name} imports ${spec}`).toMatch(/\.js$/)
        // Resolved against the importing file's own folder, as a browser
        // resolves it: `../dom.js` from `pages/checks.js` is `dom.js`.
        const resolved = posix.join(posix.dirname(name), spec)
        expect(resolved, `${name} imports ${spec}`).not.toMatch(/^\.\./)
        expect(ALL, `${name} imports ${spec}`).toContain(resolved)
      }
    }
  })

  it('reads every way an import is written, and never a string that says from', () => {
    for (const written of [
      "import { a } from './x.js'",
      'import { a } from "./x.js"',
      "import a from './x.js'",
      "import a, { b as c } from './x.js'",
      "import * as a from './x.js'",
      "import{a}from'./x.js'",
      "import './x.js'",
      "import'./x.js'",
      "import {\n  a,\n  b, // what b is\n} from './x.js'",
      "import { 'a-b' as c } from './x.js'",
      "import /* why */ a from './x.js'",
      "import { from } from './x.js'",
      "export { a } from './x.js'",
      "export * from './x.js'",
      "export * as a from './x.js'",
      "const a = 1; import './x.js'",
      "const a = await import('./x.js')",
      "const a = () => import( './x.js' )",
    ]) {
      expect(importsIn(written), written).toEqual(['./x.js'])
    }
    for (const said of [
      "    row.linked?.way === 'from'\n      ? `${row.machine} links here`\n      : 'no'",
      "export const WAYS = ['to', 'from']",
      "export const way = 'from'\nexport const other = './x.js'",
      "const said = 'taken from' + './x.js'",
      'const said = "it came from \'./x.js\'"',
      "const important = 'x'",
      "Array.from('abc')",
      "export function from() {\n  return 'x'\n}",
      "const from = 'x'",
      "// the words come from './x.js'",
    ]) {
      expect(importsIn(said), said).toEqual([])
    }
    // One after the other, each found once.
    expect(
      importsIn("import a from './a.js'\nimport './b.js'\nexport { c } from './c.js'"),
    ).toEqual(['./a.js', './b.js', './c.js'])
  })

  it('names the credential nowhere, because the page never reads it', () => {
    // An `HttpOnly` cookie is not readable by script, so a client that names
    // it is a client that thinks it can read one.
    for (const name of TEXT) {
      const text = readFileSync(join(DIR, name), 'utf8')
      expect(text, name).not.toContain('document.cookie')
      expect(text, name).not.toContain('sessionStorage')
      // **Twelve things are kept in `localStorage`.** How wide or tall each pane
      // was dragged, where the orchestrator's is docked and whether ⌘J folded it (`next/sizes.js`),
      // each Threads channel's sort, whether ⌘. put its sidebar away and what was open there last
      // (`next/threads.js`), how long a finished agent stays beside a conversation and when each
      // was first seen finished (`next/team-kept.js`), which version of Tade the restart bar was put
      // away for (`next/restart-hidden.js`), why no copy of the page was kept when
      // its bar was put away (`next/copy-hidden.js`), light, dark or the system's as
      // this device chose it (`next/theme.js`), the Agents list's Hide finished
      // switch (`next/agent-lifecycle.js`), where the agents were last left, as
      // addresses of this page (`next/agents-at.js`), where each machine on the rail was
      // last left, so choosing it again lands there (`next/machine-at.js`), which sections of a
      // project's side are open (`next/side-folds.js`), whether the desk rail's
      // orchestrators are folded (`next/rail.js`), and **the person's own words**, on
      // their yes: what they typed to Tade or an agent on the Desk and have not sent
      // (`next/unsent.js`, deleted by `unsent.js`; `desk-unsent.test.ts`,
      // `UNSENT_IS_KEPT`). Another file
      // reaching for it is another thing on a device's disk that nobody listed.
      if (!KEEPERS.has(name)) expect(text, name).not.toContain('localStorage')
    }
  })

  it('keeps nothing in localStorage but the Desk’s pane sizes and its unsent words, each under one key', () => {
    for (const [name, named] of KEEPERS) {
      const text = readFileSync(join(DIR, name), 'utf8')
      // The `)?` allows the parenthesised form `(storage ?? globalThis.localStorage)?.getItem(…)`.
      const uses = [...text.matchAll(/localStorage\)?\?\.(\w+)\(([^)]*)\)/g)].map((one) => [
        one[1],
        (one[2] ?? '').split(',')[0]?.trim(),
      ])
      expect(uses.length, name).toBeGreaterThan(0)
      for (const [verb, key] of uses) {
        expect(['getItem', 'setItem', 'removeItem'], String(verb)).toContain(verb)
        expect(key, `${name} ${String(verb)}`).toBe(named)
      }
    }
  })

  it('takes the ticket out of the address bar as it reads it', () => {
    const boot = readFileSync(join(DIR, 'next/pair.js'), 'utf8')
    expect(boot).toContain('location.hash')
    expect(boot).toContain('history.replaceState')
    // And never puts it in a query string, which is where it would reach an
    // access log, a `Referer` and the browser's history.
    expect(boot).not.toMatch(/[?&]t=/)
  })
})

describe('reading them into a map', () => {
  it('reads every file with its type and a strong etag', async () => {
    const assets = await readAssets()
    // The folder's own, and the PDF reader served beside them.
    expect(assets.size).toBe(ALL.length + Object.keys(VENDORED).length)
    const shell = assets.get('next/index.html')
    expect(shell?.type).toBe('text/html; charset=utf-8')
    expect(shell?.etag).toMatch(/^"[\w-]{27}"$/)
    expect(shell?.etag).toBe(etagOf(readFileSync(join(DIR, 'next/index.html'))))
  })

  it('is no files at all for a folder that is not there', async () => {
    expect((await readAssets('/nowhere-at-all')).size).toBe(0)
  })

  it('finds them under a path with a space in it, which a URL would encode', async () => {
    // The bug this is for: `new URL(...).pathname` percent-encodes, so
    // installed anywhere with a space in the path — `~/Library/Application
    // Support/…`, a Windows `Program Files`, a person whose account is two
    // words — the folder handed to `readdir` was `…Application%20Support…`,
    // which is not there. `walk` answers a folder it cannot read with no
    // files, so the map came back empty, every page and every asset was a
    // `404`, and nothing anywhere said why. Real directories on both sides,
    // because the whole failure was between a URL and the filesystem.
    const lib = mkdtempSync(join(tmpdir(), 'tade assets '))
    cpSync(DIR, join(lib, 'assets'), { recursive: true })
    // Through the URL, the way the module reaches its own folder: a path
    // handed straight to `readAssets` never crosses the seam that was broken.
    const assets = await readAssets(folderIn(pathToFileURL(join(lib, 'assets.js')).href))
    expect(assets.size).toBe(ALL.length)
    expect(assets.get('next/index.html')?.bytes.length).toBeGreaterThan(0)
  })

  it('turns a module URL into a path and never into a URL’s pathname', () => {
    // The conversion on its own, against a URL this machine does not have, so
    // the rule holds on a laptop whose own checkout has no space in it — which
    // is every machine this has ever been run on, and is why it shipped.
    expect(folderIn('file:///Users/two%20words/lib/x/assets.js')).toBe(
      '/Users/two words/lib/x/assets/',
    )
    expect(folderIn('file:///plain/lib/assets.js')).toBe('/plain/lib/assets/')
    expect(assetsDir()).not.toContain('%')
  })

  it('serves the Desk at its path and the one it had before, and pairing at its own', async () => {
    const assets = await readAssets()
    expect(assetFor('/', assets)?.path).toBe('next/index.html')
    expect(assetFor('/next', assets)?.path).toBe('next/index.html')
    expect(assetFor('/pair', assets)?.path).toBe('next/pair.html')
    // Everything picked is in the query, so there is no path below it to serve.
    for (const path of ['/next/', '/next/tade', '/next/index.html'])
      expect(assetFor(path, assets), path).toBeNull()
  })

  it('serves the worker’s source as no file at all', async () => {
    // It is read with everything else — one `readdir`, one set of etags, and
    // the shell's version is a hash over them — and it is answered at `/sw.js`
    // with that version in front of it. Served here as well, it would be a
    // second URL for the same script: scope `/assets/`, so it could never
    // control the page, and no prelude, so it would cache nothing while
    // looking exactly like the real thing.
    const assets = await readAssets()
    expect(assets.has(WORKER_FILE)).toBe(true)
    expect(assetFor(`/assets/${WORKER_FILE}`, assets)).toBeNull()
  })

  it('serves nothing for a path that is not in the map', async () => {
    const assets = await readAssets()
    // A lookup, not a join: a traversal reaches a `Map.get` that answers
    // nothing rather than a filesystem call that has to refuse it.
    for (const path of [
      '/assets/../../config.yaml',
      '/assets/../index.html',
      '/assets/',
      '/assets/nothing.js',
      '/config.yaml',
      '/api/snapshot',
    ])
      expect(assetFor(path, assets), path).toBeNull()
  })

  it('tells a browser that already has the file, including the list form', () => {
    const etag = '"abc"'
    expect(matchesEtag(etag, etag)).toBe(true)
    expect(matchesEtag(`W/${etag}`, etag)).toBe(true)
    expect(matchesEtag(`"other", ${etag}`, etag)).toBe(true)
    expect(matchesEtag('*', etag)).toBe(true)
    expect(matchesEtag('"other"', etag)).toBe(false)
    expect(matchesEtag(null, etag)).toBe(false)
  })
})
