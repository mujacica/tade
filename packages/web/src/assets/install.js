// Installing the shell, updating it, and taking it off again — the page's half
// of `sw.js`. A secure origin is the browser's rule (`OFFLINE_NEEDS_HTTPS`);
// a new shell is taken by itself only where nothing is typed and no menu is
// open, and is otherwise a bar; signing out clears what is reachable and
// `INSTALLED_IS_NOT_REVOCABLE` says what is not (add-away-surface).

/** Every name this origin keeps of ours starts so: `installable.ts`'s (`test/offline.test.ts`). */
export const CACHE_PREFIX = 'tade-'

/**
 * The one Trusted Types policy (`tade-worker`), made once, refusing every URL
 * but the worker's; held equal to `headers.ts` by `test/trusted-types.test.ts`.
 */
export const WORKER_POLICY = 'tade-worker'
export const WORKER_URL = '/sw.js'

/** What `register` is handed for the worker, made through `types` when the browser has them. */
export function workerURLs(types) {
  if (!types || typeof types.createPolicy !== 'function') return (url) => url
  const policy = types.createPolicy(WORKER_POLICY, {
    createScriptURL: (url) => {
      if (url !== WORKER_URL) throw new TypeError(`${url} is not this page's worker`)
      return url
    },
  })
  return (url) => policy.createScriptURL(url)
}

let trusted = null

/** The worker's URL as the page may hand it over: the policy made the first time it is asked. */
function workerURL() {
  if (trusted === null) trusted = workerURLs(globalThis.trustedTypes)
  return trusted(WORKER_URL)
}

/**
 * Why a browser refused all of this — which nothing else says — in the domain's
 * words (`OFFLINE_NEEDS_HTTPS_SHORT`), held equal by `test/offline.test.ts`.
 */
export const NOT_SECURE = 'needs https or this machine itself; a LAN address is not'

/** Whether this browser, on this origin, has any of it. */
export function installable() {
  return (
    typeof navigator === 'object' &&
    navigator !== null &&
    'serviceWorker' in navigator &&
    self.isSecureContext === true
  )
}

/** The registration for the whole page, or null for every reason there is. */
async function registered() {
  if (!installable()) return null
  try {
    return (await navigator.serviceWorker.getRegistration('/')) ?? null
  } catch {
    // A browser with the API and no permission to use it — a private window in
    // some browsers, an enterprise policy in others. Not an error anybody can
    // act on, and the page works without any of this.
    return null
  }
}

/** How often an open page asks whether its shell is still the machine's. */
export const LOOK_EVERY_MS = 60_000

/**
 * Register, or bring an existing registration up to date — always, which is
 * how an *off* reaches a phone; a new one only where the setting is on.
 * Answers `on`, `off`, `insecure`, `untrusted` or `cannot`; `told` hears `update` and `gone`.
 *
 * `quiet` says whether the page may be swapped under whoever is looking at it
 * (`switch.js`'s `untouched`): a new shell is then taken at once, and otherwise
 * it is the bar. Asked again on every look, so a page that was typed into is
 * swapped once what was typed is sent.
 */
export async function startInstall(shell, told, quiet = () => false) {
  // `insecure` a person can fix, where it is served from; `cannot` they cannot.
  if (self.isSecureContext !== true) return 'insecure'
  if (!installable()) return 'cannot'
  let reg = await registered()
  if (reg === null) {
    if (shell === null || shell.install !== true) return 'off'
    try {
      reg = await navigator.serviceWorker.register(workerURL(), { scope: '/' })
    } catch (err) {
      // A registration that will not take stops nothing: the page asks for all it draws.
      return refusedFor(err, self.location?.protocol)
    }
  } else {
    // Not awaited: the page has a snapshot to ask for.
    askAgain(reg)
  }
  // The uninstalling worker says so, or a *new version* bar would stay up for it.
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data !== null && typeof event.data === 'object' && event.data.tade === 'gone') {
      told('gone')
    }
  })
  watch(reg, told, quiet)
  keepUp(reg, told, quiet)
  return shell !== null && shell.install === true ? 'on' : 'off'
}

/**
 * Ask for the machine's worker again — on a timer, and whenever the page is
 * looked at again — because a browser asks only on a navigation, and a
 * home-screen app is seldom navigated. A shell that waits is taken here once
 * the page is quiet.
 */
let keeping = false

