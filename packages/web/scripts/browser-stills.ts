import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  noDocument,
  noFiles,
  noPicture,
  noTile,
  noVersions,
  type WebDocuments,
} from '../src/documents.ts'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import { Tickets } from '../src/tickets.ts'
import { noPiece, noWork } from '../src/work.ts'
import { noFound } from '../src/work-find.ts'
import { actingStub } from '../test/harness.ts'
import { until } from './browser-until.ts'
import { type Still, stillsOf, type Visit, type World, type WorldAt, worldAt } from './still.ts'
import { xhtmlOf } from './still-xhtml.ts'

// Whether the README's pictures of the away view are the page, asked of a
// browser.
//
//   pnpm screens --page [dir]
//
// The pictures are the page's own modules run in a stand-in document
// (`still.ts`), which is what lets `pictures.test.ts` hold them to their bytes
// on a machine with no browser. What that cannot prove is that the stand-in
// builds what a browser builds. So this serves the same world through the real
// server, pairs a device through the real page, has Chromium build every screen
// of every visit at the same size, clock, zone and language, writes each out
// with **the same serializer** (`xhtmlOf`, handed to the page as its source),
// and compares the two:
//
// - `same` — the picture's document is the one Chromium built.
// - `layout` — they differ only in geometry: an SVG's coordinates and sizes.
//   That is the stand-in having no layout (`still-dom.ts`), and it is said, with
//   where, rather than passed over.
// - `differs` — text, a class, an element: the picture shows a page Chromium
//   does not build, and that is the one that has to be fixed.
//
// With a `dir`, it photographs both — the page in Chromium and each frame of
// the picture as an `<img>`, which is how a README shows it — for a person to
// look at side by side, because whether a picture *looks* right is not a thing
// a comparison of markup can say.
//
// **It needs a browser and says `unrun` without one**, like the harness it
// sits beside (`browser-desk.ts`). Playwright is a pinned dev dependency of
// @tade/web; Chromium is installed separately.

export interface StillCheck {
  /** `<device> <path>`. */
  at: string
  verdict: 'same' | 'layout' | 'differs' | 'unrun'
  said: string
}

/** What of Playwright this drives, typed here so the file checks where it is not installed. */
interface Engine {
  newContext: (opts: object) => Promise<Context>
  close: () => Promise<void>
}

interface Context {
  newPage: () => Promise<Page>
  addInitScript: (script: string) => Promise<void>
  clock: { setFixedTime: (time: number) => Promise<void> }
  storageState: () => Promise<object>
  close: () => Promise<void>
}

interface Page {
  goto: (url: string, opts?: object) => Promise<unknown>
  fill: (selector: string, value: string) => Promise<void>
  click: (selector: string) => Promise<void>
  getByRole: (
    role: 'button' | 'menuitem',
    opts: { name: string; exact: boolean },
  ) => {
    click: () => Promise<void>
    or: (other: ReturnType<Page['getByRole']>) => ReturnType<Page['getByRole']>
  }
  keyboard: { insertText: (words: string) => Promise<void> }
  waitForURL: (url: string, opts?: object) => Promise<void>
  waitForSelector: (selector: string, opts?: object) => Promise<unknown>
  evaluate: (body: string) => Promise<unknown>
  waitForTimeout: (ms: number) => Promise<void>
  screenshot: (opts: object) => Promise<unknown>
  setContent: (html: string) => Promise<void>
  setViewportSize: (size: { width: number; height: number }) => Promise<void>
}

const PLAYWRIGHT = 'playwright'

/**
 * The browser's platform, pinned to the one the picture is drawn on: the still
 * has none, so the page there writes Ctrl K for Find (`frame.js`'s
 * `FIND_KEY`), and Chromium on a Mac would write ⌘K and differ on every screen.
 */
export const PLATFORM = "Object.defineProperty(Navigator.prototype, 'platform', { get: () => '' })"

