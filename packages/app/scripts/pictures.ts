import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { stillsOf, type Visit, type WorldAt } from '../../web/scripts/still.ts'
import { skinFor } from '../src/skin.ts'
import { draw } from '../src/view.ts'
import { AWAY_PHONE, DESK, PHONE } from '../test/screens/scenarios/away-page.ts'
import { SCENARIOS, type Scenario } from '../test/screens/scenarios.ts'
import { type Box, cropGrid, reel, type Shot, screen, shot } from './ansi-svg.ts'
import { DARK_LOGO, LIGHT_LOGO, logo } from './logo-svg.ts'
import { type PageFrame, pageReel } from './page-svg.ts'
import { GHOSTTY, type Grid, toGrid } from './terminal.ts'

// The pictures the README is made of.
//
// Every one is drawn from a scenario the golden tests already protect, so the
// README cannot show a window Tade no longer has: change how something looks,
// run `pnpm screens --assets`, and the page shows the new one. Nothing here is
// taken by hand, and nothing is touched up.
//
// A picture is a scenario and a rectangle of it. The rectangle is the whole
// window where the point is the window, and the panel alone where the point is
// the panel — the same crop a person would make with a screenshot tool, except
// that this one is written down.
//
// **The away view's page is in here too, and it is not a photograph.** A
// browser is deliberately not in this repository's lockfile, so nothing one
// took could be redrawn by `pnpm screens --assets` or held to its bytes by
// `pictures.test.ts`. So the page draws itself instead: `PAGE_REEL` runs the
// page's own `boot.js` and every screen it routes to in a stand-in document
// (`packages/web/scripts/still.ts`), over the projection of a made-up world
// (`scenarios/away-page.ts`), and puts what it built — with the page's own
// stylesheets, pinned to the size it is of — in an SVG's `<foreignObject>`
// (`page-svg.ts`), which the browser showing the README lays out. Bytes that are
// the same on every machine, of a page that changes when the page does. Whether
// the stand-in builds what Chromium builds is `packages/web/scripts/
// browser-stills.ts`'s question, where a browser is on the machine.

export interface Picture {
  /** File name under the pictures folder. */
  file: string
  /** The scenario it is drawn from. */
  scenario: string
  /** Alt text: what somebody who cannot see it is told. */
  about: string
  /**
   * Which part of the screen: a rectangle, or `'panel'` for whatever panel is
   * over the window — which is found by its own border, so a panel that grows
   * a row is still framed rather than cut in half.
   */
  crop?: Box | 'panel'
  /** The caption in the frame's title bar. No title bar, left out. */
  title?: string
}

export interface Reel {
  file: string
  about: string
  title?: string
  /**
   * The frames, in order, with how long each is held in seconds. Every frame
   * is drawn at the size of the first one's scenario: a taller window draws
   * more of the same list, never something else, and `pictures.test.ts` holds
   * every frame of a reel to the first one's width.
   */
  frames: readonly { scenario: string; hold: number }[]
}

/**
 * The features, a reel each: several screens of one part of Tade one after
 * another, so the README shows a group of features in one picture rather
 * than a still per feature.
 *
 * `window.svg` opens on an agent asking for approval in the whole window,
 * because whatever draws no animation — a thumbnailer, and the card tade.sh
 * unfurls a link with, which is this file at its own 1032 × 630 — shows the
 * first frame.
 */
