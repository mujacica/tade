import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { stillsOf, type Visit, type WorldAt } from '../../web/scripts/still.ts'
import { draw } from '../src/view.ts'
import { AWAY_PHONE, DESK, PHONE } from '../test/screens/scenarios/away-page.ts'
import { SCENARIOS, type Scenario } from '../test/screens/scenarios.ts'
import { type Box, cropGrid, reel, type Shot, shot } from './ansi-svg.ts'
import { pageReel } from './page-svg.ts'
import { type Grid, toGrid } from './terminal.ts'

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
  /** The frames, in order, with how long each is held in seconds. */
  frames: readonly { scenario: string; hold: number }[]
}

/**
 * The demo at the top of the README: one request, from asking to what its work
 * came to.
 *
 * It ends on the agent's ACTIONS tab — its own commits, the review it is out
 * for and the project's checks run here — because that is what the README says
 * Tade is for, agent work becoming merged work, and a demo that stops at an
 * agent working shows the half every tool already has.
 */
export const REEL: Reel = {
  file: 'tade.svg',
  title: 'tade',
  about:
    'Tade in a terminal: a project with nothing running, a request typed to the orchestrator, ' +
    'the orchestrator calling its tools, an agent at work and asking for approval, and then what ' +
    'its work came to — its own commits, the review it is out for and the project’s checks run here.',
  frames: [
    { scenario: 'first-open', hold: 3 },
    { scenario: 'typing-to-tade', hold: 3 },
    { scenario: 'orchestrator-at-work', hold: 4 },
    { scenario: 'watching-an-agent', hold: 4 },
    { scenario: 'what-an-agent-has-done', hold: 5 },
  ],
}

/**
 * The Desk, as the README shows it: on a laptop, and then on a phone — the
 * list, one agent open, and the conversation with Tade.
 *
 * Every frame is a path the Desk routes, on a device of `PAGE_WORLD`'s, at the
 * size it is drawn.
 */
export const PAGE_REEL = {
  file: 'away-page.svg',
  about:
    'Tade’s page on a laptop and then a phone, laid out as the window is: the rail with the ' +
    'Inbox and this Mac and the Tade Server it links to, the projects as tabs, checkout’s ' +
    'agents, queue and work down the side, the agent waiting on `npm i stripe@15` open with ' +
    'Allow and Deny, the orchestrator along the bottom and the plan windows in the foot bar; on ' +
    'the phone the agents, that agent and the Inbox, side by side. Each in dark, then in light.',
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
  } satisfies Visit,
  deskHold: 4,
  phone: {
    device: PHONE.id,
    width: 360,
    height: 744,
    pointer: 'coarse',
    paths: ['/?v=agents&j=checkout', '/?t=checkout/stripe-v15', '/?v=you'],
  } satisfies Visit,
  phoneHold: 6,
} as const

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
    'links to, up, with its own projects — the 4.2 release notes waiting on you, a flaky login ' +
    'test being found, the nightly dependency bump finished — each with Set aside and Stop.',
  at: PAGE_REEL.at,
  world: PAGE_REEL.world,
  visit: { ...PAGE_REEL.desk, paths: ['/?m=build-box'] },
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

