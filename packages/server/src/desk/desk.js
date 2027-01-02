// The desk on `tade/1` (design §8.4, §8.5): the same client local Tade runs
// (`/desk/client.js` is `@tade/protocol`'s own, its types stripped as served),
// the away view's passkey ceremonies (`/desk/passkey.js`), and a page that
// reads every conversation the person may see and carries any of them on.
//
// A browser is a device like any other: it makes its own key pair here
// (WebCrypto, the private half never extractable and never sent), logs in with
// its person's passkey to be enrolled, and mints its sessions by signing for as
// long as that login lasts (`passkey_hours`) — closing the tab and coming back
// inside it asks for nothing. Once it runs out the server mints nothing more
// (`LOGIN_LAPSED`), and the passkey logs this same browser in again. Inside a
// login nothing asks for the passkey again: an act that cannot be undone asks
// for one more press in the `confirm` sheet instead.
//
// Three pages: `/setup#k=…` makes the owner's passkey (wizard step 1),
// `/link#CODE` approves a device's code (`/link#t=…` is an account's link button,
// `link-account.js`), and everything else is the desk —
// `/desk/tasks/<project>/<task>` (what a boxed commit's `Tade-Session:` names)
// the desk opened on that task's agent.

import { attentionAfter, countShown, notify } from '/desk/attention.js'
import { LinkClient, LOGIN_LAPSED, newKey } from '/desk/client.js'
import {
  agentsOf,
  conversationTitleOf,
  keyedThreadOf,
  MARK_LOOK,
  MARK_WORDS,
  nameOf,
  placeFrom,
} from '/desk/for-you.js'
import { agoOf, forYouScreens, searchOf } from '/desk/for-you-view.js'
import { grantsScreen } from '/desk/grants-view.js'
import { intakeScreen } from '/desk/intake-view.js'
import { nodesScreen } from '/desk/nodes-view.js'
import { answerOf, creationIn, refusedBy, requestIn, textOf } from '/desk/passkey.js'
import { joinPage, peopleScreen, youScreen } from '/desk/people-view.js'
import { mountRail } from '/desk/rail-view.js'
import { recordsScreen } from '/desk/records-view.js'
import { settingsScreen } from '/desk/settings-view.js'
import { setupScreens } from '/desk/setup-view.js'
import { sharesScreen } from '/desk/shares-view.js'
import { shownCard } from '/desk/shown-view.js'

const main = document.getElementById('main')
const stateChip = document.getElementById('state')
const nav = document.getElementById('nav')
const tabs = document.getElementById('tabs')
const more = document.getElementById('more')

/** Make an element: `h('li', {class: 'x'}, 'text', child)`. Text is always text, never markup. */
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

function show(...children) {
  // Putting back what is already shown would detach it, and a box typed in would lose its focus.
  const same =
    children.length === main.childNodes.length &&
    children.every((child, at) => child === main.childNodes[at])
  if (!same) main.replaceChildren(...children)
}

/**
 * A POST to the server. With `ms`, one that has not answered by then is
 * thrown as that, in words, rather than waited on for as long as the browser
 * likes.
 */
async function post(path, body, token, ms) {
  let response
  try {
    response = await fetch(path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body ?? {}),
      ...(ms ? { signal: AbortSignal.timeout(ms) } : {}),
    })
  } catch (error) {
    if (error?.name === 'TimeoutError')
      throw new Error(`The server did not answer within ${Math.round(ms / 1000)} seconds.`)
    throw new Error(`The server could not be reached: ${error?.message ?? error}`)
  }
  return { status: response.status, json: await response.json().catch(() => null) }
}

// --- this browser's device key, kept in IndexedDB ---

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
  for (const algorithm of [{ name: 'Ed25519' }, { name: 'ECDSA', namedCurve: 'P-256' }]) {
    try {
      const pair = await crypto.subtle.generateKey(algorithm, false, ['sign', 'verify'])
      const spki = await crypto.subtle.exportKey('spki', pair.publicKey)
      return { algorithm, privateKey: pair.privateKey, publicKey: textOf(spki) }
    } catch {
      // Not made here: try the next.
    }
  }
  throw new Error('this browser can make no key the server takes')
}

async function signWith(me, text) {
  const params =
    me.algorithm.name === 'ECDSA' ? { name: 'ECDSA', hash: 'SHA-256' } : { name: 'Ed25519' }
  const signature = await crypto.subtle.sign(params, me.privateKey, new TextEncoder().encode(text))
  return textOf(signature)
}

/**
 * A bearer session for the desk's own HTTP routes, minted the way the client
 * mints one; null where none is. A login that ran out puts the passkey in front
 * of the person (`lapsed`) rather than answering as if nobody were signed in.
 */
async function sessionOf(me) {
  const asked = await post('/v1/sessions/challenge', { device: me.device })
  if (asked.status !== 200) return null
  const proof = `tade/1 session\n${location.origin}\n${me.device}\n${asked.json.nonce}`
  const minted = await post('/v1/sessions', {
    device: me.device,
    nonce: asked.json.nonce,
    signature: await signWith(me, proof),
  })
  if (minted.status === 401 && minted.json?.why === 'login_lapsed') lapsed()
  return minted.status === 201 ? minted.json.token : null
}

/** The link this page has open, if any: what a login running out closes. */
let linked = null

/**
 * This browser's passkey login ran out (`passkey_hours`): the link is closed,
 * and the passkey logs this same browser in again, back where the page was.
 */
function lapsed() {
  if (signingIn) return
  linked?.close()
  linked = null
  nav.hidden = true
  void signInPage(
    'Your sign-in ran out. Sign in with your passkey to carry on where you were.',
    async () => location.reload(),
  )
}

// --- passkey ceremonies: the login, and approving a link code; never an act of a login ---

async function proveFor(challengePath) {
  const asked = await post(challengePath, {})
  if (asked.status !== 200) throw new Error(asked.json?.why ?? 'the server set no challenge')
  let made
  try {
    made = await navigator.credentials.get({ publicKey: requestIn(asked.json.options) })
  } catch (error) {
    throw new Error(refusedBy(error))
  }
  return { asked: asked.json, ceremony: asked.json.ceremony, assertion: answerOf(made, 'get') }
}

// --- the two pages: making the owner's passkey, and approving a link code ---

