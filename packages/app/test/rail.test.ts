import { stripTerminalSequences } from '@earendil-works/pi-tui'
import { describe, expect, it } from 'vitest'
import type { Frame } from '../src/frame.ts'
import { scrollAt } from '../src/hits.ts'
import { keyOutcome } from '../src/keymap.ts'
import { afterLeader } from '../src/keys.ts'
import { RAIL, railToggled, railWidthOf, resolveLayout } from '../src/layout.ts'
import {
  type Machine,
  machineAlone,
  NO_DETAIL,
  type RemoteAgent,
  standOn,
} from '../src/machines.ts'
import {
  type AppState,
  focusTask,
  initialState,
  keyAction,
  ORCHESTRATOR_TAB,
  resizeTo,
  scrollBy,
  type TaskSnapshot,
  withProjects,
  withTasks,
} from '../src/model.ts'
import { reachOf } from '../src/scroll.ts'
import { COLOUR, MACHINE_TONES, PLAIN } from '../src/skin.ts'
import { attachedSays, ownTalkInFront, talkTab } from '../src/talk-tab.ts'
import { NO_POINTER } from '../src/ui.ts'
import { badgesOf, renderRail } from '../src/view/rail.ts'
import { draw } from '../src/view.ts'

// The machine rail: every machine down the left, a letter in a box of its own
// colour, the boxes in the same columns at every width.

const frame = (over: Partial<Frame> = {}): Frame =>
  ({ now: 0, width: 140, height: 30, clock: () => '13:52', ...over }) as Frame

const world = (tasks: TaskSnapshot[] = []): AppState =>
  withTasks(withProjects(initialState(), ['checkout', 'search']), tasks)

const agent = (name: string, mark: RemoteAgent['mark']): RemoteAgent => ({
  id: `tade/${name}`,
  name,
  title: null,
  mark,
  counts: mark,
  queued: false,
  reason: '',
  movedAt: 0,
  rev: 'r1',
  parked: false,
  can: [],
  cannot: [],
})

const server = (name: string, over: Partial<Machine> = {}): Machine => ({
  name,
  link: 'live',
  rev: 1,
  said: null,
  asOf: 0,
  heard: true,
  projects: [
    {
      name: 'tade',
      title: null,
      more: 0,
      rev: 'p1',
      can: [],
      cannot: [],
      agents: [agent('door', 'working'), agent('asking', 'needs-you')],
    },
  ],
  talk: null,
  detail: NO_DETAIL,
  ...over,
})

const linked = (...remotes: Machine[]) => ({ machines: { here: 'this Mac', remotes } })

const railOf = (state: AppState, over: Partial<Frame>, width: number, height = 20) =>
  renderRail(state, frame(over), width, height, PLAIN, NO_POINTER).rows.map((row) =>
    stripTerminalSequences(row),
  )

describe('the rail’s width', () => {
  it('snaps between the boxes and a name back to the boxes, and stops where nothing is cut', () => {
    expect(railWidthOf(undefined)).toBe(RAIL.boxes)
    expect(railWidthOf(8)).toBe(RAIL.boxes)
    expect(railWidthOf(RAIL.named - 1)).toBe(RAIL.boxes)
    expect(railWidthOf(RAIL.named)).toBe(RAIL.named)
    expect(railWidthOf(60)).toBe(RAIL.most)
  })

  it('folds to the boxes from anywhere open, and opens all the way from the boxes', () => {
    expect(railToggled(undefined)).toBe(RAIL.most)
    expect(railToggled(RAIL.boxes)).toBe(RAIL.most)
    expect(railToggled(16)).toBe(RAIL.boxes)
    expect(railToggled(RAIL.most)).toBe(RAIL.boxes)
  })

  it('comes off what everything below the top row has, and only while a server is linked', () => {
    const none = resolveLayout({}, { width: 140, height: 30 })
    expect(none.railWidth).toBe(0)
    const rail = resolveLayout({ rail: true }, { width: 140, height: 30 })
    expect(rail.railWidth).toBe(RAIL.boxes)
    expect(rail.railWidth + 1 + rail.sidebarWidth + 1 + rail.mainWidth).toBe(140)
    // A dragged width is ignored with no server to draw it for.
    expect(resolveLayout({ railWidth: 20 }, { width: 140, height: 30 }).railWidth).toBe(0)
    // Too narrow for more, only the boxes.
    expect(resolveLayout({ rail: true, railWidth: 24 }, { width: 40, height: 30 }).railWidth).toBe(
      RAIL.boxes,
    )
  })
})

