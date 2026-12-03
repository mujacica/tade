import { dirname, join } from 'node:path'
import { brotliCompressSync, constants } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { type Asset, etagOf, readAssets, WORKER_FILE } from '../src/assets.ts'
import { encodingFor } from '../src/files.ts'
import {
  CACHE_PREFIX,
  cacheName,
  keepingOf,
  MANIFEST_FILE,
  OFF_VERSION,
  ofTheDesk,
  ofTheFullView,
  preludeOf,
  servedWorker,
  shellOf,
  VIEW_CACHE,
  workerBytes,
} from '../src/installable.ts'
import { importsIn } from './imports.ts'

// The version a shell is cached under, and what the worker is handed.
//
// The failure this file is against has one shape and several spellings: **the
// bytes on a phone and the version naming them stop agreeing.** A constant
// somebody forgot to bump, a file added to the folder and not to the list, a
// version computed from something that is not the bytes. Each of them is right
// on the machine that wrote it and wrong in the published tarball, and the
// symptom is a page a week out of date with nothing anywhere saying why.
//
// So every test here is some form of *the version moves when and only when the
// shell does*.

function asset(body: string): Asset {
  const bytes = Buffer.from(body, 'utf8')
  return { path: 'x', bytes, type: 'text/plain', etag: etagOf(bytes) }
}

function folder(files: Record<string, string>): Map<string, Asset> {
  return new Map(
    Object.entries(files).map(([name, body]) => [name, { ...asset(body), path: name }]),
  )
}

const ON = { serving: true }
const SHELL = folder({ 'index.html': '<html>', 'boot.js': 'go()', 'away.css': 'body{}' })

describe('the version is the shell’s own bytes', () => {
  it('is the same for the same files, twice', () => {
    expect(shellOf(SHELL, ON).version).toBe(
      shellOf(
        folder(
          Object.fromEntries([...SHELL].map(([name, one]) => [name, one.bytes.toString('utf8')])),
        ),
        ON,
      ).version,
    )
  })

  it('moves when a file’s contents move', () => {
    const changed = folder({ 'index.html': '<html>', 'boot.js': 'go2()', 'away.css': 'body{}' })
    expect(shellOf(changed, ON).version).not.toBe(shellOf(SHELL, ON).version)
  })

  it('moves when a file arrives or leaves, which a hash of contents alone would miss', () => {
    // The name is in the hash as well as the bytes. Without it, renaming a
    // module — or adding one whose contents happen to match another's — would
    // leave a phone precaching a list it no longer has.
    const more = folder({
      'index.html': '<html>',
      'boot.js': 'go()',
      'away.css': 'body{}',
      'rows.js': 'rows()',
    })
    const renamed = folder({ 'index.html': '<html>', 'start.js': 'go()', 'away.css': 'body{}' })
    expect(shellOf(more, ON).version).not.toBe(shellOf(SHELL, ON).version)
    expect(shellOf(renamed, ON).version).not.toBe(shellOf(SHELL, ON).version)
  })

  it('does not move because the files were read in another order', () => {
    const backwards = new Map([...SHELL].reverse())
    expect(shellOf(backwards, ON).version).toBe(shellOf(SHELL, ON).version)
  })
})

describe('what the worker is told to cache', () => {
  it('is the document at `/` and every file under `/assets/`', () => {
    expect(shellOf(SHELL, ON).files).toEqual(['/', '/assets/away.css', '/assets/boot.js'])
  })

  it('never contains a route of the machine’s, because it is a folder', () => {
    const { files } = shellOf(SHELL, ON)
    for (const path of files) expect(path === '/' || path.startsWith('/assets/')).toBe(true)
  })

  it('leaves the worker’s own source out', () => {
    // Its bytes are the prelude plus the file, and the prelude is made from
    // this version — so a worker that precached itself would be caching a
    // version of itself. The browser already compares the script's bytes,
    // which is the job this version would be doing twice.
    const withWorker = folder({ 'index.html': '<html>', [WORKER_FILE]: 'self.SHELL' })
    expect(shellOf(withWorker, ON).files).toEqual(['/'])
  })

  it('is nothing at all, under one constant name, when it is off', () => {
    const off = shellOf(SHELL, { serving: false })
    expect(off).toEqual({
      version: OFF_VERSION,
      files: [],
      serving: false,
      cache: cacheName(OFF_VERSION),
      prefix: CACHE_PREFIX,
      view: VIEW_CACHE,
    })
  })
})