async function setupPage() {
  const secret = new URLSearchParams(location.hash.slice(1)).get('k')
  history.replaceState(null, '', '/setup')
  const said = h('p', { class: 'said', role: 'alert' })
  const button = h('button', { class: 'primary' }, 'Make my passkey')
  button.addEventListener('click', async () => {
    button.disabled = true
    said.textContent = ''
    try {
      const asked = await post('/v1/owner/passkey/options', { setup: secret })
      if (asked.status !== 200)
        throw new Error('This setup link was used already, or is not this server’s.')
      // This browser's own key, made first: the passkey made next signs it in
      // there and then (`desk.ts`), so the desk asks for no second press.
      const key = await makeKey()
      let made
      try {
        made = await navigator.credentials.create({ publicKey: creationIn(asked.json.options) })
      } catch (error) {
        throw new Error(refusedBy(error))
      }
      const done = await post('/v1/owner/passkey', {
        setup: secret,
        ceremony: asked.json.ceremony,
        credential: answerOf(made, 'create'),
        key: key.publicKey,
        label: browserLabel(),
      })
      if (done.status !== 201) throw new Error(done.json?.why ?? 'The passkey was not taken.')
      if (done.json?.device) {
        await held('put', {
          device: done.json.device,
          user: done.json.user,
          algorithm: key.algorithm,
          privateKey: key.privateKey,
        })
        history.replaceState(null, '', '/?v=setup')
        return deskPage('setup')
      }
      // An older server made the passkey but signed nothing in: sign in the usual way, onto Setup.
      history.replaceState(null, '', '/?v=setup')
      return signInPage('Your passkey is made. Sign in with it to set up the rest.', () =>
        deskPage('setup'),
      )
    } catch (error) {
      said.textContent = error.message
      button.disabled = false
    }
  })
  show(
    h(
      'div',
      { class: 'card center' },
      h('p', { class: 'step-n' }, 'Your server'),
      h('h2', {}, 'Make your passkey'),
      h(
        'p',
        { class: 'why' },
        'It signs you in here and approves every device you link. This link works once.',
      ),
      // A passkey is held to the name it is made at, and a quick tunnel's goes when it starts again.
      location.hostname.endsWith('.trycloudflare.com')
        ? h(
            'p',
            { class: 'why' },
            'This address is temporary. A passkey works only at the address it is made at, so you will make another once your server has a lasting name. To make only one, set the name first: run the installer again with --origin https://your.name --caddy.',
          )
        : null,
      secret
        ? button
        : h(
            'p',
            { class: 'said' },
            'This page needs the setup link the server wrote, with its secret.',
          ),
      said,
    ),
  )
}

async function linkPage() {
  const code = location.hash.slice(1).toUpperCase()
  const said = h('p', { class: 'said' })
  if (!/^[B-Z]{4}-[B-Z]{4}$/.test(code)) {
    show(
      h(
        'div',
        { class: 'card center' },
        h('h2', {}, 'Link a device'),
        h('p', { class: 'said' }, 'This page needs the code the device printed: /link#ABCD-EFGH'),
      ),
    )
    return
  }
  const button = h('button', { class: 'primary' }, 'Approve with my passkey')
  button.addEventListener('click', async () => {
    button.disabled = true
    said.textContent = ''
    try {
      const proved = await proveFor(`/v1/devices/link/${code}/challenge`)
      const done = await post(`/v1/devices/link/${code}/approve`, {
        ceremony: proved.ceremony,
        assertion: proved.assertion,
      })
      // A 429 is the door's, answered before the code is claimed, so the code is still waiting.
      if (done.status === 429)
        throw new Error(
          'Not approved yet: too many tries from here. The code is still waiting — press again in a minute.',
        )
      if (done.status !== 201)
        throw new Error('Not approved: the code is gone now, so ask the device for a new one.')
      show(
        h(
          'div',
          { class: 'card center' },
          h('h2', {}, `${done.json.label} is linked`),
          h(
            'p',
            {},
            'It can read and carry on your conversations now. Revoke it under You if it is ever lost.',
          ),
          h('a', { href: '/' }, 'Open the desk'),
        ),
      )
    } catch (error) {
      said.textContent = error.message
      button.disabled = false
    }
  })
  show(
    h(
      'div',
      { class: 'card center' },
      h('h2', {}, 'Link a device'),
      h('p', { class: 'code' }, code),
      h('p', {}, 'Approve only if the device in front of you shows this code and this key:'),
      h('p', { class: 'mono', id: 'fingerprint' }, '…'),
      button,
      said,
    ),
  )
  // What is being approved comes with the challenge; asking for it here sets one, which the press asks for again.
  const peek = await post(`/v1/devices/link/${code}/challenge`)
  const fingerprint = document.getElementById('fingerprint')
  if (peek.status === 200)
    fingerprint.textContent = `${peek.json.label} (${peek.json.kind}) · key ${peek.json.fingerprint}`
  else if (peek.status === 429) {
    // Held at the door, not gone: with no key to compare there is nothing to approve yet.
    fingerprint.textContent =
      'Too many tries from here: the code may still be waiting, so reload this page in a minute.'
    button.disabled = true
  } else {
    fingerprint.textContent = 'No such code is waiting: it was approved, refused or ran out.'
    button.disabled = true
  }
}

/** Whether the sign-in card is up: a second lapse while it is says nothing new. */
let signingIn = false

/**
 * Sign this browser in, then carry on with `then` — the desk where nothing else
 * was waiting. A browser that has its device already logs that same device in
 * again, so a login running out never adds a device; the key made here is used
 * only where the server enrols a new one.
 */
/** This browser signed in with its passkey, its device key kept; throws in words where it was not. */
async function passkeySignIn() {
  const me = await held('get')
  const key = await makeKey()
  const proved = await proveFor('/v1/desk/passkey/options')
  const done = await post('/v1/desk/passkey', {
    ceremony: proved.ceremony,
    assertion: proved.assertion,
    key: key.publicKey,
    label: browserLabel(),
    ...(me ? { device: me.device } : {}),
  })
  if (done.status !== 201) throw new Error('That passkey did not sign you in.')
  if (me?.device !== done.json.device)
    await held('put', {
      device: done.json.device,
      user: done.json.user,
      algorithm: key.algorithm,
      privateKey: key.privateKey,
    })
}

async function signInPage(why, then = deskPage) {
  signingIn = true
  const said = h('p', { class: 'said' }, why ?? '')
  const button = h('button', { class: 'primary' }, 'Sign in with my passkey')
  button.addEventListener('click', async () => {
    button.disabled = true
    said.textContent = ''
    try {
      await passkeySignIn()
      signingIn = false
      await then()
    } catch (error) {
      said.textContent = error.message
      button.disabled = false
    }
  })
  show(
    h(
      'div',
      { class: 'card center' },
      h('h2', {}, 'Your Tade'),
      h('p', {}, 'Every conversation you have with Tade and its agents, from anywhere.'),
      button,
      said,
    ),
  )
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
          : 'A browser'
  const on = /iPhone|iPad/.test(ua)
    ? 'iOS'
    : /Android/.test(ua)
      ? 'Android'
      : /Mac OS X/.test(ua)
        ? 'macOS'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Linux/.test(ua)
            ? 'Linux'
            : ''
  return `${browser}${on ? ` on ${on}` : ''}`
}

// --- the desk ---

const STATES = {
  open: 'linked',
  connecting: 'connecting…',
  offline: 'offline — what you say waits',
  revoked: 'revoked',
  closed: 'closed',
}

