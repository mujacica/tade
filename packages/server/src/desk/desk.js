// The desk on `tade/1` (design §8.4, §8.5): the same client local Tade runs
// (`/desk/client.js` is `@tade/protocol`'s own, its types stripped as served),
// the away view's passkey ceremonies (`/desk/passkey.js`), and a page that
// reads every conversation the person may see and carries any of them on.
//
// A browser is a device like any other: it makes its own key pair here
// (WebCrypto, the private half never extractable and never sent), proves the
// owner's passkey once to be enrolled, and from then on mints its sessions by
// signing, so closing the tab and coming back asks for nothing.
//
// Four pages: `/setup#k=…` makes the owner's passkey (wizard step 1),
// `/link#CODE` approves a device's code, `/prove#c=…` presses the passkey for
// one act a device with no passkey of its own asked for (local Tade's keys),
// and everything else is the desk — `/desk/tasks/<project>/<task>` (what a
// boxed commit's `Tade-Session:` names) the desk opened on that task's agent.

import { LinkClient, newKey } from '/desk/client.js'
import { placeFrom } from '/desk/for-you.js'
import { forYouScreens, searchOf } from '/desk/for-you-view.js'
import { answerOf, creationIn, refusedBy, requestIn, textOf } from '/desk/passkey.js'

const main = document.getElementById('main')
const stateChip = document.getElementById('state')
const nav = document.getElementById('nav')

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
  main.replaceChildren(...children)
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

/**
 * How long the desk waits for a sign-in's step on the node: longer than the
 * server waits for the node (`SIGN_IN_ASK_MS`, two minutes), so the server's
 * words for a node that did not answer arrive first.
 */
const SIGN_IN_WAIT_MS = 150_000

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

/** A bearer session for the desk's own HTTP routes, minted the way the client mints one. */
async function sessionOf(me) {
  const asked = await post('/v1/sessions/challenge', { device: me.device })
  if (asked.status !== 200) return null
  const proof = `tade/1 session\n${location.origin}\n${me.device}\n${asked.json.nonce}`
  const minted = await post('/v1/sessions', {
    device: me.device,
    nonce: asked.json.nonce,
    signature: await signWith(me, proof),
  })
  return minted.status === 201 ? minted.json.token : null
}

// --- passkey ceremonies ---

async function proveFor(challengePath, body = {}, token) {
  const asked = await post(challengePath, body, token)
  if (asked.status !== 200) throw new Error(asked.json?.why ?? 'the server set no challenge')
  let made
  try {
    made = await navigator.credentials.get({ publicKey: requestIn(asked.json.options) })
  } catch (error) {
    throw new Error(refusedBy(error))
  }
  return { asked: asked.json, ceremony: asked.json.ceremony, assertion: answerOf(made, 'get') }
}

// --- the three pages ---

