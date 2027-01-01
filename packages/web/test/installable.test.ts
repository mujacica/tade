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
      // Only loaded when a document is first opened (`docs-pane.js`).
      'next/doc-comments.js',
      // How a document is laid out, read with the first one opened, a file's or a share's.
      'next/doc-page.js',
      // What draws a PDF, read when one is opened (`doc-preview.js`), and the reader itself with it.
      'next/doc-pdf.js',
      // A document drawn by its type, read with the first one opened (`docs-pane.js`).
      'next/doc-preview.js',
      // A small preview in the gallery, read with it (`docs-screen.js`).
      'next/doc-tile.js',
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
      'next/groups-page.js',
      // What came of a press handed to Tade: the panes that say it are all read later.
      'next/hand-line.js',
      // What the orchestrator left in the background, read the first time its count is pressed.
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
    // Its own scripts and sheets, on the wire, all fetched once: the list, the Queue,
    // the Projects, the conversation with Tade, an agent's work and the documents. One
    // project, a project's work, the terminals and the plain screens were 41 KB of it
    // until they were read when they are opened.
    // 112 KB until 2026-12-06: 404b0ff8 stood at 112.6 KB, and the Inbox, its one
    // press a row and where things stand (`inbox.js`, `inbox-press.js`,
    // `standing.js`, now `empty.js`) came with the page for another 5.3 KB, asked for by the person.
    // A machine's overview and Settings' sections are read when opened.
    // 118 KB until 2026-12-06, when an agent's page came to answer what is up in
    // its own lane by its options (`lane-reply.js`, and its lines in `pane.js`,
    // `words.js` and `pane.css`): 2.3 KB, asked for by the person. 121 KB until
    // a project's overview came to say it at a glance and its queue to ask for a
    // drawing of what waits on what (`work.js`, `work.css`, `queue-part.js`):
    // 2.1 KB, asked for by the person the same day. 123 KB until the Queue screen
    // went, its queue drawn by a project's overview, so `queue-part.js` is read
    // with that screen (120.6 KB then). 121 KB until the Ledger restyle (the Away
    // spike's piece 8, 2026-12-17): answers on an Inbox row, the confirm drawer
    // that replaced "press again", ⌘K's acts and the login screen (`inbox.js`,
    // `inbox-press.js`, `make.js`, `boot.js`, `desk.css`): about 6 KB, asked for by
    // the person, which put it at 124.96 KB — the question sheet read when opened.
    // 126 KB until the Inbox's card the same day (`inbox-card.js`, `inbox.css`, and
    // its parts of `inbox.js` and `inbox-press.js`): one item in front, its answers
    // numbered, Up next under it — the design the person chose for the window, and
    // the first thing a wide Inbox draws, so not read later: 6.2 KB, 131.2 KB then.
    // 132 KB until the Inbox became every machine's (2026-12-18, asked for by the
    // person): a linked machine's items in it wearing its tile, its card's answers
    // carried there (`thereRows`, `thereActs`) and the pill's All machines, about
    // 1.8 KB, which put it at 132.2 KB.
    // Answering what an agent put up in its lane by its options went the same day
    // (`lane-reply.js`, its lines in `pane.js`, the Inbox's deadline and presses),
    // since no harness puts anything up so: the bound stays where it was.
    // 134 KB until the redesign (2026-12-18, the mock the person approved): the
    // window's own regions drawn for a browser — the rail with the Inbox's tile,
    // the project tabs, the agents sidebar, the foot bar, and every pane resized
    // by dragging and kept per device (`agents.js`, `foot.js`, `sizes.js`,
    // `side.css`), with the light theme taken out: about 2.1 KB, 136.1 KB then.
    // 137 KB until the Inbox and a machine were told apart (2026-12-19, asked for
    // by the person): the foot's Jev and machine figures (`foot.js`, `foot.ts`),
    // Tade's mark in the Inbox's empty pane (`empty.js`, `inbox.css`), the
    // Inbox's own top row and the certificate's bar in place of one nobody could
    // act on (`copy-hidden.js`, `shell-bars.js`): about 1.4 KB, 138.4 KB then.
    // 140 KB until the rail's tiles said what is going on there (2026-12-20, asked
    // for by the person): `3 running · 1 waiting` and the Inbox's `2 questions`
    // under each tile, as the window's rail says them (`rail.js`, `frame.css`):
    // about 1.4 KB, 140.8 KB then with the Inbox's own work beside it.
    // 142 KB until the Inbox decided by keys and left for later (2026-12-20,
    // asked for by the person): the card's keys and their foot, Later's
    // choices, a swipe left on a row, what followed an answer, and boot.js's
    // Inbox moved into `inbox-held.js` (`inbox-card.js`, `list.js`, `keys.js`,
    // `inbox.js`, `inbox.css`): about 2.5 KB, 144 KB then.
    // 147 KB until the complete phone sheets and keyboard (2026-12-20, asked for
    // by the person): about 1.7 KB on the first visit after the compact header
    // moved into the lazy agent head. 149 KB until the Inbox's undo, its
    // agent's thread and the phone writing what it looked at (2026-12-20,
    // asked for by the person): the card's 5 s hold with Undo and what was
    // done, `seen`, the Inbox keys kept with a waiting message (`inbox-card.js`,
    // `inbox-press.js`, `inbox-held.js`, `outbox.js`, `unsent.js`): about 2.2 KB.
    // 150 KB until Away's owner-only reload, its warning and one confirmation.
    // 152 KiB until the Agents filter, row actions and removal question were
    // available on the Desk: the combined first visit measured 151.4 KiB.
    // 156 KB until the phone's left drawer and its composer styles: the drawer
    // module is on the first visit so the mark can open it without a wait.
    // The foldable layout adds about 1.1 KiB, putting the first visit at 156.2 KiB.
    // The reading pane and its agent work now load only on the first open or
    // row action. Move their allowance to `after`, not into the first visit.
    // 130 KiB until the phone's bottom bar came back beside its drawer, the
    // drawer took the project tabs, and a Duo's strip and the home-screen app's
    // full height were laid out (asked for by the person): 130.1 KiB measured.
    // 131 KiB until the one navigation model (2026-12-22, asked for by the
    // person): the three screens down the right at every size, Agents going back
    // where it was left (`agents-at.js`), the window's project order, the layout
    // following every turn of the screen (`aside.js`) and one composer rule.
    // 131.3 KiB measured; the picture viewer is read on its first press.
    // 133 KiB until paths were shown to the person's own devices and opened from
    // where they are said (2026-12-22, asked for by the person): the links
    // (`file-links.js`, about 1.3 KiB), with the viewer read on its first press.
    // 132.6 KiB measured.
    // The same bound held through Settings' five groups (settings redesign B,
    // 2026-12-22, asked for by the person): the drawer took the screens that
    // are not settings (`MORE`) for about 0.35 KiB, the old index's styles left
    // `plain.css`, and Settings' own sheet is read with it (`settings.css`).
    // 132.7 KiB measured.
    // 135 KiB until both boxes went back through what was said on ↑, ↓ and
    // ctrl+r, as the window's lines do (2026-12-24, asked for by the person):
    // a generated copy of `@tade/core`'s `said-history.ts` and its keys
    // (`said-history.js`, `said-keys.js`), about 2.8 KiB; 134.2 KiB measured.
    // 135 KiB held through the phone's remaining layout fixes (2026-12-26):
    // the chosen project tab scrolled whole into its row (`agents.js`) and what
    // scrolls kept above the home indicator (`phone.css`). Shipped HTML comments
    // were trimmed to keep the first visit under the unchanged bound: 138,197
    // bytes measured. browser-desk.ts's separate 256 KiB file budget is unmoved.
    // The disk figure, with a connection word only where it is not live: 138,212 bytes measured.
    // 135 KiB is hard (the person's rule): never raised, only ever won back. At 138,200
    // bytes, 40 under it, `tree.css` (2.1 KiB) left the page for the screens that draw it
    // (`treeSheet`, `doc-comments.js`), the few rules the page shares with them went to
    // `docs.css`, and a `[hidden]` rule that only repeated `desk.css`'s went from every
    // sheet: 135,953 bytes measured on 2026-12-27, 2,287 under it.
    // Every account in the foot, and how many had no room: 137,073 bytes measured on 2026-12-28.
    // The same bound held with the orchestrator's panel docked at a side (`dock.js`, `sizes.js`,
    // asked for by the person), about 1.4 KiB: 138,563 bytes with its rules in the page, 323 over.
    // They are read with what moves it (`dock.css`), and the terminals' sheet, which only their
    // own screen draws, with that screen (`shell.css`): 137,160 bytes measured on 2026-12-28.
    // The same bound held with the list a slash opens over a box (asked for by the person): the
    // first visit takes only what notices the slash (`trigger.js`), about 0.35 KiB: 137,503 bytes
    // measured on 2026-12-28.
    // The same bound held with an orchestrator for each company (asked for by the person): the list
    // of them, a conversation each and whom a message goes to (`talks.js`, `frame.js`, `hand.js`),
    // about 2.3 KiB, which made it 139,809 bytes, 1,569 over. The plain screens' sheet
    // (`plain.css`) and the passkey page (`login.js`) are read where they are drawn: 137,984 bytes
    // measured on 2026-12-28.
    // The same bound held with the Agents place drawn as the window's side (asked for by the
    // person, "the most important part of the app"): its sections, the SMART QUEUE's tree, filter,
    // plan and presses, and the turning mark (`agents.js`, `queue-tree.js`, `side.css`), about
    // 2.8 KiB, made room for by Find leaving for its first open (`find.js`): 138,086 bytes
    // measured on 2026-12-29.
    // The same bound held with pictures drawn small under their message and stepped between
    // once opened (asked for by the person): `?thumb=1`, a lazy load and the row's list
    // (`talk-row.js`, `talk.css`), the viewer's zoom, pan and steps read on its first press
    // (`picture-view.js`): 138,234 bytes measured on 2026-12-29.
    // The same bound held with the orchestrator folding to a bar on ⌘J, kept per device (`dock.js`,
    // `sizes.js`, `talk.css`), ⌘. for a screen's own sidebar (`keys.js`) and Extensions and
    // Settings at the rail's foot (`rail.js`, `frame.css`), about 0.6 KiB, made room for by
    // Documents' list leaving for its first open (`docs-screen.js`, 2.6 KiB): 136,645 bytes
    // measured on 2026-12-29.
    // The same bound held with every orchestrator in the navbar whichever project is open (asked
    // for by the person): their tiles are a machine's (`tileNode`), the list's third line takes
    // the rail's colours, and what the panel beside the conversation works out is read with it:
    // 138,137 bytes measured on 2026-12-29.
    // The same bound held with main's bottom bar on a narrow page beside our screens in it, made
    // room for by a document's own pane leaving for the first one opened (`docs-pane.js`,
    // `hand-line.js`, 4.3 KiB): 134,204 bytes measured on 2026-12-29.
    // The same bound held with the desk rail running the window's height, the orchestrators
    // under the machines and folding, and Extensions and Settings in the foot (asked for by the
    // person): ⌘K's acts on another machine (`rail-there.js`) and the phone's Machines sheet
    // (`rail-sheet.js`) are read when first wanted: 137,860 bytes measured on 2026-12-30.
    // Amir's bound, and a hard failure: the later and type budgets below only warn.
    // The same bound held with the window's ⇄ on an Agents or SMART QUEUE row whose work would
    // collide (asked for by the person): the first visit carries one call, and the mark, its line
    // and its sheet are read with the first row that wears one (`clash.js`, `clash.css`); the
    // earlier circled Settings and Extensions icons: 138,229 bytes measured on 2026-12-30.
    // 11 bytes under it, with ~900 more waiting in other agents' trees: the background jobs'
    // rules left `over.css` for the sheet (`jobs.css`), and the page reached for what it draws
    // only where the machine does not answer (`unreached.js`) and the reviews nobody's task
    // holds (`review-rows.js`, `tree-words.js`) once it opens: 135,624 bytes, 2,616 under it.
    // The same bound held with a desk's compact Agents rows, + on the AGENTS line and no title
    // row, the docked strip at 13px and sizes that start from the window (asked for by the
    // person; `agents.js`, `side.css`, `talk.css`, `sizes.js`), and the Inbox's list its own
    // sheet (`list.css`), which a second file costs about 0.4 KiB: 136,320 bytes on 2026-12-30.
    // The same bound held with the orchestrator's head one line of tabs, one per orchestrator, that
    // folds to that line and opens to the page (asked for by the person, `talk.js`, `talks.js`,
    // `talk.css`), the rail's and the drawer's lists of them going: 136,864 bytes on 2026-12-30.
    // The same bound with Away's sliders Settings and puzzle Extensions on the rail as well as
    // the foot and drawer: 136,808 bytes measured on 2026-12-30, 1,432 under it.
    // The same bound held with that duplicate pair taken off the desk rail: the foot bar keeps
    // its pair, and the phone drawer keeps Usage, Extensions and Settings.
    // The same bound held with each line's time and how long it took in the conversation
    // (asked for by the person): the words of it read once the conversation is drawn
    // (`times.js`), and paths made presses once the page is (`file-links.js`, about 1.3 KiB):
    // 137,218 bytes measured on 2026-12-30.
    // 150 KiB from 2026-12-30, raised by the person's choice with the first visit at 138,239
    // bytes, 1 under 135 KiB. Still hard, and still what a phone downloads before it can draw
    // the Desk: what is not needed to draw it goes to `after`, never into this.
    // Terminals after Tade in a pocket screen's drawer, and beside the orchestrator on a desk or
    // tablet: 141,384 bytes measured on 2026-12-31, 12,216 under this bound. After the one-
    // switcher rebase and the shared square tiles: 141,899 bytes, 11,701 under. The
    // Threads rebase and Terminals Back rule: 142,044 bytes, 11,556 under. The shared
    // pocket rule and tablet terminal fit: 142,675 bytes, 10,925 under.
    expect(wire).toBeLessThan(150 * 1024)
    // What is read once it is needed: 44 KB until a machine's overview and
    // Settings' sections joined it on 2026-12-06, 46 KB until the drawing of a
    // queue (`queue-graph.js`, 4.7 KB) did the same day, 51 KB until
    // `queue-part.js` came over from the first visit when the Queue screen went.
    // 54 KB until 2026-12-17, when a file could be edited in the page and lines
    // of a change commented to its agent (`tree-edit.js`, and the comments in
    // `tree-line.js`): about 5.1 KB, asked for by the person (the spike's P11).
    // 57 KB until the Ledger restyle's question sheet (`question-sheet.js`, a
    // `tade_ask` question whose answers do not fit its row) joined it, 56.5 KB then.
    // 58 KB until 2026-12-17, when ⌘K's items (`findable.js`, 2.9 KB) came over
    // from the first visit, read the first time Find opens, as boot.js was cut
    // along its seams to be read (`assets.test.ts`): 60.2 KB then. 61 KB until an
    // agent was drawn as the window draws its lane (asked for by the person,
    // 2026-12-19): its banner, model, thinking and context, its steps folded in
    // its lane's words, what it is doing and the line under its box, read when an
    // agent is first opened so the first visit stays under its bound
    // (`agent-head.js`, `agent-head.css`): about 5 KB, 65.2 KB then.
    // 68 KB until the compact phone header (above): its Machines and About
    // controls add about 0.3 KB only when an agent is opened.
    // 70 KB until Settings › Set up (60abac81f): the necessary board and its
    // plain-screen wiring, read when that screen is opened.
    // 71 KB until the short-screen agent composer and Newest overlay. The
    // reading pane and its agent work move about 28 KB here from the first visit.
    // The action list and the pane's sheet are also read on demand (102.9 KiB in all).
    // 104 KiB until the picture viewer, read when a picture is first opened
    // (`picture-view.js`, `.css`, about 1.7 KiB): 104.2 KiB measured.
    // 106 KiB until a file opened from a path (`file-view.js`, `.css`, about
    // 2.2 KiB, read on the first press): 105.8 KiB measured on 2026-12-22.
    // 107 KiB until Settings' five groups (above): its home, a group's summary
    // card and fold, one setting's page and its own sheet, read when Settings
    // is opened (`settings-home.js`, `plain-screen.js`, `settings.css`): about
    // 0.8 KiB, 106.7 KiB measured.
    // 108 KiB with Copy link (roam P1, 2026-12-23, asked for by the person):
    // the address written again for the page (`link-copy.js`), a finding's own
    // link and the one its address names (`tree-findings.js`), about 0.9 KiB,
    // read later; the first visit takes only its buttons (`make.js`'s
    // `linkButton`, which reads the rest on the press): about 0.12 KiB there.
    // 107.6 KiB measured.
    // 108 KiB with a Tade Server's own screens in Away (`server-screen.js`, read
    // when one is first opened; the screens are the server's own files, never
    // this folder's): about 1.1 KiB, 107.7 KiB measured on 2026-12-24.
    // 109 KiB with ↑, ↓ and ctrl+r in an agent's box (`pane.js`, `agent-work.js`):
    // 108.0 KiB measured on 2026-12-24.
    // 110 KiB with both at once, merged (roam P1 with main, 2026-12-24): P1's
    // Copy link (`link-copy.js`, `tree-findings.js`, about 0.9 KiB) and main's
    // server screens (`server-screen.js`, about 1.1 KiB) came in under separate
    // bounds; together 108.87 KiB measured, 0.13 KiB below 109.
    // The same bound held through Review on Away (roam P2, merged with P1 and
    // main, 2026-12-24): a change side by side on a wide screen (`splitRows`,
    // `tree-files.js`) and Send all as one `review` act read back from the drafts
    // (`tree-line.js`), about 0.75 KiB, all of it read when a change is opened;
    // the first visit takes only the pair's few lines of `tree.css`. 109.62 KiB
    // measured.
    // 113 KiB with comments on documents (roam P4, merged with P3, 2026-12-24,
    // asked for by the person): a passage of a document selected and commented
    // on, kept as a draft and sent to the task that wrote it as one `annotate`
    // (`doc-comments.js`, `doc-comments.css`, 4,266 bytes compressed), read when
    // a document is first opened; the first visit takes only the few lines of
    // `docs-pane.js` that read it, and stays under its bound. It did not fit
    // under 110 even with every comment out (about 0.9 KiB of it), so the bound
    // was raised rather than the feature cut: 115,318 bytes measured.
    // 116 KiB with shares (roam P6, merged with P4 and P5, 2026-12-24, asked for
    // by the person): Share and what it made, read on its press (`shares.js`,
    // `.css`), Settings › Shares (`plain-own.js`) and an Inbox card's Send to
    // agent and Dismiss, about 2.2 KiB, none of it on the first visit, which
    // stays under its bound; P4 had left 394 bytes, and every comment out of
    // P6's files saves about 1 KiB, so the bound was raised rather than the
    // feature cut: 118,006 bytes measured.
    // 115 KiB once the stack landed on main as one merge (2026-12-25): a
    // document's comments draw a change's own drafts bar (`tree-line.js`'s
    // `draftsBar`) and its sheet keeps only what is its own, 687 bytes back;
    // what is left is the six pieces' own code, all of it read on demand
    // already, so nothing more can be put off: 117,419 bytes measured.
    // The same bound held through Send all opening a stopped agent again
    // (merged with main, 2026-12-25, asked for by the person): the sentence that
    // says so before the press, once in `draftsBar` (`tree-line.js`'s `reopens`),
    // which a document's comments share, 86 bytes; the first visit takes none of
    // it. 117,505 bytes measured.
    // 116 KiB with a share handed to a person on a linked Tade Server from
    // Share's own sheet (2026-12-25, asked for by the person): their names and
    // its Share press (`shares.js`'s `people`, `shares.css`), about 0.3 KiB, read
    // on Share's press; the first visit takes none of it. Its comments are not
    // on the wire (`lean`) and brotli already folds its sheet's repeated rules,
    // so trimming saved 2 bytes of the 58 it was over: 117,818 bytes measured.
    // 119 KiB with `tree.css` read when a tree's screen, a project's or a document's
    // comments open rather than with the page (above): its 2.1 KiB moved here from the
    // first visit, 120,587 bytes measured on 2026-12-27.
    // 122 KiB with every account's limits and each model's tokens beside Tade's words
    // (`talk-usage.js`, `.css`, asked for by the person), about 3.1 KiB read once the
    // page is up and none of it on the first visit: 123,785 bytes measured on 2026-12-28.
    // 125 KiB with the panel at a side and moved (`dock-move.js`, `dock.css`), about 2.5 KiB, and
    // the terminals' sheet come from the first visit, 1.0 KiB: 127,739 bytes measured on 2026-12-28.
    // 128 KiB with the list a slash opens over a box (`trigger-list.js`, `trigger-list.css`), read
    // when one is first typed, about 2.8 KiB: 130,593 bytes measured on 2026-12-28.
    // 130 KiB with the plain screens' sheet and the passkey page come from the first visit
    // (above), 1.9 KiB, and nothing new of their own: 132,550 bytes measured on 2026-12-28.
    // 120 KiB with Usage and money's board (2026-12-28, asked for by the person):
    // its tiles, chart, ranking and two columns, in `plain-screen.js` and
    // Settings' sheet, both read when a plain screen opens, so the first visit
    // takes none of it and no file is added: 122,639 bytes measured.
    // 127 KiB with the Threads place on Away (2026-12-28, asked for by the person:
    // "Channels only, one default #general", laid out as Slack's): the channel
    // sidebar with New thread and New channel, a channel's threads newest first,
    // and a thread's conversation with agents as cards and its reply box
    // (`threads.js`, `threads-screen.js`, `threads.css`), about 6.6 KiB, all read
    // when Threads is first opened, so the first visit takes only its tab:
    // 128,967 bytes measured beside the board above.
    // 129 KiB with the Threads place redesigned as the mockups draw it (2026-12-28,
    // asked for by the person: "way more love"): the rail's # glyphs and count pills,
    // a channel's head with its thread count, a thread's chips, Pin and Mute, day
    // dividers, a look written as `seen`, empty states, reading bars and a framed box
    // (`threads.js`, `threads-screen.js`, `threads.css`), about 1.5 KiB, all read when
    // Threads is first opened, so the first visit takes none of it: 131,075 bytes measured.
    // 141 KiB after the rebase brought both sides' read-later work together:
    // 143,934 bytes measured on 2026-12-28.
    // 143 KiB with the Threads place laid out as Slack's app (2026-12-28, asked for by the
    // person: "As mobile it should have design like slack"): a channel as a stream of
    // messages with "N replies" under each and its own box, the Threads row across
    // channels, a channel's details behind ⋯ instead of tabs, and one head on a phone;
    // the columns' second back links and the agent card went, about 1.6 KiB net, all read
    // when Threads is first opened, so the first visit takes none of it: 145,494 bytes measured.
    // The same bound held with a thread's reply box listing on a slash what whoever answers in it
    // can be asked for (`threads-screen.js`, about 0.3 KiB): 145,171 bytes measured on 2026-12-28,
    // the first visit 138,092 and the install 439,596.
    // 143 KiB until Find (⌘K) left the first visit for its first open (`find.js`, 3.3 KiB on
    // the wire), so the Agents place could draw the window's sections and its Smart Queue under
    // the first visit's hard 135 KiB: moved, not grown — the install's bound is where it was.
    // 154 KiB with the Threads place as Claude Desktop's two columns (design `threads-ux-pass`,
    // 2026-12-29, asked for by the person: "Build it with every recommendation"): the sidebar's
    // Recent, Pinned and channel groups, three-line rows, the draft New thread, the model chip,
    // `↓ N new`, the channel page and ⌘. (`threads.js`, `threads-screen.js`, `threads.css`); its
    // search, sort menu, model menu and Archived read the first time they are wanted
    // (`threads-find.js`, 2.6 KiB); ⌘K's threads (`find.js`); and Documents' list come from the
    // first visit (`docs-screen.js`, 2.6 KiB), which made the room for ⌘J's bar and the rail's
    // foot there: 157,237 bytes measured, the first visit 136,645.
    // 155 KiB with a thread's bell a menu — All replies, Only when it asks, Off — beside Start
    // fresh and what its agent knows (design §7.3, §9.2), and the typing row in its agent's state
    // word (§4.4), asked for by the person (`tade1-threads-knows-state-notify`): about 0.75 KiB in
    // `threads-find.js` and `threads.js`, read when Threads opens or its bell is first pressed, so
    // the first visit takes none of it; 157,394 before it left 302 bytes: 158,143 bytes measured.
    // 156 KiB with the away view asking only where the window asks (2026-12-29, asked for by the
    // person: "I don't have these popups in tui when closing done agent"): a finished agent or a
    // queued piece removed in one press behind a toast with Undo (`undo.js`, 0.8 KiB, and its
    // lines in `agent-menu.js`, `queue-part.js`, `agent.css`), read with the menu and the queue;
    // the first visit lost 298 bytes to the smaller confirm: 159,113 bytes measured, it 136,376.
    // 157 KiB with the Threads home on a phone and the Duo closed laid out as Slack's (2026-12-29,
    // asked for by the person, `away-threads-phone-home-broken`): one head with Tade's mark and the
    // compose icon, Recent, Pinned, then Channels as rows with their newest thread, and Add channel
    // at the list's foot (`threads.js`, `threads-screen.js`, `threads.css`), all read when Threads
    // opens, so the first visit takes none of it: 159,967 bytes measured.
    // 132 KiB with settings changed where they stand (`settings-edit.js` and its rules in
    // `settings.css`), read with Settings and never on the first visit, about 1.6 KiB:
    // 134,161 bytes measured on 2026-12-28.
    // 133 KiB with Accounts its own place (`plain-own.js`'s cards, Add asking the provider
    // first, a card's ⋯ and its rules in `plain.css`), read with the screen: 135,713 bytes
    // measured on 2026-12-28.
    // 135 KiB with Projects its own place (`project-cards.js`: a card per project, its page
    // with the picker kept in view, its links by kind of work and Link an account), read with
    // the screen: 137,759 bytes measured on 2026-12-28.
    // 148 KiB with both of those together once main was merged into the Settings work
    // (2026-12-29): the Threads place and Usage's board beside the edit in place, Accounts
    // and Projects, all read later and none of it on the first visit: 150,976 bytes measured.
    // 162 KiB rebased on main's Threads as two columns, its bell's menu and the Undo toast, each
    // counted above on its own (2026-12-29): 164,953 bytes measured.
    // 163 KiB with main's Threads home on a phone (above) beside them: 165,760 bytes measured.
    // 170 KiB with who works for an orchestrator beside its conversation (2026-12-29, asked for by
    // the person: "I also see how prompts are running to some boxes of agents"): `team.js`,
    // `team-screen.js`, `team-kept.js` and `team.css`, about 7.3 KiB, read when the Tade screen is
    // first opened: 173,264 bytes measured.
    // 174 KiB with a document's own pane come from the first visit (`docs-pane.js`,
    // `hand-line.js`), which made room there for main's bottom bar: 177,863 bytes measured.
    // 179 KiB with Groups its own place beside Projects and Accounts, every account by a mark of
    // its own, and Add and Remove beside each (2026-12-29, asked for by the person: "refactor
    // project groups", "link unlink confusing"): `groups-page.js`, `account-marks.js`,
    // `plain-parts.js`, `plain-picker.js` and their rules in `plain.css`, about 4.5 KiB, read
    // with the plain screens: 182,578 bytes measured.
    // 182 KiB with a channel belonging to one orchestrator (2026-12-29, asked for by the person:
    // "Threads were not built for several orchestrators"): each one's channels under its mark, whose a
    // new one is and the menu that changes it (`threads-parts.js`, and in
    // `threads.js`, `threads.css`), about 3 KiB, read when Threads opens: 185,630 bytes measured.
    // 183 KiB with the Agents side's sections opening in place as the window's do, and an
    // automation's acts on its row (2026-12-30, asked for by the person: "all other views like
    // files git changes etc should be in this same window"): `side-sections.js` and its sheet,
    // about 3 KiB, read when a section first opens: 186,382 bytes measured.
    // 186 KiB with both of those together, as main has them after #93 (2026-12-30): 190,387 bytes
    // measured.
    // 180 KiB with a link's model and thinking changed where it stands (`project-cards.js`) and an
    // agent's presses on its box (`team-screen.js`), both asked for by the person (2026-12-30):
    // 183,372 bytes measured.
    // 187 KiB with all of them together, as main has them after #95 (2026-12-30): 191,261 bytes
    // measured.
    // The same bound held with the microphone beside an agent's box (2026-12-30, asked for by the
    // person): its place in `pane.js` and its rules in `pane.css`, about 0.1 KiB.
    // 188 KiB with the same microphone on Threads' reply box (`threads-screen.js`) and a thread's
    // account said as the TUI says it, both read when Threads opens (2026-12-30): 191,527 bytes
    // measured by CI on 46b3b4202.
    // Pictures and files beside an agent's box and Threads' reply box (2026-12-30, asked for by the
    // person: "not possible to send screenshots and other attachments directly to agents
    // running"): the clip (`box-clip.js`) comes with either box, and what it picks, shows and hands
    // over (`box-files.js` and its sheet, about 2.2 KiB) only on its first press.
    // A warning, never a failure (Amir, 2026-12-30: "make the agent-made ones warnings that
    // never fail CI"); the first visit's 150 KiB above and the install's 512 KiB stay hard.
    if (after >= 190 * 1024)
      console.warn(`warning: Away's read-later files are ${after} bytes brotli, over 190 KiB`)
    // And its type, which a phone fetches once: two weights' worth of two families.
    // IBM Plex Mono went without its hinting tables (`cvt`, `fpgm`, `prep`) the same
    // day, for the Threads place's room under the install's bound: the same glyph
    // outlines, metrics and names, 14,708 bytes to 10,000. macOS and iOS ignore
    // hinting; small mono text on Windows is drawn a little softer.
    // Schibsted's Latin Extended half (č, š, ž and the like) went without its kerning table for a
    // channel's messages, under the same bound: the same glyphs, widths and names, 20,924 bytes to
    // 15,560. The Latin half, which nearly every word is in, keeps its own. And all
    // three went without the names of their glyphs, which no browser reads.
    // A warning, never a failure, as the read-later bound above.
    if (type >= 84 * 1024) console.warn(`warning: Away's type is ${type} bytes, over 84 KiB`)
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
    // Everything the Desk has, screens nobody opened yet and type included: only
    // where an install was asked for. What a first visit waits for is above.
    // 295 KB until 2026-12-06, when the Inbox, a machine's overview and Settings'
    // sections came with the page (`inbox.js`, `machine-screen.js`,
    // `settings-groups.js`): about 9 KB, asked for by the person; 300 KB until a
    // project's glance and its queue's drawing (`queue-graph.js`) added 7.4 KB;
    // 308 KB until the Desk carried Start, Hold and Put back to another
    // machine's rows and the add box got Ask Tade (e7efc6e2, in `work-acts.js`,
    // `queue-part.js`, `acts.js`, `there.js`), asked for by the person: about
    // 1.5 KB, which put the whole at 308.2 KB on 2026-12-07. 310 KB until a file
    // could be edited in the page and a change's lines commented to its agent
    // (`tree-edit.js`, `tree-line.js`): about 5.6 KB, asked for by the person
    // (the spike's P11), which put the whole at 310.1 KB on 2026-12-17. 312 KB
    // until the Ledger restyle the same day (the spike's piece 8, asked for by the
    // person): the Inbox answered on its rows, a confirm for what cannot be undone,
    // ⌘K over every act and the passkey login, about 6 KB, which put it at 316.8 KB.
    // 318 KB until an agent's Timeline tab and its screen (`timeline-screen.js`,
    // read when opened; the spike's agent head, asked for by the person): about
    // 2.4 KB, which put the whole at 319.3 KB on 2026-12-17. 321 KB until boot.js
    // and frame.css were cut along their seams to be read (`keys.js`, `findable.js`,
    // `login.js`, `rail.css`; `assets.test.ts`'s lines) and ⌘K's items were read
    // when Find opens: each file compressed on its own, and Find given its items
    // after it opened, about 1.8 KB, which put the whole at 321.2 KB that day.
    // Reading a screen later moves no bytes out of this figure, only out of a
    // first visit's, so this is raised rather than a screen moved. 322 KB until
    // the Inbox's card (above), asked for by the person: 328.5 KB then. 329 KB
    // until the Inbox became every machine's (above): about 1.8 KB, 329.7 KB then.
    // 331 KB until the redesign (above), asked for by the person, with a tool's
    // answer read as the window reads it (`tool-said.js`, a table and an error's
    // one sentence, asked for the same day): about 5 KB, 336.4 KB then. 338 KB
    // until the Inbox caught the eye (`attention.js`: a pulse as something new
    // arrives, the count on the title and icon, a notification where allowed),
    // asked for by the person the same day: about 1.6 KB, 338.1 KB then. 340 KB
    // until the Inbox and a machine were told apart (above): about 2.8 KB, 340.8 KB then.
    // 342 KB until an agent's work said its calls in its lane's own words, out of
    // a generated copy of `@tade/core`'s `call-words.ts` (`call-words.js`), asked
    // for by the person to align the page with the window: about 9.2 KB. 352 KB
    // until the agent's head (above, `agent-head.js`), read when an agent is
    // first opened, for the same alignment: about 5 KB, 355 KB then. 356 KB until
    // the rail's tiles said what is going on there, out of a generated copy of
    // `@tade/core`'s `rail-said.ts` (`rail-said.js`, its comments left in the
    // core file), asked for by the person: about 2.8 KB, 357.9 KB then. 359 KB
    // until the Inbox decided by keys and left for later (above): about 2.7 KB.
    // 367 KB until the complete phone sheets and keyboard (above): about 4.5 KB
    // across the shared gesture, compact header, keyboard settling and the
    // Server module allow-list, asked for by the person. 369 KB until the
    // Inbox's undo, thread and look (above): about 2.2 KB.
    // 371 KB until Settings › Set up (60abac81f): the necessary board and the
    // row shared with the Server's Setup, about 2.1 KB compressed across the
    // new files and their wiring. It is read only when opened; the first-visit
    // budget is unchanged.
    // 372 KB until the same Away reload module and its client wiring.
    // 375 KiB until the Agents filter and row/cleanup controls (374.1 KiB measured).
    // 381 KiB until the phone drawer, agent header and short-screen styles.
    // 382 KiB with the on-demand Start size picker (about 381.2 KiB measured).
    // 383 KiB with the loading and retry controls for the reading pane.
    // 387 KiB with agent row shortcuts and the anchored menu/sheet. This is
    // the installed shell; the first visit still has the same ceiling above.
    // 388 KiB with the bottom bar back, the drawer's projects and the Duo strip
    // (`aside.js`): 387.4 KiB measured.
    // 391 KiB with the one navigation model and the picture viewer read on its
    // first press (`picture-view.js`, `.css`): 390.4 KiB measured.
    // 394 KiB with paths opened from where they are said (`file-links.js`,
    // `file-view.js`, `.css`, about 4.3 KiB; 393.6 KiB measured on 2026-12-22).
    // 395 KiB with Settings' five groups (above): about 1 KiB, 394.6 KiB measured.
    // 396 KiB to leave the phone update banners (4dfc14d22) headroom: 404,477
    // bytes measured, 1,027 below the bound rather than 3.
    // 397 KiB with a Tade Server's own screens in Away (`server-screen.js`, read
    // when one is opened; the screens themselves are the server's, never this
    // folder's): 405,507 bytes measured on 2026-12-24, asked for by the person.
    // 400 KiB with ↑, ↓ and ctrl+r in both boxes (above): 408,045 bytes measured.
    // 401 KiB with roam P1 merged with main (2026-12-24): P1's Copy link
    // (`link-copy.js`, `tree-findings.js`, `make.js`'s `linkButton`, about 0.9 KiB)
    // beside main's server screens (`server-screen.js`, about 1.1 KiB): 409,361
    // bytes measured, 239 below 400 KiB, so a KiB of headroom as at 396.
    // The same bound held through Review on Away (roam P2, above): 410,239 bytes
    // measured, 385 below it.
    // 405 KiB with comments on documents (roam P4, above, 2026-12-24): 4,266
    // bytes compressed, read only when a document is opened; 413,721 bytes
    // measured, 999 below it.
    // 411 KiB with shares (roam P6, merged with P4 and P5, 2026-12-24, asked for
    // by the person): the presses above, about 2.2 KiB, and a reader's own page
    // (`share.html`, `.js`, `.css`), about 3.6 KiB, which a link needs behind it
    // to be a share at all: 419,975 bytes measured, 889 below it.
    // 410 KiB with the stack landed as one merge (2026-12-25): the drafts bar
    // shared (above), 764 bytes back; the reader's page and the presses are
    // what a share is: 419,553 bytes measured, 287 below it.
    // 411 KiB with a share handed to a person on a linked Tade Server (above),
    // about 0.3 KiB read on Share's press: 419,999 bytes measured, 159 over 410.
    // 411 KiB held through the phone's remaining layout fixes (above,
    // 2026-12-26): the tab row, the insets, a command broken at its separators
    // (`asking.js`) and the Settings presses a thumb high. The same shipped
    // comment trim keeps the whole folder under the unchanged bound: 420,655
    // bytes measured.
    // 411 KiB held past a queued agent's page (99527a9a4), which left one byte:
    // `pair.html`'s and `share.html`'s opening comments cut to a line each, as
    // `index.html`'s was, 420,692 bytes measured on 2026-12-27.
    // The same foot change, reusing the live word's bytes: 420,735 bytes measured.
    // 412 KiB with the page's half of background jobs (2dbd7f416): a Stop in the
    // foot for each (`frame.js`) and its verb (`acts.js`), sent and answered as
    // every press is: 420,874 bytes measured on 2026-12-28, 10 over 411.
    // The same bound held with an account's own folder and the own sign-in turned off
    // on the Accounts screen: 292 bytes, 421,166 bytes measured on 2026-12-28.
    // 416 KiB with the accounts in the foot and beside Tade's words (above):
    // 425,795 bytes measured on 2026-12-28.
    // 420 KiB with the orchestrator's panel docked at a side and moved (above): 429,751 bytes
    // measured on 2026-12-28.
    // 424 KiB with the list a slash opens over a box (above): 433,210 bytes measured on 2026-12-28.
    // 426 KiB with the orchestrators by name (above), about 2.6 KiB: 435,829 bytes measured on
    // 2026-12-28.
    // The Threads place (`threads.js`, `threads-screen.js`, `threads.css`, about 6.6 KiB, read
    // when it opens), with the home-screen icons as a 1-bit palette of their two colours
    // (`scripts/icons.ts`), 5,612 bytes to 646, and IBM Plex Mono without its hinting.
    // 2026-12-28, Amir: "why do we have those stupid limits? let's make it 512kb".
    // 428 KiB with settings changed where they stand (`settings-edit.js`, a switch, a list or a
    // field per row, and the line that asks before a safety row moves): 437,583 bytes measured
    // on 2026-12-28, 1,359 over 426.
    // 430 KiB with Accounts its own place (above): 439,315 bytes measured on 2026-12-28.
    // 432 KiB with Projects its own place (above): 441,601 bytes measured on 2026-12-28.
    // With main merged in (2026-12-29), the Settings work and the Threads place together:
    // 443,742 bytes measured, under the bound above.
    // Amir's bound, and a hard failure, as the first visit's 150 KiB is.
    // The same navigation in the whole install: 513,145 bytes measured on 2026-12-31, 11,143
    // under this bound. After the one-switcher rebase and the shared square tiles: 515,892 bytes,
    // 8,396 under. The Threads rebase and Terminals Back rule: 517,000 bytes, 7,288 under.
    // The shared pocket rule and tablet terminal fit: 517,713 bytes, 6,575 under.
    // A reader's page no longer kept (`READERS`), which only a share's link opens, nor the worker's
    // own source counted, which was never in its list: 514,406 bytes, 9,882 under.
    // To-dos by instruction and the documents' gallery, about 15 KiB, with every file compressed
    // as small as brotli makes it (`BROTLI_QUALITY`): 519,112 bytes, 5,176 under.
    // The same bound with the graph over the orchestrator's conversation and a plain message in a
    // thread a note: 525,463 bytes, 1,175 over, until Schibsted and Plex went without the glyphs of
    // fractions and other figures no rule here asks for (`font-variant-numeric` is tabular or
    // normal): 519,655 bytes, 4,633 under.
    // Unread threads across channels, and catching up on them (`catch-up.js`, read as it is first
    // opened), on the designed documents' 518,210: 524,203 bytes, 85 under.
    expect(wire).toBeLessThan(512 * 1024)
  })
})