export const REELS: readonly Reel[] = [
  {
    file: 'window.svg',
    title: 'tade — agents',
    about:
      'Agents in the Tade window: one held at a command it wants to run, with Allow once and ' +
      'Deny; one at work, its reads and edits folded to a line and what it is writing now; a ' +
      'changed file open in the editor with a comment being written on a line; and two agents ' +
      'the forecast says would collide in one file, each marked ⇄.',
    frames: [
      { scenario: 'watching-an-agent', hold: 4 },
      { scenario: 'an-agent-on-pi-durable', hold: 4 },
      { scenario: 'commenting-on-a-change-in-the-editor', hold: 4 },
      { scenario: 'work-that-would-collide', hold: 4 },
    ],
  },
  {
    file: 'orchestrator.svg',
    title: 'tade — the orchestrator',
    about:
      'The orchestrator: answering a request with each tool shown as it runs and one failing ' +
      'with the reason; changing approvals.mode on your own words; the plan, a column per step ' +
      'and the reason for every wait; and a watch that starts an agent on each new Sentry issue.',
    frames: [
      { scenario: 'orchestrator-at-work', hold: 4 },
      { scenario: 'a-setting-changed-on-your-words', hold: 4 },
      { scenario: 'the-plan', hold: 4 },
      { scenario: 'a-watch', hold: 4 },
    ],
  },
  {
    file: 'inbox.svg',
    title: 'tade — every machine',
    about:
      'The Inbox and the machine rail: what waits on you on every machine in one list, a ' +
      'question, one whose answer changes a setting, and a document with Tade’s brief and quick ' +
      'answers; a channel’s threads with ' +
      'one open as a whole conversation; then a linked Tade Server ' +
      'chosen on the rail with its projects as tabs, one of its agents asking to run gh api, ' +
      'and its own orchestrator.',
    frames: [
      { scenario: 'the-inbox', hold: 5 },
      { scenario: 'an-inbox-answer-that-changes-a-setting', hold: 4 },
      { scenario: 'the-inbox-document', hold: 5 },
      { scenario: 'a-channel-holding-two-projects', hold: 5 },
      { scenario: 'a-project-on-another-machine', hold: 3 },
      { scenario: 'an-agent-on-another-machine', hold: 4 },
      { scenario: 'another-machines-orchestrator', hold: 4 },
    ],
  },
  {
    file: 'work.svg',
    title: 'tade — what the work came to',
    about:
      'What an agent’s work came to: its own commits, the review it is out for and the ' +
      'project’s checks run here, the tests red; a review with its checks and verdicts; and ' +
      'the failing check opened, with the file and line it failed at.',
    frames: [
      { scenario: 'what-an-agent-has-done', hold: 5 },
      { scenario: 'a-review-in-front-of-you', hold: 4 },
      { scenario: 'a-check-that-failed-opened', hold: 4 },
    ],
  },
  {
    file: 'jev.svg',
    title: 'tade — Jev',
    about: 'Jev, the judge: what it read today and where every finding stands.',
    frames: [{ scenario: 'what-jev-flagged', hold: 4 }],
  },
  {
    file: 'extensions.svg',
    title: 'tade — extensions, models and search',
    about:
      'Extensions and MCP servers, each with its tools and what it needs; the model picker, ' +
      'saying what pays for each model; Accounts, with how much of a plan is used; task size ' +
      'bump detectors with editable thresholds; and ctrl+k search over every worktree.',
    frames: [
      { scenario: 'extensions', hold: 4 },
      { scenario: 'mcp-servers', hold: 4 },
      { scenario: 'choosing-a-model', hold: 4 },
      { scenario: 'settings-accounts', hold: 4 },
      { scenario: 'settings-task-size-bumps', hold: 4 },
      { scenario: 'searching', hold: 4 },
    ],
  },
]

/** A frame of the hero: a screen of the window, or one of the pages' own screens. */
export type HeroFrame =
  | { scenario: string; hold: number; caption: string }
  | { page: 'away' | 'away-phone' | 'server'; hold: number }

/**
 * The picture at the top of the README: the window, the Inbox, the away view
 * on a laptop and on a phone, and Tade Server's desk, one after another.
 *
 * One reel of two kinds of frame — the window's screens drawn by `draw` and
 * scaled into the room (`ansi-svg.ts`'s `screen`), and the pages' own screens
 * from `PAGE_REEL` and `SERVER_REEL`, the first of each, in dark — cut by the
 * same stylesheet (`page-svg.ts`). Every one is drawn by the program, so
 * the hero changes when anything it shows does.
 */
export const HERO = {
  file: 'tade.svg',
  about:
    'Tade: an agent in the window asking to run a command, with Allow once and Deny; the ' +
    'orchestrator answering a request, each tool shown as it runs; the Inbox, what waits on ' +
    'you on every machine; the same work on a laptop’s browser and on a phone; and Tade ' +
    'Server’s desk.',
  width: 1280,
  height: 800,
  /** The window's size for its screens: a wide terminal, scaled into the room. */
  screen: { width: 160, height: 46 },
  frames: [
    { scenario: 'watching-an-agent', hold: 4, caption: 'tade — an agent asking to run a command' },
    { scenario: 'orchestrator-at-work', hold: 4, caption: 'tade — the orchestrator at work' },
    { scenario: 'the-inbox', hold: 4, caption: 'tade — the Inbox, from every machine' },
    { page: 'away', hold: 4 },
    { page: 'away-phone', hold: 5 },
    { page: 'server', hold: 4 },
  ] as readonly HeroFrame[],
} as const

