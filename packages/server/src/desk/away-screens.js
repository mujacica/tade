// The server's own screens inside Away, where this server serves Away at its own
// address (Amir, 23 Dec: Away replaces the desk at `/`, one login). Away's
// `server-screen.js` imports this file from here when one is first opened, and
// it builds them with the very views the desk drew them with — Setup, People
// and You, Boxes and nodes, Records, Grants, Intake and the server's Settings —
// on Away's session: its tade/1 session in the page's cookie, which the
// server's `/v1/…` routes take from this origin's own page (`Desk.cookied`).
// There is no second login, no device key and no bearer here.
//
// Their styles are the desk's own (`/desk/away-screens.css`, scoped under
// `.server-box` so nothing of Away's is restyled), and their icons the desk's
// sprite, put in once. An act that cannot be undone asks one more press, in
// the desk's confirm sheet, as it did on the desk.

import { grantsScreen } from '/desk/grants-view.js'
import { intakeScreen } from '/desk/intake-view.js'
import { nodesScreen } from '/desk/nodes-view.js'
import { peopleScreen, youScreen } from '/desk/people-view.js'
import { recordsScreen } from '/desk/records-view.js'
import { settingsScreen } from '/desk/settings-view.js'
import { setupScreens } from '/desk/setup-view.js'

/** Make an element, as the desk's views expect: text is always text, never markup. */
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

/** One of the desk's icons, by name, from its sprite (`sprite`). */
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('class', 'i')
  svg.setAttribute('aria-hidden', 'true')
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use')
  use.setAttribute('href', `#d-${name}`)
  svg.append(use)
  return svg
}