describe('each machine’s box', () => {
  it('is a letter no machine before it has, and a tone of its own that its name keeps', () => {
    const badges = badgesOf([
      { name: 'this Mac', here: true },
      { name: 'lab', here: false },
      { name: 'lambda', here: false },
    ])
    expect(badges.map((one) => one.letter)).toEqual(['M', 'L', 'A'])
    expect(badges[0]?.tone).toBe(MACHINE_TONES[0])
    expect(new Set(badges.map((one) => one.tone)).size).toBe(3)
    // Stable: unlinking lab leaves lambda where its name put it, unless lab had taken it.
    const again = badgesOf([
      { name: 'this Mac', here: true },
      { name: 'lambda', here: false },
    ])
    expect(again[0]?.tone).toBe(badges[0]?.tone)
    for (const tone of badges.map((one) => one.tone)) expect(MACHINE_TONES).toContain(tone)
  })

  it('is the letter in brackets with no colour, so the colour is never the only way to tell', () => {
    const rows = railOf(world(), linked(server('vps')), RAIL.boxes)
    expect(rows[0]).toBe('▌[M] ')
    // No blank row between machines: the second box is right under the first's glyph.
    expect(rows[2]).toBe(' [V] ')
    expect(COLOUR.machine('V', MACHINE_TONES[1] ?? 0)).toContain('48;5;168')
    // A machine that is down is grey, whatever its tone.
    expect(COLOUR.machine('V', null)).not.toContain('48;5;168')
  })

  it('never moves: the same columns and rows at every width', () => {
    const at = (width: number) =>
      railOf(world(), linked(server('vps'), server('lab')), width).map((row) => row.slice(0, 5))
    const boxes = at(RAIL.boxes)
    for (const width of [RAIL.named, RAIL.counted, RAIL.most]) expect(at(width)).toEqual(boxes)
  })

  it('says under it the most urgent thing there, and its link where that is not up', () => {
    const rows = railOf(world(), linked(server('vps'), server('lab', { link: 'down' })), RAIL.boxes)
    expect(rows[3]).toBe('  !  ')
    expect(rows[5]).toBe('  ○  ')
  })
})

describe('each machine’s orchestrator', () => {
  it('says this machine’s is working or has words unread while you stand on a server', () => {
    const there = standOn(world(), 'vps', linked(server('vps')).machines)
    const quiet = linked(
      server('vps', { projects: [{ ...server('vps').projects[0]!, agents: [] }] }),
    )
    // Nothing of this machine's agents to outrank it: its orchestrator's unread words.
    expect(railOf(there, { ...quiet, unread: true }, RAIL.boxes)[1]).toBe('  •  ')
    const turning = {
      ...there,
      transcript: { ...there.transcript, thinking: 0 },
    }
    expect(railOf(turning, quiet, RAIL.boxes)[1]).toMatch(/^ {2}[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] {2}$/)
    // Wide, beside what its agents add up to.
    const busy = withTasks(there, [
      { task: 'checkout/refunds', state: 'working', lane: 'checkout/refunds/agent' },
    ])
    expect(railOf(busy, { ...quiet, unread: true }, RAIL.most)[0]?.trimEnd()).toMatch(/• *$/)
  })
})

describe('the rail opened', () => {
  it('names each machine from `named` and counts its marks on that row from `counted`', () => {
    const named = railOf(world(), linked(server('vps')), 16)
    expect(named[2]).toBe(' [V] vps'.padEnd(16))
    expect(named[3]).toBe('  !  1 project'.padEnd(16))
    const counted = railOf(world(), linked(server('vps')), RAIL.most)
    expect(counted[2]?.trimEnd()).toMatch(/^ \[V\] vps +!1 [⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]1$/)
    // The edge keeps a column clear.
    expect(counted[2]?.endsWith(' ')).toBe(true)
  })

  it('says a down machine’s copy is as old as it is', () => {
    const rows = railOf(world(), linked(server('vps', { link: 'down', asOf: 5 })), RAIL.most)
    expect(rows[3]).toContain('down · as of 13:52')
  })
})