/**
 * The still has no speech recognition, so it draws no microphone beside a box
 * (`mic.js`); Chromium has, and would differ on every screen with one.
 */
export const NO_SPEECH = 'delete window.SpeechRecognition; delete window.webkitSpeechRecognition'

/** Expose this visit's streams so the picture's closed stream can be replayed. */
export const OFFLINE_STREAMS = `(() => {
  window.__footStreams = []
  const Open = window.EventSource
  window.EventSource = new Proxy(Open, {
    construct(target, args) {
      const stream = new target(...args)
      window.__footStreams.push(stream)
      return stream
    },
  })
})()`

/**
 * The Threads place's reads, answered as the picture's `/api/threads` answers
 * them (`still-visit.ts`): every one the world says, Recent and search too.
 */
export function threadsReadOf(said: (name: string, query: URLSearchParams) => unknown) {
  return async (name: string, query: string): Promise<string | null> => {
    const out = said(name, new URLSearchParams(query))
    return out === undefined ? null : JSON.stringify(out)
  }
}

/** The picture's list of documents as the server's half: none of them is opened in a picture. */
function documentsOf(list: NonNullable<World['documents']>): WebDocuments {
  return {
    list: async (wanted) => list(wanted),
    piece: async () => noDocument('off'),
    picture: async () => noPicture('off'),
    html: async () => ({ html: '', why: 'off' }),
    tile: async () => noTile('off'),
    files: async () => noFiles('off'),
    file: async () => null,
    ranged: async () => null,
    captions: async () => null,
    versions: async () => noVersions('off'),
  }
}

/** The attributes that are where a thing is drawn, which a document with no layout cannot know. */
const GEOMETRY = /\s(?:d|cx|cy|r|x|y|x1|x2|y1|y2|width|height|viewBox|points|transform)="[^"]*"/g

/** Where two documents part, with a little of each either side, or null where they do not. */
export function partedAt(picture: string, page: string): string | null {
  if (picture === page) return null
  let at = 0
  while (at < picture.length && picture[at] === page[at]) at++
  const from = Math.max(0, at - 80)
  return `picture: …${picture.slice(from, at + 80)}…\n  page:    …${page.slice(from, at + 80)}…`
}

/**
 * Every `class` attribute with its names in one order. Which order a page's
 * classes are in is how many times it redrew them — the rail takes a tile's
 * `mood-` and `edge-` off and puts them back after `on` — and means nothing.
 */
export function classesSorted(document: string): string {
  return document.replace(
    / class="([^"]*)"/g,
    (_, names: string) => ` class="${names.split(/\s+/).filter(Boolean).sort().join(' ')}"`,
  )
}

// Chromium lets the page measure itself and write these custom properties
// inline; the stand-in has no layout, so it cannot have those values. Only
// these declarations are ignored — every other inline style still counts.
const MEASURED_PROPERTIES = ['--dock-h', '--room']

/** A length to three places as Chromium writes one: a half goes to the even thousandth. */
function thousandths(n: string): number {
  const scaled = Number(n) * 1000
  const down = Math.floor(scaled)
  const near = scaled - down === 0.5 ? (down % 2 === 0 ? down : down + 1) : Math.round(scaled)
  return near / 1000
}

/** Inline styles without the runtime measurements a document with no layout cannot have. */
function measuredStylesRemoved(document: string): string {
  return document.replace(/ style="([^"]*)"/g, (_, style: string) => {
    const kept = style
      .split(';')
      .map((declaration) => declaration.trim())
      .filter((declaration) => {
        if (declaration === '') return false
        const colon = declaration.indexOf(':')
        const name = (colon === -1 ? declaration : declaration.slice(0, colon)).trim()
        return !MEASURED_PROPERTIES.includes(name)
      })
      // Chromium writes an inline length to three places, a half to even (444.688px, 347.312px).
      .map((declaration) =>
        declaration.replace(/(\d+\.\d{4,})px/g, (_, n: string) => `${thousandths(n)}px`),
      )
    return kept.length === 0 ? '' : ` style="${kept.join(';')}"`
  })
}

