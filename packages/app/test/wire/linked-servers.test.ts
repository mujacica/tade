import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { recordForgotten } from '@tade/workbench/servers-forgotten'
import { beforeEach, describe, expect, it } from 'vitest'
import type {
  PeekAskThere,
  PeekThere,
  ServerActed,
  ServerHeld,
  ServerSource,
  ServerTerminal,
} from '../../src/servers.ts'
import { badgesOf } from '../../src/view/rail.ts'
import { hereName } from '../../src/wire/places.ts'
import { type FakeTerminal, pressRow, screenOf, until, windowUnderTest } from './harness.ts'

// A Tade Server this machine is linked to, in the window's project list
// (design §8.5), through the whole window: its name and its projects along
// the top after this machine's, its tasks down the side once a tab is pressed,
// an agent there opened on its conversation, and acted on — parked from its
// menu, steered from enter, or its terminal opened from enter where the server
// has terminals — and its orchestrator on a tab of its own, your conversation
// there. The server is a source handed over as the CLI hands one, so nothing
// here dials anybody.

const at = (second: number) => new Date(Date.UTC(2026, 11, 9, 12, 0, second)).toISOString()

const NEXT: ServerHeld = {
  name: 'next',
  link: 'live',
  said: null,
  asOf: Date.UTC(2026, 11, 9, 12, 1),
  lines: [
    { seq: 1, ts: at(1), type: 'task_created', task: 'shop/refund', detail: {} },
    { seq: 2, ts: at(2), type: 'turn_started', task: 'shop/refund', detail: {} },
    {
      seq: 3,
      ts: at(3),
      type: 'said',
      task: 'shop/refund',
      detail: {},
      message: {
        conversation: 'agent:shop/refund',
        role: 'person',
        author: 'u_1',
        surface: 'desk',
        text: 'look at the double charge first',
      },
    },
  ],
}

/** One act the window asked of the server: its verb and its body. */
interface Asked {
  verb: string
  body: Record<string, unknown>
}

/** Why the scripted server has no terminals, where a test does not give it one. */
const NO_TERMINALS = 'this server takes no nodes, and nothing else here runs lanes'

/** What a server that has read nothing of a project's checkout says of it: every list not read. */
const UNREAD = (ask: PeekAskThere): PeekThere => ({
  project: ask.project,
  task: ask.task,
  where: null,
  base: null,
  changes: null,
  changesMore: 0,
  files: null,
  filesMore: 0,
  marks: {},
  notes: [],
  notesMore: 0,
  retired: [],
  retiredMore: 0,
  unread: null,
})

function source(
  held: readonly ServerHeld[],
  terminal: ServerTerminal | string = NO_TERMINALS,
  peeks: (ask: PeekAskThere) => PeekThere = UNREAD,
): ServerSource & {
  opened: number
  closed: number
  asked: Asked[]
  said: { server: string; text: string; key: string }[]
  stopped: { server: string; turn: number }[]
  lanes: string[]
  forgot: string[]
  peeked: PeekAskThere[]
} {
  // What is held, less what was forgotten: a new array only when that changes, as the CLI's is.
  // Nothing until it is opened, as the CLI's reads its copies only then: a
  // server drawn before the window's first beat would be one whose turn
  // escape cannot know about yet, which the real window never draws.
  let shown: readonly ServerHeld[] = []
  return {
    opened: 0,
    closed: 0,
    asked: [],
    said: [],
    stopped: [],
    lanes: [],
    forgot: [],
    peeked: [],
    // As the CLI's does once it has read its copy: what is held moved.
    open(changed) {
      this.opened++
      shown = held
      changed()
    },
    held: () => shown,
    async forget(server) {
      this.forgot.push(server)
      shown = shown.filter((one) => one.name !== server)
      return { server, url: `https://${server}.example`, device: 'd_1', letGo: 'left' }
    },
    async forgotten(server) {
      shown = shown.filter((one) => one.name !== server)
    },
    async act(_server, verb, body): Promise<ServerActed> {
      this.asked.push({ verb, body })
      return { outcome: { did: true, rev: 'r2', said: `${verb} done there` }, refused: null }
    },
    async say(server, text, key) {
      this.said.push({ server, text, key })
    },
    async interrupt(server, turn) {
      this.stopped.push({ server, turn })
    },
    terminal(_server, lane) {
      this.lanes.push(lane)
      return terminal
    },
    async peek(_server, ask) {
      this.peeked.push(ask)
      return peeks(ask)
    },
    async close() {
      this.closed++
    },
  }
}

/** The same server, saying where its task and project stand on every line, as a held Tade does. */
const STANDING: ServerHeld = {
  ...NEXT,
  lines: NEXT.lines.map((line) => ({ ...line, now: { task: 'r1', project: 'p1' } })),
}