describe('the window with a server linked', () => {
  it('draws the rail down the left of everything below the top row, its edge a handle', () => {
    const drawn = draw(world(), frame(linked(server('vps'))))
    const rows = drawn.rows.map((row) => stripTerminalSequences(row))
    expect(rows.every((row) => row.length === rows[0]?.length)).toBe(true)
    for (const row of rows.slice(2)) expect(row[RAIL.boxes]).toMatch(/[│┃]/)
    const edges = drawn.hits.filter(
      (hit) => hit.target.kind === 'divider' && hit.target.edge === 'rail',
    )
    expect(edges.length).toBe(rows.length - 2)
    expect(drawn.hits.some((hit) => hit.target.kind === 'machine' && hit.row === 2)).toBe(true)
  })

  it('draws none with no server linked, as it always was', () => {
    const drawn = draw(world(), frame())
    expect(drawn.hits.some((hit) => hit.target.kind === 'machine')).toBe(false)
  })
})

describe('moving the rail', () => {
  it('is as wide as the column it is let go at, and the sidebar measured from its edge', () => {
    const state = { ...world(), resizing: 'rail' as const }
    expect(resizeTo(state, { x: 18, y: 4 }, { height: 30 }).sizes.railWidth).toBe(18)
    const side = { ...world(), resizing: 'sidebar' as const }
    expect(resizeTo(side, { x: 40, y: 4 }, { height: 30, left: 6 }).sizes.sidebarWidth).toBe(34)
  })

  it('folds and opens with the leader then `0`, and a digit after it is a machine', () => {
    expect(afterLeader('0')).toBe('rail')
    expect(afterLeader('2')).toBe('machine-2')
    expect(afterLeader('a')).toBeNull()
    const led = { ...world(), leading: true }
    const outcome = keyOutcome(keyAction('rail', led), led, 0)
    expect(outcome?.state?.sizes.railWidth).toBe(RAIL.most)
    expect(keyAction('machine-2', led)).toEqual({ kind: 'run', action: 'stand-nth:2' })
    // Neither means anything without the leader before it.
    expect(keyAction('rail', world())).toEqual({ kind: 'none' })
    expect(keyAction('leader', world())).toEqual({ kind: 'lead' })
  })
})

describe('standing on a machine from its box', () => {
  it('stands in a server’s first project, and back here', () => {
    const machines = linked(server('vps')).machines
    const there = standOn(world(), 'vps', machines)
    expect(there.machine).toBe('vps')
    expect(there.elsewhere?.project).toBe('tade')
    expect(standOn(there, 'vps', machines)).toBe(there)
    expect(standOn(there, null, machines).machine).toBeNull()
  })

  it('stands on a server with no project to stand in on the machine itself, and nowhere unlinked', () => {
    const empty = linked(server('lab', { projects: [] })).machines
    const there = standOn(world(), 'lab', empty)
    expect(there.machine).toBe('lab')
    expect(there.elsewhere).toBeNull()
    expect(there.focused).toBeNull()
    // Its orchestrator is the one below, and what you type goes to it.
    expect(there.bottom).toBe(talkTab('lab'))
    expect(machineAlone(there)).toBe('lab')
    expect(machineAlone(world())).toBeNull()
    expect(machineAlone(standOn(world(), 'vps', linked(server('vps')).machines))).toBeNull()
    // A machine that is not linked here is nowhere to stand.
    const nowhere = world()
    expect(standOn(nowhere, 'gone', empty)).toBe(nowhere)
  })

  it('draws that machine’s side and pane with nothing of this machine’s in them', () => {
    const here = world([
      { task: 'checkout/refunds', state: 'working', lane: 'checkout/refunds/agent' },
    ])
    const { machines } = linked(server('lab', { projects: [] }))
    const rows = draw(standOn(here, 'lab', machines), frame({ machines })).rows.map((row) =>
      stripTerminalSequences(row),
    )
    expect(rows.some((row) => row.includes('refunds'))).toBe(false)
    // Its box is the one marked as where you stand, and this machine's is not.
    const box = (letter: string) =>
      rows.find((row, i) => i >= 2 && [` ${letter} `, `[${letter}]`].includes(row.slice(1, 4)))
    expect(box('L')?.startsWith('▌')).toBe(true)
    expect(box('M')?.startsWith('▌')).toBe(false)
  })

  it('comes back here to the agent you were on, whose spot standing there never overwrote', () => {
    const here = withTasks(world(), [
      { task: 'checkout/refunds', state: 'working', lane: 'checkout/refunds/agent' },
      { task: 'checkout/stripe', state: 'working', lane: 'checkout/stripe/agent' },
    ])
    const on = focusTask(here, 'checkout/stripe')
    const { machines } = linked(server('lab', { projects: [] }), server('vps'))
    // On a machine alone, then into a project on another, then back here.
    const lab = standOn(on, 'lab', machines)
    const vps = standOn(lab, 'vps', machines)
    expect(vps.spots.checkout?.focused).toBe('checkout/stripe')
    expect(standOn(vps, null, machines).focused).toBe('checkout/stripe')
  })
})