describe('the names everything of ours is kept under', () => {
  it('are all one prefix, so a clear-out is one loop', () => {
    expect(cacheName('abc').startsWith(CACHE_PREFIX)).toBe(true)
    expect(VIEW_CACHE.startsWith(CACHE_PREFIX)).toBe(true)
    expect(cacheName('abc')).not.toBe(VIEW_CACHE)
  })

  it('travel with the worker rather than being spelt in its source', () => {
    const shell = shellOf(SHELL, ON)
    expect(shell.cache).toBe(cacheName(shell.version))
    expect(shell.prefix).toBe(CACHE_PREFIX)
    expect(shell.view).toBe(VIEW_CACHE)
  })
})

describe('the prelude, and the bytes that go out', () => {
  it('is one line of JSON on a global the linter knows about', () => {
    const line = preludeOf(shellOf(SHELL, ON))
    expect(line.startsWith('self.SHELL = ')).toBe(true)
    expect(line.endsWith('\n')).toBe(true)
    expect(JSON.parse(line.slice('self.SHELL = '.length))).toEqual(shellOf(SHELL, ON))
  })

  it('leaves the source exactly as it is', () => {
    const source = Buffer.from('// the worker\n')
    const bytes = workerBytes(source, shellOf(SHELL, ON))
    expect(bytes.toString('utf8').endsWith(source.toString('utf8'))).toBe(true)
  })

  it('answers nothing where there is no worker in the folder', () => {
    expect(servedWorker(folder({ 'index.html': '<html>' }), ON)).toBeNull()
  })

  it('tags the served bytes, not the source, so a changed shell is a changed script', () => {
    // An etag over the source alone would tell a browser *unchanged* while the
    // shell it is holding is a version behind — which is the quietest possible
    // version of this whole file being wrong.
    const files = folder({ 'index.html': '<html>', [WORKER_FILE]: 'self.SHELL' })
    const on = servedWorker(files, ON)
    const off = servedWorker(files, { serving: false })
    expect(on?.etag).not.toBe(off?.etag)
    expect(on?.etag).toBe(etagOf(on?.bytes ?? Buffer.alloc(0)))
    expect(on?.type).toBe('text/plain')
  })
})

describe('what the page is told', () => {
  it('is booleans and one key, and no names at all', () => {
    // The names are spelt in the page's own files, because the two moments
    // they matter are the two where there is nothing to ask.
    expect(keepingOf({ installing: true, keepsView: false })).toEqual({
      install: true,
      keepsView: false,
      notifying: { offered: false, key: '' },
    })
  })

  it('offers notifications only with the setting on **and** a key', () => {
    // Both halves, because a page told *offered* with nothing to subscribe
    // with would draw a control whose only possible outcome is a browser
    // throwing. The key is the public one and is meant to leave the machine;
    // it is the only value in this subsystem that is.
    expect(keepingOf({ installing: true, keepsView: false, pushing: true })).toMatchObject({
      notifying: { offered: false, key: '' },
    })
    expect(keepingOf({ installing: true, keepsView: false, pushing: true }, 'BKey')).toEqual({
      install: true,
      keepsView: false,
      notifying: { offered: true, key: 'BKey' },
    })
    // And the setting off takes the key out of the answer too: a page that was
    // handed one by a listener serving no notification route would draw a
    // control with nothing behind it.
    expect(keepingOf({ installing: true, keepsView: false }, 'BKey')).toMatchObject({
      notifying: { offered: false, key: '' },
    })
  })
})

