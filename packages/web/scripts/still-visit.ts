import { menuHere } from '../src/agent-menu.ts'
import { type Device, listing } from '../src/devices.ts'
import { documentsWanted, noDocuments } from '../src/documents.ts'
import { keepingOf } from '../src/installable.ts'
import { passkeyStanding } from '../src/passkeys.ts'
import { isPlain, plainNone, plainOut, plainWanted } from '../src/plain.ts'
import { projector } from '../src/reading.ts'
import { THREAD_READ_NAMES } from '../src/reads.ts'
import { OFF, type Origin, reachOf, type Surface } from '../src/surface.ts'
import { isTreeKind, NOTHING, treeWanted } from '../src/trees.ts'
import { noWork } from '../src/work.ts'
import { type Still, type Visit, type World, worldAt } from './still.ts'
import { Listening, StillDocument, StillElement, StillEvent, SVG } from './still-dom.ts'
import { onTop, pressed } from './still-press.ts'
import { xhtmlOf } from './still-xhtml.ts'

// One visit to the away view's page, in a process of its own (`still.ts` starts
// it): the page's own `boot.js` booted in `still-dom.ts`'s document, answered
// the way the server answers it, taken to each screen the visit names — and
// what it built, written to stdout as JSON.
//
//   node packages/web/scripts/still-visit.ts <world module URL> <export> '<visit JSON>'
//
// Started with `TZ=UTC`, so a time the page spells is the same everywhere.

const BOOT = new URL('../src/assets/next/boot.js', import.meta.url)
/**
 * What an agent is drawn with, read when one is first opened (`agent-head-later.js`).
 * A picture is one moment, never the moment before it arrived: it is read before
 * the page boots, its sheet with the page's own (`sheetsLinked` names it).
 */
const AGENT_HEAD = new URL('../src/assets/next/agent-head-later.js', import.meta.url)

/** The foot's usage card, read after the first visit too. */
const USAGE = new URL('../src/assets/next/foot-card.js', import.meta.url)

/** What the orchestrator's panel is moved by, its press beside its name: the same. */
const DOCK = new URL('../src/assets/next/dock-move.js', import.meta.url)

async function visited(world: World, visit: Visit): Promise<Still[]> {
  const device = world.devices.find((one) => one.id === visit.device)
  if (device === undefined) throw new Error(`the world has no device ${visit.device}`)
  if ((visit.presses?.length ?? 0) > 0 && visit.paths.length !== 1)
    throw new Error('a visit that presses anything is a visit of one path')
  const reading = projector(world.input(reachOf(device)), world.now, { agent: world.agent })
  const page = staged(world, device, visit, reading)
  const doc = page.doc
  page.go(visit.paths[0] ?? '/')
  // The picture already has these sheets (`sheetsLinked`); no browser will fire a load.
  for (const [name, file] of [
    ['agent-pane-sheet', 'agent.css'],
    ['agent-head-sheet', 'agent-head.css'],
    ['foot-card-sheet', 'foot-card.css'],
    ['dock-sheet', 'dock.css'],
    ['shell-sheet', 'shell.css'],
    ['plain-sheet', 'plain.css'],
  ] as const) {
    const sheet = doc.createElement('link')
    sheet.setAttribute('class', name)
    sheet.setAttribute('rel', 'stylesheet')
    sheet.setAttribute('href', `/assets/next/${file}`)
    doc.head.append(sheet)
  }
  await ((await import(AGENT_HEAD.href)) as { agentHeadRead(): Promise<unknown> }).agentHeadRead()
  await import(USAGE.href)
  await import(DOCK.href)
  await import(BOOT.href)
  await page.settle()
  // The login opens no stream: the machine answers nothing more until it is used.
  if (visit.outside !== 'login') {
    page.connect()
    await page.settle()
  }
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
    drewItself(doc, path, visit.outside, visit.offline === true)
    onTop(doc)
    shot.push({
      path,
      width: visit.width,
      height: visit.height,
      pointer: visit.pointer,
      rootClass: doc.documentElement.className,
      // The page follows the system unless the device chose (`theme.js`): either is this.
      theme: doc.documentElement.getAttribute('data-theme') ?? visit.theme ?? 'dark',
      bodyClass: doc.body.className,
      body: doc.body.childNodes
        .map((node) => xhtmlOf(node, 'http://www.w3.org/1999/xhtml'))
        .join(''),
      title: doc.title,
    })
  }
  return shot
}

