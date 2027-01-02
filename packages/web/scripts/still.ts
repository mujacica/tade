import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import type { AgentIn } from '../src/agent.ts'
import type { WebMenus } from '../src/agent-menu.ts'
import type { Device } from '../src/devices.ts'
import type { DocumentsPage, DocumentsWanted } from '../src/documents.ts'
import type { SnapshotInput } from '../src/input.ts'
import type { PlainName, PlainPage, PlainWanted } from '../src/plain.ts'
import type { Reach } from '../src/reach.ts'
import type { TodosOut } from '../src/todos.ts'
import type { WebTrees } from '../src/trees.ts'
import type { WorkPageOut } from '../src/work.ts'
import type { Bounds } from './still-dom.ts'

// The away view, run with no browser: the page's own `boot.js`, routed to each
// screen a picture wants, over the projection of a made-up world — and what it
// built, written out as XHTML for `page-svg.ts` (in `packages/app`) to put in a
// picture.
//
// **Nothing here draws the page.** The page draws itself, through the same
// modules a phone loads, from the same answers the server would give it: the
// snapshot is `projector(...).snapshot()` handed over as the stream's first
// frame, `/api/devices` is `listing(...)`, and an agent's screen is
// `projector(...).agent(...)` — so a page that changes how it looks changes
// its pictures, and `packages/app/test/pictures.test.ts` says so in the commit
// that changed it. What stands in for the browser is `still-dom.ts`, and the
// globals the page reaches for (`still-visit.ts`).
//
// **A visit is a process of its own**, because a page load is a page of its
// own: the page keeps counters and sets in its modules — an id for each
// heading, which lists are folded — that start from nothing in a browser on
// every load, and would carry on from the last visit in a process that loaded
// the modules once. It also keeps every global the page needs out of whoever
// asked: a test worker never has its `fetch` or its clock replaced.
//
// **Fixed, so a picture is the same bytes on every machine**: the clock is the
// world's, the zone is UTC, a date the page lets the browser spell is spelt
// `en-US`, and no timer the page sets ever fires — the moment is the one after
// the snapshot and the answers it asked for, and nothing after it.

/** One browser's visit: a device, a size, a pointer, and the screens it is taken on, in order. */
export interface Visit {
  /** Which of the world's devices this is. */
  device: string
  width: number
  height: number
  pointer: 'fine' | 'coarse'
  /**
   * What the device's system says, light or dark: the page follows it
   * (`desk.css`'s `light-dark()`), and the still is drawn in it. Dark unless said.
   */
  theme?: 'light' | 'dark'
  /**
   * What a browser measured at this size, by selector, for the places in the
   * page that ask how much room they have (`StillDocument.measured`).
   */
  measured?: Readonly<Record<string, number>>
  /** Browser measurements for floating controls that must be placed at an anchor. */
  bounds?: Readonly<Record<string, Bounds>>
  paths: readonly string[]
  /** The snapshot arrived, then the stream closed: a golden of the held page. */
  offline?: boolean
  /**
   * What a person does on the screen before it is taken, in order: press the
   * button a name names — its `aria-label`, else its words — or type into
   * whatever has focus. How a picture shows what opens only on a press: Find
   * (`'Find or do anything'`), the confirm an act you cannot undo opens. Only
   * for a visit of one path, so which screen it is done on is never a guess,
   * and a name no button has is a page that changed, said rather than drawn.
   */
  presses?: readonly Press[]
  /**
   * The screen is the passkey login, drawn on purpose: the one page off the
   * Desk a picture may be of. Its device must be one the login is asked of —
   * reaching the machine from outside, at a name served over https, with a
   * login that has run out — or the visit is refused, as a login is anywhere
   * else.
   */
  outside?: 'login'
}

/** One thing a person does: press a button or a link by its name, or type into what has focus. */
export type Press = string | { type: string } | { link: string }