describe('the real folder', () => {
  it('precaches the manifest and the icons, and the document as `/`', async () => {
    const assets = await readAssets()
    const { files } = shellOf(assets, ON)
    expect(files[0]).toBe('/')
    expect(files).not.toContain('/assets/index.html')
    expect(files).toContain(`/assets/${MANIFEST_FILE}`)
    expect(files).toContain('/assets/icon-180.png')
    expect(files).not.toContain(`/assets/${WORKER_FILE}`)
    // Every file in the folder, the worker aside — the document counted once,
    // as `/`. The whole shell, with no second list anywhere to keep in step:
    // a file added to `assets/` is a file a phone precaches, and nobody has to
    // remember that — but for the full view's own, named by their names, which
    // only the page at `/draw/` loads (`ofTheFullView`).
    const full = [...assets.keys()].filter(ofTheFullView)
    expect(full).toEqual(
      expect.arrayContaining(['full.js', 'full.css', 'full-grid.js', 'full-cells.js']),
    )
    for (const name of full) expect(files).not.toContain(`/assets/${name}`)
    expect(files).toContain('/assets/mode.js')
    expect(files).toContain('/assets/switch.js')
    // The Desk's own files too (`/next`): a page of its own, which the overview
    // never loads and a phone that never opens it never pays for.
    const desk = [...assets.keys()].filter(ofTheDesk)
    expect(desk).toEqual(expect.arrayContaining(['next/index.html', 'next/boot.js']))
    for (const name of desk) expect(files).not.toContain(`/assets/${name}`)
    expect(files.length).toBe(assets.size - 1 - full.length - desk.length)
  })

  it('keeps the Desk light enough for a phone’s data too', async () => {
    const assets = await readAssets()
    // What comes with the page is what its entry imports, and what that does. The
    // rest is read by an `import()`, once it is needed (`later.js`).
    const textOf = (name: string) => Buffer.from(assets.get(name)?.bytes ?? '').toString('utf8')
    const CALLED = /\bimport\s*\(\s*'(\.\.?\/[\w-]+\.js)'\s*\)/g
    const at = (file: string) => join('next', file)
    const beside = (name: string, file: string) => join(dirname(name), file)
    const first = new Set<string>()
    const also = ['next/boot.js']
    for (let name = also.pop(); name !== undefined; name = also.pop()) {
      if (first.has(name)) continue
      first.add(name)
      for (const file of importsIn(textOf(name).replace(CALLED, ''))) also.push(beside(name, file))
    }
    const desk = [...assets.keys()].filter((name) => ofTheDesk(name) && name.endsWith('.js'))
    const later = new Set(desk.filter((name) => !first.has(name)))
    expect([...later].sort()).toEqual([
      'next/asked-rows.js',
      'next/plain-own.js',
      'next/plain-screen.js',
      'next/project-screen.js',
      'next/proof.js',
      'next/shell-grid.js',
      'next/shell-screen.js',
      'next/shells.js',
      'next/tree-checks.js',
      'next/tree-files.js',
      'next/tree-findings.js',
      'next/tree-line.js',
      'next/tree-reviews.js',
      'next/tree-say.js',
      'next/tree-screen.js',
    ])
    // A screen's files are asked for together: one found only inside another would
    // be one more wait, each as long as the line is slow.
    const called = new Set(
      [...textOf('next/screens.js').matchAll(CALLED)].map((found) => at(found[1] ?? '')),
    )
    for (const name of called)
      for (const file of importsIn(textOf(name).replace(CALLED, ''))) {
        const one = beside(name, file)
        expect(first.has(one) || called.has(one), `${name} waits for ${one}`).toBe(true)
      }
    let wire = 0
    let after = 0
    let type = 0
    for (const [name, one] of assets) {
      if (!ofTheDesk(name)) continue
      const bytes = brotliCompressSync(one.bytes).length
      if (name.endsWith('.woff2')) type += one.bytes.length
      else if (later.has(name)) after += bytes
      else wire += bytes
    }
    // Its own scripts and sheets, on the wire, all fetched once: the list, the Queue,
    // the Projects, the conversation with Tade, an agent's work and the documents. One
    // project, a project's work, the terminals and the plain screens were 41 KB of it
    // until they were read when they are opened.
    expect(wire).toBeLessThan(140 * 1024)
    // What is read once it is needed.
    expect(after).toBeLessThan(60 * 1024)
    // And its type, which a phone fetches once: two weights' worth of two families.
    expect(type).toBeLessThan(110 * 1024)
  })

  it('moves when the protocol the page speaks does', async () => {
    // **The old-shell-against-a-new-protocol case, and why it is not a special
    // one.** The version a page speaks is `SPEAKS`, which lives in `store.js`
    // — a file in this folder. So a protocol change *is* a shell change: the
    // version moves, the worker's bytes move with it, and the browser's own
    // update check offers the page that can read the new frames. The other
    // half is already true without any of this — a page refuses a frame whose
    // version it does not know and says so rather than guessing
    // (`test/store.test.ts`) — so the worst case is a sentence, not a wrong
    // number on a screen.
    const assets = await readAssets()
    expect(shellOf(assets, ON).files).toContain('/assets/store.js')
    const store = assets.get('store.js')
    if (store === undefined) throw new Error('no store.js in the folder')
    const later = new Map(assets)
    later.set('store.js', { ...store, etag: '"a protocol later"' })
    expect(shellOf(later, ON).version).not.toBe(shellOf(assets, ON).version)
  })

  it('is small enough to precache on a phone’s data', async () => {
    const assets = await readAssets()
    // **What a phone pays, which is the compressed bytes** (`files.ts` serves
    // brotli to whoever takes it, and every browser this page claims does).
    // The whole away view, every module, every icon: a few hundred kilobytes
    // over the wire would be a first visit somebody notices on a train, and
    // would mean the folder had grown something that does not belong in it.
    let wire = 0
    let raw = 0
    // What the shell keeps: the full view's own files are not it (`ofTheFullView`).
    for (const [name, one] of assets) {
      if (ofTheFullView(name) || ofTheDesk(name)) continue
      raw += one.bytes.length
      wire +=
        encodingFor('br', one) === null
          ? one.bytes.length
          : brotliCompressSync(one.bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } })
              .length
    }
    // 224 until the charts (`charts.js`, `charts.css`) arrived: one library
    // every page draws with instead of each drawing its own, about 15 KB on
    // the wire, and the room the pages being redrawn on it will spend. 256
    // until the overview's redesign had spent that room and the runs, project,
    // checks and workflows pages were redrawn on it at once: a redesigned page
    // is 10–20 KB on the wire where the old one was 3, so the next page is
    // this conversation again. 296 until the agent's page (13 KB more: its
    // lead, timeline and checks drawn rather than listed) and the findings
    // page were redrawn at once, which took the folder to 316. 320 until the
    // spend page (5 KB more: its plans drawn as gauges and where it went as
    // bars, rather than a table) took it to 321. 328 until the reviews page
    // (11 KB more: what holds each review drawn as a card with its checks as
    // cells, rather than a row of words) took it to 335. 340 until the inbox
    // (15 KB more: what waits on you drawn as cards grouped by what each
    // needs, its doors as a strip, and one request's act beside what
    // approving starts, rather than one flat list) took it to 350. 352 until
    // the notes (12 KB more: where each note applies and when it was said
    // drawn as a lane per place, a headline to scan with the words one press
    // away, rather than one flat list of words) took it to 362. 364 until the
    // devices (11 KB more: this device drawn as a lead with its session as a
    // gauge, every grant as a matrix of cells on and off, and what it said to
    // Tade, rather than four facts and a list of names) took it to 374. 376
    // until the settings (12 KB more: what this device may change as a lead,
    // every group a card that opens and an index at a desk, one project or
    // source at a time, a search, and each setting a line that opens onto its
    // control, rather than a hundred and fifty rows with a tag under each)
    // took it to 386. 388 until the landing desk (a page of its own beside
    // the reviews: how the desk divides, then a card per piece of work in the
    // order it is cheapest to trust, with its figures) took it to 394. 396
    // until the evaluations (a page of its own under Insight: the whole of the
    // work as tiles, then the scorecards by harness, model, persona or
    // template as ranked bars, and the judge's precision beside them) took it
    // to 399. 402 until this device's passkey (`passkey.js`: the bar, its
    // press and the bytes an authenticator takes, and the push re-sent on
    // every visit — not a page, so every page pays for it) took it to 405.
    // 408 until the landing desk's page went again, which took it to 400.
    // 403 until the conversations were drawn rather than printed (12 KB more:
    // `markdown.js`, a reader of the markdown a reply is written in that builds
    // the page's own nodes and never markup, a tool call as a row that opens
    // onto what it was handed and answered, and an agent's conversation on its
    // page) took it from 402 to 414. 418 until the conversation with Tade was
    // drawn as the window draws it (df27642f, about 421 at HEAD before the
    // next) and a call that is opened asked for its whole answer rather than
    // being sent a cut of it (about 1 KB: `answerIn` and its sentences in
    // `conversation.js`) took it to 422. 426 until a conversation could be
    // read back to its beginning on the page (about 2 KB: `earlier.js`, the
    // lines it keeps and the read as the reader scrolls up, and a suggestion's
    // press) took it to 427. 430 until the page fitted the foldable iPhone Duo
    // (about 2 KB: `room.js`, the shell fitted to the room above the keyboard,
    // the tab bar stood down the edge of a phone held sideways, and the frame
    // keeping the home indicator's band) took it to 432. 435 until the
    // Machines page (about 6 KB: three files, every machine's inventory and
    // the press that moves the keys into one file, for the person's own
    // phone) took it to 439. 442 until every refusal and problem the page can
    // show said its own cause and the steps to fix it (about 2.5 KB:
    // `trouble.js`'s cause and steps per kind, the boxes a device lacks, a Tade
    // too old for its page, the *how to fix this* list in `ui.js`, and a fix
    // per machine that is down, signed out or too old) took it to 445. 447
    // until an agent's row offered what the window's does (about 7.5 KB:
    // `agent-menu.js`, the window's own menu read and drawn as a sheet, and
    // each row's start, stop, close and long-press in `side.js`) took it to 452.
    // 455 until the restart bar offered the restart itself (about 1.8 KB:
    // `restart.js`, the press and what the machine answered, and the bar's
    // states in `shell-bars.js`) took it to 456. 458 until each machine said
    // what it is doing (about 2.7 KB: `machines.js`'s words for CPU, memory
    // and disk, and the three tiles a machine row draws them in) took it from
    // 457.8 at 14d2781d to 460.5. 462 until the agent menu kept focus in its
    // sheet across a redraw (about 0.2 KB) took it from 461.98 at 5f091a77.
    // 463 until an agent's changes were a screen of their own (about 3.9 KB:
    // `agent-changes.js`, its pure words and rows, and a card per file with
    // every line of its diff) took it from 462.49 at 500ff657 to 466.34.
    // 467 until the orchestrator could be signed in from the phone (about
    // 3.2 KB: `sign-in.js`, the sheet `/login` opens with the sign-in's link,
    // screen, code field and keys, and its rules in `sign-in.css`) took it
    // from 466.68 at a07fdd95 to 469.82. 471 until Settings › Accounts was
    // on the phone with a tab per machine (about 8.7 KB: `pages/accounts.js`,
    // its pure words and presses, its rules, an icon, and the sign-in sheet
    // taking any account's door) took it from 470.21 at aa2f8021 to 478.90.
    // 481 until every list page drew every machine's rows under machine
    // chips (about 3.1 KB: `everyMachine` and the chips in `there.js`, their
    // words in `machines.js`, the side's other machines, a review two
    // machines have drawn once) took it from 478.68 at 14ebd633 to 481.76.
    // **160 since the overview was cut down to the basics and the
    // orchestrator** (§10 T5 of the Duo plan): every other page, its sheet,
    // the menu, the side, the dock, the command bar and the toasts went, each
    // a panel of the window in the full view now, which took it from 477.89
    // at adb37d4d to 156.46. It goes up again only with an argument. 162
    // since the overview grouped each project's agents by state, each group a
    // fold, with presses on every row (about 2 KB: `overview-acts.js`, the
    // groups and the presses each offers in `overview-figures.js`, the folds'
    // rules), which took it from 158.44 at f2ed8580 to 160.50.
    // 163 since this page deletes what the Desk kept of unsent messages when a
    // pairing is over (about 0.4 KB: `unsent.js` and its two calls), which
    // took it past 161.82. Reading and writing them is the Desk's alone.
    expect(wire).toBeLessThan(163 * 1024)
    // And the files as they sit, which is what a browser holds once it has
    // them: about a megabyte, with the comments every module carries. 768
    // until the pages were redrawn one at a time, each 40–90 KB as it sits.
    // 1024 until the workflows page's redraws took the folder to 1029 and the
    // reviews page (37 KB as it sits) to 1066. 1088 until the inbox (four
    // files and 77 KB as they sit, where it was two and 18) took it to 1122.
    // 1128 until the notes (three files and 41 KB as they sit, where it was
    // two and 4) took it to 1159. 1168 until the devices (three files and 46 KB
    // as they sit, where it was two and 8) took it to 1203. 1208 until the
    // settings (four files and 50 KB as they sit, where it was two and 10) took
    // it to 1243. 1248 until the landing desk (three files and 23 KB as they
    // sit, where there were none) took it to 1267. 1272 until the evaluations
    // (three files and 13 KB as they sit, where there were none) took it to
    // 1281. 1288 until this device's passkey (one module of 11 KB as it sits,
    // most of it the reasons a press goes straight to the authenticator) took
    // it to 1299. 1304 until the command an approval asks about (a component
    // drawn above a card's presses and in an agent's lead, 2.5 KB with the
    // reasons Allow is never blind) took it to 1306. 1310 until the landing
    // desk's three files went again, which took it to 1286. 1290 until the
    // findings page (its badge counting the unanswered and its questions as a
    // grid, 4 KB as they sit) and every press in the frame named by the words
    // it shows (half a kilobyte, most of it why) took it to 1291: the pages
    // still to come spend the rest, and the next one is this conversation again.
    // 1296 until it was: the conversations drawn as markdown with their tool
    // calls as rows that open, in Tade's conversation and on an agent's page
    // (three modules and their rules, 37.5 KB as they sit, most of it the
    // reader and why each thing it refuses is refused), took it from 1290 to 1328.
    // 1336 until the conversation with Tade drawn as the window draws it
    // (df27642f, 1350 at HEAD before the next) and a call that is opened
    // reading its whole answer rather than being sent a cut of it (3 KB as it
    // sits, most of it what each answer it can be told says) took it to 1353.
    // 1360 until a conversation could be read back to its beginning (7 KB as
    // it sits: `earlier.js` and its reasons, and a suggestion's press) took it
    // to 1365. 1372 until the page fitted the foldable iPhone Duo (8 KB as it
    // sits, most of it why each band of the screen is kept by what it is kept
    // by, and how the keyboard is read) took it to 1378. 1384 until the
    // Machines page (three files and 21 KB as they sit, where there were none)
    // took it to 1399. 1404 until every refusal said its cause and the steps
    // to fix it (14 KB as it sits, most of it `trouble.js`'s steps per kind
    // and why a page tells a Tade too old from a box not ticked) took it to
    // 1418. 1422 until an agent's row offered what the window's does (27 KB as
    // it sits: `agent-menu.js` and its reasons, the row's presses in `side.js`
    // and the sheet's rules) took it to 1445. 1448 until the Agents list's
    // rows had the same presses (3 KB as it sits: the presses moved beside
    // the menu so both lists build them once, and the rows' rules) took it to
    // 1449. 1452 until the restart bar offered the restart itself (5 KB as it
    // sits: `restart.js` and the bar's states in `shell-bars.js`) took it to
    // 1454. 1457, already 1461 at 14d2781d, until each machine said what it is
    // doing (10 KB as it sits: the figures' words and why a machine that says
    // none is said so, and the tiles' rules) took it to 1471. 1472 until each
    // plan gauge named its sign-in and who runs as it (3 KB as it sits:
    // `signInLabel`, `defaultsSaid` and why a name is wrapped and never cut)
    // took it to 1474. 1477, already 1477.78 at 500ff657, until an agent's
    // changes were a screen of their own (12 KB as it sits: two modules and a
    // card's rules) took it to 1489.59. 1491 until the orchestrator could be
    // signed in from the phone (10 KB as it sits: `sign-in.js` and its
    // reasons, and the sheet's rules in `sign-in.css`) took it from 1489.66 at
    // a07fdd95 to 1499.38. 1501 until Settings › Accounts was on the phone
    // with a tab per machine (28 KB as it sits: three files and their reasons,
    // most of them what each press does on which machine) took it from
    // 1500.51 at aa2f8021 to 1528.93. 1531 until another machine's rows could
    // be pressed from this door (1.6 KB as it sits: `thereCtx`, the verbs its
    // outbox takes and their fields, and the rows and task screen using it)
    // took it from 1529.30 at 0790ab6e to 1531.44. 1532, already 1532.33 at
    // 14ebd633, until every list page drew every machine's rows under the
    // machine chips (10 KB as it sits: one wrapper the seven list pages share
    // rather than seven, the chips, the side's other machines and
    // `reviewsOnce`) took it to 1542.50. 450 since the overview was cut down
    // to the basics and the orchestrator, which took it to 445.36. 457 since
    // the overview showed every agent on every machine (19 KB as it sits:
    // counts per machine and project, each agent's row and the queue's
    // reasons, in `overview.js`, `overview-figures.js` and `overview.css`)
    // took it from 434.75 at 59999c31 to 453.54, and 454.17 at cc153a04. 462
    // since each project's agents were grouped by state with presses on every
    // row (6 KB as it sits) took it from 454.70 at f2ed8580 to 460.92. 464
    // since the installed page has a way to the Desk and the worker leaves it
    // its document (0.8 KB as it sits) took it from 461.88 at 6135f3cc to 462.68.
    // 465 since no card allows a command not shown whole (1.2 KB as it sits:
    // `answersFor` and what is said instead) took it from 463.26 at 29ed5c2e to 464.44.
    // 466 since this page deletes the Desk's unsent messages when a pairing is
    // over (about 1 KB as it sits, `unsent.js`), which took it to 465.47.
    // 467 since the bodies of running the checks, overruling them and merging
    // (0.9 KB as it sits, `acts.js`) took it to 466.39.
    // 468 since turning a tool on and publishing have names there and a refusal of
    // their own (0.5 KB as it sits, `acts.js` and `trouble.js`).
    expect(raw).toBeLessThan(468 * 1024)
  })
})