/** The desk's icons, named `d-…` so none is mistaken for one of Away's `i-…`. */
const ICONS = {
  inbox: [
    ['path', { d: 'M3 13h5l1.5 3h5L16 13h5' }],
    ['path', { d: 'M5 5h14l2 8v6H3v-6z' }],
  ],
  tade: [['path', { d: 'M4 5h16v11H9l-5 4z' }]],
  agents: [
    ['rect', { x: '3', y: '4', width: '18', height: '16', rx: '2' }],
    ['path', { d: 'M7 9l3 3-3 3M12 15h5' }],
  ],
  queue: [['path', { d: 'M4 6h16M4 12h16M4 18h10' }]],
  proj: [['path', { d: 'M3 6h7l2 2h9v11H3z' }]],
  set: [
    ['circle', { cx: '12', cy: '12', r: '3' }],
    [
      'path',
      {
        d: 'M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1',
      },
    ],
  ],
  people: [
    ['circle', { cx: '9', cy: '8', r: '3.5' }],
    ['path', { d: 'M2 20c0-4 3-6 7-6s7 2 7 6M16 4a3.5 3.5 0 010 7M22 20c0-3-1.5-5-4-5.6' }],
  ],
  laptop: [
    ['rect', { x: '4', y: '5', width: '16', height: '11', rx: '1.5' }],
    ['path', { d: 'M2 19h20' }],
  ],
  more: [
    ['circle', { cx: '5', cy: '12', r: '1.2' }],
    ['circle', { cx: '12', cy: '12', r: '1.2' }],
    ['circle', { cx: '19', cy: '12', r: '1.2' }],
  ],
  up: [['path', { d: 'M12 19V5M6 11l6-6 6 6' }]],
  pass: [
    ['circle', { cx: '9', cy: '8', r: '4' }],
    ['path', { d: 'M2 21c0-4 3-7 7-7 1.5 0 2.8.4 4 1M17 13v8M17 13a2.5 2.5 0 110 5' }],
  ],
  back: [['path', { d: 'M15 5l-7 7 7 7' }]],
  check: [['path', { d: 'M5 12l5 5 9-10' }]],
  x: [['path', { d: 'M6 6l12 12M18 6L6 18' }]],
  ext: [['path', { d: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6' }]],
  key: [
    ['circle', { cx: '8', cy: '15', r: '4' }],
    ['path', { d: 'M11 12l9-9M17 6l3 3' }],
  ],
  box: [
    ['path', { d: 'M3 7l9-4 9 4v10l-9 4-9-4z' }],
    ['path', { d: 'M3 7l9 4 9-4M12 11v10' }],
  ],
  shield: [
    ['path', { d: 'M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z' }],
    ['path', { d: 'M8.5 12l2.5 2.5 4.5-5' }],
  ],
  intake: [
    ['path', { d: 'M12 3v11M7 9l5 5 5-5' }],
    ['path', { d: 'M4 15v5h16v-5' }],
  ],
}

/** The sprite and the sheet, put in once; the styles linked once. */
function furnish(within) {
  if (document.getElementById('server-sprite') === null) {
    const ns = 'http://www.w3.org/2000/svg'
    const svg = document.createElementNS(ns, 'svg')
    svg.id = 'server-sprite'
    svg.setAttribute('width', '0')
    svg.setAttribute('height', '0')
    svg.setAttribute('aria-hidden', 'true')
    svg.setAttribute('class', 'sr')
    // Made element by element: Away's page asks Trusted Types of every HTML sink, and parses no markup.
    for (const [name, shapes] of Object.entries(ICONS)) {
      const symbol = document.createElementNS(ns, 'symbol')
      symbol.id = `d-${name}`
      symbol.setAttribute('viewBox', '0 0 24 24')
      for (const [tag, attrs] of shapes) {
        const shape = document.createElementNS(ns, tag)
        for (const [key, value] of Object.entries(attrs)) shape.setAttribute(key, value)
        symbol.append(shape)
      }
      svg.append(symbol)
    }
    // In the screens' box beside them: a child of the page's grid would take a cell of it.
    within.append(svg)
  }
  if (document.querySelector('link.server-sheet') === null) {
    const link = document.createElement('link')
    link.className = 'server-sheet'
    link.rel = 'stylesheet'
    link.href = '/desk/away-screens.css'
    document.head.append(link)
  }
}

/** The confirm sheet, as the desk's: answers whether one more press was given. */
function confirmer(within) {
  const sheet = h('dialog', { class: 'sheet', 'aria-labelledby': 'server-confirm-h' })
  const title = h('h3', { id: 'server-confirm-h' })
  const what = h('div', { class: 'confirm-what' })
  const bullets = h('ul', { class: 'bul' })
  const yes = h('button', { type: 'submit', value: 'yes' })
  const no = h('button', { type: 'submit', value: 'no', class: 'bare' })
  sheet.append(
    h('form', { method: 'dialog' }, title, what, bullets, h('div', { class: 'presses' }, yes, no)),
  )
  sheet.addEventListener('click', (event) => {
    if (event.target === sheet) sheet.close('')
  })
  // In the screen's own box, never the page's grid, where a stray child takes a cell.
  within.append(sheet)
  return ({
    title: words,
    from,
    to,
    note,
    bullets: list = [],
    yes: press,
    no: keep = 'Keep it as it is',
    tone = 'danger',
  }) => {
    title.textContent = words
    what.replaceChildren(
      ...[
        from ? h('span', { class: 'from' }, from) : null,
        to ? h('span', { class: 'to' }, to) : null,
        note ? h('span', { class: 'dim' }, note) : null,
      ].filter(Boolean),
    )
    what.dataset.tone = tone
    what.hidden = what.childNodes.length === 0
    bullets.replaceChildren(...list.map((one) => h('li', {}, one)))
    yes.textContent = press
    yes.className = tone
    no.textContent = keep
    sheet.returnValue = ''
    return new Promise((resolve) => {
      sheet.addEventListener('close', () => resolve(sheet.returnValue === 'yes'), { once: true })
      sheet.showModal()
    })
  }
}

/**
 * A request as this page's session: its cookie, sent by the browser to this
 * origin alone. A POST says it is this page's own (`Origin`, which the browser
 * sets) and JSON; with `ms`, one that has not answered by then is said as that.
 */
async function post(path, body, _token, ms) {
  let response
  try {
    response = await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body ?? {}),
      ...(ms ? { signal: AbortSignal.timeout(ms) } : {}),
    })
  } catch (error) {
    if (error?.name === 'TimeoutError')
      throw new Error(`The server did not answer within ${Math.round(ms / 1000)} seconds.`)
    throw new Error(`The server could not be reached: ${error?.message ?? error}`)
  }
  return { status: response.status, json: await jsonOf(response) }
}

/**
 * An answer's JSON, or null where it says it is none — never where it says it
 * is and is not, which throws, so a screen says the server answered wrongly.
 */
async function jsonOf(response) {
  if (!response.headers.get('content-type')?.includes('json')) return null
  return response.json()
}

/** What the desk's views ask with: the same four, on the cookie. */
const authed = {
  // A failed look throws, and the screen says so: it is never "nothing there".
  get: async (path) => {
    const got = await fetch(path, { credentials: 'same-origin' })
    return got.ok ? got.json() : null
  },
  read: async (path) => {
    const got = await fetch(path, { credentials: 'same-origin' })
    const json = got.headers.get('content-type')?.includes('json') ? await got.json() : null
    return { status: got.status, json }
  },
  post: (path, body, ms) => post(path, body, null, ms),
  blob: async (path) => {
    const got = await fetch(path, { credentials: 'same-origin' })
    return got.ok ? URL.createObjectURL(await got.blob()) : null
  },
}