/** The views a tab on a phone opens; every other is under More. */
const TABS = ['inbox', 'tade', 'agents', 'projects']

/** One of the page's icons (`desk.html`'s sprite), by name. */
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('class', 'i')
  svg.setAttribute('aria-hidden', 'true')
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use')
  use.setAttribute('href', `#i-${name}`)
  svg.append(use)
  return svg
}

/**
 * One more press before an act that cannot be undone, or that changes more
 * than the press says: the confirm sheet, naming what changes and what does
 * not. Answers whether it was given; Escape, the backdrop and the other button
 * all say no.
 */
function confirmAct({
  title,
  from,
  to,
  note,
  bullets = [],
  yes,
  no = 'Keep it as it is',
  tone = 'danger',
}) {
  const sheet = document.getElementById('confirm')
  document.getElementById('confirm-h').textContent = title
  const what = document.getElementById('confirm-what')
  what.replaceChildren(
    ...[
      from ? h('span', { class: 'from' }, from) : null,
      to ? h('span', { class: 'to' }, to) : null,
      note ? h('span', { class: 'dim' }, note) : null,
    ].filter(Boolean),
  )
  what.dataset.tone = tone
  what.hidden = what.childNodes.length === 0
  document.getElementById('confirm-bul').replaceChildren(...bullets.map((one) => h('li', {}, one)))
  const press = document.getElementById('confirm-yes')
  press.textContent = yes
  press.className = tone
  document.getElementById('confirm-no').textContent = no
  sheet.returnValue = ''
  return new Promise((resolve) => {
    sheet.addEventListener('close', () => resolve(sheet.returnValue === 'yes'), { once: true })
    sheet.showModal()
  })
}

/** A sheet closes when its backdrop is pressed, as Escape closes it. */
for (const sheet of document.querySelectorAll('dialog.sheet'))
  sheet.addEventListener('click', (event) => {
    if (event.target === sheet) sheet.close('')
  })

/**
 * Who said a message, in words: you, your Tade, an agent by its task's name, or
 * whoever a surface named — never a server's own id for them.
 */
function whoSaid(m, user) {
  if (m.author === user) return 'You'
  if (m.author === `orchestrator:${user}` || m.role === 'tade') return 'Tade'
  if (m.author.startsWith('agent:')) return nameOf(m.author.slice('agent:'.length))
  return m.author
}

/**
 * The platform a message came from, by its surface (`slack:T…/C…/…`, as
 * `@tade/integrations-core`'s `surfaceOf` spells one): `slack`; null for one
 * of Tade's own (`server`, `desk`, `phone`).
 */
function platformOf(surface) {
  const found = /^([a-z][a-z0-9-]{0,31}):[^/]+\/./.exec(surface ?? '')
  return found ? found[1] : null
}

/** The project a task's thread is of (`thread:<project>/<name>`, or by its key); null for any other. */
function projectOfThread(conversation) {
  const found = /^thread:(?:task:)?([a-z0-9][a-z0-9._-]*)\/[a-z0-9]/.exec(conversation)
  return found ? found[1] : null
}

function streamOf(conversation) {
  return conversation.startsWith('thread:')
    ? `thread/${conversation.slice(7)}`
    : `conversation/${conversation}`
}

/** The task `/desk/tasks/<project>/<task>` names, as the server reads it (`desk-tasks.ts`); null otherwise. */
function taskOfPage(path) {
  const page = '/desk/tasks/'
  if (!path.startsWith(page)) return null
  const parts = path.slice(page.length).split('/')
  if (parts.length < 2) return null
  try {
    const decoded = parts.map(decodeURIComponent)
    if (
      decoded.some((part) => part === '' || part === '.' || part === '..' || /[/\\\0]/.test(part))
    )
      return null
    return decoded.join('/')
  } catch (err) {
    // An address that is not percent-encoded names no task; anything else is ours.
    if (err instanceof URIError) return null
    throw err
  }
}

/**
 * Where a desk view is in Away, now that Away is this server's page at `/`
 * (Amir, 23 Dec): the server's own screens under `?v=server&at=…`, and the rest
 * — the Inbox, Tade, Agents, Projects — Away's own.
 */
function awayPathOf(start, task = null, step = null) {
  if (task !== null) return `/?t=${encodeURIComponent(task)}`
  const server = { setup: 'setup', people: 'people', me: 'you', you: 'you', nodes: 'nodes' }
  Object.assign(server, {
    records: 'records',
    grants: 'grants',
    intake: 'intake',
    settings: 'settings',
  })
  if (Object.hasOwn(server, start)) {
    const query = new URLSearchParams({ v: 'server', at: server[start] })
    if (step) query.set('s', step)
    return `/?${query}`
  }
  if (start === 'tade' || start === 'agents' || start === 'projects') return `/?v=${start}`
  return '/'
}

/**
 * Whether Away is this server's page now (`/api/session` answers there), and if
 * so, this browser into it: its key signs one nonce, the server sets the cookie,
 * and the page goes to where the desk would have been. False where Away is not
 * served here (an older server), and the desk is drawn as before.
 */
async function intoAway(me, start, task, step = null) {
  const asked = await post('/v1/sessions/challenge', { device: me.device })
  if (asked.status !== 200) return false
  const proof = `tade/1 session\n${location.origin}\n${me.device}\n${asked.json.nonce}`
  const set = await post('/api/session', {
    device: me.device,
    nonce: asked.json.nonce,
    signature: await signWith(me, proof),
  })
  if (set.status === 404) return false
  if (set.status !== 204) {
    if (set.json?.said === 'login_lapsed') lapsed()
    return set.json?.said === 'login_lapsed'
  }
  location.replace(awayPathOf(start, task, step))
  return true
}