/**
 * The logo at the top of the README, one for a dark page and one for a light
 * one (`logo-svg.ts`): the Tade mark turning beside the wordmark.
 */
export const LOGOS = [
  { file: 'logo-dark.svg', ink: DARK_LOGO },
  { file: 'logo-light.svg', ink: LIGHT_LOGO },
] as const

/**
 * What Chromium measures of the foot on a 1280 desk: `pnpm screens --page` says it again.
 */
const FOOT_AT = {
  measured: { '.footbar': 1280 },
  bounds: {
    '.fb-machine': { x: 762, y: 777, width: 278, height: 13 },
    '.fb-money': { x: 1052, y: 777, width: 216, height: 13 },
  },
} as const

/**
 * Away, as the README shows it: on a laptop, and then on a phone — the
 * agents, one agent open, and the navigation and actions around them.
 *
 * Every frame is a path the Desk routes, on a device of `PAGE_WORLD`'s, at the
 * size it is drawn.
 */
export const PAGE_REEL = {
  file: 'away-page.svg',
  about:
    'Away on a laptop: an agent asking to run npm i stripe@15, the orchestrator along the ' +
    'bottom, and a queued agent’s action dropdown in light mode. A disconnected foot keeps only ' +
    'its warning and page links. On a phone: agent rows with ' +
    'quick actions, the docked reply composer, the machines and screens drawer, and the size ' +
    'picker for starting a queued agent. Threads: the channels, #releases as its messages, each ' +
    'with who answered under it, and beside it a thread where Tade started an agent whose ' +
    'question is a card answered in place, also in the Inbox.',
  width: 1280,
  height: 800,
  /** Where a phone would type it, which is where `tade web` says it listens. */
  at: 'localhost:7654',
  /** Where the world is, so each visit's own process can load it. */
  world: {
    module: new URL('../test/screens/scenarios/away-page.ts', import.meta.url).href,
    name: 'PAGE_WORLD',
  } satisfies WorldAt,
  desk: {
    device: DESK.id,
    width: 1280,
    height: 800,
    pointer: 'fine',
    paths: ['/?v=agents&j=checkout&t=checkout/stripe-v15'],
    ...FOOT_AT,
  } satisfies Visit,
  deskHold: 4,
  phone: {
    device: PHONE.id,
    width: 360,
    height: 744,
    pointer: 'coarse',
    // Off Tade's own page, a phone does not draw the conversation (`phone.css`),
    // so Chromium measures it 0 tall and its list draws nothing.
    bounds: { '.talk-scroll': { x: 0, y: 0, width: 0, height: 0 } },
    paths: ['/?v=agents&j=checkout', '/?t=checkout/stripe-v15', '/?v=you'] as const,
  } satisfies Visit,
  phoneHold: 6,
} as const

/**
 * The Smart queue's heading, folded until somebody opens it: its name is its word, what it says
 * closed and how many wait, as the page writes them one after another.
 */
const SMART_QUEUE = 'Smart queueNext: Refund flow on the ledger2'
const REFUND_FLOW_ACTIONS = 'More about Refund flow on the ledger'

/**
 * The Threads place in the reel (Amir, 28 Dec: "Channels only, one default
 * #general"): on the desk the channels, #releases and a thread beside it with its
 * agent's question as a card; on phones each of the three.
 */
export const THREADS_PAGE = {
  channel: '/?v=threads&w=channel:releases',
  thread: '/?v=threads&w=channel:releases&at=task:checkout/stripe-v15',
  rail: '/?v=threads',
} as const