/**
 * That what is about to be a picture is the Desk, live, with its work on it —
 * and a throw naming what it is instead.
 *
 * The page draws something for every failure, which is right for a person and
 * wrong for a picture: a boot that threw says it could not be opened, a refused
 * session is sent to pairing, and a refused snapshot is a bar over a page that
 * never went live. Each is a real screen, and a picture of one is a README
 * showing a broken page with every test passing.
 */
function drewItself(
  doc: StillDocument,
  path: string,
  outside: Visit['outside'],
  offline: boolean,
): void {
  const said = doc.body.textContent.replace(/\s+/g, ' ').trim().slice(0, 160)
  // The login, asked for: it and nothing else, with its press there to be pressed.
  if (outside === 'login') {
    const press = doc.querySelector('main.outside.login .login-press')
    if (press === null || press.hidden)
      throw new Error(`the page at ${path} is not the passkey login; it says: ${said}`)
    return
  }
  if (doc.querySelector('main.outside') !== null || doc.querySelector('.side') === null)
    throw new Error(`the page did not start at ${path}; it says: ${said}`)
  if (doc.querySelectorAll('.row').length === 0)
    throw new Error(`the page at ${path} has no work on it; it says: ${said}`)
  if (!offline && (doc.querySelector('.bars')?.children.length ?? 0) > 0)
    throw new Error(`the page at ${path} never went live; it says: ${said}`)
  if (offline && doc.querySelector('.footbar.is-offline') === null)
    throw new Error(`the page at ${path} did not draw its disconnected foot; it says: ${said}`)
}

/** How long a passkey login lasts, at the default hours. */
const PASSKEY_MS = 12 * 3_600_000

/**
 * The door a device comes in by: this machine's own loopback, where it paired at
 * `localhost`, or the public listener at the https name it paired at — where
 * the machine asks for a passkey (`passkeys.ts`'s `asks`).
 */
function doorOf(device: Device): { origin: Origin; surface: Surface } {
  const surface = { ...OFF, enabled: true, passkeyMs: PASSKEY_MS }
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(device.host))
    return { origin: { scheme: 'http', host: 'localhost', listener: 'loopback' }, surface }
  return {
    origin: { scheme: 'https', host: device.host, listener: 'public' },
    surface: { ...surface, publicName: device.host },
  }
}

/** A Response, as far as `boot.js`'s `ask` reads one. */
const answered = (status: number, body: unknown) =>
  Promise.resolve({ status, json: () => Promise.resolve(body) })

/**
 * The globals the page reaches for, put in place for good: this process is the
 * page's, and ends with it.
 */
