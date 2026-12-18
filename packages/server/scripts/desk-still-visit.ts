import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import type { ClientFrame, ServerFrame } from '@tade/protocol/frames'
import type { Still, Visit } from '../../web/scripts/still.ts'
import {
  HTML,
  Listening,
  StillDocument,
  StillElement,
  StillEvent,
  StillNode,
  SVG,
} from '../../web/scripts/still-dom.ts'
import { onTop, pressed } from '../../web/scripts/still-press.ts'
import { xhtmlOf } from '../../web/scripts/still-xhtml.ts'
import { DESK_PAGE, DESK_SCRIPTS, deskScript } from '../src/desk.ts'
import { type DeskWorld, NOT_IN_PICTURE } from './desk-world.ts'

// One visit to Tade Server's desk, in a process of its own (`still.ts` starts
// it for a world whose `page` is `server-desk`): `desk.html`'s own body, its
// own `desk.js` and every module it imports — read through `deskScript`, the
// function the server serves them with — booted in `still-dom.ts`'s document,
// signed in as one of the world's browsers, answered the way the server
// answers it, taken to each screen the visit names, and what it built written
// to stdout as JSON.
//
//   node packages/server/scripts/desk-still-visit.ts <world module URL> <export> '<visit JSON>'
//
// **The page's own client talks to a stand-in socket**: `LinkClient` mints its
// session, says `hello` and subscribes exactly as it does to a server, and
// what answers it is the world's — its welcome, its streams, its glance — as
// `tade/1` frames, typed by the protocol. The routes the page reads over HTTP
// are the world's `read`, which the server's own route functions made.
//
// **What only a browser has is stood in for, and never drawn**: the device key
// in IndexedDB, WebCrypto's signature over a session's challenge, the passkey.
// The picture is of a browser already signed in, which is every screen but the
// sign-in. Fixed like the away view's: the world's clock, UTC, `en-US`, and no
// timer the page sets ever fires.

/** The page's one script, as `desk.html` names it. */
const BOOT: string = '/desk/desk.js'

/** How many idle turns of the event loop say the page has nothing more coming. */
const QUIET = 4
/** How many turns a page may take to settle before it is a page that never does. */
const MOST = 2_000

/** What is scheduled and not yet delivered: a page is settled once this is nothing for a while. */
let inFlight = 0
const later = (does: () => void) => {
  inFlight++
  setImmediate(() => {
    inFlight--
    does()
  })
}

// --- desk.html's body, built into the stand-in document

const VOID = new Set(['area', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source'])
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function decoded(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, name: string) => {
    if (name.startsWith('#x')) return String.fromCodePoint(Number.parseInt(name.slice(2), 16))
    if (name.startsWith('#')) return String.fromCodePoint(Number(name.slice(1)))
    const one = ENTITIES[name]
    if (one === undefined) throw new Error(`desk.html says ${all}, which the pictures cannot read`)
    return one
  })
}

/**
 * `desk.html`'s body as the browser builds it, into `doc.body`: elements,
 * their attributes and their text. The page's scripts are left out — they are
 * imported, not parsed — and so is the sprite's content, which a picture draws
 * once for every frame (`page-svg.ts`). Anything it cannot read is thrown,
 * never guessed: a page that changed is said rather than drawn wrong.
 */