/** The light views trade a repeat for the dropdown and the size picker it opens. */
export function awayPictureVisits(theme: 'dark' | 'light'): {
  desk: Visit
  phones: Visit[]
  threads: { desk: Visit; phones: Visit[] }
} {
  const { desk, phone } = PAGE_REEL
  const [agents, approval, inbox] = phone.paths
  const onPhone = { ...phone, theme }
  const threads = {
    desk: { ...desk, theme, paths: [THREADS_PAGE.thread] },
    phones: [THREADS_PAGE.rail, THREADS_PAGE.channel, THREADS_PAGE.thread].map((path) => ({
      ...onPhone,
      paths: [path],
    })),
  }
  return {
    threads,
    desk:
      theme === 'dark'
        ? { ...desk, theme }
        : {
            ...desk,
            theme,
            presses: [SMART_QUEUE, REFUND_FLOW_ACTIONS],
            bounds: {
              ...FOOT_AT.bounds,
              // Where the queue's first ⋯ stands with the queue open, read off the picture at
              // 1280 × 800, and the menu under it: its right edge on the ⋯'s, 4 below.
              '[aria-label="More about Refund flow on the ledger"]': {
                x: 302,
                y: 345,
                width: 28,
                height: 36,
              },
              '.agent-actions': { x: 10, y: 385, width: 320, height: 307, scrollHeight: 305 },
            },
          },
    phones: [
      {
        ...onPhone,
        paths: [agents],
        ...(theme === 'light' ? { presses: [SMART_QUEUE, REFUND_FLOW_ACTIONS, 'Start now'] } : {}),
      },
      { ...onPhone, paths: [approval] },
      { ...onPhone, paths: [inbox], presses: ['Open machines and screens, 4 waiting'] },
    ],
  }
}

/**
 * One screen of the away page a picture may be of that only a press, another
 * machine or a door off this one reaches: a world, a visit, and where the
 * page is. Not in the README; tade.sh's sync asks for each by its name
 * (`from`), and `page-stills.test.ts` holds each to what it is of.
 */
export interface PageStill {
  about: string
  at: string
  world: WorldAt
  visit: Visit
}

/** Every machine: the Tade Server this Mac links to, chosen on the rail — its projects and agents. */
export const MACHINES_PAGE = {
  about:
    'Tade’s page on a laptop with build-box chosen on the machine rail: the Tade Server this Mac ' +
    'links to, drawn as this Mac is — its own project tabs, mobile and nightly, and mobile’s ' +
    'agents beside them, the 4.2 release notes waiting on you and a flaky login test being looked into.',
  at: PAGE_REEL.at,
  world: PAGE_REEL.world,
  visit: { ...PAGE_REEL.desk, paths: ['/?m=build-box&v=agents&j=mobile'] },
} as const satisfies PageStill

/** Find or do anything: ⌘K over the open agent, every act it lists. */
export const FIND_PAGE = {
  about:
    'Tade’s page on a laptop with Find open over stripe-v15: one line to find an agent, a ' +
    'project, a document, a setting or a machine, or to do any act there is.',
  at: PAGE_REEL.at,
  world: PAGE_REEL.world,
  visit: { ...PAGE_REEL.desk, presses: ['Find or do anything'] },
} as const satisfies PageStill

/**
 * Asks only where the window asks: removing an agent that would lose something
 * opens a small confirm saying what, with its other answers beside Keep.
 */
export const CONFIRM_PAGE = {
  about:
    'Remove agent pressed on refunds, still at work with unmerged changes: a small dialog asks ' +
    '“Remove Partial refunds from the order page?”, says nothing has said it is finished and what its worktree holds, and ' +
    'offers Keep, Mark finished and a red Remove anyway side by side — one more press, no passkey.',
  at: PAGE_REEL.at,
  world: PAGE_REEL.world,
  visit: {
    ...PAGE_REEL.desk,
    paths: ['/?v=agents&j=checkout&t=checkout/refunds'],
    presses: ['More about this agent', 'Remove agent…'],
  },
} as const satisfies PageStill

/** Usage and money: the plain screen the Spend panel's week is read into, on a laptop. */
export const USAGE_PAGE = {
  about:
    'Tade’s page on a laptop with Usage and money open over seven days: tiles for tokens, agent ' +
    'time and commits, tokens per day as bars, every agent ranked by its share and cost, and the ' +
    'token split beside what the agents did.',
  at: PAGE_REEL.at,
  world: PAGE_REEL.world,
  visit: { ...PAGE_REEL.desk, paths: ['/?v=usage&at=week/agent'] },
} as const satisfies PageStill

