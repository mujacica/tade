// Signing in to Away at this server's own address (Amir, 23 Dec: Away replaces
// the desk at `/`, one login): the server's own passkey login, the one the desk
// had, ending in the cookie that carries this browser's tade/1 session
// (`/api/session`, `@tade/web`'s `linked-door.ts`). Served at `/pair`, where an
// Away page with no session goes, so a server's Away has this one way in and
// no pairing code at all.
//
// The browser keeps its own device key here, as the desk's did (IndexedDB
// `tade-desk`, never extractable, never sent): a passkey enrols it or logs it
// in again (`/v1/desk/passkey`), and the key signs one fresh nonce for the
// session (`/v1/sessions/challenge`), which `/api/session` turns into the
// cookie by the server's own checks — 204, the token never in a body.

import { answerOf, refusedBy, requestIn, textOf } from '/desk/passkey.js'

/** One element, with text as text. */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag)
  for (const [name, value] of Object.entries(attrs)) {
    if (value === false || value === null || value === undefined) continue
    if (name.startsWith('on')) el.addEventListener(name.slice(2), value)
    else el.setAttribute(name, value === true ? '' : String(value))
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue
    el.append(child instanceof Node ? child : document.createTextNode(String(child)))
  }
  return el
}

async function post(path, body) {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  })
  // JSON where the answer says it is; one that says so and is not throws, and the page says why.
  const json = response.headers.get('content-type')?.includes('json') ? await response.json() : null
  return { status: response.status, json }
}

// --- this browser's device key, as the desk kept it ---

function store() {
  return new Promise((resolve, reject) => {
    const asked = indexedDB.open('tade-desk', 1)
    asked.onupgradeneeded = () => asked.result.createObjectStore('device')
    asked.onsuccess = () => resolve(asked.result)
    asked.onerror = () => reject(asked.error)
  })
}

async function held(op, value) {
  const db = await store()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('device', op === 'get' ? 'readonly' : 'readwrite')
    const os = tx.objectStore('device')
    const asked = op === 'get' ? os.get('me') : op === 'put' ? os.put(value, 'me') : os.delete('me')
    asked.onsuccess = () => resolve(asked.result ?? null)
    asked.onerror = () => reject(asked.error)
  })
}

/** A new key pair: Ed25519 where the browser makes one, P-256 where it does not. */
async function makeKey() {
  const tried = []
  for (const algorithm of [{ name: 'Ed25519' }, { name: 'ECDSA', namedCurve: 'P-256' }]) {
    let pair
    try {
      pair = await crypto.subtle.generateKey(algorithm, false, ['sign', 'verify'])
    } catch (error) {
      // Not made here: the next is tried, and what each said goes with the failure.
      tried.push(`${algorithm.name}: ${error?.message ?? error}`)
      continue
    }
    const spki = await crypto.subtle.exportKey('spki', pair.publicKey)
    return { algorithm, privateKey: pair.privateKey, publicKey: textOf(spki) }
  }
  throw new Error(`this browser can make no key the server takes (${tried.join('; ')})`)
}

async function signWith(me, text) {
  const params =
    me.algorithm.name === 'ECDSA' ? { name: 'ECDSA', hash: 'SHA-256' } : { name: 'Ed25519' }
  const signature = await crypto.subtle.sign(params, me.privateKey, new TextEncoder().encode(text))
  return textOf(signature)
}

function browserLabel() {
  const ua = navigator.userAgent
  const browser = /Firefox\//.test(ua)
    ? 'Firefox'
    : /Edg\//.test(ua)
      ? 'Edge'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'a browser'
  const on = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Mac OS X/.test(ua)
          ? 'Mac'
          : /Windows/.test(ua)
            ? 'Windows'
            : /Linux/.test(ua)
              ? 'Linux'
              : ''
  return on ? `${browser} on ${on}` : browser
}

/**
 * The cookie, from this browser's key: one fresh nonce signed, handed to
 * `/api/session`. True once it is set; the server's word where it is not.
 */
async function cookieFor(me) {
  const asked = await post('/v1/sessions/challenge', { device: me.device })
  if (asked.status !== 200) return asked.json?.why ?? 'device'
  const nonce = asked.json.nonce
  const proof = `tade/1 session\n${location.origin}\n${me.device}\n${nonce}`
  const set = await post('/api/session', {
    device: me.device,
    nonce,
    signature: await signWith(me, proof),
  })
  return set.status === 204 ? true : (set.json?.said ?? set.json?.why ?? `answered ${set.status}`)
}

/** The passkey, asked; this browser's key enrolled or logged in again by it. */
async function passkeyLogin() {
  const options = await post('/v1/desk/passkey/options', {})
  if (options.status !== 200) throw new Error(options.json?.why ?? 'the server set no challenge')
  let made
  try {
    made = await navigator.credentials.get({ publicKey: requestIn(options.json.options) })
  } catch (error) {
    throw new Error(refusedBy(error))
  }
  const me = await held('get')
  const key = await makeKey()
  const done = await post('/v1/desk/passkey', {
    ceremony: options.json.ceremony,
    assertion: answerOf(made, 'get'),
    key: key.publicKey,
    label: browserLabel(),
    ...(me ? { device: me.device } : {}),
  })
  if (done.status !== 201) throw new Error('That passkey did not sign you in.')
  // Kept again only where the server enrolled a new device; one logged in again keeps its key.
  if (me?.device !== done.json.device) {
    const kept = {
      device: done.json.device,
      user: done.json.user,
      algorithm: key.algorithm,
      privateKey: key.privateKey,
    }
    await held('put', kept)
    return kept
  }
  return me
}

/**
 * Where the page goes once the cookie is set: back where it was sent from
 * (`?to=`, only ever a path of this origin's), else Away's `/`.
 */
function back() {
  const to = new URLSearchParams(location.search).get('to') ?? '/'
  return to.startsWith('/') && !to.startsWith('//') ? to : '/'
}

async function signIn() {
  // Inside a login this browser still holds, its key alone sets the cookie: no passkey asked.
  // A key this browser could not read is said under the press, and the passkey makes a new one.
  const said = h('p', { class: 'quiet', role: 'status' })
  let me = null
  try {
    me = await held('get')
  } catch (error) {
    said.textContent = `This browser’s own key could not be read: ${error?.message ?? error}.`
  }
  if (me !== null && (await cookieFor(me)) === true) return location.replace(back())
  const press = h('button', { class: 'btn main wide', type: 'button' }, 'Sign in with my passkey')
  press.addEventListener('click', async () => {
    press.disabled = true
    said.textContent = ''
    try {
      const signed = await passkeyLogin()
      const set = await cookieFor(signed)
      if (set !== true) throw new Error(`The server did not let this browser in: ${set}.`)
      location.replace(back())
    } catch (error) {
      said.textContent = error?.message ?? String(error)
      press.disabled = false
    }
  })
  const main = h(
    'main',
    { class: 'outside login' },
    h('i', { class: 'login-brand', 'aria-hidden': 'true' }),
    h('div', {}, h('h1', {}, 'Your Tade'), h('p', { class: 'quiet' }, location.host)),
    press,
    said,
  )
  document.body.replaceChildren(main)
}

void signIn()