/**
 * The screens, mounted in Away's pane (`into`), each built once and opened by
 * its word. `ctx` is what Away hands over: `go`, `session` and `home`.
 */
export function mountServer({ ctx, into }) {
  furnish(into)
  into.classList.add('server-box')
  const confirm = confirmer(into)
  const goTo = (at, step = null) => {
    if (at === 'tade') return ctx.go({ ...ctx.home(), view: 'you' }, 'push')
    if (at === 'agents') return ctx.go({ ...ctx.home(), view: 'agents' }, 'push')
    return ctx.go(
      { ...ctx.home(), view: 'server', at: at === 'me' ? 'you' : at, ...(step ? { step } : {}) },
      'push',
    )
  }
  let place = { view: 'setup', step: null, only: [], project: null, find: '', machine: null }

  async function settingsRead(models = false) {
    const got = await fetch(models === true ? '/v1/settings?models=1' : '/v1/settings', {
      credentials: 'same-origin',
    })
    const json = await got.json()
    if (!got.ok) throw new Error(json?.why ?? `the server answered ${got.status}`)
    return json
  }
  async function settingsWrite(path, value) {
    const done = await post('/v1/settings', { path, value })
    if (done.status !== 200) throw new Error(done.json?.why ?? `the server answered ${done.status}`)
    return done.json.told
  }
  async function setupWrite(_step, path, body, { proved: sent, ms } = {}) {
    sent?.()
    const done = await post(path, body, null, ms)
    if (done.status >= 300) throw new Error(done.json?.why ?? `the server answered ${done.status}`)
    return done.json
  }

  const screens = {
    setup: setupScreens({
      h,
      icon,
      origin: location.origin,
      count: () => {},
      read: async () => {
        const got = await fetch('/v1/setup', { credentials: 'same-origin' }).catch((error) => {
          throw new Error(`The server could not be reached: ${error?.message ?? error}`)
        })
        return got.ok ? got.json() : null
      },
      write: setupWrite,
      post: (path, body, ms) => post(path, body, null, ms),
      place: () => place,
      go: (next) => {
        place = next
        if (next.view === 'setup') screens.setup.open()
        else goTo(next.view)
      },
      leave: (next) => goTo(next),
      settings: () => goTo('settings'),
      rows: { read: settingsRead, write: settingsWrite },
    }),
    people: peopleScreen({ h, icon, authed, confirm }),
    you: youScreen({
      h,
      icon,
      authed,
      confirm,
      device: ctx.session()?.device ?? '',
      here: location.hostname,
      go: (next, step = null) => goTo(next, step),
    }),
    nodes: nodesScreen({
      h,
      icon,
      authed,
      go: (next) => goTo(next),
      link: () => {
        place = { ...place, view: 'setup', step: 'node' }
        goTo('setup', 'node')
      },
      openTask: (task) => ctx.go({ ...ctx.home(), task }, 'push'),
      count: () => {},
    }),
    records: recordsScreen({ h, authed, confirm }),
    grants: grantsScreen({ h, icon, authed, confirm }),
    intake: intakeScreen({ h, icon, authed, confirm, count: () => {} }),
    settings: settingsScreen({
      h,
      icon,
      read: settingsRead,
      write: settingsWrite,
      history: async (path) => {
        const got = await authed.read(`/v1/settings?history=${encodeURIComponent(path)}`)
        if (got.status !== 200)
          throw new Error(got.json?.why ?? `the server answered ${got.status}`)
        return got.json
      },
      go: (next) => goTo(next),
      // Nothing matched: Tade, this server's, is where to ask in words.
      ask: () => ctx.go({ ...ctx.home(), view: 'tade' }, 'push'),
      back: () => goTo('setup'),
      // Settings › Updates (`updates-view.js`): the server's owner and admins update and restart it.
      updates: {
        read: () => authed.read('/v1/updates'),
        press: (act, body) => authed.post(`/v1/updates/${act}`, body, 60_000),
        confirm,
      },
    }),
  }

  return {
    /** Open one, by its word, at a step of Setup's where one is named: its element in the pane, read again as it opens. */
    open(at, step = null) {
      if (at === 'setup') place = { ...place, view: 'setup', ...(step ? { step } : {}) }
      const shown = screens[at]?.open() ?? null
      const kept = [...into.querySelectorAll(':scope > dialog, :scope > #server-sprite')]
      if (shown !== null && shown !== into.firstChild) into.replaceChildren(shown, ...kept)
    },
  }
}