/** A class the foot's width fit adds is geometry, like an inline measurement. */
function layoutClassesRemoved(document: string): string {
  return document.replace(/ class="([^"]*)"/g, (_, names: string) => {
    const kept = names.split(/\s+/).filter((name) => name !== '' && name !== 'fb-cut')
    return kept.length === 0 ? '' : ` class="${kept.join(' ')}"`
  })
}

/** One screen, judged: the picture's document against the one Chromium built. */
export function judged(at: string, drawn: string, built: string): StillCheck {
  const picture = classesSorted(layoutClassesRemoved(measuredStylesRemoved(drawn)))
  const page = classesSorted(layoutClassesRemoved(measuredStylesRemoved(built)))
  const parted = partedAt(picture, page)
  if (parted === null) return { at, verdict: 'same', said: 'the document Chromium built' }
  const shapes = partedAt(picture.replace(GEOMETRY, ''), page.replace(GEOMETRY, ''))
  if (shapes === null)
    return {
      at,
      verdict: 'layout',
      said: `the same document but for where things are drawn, which needs a layout:\n  ${parted}`,
    }
  return { at, verdict: 'differs', said: shapes }
}

/**
 * Where a run's home is made: beside the dependencies, and never committed —
 * not the temp folder, where a `tade-` name is one the suite's own guard
 * answers for (`test/own-tmp.ts`). It is removed when the run ends.
 */
const SCRATCH = fileURLToPath(new URL('../../../node_modules/.cache/', import.meta.url))