function built(doc: StillDocument, html: string): void {
  const body = /<body>([\s\S]*)<\/body>/.exec(html)?.[1]
  if (body === undefined) throw new Error('desk.html has no body')
  const open: StillElement[] = [doc.body]
  let skipping: string | null = null
  const tag =
    /<!--[\s\S]*?-->|<\/([a-z][\w-]*)\s*>|<([a-z][\w-]*)((?:\s+[^\s=/>]+(?:="[^"]*")?)*)\s*(\/?)>/gi
  let at = 0
  for (const found of body.matchAll(tag)) {
    const text = body.slice(at, found.index)
    at = found.index + found[0].length
    const here = open[open.length - 1] as StillElement
    if (skipping === null && text !== '') here.append(doc.createTextNode(decoded(text)))
    if (found[0].startsWith('<!--')) continue
    const [, closing, name, attrs = '', selfClosed] = found
    if (closing !== undefined) {
      if (skipping !== null) {
        if (closing === skipping) skipping = null
        continue
      }
      if (here.localName !== closing)
        throw new Error(`desk.html closes <${closing}> inside <${here.localName}>`)
      open.pop()
      continue
    }
    if (skipping !== null || name === undefined) continue
    if (name === 'script' || name === 'noscript') {
      skipping = name
      continue
    }
    const svg = name === 'svg' || here.namespaceURI === SVG
    const element = svg ? doc.createElementNS(SVG, name) : doc.createElement(name)
    for (const one of attrs.matchAll(/([^\s=/>]+)(?:="([^"]*)")?/g))
      element.setAttribute(one[1] ?? '', decoded(one[2] ?? ''))
    here.append(element)
    // The sprite: drawn once in the picture's own `<defs>`, so its symbols are not built here.
    if (name === 'svg' && element.getAttribute('class') === 'sr') {
      if (selfClosed !== '/') skipping = 'svg'
      continue
    }
    if (selfClosed !== '/' && !VOID.has(name)) open.push(element)
  }
  if (open.length !== 1)
    throw new Error(`desk.html leaves <${open[open.length - 1]?.localName}> open`)
}

// --- the page, booted

async function visited(world: DeskWorld, visit: Visit): Promise<Still[]> {
  if (!world.devices.includes(visit.device))
    throw new Error(`the server has no browser ${visit.device} signed in`)
  if (visit.outside !== undefined)
    throw new Error('the desk’s pictures are of a browser signed in, never its sign-in')
  if ((visit.presses?.length ?? 0) > 0 && visit.paths.length !== 1)
    throw new Error('a visit that presses anything is a visit of one path')
  const page = staged(world, visit)
  const doc = page.doc
  built(doc, readFileSync(DESK_PAGE, 'utf8'))
  page.go(visit.paths[0] ?? '/')
  // Resolved by the hook below to the script the server serves there, as a browser's `<script>` is.
  await import(BOOT)
  await page.settle()
  const shot: Still[] = []
  for (const [at, path] of visit.paths.entries()) {
    if (at > 0) {
      page.go(path)
      page.window.dispatchEvent(new StillEvent('popstate'))
      await page.settle()
    }
    for (const press of visit.presses ?? []) {
      pressed(doc, press, path)
      await page.settle()
    }
    drewItself(doc, path)
    onTop(doc)
    shot.push({
      path,
      width: visit.width,
      height: visit.height,
      pointer: visit.pointer,
      rootClass: doc.documentElement.className,
      theme: doc.documentElement.getAttribute('data-theme') ?? '',
      bodyClass: doc.body.className,
      body: doc.body.childNodes.map((node) => xhtmlOf(node, HTML)).join(''),
      title: doc.title,
      page: 'server-desk',
    })
  }
  return shot
}

/**
 * That what is about to be a picture is the desk, signed in and linked, with a
 * screen drawn — and a throw naming what it is instead. The page draws
 * something for every failure, which is right for a person and wrong for a
 * picture: a sign-in card, a link that never opened, an empty pane.
 */
function drewItself(doc: StillDocument, path: string): void {
  const said = doc.body.textContent.replace(/\s+/g, ' ').trim().slice(0, 160)
  if (doc.getElementById('nav')?.hidden !== false)
    throw new Error(`the desk did not sign in at ${path}; it says: ${said}`)
  if (!(doc.getElementById('state')?.className ?? '').includes('is-open'))
    throw new Error(`the desk at ${path} never linked; it says: ${said}`)
  const main = doc.getElementById('main')
  if (main === null || main.children.length === 0 || main.textContent.trim() === '')
    throw new Error(`the desk at ${path} drew nothing; it says: ${said}`)
  if (main.querySelector('.card.center') !== null)
    throw new Error(`the desk at ${path} is not a screen of work; it says: ${said}`)
  const missing = NOT_IN_PICTURE.exec(doc.body.textContent)
  if (missing !== null)
    throw new Error(`the desk at ${path} reads what its world does not answer: ${missing[0]}`)
}

/** A Response, as far as the desk reads one. */
function response(status: number, body: unknown) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (name: string) => (name === 'content-type' ? 'application/json' : null) },
    json: () => Promise.resolve(body),
    blob: () => Promise.resolve(new Blob([JSON.stringify(body)])),
  }
}

/** A session: any token the shape allows, since no server reads it back. */
const TOKEN = 'still'.repeat(8)

/**
 * The globals the page reaches for, put in place for good: this process is the
 * page's, and ends with it.
 */