/** The passkey login: a phone at the public name whose last login ran out. */
export const LOGIN_PAGE = {
  about:
    'Tade’s page on a phone reaching it from outside at tade.example.com: the passkey login and ' +
    'nothing else — this device is paired as Pixel, one press of Use passkey logs it in for 12 ' +
    'hours, and Sign out.',
  at: AWAY_PHONE.host,
  world: PAGE_REEL.world,
  visit: {
    device: AWAY_PHONE.id,
    width: PAGE_REEL.phone.width,
    height: PAGE_REEL.phone.height,
    pointer: 'coarse',
    outside: 'login',
    paths: ['/'],
  },
} as const satisfies PageStill

/**
 * Tade Server's desk, as the README shows it: on a laptop and then a phone,
 * over **build-box** — the Tade Server the away view's pictures have on their
 * rail, as its own desk draws it (`packages/cli/test/screens/server-desk.ts`).
 *
 * Drawn the way the away view is: the desk's own `desk.js` booted in a
 * stand-in document over a made-up server whose every answer the server's own
 * code made (`packages/server/scripts/desk-still-visit.ts`), with `desk.html`'s
 * own stylesheet. The Mac Studio on its rail is the away view's machine,
 * reporting itself as a linked laptop does.
 */
export const SERVER_REEL = {
  file: 'server-desk.svg',
  about:
    'Tade Server’s desk at build-box: its Inbox with release notes and a GitHub request waiting ' +
    'for approval, a linked Mac Studio’s agents with Allow, Deny and Stop, and the Intake ' +
    'request’s checks, and Settings open on its Server page — what boxes may reach and spend, ' +
    'with Intake, Grants and People linked as pages. On a phone: the Inbox, the linked Mac ' +
    'Studio and the conversation with ' +
    'Tade and its reply box. Dark and light views.',
  width: 1280,
  height: 800,
  /** The server's own name: what the desk heads itself with. */
  at: 'build-box.example.com',
  world: {
    module: new URL('../../cli/test/screens/server-desk.ts', import.meta.url).href,
    name: 'SERVER_DESK_WORLD',
    page: 'server-desk',
  } satisfies WorldAt,
  desk: {
    device: DESK.id,
    width: 1280,
    height: 800,
    pointer: 'fine',
    // The Mac Studio is `MAC_STUDIO` there: the device its Tade linked to build-box as.
    paths: ['/', '/?m=dev_5c0d1e7a', '/?v=intake', '/?v=settings'],
  } satisfies Visit,
  deskHold: 4,
  phone: {
    device: PHONE.id,
    width: 360,
    height: 744,
    pointer: 'coarse',
    paths: ['/', '/?m=dev_5c0d1e7a', '/?v=tade'],
  } satisfies Visit,
  phoneHold: 6,
} as const

/** The server's Inbox: what waits on you there, with the machine rail. */
export const SERVER_INBOX_PAGE = {
  about:
    'Tade Server’s desk at build-box: the Inbox, with the 4.2 release notes asking which ' +
    'changelog to start from and a GitHub issue from outside waiting to be approved, and the ' +
    'machine rail holding build-box and the Mac Studio linked to it.',
  at: SERVER_REEL.at,
  world: SERVER_REEL.world,
  visit: { ...SERVER_REEL.desk, paths: ['/'] },
} as const satisfies PageStill

/** A laptop chosen on the server's rail: its own agents, answered from the server's desk. */
export const SERVER_LAPTOP_PAGE = {
  about:
    'The Mac Studio chosen on build-box’s machine rail: the laptop’s own projects and agents as ' +
    'it reports them — the Stripe upgrade waiting on `npm i stripe@15` with Allow and Deny — each ' +
    'press relayed down to it.',
  at: SERVER_REEL.at,
  world: SERVER_REEL.world,
  visit: { ...SERVER_REEL.desk, paths: ['/?m=dev_5c0d1e7a'] },
} as const satisfies PageStill

/** Intake: a request from outside, and what the server checks before its work may start. */
export const SERVER_INTAKE_PAGE = {
  about:
    'Intake on build-box’s desk: a GitHub issue from octocat waiting on a person, with Approve ' +
    'and start, Approve into the queue and Refuse, the grant that let it in, and every check the ' +
    'server makes again at the moment its work starts.',
  at: SERVER_REEL.at,
  world: SERVER_REEL.world,
  visit: { ...SERVER_REEL.desk, paths: ['/?v=intake'] },
} as const satisfies PageStill

// The same three on a phone, in the desk's own phone layout rather than the
// laptop's desk shrunk to fit one: a top bar with the server's name and the
// machine pill, one column at a time, and the tab bar at the foot.

