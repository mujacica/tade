// The service worker: the static shell, kept so the page opens with no machine
// to ask, and nothing else at all. Served only at `/sw.js` behind its prelude
// (`self.SHELL`, `installable.ts`). Its rules — nothing authenticated cached,
// never taking over an open page, removing itself when told, a notification
// drawn from its payload alone — are in the add-away-surface skill.

/** What this worker was born knowing; null (no prelude, a bug) does nothing at all. */
const SHELL = self.SHELL ?? null

self.addEventListener('install', (event) => {
  if (SHELL === null) return
  if (!SHELL.serving) {
    // The uninstalling worker does not wait: it swaps nothing, and waiting it never would.
    event.waitUntil(self.skipWaiting())
    return
  }
  event.waitUntil(take())
})

/**
 * Every file, or none: one that cannot be fetched fails the install and the old
 * worker stays. Then it waits to be told (`update`), but for a copy of the old
 * site, which nothing on the machine goes with any more: that one is replaced at
 * once, so the next opening is the Desk.
 */
async function take() {
  const cache = await self.caches.open(SHELL.cache)
  await cache.addAll(SHELL.files)
  if ((await oldSites()).length > 0) await self.skipWaiting()
}

/** The caches of ours that hold the old site. */
async function oldSites() {
  const held = []
  for (const name of await self.caches.keys()) {
    if (!name.startsWith(SHELL.prefix) || name === SHELL.cache) continue
    const cache = await self.caches.open(name)
    if ((await cache.match(SHELL.old)) !== undefined) held.push(name)
  }
  return held
}

self.addEventListener('activate', (event) => {
  event.waitUntil(settle())
})

/** Serving: drop old caches and claim the pages. Not serving: remove everything of ours, and say so. */
async function settle() {
  if (SHELL === null) return
  if (!SHELL.serving) {
    await drop(() => true)
    await tell('gone')
    await self.registration.unregister()
    return
  }
  // The old site may be half way through opening, from its own copy: that copy
  // stays until the Desk has opened (`fromOld`).
  const old = await oldSites()
  await drop((name) => name !== SHELL.cache && name !== SHELL.view && !old.includes(name))
  await self.clients.claim()
}

/** Every cache of ours the test says is doomed. Ours is the prefix, always. */
async function drop(doomed) {
  const names = await self.caches.keys()
  await Promise.all(
    names
      .filter((name) => name.startsWith(SHELL.prefix) && doomed(name))
      .map((name) => self.caches.delete(name)),
  )
}

/** One word to every page of ours, controlled or not. */
async function tell(word) {
  const pages = await self.clients.matchAll({ includeUncontrolled: true })
  for (const page of pages) page.postMessage({ tade: word })
}

self.addEventListener('fetch', (event) => {
  if (SHELL === null || !SHELL.serving) return
  const asked = event.request
  if (asked.method !== 'GET') return
  const url = new URL(asked.url)
  if (url.origin !== self.location.origin) return
  // An agent's dev server (`/p/`) is its own, and a reader's page (`/s`) is never the Desk's shell.
  if (url.pathname.startsWith('/p/') || url.pathname === '/s') return
  const navigates = asked.mode === 'navigate'
  const wanted = navigates && DESKS.includes(url.pathname) ? '/' : url.pathname
  if (SHELL.files.includes(wanted)) {
    event.respondWith(fromShell(wanted, asked))
    if (navigates && wanted === '/') event.waitUntil(forgetOld())
    return
  }
  if (navigates) event.respondWith(fromMachine(asked))
  else if (url.pathname.startsWith('/assets/')) event.respondWith(fromOld(url.pathname, asked))
})

/** Where the Desk is, where it was before, and where the full view before it was. */
const DESKS = ['/', '/next', '/draw', '/draw/']

/** The shell's own copy, or the network where the browser evicted it — never refilled here. */
async function fromShell(wanted, asked) {
  const cache = await self.caches.open(SHELL.cache)
  const held = await cache.match(wanted)
  return held ?? fetch(asked)
}