async function deskPage(start = 'tade', task = null, returned = null) {
  const me = await held('get')
  if (!me) return signInPage()
  // Away is this server's page where it serves one: the desk hands over to it.
  // A return from GitHub, Slack or OpenRouter is finished here first (`returned`).
  if (returned === null && (await intoAway(me, start, task))) return
  nav.hidden = false
  // The server's own name, at the head of the sidebar and the More sheet: this page knows only itself.
  for (const at of document.querySelectorAll('#place, #more-place'))
    at.textContent = location.hostname
  const client = new LinkClient({
    url: location.origin,
    device: me.device,
    sign: (text) => signWith(me, text),
    caps: { streams: true, says: true, acts: true, terminal: false },
    why: { terminal: 'the desk shows conversations; a terminal is local Tade’s' },
    onState: async (state, why) => {
      stateChip.textContent = STATES[state] ?? state
      stateChip.className = `state is-${state}`
      if (why === LOGIN_LAPSED) return lapsed()
      if (state === 'revoked') {
        await held('delete')
        nav.hidden = true
        signInPage('This browser was revoked. Sign in again to link it anew.')
      }
    },
  })
  linked = client
  client.connect()

  const user = me.user
  /** Every conversation's newest message, as the `conversations` stream says. */
  const heads = new Map([[`orchestrator:${user}`, null]])
  /**
   * A thread that is no task's, by its key, as its person's own Tade titled it
   * (a `thread` read): the conversations stream carries only its key.
   */
  const titles = new Map()
  const titleAsked = new Set()
  const titleOf = (conversation) => conversationTitleOf(conversation, user, titles)
  /** Ask once for a keyed thread's title; until it answers, or where it cannot, its key stands. */
  function askTitle(conversation) {
    const key = keyedThreadOf(conversation)
    if (key === null || titleAsked.has(key)) return
    titleAsked.add(key)
    client
      .read('here', {
        name: 'thread',
        task: 'here',
        n: null,
        query: `thread=${encodeURIComponent(key)}`,
      })
      .then((readed) => {
        const named = readed.body ? JSON.parse(readed.body)?.thread?.title : null
        if (typeof named !== 'string' || named.trim() === '') return
        titles.set(key, named)
        drawList()
        if (open === conversation) title.textContent = titleOf(open)
      })
      // A Tade that shows no threads, or a read that failed: the key stays the title, and why is said.
      .catch((err) =>
        console.warn(`The desk could not read the title of ${key}: ${err?.message ?? err}`),
      )
  }
  const tasks = new Map()
  let open = task ? `agent:${task}` : `orchestrator:${user}`
  let openSub = null
  let view = 'tade'
  /** Whether a row was pressed, so a phone shows its pane rather than the list. */
  let picked = task !== null
  // Where the page is — a view, the projects it is filtered to, the project open —
  // said in its address (`for-you.js`), so a link, a reload and Back keep it.
  let place = placeFrom(location.search)
  if (task !== null) start = 'agents'
  else if (start === 'tade') start = place.view

  // --- a conversation, in the pane: Tade's and every agent's ---

  const messages = h('div', { class: 'messages', 'aria-live': 'polite' })
  const title = h('h2')
  const words = h('textarea', { placeholder: 'Say something…', 'aria-label': 'Say something' })
  const said = h('p', { class: 'said' })
  const form = h(
    'form',
    { class: 'say' },
    words,
    h('button', { class: 'primary send', type: 'submit', 'aria-label': 'Send' }, icon('up')),
  )
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    const text = words.value.trim()
    if (!text) return
    words.value = ''
    said.textContent = ''
    try {
      await client.say(open, text, newKey())
    } catch (error) {
      words.value = text
      said.textContent = error.message
      return
    }
    // Said, and kept — but nothing answers while the server's own Tade is not running: say so, once.
    if (open === `orchestrator:${user}`)
      await client.glance().catch((error) => {
        said.textContent = `Sent and kept, but nothing will answer yet: ${error.message}`
      })
  })
  words.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      form.requestSubmit()
    }
  })
  // The desk's own HTTP routes, with a session minted for each ask.
  const authed = {
    get: async (path) => {
      const token = await sessionOf(me)
      const got = token
        ? await fetch(path, { headers: { authorization: `Bearer ${token}` } })
        : null
      return got?.ok ? got.json() : null
    },
    /** A read whose refusal is said: its status, and the server's answer. */
    read: async (path) => {
      const token = await sessionOf(me)
      if (!token) return { status: 401, json: { why: 'not signed in' } }
      const got = await fetch(path, { headers: { authorization: `Bearer ${token}` } })
      // A body that says it is JSON and is not throws, and the screen says so.
      const json = got.headers.get('content-type')?.includes('json') ? await got.json() : null
      return { status: got.status, json }
    },
    /** A press as the session; `ms` is how long it is waited for, where it is not the browser's own. */
    post: async (path, body, ms) => post(path, body, await sessionOf(me), ms),
    /** A file fetched with the session, as a `blob:` address this page can play; null where it was not. */
    blob: async (path) => {
      const token = await sessionOf(me)
      const got = token
        ? await fetch(path, { headers: { authorization: `Bearer ${token}` } })
        : null
      return got?.ok ? URL.createObjectURL(await got.blob()) : null
    },
  }
  // What an agent's box showed — its previews and recordings — under its conversation (`shown-view.js`).
  const shownAt = h('div')
  const talkBody = h('div', { class: 'pane-body' }, messages, shownAt)
  const talkPane = h(
    'div',
    { class: 'pane' },
    h(
      'div',
      { class: 'pane-head' },
      h(
        'button',
        {
          class: 'icon back',
          type: 'button',
          'aria-label': 'Back',
          onclick: () => {
            picked = false
            drawSplit()
          },
        },
        icon('back'),
      ),
      title,
    ),
    talkBody,
    form,
    said,
  )

  // --- Tade: your conversation with the server's Tade, and the threads it holds; Agents: each agent's ---

  /**
   * The glance Agents tells live work from finished by: the Inbox's own
   * (`client.glance()`), the last one read — handed over when the Inbox reads
   * one, and read here when a task moves with no Inbox open. One that could
   * not be read leaves the last that could, and says why.
   */
  let agentsGlance = null
  let agentsGlanceSaid = null
  let agentsSettle = null
  /** Whether the finished agents' fold is open: kept across drawing. */
  let finishedOpen = false
  async function readAgents() {
    try {
      agentsGlance = await client.glance()
      agentsGlanceSaid = null
    } catch (error) {
      agentsGlanceSaid = error.message
    }
    drawList()
  }

  const tadeList = h('section', { class: 'list' })
  const agentList = h('section', { class: 'list' })
  const tadeView = h('div', { class: 'split' })
  const agentView = h('div', { class: 'split' })
  const agentNone = h(
    'div',
    { class: 'pane' },
    h('div', { class: 'pane-empty' }, 'Choose an agent to read its conversation and carry it on.'),
  )

  /** A row in a conversation list: pressed anywhere, its conversation opens in the pane. */
  function talkRow({ conversation, glyph, tone, name, age, line, meta = [] }) {
    return h(
      'div',
      {
        class: 'row',
        'data-conversation': conversation,
        'aria-current': conversation === open ? 'true' : null,
        onclick: (event) => {
          if (event.target.closest('.pill')) return
          picked = true
          choose(conversation)
        },
      },
      h('span', { class: `g t-${tone}`, 'aria-hidden': 'true' }, glyph),
      h('button', { class: 'title', type: 'button' }, name),
      h('span', { class: 'age' }, age),
      h('span', { class: 'line' }, line),
      meta.length > 0 ? h('span', { class: 'meta' }, ...meta) : null,
    )
  }

  function drawList() {
    const talks = [...heads.entries()]
      // An agent's is its own place; so is the orchestrator's, never a 'Tade' thread beside it.
      .filter(([conversation]) => !conversation.startsWith('agent:'))
      .filter(([conversation]) => conversation !== 'thread:general:here')
      .sort(([a, x], [b, y]) => {
        if (a === `orchestrator:${user}`) return -1
        if (b === `orchestrator:${user}`) return 1
        return (y?.seq ?? 0) - (x?.seq ?? 0)
      })
    tadeList.replaceChildren(
      h(
        'div',
        { class: 'list-head' },
        h('h1', {}, 'Tade'),
        h('span', { class: 'sub' }, 'the server’s own'),
      ),
      ...talks.map(([conversation, last]) => {
        const via = platformOf(last?.message?.surface)
        const project = projectOfThread(conversation)
        return talkRow({
          conversation,
          glyph: conversation.startsWith('thread:') ? '#' : '›',
          tone: conversation.startsWith('thread:') ? 'idle' : 'here',
          name: titleOf(conversation),
          age: agoOf(last?.ts),
          line: last?.message?.text ?? 'nothing said yet',
          // Begun on a platform (a Slack thread): marked with it, and its project a filter (THREADS.md §3.6).
          meta: [
            via ? h('span', { class: 'pill quiet' }, via) : null,
            project
              ? h(
                  'button',
                  {
                    class: 'pill proj',
                    type: 'button',
                    onclick: () => goTo({ ...place, view: 'project', project }),
                  },
                  project,
                )
              : null,
          ].filter(Boolean),
        })
      }),
    )
    // Every task the `tasks` stream told of, and every agent somebody spoke with, newest first.
    const agents = new Map()
    for (const [one, last] of tasks)
      agents.set(one, { seq: last.seq, ts: last.ts, type: last.type, text: null })
    for (const [conversation, last] of heads) {
      if (!conversation.startsWith('agent:') || last === null) continue
      const one = conversation.slice('agent:'.length)
      const known = agents.get(one)
      agents.set(one, {
        seq: Math.max(known?.seq ?? 0, last.seq ?? 0),
        ts: known && (known.seq ?? 0) > (last.seq ?? 0) ? known.ts : last.ts,
        type: known?.type ?? null,
        text: last.message?.text ?? null,
      })
    }
    const named = [...agents.entries()]
      .sort(([, a], [, b]) => (b.seq ?? 0) - (a.seq ?? 0))
      .map(([task, last]) => ({ task, ...last }))
    // Live and finished, told apart by the glance the Inbox reads: finished behind a fold.
    const split = agentsOf(named, agentsGlance)
    for (const at of document.querySelectorAll('[data-count="agents"]'))
      at.textContent = split.count ? String(split.count) : ''
    const agentRow = (one, finished) => {
      const [glyph, tone] = finished
        ? [one.type === 'task_done' ? '✓' : '–', one.type === 'task_done' ? 'done' : 'idle']
        : one.mark
          ? (MARK_LOOK[one.mark] ?? ['·', 'idle'])
          : ['⠿', 'work']
      return talkRow({
        conversation: `agent:${one.task}`,
        glyph,
        tone,
        name: one.title ?? nameOf(one.task),
        age: agoOf(one.ts),
        line:
          one.text ??
          (one.type
            ? one.type.replace(/_/g, ' ')
            : finished
              ? 'no longer running'
              : 'nothing said yet'),
        meta: [
          one.mark && !finished
            ? h('span', { class: `pill ${tone}` }, MARK_WORDS[one.mark] ?? one.mark)
            : null,
          one.unsure ? h('span', { class: 'pill quiet' }, 'cannot tell if running') : null,
          h(
            'button',
            {
              class: 'pill proj',
              type: 'button',
              onclick: () => goTo({ ...place, view: 'project', project: one.task.split('/')[0] }),
            },
            one.task.split('/')[0],
          ),
        ].filter(Boolean),
      })
    }
    const finishedFold =
      split.finished.length === 0
        ? null
        : h(
            'details',
            {
              class: 'finished',
              'data-group': 'finished',
              open: finishedOpen || split.finished.some((one) => `agent:${one.task}` === open),
              ontoggle: (event) => {
                finishedOpen = event.target.open
              },
            },
            h('summary', {}, `Finished · ${split.finished.length}`),
            ...split.finished.map((one) => agentRow(one, true)),
          )
    // `h` drops a child that is null; `replaceChildren` would draw it as the word "null".
    agentList.replaceChildren(
      ...[
        h(
          'div',
          { class: 'list-head' },
          h('h1', {}, 'Agents'),
          split.count !== null
            ? h(
                'span',
                { class: 'sub' },
                split.count === 0 ? 'none running' : `${split.count} running`,
              )
            : named.length > 0
              ? h('span', { class: 'sub' }, `${named.length}`)
              : null,
        ),
        agentsGlanceSaid
          ? h(
              'p',
              { class: 'said is-error', role: 'alert' },
              `What runs could not be read now: ${agentsGlanceSaid}`,
            )
          : null,
        ...(named.length === 0 && split.live.length === 0
          ? [
              h(
                'div',
                { class: 'empty' },
                h('p', { class: 'what' }, 'No agents yet'),
                h(
                  'p',
                  { class: 'muted' },
                  'Each piece of work your Tade starts shows here, newest first.',
                ),
                h(
                  'button',
                  { class: 'quiet', onclick: () => go('tade') },
                  'Ask Tade for something',
                ),
              ),
            ]
          : [
              split.live.length === 0
                ? h('p', { class: 'nothing' }, 'Nothing is running now.')
                : null,
              // Before a glance is read nothing is split, and a finished one says so by its own line.
              ...split.live.map((one) => agentRow(one, one.type === 'task_done')),
              finishedFold,
            ]),
      ].filter(Boolean),
    )
  }

  /** Tade's and Agents' two columns, the list and the conversation open, as they are now. */
  function drawSplit() {
    drawList()
    if (view === 'tade') {
      tadeView.replaceChildren(tadeList, talkPane)
      tadeView.classList.toggle('picked', picked)
    } else if (view === 'agents') {
      const agent = open.startsWith('agent:')
      agentView.replaceChildren(agentList, agent ? talkPane : agentNone)
      agentView.classList.toggle('picked', picked && agent)
    }
  }

  // --- Inbox, Projects and one project, and History (`for-you-view.js`), over `glance` ---

  /** The machine rail, once it is mounted below: what this server's Inbox count is handed to. */
  let rail = null
  /** What waited at the last count, so only what is new pulses and notifies (`attention.js`). */
  let noticed = null
  const screens = forYouScreens({
    h,
    icon,
    client,
    authed,
    place: () => place,
    go: (next) => goTo(next),
    openTask: (one) => {
      go('agents')
      picked = true
      choose(`agent:${one}`)
    },
    confirm: confirmAct,
    count: (n, items = []) => {
      // All clear in Tade's amber, as the window's Inbox tile (`inbox-tile.ts`).
      for (const at of document.querySelectorAll('[data-count="inbox"]')) {
        at.textContent = n > 0 ? String(n) : '✓'
        at.classList.toggle('clear', n === 0)
      }
      rail?.here(n)
      // The title, the icon, a pulse as something new arrives, and a notification
      // where this browser allowed one, as the away view says it (`attention.js`).
      countShown(n, null)
      // When it asks for the eye is the window's rule (`inbox-attention.js`):
      // nothing moves while the Inbox is in front of you.
      noticed = attentionAfter(noticed, items, Date.now(), {
        looking: view === 'inbox' && document.visibilityState === 'visible',
      })
      document.body.classList.toggle('inbox-arrived', noticed.pulsing)
      document.body.classList.toggle('inbox-reminded', noticed.kind === 'reminder')
      if (noticed.pulsing)
        setTimeout(
          () => document.body.classList.remove('inbox-arrived', 'inbox-reminded'),
          noticed.until - Date.now(),
        )
      if (noticed.came.length > 0)
        notify(noticed.came).catch((err) =>
          console.warn(`This browser would not show the notification: ${err?.message ?? err}`),
        )
    },
    glanced: (glance) => {
      agentsGlance = glance
      agentsGlanceSaid = null
      drawList()
    },
  })

  // The machine rail (R2, `rail-view.js`): this server, then your own linked
  // laptops, each drawn from its last report, and a press on one relayed down.
  rail = mountRail({
    h,
    get: authed.get,
    act: (verb, body) => client.act(verb, body),
    tell: (at, text, key) => client.tell(at, text, key),
    // A look at an agent there: its screen and conversation, relayed up as that laptop cleaned them.
    view: (at, task, seen) => client.view(at, task, seen),
    // A read of its own halves there: its agent's work, as its own route answers it, made there.
    read: (at, ask) => client.read(at, ask),
    confirm: confirmAct,
    newKey,
    main,
    back: () => go(view, false),
    ago: (at) => agoOf(at),
    // The laptop chosen is in the address (`?m=`), so a reload and a shared link keep it.
    initial: place.machine,
    // And the agent a link named on it (`/t/<task>?m=`, led here as `?a=`), opened there once.
    agent: new URLSearchParams(location.search).get('a') || null,
    moved: (id) => {
      place = { ...place, machine: id === 'here' ? null : id }
      const path = view === 'agents' ? location.pathname : '/'
      const address = `${path}${searchOf(place)}`
      if (address !== `${location.pathname}${location.search}`) history.pushState(null, '', address)
    },
  })

  /** Move to a place the address can say: its view, its filter, its project. */
  function goTo(next) {
    place = next
    go(next.view)
  }

  // --- Setup, guided (`setup-view.js`): each write an act of the signed-in session ---

  /**
   * A step's write, as the signed-in session: `proved` is told as it is sent
   * (no step asks for the passkey again), and `ms` is how long it is waited for.
   */
  async function setupWrite(_step, path, body, { proved: sent, ms } = {}) {
    const token = await sessionOf(me)
    if (!token) throw new Error('not signed in')
    sent?.()
    const done = await post(path, body, token, ms)
    if (done.status >= 300) throw new Error(done.json?.why ?? `the server answered ${done.status}`)
    return done.json
  }

  /** The server's settings, as `/v1/settings` answers them: All settings and Setup › Models read the same rows. */
  async function settingsRead(models = false) {
    const token = await sessionOf(me)
    if (!token) throw new Error('not signed in')
    const got = await fetch(models === true ? '/v1/settings?models=1' : '/v1/settings', {
      headers: { authorization: `Bearer ${token}` },
    })
    // An answer that is not JSON throws, and the screen says it.
    const json = await got.json()
    if (!got.ok) throw new Error(json?.why ?? `the server answered ${got.status}`)
    return json
  }

  /** One setting changed through the held Tade's one write: what it means, or a throw saying why not. */
  async function settingsWrite(path, value) {
    const token = await sessionOf(me)
    if (!token) throw new Error('not signed in')
    const done = await post('/v1/settings', { path, value }, token)
    if (done.status !== 200) throw new Error(done.json?.why ?? `the server answered ${done.status}`)
    return done.json.told
  }

  const setup = setupScreens({
    h,
    icon,
    origin: location.origin,
    count: (said, why = null) => {
      for (const at of document.querySelectorAll('[data-count="setup"]')) {
        at.textContent = said
        // Why there is no count, where the steps could not be read: on the row, for whoever points at it.
        if (why) at.parentElement?.setAttribute('title', why)
        else at.parentElement?.removeAttribute('title')
      }
    },
    read: async () => {
      const token = await sessionOf(me)
      const got = token
        ? await fetch('/v1/setup', { headers: { authorization: `Bearer ${token}` } }).catch(
            (error) => {
              // Said in the words `post` says it in, which Setup's restart waits through.
              throw new Error(`The server could not be reached: ${error?.message ?? error}`)
            },
          )
        : null
      return got?.ok ? got.json() : null
    },
    write: setupWrite,
    post: async (path, body, ms) => post(path, body, await sessionOf(me), ms),
    place: () => place,
    go: (next) => goTo(next),
    leave: (next) => {
      place = { ...place, step: null }
      go(next)
    },
    // Every other setting of the server, searchable: the foot of the board, never a sidebar row of its own.
    settings: () => chosen('settings'),
    // Setup › Models' "who uses which": the same rows and the same write as All settings.
    rows: { read: settingsRead, write: settingsWrite },
  })
  if (returned !== null) setup.returned(returned)

  // --- Intake (`intake-view.js`): requests from outside and each source's grant, for whoever manages the server ---

  const intake = intakeScreen({
    h,
    icon,
    authed,
    confirm: confirmAct,
    count: (n) => {
      for (const at of document.querySelectorAll('[data-count="intake"]'))
        at.textContent = n > 0 ? String(n) : ''
    },
  })
  // --- Grants (`grants-view.js`): who may work where, and Could … start here?, for whoever manages the server ---

  const grants = grantsScreen({ h, icon, authed, confirm: confirmAct })

  // --- Boxes & nodes (`nodes-view.js`): the fleet, your boxes on it, the environments, and Drain ---

  const nodes = nodesScreen({
    h,
    icon,
    authed,
    go: (next) => chosen(next),
    // Link a node is Setup's node step, where this machine's node and another one are linked: one way of linking.
    link: () => goTo({ ...place, view: 'setup', step: 'node' }),
    openTask: (one) => {
      go('agents')
      picked = true
      choose(`agent:${one}`)
    },
    // The sidebar's row and, on a phone, the More tab: a lost node is marked wherever Boxes & nodes can be reached from.
    count: (n) => {
      for (const at of document.querySelectorAll('[data-count="nodes"]'))
        at.textContent = n > 0 ? String(n) : ''
    },
  })

  // --- Records (`records-view.js`): the audit, Keeping, and Export & erase, for whoever manages the server ---

  const records = recordsScreen({ h, authed, confirm: confirmAct })

  // --- Shared (`shares-view.js`): what somebody here handed you, and your laptops' shares to hand on ---

  const shares = sharesScreen({
    h,
    authed,
    // Its row is shown once something is shared with you or by you: nobody else needs it.
    counted: (withYou, mine) => {
      for (const at of document.querySelectorAll('[data-view="shared"], [data-more="shared"]'))
        at.hidden = withYou === 0 && mine === 0
      for (const at of document.querySelectorAll('[data-count="shared"]'))
        at.textContent = withYou > 0 ? String(withYou) : ''
    },
  })
  shares.peek()

  // --- People and You (`people-view.js`): who uses the server, for whoever may change it; and yourself ---

  const people = peopleScreen({ h, icon, authed, confirm: confirmAct })
  const you = youScreen({
    h,
    icon,
    authed,
    confirm: confirmAct,
    device: me.device,
    here: location.hostname,
    go: (next, step = null) => (step ? goTo({ ...place, view: next, step }) : go(next)),
  })

  // Their rows are shown to a role that may see them; the server refuses anybody else whatever is shown.
  void authed.get('/v1/me').then((who) => {
    for (const at of document.querySelectorAll(
      '[data-view="intake"], [data-more="intake"], [data-view="grants"], [data-more="grants"], [data-view="records"], [data-more="records"]',
    ))
      at.hidden = who?.may?.manage !== true
    for (const at of document.querySelectorAll('[data-view="people"], [data-more="people"]'))
      at.hidden = who?.may?.manage !== true && who?.may?.invite !== true
    // Whoever may start work is placed on a node; a viewer is not, and sees none.
    const placed = who?.may?.manage === true || (who?.role !== 'viewer' && who?.role != null)
    for (const at of document.querySelectorAll('[data-view="nodes"], [data-more="nodes"]'))
      at.hidden = !placed
    if (who?.may?.manage === true) intake.peek()
    if (placed) nodes.peek()
    // Setting the server up is an owner's or an admin's (`setup.ts`): only they see its row, which
    // says how far it is. A member keeps their own key on You, and a viewer nothing.
    for (const at of document.querySelectorAll('[data-view="setup"], [data-more="setup"]'))
      at.hidden = who?.may?.settings !== true
    if (who?.may?.settings === true) setup.peek()
  })

  // --- Settings (`settings-view.js`): the server's own config, each change an act of the session ---

  const settings = settingsScreen({
    h,
    icon,
    read: settingsRead,
    write: settingsWrite,
    history: async (path) => {
      const got = await authed.read(`/v1/settings?history=${encodeURIComponent(path)}`)
      if (got.status !== 200) throw new Error(got.json?.why ?? `the server answered ${got.status}`)
      return got.json
    },
    // Intake, Grants and People are pages of their own: a list of people is a page, not a row.
    go: (next) => chosen(next),
    // Nothing matched: your Tade here is offered the words, typed in its box and not sent.
    ask: (asked) => {
      chosen('tade')
      words.value = asked
      words.focus()
    },
    back: () => chosen('setup'),
    // Settings › Updates (`updates-view.js`): the server's owner and admins update and restart it.
    updates: {
      read: () => authed.read('/v1/updates'),
      press: (act, body) => authed.post(`/v1/updates/${act}`, body, 60_000),
      confirm: confirmAct,
    },
  })

  function choose(conversation) {
    open = conversation
    openSub?.close()
    shownAt.replaceChildren(
      ...(conversation.startsWith('agent:')
        ? [shownCard({ h, authed, task: conversation.slice('agent:'.length) }).card]
        : []),
    )
    messages.replaceChildren()
    title.textContent = titleOf(conversation)
    drawSplit()
    openSub = client.subscribe(streamOf(conversation), null, {
      item: (item) => {
        if (!item.message) return
        const m = item.message
        messages.append(
          h(
            'div',
            { class: `message ${m.role}` },
            h(
              'div',
              { class: 'who' },
              [
                whoSaid(m, user),
                m.surface === 'desk' ? null : `on ${m.surface}`,
                item.ts.slice(11, 16),
              ]
                .filter(Boolean)
                .join(' · '),
            ),
            m.text ?? '(no longer kept)',
          ),
        )
        talkBody.scrollTop = talkBody.scrollHeight
      },
      resync: () => messages.replaceChildren(),
      refused: (why) => messages.replaceChildren(h('p', { class: 'said' }, why)),
    })
  }

  /** The view open, lit wherever it can be chosen: its sidebar row, its tab, or More. */
  function light(lit) {
    for (const button of nav.querySelectorAll('[data-view]'))
      button.setAttribute('aria-current', button.dataset.view === lit ? 'page' : 'false')
    const tab = TABS.includes(lit) ? lit : 'more'
    for (const button of tabs.querySelectorAll('[data-tab]'))
      button.setAttribute('aria-current', button.dataset.tab === tab ? 'page' : 'false')
    for (const button of more.querySelectorAll('[data-more]'))
      button.setAttribute('aria-current', button.dataset.more === lit ? 'page' : 'false')
  }

  function go(next, remember = true) {
    view = next
    place = { ...place, view: next }
    // A task's own page keeps its address while its agent's conversation is open.
    const path = view === 'agents' ? location.pathname : '/'
    const address = `${path}${searchOf(place)}`
    if (remember && address !== `${location.pathname}${location.search}`)
      history.pushState(null, '', address)
    if (view !== 'setup') {
      place = { ...place, step: null }
      setup.close()
    }
    // All settings is at the foot of Setup, so Setup is lit while it is open.
    light(view === 'project' ? 'projects' : view === 'settings' ? 'setup' : view)
    // Tade is your own conversation first: an agent's goes back to Agents.
    if (view === 'tade') {
      picked = true
      if (open.startsWith('agent:')) choose(`orchestrator:${user}`)
    }
    show(
      screens.open(view) ??
        (view === 'tade'
          ? tadeView
          : view === 'agents'
            ? agentView
            : view === 'setup'
              ? setup.open()
              : view === 'settings'
                ? settings.open()
                : view === 'intake'
                  ? intake.open()
                  : view === 'grants'
                    ? grants.open()
                    : view === 'nodes'
                      ? nodes.open()
                      : view === 'records'
                        ? records.open()
                        : view === 'people'
                          ? people.open()
                          : view === 'shared'
                            ? shares.open()
                            : you.open()),
    )
    if (view === 'tade' || view === 'agents') drawSplit()
  }

  /** A view chosen from the sidebar, a tab or More, as it is first met: Setup on its first screen. */
  function chosen(next) {
    // A view of this server's own: no laptop is chosen on the rail any more.
    place = { ...place, step: null, machine: null }
    if (next === 'agents' && !open.startsWith('agent:')) picked = false
    if (next !== 'tade' && next !== 'agents') picked = false
    go(next)
  }
  nav.onclick = (event) => {
    const next = event.target.closest('[data-view]')?.dataset.view
    if (next) chosen(next)
  }
  tabs.onclick = (event) => {
    const next = event.target.closest('[data-tab]')?.dataset.tab
    if (next === 'more') more.showModal()
    else if (next) chosen(next)
  }
  more.addEventListener('close', () => {
    const next = more.returnValue
    more.returnValue = ''
    if (next) chosen(next)
  })
  window.addEventListener('popstate', () => {
    place = placeFrom(location.search)
    go(place.view, false)
    rail?.choose(place.machine)
  })

  client.subscribe('conversations', null, {
    item: (item) => {
      if (!item.message) return
      heads.set(item.message.conversation, item)
      askTitle(item.message.conversation)
      drawList()
    },
    resync: () => heads.clear(),
  })
  client.subscribe('tasks', null, {
    item: (item) => {
      tasks.set(item.task, item)
      if (view === 'agents') drawList()
      // The Inbox reads a glance when it is open, and hands it over; otherwise Agents asks once they settle.
      if (!screens.moved()) {
        clearTimeout(agentsSettle)
        agentsSettle = setTimeout(() => void readAgents(), 400)
      }
    },
    caught: () => drawList(),
    resync: () => tasks.clear(),
  })
  go(start)
  choose(open)
  void readAgents()
}