/** Asks once: an act you cannot undo, on another machine, opens a confirm that names it. */
export const CONFIRM_PAGE = {
  about:
    'Stop pressed on an agent at build-box: a drawer asks “Stop?”, says it is on build-box, and ' +
    'offers Stop on build-box or Keep it as it is — one more press, and no passkey.',
  at: PAGE_REEL.at,
  world: PAGE_REEL.world,
  visit: { ...PAGE_REEL.desk, paths: ['/?m=build-box'], presses: ['Stop'] },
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
    'Tade Server’s desk at build-box on a laptop and then a phone: the Inbox — the 4.2 release ' +
    'notes asking which changelog to start from, and a GitHub issue waiting to be approved — with ' +
    'the machine rail holding build-box and the Mac Studio linked to it; the Mac Studio chosen, its ' +
    'own agents with Allow, Deny and Stop relayed down to it; Intake with the request and every ' +
    'check it must pass; and on the phone the Inbox, the Mac Studio and the conversation with Tade. ' +
    'Each in dark, then in light.',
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
    paths: ['/', '/?m=dev_5c0d1e7a', '/?v=intake'],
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

export const PICTURES: readonly Picture[] = [
  {
    file: 'window.svg',
    scenario: 'watching-an-agent',
    title: 'tade — checkout',
    about:
      'The Tade window: agents down the left with what each has spent, the changes they have made, ' +
      'the files, an agent in the middle — what it was asked, what it found, its reads ' +
      'and edits on one line — held at a command it wants to run, and the orchestrator below.',
  },
  {
    file: 'work.svg',
    scenario: 'what-an-agent-has-done',
    title: 'tade — what an agent has done',
    about:
      'The ACTIONS tab beside an agent: the commits that carry its own task’s trailer with what ' +
      'each touched, what is changed and not committed and whose that is, the pull request it is ' +
      'out for, and the project’s own checks run here — a tick each, a mark for how long it took ' +
      'beside the figure, and what it counted, with the tests red and the file they failed in.',
  },
  {
    file: 'collide.svg',
    scenario: 'work-that-would-collide',
    crop: { top: 2, left: 0, width: 90, height: 13 },
    title: 'tade — work that would collide',
    about:
      'Two agents the conflict forecast says would collide, both with uncommitted changes in one ' +
      'file: each wears ⇄ after its name down the side, and in the plan the line under its box ' +
      'names the other — while the work queued after both waits for them, and nothing is stopped.',
  },
  {
    file: 'evaluations.svg',
    scenario: 'evaluations-by-model',
    crop: 'panel',
    about:
      'Evaluations by model: for each one, how many agents ran on it, how many finished and landed, ' +
      'how often the first push was green, the reds caught on this machine before CI, what the ' +
      'judge raised and how its verdicts came out, what a landed agent cost — billed money and a ' +
      'plan’s list price each over its own agents — and how long work took to finish. Counts ' +
      'first, and a rate only from five.',
  },
  {
    file: 'reviews.svg',
    scenario: 'what-an-agent-has-done',
    crop: { top: 2, width: 29, height: 21 },
    about:
      'The REVIEWS section down the side: every review open on the project you are in, each as two ' +
      'rows — its number and title over where it stands, and under that what its checks and ' +
      'verdicts came to and how long it has been open. A draft with red checks, one that is ready, ' +
      'one that wants you.',
  },
  {
    file: 'orchestrator.svg',
    scenario: 'orchestrator-at-work',
    crop: { top: 22, height: 12 },
    about:
      'The orchestrator answering "run the webhook tests and tell me what broke": each tool it ' +
      'called shown as it runs, one failing with the reason, and what it is doing about it.',
  },
  {
    file: 'settings-on-your-words.svg',
    scenario: 'a-setting-changed-on-your-words',
    crop: { top: 24, height: 6 },
    about:
      'Asked to "turn approvals to policy", the orchestrator reads the settings, changes ' +
      'approvals.mode to policy with your sentence passed along as what you said, and says it ' +
      'applies when Tade next starts.',
  },
  {
    file: 'durable-lane.svg',
    scenario: 'an-agent-on-pi-durable',
    crop: { top: 2, left: 31, width: 89, height: 21 },
    about:
      'An agent, its lane as Tade draws it: what you asked on a band of its own, its ' +
      'answers after a dot, a stretch of reads, edits and a test run folded to one grey line in ' +
      'words, what it is writing now and for how long, and the line you type on with its time and ' +
      'tokens under it.',
  },
  {
    file: 'voice.svg',
    scenario: 'talking',
    title: 'tade — push to talk',
    about:
      'Push to talk: the strip says it is listening, a level meter moves with your voice, and ' +
      'letting go sends what you said.',
  },
  {
    file: 'agents.svg',
    scenario: 'every-kind-of-agent',
    crop: { top: 2, width: 29, height: 21 },
    about:
      'Agents down the side, one of each kind: working, idle, waiting for approval, failed, ' +
      'finished, queued and paused.',
  },
  {
    file: 'approval.svg',
    scenario: 'watching-an-agent',
    crop: { top: 10, left: 30, width: 70, height: 12 },
    about:
      'An agent at work — what it understood, the files it read and edited — stopped at a command ' +
      'it wants to run, with Allow once and Deny beside it.',
  },
  {
    file: 'plan.svg',
    scenario: 'the-plan',
    crop: { top: 2, left: 31, width: 89, height: 24 },
    title: 'tade — the plan',
    about:
      'The whole plan at once, from `plan` on the SMART QUEUE: a column per step, a box per task ' +
      'with what it is doing, an arrow for every wait, and under it the reason for each one.',
  },
  {
    file: 'watches.svg',
    scenario: 'a-watch',
    crop: { top: 2, left: 29, width: 91, height: 21 },
    about:
      'A watch the Sentry extension offers: every hour it looks, starts an agent on each new ' +
      'issue, and keeps what it found and every look — including the ones that went wrong.',
  },
  {
    file: 'diff.svg',
    scenario: 'commenting-on-a-change-in-the-editor',
    crop: 'panel',
    about:
      'A changed file clicked in CHANGES: the editor it opens in, with git’s answer drawn into it — ' +
      'added lines green, the line that was there red — and a comment being written on a line, ' +
      'to Tade, with another kept and both waiting to be sent.',
  },
  {
    file: 'search.svg',
    scenario: 'searching',
    crop: 'panel',
    about:
      'ctrl+k: one box over agents, files in every worktree and the lines inside them, each result ' +
      'saying which project and which agent it belongs to — and an agent found by what it was ' +
      'asked for rather than by what it is called, with the line that said so under its name.',
  },
  {
    file: 'jev.svg',
    scenario: 'what-jev-flagged',
    crop: 'panel',
    about:
      'What Jev has read this week and what it cost, each question by how often it fired and how ' +
      'often a person said it was right, whether its probabilities mean what they say, and every ' +
      'finding with what became of it.',
  },
  {
    file: 'notes.svg',
    scenario: 'adding-a-note',
    crop: 'panel',
    about:
      'A note being written: about this project or about everything, kept word for word, the same ' +
      'thing that saying "remember …" to Tade does.',
  },
  {
    file: 'spend.svg',
    scenario: 'spend',
    crop: 'panel',
    about:
      'Spend: every agent and the orchestrator with its model, tokens, share, runtime and cost, ' +
      'money nobody priced marked where it is read and a plan’s own turns counted as the plan ' +
      'they are, what that bought in commits and lines, how the project’s own checks have been ' +
      'going, and each project against the budget you set it.',
  },
  {
    file: 'extensions.svg',
    scenario: 'extensions',
    crop: 'panel',
    about:
      'The Extensions panel: every one of them down the side with what it is doing at a glance, ' +
      'and the one you are on beside it — what it is for in the work you do, what you can press, ' +
      'what it can be given, every tool it brings, and what it offers to watch.',
  },
  {
    file: 'accounts.svg',
    scenario: 'settings-accounts',
    crop: 'panel',
    about:
      'Accounts: your own sign-in with how much of its plan is used and how many agents ' +
      'run as it, a second account beside it that new agents in one project run as, what can be ' +
      'done to each, and that any agent can read the keys kept in config.yaml.',
  },
  {
    file: 'inbox.svg',
    scenario: 'the-inbox',
    crop: { top: 0, height: 25 },
    about:
      'The Inbox: the rail’s first tile, violet with the count of what waits on you on every ' +
      'machine, above this Mac, the VPS and the lab box, each with an edge in the colour of the ' +
      'most severe thing on it. Down the side what waits, grouped — needs you, documents to ' +
      'decide, proposals, red checks — each item its agent, how long, and its project. In the ' +
      'middle the question in front: its project and agent, what it asks, two numbered answers ' +
      'with the recommended one in amber, a box under them to answer in your own words, Open ' +
      'agent and Later apart, and handing it to Tade under them; beside it, what comes next.',
  },
  {
    file: 'machines.svg',
    scenario: 'a-project-on-another-machine',
    crop: { top: 0, height: 21 },
    about:
      'Every machine down the left under the Inbox: this Mac, the VPS and the lab box, each a ' +
      'letter in a box of its own colour with an edge in the colour of the most severe thing ' +
      'there, and the VPS open, where you stand. Its projects are the tabs along the top, tade and web, each carrying the marks ' +
      'the VPS gave its agents; standing in tade, the side lists its agents, its queued work and ' +
      'its schedules, and the pane says where it is and how it stands.',
  },
  {
    file: 'away-machines.svg',
    scenario: 'away-at-its-public-name',
    crop: 'panel',
    about:
      'The AWAY VIEW panel: on, and reached at its public name with its certificate, the code ' +
      'carrying its public https link, and the devices paired here, each with Sign out.',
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

function gridOf(name: string, crop?: Box | 'panel') {
  const scenario = scenarioNamed(name)
  const grid = toGrid(draw(scenario.state, scenario.frame).rows)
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

/**
 * A page's reel: the page run over its world, a frame a screen on a laptop,
 * then the phones — in dark, then again in light. The page follows the
 * device's system (`desk.css`), so the README shows both: the same screens,
 * the second time on a system set to light.
 */
async function drawPage(
  reel: typeof PAGE_REEL | typeof SERVER_REEL,
  label: string,
): Promise<Drawn> {
  const frames = []
  for (const theme of ['dark', 'light'] as const) {
    const stills = await stillsOf(reel.world, [
      { ...reel.desk, theme },
      { ...reel.phone, theme },
    ])
    const desk = stills.slice(0, reel.desk.paths.length)
    const phone = stills.slice(reel.desk.paths.length)
    frames.push(
      ...desk.map((still) => ({
        stills: [still],
        hold: reel.deskHold,
        caption: `${reel.at}${still.path} · ${theme}`,
        about: `${still.path} on a laptop, ${theme}`,
      })),
      {
        stills: phone,
        hold: reel.phoneHold,
        caption: `${reel.at} on a phone · ${theme}`,
        about: `${reel.phone.paths.join(', ')} on a phone, ${theme}`,
      },
    )
  }
  return {
    file: reel.file,
    svg: pageReel(frames, { width: reel.width, height: reel.height, label }),
  }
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
  const shots: Shot[] = REEL.frames.map((frame) => ({
    grid: gridOf(frame.scenario),
    hold: frame.hold,
    about: frame.scenario,
  }))
  const drawn: Drawn[] = [
    { file: REEL.file, svg: reel(shots, REEL.title === undefined ? {} : { title: REEL.title }) },
  ]
  for (const picture of PICTURES) {
    drawn.push({
      file: picture.file,
      svg: shot(
        gridOf(picture.scenario, picture.crop),
        picture.title === undefined ? {} : { title: picture.title },
      ),
    })
  }
  drawn.push(
    ...(await Promise.all([
      drawPage(PAGE_REEL, 'Tade’s away view'),
      drawPage(SERVER_REEL, 'Tade Server’s desk'),
    ])),
  )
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