/** The server's Inbox on a phone: the tab bar, and the machine pill where the rail was. */
export const SERVER_INBOX_PHONE = {
  about:
    'Tade Server’s desk at build-box on a phone: the Inbox, with the 4.2 release notes asking ' +
    'which changelog to start from and a GitHub issue from outside with Approve and start; ' +
    'build-box on the machine pill at the top, and Inbox, Tade, Agents, Projects and More at the foot.',
  at: SERVER_REEL.at,
  world: SERVER_REEL.world,
  visit: { ...SERVER_REEL.phone, paths: ['/'] },
} as const satisfies PageStill

/** A laptop chosen on the server's machine pill, on a phone: the whole screen is the laptop's. */
export const SERVER_LAPTOP_PHONE = {
  about:
    'The Mac Studio chosen on build-box’s machine pill, on a phone: the laptop’s own agents as it ' +
    'reports them, the whole screen its own — the Stripe upgrade waiting on `npm i stripe@15` with ' +
    'Allow and Deny — each press relayed down to it.',
  at: SERVER_REEL.at,
  world: SERVER_REEL.world,
  visit: { ...SERVER_REEL.phone, paths: ['/?m=dev_5c0d1e7a'] },
} as const satisfies PageStill

/**
 * A request opened from Intake on a phone: a phone shows the list or the
 * request, never both, so the request is pressed open — as a thumb would.
 */
export const SERVER_INTAKE_PHONE = {
  about:
    'A request opened from Intake on build-box’s desk, on a phone: a GitHub issue from octocat ' +
    'waiting on a person, with Approve and start, Approve into the queue and Refuse, the grant that ' +
    'let it in, and the checks the server makes again as its work starts; More lit in the tab bar.',
  at: SERVER_REEL.at,
  world: SERVER_REEL.world,
  visit: {
    ...SERVER_REEL.phone,
    paths: ['/?v=intake'],
    presses: ['Push notifications arrive twice on Android'],
  },
} as const satisfies PageStill

/**
 * The stills: a part of one screen, where the point is that part. Most of the
 * window is in `REELS` now; a still is for what reads best small, beside a
 * line of text.
 */
export const PICTURES: readonly Picture[] = [
  {
    file: 'agents.svg',
    scenario: 'every-kind-of-agent',
    crop: { top: 2, width: 42, height: 21 },
    about:
      'Agents down the side, one of each kind: working, idle, waiting for approval, failed, ' +
      'finished, queued and paused.',
  },
  {
    file: 'spend.svg',
    scenario: 'spend',
    crop: 'panel',
    about:
      'Usage and money over a week: what it cost and the range on one line, tokens, agent time, ' +
      'what you said, agents and commits as big figures, tokens per day as bars, every agent ' +
      'ranked by its share with its cost, the tokens by kind beside what the agents did, and ' +
      'each plan, key and budget under them.',
  },
  {
    file: 'away-machines.svg',
    scenario: 'away-pairing',
    crop: 'panel',
    about:
      'The AWAY VIEW panel with two ways in: this laptop at its localhost address with no ' +
      'pairing or passkey, and phones at the Tailscale HTTPS name with a pairing QR code and ' +
      'a passkey required.',
  },
]

function scenarioNamed(name: string): Scenario {
  const found = SCENARIOS.find((one) => one.name === name)
  if (!found) throw new Error(`no scenario called ${name}`)
  return found
}

/**
 * Where the panel over the window is: its top-left corner, the corner closing
 * its own top row, and the corner under the first one.
 */
export function panelBox(grid: Grid): Box {
  for (let y = 0; y < grid.length; y++) {
    const row = grid[y] ?? []
    const left = row.findIndex((cell) => cell.ch === '\u256d' || cell.ch === '\u250f')
    if (left < 0) continue
    const right = row.findIndex(
      (cell, x) => x > left && (cell.ch === '\u256e' || cell.ch === '\u2513'),
    )
    let bottom = y
    for (let below = y + 1; below < grid.length; below++) {
      const corner = grid[below]?.[left]?.ch
      if (corner === '\u2570' || corner === '\u2517') {
        bottom = below
        break
      }
    }
    if (right < 0 || bottom === y) break
    return { top: y, left, width: right - left + 1, height: bottom - y + 1 }
  }
  throw new Error('no panel on this screen')
}