async function setupPage() {
  const secret = new URLSearchParams(location.hash.slice(1)).get('k')
  history.replaceState(null, '', '/setup')
  const said = h('p', { class: 'said' })
  const button = h('button', { class: 'primary' }, 'Make the owner’s passkey')
  button.addEventListener('click', async () => {
    button.disabled = true
    said.textContent = ''
    try {
      const asked = await post('/v1/owner/passkey/options', { setup: secret })
      if (asked.status !== 200)
        throw new Error('This setup link was used already, or is not this server’s.')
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
      })
      if (done.status !== 201) throw new Error(done.json?.why ?? 'The passkey was not taken.')
      show(
        h(
          'div',
          { class: 'card center' },
          h('h2', {}, 'Your passkey is made'),
          h('p', {}, 'It is what signs you in here and approves every device you link.'),
          h('a', { href: '/' }, 'Open the desk'),
          h(
            'p',
            { class: 'muted' },
            'Sign in there, then Setup has the rest: GitHub, models, Sentry and Jev.',
          ),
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
      h('h2', {}, 'Set up this server'),
      h('p', {}, 'Make the passkey that is yours as this server’s owner. This link works once.'),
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
            'It can read and carry on your conversations now. Revoke it under Devices if it is ever lost.',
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

/**
 * The passkey pressed for one act a device asked for: what it is for first —
 * the verb, its target and what the press is good for, each as text — then the
 * press. The ceremony comes in the link's fragment and goes in a body, never a path.
 */
async function provePage() {
  const ceremony = new URLSearchParams(location.hash.slice(1)).get('c') ?? ''
  const said = h('p', { class: 'said' })
  const card = (...children) => show(h('div', { class: 'card center' }, ...children))
  const look = await post('/v1/acts/proof/look', { ceremony })
  if (look.status !== 200) {
    card(
      h('h2', {}, 'Approve an act'),
      h('p', { class: 'said' }, 'Nothing is waiting for this link: it was pressed, or it ran out.'),
    )
    return
  }
  const shown = look.json
  const button = h('button', { class: 'primary' }, 'Approve with my passkey')
  button.addEventListener('click', async () => {
    button.disabled = true
    said.textContent = ''
    let made
    try {
      made = await navigator.credentials.get({ publicKey: requestIn(shown.options) })
    } catch (error) {
      said.textContent = refusedBy(error)
      button.disabled = false
      return
    }
    const done = await post('/v1/acts/proof', { ceremony, assertion: answerOf(made, 'get') })
    if (done.status === 200)
      card(
        h('h2', {}, 'Approved'),
        h('p', {}, `${shown.verb} on ${shown.target} goes ahead now. You can close this page.`),
      )
    else said.textContent = 'Not approved: ask for it again from the device.'
  })
  card(
    h('h2', {}, `Approve: ${shown.verb}`),
    h(
      'p',
      {},
      `On ${shown.target}, asked by device ${shown.device}. Your passkey is for this and nothing else:`,
    ),
    h('pre', { class: 'mono' }, shown.payload || '(no words)'),
    button,
    said,
  )
}

/** Sign this browser in, then carry on with `then` — the desk where nothing else was waiting. */
async function signInPage(why, then = deskPage) {
  const said = h('p', { class: 'said' }, why ?? '')
  const button = h('button', { class: 'primary' }, 'Sign in with my passkey')
  button.addEventListener('click', async () => {
    button.disabled = true
    said.textContent = ''
    try {
      const key = await makeKey()
      const proved = await proveFor('/v1/desk/passkey/options')
      const done = await post('/v1/desk/passkey', {
        ceremony: proved.ceremony,
        assertion: proved.assertion,
        key: key.publicKey,
        label: browserLabel(),
      })
      if (done.status !== 201) throw new Error('That passkey did not sign you in.')
      await held('put', {
        device: done.json.device,
        user: done.json.user,
        algorithm: key.algorithm,
        privateKey: key.privateKey,
      })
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

function titleOf(conversation, user) {
  if (conversation === `orchestrator:${user}`) return 'Your Tade'
  if (conversation.startsWith('agent:')) return `Agent · ${conversation.slice(6)}`
  if (conversation.startsWith('thread:')) return `Thread · ${conversation.slice(7)}`
  return conversation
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

async function deskPage(start = 'talk', task = null) {
  const me = await held('get')
  if (!me) return signInPage()
  nav.hidden = false
  const client = new LinkClient({
    url: location.origin,
    device: me.device,
    sign: (text) => signWith(me, text),
    caps: { streams: true, says: true, acts: true, terminal: false },
    why: { terminal: 'the desk shows conversations; a terminal is local Tade’s' },
    onState: async (state) => {
      stateChip.textContent = STATES[state] ?? state
      stateChip.className = `state is-${state}`
      if (state === 'revoked') {
        await held('delete')
        nav.hidden = true
        signInPage('This browser was revoked. Sign in again to link it anew.')
      }
    },
  })
  client.connect()

  const user = me.user
  /** Every conversation's newest message, as the `conversations` stream says. */
  const heads = new Map([[`orchestrator:${user}`, null]])
  const tasks = new Map()
  let open = task ? `agent:${task}` : `orchestrator:${user}`
  let openSub = null
  let view = 'talk'
  // Where the page is — a view, the projects it is filtered to, the project open —
  // said in its address (`for-you.js`), so a link, a reload and Back keep it.
  let place = placeFrom(location.search)
  if (start === 'talk' && task === null) start = place.view

  const list = h('ul', { class: 'list', role: 'listbox' })
  const messages = h('div', { class: 'messages', 'aria-live': 'polite' })
  const title = h('h2')
  const words = h('textarea', { placeholder: 'Say something…', 'aria-label': 'Say something' })
  const said = h('p', { class: 'said' })
  const form = h(
    'form',
    { class: 'say' },
    words,
    h('button', { class: 'primary', type: 'submit' }, 'Send'),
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
    }
  })
  words.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      form.requestSubmit()
    }
  })
  const talk = h(
    'div',
    { class: 'desk' },
    h('div', { class: 'card' }, list),
    h('div', { class: 'card' }, title, messages, form, said),
  )
  const taskTable = h('tbody')
  const taskView = h(
    'div',
    { class: 'card' },
    h(
      'table',
      {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Task'), h('th', {}, 'Last'), h('th', {}, 'When'))),
      taskTable,
    ),
  )
  // --- For you, Projects and one project's screen (`for-you-view.js`), over `glance` ---

  const screens = forYouScreens({
    h,
    client,
    authed: {
      get: async (path) => {
        const token = await sessionOf(me)
        const got = token
          ? await fetch(path, { headers: { authorization: `Bearer ${token}` } })
          : null
        return got?.ok ? got.json() : null
      },
      post: async (path, body) => post(path, body, await sessionOf(me)),
    },
    place: () => place,
    go: (next) => {
      place = next
      go(next.view)
    },
    openTask: (one) => {
      go('talk')
      choose(`agent:${one}`)
    },
  })

  // --- the wizard: what is left to set up, each step done from here ---

  const setupView = h('div', { class: 'card setup' })

  /**
   * What the last write kept, said in its own step's section once the steps
   * are drawn again — beside what was saved, never at the foot of the card
   * under whatever step is opened next. Any press forgets it.
   */
  let told = null
  const forget = () => {
    told = null
    setupView.querySelector('.told')?.remove()
  }

  /** "Kept", and how to start the server again so it is read, as the server says it. */
  function keptSaid(kept) {
    const restart = kept.restart
    return [
      `Kept. It applies ${kept.applies}.`,
      ...(restart ? [' ', restart.says] : []),
      ...(restart?.run ? [' ', h('code', {}, restart.run)] : []),
    ]
  }

  /**
   * A step's write, with the owner's passkey set for exactly that step;
   * `proved` is told once it is pressed, and `ms` is how long the write is
   * waited for after that.
   */
  async function setupWrite(step, path, body, { proved: pressed, ms } = {}) {
    const token = await sessionOf(me)
    if (!token) throw new Error('Not signed in.')
    const proved = await proveFor(`/v1/setup/${step}/challenge`, {}, token)
    pressed?.()
    const done = await post(
      path,
      { ceremony: proved.ceremony, assertion: proved.assertion, ...body },
      token,
      ms,
    )
    if (done.status >= 300)
      throw new Error(done.json?.why ?? `Not kept: the server answered ${done.status}.`)
    return done.json
  }

  function field(name, label, placeholder, secret) {
    const input = h('input', {
      name,
      placeholder,
      autocomplete: 'off',
      type: secret ? 'password' : 'text',
    })
    return { input, row: h('label', {}, h('span', { class: 'muted' }, label), input) }
  }

  /**
   * A form's own line, beside its button: a refusal is said there, where the
   * button was pressed, never only at the foot of the card, out of sight.
   */
  const besideSaid = () => h('p', { class: 'said', role: 'status' })

  function keysForm(step, fields) {
    const made = fields.map(([name, label, placeholder, secret]) => ({
      name,
      ...field(name, label, placeholder, secret),
    }))
    const button = h('button', { class: 'primary', type: 'submit' }, 'Keep, with your passkey')
    const said = besideSaid()
    const form = h('form', {}, ...made.map((one) => one.row), button, said)
    form.addEventListener('submit', async (event) => {
      event.preventDefault()
      forget()
      said.textContent = ''
      button.disabled = true
      try {
        const values = Object.fromEntries(
          made
            .filter((one) => one.input.value.trim() !== '')
            .map((one) => [one.name, one.input.value.trim()]),
        )
        const kept = await setupWrite(step, `/v1/setup/${step}`, { values })
        told = { step, said: keptSaid(kept) }
        await drawSetup()
      } catch (error) {
        said.textContent = error.message
      } finally {
        button.disabled = false
      }
    })
    return form
  }

  function modelsForm(routes) {
    const choose = h(
      'select',
      {},
      ...routes.map((one) => h('option', { value: one.route }, one.title)),
    )
    const key = field('value', 'Key or token', 'sk-…', true)
    const button = h('button', { class: 'primary', type: 'submit' }, 'Try it and keep it')
    const said = besideSaid()
    const form = h('form', {}, choose, key.row, button, said)
    form.addEventListener('submit', async (event) => {
      event.preventDefault()
      forget()
      said.textContent = ''
      button.disabled = true
      try {
        const kept = await setupWrite('models', '/v1/setup/models', {
          route: choose.value,
          value: key.input.value.trim(),
        })
        key.input.value = ''
        told = {
          step: 'models',
          said: [
            kept.tried
              ? 'Tried and kept: the node uses it on its next call.'
              : 'Kept: proved the first time a box runs on it.',
          ],
        }
        await drawSetup()
      } catch (error) {
        said.textContent = error.message
      } finally {
        button.disabled = false
      }
    })
    return form
  }

  function githubForm() {
    const button = h('button', { class: 'primary', type: 'button' }, 'Make a private GitHub App')
    const said = besideSaid()
    button.addEventListener('click', async () => {
      forget()
      said.textContent = ''
      button.disabled = true
      try {
        const form = await setupWrite('github', '/v1/setup/github/form', {})
        // A form the person posts on GitHub, signed in there: GitHub sends the browser back to /setup/github/made.
        const out = h('form', { method: 'post', action: form.url })
        for (const [name, value] of Object.entries(form.fields))
          out.append(h('input', { type: 'hidden', name, value }))
        document.body.append(out)
        out.submit()
      } catch (error) {
        said.textContent = error.message
        button.disabled = false
      }
    })
    return h('div', {}, button, said)
  }

  /**
   * Step 8: each webhook as the person makes it in that service — the URL, what
   * to tick — and every secret it asks for kept in one write. A source whose
   * secret is kept another way (GitHub's, with the App) is said, not asked.
   */
  function hooksForm(hooks) {
    const asked = hooks.filter((one) => one.write)
    const kept = (set) => (set ? ' (kept: leave empty to keep it)' : '')
    const form = keysForm(
      'hooks',
      asked.flatMap((one) => [
        [one.write, `${one.title}’s secret${kept(one.set)}`, '', true],
        ...(one.tokens ?? []).map((token) => [
          token.write,
          `${token.title}${kept(token.set)}`,
          '',
          true,
        ]),
      ]),
    )
    return h(
      'div',
      {},
      ...hooks.map((one) =>
        h(
          'div',
          { class: 'hook' },
          h('div', { class: 'what' }, `${one.set ? '✓' : '○'} ${one.title}`),
          one.url ? h('div', {}, h('code', {}, one.url)) : '',
          ...one.how.map((line) => h('div', { class: 'muted' }, line)),
        ),
      ),
      form,
    )
  }

  /**
   * Step 3: a named Cloudflare tunnel, made with the owner's token here, and
   * the install's line that moves the server to it, which needs root.
   */
  function tunnelForm() {
    const name = field('name', 'The name to serve it at', 'tade.example.com', false)
    const token = field(
      'token',
      'A Cloudflare API token: Zone › DNS › Edit on its zone, Account › Cloudflare Tunnel › Edit',
      '',
      true,
    )
    const button = h(
      'button',
      { class: 'primary', type: 'submit' },
      'Make the tunnel, with your passkey',
    )
    const said = besideSaid()
    const form = h('form', {}, name.row, token.row, button, said)
    form.addEventListener('submit', async (event) => {
      event.preventDefault()
      forget()
      said.textContent = ''
      button.disabled = true
      try {
        const made = await setupWrite('address', '/v1/setup/address/tunnel', {
          name: name.input.value.trim(),
          token: token.input.value.trim(),
        })
        token.input.value = ''
        told = {
          step: 'address',
          said: [
            `The tunnel for ${made.name} is made. Move the server to it as root, which puts cloudflared in place: `,
            h('code', {}, made.run),
          ],
        }
        await drawSetup()
      } catch (error) {
        said.textContent = error.message
      } finally {
        button.disabled = false
      }
    })
    return form
  }

  /**
   * Step 5, personal: the owner's subscription — Claude's, or ChatGPT's for
   * Codex — signed in to inside a box on this machine's node. The node runs
   * the vendor's own program there and keeps what it signs in to; this page
   * only opens the link it printed and carries the code back, or — for a
   * device sign-in — shows the code to enter on that page and says when the
   * owner has.
   *
   * Making the box takes the node a while, so the press says so at once, and
   * every answer — the link, or why not — is said on the line beside the
   * buttons, never only at the foot of the card, out of sight.
   */
  function signInForm(signIns) {
    const held = h('div', { class: 'held' })
    const said = h('p', { class: 'said', role: 'status' })
    const choices = (signIns ?? []).map(({ harness, title }) => {
      const begin = h(
        'button',
        { class: 'primary', type: 'button' },
        `Sign in to your ${title} subscription, in a box`,
      )
      begin.addEventListener('click', () => begun(harness, title, begin))
      return begin
    })
    const again = () => {
      held.replaceChildren(...choices)
      for (const one of choices) one.disabled = false
    }
    async function begun(harness, title, begin) {
      forget()
      said.textContent = 'Press your passkey to begin.'
      for (const one of choices) one.disabled = true
      try {
        const begun = await setupWrite(
          'models',
          '/v1/setup/models/sign-in',
          { harness },
          {
            proved: () => {
              said.textContent = `Starting a box on this machine’s node, and ${title}’s sign-in in it. This can take a minute or two.`
            },
            ms: SIGN_IN_WAIT_MS,
          },
        )
        said.textContent = ''
        const page = h(
          'a',
          { href: begun.link, target: '_blank', rel: 'noopener noreferrer' },
          `Open the ${title} sign-in page`,
        )
        const finish = h('button', { class: 'primary', type: 'submit' }, 'Finish signing in')
        // A device sign-in shows its code to enter there; any other gives one back to paste here.
        const code = begun.code ? null : field('code', 'The code the page gives you', '', false)
        const form = begun.code
          ? h(
              'form',
              {},
              h('p', {}, page, ', sign in, and enter this code there:'),
              h('p', { class: 'code' }, h('code', {}, begun.code)),
              h('p', { class: 'muted' }, 'Then finish here. It waits ten minutes.'),
              finish,
            )
          : h(
              'form',
              {},
              h(
                'p',
                {},
                page,
                ', sign in, and paste the code it shows here. It waits ten minutes.',
              ),
              code.row,
              finish,
            )
        form.addEventListener('submit', async (event) => {
          event.preventDefault()
          forget()
          said.textContent = `Finishing: the node is handing your code to ${title}’s sign-in.`
          finish.disabled = true
          try {
            const token = await sessionOf(me)
            if (!token) throw new Error('Not signed in.')
            const done = await post(
              '/v1/setup/models/sign-in/code',
              {
                handle: begun.handle,
                ...(code ? { code: code.input.value.trim() } : {}),
              },
              token,
              SIGN_IN_WAIT_MS,
            )
            if (done.status >= 300)
              throw new Error(
                done.json?.why ?? `Not signed in: the server answered ${done.status}.`,
              )
            said.textContent = ''
            told = {
              step: 'models',
              said: [
                `Signed in: the node keeps your ${title} sign-in, and its boxes run on your subscription.`,
              ],
            }
            await drawSetup()
          } catch (error) {
            // A sign-in that did not finish is over: begin again.
            said.textContent = error.message
            again()
          }
        })
        held.replaceChildren(form)
      } catch (error) {
        said.textContent = error.message
        again()
        begin.focus()
      }
    }
    again()
    return h('div', {}, held, said)
  }

  const STEP_FORMS = {
    address: () => tunnelForm(),
    github: () => githubForm(),
    models: ({ routes, signIns }) => h('div', {}, modelsForm(routes), signInForm(signIns)),
    hooks: ({ hooks }) => hooksForm(hooks),
    sentry: () =>
      keysForm('sentry', [
        ['sentry.dsn', 'The server’s own DSN', 'https://…@….ingest.sentry.io/…', false],
        ['sentry.token', 'An auth token, for the Sentry tools', 'sntrys_…', true],
        ['sentry.org', 'Your organization’s slug', 'acme', false],
      ]),
    jev: () => keysForm('jev', [['jev.key', 'The TypeSafe API key', '', true]]),
  }

  async function drawSetup() {
    const token = await sessionOf(me)
    const got = token
      ? await fetch('/v1/setup', { headers: { authorization: `Bearer ${token}` } })
      : null
    if (!got?.ok) {
      setupView.replaceChildren(h('p', { class: 'said' }, 'The setup steps could not be read.'))
      return
    }
    const said = await got.json()
    const { steps } = said
    setupView.replaceChildren(
      h('h2', {}, 'Set up this server'),
      h('p', { class: 'muted' }, 'Every step can be left for later.'),
      ...steps.map((step) =>
        h(
          'section',
          {},
          h('div', { class: 'what' }, `${step.done ? '✓' : '○'} ${step.title}`),
          h('div', { class: 'muted' }, step.says),
          told?.step === step.id ? h('p', { class: 'said told', role: 'status' }, told.said) : '',
          STEP_FORMS[step.id]
            ? h(
                'details',
                {},
                h('summary', {}, step.done ? 'Change' : 'Do it now'),
                STEP_FORMS[step.id](said),
              )
            : '',
        ),
      ),
    )
    setupView.querySelector('.told')?.scrollIntoView({ block: 'nearest' })
  }

  const deviceTable = h('tbody')
  const deviceSaid = h('p', { class: 'said' })
  const deviceView = h(
    'div',
    { class: 'card' },
    h(
      'table',
      {},
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          h('th', {}, 'Device'),
          h('th', {}, 'Kind'),
          h('th', {}, 'Linked'),
          h('th', {}, ''),
        ),
      ),
      deviceTable,
    ),
    deviceSaid,
  )

  function drawList() {
    const rows = [...heads.entries()].sort(([a, x], [b, y]) => {
      if (a === `orchestrator:${user}`) return -1
      if (b === `orchestrator:${user}`) return 1
      return (y?.seq ?? 0) - (x?.seq ?? 0)
    })
    list.replaceChildren(
      ...rows.map(([conversation, last]) =>
        h(
          'li',
          {
            role: 'option',
            'aria-selected': conversation === open,
            onclick: () => choose(conversation),
          },
          h('div', { class: 'what' }, titleOf(conversation, user)),
          h('div', { class: 'last' }, last?.message?.text ?? 'nothing said yet'),
        ),
      ),
    )
  }

  function choose(conversation) {
    open = conversation
    openSub?.close()
    messages.replaceChildren()
    title.textContent = titleOf(conversation, user)
    drawList()
    openSub = client.subscribe(streamOf(conversation), null, {
      item: (item) => {
        if (!item.message) return
        const m = item.message
        messages.append(
          h(
            'div',
            { class: `message ${m.role}` },
            h('div', { class: 'who' }, `${m.author} · ${m.surface} · ${item.ts.slice(11, 16)}`),
            m.text ?? '(no longer kept)',
          ),
        )
        messages.scrollTop = messages.scrollHeight
      },
      resync: () => messages.replaceChildren(),
      refused: (why) => messages.replaceChildren(h('p', { class: 'said' }, why)),
    })
  }

  function drawTasks() {
    taskTable.replaceChildren(
      ...[...tasks.entries()]
        .sort(([, a], [, b]) => b.seq - a.seq)
        .map(([task, last]) =>
          h(
            'tr',
            {},
            h(
              'td',
              {},
              h(
                'a',
                {
                  href: '#',
                  onclick: (event) => {
                    event.preventDefault()
                    go('talk')
                    choose(`agent:${task}`)
                  },
                },
                task,
              ),
            ),
            h('td', {}, last.type.replace(/_/g, ' ')),
            h('td', { class: 'muted' }, last.ts.slice(0, 16).replace('T', ' ')),
          ),
        ),
    )
  }

  async function drawDevices() {
    deviceSaid.textContent = ''
    const token = await sessionOf(me)
    const got = token
      ? await fetch('/v1/devices', { headers: { authorization: `Bearer ${token}` } })
      : null
    const devices = got?.ok ? await got.json() : []
    deviceTable.replaceChildren(
      ...devices.map((one) =>
        h(
          'tr',
          {},
          h(
            'td',
            {},
            one.label,
            one.id === me.device ? h('span', { class: 'muted' }, ' (this browser)') : null,
          ),
          h('td', {}, one.kind),
          h('td', { class: 'muted' }, one.revoked ? 'revoked' : one.linked.slice(0, 10)),
          h(
            'td',
            {},
            one.revoked
              ? null
              : h(
                  'button',
                  {
                    class: 'quiet',
                    onclick: async () => {
                      try {
                        const fresh = await sessionOf(me)
                        const proved = await proveFor(
                          `/v1/devices/${one.id}/revoke/challenge`,
                          {},
                          fresh,
                        )
                        const done = await post(
                          `/v1/devices/${one.id}/revoke`,
                          { ceremony: proved.ceremony, assertion: proved.assertion },
                          fresh,
                        )
                        if (done.status !== 200) throw new Error('Not revoked.')
                        await drawDevices()
                      } catch (error) {
                        deviceSaid.textContent = error.message
                      }
                    },
                  },
                  'Revoke',
                ),
          ),
        ),
      ),
    )
  }

  function go(next, remember = true) {
    view = next
    place = { ...place, view: next }
    // A task's own page keeps its address while its conversation is open.
    const path = view === 'talk' ? location.pathname : '/'
    const address = `${path}${searchOf(place)}`
    if (remember && address !== `${location.pathname}${location.search}`)
      history.pushState(null, '', address)
    const lit = view === 'project' ? 'projects' : view
    for (const button of nav.querySelectorAll('button'))
      button.setAttribute('aria-current', button.dataset.view === lit ? 'page' : 'false')
    show(
      screens.open(view) ??
        (view === 'talk'
          ? talk
          : view === 'tasks'
            ? taskView
            : view === 'setup'
              ? setupView
              : deviceView),
    )
    if (view === 'devices') void drawDevices()
    if (view === 'setup') void drawSetup()
  }
  nav.onclick = (event) => {
    const view = event.target?.dataset?.view
    if (view) go(view)
  }
  window.addEventListener('popstate', () => {
    place = placeFrom(location.search)
    go(place.view, false)
  })

  client.subscribe('conversations', null, {
    item: (item) => {
      if (!item.message) return
      heads.set(item.message.conversation, item)
      drawList()
    },
    resync: () => heads.clear(),
  })
  client.subscribe('tasks', null, {
    item: (item) => {
      tasks.set(item.task, item)
      if (view === 'tasks') drawTasks()
      screens.moved()
    },
    caught: () => drawTasks(),
    resync: () => tasks.clear(),
  })
  go(start)
  choose(open)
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
  if (location.pathname === '/setup/github/installed') {
    history.replaceState(null, '', '/')
    return deskPage('setup')
  }
  const me = await held('get')
  if (!me) return signInPage('Sign in to finish making the GitHub App.', githubBack)
  const notKept = (why, again) =>
    show(
      h(
        'div',
        { class: 'card center' },
        h('h2', {}, 'The GitHub App was not kept'),
        h('p', { class: 'said' }, why),
        again ? h('a', { href: location.href }, 'Try again') : null,
        h('a', { href: '/' }, 'Back to the desk'),
      ),
    )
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
    return notKept(`The server could not be reached: ${error.message}`, true)
  }
  if (made.status !== 201) {
    return notKept(
      made.json?.why ?? `The server answered ${made.status} and said nothing more.`,
      made.status === 502,
    )
  }
  history.replaceState(null, '', '/')
  show(
    h(
      'div',
      { class: 'card center' },
      h('h2', {}, `${made.json.name} is made`),
      h('p', {}, 'Install it on the repositories this server may read.'),
      h('a', { href: made.json.install }, 'Install it on GitHub'),
    ),
  )
}

const page = location.pathname
if (page === '/setup/github/made' || page === '/setup/github/installed') void githubBack()
else if (page === '/setup') void setupPage()
else if (page === '/link') void linkPage()
else if (page === '/prove') void provePage()
else void deskPage('talk', taskOfPage(page))
