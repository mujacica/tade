import { type Device, listing } from '../src/devices.ts'
import { keepingOf } from '../src/installable.ts'
import { passkeyStanding } from '../src/passkeys.ts'
import { projector } from '../src/reading.ts'
import { OFF, type Origin, reachOf, type Surface } from '../src/surface.ts'
import { noWork } from '../src/work.ts'
import { type Press, type Still, type Visit, type World, worldAt } from './still.ts'
import { Listening, StillDocument, StillElement, StillEvent, SVG } from './still-dom.ts'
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

async function visited(world: World, visit: Visit): Promise<Still[]> {
  const device = world.devices.find((one) => one.id === visit.device)
  if (device === undefined) throw new Error(`the world has no device ${visit.device}`)
  if ((visit.presses?.length ?? 0) > 0 && visit.paths.length !== 1)
    throw new Error('a visit that presses anything is a visit of one path')
  const reading = projector(world.input(reachOf(device)), world.now, { agent: world.agent })
  const page = staged(world, device, visit, reading)
  const doc = page.doc
  page.go(visit.paths[0] ?? '/')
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
    drewItself(doc, path, visit.outside)
    onTop(doc)
    shot.push({
      path,
      width: visit.width,
      height: visit.height,
      pointer: visit.pointer,
      rootClass: doc.documentElement.className,
      theme: doc.documentElement.getAttribute('data-theme') ?? '',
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
function drewItself(doc: StillDocument, path: string, outside: Visit['outside']): void {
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
  if ((doc.querySelector('.bars')?.children.length ?? 0) > 0)
    throw new Error(`the page at ${path} never went live; it says: ${said}`)
}

/** What a button is called, as a person or a screen reader hears it: its label, else its words. */
function nameOf(node: StillElement): string {
  const label = node.getAttribute('aria-label')
  if (label !== null && label.trim() !== '') return label.trim()
  // A key drawn beside the words (`kbd`) is a hint, not the name.
  const words = (one: StillElement): string =>
    one.childNodes
      .map((child) =>
        child instanceof StillElement
          ? child.localName === 'kbd'
            ? ''
            : words(child)
          : child.textContent,
      )
      .join('')
  return words(node).replace(/\s+/g, ' ').trim()
}

/** Whether a person could see a node to press it: neither it nor anything round it hidden. */
function shown(node: StillElement): boolean {
  for (let at: StillElement | null = node; at !== null; at = at.parentElement) {
    if (at.hidden) return false
    if (at.localName === 'dialog' && !at.open) return false
  }
  return true
}

/**
 * One thing a person does: the first button shown that is called the name, pressed —
 * inside an open dialog where one is up, as a modal leaves nothing under it to press —
 * or the words typed into what has focus.
 */
function pressed(doc: StillDocument, press: Press, path: string): void {
  if (typeof press !== 'string') {
    const field = doc.activeElement
    if (!(field instanceof StillElement) || !['input', 'textarea'].includes(field.localName))
      throw new Error(`nothing at ${path} has focus to type “${press.type}” into`)
    field.value = `${field.value}${press.type}`
    field.dispatchEvent(new StillEvent('input'))
    return
  }
  const up = doc.querySelectorAll('dialog[open]').filter(shown)
  const within = up.length > 0 ? up[up.length - 1] : doc.body
  const found = within
    ?.querySelectorAll('button')
    .find((one) => shown(one) && nameOf(one) === press)
  if (found === undefined) throw new Error(`the page at ${path} has no button called “${press}”`)
  found.click()
}

/**
 * A dialog opened as a modal is over everything, wherever its node is: the
 * browser's top layer, which a picture has not got. So it is drawn last in the
 * body (`data-still-modal`, which `page-svg.ts` lays over the whole page).
 */
function onTop(doc: StillDocument): void {
  for (const one of doc.querySelectorAll('dialog[open][data-still-modal]')) doc.body.append(one)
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
  doc.tall = visit.height
  const sprite = doc.createElementNS(SVG, 'svg')
  sprite.setAttribute('class', 'sprite')
  doc.body.append(sprite)
  const win = new Listening()
  const streams: (Listening & { readyState: number; close: () => void })[] = []
  const at = { pathname: '/', hash: '', search: '' }
  // The theme a visit asks for is the one kept on this device (`theme.js`'s key),
  // and the system's, so neither the kept choice nor `system` draws the other.
  const theme = visit.theme ?? 'dark'
  const store = new Map<string, string>(
    visit.theme === undefined ? [] : [['tade.next.theme', visit.theme]],
  )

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
    const work = /^\/api\/agent\/([^/]+)\/([^/]+)\/work$/.exec(url.pathname)
    if (work !== null)
      return answered(
        200,
        world.work?.(`${decodeURIComponent(work[1] ?? '')}/${decodeURIComponent(work[2] ?? '')}`) ??
          noWork('none'),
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
    constructor() {
      super()
      streams.push(this)
    }
    close() {
      this.readyState = 2
    }
  }

  const matches = (query: string) => {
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
      const stream = streams[streams.length - 1]
      if (stream === undefined) {
        const said = doc.body.textContent.replace(/\s+/g, ' ').trim().slice(0, 160)
        throw new Error(`the page opened no stream; it says: ${said}`)
      }
      stream.readyState = 1
      stream.dispatchEvent(new StillEvent('open'))
      stream.dispatchEvent(new StillEvent('snapshot', JSON.stringify(reading.snapshot())))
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