/**
 * The window as it paints itself in Ghostty, which is where it is built and
 * tested: Ghostty answers its ground and ink and takes 24-bit colour, so Tade
 * steps its greys off that ground (`skinFor`) rather than drawing the 256
 * numbers it was designed on. The pictures are taken in that terminal
 * (`GHOSTTY`), and a scenario's own skin is the goldens'.
 */
const IN_GHOSTTY = (() => {
  const channels = (hex: string) => {
    const n = Number.parseInt(hex.slice(1), 16)
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 }
  }
  return skinFor({ TERM: 'xterm-ghostty', COLORTERM: 'truecolor' }, true, {
    ground: channels(GHOSTTY.background),
    text: channels(GHOSTTY.foreground),
  })
})()

/**
 * A scenario drawn, at its own size or at `size` — the window laid out again
 * for the room, as a terminal of that size would — and cut to `crop`.
 */
function gridOf(name: string, crop?: Box | 'panel', size?: { width: number; height: number }) {
  const scenario = scenarioNamed(name)
  const frame = { ...scenario.frame, ...size, skin: IN_GHOSTTY }
  const grid = toGrid(draw(scenario.state, frame).rows, GHOSTTY)
  if (!crop) return grid
  return cropGrid(grid, crop === 'panel' ? panelBox(grid) : crop)
}

export interface Drawn {
  file: string
  /** The picture, exactly as the file of that name has to hold it. */
  svg: string
}

export interface Written {
  file: string
  bytes: number
}

/** A page's screens, on a laptop then on phones, in `theme`, as frames of a reel. */
async function pageFrames(
  reel: typeof PAGE_REEL | typeof SERVER_REEL,
  theme: 'dark' | 'light',
): Promise<{
  desk: PageFrame[]
  offline: PageFrame[]
  phone: PageFrame
  threads: PageFrame[]
}> {
  const away = reel === PAGE_REEL
  const visits = away
    ? awayPictureVisits(theme)
    : { desk: { ...reel.desk, theme }, phones: [{ ...reel.phone, theme }], threads: null }
  // The Threads place, in dark only: after the laptop's first screen, and its phones after theirs.
  const threads = visits.threads !== null && theme === 'dark' ? visits.threads : null
  const offline = away && theme === 'dark' ? [{ ...reel.desk, theme, offline: true }] : []
  const stills = await stillsOf(reel.world, [
    visits.desk,
    ...offline,
    ...visits.phones,
    ...(threads === null ? [] : [threads.desk, ...threads.phones]),
  ])
  // One still a path: the laptop's, its disconnected foot, the phones', then Threads.
  const phones = visits.phones.reduce((sum, one) => sum + one.paths.length, 0)
  const deskEnd = visits.desk.paths.length
  const offlineEnd = deskEnd + offline.length
  const phoneEnd = offlineEnd + phones
  const desk = stills.slice(0, deskEnd)
  const disconnected = stills.slice(deskEnd, offlineEnd)
  const phone = stills.slice(offlineEnd, phoneEnd)
  const threaded = stills.slice(phoneEnd)
  const deskTitles = away
    ? [theme === 'dark' ? 'Agent approval and the orchestrator' : 'Actions for a queued agent']
    : ['Inbox', 'Linked Mac Studio', 'Intake']
  const phoneTitle = away
    ? `${theme === 'dark' ? 'Agent quick actions' : 'Task size picker'} · reply composer · machines and screens`
    : 'Inbox · linked Mac Studio · conversation with Tade'
  const threadFrames: PageFrame[] =
    threaded.length === 0
      ? []
      : [
          {
            stills: threaded.slice(0, 1),
            hold: reel.deskHold,
            caption: `${reel.at} · Threads: #releases and a thread · ${theme}`,
            about: `Threads on a laptop, ${theme}`,
          },
          {
            stills: threaded.slice(1),
            hold: reel.phoneHold,
            caption: `${reel.at} · Threads · #releases · a thread · ${theme}`,
            about: `Threads on a phone, ${theme}`,
          },
        ]
  return {
    desk: desk.map((still, i) => ({
      stills: [still],
      hold: reel.deskHold,
      caption: `${reel.at} · ${deskTitles[i]} · ${theme}`,
      about: `${deskTitles[i]} on a laptop, ${theme}`,
    })),
    offline: disconnected.map((still) => ({
      stills: [still],
      hold: reel.deskHold,
      caption: `${reel.at} · Not connected · the foot keeps only its warning and page links`,
      about: 'The disconnected foot, with every figure from the last snapshot put away',
    })),
    phone: {
      stills: phone,
      hold: reel.phoneHold,
      caption: `${reel.at} · ${phoneTitle} · ${theme}`,
      about: `${phoneTitle} on a phone, ${theme}`,
    },
    threads: threadFrames,
  }
}