function staged(world: World, device: Device, visit: Visit, reading: ReturnType<typeof projector>) {
  const door = doorOf(device)
  const doc = new StillDocument()
  doc.measured = visit.measured ?? {}
  doc.bounds = visit.bounds ?? {}
  doc.wide = visit.width
  doc.tall = visit.height
  const sprite = doc.createElementNS(SVG, 'svg')
  sprite.setAttribute('class', 'sprite')
  doc.body.append(sprite)
  const win = new Listening()
  const streams: (Listening & { readyState: number; place: string; close: () => void })[] = []
  const at = { pathname: '/', hash: '', search: '' }
  // What the system says, light or dark: the page follows it, as it follows a device's.
  const theme = visit.theme ?? 'dark'
  const store = new Map<string, string>()

  /** Another place's projection, made by the same projector over what the world says it said. */
  const placeSnapshot = (place: string) => {
    const input = world.placeInput?.(place, reachOf(device, place))
    return input ? projector(input, world.now, { agent: world.agent }).snapshot() : null
  }

  /** What the server answers each `GET` the page makes, out of the same functions. */
  const fetched = (path: string, init: { method?: string } = {}) => {
    const url = new URL(path, 'http://still.invalid')
    if ((init.method ?? 'GET') !== 'GET') return answered(404, null)
    if (url.pathname === '/api/devices')
      return answered(
        200,
        listing(
          device,
          world.devices,
          keepingOf({ installing: false, keepsView: false }),
          // What the server's own function answers this device, at the door
          // it comes in by, at the default hours: on this machine's loopback
          // nothing is asked, so the page draws no bar, and from outside its
          // login is the world's to have run out or not — never written here.
          passkeyStanding(device, door.origin, door.surface, world.now),
        ),
      )
    if (url.pathname === '/api/snapshot') return answered(200, reading.snapshot())
    const menu = /^\/api\/agent\/([^/]+)\/([^/]+)\/menu$/.exec(url.pathname)
    if (menu !== null)
      return menuHere(
        { project: decodeURIComponent(menu[1] ?? ''), task: decodeURIComponent(menu[2] ?? '') },
        reachOf(device),
        { acting: true },
        { readingFor: () => reading, ...(world.menus === undefined ? {} : { menus: world.menus }) },
      ).then((body) => answered(200, body))
    const work = /^\/api\/agent\/([^/]+)\/([^/]+)\/work$/.exec(url.pathname)
    if (work !== null)
      return answered(
        200,
        world.work?.(`${decodeURIComponent(work[1] ?? '')}/${decodeURIComponent(work[2] ?? '')}`) ??
          noWork('none'),
      )
    // The Threads place: the read `of` names, answered as the window's half answers it.
    if (url.pathname === '/api/threads') {
      const of = url.searchParams.get('of')
      if (of === null || !THREAD_READ_NAMES.some((one) => one === of)) return answered(400, null)
      const said = world.threads?.(of, url.searchParams)
      return answered(200, said ?? { why: 'this Tade does not show its threads to a device' })
    }
    // A plain screen, refused and read as the server's `plainPage` does, its words cleaned by `plainOut`.
    const plain = /^\/api\/plain\/([^/]+)$/.exec(url.pathname)
    if (plain !== null) {
      const page = decodeURIComponent(plain[1] ?? '')
      if (!isPlain(page)) return answered(404, null)
      const wanted = plainWanted(url.searchParams)
      if (wanted === null) return answered(400, null)
      return answered(200, plainOut(world.plain?.(page, wanted) ?? plainNone(page, 'off'), []))
    }
    // What a project's side says closed: its documents, its changes and files, and the to-dos.
    if (url.pathname === '/api/documents') {
      const wanted = documentsWanted('list', url.searchParams)
      if (wanted === null) return answered(400, null)
      return answered(200, world.documents?.(wanted) ?? noDocuments('off'))
    }
    const tree = /^\/api\/tree\/([^/]+)$/.exec(url.pathname)
    if (tree !== null) {
      const kind = decodeURIComponent(tree[1] ?? '')
      if (!isTreeKind(kind)) return answered(404, null)
      const wanted = treeWanted(kind, url.searchParams)
      if (wanted === null) return answered(400, null)
      if (world.trees === undefined) return answered(200, NOTHING[kind]('off'))
      return world.trees.read(kind, wanted).then((body) => answered(200, body))
    }
    if (url.pathname === '/api/todos')
      return answered(
        200,
        world.todos?.(url.searchParams.get('item') || null) ?? {
          todos: [],
          parts: [],
          left: 0,
          why: 'off',
        },
      )
    const agent = /^\/api\/agent\/([^/]+)\/([^/]+)$/.exec(url.pathname)
    if (agent !== null)
      return answered(
        200,
        reading.agent(
          `${decodeURIComponent(agent[1] ?? '')}/${decodeURIComponent(agent[2] ?? '')}`,
        ),
      )
    return answered(404, null)
  }

  class Stream extends Listening {
    readyState = 0
    /** The place it follows (`?m=`): this machine where none, whose projection is `reading`. */
    readonly place: string
    constructor(url = '') {
      super()
      this.place = new URL(url, 'http://still.invalid').searchParams.get('m') ?? 'here'
      streams.push(this)
    }
    close() {
      this.readyState = 2
    }
  }

  // A comma is an or, as a browser reads it: `SPLIT` is two queries, either of which holds.
  const matches = (query: string) => query.split(',').some(matchesOne)
  const matchesOne = (query: string) => {
    const wide = /\(min-width:\s*(\d+)px\)/.exec(query)
    const narrow = /\(max-width:\s*(\d+)px\)/.exec(query)
    const tall = /\(min-height:\s*(\d+)px\)/.exec(query)
    const low = /\(max-height:\s*(\d+)px\)/.exec(query)
    const pointer = /\(pointer:\s*(\w+)\)/.exec(query)
    const scheme = /\(prefers-color-scheme:\s*(\w+)\)/.exec(query)
    if (wide !== null && visit.width < Number(wide[1])) return false
    if (narrow !== null && visit.width > Number(narrow[1])) return false
    if (tall !== null && visit.height < Number(tall[1])) return false
    if (low !== null && visit.height > Number(low[1])) return false
    if (pointer !== null && pointer[1] !== visit.pointer) return false
    if (scheme !== null && scheme[1] !== theme) return false
    // One continuous rectangle, never a spanned device, as `still-css.ts`'s `mediaAt` answers it.
    const segments = /\((?:horizontal|vertical)-viewport-segments:\s*(\d+)\)/.exec(query)
    const spanning = /\(spanning:\s*([\w-]+)\)/.exec(query)
    if (segments !== null && segments[1] !== '1') return false
    if (spanning !== null && spanning[1] !== 'none') return false
    return true
  }

  /** The address, as the page reads it back. */
  const put = (path: string) => {
    const url = new URL(path, 'http://still.invalid')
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
  const replaced: Record<string, unknown> = {
    document: doc,
    window: globalThis,
    self: globalThis,
    // The visit's viewport, as a browser's window says it: what a grip may be dragged to reads it (`sizes.js`).
    innerWidth: visit.width,
    innerHeight: visit.height,
    // And its screen, which it fills: whether it is a phone's is read off it (`aside.js`).
    screen: { width: visit.width, height: visit.height },
    // A still has no stylesheet to compute, so a node's style is what is written on it; without one
    // the page leaves out what only a browser that styles adds, as `aside.js`'s probe.
    getComputedStyle: (node: StillElement) => node.style,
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
      host: device.host,
      origin: 'http://still.invalid',
      reload() {},
      replace() {},
    },
    history,
    navigator: { userAgent: 'still', language: 'en-US', languages: ['en-US'] },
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
    // The next frame comes once what is running has run, as a browser's does.
    requestAnimationFrame: (draw: (at: number) => void) => {
      setImmediate(() => draw(0))
      return 0
    },
    cancelAnimationFrame: nothing,
    setTimeout: nothing,
    clearTimeout: nothing,
    setInterval: nothing,
    clearInterval: nothing,
    fetch: fetched,
    EventSource: Stream,
    addEventListener: win.addEventListener.bind(win),
    removeEventListener: win.removeEventListener.bind(win),
    Element: StillElement,
    HTMLElement: StillElement,
  }

  for (const [name, value] of Object.entries(replaced))
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
  Date.now = () => world.now
  // The zone is the process's (`TZ`, set by whoever started it); the language
  // is pinned here, because a default locale is read from the machine.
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
    go(path: string) {
      put(path)
    },
    /** The stream opens and its first frame is the snapshot, as the server sends it. */
    connect() {
      const open = streams.filter((one) => one.readyState !== 2)
      if (open.length === 0) {
        const said = doc.body.textContent.replace(/\s+/g, ' ').trim().slice(0, 160)
        throw new Error(`the page opened no stream; it says: ${said}`)
      }
      // Each stream is answered as the server answers it: this machine's
      // projection, or the place's it follows, made as the window makes one.
      for (const stream of open) {
        const snapshot = stream.place === 'here' ? reading.snapshot() : placeSnapshot(stream.place)
        if (snapshot === null) continue
        stream.readyState = 1
        stream.dispatchEvent(new StillEvent('open'))
        stream.dispatchEvent(new StillEvent('snapshot', JSON.stringify(snapshot)))
        if (visit.offline === true)
          stream.dispatchEvent(
            new StillEvent(
              'notice',
              JSON.stringify({ said: 'Tade is closing, so this page stopped updating.' }),
            ),
          )
      }
    },
    /** Every answer the page is waiting on, delivered, and every paint after it. */
    async settle() {
      for (let n = 0; n < 8; n++) await new Promise((done) => setImmediate(done))
    },
  }
}

const [module = '', name = '', asked = '{}'] = process.argv.slice(2)
const drawn = await visited(await worldAt({ module, name }), JSON.parse(asked) as Visit)
// Written and left to finish: an exit here could cut a pipe's write short.
process.stdout.write(JSON.stringify(drawn))