/**
 * Where GitHub sends the browser back: once the App is made, with its code and
 * the word this server sent, which the signed-in desk hands on to be exchanged;
 * once it is installed, to the setup steps.
 *
 * The made return keeps its address until the server has answered, and is put
 * back to the desk's only once the App is made: a reload, or signing in first,
 * asks again with the same code, and the server answers a repeat as it
 * answered the first (`github-making.ts`), so nothing between can lose it.
 */
async function githubBack() {
  const query = new URLSearchParams(location.search)
  const onGithub = (returned) => {
    history.replaceState(null, '', '/?v=setup&s=github')
    return deskPage('setup', null, returned)
  }
  if (location.pathname === '/setup/github/installed') return onGithub({ installed: true })
  const me = await held('get')
  if (!me) return signInPage('Sign in to finish making the GitHub App.', githubBack)
  let made
  try {
    const token = await sessionOf(me)
    // A device the server no longer knows signs in anew, and the return goes on.
    if (token === null)
      return signInPage('Sign in again to finish making the GitHub App.', githubBack)
    made = await post(
      '/v1/setup/github/made',
      { code: query.get('code'), state: query.get('state') },
      token,
    )
  } catch (error) {
    // The address keeps GitHub's code, so a reload asks again with it.
    return show(
      h(
        'div',
        { class: 'card center' },
        h('h2', {}, 'The GitHub App is not kept yet'),
        h('p', { class: 'said' }, `The server could not be reached: ${error.message}`),
        h('a', { href: location.href }, 'Try again'),
      ),
    )
  }
  // GitHub could not be reached: its code is still good, so the same return is asked again.
  if (made.status === 502)
    return show(
      h(
        'div',
        { class: 'card center' },
        h('h2', {}, 'The GitHub App is not kept yet'),
        h('p', { class: 'said' }, made.json?.why ?? 'GitHub could not be reached.'),
        h('a', { href: location.href }, 'Try again'),
      ),
    )
  if (made.status !== 201)
    return onGithub({ failed: made.json?.why ?? `the server answered ${made.status}` })
  return onGithub({ made: made.json })
}