describe('a linked server in the project list', () => {
  let terminal: FakeTerminal
  const wired = windowUnderTest((one) => {
    terminal = one.terminal
  })
  // The side at the 26 columns an 80-column window gave it before the default
  // became 43 (`DEFAULTS.sidebarWidth`): beside the rail, the default leaves a
  // server's pane too narrow to read a line of its conversation, and what is
  // tested here is what reaches that pane, not how narrow it may get.
  // And 36 rows rather than 24: the rail's foot holds Settings, Extensions and the hold with a
  // row of room either side (`RAIL_FOOT`), and below that a server's box under the Inbox,
  // Threads and To-do has no room.
  beforeEach(async () => {
    terminal.rows = 36
    await writeFile(
      join(wired.home, 'window.json'),
      JSON.stringify({ focused: null, sidebarWidth: 26 }),
    )
  })
  const rows = () => screenOf(terminal.written)
  const top = () => rows()[0] ?? ''
  const said = (what: string) => () => `${what}, where the screen shows:\n${rows().join('\n')}`
  /** The lower pane's row of tabs: its rule, past the rail and its edge. */
  const ruleOfStrip = (row: string) => /^(?:.{8}[│┃])?━/.test(row)
  /** The row of a machine's box down the rail, by its letter, or -1 where there is none. */
  const boxOf = (letter: string) =>
    rows().findIndex(
      (row, i) => i >= 2 && [`[ ${letter} ]`, `  ${letter}  `].includes(row.slice(2, 7)),
    )
  /** A machine's box down the rail, right-clicked: its menu, with its projects in it. */
  const machineMenu = async (letter = 'N'): Promise<void> => {
    await until(said('its box down the rail'), () => boxOf(letter) >= 0, 20_000)
    const row = boxOf(letter)
    terminal.press(`\x1b[<2;3;${row + 1}M`)
    terminal.press(`\x1b[<2;3;${row + 1}m`)
  }

  it('puts the server down the rail, its projects in its menu, and opens an agent there on its conversation', async () => {
    const servers = source([NEXT])
    await wired.start({ linkedServers: servers })
    await until(said('its box down the rail'), () => boxOf('N') >= 0, 20_000)
    await until(said('the server opened'), () => servers.opened === 1)

    // Its projects are its menu, from its box down the rail.
    await machineMenu()
    await until(said('its projects in the menu'), () =>
      rows()
        .slice(1)
        .some((row) => row.includes('shop')),
    )
    const project = wired.find('shop')
    wired.click(project.col + 1, project.row)
    // Its own agent, not this machine's `refunds`.
    await until(said('its agents down the side'), () => /refund(?!s)/.test(wired.sidebar()), 20_000)

    pressRow(wired, 'refund')
    await until(
      said('its conversation in the pane'),
      () => rows().some((row) => row.includes('look at the double charge first')),
      20_000,
    )
    expect(rows().some((row) => row.includes('u_1 · desk'))).toBe(true)
  })

  it('draws an agent there with no terminal here from its history there, not its surfaces’ words', async () => {
    const page = JSON.stringify({
      v: 1,
      harness: 'durable',
      record: 'R',
      events: [
        {
          n: 1,
          at: at(4),
          taken: 0,
          kind: 'reply',
          text: { words: 'the retry charges twice', more: 0, text: 0 },
        },
      ],
      earlier: null,
      next: 1,
      more: false,
      why: null,
    })
    const read: { server: string; ask: unknown }[] = []
    const servers = Object.assign(source([NEXT]), {
      async read(server: string, ask: unknown) {
        read.push({ server, ask })
        return { body: page, refused: null }
      },
    })
    await wired.start({ linkedServers: servers })
    await until(said('its box down the rail'), () => boxOf('N') >= 0, 20_000)
    await machineMenu()
    await until(said('its projects in the menu'), () =>
      rows()
        .slice(1)
        .some((row) => row.includes('shop')),
    )
    const project = wired.find('shop')
    wired.click(project.col + 1, project.row)
    await until(said('its agents down the side'), () => /refund(?!s)/.test(wired.sidebar()), 20_000)

    pressRow(wired, 'refund')
    await until(
      said('its history in the pane'),
      () => rows().some((row) => row.includes('the retry charges twice')),
      20_000,
    )
    expect(read[0]).toEqual({
      server: 'next',
      ask: { name: 'work', task: 'shop/refund', n: null, query: 'limit=100' },
    })
    // Its own words, drawn in place of what was said to it on the server's surfaces.
    expect(rows().some((row) => row.includes('look at the double charge first'))).toBe(false)
    expect(rows().some((row) => /nothing has been said/i.test(row))).toBe(false)
  })

  it('stands on a machine from its box, and drags the rail out or folds it with the leader then 0', async () => {
    await wired.start({ linkedServers: source([NEXT]) })
    await until(said('its box down the rail'), () => boxOf('N') >= 0, 20_000)
    // A click on a server's box stands in its project; one on this machine's, back here.
    wired.click(2, boxOf('N'))
    await until(said('its tab along the top'), () => /next\]\s*\[ shop/.test(top()), 20_000)
    // This machine's box is lettered by its name (`hereName`: `machine.name`, or `laptop`).
    const here = badgesOf([{ name: hereName(), here: true }])[0]?.letter ?? '?'
    wired.click(2, boxOf(here))
    // The open tile is told by its ground, which a screen without colour does not keep: the top row says it.
    await until(said('back on this machine'), () => !/next\]/.test(top()))

    // Its edge, dragged out to where the names are, and kept as the sidebar's is.
    const row = boxOf('N')
    expect(rows()[row]?.[8]).toMatch(/[│┃]/)
    terminal.press(`\x1b[<0;9;${row + 1}M`)
    terminal.press(`\x1b[<32;21;${row + 1}M`)
    terminal.press(`\x1b[<0;21;${row + 1}m`)
    const named = () => (rows()[boxOf('N')] ?? '').slice(0, 20).includes('next')
    await until(said('the names beside the boxes'), named)
    await until(said('the width written down'), async () => {
      const file = await readFile(join(wired.home, 'window.json'), 'utf8').catch(() => '{}')
      return JSON.parse(file).railWidth === 20
    })

    // The leader, then `0`: folded to the boxes, and out again.
    terminal.press('\x1d')
    terminal.press('0')
    await until(said('the boxes alone'), () => !named())
    terminal.press('\x1d')
    terminal.press('0')
    await until(said('all the way out'), named)
  })

  it('lists only live work there, hides a row with its × without asking the server, and remembers it per machine', async () => {
    // What a server carried over from another's journal: a task file its old
    // Tade ran and stopped, drawn here once as work not started.
    const carried: ServerHeld = {
      ...NEXT,
      lines: [
        ...NEXT.lines,
        { seq: 4, ts: at(4), type: 'task_created', task: 'shop/merge-old-main', detail: {} },
        { seq: 5, ts: at(5), type: 'run_exited', task: 'shop/merge-old-main', detail: {} },
      ],
    }
    const servers = source([carried])
    await wired.start({ linkedServers: servers })
    await machineMenu()
    await until(said('its projects in the menu'), () =>
      rows()
        .slice(1)
        .some((row) => row.includes('shop')),
    )
    const project = wired.find('shop')
    wired.click(project.col + 1, project.row)
    await until(said('its agents down the side'), () => /refund(?!s)/.test(wired.sidebar()), 20_000)
    expect(wired.sidebar()).not.toContain('merge-old-main')

    const row = wired.find('refund')
    terminal.press(`\x1b[<35;${row.col + 1};${row.row + 1}M`)
    await until(said('its buttons'), () => (rows()[row.row] ?? '').includes('×'))
    wired.click((rows()[row.row] ?? '').indexOf('×'), row.row)
    await until(said('the row hidden here'), () => !/refund(?!s)/.test(wired.sidebar()))
    expect(servers.asked).toEqual([])
    await until(said('the view written down'), async () => {
      const file = await readFile(join(wired.home, 'window.json'), 'utf8').catch(() => '{}')
      // Only what was hidden: where you stood there is written down beside it.
      return JSON.stringify(JSON.parse(file).there?.next?.hidden) === '["shop/refund"]'
    })

    // Its name's menu shows it again, and closes its tabs.
    await machineMenu()
    await until(said('the menu'), () => rows().some((one) => one.includes('Show 1 hidden here')))
    const show = wired.find('Show 1 hidden here')
    wired.click(show.col + 1, show.row)
    await until(said('the row back'), () => /refund(?!s)/.test(wired.sidebar()))
  })

  it('hides a project there from this window only, remembers it, and its server’s menu shows it again', async () => {
    const servers = source([NEXT])
    await wired.start({ linkedServers: servers })
    // Its projects are tabs of their own while you stand on it.
    terminal.resize(200, 40)
    await until(said('the window at its new width'), () => top().includes('in shop on next'))
    await standOnNext()
    // Its tab is the `shop` right after the server's chip: the working count
    // further along names it too (`in shop on next`), and is not a tab.
    const tab = top().indexOf('shop', top().indexOf('next'))
    terminal.press(`\x1b[<2;${tab + 2};1M`)
    terminal.press(`\x1b[<2;${tab + 2};1m`)
    await until(said('its tab’s menu'), () => rows().some((row) => row.includes('Hide here')))
    expect(rows().some((row) => row.includes('next keeps it'))).toBe(true)
    // The desk is linked to; closing it is the server's to do.
    expect(rows().some((row) => row.includes('Open on next’s desk'))).toBe(true)
    const hide = wired.find('Hide here')
    wired.click(hide.col + 1, hide.row)
    // Hiding the project you stood in there brings you back here.
    await until(said('the tab gone'), () => !top().includes('shop'))
    // Back on this machine: no server's name along the top.
    expect(/next\]/.test(top())).toBe(false)
    expect(servers.asked).toEqual([])
    await until(said('the view written down'), async () => {
      const file = await readFile(join(wired.home, 'window.json'), 'utf8').catch(() => '{}')
      // Only what was hidden: where you stood there is written down beside it.
      return JSON.stringify(JSON.parse(file).there?.next?.projects) === '["shop"]'
    })

    await machineMenu()
    await until(said('the way back'), () =>
      rows().some((row) => row.includes('Show 1 hidden project')),
    )
    const show = wired.find('Show 1 hidden project')
    wired.click(show.col + 1, show.row)
    // The menu gone, or the press on the box only closes it; then a tab again once you stand there.
    await until(said('the menu gone'), () =>
      rows().every((row) => !row.includes('Show 1 hidden project')),
    )
    await standOnNext()
  })

  it('forgets a server from its name’s menu, asked first, and writes it down', async () => {
    const servers = source([NEXT])
    await wired.start({ linkedServers: servers })
    await machineMenu()
    await until(said('its menu'), () => rows().some((row) => row.includes('Forget this server')))
    const item = wired.find('Forget this server')
    wired.click(item.col + 1, item.row)
    await until(said('the question'), () => rows().some((row) => row.includes('Forget next?')))
    expect(rows().some((row) => row.includes('Nothing on next is deleted'))).toBe(true)
    // Keep is where the keyboard starts: enter loses nothing.
    terminal.press('\r')
    await until(
      said('the question gone'),
      () => !rows().some((row) => row.includes('Forget next?')),
    )
    expect(servers.forgot).toEqual([])

    await machineMenu()
    await until(said('its menu'), () => rows().some((row) => row.includes('Forget this server')))
    const again = wired.find('Forget this server')
    wired.click(again.col + 1, again.row)
    await until(said('the question'), () => rows().some((row) => row.includes('Forget next?')))
    const forget = wired.find('Forget')
    const button = rows()[forget.row]!.lastIndexOf('Forget')
    wired.click(button + 1, forget.row)
    await until(said('it forgotten'), () => servers.forgot.length === 1)
    expect(servers.forgot).toEqual(['next'])
    await until(said('its box gone from the rail'), () => boxOf('N') < 0)
    await until(said('what came of it'), () =>
      rows().some((row) => row.includes('Forgot next on this machine: it let this machine go')),
    )
    await until(said('the journal told'), async () => {
      const journal = await readFile(join(wired.home, 'events.jsonl'), 'utf8').catch(() => '')
      return /"type":"server_unlinked".*"server":"next".*"by":"window","letGo":"left"/.test(journal)
    })
  })

  it('drops a server a terminal forgot while it held the journal, and writes that down', async () => {
    const servers = source([NEXT])
    await wired.start({ linkedServers: servers })
    await until(said('its box down the rail'), () => boxOf('N') >= 0, 20_000)
    const written = await recordForgotten(wired.home, {
      server: 'next',
      url: 'https://next.example',
      device: 'd_1',
      by: 'cli',
      letGo: 'unsure',
      why: 'it did not answer in 8 s',
      at: Date.UTC(2026, 11, 11, 17),
    })
    expect(written).toBe('spool')
    await until(said('its box gone from the rail'), () => boxOf('N') < 0, 20_000)
    await until(said('the journal told'), async () => {
      const journal = await readFile(join(wired.home, 'events.jsonl'), 'utf8').catch(() => '')
      return /"type":"server_unlinked".*"server":"next".*"by":"cli"/.test(journal)
    })
    expect(servers.forgot).toEqual([])
  })

  /** Right-click a row down the side: its menu, as a right-click on an agent here opens it. */
  function menuOf(label: string): void {
    const at = wired.find(label)
    terminal.press(`\x1b[<2;${at.col + 2};${at.row + 1}M`)
    terminal.press(`\x1b[<2;${at.col + 2};${at.row + 1}m`)
  }

  it('acts on an agent there — a park from its menu, a sentence steered from enter — with the `was` it sent', async () => {
    const servers = source([STANDING])
    await wired.start({ linkedServers: servers })
    await machineMenu()
    await until(said('its projects in the menu'), () =>
      rows()
        .slice(1)
        .some((row) => row.includes('shop')),
    )
    const project = wired.find('shop')
    wired.click(project.col + 1, project.row)
    await until(said('its agents down the side'), () => /refund(?!s)/.test(wired.sidebar()), 20_000)

    menuOf('refund')
    await until(said('its menu'), () => rows().some((row) => row.includes('Park')), 20_000)
    const park = wired.find('Park')
    wired.click(park.col + 1, park.row)
    await until(said('the park asked there'), () =>
      servers.asked.some((one) => one.verb === 'park'),
    )
    expect(servers.asked[0]).toMatchObject({
      verb: 'park',
      body: { task: 'shop/refund', was: 'r1', rev: 3, parked: true },
    })
    expect(typeof servers.asked[0]?.body.key).toBe('string')
    await until(said('what came of it'), () =>
      rows().some((row) => row.includes('next: park done there')),
    )

    // Enter on it: no terminal here, the line that steers it.
    pressRow(wired, 'refund')
    await until(said('its conversation'), () =>
      rows().some((row) => row.includes('look at the double charge first')),
    )
    terminal.press('\r')
    await until(said('the steer line'), () =>
      rows().some((row) => row.includes('Tell shop/refund on next')),
    )
    terminal.press('refund it twice')
    terminal.press('\r')
    await until(said('the steer asked there'), () =>
      servers.asked.some((one) => one.verb === 'steer'),
    )
    expect(servers.asked.find((one) => one.verb === 'steer')?.body).toMatchObject({
      task: 'shop/refund',
      was: 'r1',
      said: 'refund it twice',
    })
  })

  /**
   * Stand on `next`, in its project `shop`, by its box down the rail: the
   * window draws one machine at a time, so its orchestrator is the one below
   * only once you stand there.
   */
  async function standOnNext(): Promise<void> {
    await until(said('its box down the rail'), () => boxOf('N') >= 0, 20_000)
    // Its box pressed: its first project, which is `shop`.
    wired.click(2, boxOf('N'))
    // Its name, then its project's own tab: `in shop on next` at the right is
    // the figures, there before you stand anywhere.
    await until(said('its tab along the top'), () => /next\]\s*\[ shop/.test(top()), 20_000)
  }

  it.each([
    { queued: false, sized: true },
    { queued: true, sized: true },
    { queued: true, sized: false },
  ])(
    'starts linked work from its menu (queued=$queued, sizes=$sized)',
    async ({ queued, sized }) => {
      const task = 'shop/first-run'
      const servers = source([
        {
          ...NEXT,
          lines: [
            {
              seq: 1,
              ts: at(1),
              type: 'task_created',
              task,
              detail: {},
              now: { task: 'r1', project: 'p1' },
            },
          ],
          standing: new Map([
            [
              'shop',
              {
                queued: queued
                  ? [{ task, told: 'refunds', cut: 0, after: [], parked: true, rev: 'w1' }]
                  : [],
                queuedMore: 0,
                schedules: [],
                schedulesMore: 0,
                checks: null,
                checksSaid: null,
                ...(sized
                  ? {
                      startSizes: [
                        {
                          task,
                          current: 'small',
                          choices: [
                            { size: 'small', model: 'server-flash' },
                            { size: 'medium', model: 'server-sol' },
                            { size: 'large', model: 'server-opus' },
                          ],
                        },
                      ],
                    }
                  : {}),
              },
            ],
          ]),
        },
      ])
      await wired.start({ linkedServers: servers })
      await standOnNext()
      await until(said('the work on the server'), () => wired.sidebar().includes('first-run'))
      menuOf('first-run')
      const label = queued ? 'Start now' : 'Start agent'
      await until(said('the Start menu'), () => rows().some((row) => row.includes(label)))
      const start = wired.find(label)
      wired.click(start.col + 1, start.row)
      if (sized) {
        await until(said('the remote models in the picker'), () =>
          rows().some((row) => row.includes('Large · server-opus')),
        )
        expect(servers.asked).toEqual([])
        // Enter picks the server's current size, not the laptop's default.
        terminal.press('\r')
      }
      await until(said('Start asked of the server'), () => servers.asked.length > 0)
      expect(servers.asked).toEqual([
        {
          verb: queued ? 'queue' : 'start',
          body: {
            task,
            was: 'r1',
            rev: 1,
            key: expect.any(String),
            ...(queued ? { change: 'start' } : {}),
            ...(sized ? { size: 'small' } : {}),
          },
        },
      ])
    },
  )

  /** Press a tab on the lower pane's row of tabs. */
  function tab(label: string): void {
    const lines = rows()
    const at = lines.findLastIndex((row) => ruleOfStrip(row) && row.includes('orchestrator'))
    const col = lines[at]?.indexOf(` ${label} `) ?? -1
    if (col < 0) throw new Error(`no tab "${label}" on ${lines[at]}`)
    wired.click(col + 1, at)
  }

  it('has a tab for its orchestrator that is your conversation there, and says what is typed on it into it', async () => {
    const message = (seq: number, role: 'person' | 'tade', text: string) => ({
      seq,
      ts: at(seq),
      type: role === 'person' ? 'said' : 'said_back',
      task: null,
      detail: {},
      message: { conversation: 'orchestrator:u_1', role, author: 'u_1', surface: 'slack', text },
    })
    const servers = source([
      {
        ...NEXT,
        talk: [
          message(4, 'person', 'is the refund fixed?'),
          message(5, 'tade', 'shop/refund is on it'),
        ],
      },
    ])
    await wired.start({ linkedServers: servers })
    const tabs = () => rows().findLast((row) => ruleOfStrip(row) && row.includes('orchestrator'))
    // Standing here, this machine's orchestrator is the only one below.
    await until(said('its box down the rail'), () => boxOf('N') >= 0, 20_000)
    expect(tabs() ?? '').not.toMatch(/\snext(\s|$)/)
    await standOnNext()
    tab('orchestrator')
    await until(said('your conversation there'), () =>
      rows().some((row) => row.includes('shop/refund is on it')),
    )
    expect(rows().some((row) => row.includes('is the refund fixed?'))).toBe(true)
    expect(
      rows().some((row) => row.includes('what you type here goes to the orchestrator on next')),
    ).toBe(true)

    for (const char of 'and the cart?') terminal.press(char)
    terminal.press('\r')
    await until(said('the words said there'), () => servers.said.length === 1)
    expect(servers.said[0]).toMatchObject({ server: 'next', text: 'and the cart?' })
    expect(servers.said[0]?.key).toMatch(/^[\w-]{8,64}$/)
  })

  it('draws its orchestrator thinking on its tab, and escape there stops that very turn', async () => {
    const servers = source([
      {
        ...NEXT,
        talk: [
          {
            seq: 4,
            ts: at(4),
            type: 'said',
            task: null,
            detail: {},
            message: {
              conversation: 'orchestrator:u_1',
              role: 'person',
              author: 'u_1',
              surface: 'desk',
              text: 'plan the refunds',
            },
          },
        ],
        turn: { seq: 5, busy: true },
      },
    ])
    await wired.start({ linkedServers: servers })
    await standOnNext()
    // Its tab is the orchestrator, turning while it is on a turn there.
    await until(said('its orchestrator thinking on its tab'), () =>
      rows().some((row) => ruleOfStrip(row) && /orchestrator [⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/.test(row)),
    )
    tab('orchestrator')
    await until(said('your conversation there'), () =>
      rows().some((row) => row.includes('plan the refunds')),
    )
    expect(rows().some((row) => row.includes("next's orchestrator is answering you"))).toBe(true)
    // On the line, half a thought typed: escape stops the turn there and keeps the words.
    for (const char of 'and') terminal.press(char)
    terminal.press('\x1b')
    await until(said('its turn stopped there'), () => servers.stopped.length === 1)
    expect(servers.stopped[0]).toEqual({ server: 'next', turn: 5 })
    expect(servers.said).toEqual([])
  })

  it('draws its queued work and schedules as its look said, and presses each with the `was` it carried', async () => {
    const LATER: ServerHeld = {
      ...STANDING,
      lines: [
        ...STANDING.lines,
        { seq: 4, ts: at(4), type: 'task_created', task: 'shop/later', detail: {} },
      ],
      standing: new Map([
        [
          'shop',
          {
            queued: [
              {
                task: 'shop/later',
                told: 'Look at the receipts.',
                cut: 0,
                after: [],
                parked: false,
                rev: 'w1',
              },
            ],
            queuedMore: 0,
            schedules: [
              {
                id: 'nightly',
                name: 'nightly',
                kind: 'watch',
                when: 'every night at 2',
                paused: false,
                next: '2026-12-10T02:00:00.000Z',
                clock: 's0.n0',
                timer: 't1',
                loud: false,
              },
            ],
            schedulesMore: 0,
            checks: null,
            checksSaid: null,
          },
        ],
      ]),
    }
    // Wide enough for the schedule's own buttons beside the rail.
    terminal.columns = 100
    const servers = source([LATER])
    await wired.start({ linkedServers: servers })
    await machineMenu()
    await until(said('its projects in the menu'), () =>
      rows()
        .slice(1)
        .some((row) => row.includes('shop')),
    )
    const project = wired.find('shop')
    wired.click(project.col + 1, project.row)
    await until(said('its queued work and schedule'), () =>
      ['later', 'AUTOMATIONS (1)'].every((one) => wired.sidebar().includes(one)),
    )
    // Its agents folded away, so its schedule's row has room down the side.
    const agents = wired.find('AGENTS (1)')
    wired.click(agents.col + 1, agents.row)
    await until(said('its schedule'), () => wired.sidebar().includes('nightly'))

    // Queued there: retold from its own words, with the `was` its look carried.
    menuOf('later')
    await until(said('its queued menu'), () => rows().some((row) => row.includes('Retell')))
    const retell = wired.find('Retell')
    wired.click(retell.col + 1, retell.row)
    await until(said('its words to change'), () =>
      rows().some((row) => row.includes('Look at the receipts.')),
    )
    terminal.press(' And the refunds.')
    terminal.press('\r')
    await until(said('the retell asked there'), () =>
      servers.asked.some((one) => one.verb === 'retell'),
    )
    expect(servers.asked.find((one) => one.verb === 'retell')?.body).toMatchObject({
      project: 'shop',
      task: 'shop/later',
      was: 'w1',
      change: 'told',
      words: 'Look at the receipts. And the refunds.',
      rev: 4,
    })

    await until(said('the prompt closed'), () =>
      rows().every((row) => !row.includes('What later is told')),
    )
    // Its schedule: paused with its clock's `was`.
    menuOf('nightly')
    await until(said('its schedule menu'), () => rows().some((row) => row.includes('Pause')))
    const pause = wired.find('Pause')
    wired.click(pause.col + 1, pause.row)
    await until(said('the pause asked there'), () =>
      servers.asked.some((one) => one.verb === 'clock'),
    )
    expect(servers.asked.find((one) => one.verb === 'clock')?.body).toMatchObject({
      project: 'shop',
      clock: 'nightly',
      was: 's0.n0',
      change: 'pause',
    })
    // A quiet watch there: made loud with its timer's `was`, as a phone makes it.
    // Its page's own ≡, beside its ×: the rail's Settings is the same glyph, further down.
    const more = wired.find('[ ≡ ] [ × ]')
    wired.click(more.col + 2, more.row)
    await until(said('its watch menu'), () => rows().some((row) => row.includes('Make loud')))
    const loud = wired.find('Make loud')
    wired.click(loud.col + 1, loud.row)
    await until(said('make loud asked there'), () =>
      servers.asked.some((one) => one.verb === 'timer'),
    )
    expect(servers.asked.find((one) => one.verb === 'timer')?.body).toMatchObject({
      project: 'shop',
      clock: 'nightly',
      was: 't1',
      change: 'loud',
    })
  })

  it('opens queued work there on the reason its look gave for holding it, and its page scrolls', async () => {
    // Waiting on work that finished there, and held for another reason now:
    // the page says the server's reason, never the wait it was queued with.
    const told = Array.from({ length: 40 }, (_, i) => `step ${String(i + 1).padStart(2, '0')}`)
    const HELD: ServerHeld = {
      ...STANDING,
      lines: [
        ...STANDING.lines,
        { seq: 4, ts: at(4), type: 'task_created', task: 'shop/later', detail: {} },
      ],
      standing: new Map([
        [
          'shop',
          {
            queued: [
              {
                task: 'shop/later',
                told: told.join('\n'),
                cut: 0,
                after: [{ task: 'shop/switch', why: 'after the switch' }],
                parked: false,
                state: { kind: 'held', on: null, because: 'there is already a box called later' },
                rev: 'w1',
              },
            ],
            queuedMore: 0,
            schedules: [],
            schedulesMore: 0,
            checks: null,
            checksSaid: null,
          },
        ],
      ]),
    }
    await wired.start({ linkedServers: source([HELD]) })
    await machineMenu()
    await until(said('its projects in the menu'), () =>
      rows()
        .slice(1)
        .some((row) => row.includes('shop')),
    )
    const project = wired.find('shop')
    wired.click(project.col + 1, project.row)
    await until(said('its queued work'), () => wired.sidebar().includes('later'))
    pressRow(wired, 'later')
    // Cut at the pane's edge in a window this narrow, past the rail.
    await until(said('its page, on the server’s reason'), () =>
      rows().some((row) => row.includes('Held: there is already a box called')),
    )
    expect(rows().some((row) => row.includes('Waits on'))).toBe(false)
    const end = () => rows().some((row) => row.includes('step 40'))
    const head = () => rows().some((row) => row.includes('Held: there'))
    expect(end()).toBe(false)

    // The wheel, over the page.
    const page = wired.find('Held: there')
    for (let notch = 0; notch < 40; notch++) {
      terminal.press(`\x1b[<65;${page.col + 1};${page.row + 1}M`)
    }
    await until(said('the page wheeled to its end'), end)
    expect(head()).toBe(false)
    // The keys, back to its top.
    for (let key = 0; key < 4; key++) terminal.press('\x1b[5~')
    await until(said('the page paged back to its top'), head)
    expect(end()).toBe(false)
    // The bar down its right, pressed at the foot of its track: the row above
    // the lower pane's tabs.
    const bottom = rows().findIndex((row) => row.includes('[ orchestrator ]'))
    expect(bottom).toBeGreaterThan(0)
    terminal.press(`\x1b[<0;${terminal.columns};${bottom}M`)
    terminal.press(`\x1b[<0;${terminal.columns};${bottom}m`)
    await until(said('the page moved by its bar'), () => !head())
  })

  it('keeps a note about a project there with the + beside NOTES: the note verb over tade/1, never a link', async () => {
    terminal.rows = 60
    const servers = source([STANDING])
    await wired.start({ linkedServers: servers })
    await machineMenu()
    await until(said('its projects in the menu'), () =>
      rows()
        .slice(1)
        .some((row) => row.includes('shop')),
    )
    const project = wired.find('shop')
    wired.click(project.col + 1, project.row)
    await until(said('its agents down the side'), () => /refund(?!s)/.test(wired.sidebar()), 20_000)
    await until(said('the notes heading'), () => rows().some((row) => row.includes('NOTES')))
    const heading = wired.find('NOTES')
    const plus = (rows()[heading.row] ?? '').indexOf('+', heading.col)
    wired.click(plus, heading.row)
    await until(said('the note panel'), () => rows().some((row) => row.includes('New note')))
    terminal.press('refunds go to finance')
    terminal.press('\r')
    await until(said('the note asked there'), () =>
      servers.asked.some((one) => one.verb === 'note'),
    )
    expect(servers.asked.find((one) => one.verb === 'note')?.body).toMatchObject({
      machine: 'here',
      was: 'new',
      rev: 3,
      change: 'add',
      note: '',
      words: 'refunds go to finance',
      scope: 'shop',
    })
    await until(said('what came of it'), () =>
      rows().some((row) => row.includes('next: note done there')),
    )
    expect(rows().some((row) => row.includes('not linked right now'))).toBe(false)
  })

  it('draws CHANGES, GIT and NOTES there as its peek said them, and a press on one is that machine’s', async () => {
    terminal.rows = 60
    const servers = source([STANDING], NO_TERMINALS, (ask) => ({
      ...UNREAD(ask),
      where: {
        repo: '~/src/shop',
        branch: ask.task === null ? 'main' : 'tade/refund',
        base: null,
        worktree: null,
        path: '~/src/shop',
        links: [],
      },
      changes: [
        {
          path: ask.task === null ? 'src/checkout.ts' : 'src/refund.ts',
          mark: 'M',
          added: 3,
          removed: 1,
        },
      ],
      files:
        ask.open === null
          ? null
          : [
              { path: 'src', name: 'src', depth: 0, folder: true, open: false },
              { path: 'LEDGER.md', name: 'LEDGER.md', depth: 0, folder: false, open: false },
            ],
      marks: { 'src/refund.ts': 'M' },
      notes: [{ text: 'refunds go to finance', at: at(9), scope: 'shop', cut: 0 }],
    }))
    await wired.start({ linkedServers: servers })
    await machineMenu()
    await until(said('its projects in the menu'), () =>
      rows()
        .slice(1)
        .some((row) => row.includes('shop')),
    )
    const project = wired.find('shop')
    wired.click(project.col + 1, project.row)
    // The project's own checkout, with no agent in front: its changes, its branch and its notes.
    await until(said('the project’s checkout as the server said it'), () =>
      wired.sidebar().includes('checkout.ts'),
    )
    // FILES is open, with no folder opened in it: the tree's top, as the server listed it.
    expect(servers.peeked[0]).toEqual({ project: 'shop', task: null, open: [] })
    expect(wired.sidebar()).toContain('LEDGER.md')
    expect(wired.sidebar()).toContain('main')
    // Its notes, folded as they are here until opened.
    expect(wired.sidebar()).toContain('NOTES (1)')
    // The agent in front: what its own checkout holds, asked about it, never the project's drawn under it.
    pressRow(wired, 'refund')
    await until(said('the agent’s checkout'), () => wired.sidebar().includes('refund.ts'))
    expect(servers.peeked.some((one) => one.task === 'shop/refund')).toBe(true)
    expect(wired.sidebar()).not.toContain('checkout.ts')
    // A changed file there is that machine's: said, never this machine's file of that name opened.
    const change = wired.find('refund.ts')
    wired.click(change.col + 1, change.row)
    await until(said('that it is the server’s'), () =>
      rows().some((row) => row.includes('that is next’s')),
    )
  })

  /** Its agent there, opened from its row: its lane, a terminal here, where the server has them. */
  async function toItsTerminal(printed: string): Promise<void> {
    await machineMenu()
    await until(said('its projects in the menu'), () =>
      rows()
        .slice(1)
        .some((row) => row.includes('shop')),
    )
    const project = wired.find('shop')
    wired.click(project.col + 1, project.row)
    await until(said('its agents down the side'), () => /refund(?!s)/.test(wired.sidebar()), 20_000)
    pressRow(wired, 'refund')
    await until(
      said('its lane, run here'),
      () => rows().some((row) => row.includes(printed)),
      20_000,
    )
  }

  // As an agent here is: its pane is what its harness draws, not the words it
  // was told. Drawing those in its place showed an agent's opening as raw
  // markdown, cut at the pane's edge, with nothing after it (13 Dec 2026).
  it('opens an agent there on its own lane where the server has terminals, and what is typed reaches it', async () => {
    const servers = source([STANDING], {
      command: '/bin/sh',
      args: ['-c', 'echo the lane on next; read said; echo "it heard $said"; sleep 30'],
    })
    await wired.start({ linkedServers: servers })
    await toItsTerminal('the lane on next')
    expect(new Set(servers.lanes)).toEqual(new Set(['shop/refund/agent']))
    expect(rows().some((row) => row.includes('look at the double charge first'))).toBe(false)
    // Pressed, as a row here is: the keyboard is in its lane, and what is typed reaches it there.
    for (const char of 'hello') terminal.press(char)
    terminal.press('\r')
    await until(said('what was typed, heard there'), () =>
      rows().some((row) => row.includes('it heard hello')),
    )
    // One terminal to it, however often it was asked for.
    const remote = wired.client.lanes().filter((lane) => lane.id.startsWith('remotes/'))
    expect(remote.map((lane) => lane.id)).toEqual(['remotes/next/1'])
    expect(servers.asked.some((one) => one.verb === 'steer')).toBe(false)
  })

  it('runs a terminal whose link dropped again once the server is linked again, in its own tab', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tade-server-drop-'))
    const runs = join(dir, 'runs')
    const drop = join(dir, 'drop')
    // `tade server attach`, as far as the window can tell: it counts its runs,
    // and ends by its status for a dropped link once `drop` is there.
    const servers = source([STANDING], {
      command: '/bin/sh',
      args: [
        '-c',
        `echo run >> ${runs}; echo next-run-$(wc -l < ${runs} | tr -d ' '); while [ ! -e ${drop} ]; do sleep 0.1; done; exit 75`,
      ],
      lost: 75,
    })
    let now: readonly ServerHeld[] = [STANDING]
    servers.held = () => now
    try {
      await wired.start({ linkedServers: servers })
      await toItsTerminal('next-run-1')

      // The server goes, and the terminal's link with it.
      now = [{ ...STANDING, link: 'down', said: 'the link dropped' }]
      await wired.beats(2)
      await writeFile(drop, '')
      await until(said('it said its link dropped'), () =>
        rows().some((row) => row.includes('[the connection to next dropped')),
      )

      // The server is linked again: the terminal runs again where it was.
      await rm(drop)
      now = [STANDING]
      await until(
        said('the terminal, run again'),
        () => rows().some((row) => row.includes('next-run-2')),
        20_000,
      )
      expect(rows().some((row) => row.includes('[connected to next again, over tade/1]'))).toBe(
        true,
      )
      const lanes = wired.client.lanes().filter((lane) => lane.id.startsWith('remotes/'))
      expect(lanes.map((lane) => [lane.id, lane.alive])).toEqual([['remotes/next/1', true]])
      expect((await readFile(runs, 'utf8')).trim().split('\n')).toHaveLength(2)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