/**
 * A page's reel: the page run over its world, a frame a screen on a laptop,
 * then the phones — in dark, then again in light. The page follows the
 * device's system (`desk.css`), so the README shows both: dark first, then
 * light, with room for other actions rather than repeating every screen.
 */
async function drawPage(reel: typeof PAGE_REEL | typeof SERVER_REEL): Promise<Drawn> {
  const frames: PageFrame[] = []
  for (const theme of ['dark', 'light'] as const) {
    const { desk, offline, phone, threads } = await pageFrames(reel, theme)
    frames.push(...desk, ...offline, phone, ...threads)
  }
  return {
    file: reel.file,
    svg: pageReel(frames, { width: reel.width, height: reel.height, label: reel.about }),
  }
}

/**
 * The hero: the window's screens and the pages' first screens, in dark, one
 * reel. Each page frame is the first of what its own reel shows.
 */
async function drawHero(): Promise<Drawn> {
  const [away, server] = await Promise.all([
    pageFrames(PAGE_REEL, 'dark'),
    pageFrames(SERVER_REEL, 'dark'),
  ])
  const pages = {
    away: away.desk[0],
    'away-phone': away.phone,
    server: server.desk[0],
  }
  const frames: PageFrame[] = HERO.frames.map((frame) => {
    if ('page' in frame) {
      const found = pages[frame.page]
      if (!found) throw new Error(`the hero has no ${frame.page} page to show`)
      return { ...found, hold: frame.hold }
    }
    return {
      stills: [],
      screen: screen(gridOf(frame.scenario, undefined, HERO.screen), GHOSTTY),
      hold: frame.hold,
      caption: frame.caption,
      about: frame.scenario,
    }
  })
  return {
    file: HERO.file,
    svg: pageReel(frames, { width: HERO.width, height: HERO.height, label: HERO.about }),
  }
}

/** A reel of the window's screens, every frame at the first one's size. */
function drawReel(one: Reel): Drawn {
  const first = one.frames[0]
  if (!first) throw new Error(`${one.file} has no frames`)
  const size = scenarioNamed(first.scenario).frame
  const shots: Shot[] = one.frames.map((frame) => ({
    grid: gridOf(frame.scenario, undefined, { width: size.width, height: size.height }),
    hold: frame.hold,
    about: frame.scenario,
  }))
  const opts = one.title === undefined ? { theme: GHOSTTY } : { title: one.title, theme: GHOSTTY }
  return { file: one.file, svg: reel(shots, opts) }
}

/**
 * Every picture the README uses, drawn.
 *
 * Separate from writing them because the test that holds `images/` to this has
 * to read the same bytes without touching the tree: four agents share this
 * checkout, and a test that wrote the pictures to check them would be a test
 * that made the change it was looking for.
 *
 * Asynchronous for the away view's page alone, which boots the way a page
 * does: it asks, and draws when it is answered.
 */
export async function drawPictures(): Promise<Drawn[]> {
  const drawn: Drawn[] = [
    ...LOGOS.map((one) => ({ file: one.file, svg: logo(one.ink) })),
    ...REELS.map(drawReel),
  ]
  for (const picture of PICTURES) {
    drawn.push({
      file: picture.file,
      svg: shot(
        gridOf(picture.scenario, picture.crop),
        picture.title === undefined ? { theme: GHOSTTY } : { title: picture.title, theme: GHOSTTY },
      ),
    })
  }
  drawn.push(...(await Promise.all([drawHero(), drawPage(PAGE_REEL), drawPage(SERVER_REEL)])))
  return drawn
}

/** Draw every picture the README uses into `dir`, and say what was written. */
export async function writePictures(dir: string): Promise<Written[]> {
  mkdirSync(dir, { recursive: true })
  const written: Written[] = []
  for (const one of await drawPictures()) {
    writeFileSync(join(dir, one.file), one.svg)
    written.push({ file: one.file, bytes: one.svg.length })
  }
  return written
}