/**
 * Where Slack sends the browser back after Allow (`/hooks/slack/oauth`): its
 * code and the word this server sent, finished by the signed-in desk —
 * signing in first where it must — then Setup's Slack screen says what came
 * of it. A reload asks again with the same code, answered the same.
 */
async function slackBack() {
  const query = new URLSearchParams(location.search)
  const onSlack = (slack) => {
    history.replaceState(null, '', '/?v=setup&s=slack')
    return deskPage('setup', null, { slack })
  }
  // Allow pressed Cancel: Slack says so instead of a code.
  if (query.get('error'))
    return onSlack({ failed: `Slack said ${query.get('error')}: nothing was installed` })
  const me = await held('get')
  if (!me) return signInPage('Sign in to finish adding Tade to Slack.', slackBack)
  let done
  try {
    const token = await sessionOf(me)
    if (token === null)
      return signInPage('Sign in again to finish adding Tade to Slack.', slackBack)
    done = await post(
      '/v1/setup/slack/allowed',
      { code: query.get('code'), state: query.get('state') },
      token,
    )
  } catch (error) {
    return show(
      h(
        'div',
        { class: 'card center' },
        h('h2', {}, 'Tade is not in Slack yet'),
        h('p', { class: 'said' }, `The server could not be reached: ${error.message}`),
        h('a', { href: location.href }, 'Try again'),
      ),
    )
  }
  if (done.status !== 201)
    return onSlack({ failed: done.json?.why ?? `the server answered ${done.status}` })
  return onSlack({ allowed: done.json })
}

