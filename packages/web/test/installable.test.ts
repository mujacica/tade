import { dirname, join } from 'node:path'
import { brotliCompressSync, constants } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { type Asset, etagOf, readAssets, VENDORED, WORKER_FILE } from '../src/assets.ts'
import { BROTLI_QUALITY, encodingFor } from '../src/files.ts'
import {
  CACHE_PREFIX,
  cacheName,
  keepingOf,
  MANIFEST_FILE,
  OFF_VERSION,
  OLD_PAGE,
  PAGES,
  preludeOf,
  READERS,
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
const SHELL = folder({
  'next/index.html': '<html>',
  'next/boot.js': 'go()',
  'next/desk.css': 'body{}',
})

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
    const changed = folder({
      'next/index.html': '<html>',
      'next/boot.js': 'go2()',
      'next/desk.css': 'body{}',
    })
    expect(shellOf(changed, ON).version).not.toBe(shellOf(SHELL, ON).version)
  })

  it('moves when a file arrives or leaves, which a hash of contents alone would miss', () => {
    // The name is in the hash as well as the bytes. Without it, renaming a
    // module — or adding one whose contents happen to match another's — would
    // leave a phone precaching a list it no longer has.
    const more = folder({
      'next/index.html': '<html>',
      'next/boot.js': 'go()',
      'next/desk.css': 'body{}',
      'more.js': 'more()',
    })
    const renamed = folder({
      'next/index.html': '<html>',
      'next/start.js': 'go()',
      'next/desk.css': 'body{}',
    })
    expect(shellOf(more, ON).version).not.toBe(shellOf(SHELL, ON).version)
    expect(shellOf(renamed, ON).version).not.toBe(shellOf(SHELL, ON).version)
  })

  it('does not move because the files were read in another order', () => {
    const backwards = new Map([...SHELL].reverse())
    expect(shellOf(backwards, ON).version).toBe(shellOf(SHELL, ON).version)
  })
})

