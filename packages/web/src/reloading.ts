import { type FSWatcher, watch } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

// Live reload, for a Tade running from its repository.
//
// **Only where Tade runs from its repository**, and that is read rather than
// configured: the published tarball renames every `.ts` to `.js` when it is
// staged (`cut-a-release`), so a module of this package whose own URL ends in
// `.ts` is the repository's copy, run by Node from source — `pnpm tade app`
// — and nothing else is. There is no switch for it: the person asked to see
// a change to the away view on their phone without restarting Tade.
//
// **A half-saved folder is never served.** Agents edit the checkout the window
// runs from, so the folder is read again only once it has been quiet for
// `QUIET_MS`, and a read that fails or comes back without a page or the
// worker keeps the shell that was served (`Files.refresh`). What used to keep
// an agent's half-done files off the phone was an opt-in; a two-second quiet
// and a shell that must be whole are what does it now.
//
// Asked for by the window's own listener (`liveReload`) and by nothing else,
// so a test or the browser harness never has a page reloaded under it.
//
// When the folder has settled, the listener reads it again — a new set of
// etags and so a new `/sw.js` — and every open page is told
// (`Streams.reloadAll`). The page asks its worker for the new shell and takes
// it unless somebody has typed something or has a menu open
// (`install.js`'s `shellSwap`); then it is a bar. The watch is **recursive**:
// almost every file is under `assets/next/`, and a plain `fs.watch` on macOS
// hears nothing below the folder it was handed.
//
// **What is never reloaded is the server.** Node loads a module once, so the
// route table and every handler are the ones read at start, and a page that
// reloaded into a new screen asks a route this listener has never heard of —
// a `404 no_such` that reads as a refusal. So the listener watches its own
// source too (`serverDir`, `isServerCode`), and once that changed it tells
// every page, and every page that opens after, that Tade has to be restarted
// before the page can be trusted (`Streams.restartAll`).

/** Whether this is the repository's own copy, running from source. */
export function fromSource(url: string = import.meta.url): boolean {
  return url.endsWith('.ts')
}

/**
 * Whether this listener live-reloads: the repository's copy, and nothing else.
 * Asked by the window (`web-halves.ts`), never by a test's listener.
 */
export function liveReloads(url: string = import.meta.url): boolean {
  return fromSource(url)
}

/** How long after the last write in a burst the pages are told. */
export const SETTLE_MS = 150

/**
 * How long the page's own folder must be quiet before it is read again: long
 * enough that an agent's edit of several files is one read of all of them,
 * short enough that a save is on the phone before somebody reaches for it.
 */
export const QUIET_MS = 2_000

/** What hears a folder change: `fs.watch`, or a test's stand-in for it. */
export type Watch = (
  dir: string,
  options: { persistent: false; recursive: true },
  heard: (event: string, file: string | null) => void,
) => FSWatcher

/** The folder this listener's own code is in, the away view's `src/`. */
export function serverDir(url: string = import.meta.url): string {
  return dirname(fileURLToPath(url))
}

/**
 * Whether a file that changed in `serverDir` is code the running server holds.
 *
 * Its routes and handlers are `.ts` beside this file; `assets/` is beside them
 * too, and is what is live-reloaded rather than what goes stale. A change the
 * OS could not name is not counted, because a page told to restart Tade for
 * nothing is a page whose bar is not believed the time it is true.
 */
export function isServerCode(file: string | null): boolean {
  return file?.endsWith('.ts') === true
}

/**
 * Watch a folder, and call `changed` once per burst of writes to it.
 *
 * Returns the way to stop. Never throws and never holds the process open: a
 * folder that cannot be watched is one that is not live-reloaded, which is
 * what an installed Tade is anyway.
 *
 * `on` is there for the test of the burst, because when the OS says a folder
 * changed is not ours to pace: on a loaded Mac with fseventsd at full CPU, a
 * plain `fs.watch` written to every 200 ms heard nothing in ten tries of 6–16 s.
 *
 * `only` narrows it to the files that count, by the name the OS gave — a
 * path from `dir`, because the watch reaches every folder below it.
 */
export function watchFolder(
  dir: string,
  changed: () => void,
  settle = SETTLE_MS,
  on: Watch = watch,
  only: (file: string | null) => boolean = () => true,
): () => void {
  let watcher: FSWatcher | null = null
  let pending: ReturnType<typeof setTimeout> | null = null
  try {
    watcher = on(dir, { persistent: false, recursive: true }, (_event, file) => {
      if (!only(file)) return
      if (pending !== null) clearTimeout(pending)
      pending = setTimeout(() => {
        pending = null
        changed()
      }, settle)
      pending.unref?.()
    })
    watcher.on('error', () => {})
  } catch {
    return () => {}
  }
  return () => {
    if (pending !== null) clearTimeout(pending)
    watcher?.close()
  }
}

/** What `followAssets` reads again: the listener's files (`files.ts`). */
export interface Refreshing {
  refresh(): Promise<boolean>
}

/**
 * Read the page's folder again once it has been quiet, and tell `took` when a
 * whole shell was read — never for one that was kept. A read that failed is
 * `failed`'s to say, and the shell that was served stays.
 */
export function followAssets(
  dir: string,
  files: Refreshing,
  took: () => void,
  failed: (error: unknown) => void,
  settle = QUIET_MS,
  on: Watch = watch,
): () => void {
  return watchFolder(
    dir,
    () => {
      void files.refresh().then((read) => {
        if (read) took()
      }, failed)
    },
    settle,
    on,
  )
}