/** The made-up world a visit is drawn against. */
export interface World {
  now: number
  /** Every device that can get in, each with its name. */
  devices: readonly Device[]
  input: (reach: Reach) => SnapshotInput
  /**
   * Another place's projection, as the window makes it from what that place
   * said (`places.ts`: one page for every machine): what a page that chose it
   * follows on its own stream. Absent, a place has nothing to draw.
   */
  placeInput?: (place: string, reach: Reach) => SnapshotInput | null
  agent: (task: string) => AgentIn | null
  /** The newest page of one agent's own words, where the world has any. */
  work?: (task: string) => WorkPageOut | null
  /**
   * The Threads place as `GET /api/threads` answers it: the read `of` names
   * (`THREAD_READ_NAMES`) and its own
   * query, the protocol's JSON. Absent, this Tade shows no threads.
   */
  threads?: (name: string, query: URLSearchParams) => unknown
  /**
   * One plain screen as `GET /api/plain/:page` answers it (`plain.ts`): usage,
   * settings and the like, as the window's half reads them. Absent, or null
   * for a page, the screen is off, as the server answers with no half.
   */
  plain?: (page: PlainName, wanted: PlainWanted) => PlainPage | null
  menus?: WebMenus
  /** The list of documents as `GET /api/documents` answers it. Absent, none can be read. */
  documents?: (wanted: DocumentsWanted['list']) => DocumentsPage
  /** A project's changes, files and the rest, as `GET /api/tree/:kind` answers them. Absent, none is read. */
  trees?: WebTrees
  /** The to-do list as `GET /api/todos` answers it, `item` whole. Absent, none is read. */
  todos?: (item: string | null) => TodosOut
}

/** What one screen looked like: the frame's two outer elements' classes, and its body. */
export interface Still {
  path: string
  width: number
  height: number
  pointer: 'fine' | 'coarse'
  /** The `<html>` element's classes, which the stylesheet reads as `:root`'s. */
  rootClass: string
  /** The colours the page is drawn in: `light` or `dark`, as the visit's system said. */
  theme: string
  /** The `<body>`'s classes, and everything in it, as XHTML. */
  bodyClass: string
  body: string
  title: string
  /**
   * Which page it is of, where it is not the away view's: `server-desk` is Tade
   * Server's desk (`packages/server/src/desk/desk.html`), whose own stylesheet
   * and sprite `page-svg.ts` draws it with.
   */
  page?: 'server-desk'
}

/**
 * Where a world is, so a fresh process can load it: a module, by URL, and the
 * name it exports the world under.
 */
export interface WorldAt {
  module: string
  name: string
  /**
   * Which page is visited over it: the away view's (absent), or Tade Server's
   * desk (`server-desk`), whose world is a `DeskWorld`
   * (`packages/server/scripts/desk-world.ts`) and whose visit boots `desk.js`
   * (`packages/server/scripts/desk-still-visit.ts`).
   */
  page?: 'server-desk'
}

/** The world itself, from where it is. */
export async function worldAt(at: WorldAt): Promise<World> {
  const loaded = (await import(at.module)) as Record<string, World | undefined>
  const world = loaded[at.name]
  if (world === undefined) throw new Error(`${at.module} exports no world called ${at.name}`)
  return world
}

const VISIT = fileURLToPath(new URL('./still-visit.ts', import.meta.url))

/** The server desk's visit: the same shape of process, booting `desk.js` instead. */
const DESK_VISIT = fileURLToPath(
  new URL('../../server/scripts/desk-still-visit.ts', import.meta.url),
)

/** How long one visit may take before it is a page that hung rather than a slow one. */
const DEADLINE_MS = 60_000

/** Every screen of every visit, in the order the visits were given. */
export async function stillsOf(at: WorldAt, visits: readonly Visit[]): Promise<Still[]> {
  return (await Promise.all(visits.map((visit) => visitedApart(at, visit)))).flat()
}

/**
 * One visit, in a process of its own, and what it drew.
 *
 * Its environment is the zone and nothing else that could change a picture: no
 * locale, no `NODE_OPTIONS`, no home. A page that threw, hung or drew
 * something other than itself is a rejection carrying what it said.
 */
function visitedApart(at: WorldAt, visit: Visit): Promise<Still[]> {
  return new Promise((done, failed) => {
    const script = at.page === 'server-desk' ? DESK_VISIT : VISIT
    const child = spawn(process.execPath, [script, at.module, at.name, JSON.stringify(visit)], {
      env: { TZ: 'UTC', PATH: process.env.PATH ?? '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const out: Buffer[] = []
    const err: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk))
    const where = `${visit.device} ${visit.paths.join(' ')}`
    const late = setTimeout(() => {
      child.kill('SIGKILL')
      failed(new Error(`the page did not finish drawing ${where} in ${DEADLINE_MS / 1000}s`))
    }, DEADLINE_MS)
    child.on('error', (problem) => {
      clearTimeout(late)
      failed(problem)
    })
    child.on('close', (code) => {
      clearTimeout(late)
      const said = Buffer.concat(err).toString('utf8').trim()
      if (code !== 0) {
        failed(new Error(`the page could not be drawn at ${where}:\n${said}`))
        return
      }
      try {
        done(JSON.parse(Buffer.concat(out).toString('utf8')) as Still[])
      } catch {
        failed(
          new Error(`the page at ${where} answered with something that is not stills:\n${said}`),
        )
      }
    })
  })
}