describe('what the worker is told to cache', () => {
  it('is the documents at their own paths and every file under `/assets/`', () => {
    expect(shellOf(SHELL, ON).files).toEqual(['/', '/assets/next/boot.js', '/assets/next/desk.css'])
  })

  it('keeps pairing at its own path, and the Desk first', () => {
    const both = folder({ 'next/index.html': '<html>', 'next/pair.html': '<html>pair' })
    expect(shellOf(both, ON).files).toEqual(['/', '/pair'])
  })

  it('never contains a route of the machine’s, because it is a folder', () => {
    const { files } = shellOf(SHELL, ON)
    for (const path of files)
      expect(path.startsWith('/assets/') || path === '/' || path === '/pair').toBe(true)
  })

  it('leaves the worker’s own source out', () => {
    // Its bytes are the prelude plus the file, and the prelude is made from
    // this version — so a worker that precached itself would be caching a
    // version of itself. The browser already compares the script's bytes,
    // which is the job this version would be doing twice.
    const withWorker = folder({ 'next/index.html': '<html>', [WORKER_FILE]: 'self.SHELL' })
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
      old: OLD_PAGE,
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
    expect(servedWorker(folder({ 'next/index.html': '<html>' }), ON)).toBeNull()
  })

  it('tags the served bytes, not the source, so a changed shell is a changed script', () => {
    // An etag over the source alone would tell a browser *unchanged* while the
    // shell it is holding is a version behind — which is the quietest possible
    // version of this whole file being wrong.
    const files = folder({ 'next/index.html': '<html>', [WORKER_FILE]: 'self.SHELL' })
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
  it('precaches the manifest and the icons, and the documents at their own paths', async () => {
    const assets = await readAssets()
    const { files } = shellOf(assets, ON)
    expect(files.slice(0, 2)).toEqual(['/', '/pair'])
    for (const name of ['next/index.html', 'next/pair.html', WORKER_FILE])
      expect(files).not.toContain(`/assets/${name}`)
    for (const name of [MANIFEST_FILE, 'icon-180.png', 'next/boot.js', 'next/pair.js'])
      expect(files).toContain(`/assets/${name}`)
    // A reader's page is served, and is no part of what the Desk's app keeps; nor is the PDF
    // reader, which is fetched when a PDF is opened.
    for (const name of [...READERS, ...Object.keys(VENDORED)]) {
      expect(assets.has(name), name).toBe(true)
      expect(files).not.toContain(`/assets/${name}`)
    }
    // Every other file in the folder, the worker aside and each document counted once:
    // no second list to keep in step, but for the two old sites' own files.
    const left = [...assets.keys()].filter((name) => !READERS.includes(name) && !(name in VENDORED))
    expect(files.length).toBe(left.length - 1)
    // What says a copy is the old site's is in none of this one.
    expect(files).not.toContain(OLD_PAGE)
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
    const desk = [...assets.keys()].filter(
      (name) => name.startsWith('next/') && name.endsWith('.js'),
    )
    const later = new Set(
      desk.filter(
        (name) => !first.has(name) && name !== 'next/pair.js' && name !== 'next/share.js',
      ),
    )
    expect([...later].sort()).toEqual([
      // Projects, Accounts and Groups, read with the plain screens.
      'next/account-marks.js',
      'next/agent-action-list.js',
      'next/agent-feed.js',
      'next/agent-find.js',
      'next/agent-head-later.js',
      'next/agent-head.js',
      'next/agent-held.js',
      'next/agent-items.js',
      'next/agent-menu.js',
      'next/agent-phone.js',
      'next/agent-row.js',
      'next/agent-work.js',
      'next/asking.js',
      // What a picture or a file added to Tade's box is read with, on the first one (`composer.js`).
      'next/attach.js',
      // Pictures and files with words to an agent or in a thread, read on the clip's first press.
      'next/box-clip.js',
      'next/box-files.js',
      // Catching up on unread threads, read when it is first opened (`threads-screen.js`).
      'next/catch-up.js',
      // The ⇄ on a row whose work would collide, read as the first is drawn (`agents.js`).
      'next/channel-stream.js',
      'next/clash.js',
      // What paints code in the machine's colours, read with a tree's screens and a file opened (`code-colour.js`).
      'next/code-colour.js',
      // A table's rows, read with the gallery (`doc-tile.js`).
      'next/csv.js',
      // A question answered over its opened document, read with the first one (`docs-pane.js`).
      'next/doc-answer.js',
      // Only loaded when a document is first opened (`docs-pane.js`).
      'next/doc-comments.js',
      // What changed between two versions of one, read when two are first compared (`doc-versions.js`).
      'next/doc-diff.js',
      // How a document is laid out, read with the first one opened, a file's or a share's.
      'next/doc-page.js',
      // What draws a PDF, read when one is opened (`doc-preview.js`), and the reader itself with it.
      'next/doc-pdf.js',
      // A document drawn by its type, read with the first one opened (`docs-pane.js`).
      'next/doc-preview.js',
      // A small preview in the gallery, read with it (`docs-screen.js`).
      'next/doc-tile.js',
      // A document's older versions, read with the first one opened (`docs-pane.js`).
      'next/doc-versions.js',
      // Moving the orchestrator's panel, read after the first paint (`dock.js`).
      'next/dock-move.js',
      // The documents by date, read with the gallery and with an opened one.
      'next/docs-list.js',
      // The document itself, read when the first one is opened (`pane-later.js`).
      'next/docs-pane.js',
      // Every document's list, read when Documents is first opened (`screens.js`).
      'next/docs-screen.js',
      // Paths made presses, read once the page is drawn (`boot.js`): a link a moment late costs
      // nothing, and made room for when each line's time came (`times.js`).
      'next/file-links.js',
      // Only loaded when a path is opened (`file-links.js`).
      'next/file-view.js',
      // Find itself, read the first time it opens (`boot.js`'s `openFind`).
      'next/find.js',
      'next/findable.js',
      // The foot's usage card, read the first time it is opened (`frame.js`'s `planOf`).
      'next/foot-card.js',
      'next/gate-look.js',
      'next/groups-page.js',
      // What came of a press handed to Tade: the panes that say it are all read later.
      'next/hand-line.js',
      // The files an Inbox item comes with, read with the first card that has some (`inbox-card.js`).
      'next/inbox-files.js',
      // What the orchestrator left in the background, read the first time its count is pressed.
      'next/job-open.js',
      'next/job-words.js',
      'next/jobs-sheet.js',
      // Only loaded when Copy link is pressed, or with what draws it.
      'next/link-copy.js',
      // The passkey page, read only off this machine's door with no login that holds.
      'next/login.js',
      'next/machine-screen.js',
      'next/pane.js',
      // Only loaded when a picture is opened whole.
      'next/picture-view.js',
      'next/plain-own.js',
      'next/plain-parts.js',
      'next/plain-picker.js',
      'next/plain-screen.js',
      // Settings › Projects, read with the plain screens (`plain-screen.js`).
      // A project's plan, read when one is opened.
      'next/plan-picture.js',
      'next/plan-screen.js',
      'next/project-cards.js',
      'next/project-screen.js',
      'next/question-sheet.js',
      'next/queue-part.js',
      // The page of queued work, read when the first one is opened (`queued-later.js`).
      'next/queued-later.js',
      'next/queued-page.js',
      // The phone's Machines sheet, read the first time the pill opens it (`sheetLater`).
      'next/rail-sheet.js',
      // ⌘K's acts on an agent at another machine, read with Find (`findable.js`).
      'next/rail-there.js',
      // Reviews that wait on you and are no task's, read just after the page opens (`boot.js`).
      'next/review-rows.js',
      'next/server-screen.js',
      // Changing a setting where it stands, with what opens it (`plain-screen.js`).
      'next/settings-edit.js',
      'next/settings-groups.js',
      'next/settings-home.js',
      'next/setup-board.js',
      // What Share made, read on its press or an Inbox card's (`shares.js`).
      'next/shares.js',
      // A full terminal's follow, read with the terminals; its VT is `full-vt.js`, read on the first.
      // The terminals beside the orchestrator, read on a desk alone once it is drawn (`boot.js`).
      'next/shell-beside.js',
      'next/shell-full.js',
      'next/shell-grid.js',
      'next/shell-screen.js',
      'next/shells.js',
      // The extensions' own sections down the side, read once a project is shown (`side-lists.js`).
      'next/side-lists.js',
      // The project's own ⋯, read on its first press, and what its closed sections say.
      'next/side-menu.js',
      'next/side-said.js',
      // What the Agents side lists under a section once it opens, and an automation's menu.
      'next/side-sections.js',
      // Only loaded when Start needs the person's size choice.
      'next/start-size.js',
      'next/talk-find.js',
      // The model chip in an orchestrator's box, read on its first press.
      'next/talk-model.js',
      // The agents beside a conversation, read when the Tade screen is first opened (`talks.js`).
      'next/team-kept.js',
      'next/team-screen.js',
      'next/team.js',
      // The Threads place, read when it is first opened (`screens.js`), and its search, sort
      // menu and Archived the first time they are wanted (`threads-find.js`).
      'next/threads-find.js',
      'next/threads-parts.js',
      'next/threads-screen.js',
      'next/threads.js',
      'next/timeline-screen.js',
      // When each line was said and how long it took, read once the conversation is drawn (`talk.js`).
      'next/times.js',
      // Adding a to-do, the one opened and their words, read with the list of them (`todos.js`).
      'next/todo-form.js',
      'next/todo-page.js',
      'next/todo-sift.js',
      'next/todo-words.js',
      // What was asked for, read when a list of it is first opened.
      'next/todos.js',
      'next/tree-checks.js',
      'next/tree-edit.js',
      'next/tree-files.js',
      'next/tree-findings.js',
      'next/tree-line.js',
      'next/tree-reviews.js',
      'next/tree-say.js',
      'next/tree-screen.js',
      // A review's and a tree's words, read with `review-rows.js` and the trees.
      'next/tree-words.js',
      'next/trees.js',
      // Only loaded when a slash is first typed in a box (`trigger.js`).
      'next/trigger-list.js',
      // Removed behind an Undo, read with the agent menu and the queue (`agent-menu.js`).
      'next/undo.js',
      // What the Desk shows where the machine does not answer as it opens (`boot.js`'s `start`).
      'next/unreached.js',
      // Usage and money's board, read with the plain screens (`plain-screen.js`).
      'next/usage-board.js',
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
    // An agent's styles come with its reading pane and header, not the Inbox.
    const linked = new Set(
      [...textOf('next/index.html').matchAll(/href="\/assets\/(next\/[\w-]+\.css)"/g)].map(
        (found) => found[1] ?? '',
      ),
    )
    // Pairing's and a reader's pages (`share.html`) are pages of their own, never the Desk's.
    const OWN_PAGE = /(?:pair|share)\./
    const unlinked = (name: string) =>
      name.endsWith('.css') && !linked.has(name) && !OWN_PAGE.test(name)
    expect([...assets.keys()].filter((name) => name.startsWith('next/') && unlinked(name))).toEqual(
      [
        'next/agent-head.css',
        'next/agent.css',
        // What goes with words to an agent or in a thread, linked by `box-files.js` on the clip's press.
        'next/box-files.css',
        // Catching up's, linked as it is first opened (`threads-screen.js`).
        'next/catch-up.css',
        // The ⇄ on a row whose work would collide, linked by `agents.js` as the first is drawn.
        'next/clash.css',
        // Code in the TUI's colours, linked by `code-colour.js` the first time it paints.
        'next/code-colour.css',
        'next/doc-comments.css',
        'next/doc-page.css',
        // The orchestrator's panel at a side, linked by `dock.js` with what moves it.
        'next/dock.css',
        // The gallery and what a document is drawn as, linked as either is first opened.
        'next/docs-view.css',
        'next/file-view.css',
        // The foot's usage card, linked as it first opens (`frame.js`).
        'next/foot-card.css',
        // The background jobs' sheet, linked by `frame.js`'s `openJobs` with the sheet.
        'next/jobs.css',
        'next/picture-view.css',
        // The plain screens and the list of terminals, linked as they open (`screens.js`).
        'next/plain.css',
        // A project's plan, linked as one opens (`screens.js`, `queued-later.js`).
        'next/plan.css',
        // The page of queued work, linked with its script (`queued-later.js`).
        'next/queued-page.css',
        'next/settings.css',
        // What Share made, linked by `shares.js` on its press.
        'next/shares.css',
        // The terminals, linked as they open (`screens.js`).
        'next/shell.css',
        // The extensions' sections down the side, linked as a project is first shown (`agents.js`).
        'next/side-lists.css',
        // The Agents side's sections' rows, linked as the first opens (`side-sections.js`).
        'next/side-sections.css',
        // The agents beside a conversation, linked as the Tade screen opens (`talks.js`).
        'next/team.css',
        // The Threads place's, linked as it opens (`threads-screen.js`).
        'next/threads.css',
        // A tree's screens and a document's comments, linked as they open (`treeSheet`).
        'next/todos.css',
        'next/tree.css',
        // The list over a box, linked by `trigger-list.js` when it is first opened.
        'next/trigger-list.css',
      ],
    )
    let wire = 0
    let after = 0
    let type = 0
    for (const [name, one] of assets) {
      if (!name.startsWith('next/') || OWN_PAGE.test(name)) continue
      const bytes = brotliCompressSync(one.bytes).length
      if (name.endsWith('.woff2')) type += one.bytes.length
      else if (later.has(name) || unlinked(name)) after += bytes
      else wire += bytes
    }
    // What a phone downloads before it can draw the Desk. Far over what it weighs, so the app can
    // grow: this is for something large that got in by accident, not for how much a change adds.
    expect(wire).toBeLessThan(1024 * 1024)
    // What is read once it is needed, and the type, for the same accident: a warning, never a failure.
    if (after >= 2 * 1024 * 1024)
      console.warn(`warning: Away's read-later files are ${after} bytes brotli, over 2 MiB`)
    if (type >= 1024 * 1024) console.warn(`warning: Away's type is ${type} bytes, over 1 MiB`)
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
    // What the worker keeps, by its own list: a reader's page and the PDF reader are served and
    // never kept.
    const kept = new Set(shellOf(assets, ON).files)
    const isPage = new Set(Object.values(PAGES))
    let wire = 0
    for (const [name, one] of assets) {
      if (!kept.has(`/assets/${name}`) && !isPage.has(name)) continue
      wire +=
        encodingFor('br', one) === null
          ? one.bytes.length
          : brotliCompressSync(one.bytes, {
              params: { [constants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY },
            }).length
    }
    // Everything the Desk has, screens nobody opened yet and type included. Far over what it weighs,
    // as the first visit's is: for something large that got in by accident, never for growth.
    expect(wire).toBeLessThan(4 * 1024 * 1024)
  })
})