function staged(world: DeskWorld, visit: Visit) {
  const doc = new StillDocument()
  doc.measured = visit.measured ?? {}
  doc.tall = visit.height
  // The desk draws its colours from the system's (`prefers-color-scheme`), and
  // from `data-theme` where it is set: set here, dark, as the away view it shares
  // its work view with is, and as its pictures always were.
  const theme = 'dark'
  doc.documentElement.setAttribute('data-theme', theme)
  const win = new Listening()
  const at = { pathname: '/', hash: '', search: '' }
  const store = new Map<string, string>()
  const until = new Date(world.now + 12 * 3_600_000).toISOString()

  /** What the server answers each request the page makes: a session, then the world's routes. */
  const fetched = (path: string | URL, init: { method?: string } = {}) => {
    const url = new URL(String(path), `https://${world.host}`)
    if ((init.method ?? 'GET') === 'POST') {
      if (url.pathname === '/v1/sessions/challenge')
        return Promise.resolve(response(200, { nonce: 'still-nonce-0000000000000000' }))
      if (url.pathname === '/v1/sessions')
        return Promise.resolve(response(201, { token: TOKEN, until }))
      // A press is not part of any picture: refused, so nothing looks done that was not.
      return Promise.resolve(response(409, { why: 'nothing is done in a picture' }))
    }
    return world
      .read(`${url.pathname}${url.search}`)
      .then((answer) => response(answer.status, answer.body))
  }

  /** The socket `LinkClient` dials: what it says is answered from the world, a turn later. */
  class Socket {
    binaryType = 'arraybuffer'
    readyState = 0
    onopen: (() => void) | null = null
    onmessage: ((message: { data: string }) => void) | null = null
    onclose: (() => void) | null = null
    onerror: (() => void) | null = null
    constructor() {
      later(() => {
        this.readyState = 1
        this.onopen?.()
      })
    }
    private answer(frame: ServerFrame) {
      later(() => this.onmessage?.({ data: JSON.stringify(frame) }))
    }
    send(data: string) {
      const frame = JSON.parse(data) as ClientFrame
      switch (frame.t) {
        case 'hello':
          return this.answer({
            t: 'welcome',
            v: 'tade/1',
            user: world.user,
            device: visit.device,
            epoch: 'still',
            until,
            caps: {
              ...frame.caps,
              glances: true,
              looks: true,
              views: true,
              tells: true,
              reads: true,
            },
            why: {},
          })
        case 'sub': {
          const lines = world.streams[frame.stream] ?? []
          for (const item of lines)
            this.answer({ t: 'ev', sub: frame.id, at: { epoch: 'still', seq: item.seq }, item })
          return this.answer({
            t: 'caught',
            sub: frame.id,
            at: { epoch: 'still', seq: lines[lines.length - 1]?.seq ?? 0 },
          })
        }
        case 'glance':
          return this.answer({ t: 'glanced', id: frame.id, glance: world.glance })
        case 'view': {
          const agent = world.view?.(frame.place, frame.task) ?? null
          return this.answer({
            t: 'viewed',
            id: frame.id,
            agent,
            refused: agent === null ? 'nothing of it is in this picture' : null,
          })
        }
        case 'read':
          // No agent's work is in a picture: said in the view's own words.
          return this.answer({
            t: 'readed',
            id: frame.id,
            body: null,
            refused: 'nothing of it is in this picture',
          })
        case 'unsub':
          return
        default:
          if ('id' in frame && typeof frame.id === 'string')
            this.answer({ t: 'refused', id: frame.id, why: 'nothing is done in a picture' })
      }
    }
    close() {
      this.readyState = 3
    }
  }

  /** IndexedDB, as far as `desk.js` keeps its device in it: this browser, signed in. */
  const me = {
    device: visit.device,
    user: world.user,
    algorithm: { name: 'Ed25519' },
    privateKey: {},
  }
  const asked = <T>(result: T) => {
    const request: { result: T; onsuccess: (() => void) | null; onerror: (() => void) | null } = {
      result,
      onsuccess: null,
      onerror: null,
    }
    later(() => request.onsuccess?.())
    return request
  }
  const indexedDB = {
    open: () =>
      asked({
        createObjectStore() {},
        transaction: () => ({
          objectStore: () => ({
            get: () => asked(me),
            put: () => asked(undefined),
            delete: () => asked(undefined),
          }),
        }),
      }),
  }

  const matches = (query: string) => {
    const wide = /\(min-width:\s*(\d+)px\)/.exec(query)
    const narrow = /\(max-width:\s*(\d+)px\)/.exec(query)
    const pointer = /\(pointer:\s*(\w+)\)/.exec(query)
    const scheme = /\(prefers-color-scheme:\s*(\w+)\)/.exec(query)
    if (wide !== null && visit.width < Number(wide[1])) return false
    if (narrow !== null && visit.width > Number(narrow[1])) return false
    if (pointer !== null && pointer[1] !== visit.pointer) return false
    if (scheme !== null && scheme[1] !== theme) return false
    return true
  }

  const put = (path: string) => {
    const url = new URL(path, `https://${world.host}`)
    at.pathname = url.pathname
    at.search = url.search
    at.hash = url.hash
  }
  const history = {
    state: null as unknown,
    pushState(state: unknown, _: string, path: string) {
      history.state = state
      put(path)
    },
    replaceState(state: unknown, _: string, path?: string) {
      history.state = state
      if (path !== undefined) put(path)
    },
    back() {},
  }
  const nothing = () => 0
  // The signature over a session's challenge, and the bytes a key is made of: nobody checks either here.
  const crypto = {
    subtle: { sign: () => Promise.resolve(new Uint8Array(64).buffer) },
    getRandomValues: <T extends ArrayBufferView>(bytes: T) => bytes,
    randomUUID: () => '00000000-0000-4000-8000-000000000000',
  }
  const replaced: Record<string, unknown> = {
    document: doc,
    window: globalThis,
    self: globalThis,
    location: {
      get pathname() {
        return at.pathname
      },
      get hash() {
        return at.hash
      },
      get search() {
        return at.search
      },
      get href() {
        return `https://${world.host}${at.pathname}${at.search}${at.hash}`
      },
      host: world.host,
      hostname: world.host,
      origin: `https://${world.host}`,
      reload() {},
      replace() {},
    },
    history,
    navigator: {
      userAgent: 'still',
      language: 'en-US',
      languages: ['en-US'],
      credentials: {},
      clipboard: { writeText: () => Promise.resolve() },
    },
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, String(value)),
      removeItem: (key: string) => store.delete(key),
    },
    matchMedia: (query: string) => ({
      matches: matches(query),
      media: query,
      addEventListener() {},
      removeEventListener() {},
    }),
    requestAnimationFrame: (draw: (at: number) => void) => {
      later(() => draw(0))
      return 0
    },
    cancelAnimationFrame: nothing,
    setTimeout: nothing,
    clearTimeout: nothing,
    setInterval: nothing,
    clearInterval: nothing,
    open: () => null,
    fetch: fetched,
    WebSocket: Socket,
    indexedDB,
    crypto,
    addEventListener: win.addEventListener.bind(win),
    removeEventListener: win.removeEventListener.bind(win),
    Node: StillNode,
    Element: StillElement,
    HTMLElement: StillElement,
    // Nothing on a still is being typed in.
    HTMLTextAreaElement: class {},
  }
  for (const [name, value] of Object.entries(replaced))
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
  Object.defineProperty(doc, 'hidden', { value: false, configurable: true })
  Date.now = () => world.now
  const spelt = {
    date: Date.prototype.toLocaleDateString,
    time: Date.prototype.toLocaleTimeString,
    both: Date.prototype.toLocaleString,
  }
  const pinned = (
    spell: (this: Date, locale?: string, opts?: Intl.DateTimeFormatOptions) => string,
  ) =>
    function (this: Date, _locale?: string, opts: Intl.DateTimeFormatOptions = {}) {
      return spell.call(this, 'en-US', { ...opts, timeZone: 'UTC' })
    }
  Date.prototype.toLocaleDateString = pinned(spelt.date)
  Date.prototype.toLocaleTimeString = pinned(spelt.time)
  Date.prototype.toLocaleString = pinned(spelt.both)

  return {
    doc,
    window: win,
    go: put,
    /** Every answer the page is waiting on, delivered, and every paint after it. */
    async settle() {
      let quiet = 0
      for (let turn = 0; turn < MOST; turn++) {
        await new Promise((done) => setImmediate(done))
        quiet = inFlight === 0 ? quiet + 1 : 0
        if (quiet >= QUIET) return
      }
      throw new Error(`the desk was still answering after ${MOST} turns`)
    },
  }
}

// The desk's scripts, as the server serves them, at the paths the page imports them by.
const scripts = new Map<string, string>()
for (const path of DESK_SCRIPTS) {
  const text = await deskScript(path)
  if (text === null) throw new Error(`the desk serves nothing at ${path}`)
  scripts.set(path, text)
}
const SCHEME = 'tade-desk:'
registerHooks({
  resolve: (specifier, context, next) =>
    scripts.has(specifier)
      ? { url: `${SCHEME}${specifier}`, shortCircuit: true }
      : next(specifier, context),
  load: (url, context, next) =>
    url.startsWith(SCHEME)
      ? { format: 'module', source: scripts.get(url.slice(SCHEME.length)), shortCircuit: true }
      : next(url, context),
})

const [module = '', name = '', visitAsked = '{}'] = process.argv.slice(2)
const loaded = (await import(module)) as Record<string, DeskWorld | undefined>
const world = loaded[name]
if (world === undefined) throw new Error(`${module} exports no desk world called ${name}`)
const drawn = await visited(world, JSON.parse(visitAsked) as Visit)
// Written and left to finish: an exit here could cut a pipe's write short.
process.stdout.write(JSON.stringify(drawn))
