import type { ServerResponse } from 'node:http'

// What a Tade Server answers to a page that is no longer served at its address.
//
// A server's name is often one that served a machine's own away view before
// (`tade web`, `@tade/web`): the same origin, so a phone or an installed app
// still holds that page's service worker, registered at `/sw.js` with scope
// `/`, and its shell and its last view in caches named `tade-…`. That worker
// answers every opening from its own copy, and the page it draws asks its old
// machine, finds nobody, and says "the machine is not answering" — over the
// desk, for ever. A `404` at `/sw.js` changes nothing: an update that fetches
// a worker's script and gets a non-ok status leaves the installed one where it
// was (w3c/ServiceWorker issue 204, closed as *will not do*). So the server
// answers `/sw.js` with a worker that removes itself — the same URL with other
// bytes, which every browser fetches on a navigation and which the old page
// asks for itself (`install.js`'s `reg.update()`) — and opens the desk in
// every page it held. And the old page's own addresses lead to the desk.
//
// **Only while no Tade serves Away here.** Since Away replaced the desk at a
// server's `/` (Amir, 23 Dec), a server whose Tade serves it answers `/sw.js`,
// `/next` and `/draw` with Away's own (`awayAt`, before the desk is asked), so
// none of this runs: the page a phone kept is Away's, updated in place, and
// `/pair` is the server's sign-in. What is here is the path for a server that
// serves no Away — its Tade not up yet, or `--no-orchestrator` — where the old
// page still goes to the desk.

/**
 * The worker served at `/sw.js`. It takes over at once, deletes every cache
 * of Tade's (the prefix the away view names all of its with, `CACHE_PREFIX`),
 * unregisters, and loads each page it held again from the network, which is
 * the desk. It has no `fetch` listener, so nothing it is asked is answered
 * from a copy, even before it has gone. It also says `gone` to the page, the
 * word the away view's own uninstalling worker says, for a page that listens.
 */
export const RETIRING_WORKER = `// Tade Server: the away view that was served at this address is gone, and so is its worker.
self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(retire())
})

async function retire() {
  const names = await self.caches.keys()
  await Promise.all(names.filter((name) => name.startsWith('tade-')).map((name) => self.caches.delete(name)))
  // Every open page of this address, so the ones the old worker held are this one's to open again.
  await self.clients.claim()
  await self.registration.unregister()
  const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  await Promise.all(
    pages.map(async (page) => {
      page.postMessage({ tade: 'gone' })
      // Only a page this worker controls can be navigated; any other is already not the old page's.
      if (typeof page.navigate === 'function' && page.url) await page.navigate(page.url).catch(() => null)
    }),
  )
}
`

/** The away view's own pages, which this address may have served before the desk: each leads to it. */
export const OLD_PAGES: ReadonlySet<string> = new Set([
  '/pair',
  '/next',
  '/next/',
  '/draw',
  '/draw/',
  '/connect',
])

/**
 * `/sw.js` answered with `RETIRING_WORKER`, and an old page led to the desk;
 * false for every other path, which is the desk's own to answer.
 */
export function retired(path: string, res: ServerResponse): boolean {
  if (path === '/sw.js') {
    res.writeHead(200, {
      'content-type': 'text/javascript; charset=utf-8',
      // Never kept: the browser compares these bytes, and a copy would hide the next.
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    })
    res.end(RETIRING_WORKER)
    return true
  }
  if (OLD_PAGES.has(path)) {
    res.writeHead(302, { location: '/', 'cache-control': 'no-store' })
    res.end()
    return true
  }
  return false
}