/**
 * Where OpenRouter sends the browser back (`/hooks/openrouter/oauth`): its code
 * and the word this server sent, finished by the signed-in desk, then Setup's
 * Models screen says what came of it. A reload is answered as kept.
 */
async function openrouterBack() {
  const query = new URLSearchParams(location.search)
  const onModels = (openrouter) => {
    history.replaceState(null, '', '/?v=setup&s=models')
    return deskPage('setup', null, { openrouter })
  }
  const me = await held('get')
  if (!me) return signInPage('Sign in to finish connecting OpenRouter.', openrouterBack)
  const token = await sessionOf(me)
  if (token === null)
    return signInPage('Sign in again to finish connecting OpenRouter.', openrouterBack)
  let done
  try {
    done = await post(
      '/v1/setup/openrouter/finish',
      { code: query.get('code'), state: query.get('state') },
      token,
    )
  } catch (error) {
    return onModels({ failed: `The server could not be reached: ${error.message}` })
  }
  return done.status === 201
    ? onModels({ kept: true })
    : onModels({ failed: done.json?.why ?? `the server answered ${done.status}` })
}

const page = location.pathname
if (page === '/setup/github/made' || page === '/setup/github/installed') void githubBack()
else if (page === '/hooks/slack/oauth') void slackBack()
else if (page === '/hooks/openrouter/oauth') void openrouterBack()
else if (page === '/setup') void setupPage()
else if (page === '/link' && /^#(t|done|failed)=/.test(location.hash))
  // An account's link button (`link-account.js`), read only on that page: `#t=`, not a device code.
  void import('/desk/link-account.js').then(({ accountLinkPage }) =>
    accountLinkPage({ h, show, post, held, sessionOf, passkey: passkeySignIn }),
  )
else if (page === '/link') void linkPage()
else if (page === '/join') {
  // Taking an invitation up, handed the desk's own ways to post, sign in and confirm.
  const d = {
    h,
    show,
    post,
    confirm: confirmAct,
    held,
    makeKey,
    sessionOf,
    browserLabel,
    signInPage,
    creationIn,
    refusedBy,
    answerOf,
    desk: (start) => deskPage(start),
  }
  void joinPage(d)
} else if (page === '/you' || page === '/devices') void deskPage('me')
else if (page === '/people') void deskPage('people')
else void deskPage('tade', taskOfPage(page))