/** Every screen of every visit, in a browser and as the picture has it. */
export async function stillsInBrowser(
  at: WorldAt,
  visits: readonly Visit[],
  opts: { dir?: string; picture?: string } = {},
): Promise<StillCheck[]> {
  const world = await worldAt(at)
  const stills = await stillsOf(at, visits)
  const names = visits.flatMap((visit) => visit.paths.map((path) => `${visit.device} ${path}`))
  let loaded: { chromium: { launch: (opts: object) => Promise<Engine> } }
  try {
    loaded = await import(PLAYWRIGHT)
  } catch {
    return names.map((at) => ({ at, verdict: 'unrun', said: 'playwright is not installed here' }))
  }
  let made: Engine
  try {
    made = await loaded.chromium.launch({ headless: true })
  } catch (problem) {
    const why = `a browser could not be started: ${String(problem)}`
    return names.map((at) => ({ at, verdict: 'unrun', said: why }))
  }
  await mkdir(SCRATCH, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'tade-away-stills-'))
  const { todos } = world
  const tickets = new Tickets()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, acting: true },
    acting: actingStub(),
    readingFor: (reach) => projector(world.input(reach), world.now, { agent: world.agent }),
    ...(world.work === undefined
      ? {}
      : {
          work: {
            page: async (task) => JSON.stringify(world.work?.(task) ?? noWork('none')),
            piece: async () => JSON.stringify(noPiece('off')),
            find: async () => JSON.stringify(noFound('off')),
            // A still has no new work to send. Hold the stream until the page goes away.
            follow: (_task, _thread, cursor, signal) =>
              new Promise((resolve) => {
                const gone = () =>
                  resolve({
                    json: null,
                    reset: false,
                    record: cursor?.record ?? '',
                    next: cursor?.after ?? 0,
                    why: null,
                  })
                if (signal.aborted) gone()
                else signal.addEventListener('abort', gone, { once: true })
              }),
          },
        }),
    ...(world.menus === undefined ? {} : { menus: world.menus }),
    ...(world.documents === undefined ? {} : { documents: documentsOf(world.documents) }),
    ...(world.trees === undefined ? {} : { trees: world.trees }),
    ...(todos === undefined ? {} : { todos: async (item: string | null) => todos(item) }),
    // The Threads place, as the picture's `/api/threads` answers it (`still-visit.ts`).
    ...(world.threads === undefined ? {} : { threads: { read: threadsReadOf(world.threads) } }),
    tickets,
    // The keypress at the machine, answered yes: every paired device is the
    // person's own, so there is nothing else to answer.
    confirm: async () => ({ let: true }),
  })
  const bound = await server.listen()
  const origin = `http://${bound.find((one) => one.startsWith('127.0.0.1')) ?? bound[0]}`
  if (opts.dir !== undefined) await mkdir(opts.dir, { recursive: true })
  const checks: StillCheck[] = []
  const paired = new Map<string, object>()
  let n = 0
  try {
    for (const visit of visits) {
      const device = world.devices.find((one) => one.id === visit.device)
      if (device === undefined) throw new Error(`the world has no device ${visit.device}`)
      const coarse = visit.pointer === 'coarse'
      const context = await made.newContext({
        viewport: { width: visit.width, height: visit.height },
        deviceScaleFactor: 2,
        hasTouch: coarse,
        isMobile: coarse,
        timezoneId: 'UTC',
        locale: 'en-US',
        colorScheme: visit.theme ?? 'dark',
        storageState: paired.get(visit.device),
      })
      try {
        await context.clock.setFixedTime(world.now)
        await context.addInitScript(PLATFORM)
        await context.addInitScript(NO_SPEECH)
        if (visit.offline === true) await context.addInitScript(OFFLINE_STREAMS)
        const page = await context.newPage()
        if (!paired.has(visit.device)) {
          await page.goto(`${origin}/pair#t=${tickets.mint(`${origin}/pair`, Date.now()).value}`)
          await page.waitForSelector('#label', { timeout: 10_000 })
          await page.fill('#label', device.label)
          await page.click('button.pair-press')
          await page.waitForURL(`${origin}/`, { timeout: 15_000 })
          paired.set(visit.device, await context.storageState())
        }
        for (const [at, path] of visit.paths.entries()) {
          if (at === 0) await page.goto(`${origin}${path}`)
          else
            await page.evaluate(
              `history.pushState(null, '', ${JSON.stringify(path)}); dispatchEvent(new PopStateEvent('popstate'))`,
            )
          await until(
            page,
            "document.querySelector('.side') !== null && document.querySelector('.row') !== null",
          )
          if (visit.offline === true) {
            const notice = JSON.stringify({
              said: 'Tade is closing, so this page stopped updating.',
            })
            await page.evaluate(
              `for (const stream of window.__footStreams) {
                stream.close()
                stream.dispatchEvent(new MessageEvent('notice', { data: ${JSON.stringify(notice)} }))
              }`,
            )
            await until(page, "document.querySelector('.footbar.is-offline') !== null")
          }
          for (const press of visit.presses ?? []) {
            if (typeof press === 'string') {
              const name = { name: press, exact: true }
              await page.getByRole('button', name).or(page.getByRole('menuitem', name)).click()
            } else if ('link' in press)
              await page.click(`a:visible:has-text(${JSON.stringify(press.link.trim())})`)
            else await page.keyboard.insertText(press.type)
          }
          const built = await settled(page)
          const still = stills[n] as Still
          const check = judged(`${visit.device} ${path}`, still.body, built)
          // Where the picture was told what a browser measures, what this one
          // does: the number to write down when the layout has moved.
          const asked = Object.keys(visit.measured ?? {})
          if (check.verdict !== 'same' && asked.length > 0) {
            const here = await page.evaluate(
              `${JSON.stringify(asked)}.map((one) => one + ' ' + (document.querySelector(one)?.clientWidth ?? 'absent'))`,
            )
            check.said += `\n  Chromium measures ${(here as string[]).join(', ')}`
          }
          const anchors = Object.keys(visit.bounds ?? {})
          if (anchors.length > 0) {
            const measured = await page.evaluate(
              `${JSON.stringify(anchors)}.map((selector) => {
                const node = document.querySelector(selector)
                return { selector, bounds: node?.getBoundingClientRect().toJSON(), scrollHeight: node?.scrollHeight }
              })`,
            )
            check.said += `\n  Chromium bounds ${JSON.stringify(measured)}`
          }
          checks.push(check)
          if (opts.dir !== undefined)
            // `caret: 'initial'`, because hiding the caret is Playwright writing
            // an inline style onto the box it is in — which the next screen's
            // document then carries as `style=""`, and reads as the page's.
            await page.screenshot({ path: join(opts.dir, `${n}-page.png`), caret: 'initial' })
          n += 1
        }
      } finally {
        await context.close()
      }
    }
    if (opts.dir !== undefined && opts.picture !== undefined)
      await photographed(made, opts.picture, opts.dir)
  } finally {
    try {
      await made.close()
      await server.close()
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  }
  return checks
}