function keepUp(reg, told, quiet) {
  // Once a page: `startInstall` is asked again when an unreached page opens.
  if (keeping) return
  keeping = true
  const look = () => {
    askAgain(reg)
    pending(reg, told, quiet)
  }
  setInterval(look, LOOK_EVERY_MS)
  globalThis.document?.addEventListener('visibilitychange', () => {
    if (globalThis.document.visibilityState === 'visible') look()
  })
}

/**
 * The page's own files changed on the machine (the stream's `reload`).
 * With a worker, it is asked for the new shell and `watch` takes it from
 * there: answers `asked`. Without one a reload is all there is: `reload`
 * where the page is quiet, `held` where it is not and a bar should ask.
 */
export async function shellChanged(quiet) {
  const reg = await registered()
  if (reg !== null && navigator.serviceWorker.controller !== null) {
    askAgain(reg)
    return 'asked'
  }
  return quiet() ? 'reload' : 'held'
}

/** Ask the machine for its worker, not awaited. */
function askAgain(reg) {
  reg.update().catch(() => {
    // Not worth a word: the page already says the machine is not answering,
    // and the next look asks again.
  })
}

/**
 * A shell waiting behind the one in charge: taken where the page is quiet, or
 * came from the machine rather than that one's copy (a refresh), else the bar.
 */
async function pending(reg, told, quiet) {
  const waiting = navigator.serviceWorker.controller && reg.waiting
  if (waiting) quiet() || !(await servedVersion()) ? swap(waiting) : told('update')
}

let swapping = false

/** A waiting worker takes over, then a reload; too slow, without the copies. */
function swap(waiting) {
  if (swapping) return
  swapping = true
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload())
  setTimeout(refreshShell, 4e3)
  waiting.postMessage({ tade: 'update' })
}

/**
 * Come up to the machine's shell: the copies dropped (never the view) and the
 * page reloaded from the machine, where a waiting worker is taken (`pending`).
 */
export async function refreshShell() {
  for (const name of installable() ? await caches.keys() : [])
    if (name.startsWith(`${CACHE_PREFIX}shell-`)) await caches.delete(name)
  location.reload()
}

/** The shell this page's worker served while it holds that copy, else falsy. */
export function servedVersion() {
  const controller = navigator.serviceWorker?.controller
  return new Promise((resolve) => {
    setTimeout(resolve, 1e3)
    if (!controller) return
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = (event) => resolve(event.data)
    controller.postMessage({ tade: 'version' }, [port2])
  })
}

let loadedFrom = null

/**
 * The machine names the shell it serves (`/api/devices`): a newer one than
 * this page came from is taken where the page is `quiet`, else `told`, for the
 * bar. What a home-screen app, seldom navigated, needs after Tade reloads. No
 * loop: a refreshed page came from the machine, its copy gone.
 */
export async function behind(serving, quiet, told) {
  loadedFrom ||= (await servedVersion()) || serving
  if (serving !== loadedFrom) quiet() ? refreshShell() : told()
}

/**
 * Why a registration was refused: `untrusted` where https was refused the
 * worker by its certificate — the home network's, signed by this machine's own
 * authority, which this browser has not been told to trust (it still opens
 * the page, past its warning, and says *Not Secure*) — else `cannot`. The
 * first is fixed once, on this device, by installing that authority; the
 * second is the browser's own choice and nothing here changes it.
 */
export function refusedFor(err, protocol) {
  return protocol === 'https:' && err?.name === 'SecurityError' ? 'untrusted' : 'cannot'
}

/**
 * A new shell waiting, taken or said only where one is already in control: a
 * first install replaces nothing. A page that has just opened is quiet, so a
 * reload or a reopen is the new shell.
 */
function watch(reg, told, quiet) {
  pending(reg, told, quiet)
  reg.addEventListener('updatefound', () => {
    const coming = reg.installing
    if (coming === null) return
    coming.addEventListener('statechange', () => {
      if (coming.state === 'installed') pending(reg, told, quiet)
    })
  })
}

/** Everything this device keeps, gone — from the page, each half tried on its own. */
export async function forget() {
  if (!installable()) return
  try {
    const names = await self.caches.keys()
    await Promise.all(
      names.filter((name) => name.startsWith(CACHE_PREFIX)).map((name) => self.caches.delete(name)),
    )
  } catch {
    // A store that will not open holds nothing this page put there either.
  }
  try {
    const reg = await registered()
    await reg?.unregister()
  } catch {
    // Already gone, or never there.
  }
}