describe('what goes to which orchestrator, standing on a server', () => {
  const there = () => standOn(world(), 'vps', linked(server('vps')).machines)

  it('talks to the orchestrator of the machine you stand on: its tab comes in front', () => {
    // A terminal in front: what is said is still for that machine's orchestrator.
    const spoken = keyOutcome({ kind: 'talk-start' }, { ...there(), bottom: 'checkout/shell' }, 0)
    expect(spoken?.state?.bottom).toBe(talkTab('vps'))
    expect(spoken?.does).toEqual({ kind: 'talk', down: true })
    // Here, this machine's, as it always was.
    const terminal = { ...world(), bottom: 'checkout/shell' }
    expect(keyOutcome({ kind: 'talk-start' }, terminal, 0)?.state?.bottom).toBe(ORCHESTRATOR_TAB)
  })

  it('keeps the brief and a device’s words in this machine’s conversation, behind the one in front', () => {
    const standing = there()
    expect(ownTalkInFront(standing)).toBe(standing)
    expect(ownTalkInFront({ ...standing, bottom: 'checkout/shell' }).bottom).toBe('checkout/shell')
    // Here, they bring this machine's orchestrator in front of a terminal.
    const terminal = { ...world(), bottom: 'checkout/shell' }
    expect(ownTalkInFront(terminal).bottom).toBe(ORCHESTRATOR_TAB)
  })

  it('says at the paste that a picture stays here, since only words cross to a server', () => {
    expect(attachedSays('vps', 1, 0)).toBe(
      "only words go to vps: the picture stays attached here, for this machine's orchestrator",
    )
    expect(attachedSays('vps', 2, 0)).toContain('the pictures stay')
    expect(attachedSays(null, 1, 0)).toBe('say or type what to do with it')
    expect(attachedSays(null, 2, 0)).toBe('say or type what to do with them')
    // What could not be read is said first, wherever you stand.
    expect(attachedSays('vps', 2, 1)).toBe(
      '1 could not be read as a picture: over 20 MB, or not an image',
    )
  })
})

describe('the wheel on the rail', () => {
  const many = linked(...['a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7'].map((name) => server(name)))
  // Eight machines at two rows each is sixteen: a rail of ten rows has a bar.
  const drawn = (state: AppState) =>
    renderRail(state, frame(many), RAIL.boxes, 10, PLAIN, NO_POINTER)

  it('scrolls a rail with more machines than rows, a bar in the gap’s column', () => {
    const rail = drawn(world())
    expect(rail.rows).toHaveLength(10)
    const reach = reachOf(rail.hits, 'rail')
    expect(reach).toMatchObject({ total: 16, shown: 10 })
    // Every row answers the wheel, wherever on it the pointer is.
    for (let row = 0; row < 10; row++) expect(scrollAt(rail.hits, 1, row)).toBe('rail')
    const moved = scrollBy(world(), 'rail', 3, reach)
    expect(moved.railScroll).toBe(3)
    const rows = drawn(moved).rows.map((row) => stripTerminalSequences(row))
    // Down past this machine's box and the first server's: their letters are gone from the top.
    expect(rows.some((row) => row.includes('[M]'))).toBe(false)
    // Clamped to the last machine at the foot.
    expect(scrollBy(world(), 'rail', 99, reach).railScroll).toBe(6)
  })

  it('swallows nothing where every machine fits', () => {
    const rail = renderRail(
      world(),
      frame(linked(server('vps'))),
      RAIL.boxes,
      20,
      PLAIN,
      NO_POINTER,
    )
    expect(scrollBy(world(), 'rail', 3, reachOf(rail.hits, 'rail')).railScroll).toBe(0)
  })
})