/** The page's document once two reads a beat apart agree, which is a page that has stopped moving. */
/**
 * The body's nodes as the still writes them: a dialog in the browser's top
 * layer (`:modal`) marked `data-still-modal` and last, as `still-press.ts`'s
 * `onTop` puts it. Read off a copy, so the page itself is not moved.
 */
export function modalsOnTop(body: {
  querySelectorAll: (selector: string) => ArrayLike<{ matches: (selector: string) => boolean }>
  cloneNode: (deep: boolean) => unknown
}): unknown[] {
  type Copy = {
    childNodes: ArrayLike<unknown>
    querySelectorAll: (selector: string) => ArrayLike<Copy>
    setAttribute: (name: string, value: string) => void
    append: (node: unknown) => void
  }
  const copy = body.cloneNode(true) as Copy
  const dialogs = Array.from(body.querySelectorAll('dialog'))
  const copies = Array.from(copy.querySelectorAll('dialog'))
  const modal = copies.filter((_, at) => dialogs[at]?.matches(':modal') === true)
  for (const one of modal) {
    one.setAttribute('data-still-modal', '')
    copy.append(one)
  }
  return Array.from(copy.childNodes)
}

async function settled(page: Page): Promise<string> {
  const read = `(${modalsOnTop.toString()})(document.body).map((node) => (${xhtmlOf.toString()})(node, 'http://www.w3.org/1999/xhtml')).join('')`
  let last = String(await page.evaluate(read))
  for (let tries = 0; tries < 20; tries++) {
    await page.waitForTimeout(250)
    const now = String(await page.evaluate(read))
    if (now === last) return now
    last = now
  }
  return last
}

/** Each frame of the picture, alone, as an `<img>` — which is how a README draws it. */
async function photographed(made: Engine, picture: string, dir: string): Promise<void> {
  const frames = (picture.match(/<g id="f\d+"/g) ?? []).length
  const box = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(picture)
  const width = Math.ceil(Number(box?.[1] ?? 1280))
  const height = Math.ceil(Number(box?.[2] ?? 800))
  const context = await made.newContext({ viewport: { width, height }, deviceScaleFactor: 2 })
  try {
    const page = await context.newPage()
    for (let at = 0; at < frames; at++) {
      const one = picture.replace(
        '<style><![CDATA[',
        `<style><![CDATA[#f${at},#f${at} .still-html{opacity:1!important;animation:none!important}.f:not(#f${at}){display:none}`,
      )
      const data = Buffer.from(one).toString('base64')
      await page.setContent(
        `<body style="margin:0"><img src="data:image/svg+xml;base64,${data}" width="${width}"></body>`,
      )
      await page.waitForTimeout(300)
      await page.screenshot({ path: join(dir, `frame-${at}.png`) })
    }
    await writeFile(join(dir, 'picture.svg'), picture)
  } finally {
    await context.close()
  }
}