/** A page the machine answers itself, and the Desk where it has none there or cannot be reached. */
async function fromMachine(asked) {
  try {
    const answer = await fetch(asked)
    return answer.status === 404 ? await fromShell('/', asked) : answer
  } catch {
    return await fromShell('/', asked)
  }
}

/** A file this shell does not have: the old site's, from its own copy, or the machine's. */
async function fromOld(path, asked) {
  for (const name of await oldSites()) {
    const held = await (await self.caches.open(name)).match(path)
    if (held !== undefined) return held
  }
  return fetch(asked)
}

/** The Desk opened: no copy of the old site is needed again. */
async function forgetOld() {
  const old = await oldSites()
  if (old.length > 0) await drop((name) => old.includes(name))
}

/** A notification: always shown, drawn from its payload alone, one a tag. */
self.addEventListener('push', (event) => {
  const said = read(event)
  event.waitUntil(
    self.registration.showNotification(said.title, {
      body: said.body,
      tag: said.tag,
      // The precached icon: a URL the phone does not have would draw without one.
      icon: '/assets/icon-192.png',
      badge: '/assets/icon-192.png',
      requireInteraction: false,
      // Where a tap goes: the address of the one piece of work it names, or `/`.
      data: { open: said.open },
    }),
  )
})

/** The payload, read as three bounded strings, with Tade's own words as the floor. */
function read(event) {
  // A malformed payload has no kind to look up; this is noticed.ts's unknown fallback.
  const fallback = { title: 'Tade', body: '[Unknown] Something happened', tag: 'tade' }
  if (event.data === null || event.data === undefined) return fallback
  let sent = null
  try {
    sent = event.data.json()
  } catch {
    // Not JSON — a bug, never a shape — so Tade's own sentence rather than the browser's.
    return fallback
  }
  if (sent === null || typeof sent !== 'object') return fallback
  return {
    title: text(sent.title, fallback.title, 60),
    body: text(sent.body, fallback.body, 160),
    tag: text(sent.tag, fallback.tag, 40),
    open: pathIn(sent.open),
  }
}

/** A path on this page's own origin (`Notice.opens`), or `/` for anything else. */
function pathIn(value) {
  return typeof value === 'string' && /^\/(?![/\\])/.test(value) ? value.slice(0, 500) : '/'
}

/** One field: a string, bounded, or the floor. */
function text(value, floor, most) {
  return typeof value === 'string' && value !== '' ? value.slice(0, most) : floor
}

/**
 * A tap: the open page of ours taken to where it points and focused, or a new
 * one there. A notification points at one piece of work only where it names
 * it (`push_details`); otherwise at `/`, where what wants you is.
 */
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  // So a Declarative Web Push browser (`payloadOf`) does not open one of its own.
  event.preventDefault()
  event.waitUntil(open(pathIn(event.notification.data?.open)))
})

async function open(path) {
  const ours = (page) => new URL(page.url).origin === self.location.origin
  // Only a page this worker controls may be taken somewhere else; any of ours is focused for `/`.
  const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: path === '/' })
  const page = pages.find(ours)
  if (page === undefined) return self.clients.openWindow(path)
  const there = path === '/' ? page : await page.navigate(path)
  return (there ?? page).focus()
}

/** Take away what is shown and opens `open`; one that replaced it since opens something else. */
async function close(open) {
  for (const one of await self.registration.getNotifications())
    if (one.data?.open === open) one.close()
}

self.addEventListener('message', (event) => {
  const asked = event.data?.tade
  // Only a waiting worker can decide to stop waiting.
  if (asked === 'update') self.skipWaiting()
  // An open page found this thread read (`push.js`'s `clearRead`): its notification goes.
  if (asked === 'read') event.waitUntil(close(event.data.open))
  // Which shell this is (`install.js`'s `servedVersion`).
  // While it holds that copy: a page after one was dropped is the machine's.
  if (asked === 'version')
    self.caches
      .match('/', { cacheName: SHELL?.cache })
      .then((held) => event.ports[0].postMessage(held && SHELL.version))
})
