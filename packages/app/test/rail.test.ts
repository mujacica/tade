import { stripTerminalSequences } from '@earendil-works/pi-tui'
import type { Waiting } from '@tade/core'
import { describe, expect, it } from 'vitest'
import type { Frame } from '../src/frame.ts'
import { sameTarget, scrollAt } from '../src/hits.ts'
import { keyOutcome } from '../src/keymap.ts'
import { afterLeader, appKey } from '../src/keys.ts'
import { RAIL, railShown, railToggled, railWidthOf, resolveLayout } from '../src/layout.ts'
import {
  goElsewhere,
  keptThere,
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
import { todosPanel } from '../src/panels/todos/state.ts'
import { reachOf } from '../src/scroll.ts'
import { COLOUR, MACHINE_TONES, PLAIN } from '../src/skin.ts'
import { attachedSays, ownTalkInFront, talkTab } from '../src/talk-tab.ts'
import { NO_POINTER } from '../src/ui.ts'
import {
  badgesOf,
  breathesOut,
  INBOX_TILE,
  railFoot,
  renderRail,
  TODOS_TILE,
} from '../src/view/rail.ts'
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

const literally = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const linked = (...remotes: Machine[]) => ({ machines: { here: 'this Mac', remotes } })

const railOf = (state: AppState, over: Partial<Frame>, width: number, height = 20) =>
  renderRail(state, frame(over), width, height, PLAIN, NO_POINTER).rows.map((row) =>
    stripTerminalSequences(row),
  )

/** A machine's name row is drawn, not only a cap or one of its neighbours. */
const machineBox = (drawn: ReturnType<typeof draw>, machine: string | null, letter: string) =>
  drawn.hits.some(
    (hit) =>
      hit.target.kind === 'machine' &&
      hit.target.machine === machine &&
      stripTerminalSequences(drawn.rows[hit.row] ?? '').includes(`[ ${letter} ]`),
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
    expect(railToggled(18)).toBe(RAIL.boxes)
    expect(railToggled(RAIL.most)).toBe(RAIL.boxes)
  })

  it('is shown while a server is linked, anything waits, or the Inbox is open, and not otherwise', () => {
    expect(railShown(0, 0, false)).toBe(false)
    expect(railShown(1, 0, false)).toBe(true)
    expect(railShown(0, 2, false)).toBe(true)
    // Opened, it stays while you answer the last one, so the way back is still there.
    expect(railShown(0, 0, true)).toBe(true)
  })

  it('comes off what everything below the top row has, and on a narrow window only while asked for', () => {
    // From `RAIL.always` columns it is always drawn: the window's buttons are at its foot.
    expect(resolveLayout({}, { width: RAIL.always, height: 30 }).railWidth).toBe(RAIL.boxes)
    const none = resolveLayout({}, { width: RAIL.always - 1, height: 30 })
    expect(none.railWidth).toBe(0)
    const rail = resolveLayout({ rail: true }, { width: 140, height: 30 })
    expect(rail.railWidth).toBe(RAIL.boxes)
    expect(rail.railWidth + 1 + rail.sidebarWidth + 1 + rail.mainWidth).toBe(140)
    // A dragged width is ignored where there is no rail to draw it for.
    expect(resolveLayout({ railWidth: 20 }, { width: RAIL.always - 1, height: 30 }).railWidth).toBe(
      0,
    )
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

  it('brackets each letter in plain mode, the Inbox first, Threads and To-do under it', () => {
    expect(railOf(world(), linked(server('vps')), RAIL.boxes)).toEqual([
      '        ',
      '  [ ✓ ] ',
      '        ',
      '        ',
      '  [ # ] ',
      '        ',
      '        ',
      '  [ □ ] ',
      '        ',
      '────────',
      '        ',
      '  [ M ] ',
      '        ',
      '▖       ',
      '▌ [ V ] ',
      '▘       ',
    ])
  })

  it.each([RAIL.boxes, RAIL.named, RAIL.counted, RAIL.most])(
    'centres the letter between two half-row caps with a gap to the next box (%i columns)',
    (width) => {
      const rows = renderRail(
        world(),
        frame(linked(server('vps'), server('lab', { link: 'down' }))),
        width,
        20,
        COLOUR,
        NO_POINTER,
      ).rows
      const boxes = rows.map((row) => stripTerminalSequences(row).slice(0, RAIL.boxes))
      expect(boxes).toEqual([
        '  ▄▄▄▄▄ ',
        '    ✓   ',
        '  ▀▀▀▀▀ ',
        '  ▄▄▄▄▄ ',
        '    #   ',
        '  ▀▀▀▀▀ ',
        '  ▄▄▄▄▄ ',
        '    □   ',
        '  ▀▀▀▀▀ ',
        '────────',
        '  ▄▄▄▄▄ ',
        '    M   ',
        '  ▀▀▀▀▀ ',
        '▖ ▄▄▄▄▄ ',
        '▌   V   ',
        '▘ ▀▀▀▀▀ ',
        '  ▄▄▄▄▄ ',
        '    L   ',
        '  ▀▀▀▀▀ ',
      ])
      const tone = MACHINE_TONES[1] ?? 0
      expect(rows[13]).toContain(COLOUR.tileHalf('▄▄▄▄▄', tone))
      expect(rows[14]).toContain(COLOUR.tile('  V  ', tone))
      expect(rows[15]).toContain(COLOUR.tileHalf('▀▀▀▀▀', tone))
      expect(rows[13]).toContain(COLOUR.railEdge('waiting', false, '▖'))
      expect(rows[14]).toContain(COLOUR.railEdge('waiting', false, '▌'))
      expect(rows[15]).toContain(COLOUR.railEdge('waiting', false, '▘'))
      expect(rows[16]).toContain(COLOUR.tileHalf('▄▄▄▄▄', null))
      expect(rows[17]).toContain(COLOUR.tile('  L  ', null))
      expect(rows[18]).toContain(COLOUR.tileHalf('▀▀▀▀▀', null))
    },
  )

  it('wears down its edge the most severe of what is there, in the marks’ own tones', () => {
    const edge = (agents: RemoteAgent[], link: Machine['link'] = 'live') => {
      const rows = renderRail(
        world(),
        frame(
          linked(server('vps', { link, projects: [{ ...server('vps').projects[0]!, agents }] })),
        ),
        RAIL.boxes,
        20,
        COLOUR,
        NO_POINTER,
      ).rows
      return rows[14] ?? ''
    }
    expect(edge([agent('a', 'working'), agent('b', 'needs-you')])).toContain(
      COLOUR.railEdge('waiting'),
    )
    expect(edge([agent('a', 'working'), agent('b', 'failed')])).toContain(COLOUR.railEdge('bad'))
    expect(edge([agent('a', 'working')])).toMatch(
      new RegExp(
        `${literally(COLOUR.railEdge('busy'))}|${literally(COLOUR.railEdge('busy', true))}`,
      ),
    )
    // A machine that is down cannot say, so it wears none.
    expect(stripTerminalSequences(edge([agent('b', 'needs-you')], 'down')).startsWith(' ')).toBe(
      true,
    )
  })

  it('breathes only while what is there is work, on the spinner’s clock', () => {
    expect(breathesOut(0)).toBe(false)
    expect(breathesOut(500)).toBe(true)
    const at = (now: number, mark: RemoteAgent['mark']) =>
      renderRail(
        world(),
        frame({
          now,
          ...linked(
            server('vps', {
              projects: [{ ...server('vps').projects[0]!, agents: [agent('a', mark)] }],
            }),
          ),
        }),
        RAIL.boxes,
        20,
        COLOUR,
        NO_POINTER,
      ).rows[14]
    expect(at(0, 'working')).not.toBe(at(500, 'working'))
    expect(at(0, 'needs-you')).toBe(at(500, 'needs-you'))
  })
})

describe('the Inbox’s tile', () => {
  const asked = (key: string, seen = false) =>
    ({
      key,
      rev: 'r',
      kind: 'asked',
      group: 'asks',
      owner: 'person',
      project: 'checkout',
      task: 'checkout/x',
      since: 0,
      says: 'which?',
      options: [],
      recommended: null,
      asked: null,
      seen,
    }) as Waiting

  it('counts what waits on every machine, violet down its edge, and opens DECISIONS', () => {
    const drawn = renderRail(
      world(),
      frame({ ...linked(server('vps')), waiting: [asked('a'), asked('b', true)] }),
      RAIL.most,
      20,
      COLOUR,
      NO_POINTER,
    )
    const rows = drawn.rows.map((row) => stripTerminalSequences(row))
    expect(rows.slice(0, 3).map((row) => row.slice(0, RAIL.boxes))).toEqual([
      '▖ ▄▄▄▄▄ ',
      '▌   2   ',
      '▘ ▀▀▀▀▀ ',
    ])
    expect(rows[1]).toContain('Inbox')
    expect(rows[2]).toContain('2 questions')
    expect(drawn.rows[2]).toContain(COLOUR.waiting('2 questions'))
    expect(drawn.rows[0]).toContain(COLOUR.railEdge('waiting', false, '▖'))
    expect(drawn.rows[0]).toContain(COLOUR.tileHalf('▄▄▄▄▄', 176))
    expect(drawn.rows[1]).toContain(COLOUR.tile('  2  ', 176))
    expect(drawn.rows[2]).toContain(COLOUR.tileHalf('▀▀▀▀▀', 176))
    for (const row of [0, 1, 2])
      expect(drawn.hits.some((hit) => sameTarget(hit.target, INBOX_TILE) && hit.row === row)).toBe(
        true,
      )
  })

  it('lines a two-figure count up with the one-figure tiles, narrow and open', () => {
    const waiting = Array.from({ length: 12 }, (_, i) => asked(String(i)))
    const rows = (width: number, skin: typeof COLOUR) =>
      renderRail(world(), frame({ waiting }), width, 30, skin, NO_POINTER)
        .rows.slice(0, 3)
        .map(stripTerminalSequences)
    expect(rows(RAIL.boxes, COLOUR)).toEqual(['▖ ▄▄▄▄▄ ', '▌  12   ', '▘ ▀▀▀▀▀ '])
    expect(rows(RAIL.most, COLOUR)).toEqual([
      '▖ ▄▄▄▄▄                     ',
      '▌  12   Inbox               ',
      '▘ ▀▀▀▀▀ 12 questions        ',
    ])
    expect(rows(RAIL.boxes, PLAIN)).toEqual(['▖       ', '▌ [12 ] ', '▘       '])
    expect(rows(RAIL.most, PLAIN)).toEqual([
      '▖                           ',
      '▌ [12 ] Inbox               ',
      '▘       12 questions        ',
    ])
  })

  it('is amber while nothing waits on you and violet the moment something does', () => {
    const rows = (waiting: Waiting[]) =>
      renderRail(
        world(),
        frame({ ...linked(server('vps')), waiting }),
        RAIL.most,
        20,
        COLOUR,
        NO_POINTER,
      ).rows
    const tile = (waiting: Waiting[]) => rows(waiting)[1] ?? ''
    expect(tile([])).toContain(COLOUR.tile('  ✓  ', 214))
    expect(
      stripTerminalSequences(rows([])[2] ?? '')
        .replaceAll('▀', '')
        .trim(),
    ).toBe('clear')
    expect(tile([asked('a')])).toContain(COLOUR.tile('  1  ', 176))
    expect(tile([asked('a', true)])).toContain(COLOUR.tile('  1  ', 133))
  })

  it('says under the Inbox what is in it, by kind, and clear when nothing is', () => {
    const line = (over: Partial<Frame>) =>
      renderRail(world(), frame(over), RAIL.most, 20, COLOUR, NO_POINTER).rows.map((row) =>
        stripTerminalSequences(row),
      )[2]
    const doc = { ...asked('d'), kind: 'document', group: 'decide' } as Waiting
    expect(line({ waiting: [asked('a'), asked('b'), doc] })?.trim()).toBe(
      '▘ ▀▀▀▀▀ 2 questions · 1 doc',
    )
    expect(
      line({ ...linked(server('vps')), waiting: [] })
        ?.replaceAll('▀', '')
        .trim(),
    ).toBe('clear')
  })

  it('draws the rail with no server linked while anything waits, and not otherwise, on a narrow window', () => {
    // Below `RAIL.always` the rail is drawn only for a reason; from it, always.
    const narrow = (waiting: Waiting[]) => frame({ waiting, width: RAIL.always - 1 })
    const rows = (waiting: Waiting[], state: AppState = world()) =>
      draw(state, narrow(waiting)).rows.map((row) => stripTerminalSequences(row))
    const waiting = [asked('a')]
    const initial = draw(world(), narrow(waiting))
    // The bar takes the gap after the box; it does not cover the count.
    expect(rows(waiting)[3]?.slice(0, RAIL.boxes + 1)).toBe('▌ [ 1 ]█│')
    expect(machineBox(initial, null, 'M')).toBe(false)
    const reach = reachOf(initial.hits, 'rail')
    expect(reach).toMatchObject({ total: 13, shown: 11 })
    const moved = scrollBy(world(), 'rail', 99, reach)
    expect(moved.railScroll).toBe(2)
    // This machine is below the To-do tile, and scrolling brings its name row into view.
    expect(machineBox(draw(moved, narrow(waiting)), null, 'M')).toBe(true)
    expect(rows([])[2]?.startsWith(' ')).toBe(true)
    expect(draw(world(), narrow([])).hits.some((hit) => sameTarget(hit.target, INBOX_TILE))).toBe(
      false,
    )
    expect(draw(world(), frame()).hits.some((hit) => sameTarget(hit.target, INBOX_TILE))).toBe(true)
  })
})

describe('the To-do tile', () => {
  const tile = (
    todosOpen: number | null | undefined,
    width: number = RAIL.most,
    skin: typeof COLOUR = COLOUR,
  ) => renderRail(world(), frame({ todosOpen }), width, 30, skin, NO_POINTER)
  const rows = (todosOpen: number | null | undefined, width: number, skin: typeof COLOUR) =>
    tile(todosOpen, width, skin).rows.slice(6, 9).map(stripTerminalSequences)

  it('counts what is open on the neutral grey, never the Inbox’s colour, and opens the list', () => {
    const drawn = tile(12)
    expect(drawn.rows[7]).toContain(COLOUR.tile(' 12  ', null))
    expect(stripTerminalSequences(drawn.rows[7] ?? '')).toContain('To-do')
    expect(stripTerminalSequences(drawn.rows[8] ?? '')).toContain('12 open')
    for (const row of [6, 7, 8])
      expect(drawn.hits.some((hit) => hit.row === row && sameTarget(hit.target, TODOS_TILE))).toBe(
        true,
      )
  })

  it.each([
    {
      count: 7,
      colour: ['  ▄▄▄▄▄ ', '    7   ', '  ▀▀▀▀▀ '],
      colourWide: [
        '  ▄▄▄▄▄                     ',
        '    7   To-do               ',
        '  ▀▀▀▀▀ 7 open              ',
      ],
      plain: ['        ', '  [ 7 ] ', '        '],
      plainWide: [
        '                            ',
        '  [ 7 ] To-do               ',
        '        7 open              ',
      ],
    },
    {
      count: 16,
      colour: ['  ▄▄▄▄▄ ', '   16   ', '  ▀▀▀▀▀ '],
      colourWide: [
        '  ▄▄▄▄▄                     ',
        '   16   To-do               ',
        '  ▀▀▀▀▀ 16 open             ',
      ],
      plain: ['        ', '  [16 ] ', '        '],
      plainWide: [
        '                            ',
        '  [16 ] To-do               ',
        '        16 open             ',
      ],
    },
    {
      count: 123,
      colour: ['  ▄▄▄▄▄ ', '   123  ', '  ▀▀▀▀▀ '],
      colourWide: [
        '  ▄▄▄▄▄                     ',
        '   123  To-do               ',
        '  ▀▀▀▀▀ 123 open            ',
      ],
      plain: ['        ', '  [123] ', '        '],
      plainWide: [
        '                            ',
        '  [123] To-do               ',
        '        123 open            ',
      ],
    },
    {
      count: 4200,
      colour: ['  ▄▄▄▄▄ ', '   1k+  ', '  ▀▀▀▀▀ '],
      colourWide: [
        '  ▄▄▄▄▄                     ',
        '   1k+  To-do               ',
        '  ▀▀▀▀▀ 4200 open           ',
      ],
      plain: ['        ', '  [1k+] ', '        '],
      plainWide: [
        '                            ',
        '  [1k+] To-do               ',
        '        4200 open           ',
      ],
    },
    {
      count: 0,
      colour: ['  ▄▄▄▄▄ ', '    □   ', '  ▀▀▀▀▀ '],
      colourWide: [
        '  ▄▄▄▄▄                     ',
        '    □   To-do               ',
        '  ▀▀▀▀▀                     ',
      ],
      plain: ['        ', '  [ □ ] ', '        '],
      plainWide: [
        '                            ',
        '  [ □ ] To-do               ',
        '                            ',
      ],
    },
  ])(
    'draws every row for $count open, narrow and open',
    ({ count, colour, colourWide, plain, plainWide }) => {
      expect(rows(count, RAIL.boxes, COLOUR)).toEqual(colour)
      expect(rows(count, RAIL.most, COLOUR)).toEqual(colourWide)
      expect(rows(count, RAIL.boxes, PLAIN)).toEqual(plain)
      expect(rows(count, RAIL.most, PLAIN)).toEqual(plainWide)
    },
  )

  it('says no number where none is open or how many is not known', () => {
    for (const open of [0, null, undefined]) {
      const said = tile(open).rows.slice(6, 9).map(stripTerminalSequences).join('')
      expect(said).toContain('□')
      expect(said).not.toMatch(/\d|open/)
      expect(rows(open, RAIL.boxes, COLOUR)).toEqual(rows(0, RAIL.boxes, COLOUR))
      expect(rows(open, RAIL.most, PLAIN)).toEqual(rows(0, RAIL.most, PLAIN))
    }
  })

  it('is the one in front while every to-do is over the window, and not over a project’s own', () => {
    const over = (panel: AppState['panel']) => openIn({ ...world(), panel }, {})
    expect(over(todosPanel('all'))).toEqual([6, 7, 8])
    expect(over(todosPanel('project'))).toEqual([10, 11, 12])
    expect(over(todosPanel('all', 'northwind'))).toEqual([10, 11, 12])
  })
})

describe('the rail’s foot', () => {
  it('centres its glyphs in the same box columns as the tiles, narrow and open', () => {
    const rows = (width: number, skin: typeof COLOUR) =>
      railFoot(frame(), width, skin, NO_POINTER).map((row) => stripTerminalSequences(row.text))
    expect(rows(RAIL.boxes, COLOUR)).toEqual([
      '────────',
      '        ',
      '    ▦   ',
      '    ≡   ',
      '    ○   ',
      '        ',
    ])
    expect(rows(RAIL.boxes, PLAIN)).toEqual([
      '────────',
      '        ',
      '  [ ▦ ] ',
      '  [ ≡ ] ',
      '  [ ○ ] ',
      '        ',
    ])
    expect(rows(RAIL.most, COLOUR)).toEqual([
      '────────────────────────────',
      '                            ',
      '    ▦   Extensions      ⌃⇧E ',
      '    ≡   Settings         ⌃, ',
      '    ○   Keep awake          ',
      '                            ',
    ])
    expect(rows(RAIL.most, PLAIN)).toEqual([
      '────────────────────────────',
      '                            ',
      '  [ ▦ ] Extensions      ⌃⇧E ',
      '  [ ≡ ] Settings         ⌃, ',
      '  [ ○ ] Keep awake          ',
      '                            ',
    ])
  })
})

/** The rows of the rail laid on the selected ground. */
const openIn = (state: AppState, over: Partial<Frame>, width: number = RAIL.boxes) =>
  renderRail(state, frame(over), width, 20, COLOUR, NO_POINTER)
    .rows.map((row, i) => (row.startsWith(COLOUR.selected('|').split('|')[0] ?? '|') ? i : -1))
    .filter((i) => i >= 0)

describe('the tile that is open', () => {
  it('is the Inbox while DECISIONS is open, else the machine you stand on, and stays inside the rail', () => {
    const machines = linked(server('vps'))
    const inbox = { ...world(), side: 'decisions' as const }
    expect(openIn(inbox, machines)).toEqual([0, 1, 2])
    expect(openIn(world(), machines)).toEqual([10, 11, 12])
    expect(openIn(standOn(world(), 'vps', machines.machines), machines)).toEqual([13, 14, 15])
    // Threads open: its own tile, under the Inbox's.
    expect(openIn({ ...world(), side: 'threads' as const }, machines)).toEqual([3, 4, 5])
    // Opened, both caps and the name and line under it are the tile's too.
    expect(openIn(world(), machines, RAIL.most)).toEqual([10, 11, 12])
    // The divider beside it is a line like every other row's: nothing crosses into the side.
    const drawn = draw(inbox, frame({ ...machines, skin: COLOUR }))
    for (const row of drawn.rows.slice(2, 6))
      expect(stripTerminalSequences(row)[RAIL.boxes]).toMatch(/[│┃]/)
  })

  it('covers the whole hovered tile, including its top cap and edge', () => {
    const input = frame(linked(server('vps'), server('lab')))
    const hover = { ...NO_POINTER, hover: { kind: 'machine' as const, machine: 'vps' } }
    const hovered = renderRail(world(), input, RAIL.most, 20, COLOUR, hover)
    const ground = COLOUR.hovered('|').split('|')[0] ?? '|'
    for (const at of [13, 14, 15]) expect(hovered.rows[at]?.startsWith(ground)).toBe(true)
    // The next machine's cap is not part of this row.
    expect(hovered.rows[16]?.startsWith(ground)).toBe(false)
  })
})

describe('each machine’s orchestrator', () => {
  it('counts as work there: this machine’s turn wears the working edge while you stand on a server', () => {
    const there = standOn(world(), 'vps', linked(server('vps')).machines)
    const quiet = linked(
      server('vps', { projects: [{ ...server('vps').projects[0]!, agents: [] }] }),
    )
    const turning = { ...there, transcript: { ...there.transcript, thinking: 0 } }
    expect(railOf(turning, quiet, RAIL.boxes)[11]).toBe('▌ [ M ] ')
    expect(railOf(there, quiet, RAIL.boxes)[11]).toBe('  [ M ] ')
    // Wide, its mark beside what its agents add up to.
    const busy = withTasks(there, [
      { task: 'checkout/refunds', state: 'working', lane: 'checkout/refunds/agent' },
    ])
    expect(railOf(busy, { ...quiet, unread: true }, RAIL.most)[11]?.trimEnd()).toMatch(/• *$/)
  })
})

describe('the orchestrators under the machine they run on', () => {
  const several = {
    orchestrators: [
      { id: 'tade', name: 'Tade', on: true, busy: false, fresh: false },
      { id: 'northwind', name: 'Northwind', on: false, busy: false, fresh: true },
    ],
  }
  const vps = linked(server('vps', { projects: [] }))

  it('are a row each where the machine has several, and a server’s only one is not listed', () => {
    const rows = railOf(world(), { ...several, ...vps }, RAIL.most).map((row) => row.trimEnd())
    expect(rows.slice(10)).toEqual([
      '',
      '  [ M ] this Mac',
      '        idle',
      '  [ T ] Tade',
      '  [ N ]•Northwind',
      '',
      '  [ V ] vps',
      '        idle',
    ])
    // Folded to the boxes, the letters stay in the boxes' columns.
    expect(railOf(world(), { ...several, ...vps }, RAIL.boxes)[14]).toBe('  [ N ]•')
  })

  it('open that conversation from anywhere along the row', () => {
    const { hits } = renderRail(
      world(),
      frame({ ...several, ...vps }),
      RAIL.most,
      20,
      PLAIN,
      NO_POINTER,
    )
    const at = (row: number) =>
      hits.find((hit) => hit.row === row && hit.target.kind !== 'scroll')?.target
    expect(at(14)).toEqual({ kind: 'action', name: 'talk-with:northwind' })
    // The server's own conversation is a press on the server: standing on it puts it at the foot.
    expect(at(16)).toEqual({ kind: 'machine', machine: 'vps' })
    expect(at(18)).toBeUndefined()
  })

  it('draw the rail with one machine and nothing waiting, and none is listed where there is one', () => {
    expect(railShown(0, 0, false, true)).toBe(true)
    expect(
      draw(world(), frame({ ...several, height: 40 }))
        .rows.map(stripTerminalSequences)
        .join('\n'),
    ).toContain('[ N ]•')
    expect(railOf(world(), vps, RAIL.most).join('\n')).not.toContain('Tade')
    const one = { orchestrators: several.orchestrators.slice(0, 1) }
    expect(railOf(world(), { ...one, ...vps }, RAIL.most).join('\n')).not.toContain('Tade')
  })
})

describe('the rail opened', () => {
  it('names each tile from `named` beside its box, and says under it what is going on there', () => {
    const named = railOf(world(), linked(server('vps')), RAIL.named)
    // The name beside the letter on the name row, the line under it.
    expect(named[14]).toBe('▌ [ V ] vps'.padEnd(RAIL.named))
    // Its edge runs down beside the line under it: the rows are one tile.
    // Narrow, what waits on you is said first, short, and never cut in half.
    expect(named[15]).toBe('▘       1 wait  ')
    const counted = railOf(world(), linked(server('vps')), RAIL.most)
    expect(counted[14]?.trimEnd()).toBe('▌ [ V ] vps')
    // At its widest it has 19 columns: the least of them is said short first.
    expect(counted[15]?.trimEnd()).toBe('▘       1 run · 1 waiting')
    // The edge keeps a column clear.
    expect(counted[15]?.endsWith(' ')).toBe(true)
    // In the counts' own tones.
    const coloured = renderRail(
      world(),
      frame(linked(server('vps'))),
      RAIL.most,
      20,
      COLOUR,
      NO_POINTER,
    )
    expect(coloured.rows[15]).toContain(COLOUR.busy('1 run'))
    expect(coloured.rows[15]).toContain(COLOUR.waiting('1 waiting'))
  })

  it('says idle where nothing is going on, and all done where what was asked finished', () => {
    const quiet = (agents: RemoteAgent[]) =>
      railOf(
        world(),
        linked(server('vps', { projects: [{ ...server('vps').projects[0]!, agents }] })),
        RAIL.most,
      )[15]
        ?.replace(/^[▌▘]/, '')
        .trim()
    expect(quiet([])).toBe('idle')
    expect(quiet([agent('a', 'idle')])).toBe('idle')
    expect(quiet([agent('a', 'done')])).toBe('all done')
    expect(quiet([agent('a', 'failed'), agent('b', 'working')])).toBe('1 run · 1 failing')
  })

  it('counts this machine’s agents as a server’s are', () => {
    const busy = withTasks(world(), [
      { task: 'checkout/refunds', state: 'working', lane: 'checkout/refunds/agent' },
    ])
    expect(
      railOf(busy, linked(server('vps')), RAIL.most)[12]
        ?.replace(/^[▌▘]/, '')
        .trim(),
    ).toBe('1 running')
    expect(
      railOf(world(), linked(server('vps')), RAIL.most)[12]
        ?.replace(/^[▌▘]/, '')
        .trim(),
    ).toBe('idle')
  })

  it('says a down machine’s copy is as old as it is', () => {
    const rows = railOf(world(), linked(server('vps', { link: 'down', asOf: 5 })), RAIL.most)
    // What it last said, quiet, with when: never as if it were now.
    expect(rows[15]?.trim()).toBe('1 waiting · 13:52')
    const coloured = renderRail(
      world(),
      frame(linked(server('vps', { link: 'down', asOf: 5 }))),
      RAIL.most,
      20,
      COLOUR,
      NO_POINTER,
    )
    expect(coloured.rows[15]).toContain(COLOUR.hint('1 waiting · 13:52'))
    // Never heard from, its link alone.
    const never = railOf(
      world(),
      linked(server('vps', { link: 'down', asOf: null, heard: false })),
      RAIL.most,
    )
    expect(never[15]?.trim()).toBe('down')
  })
})

describe('the window with a server linked', () => {
  it('draws the rail down the left of the side and the pane, its edge a handle, and never beside the bottom panel', () => {
    const input = frame(linked(server('vps')))
    const drawn = draw(world(), input)
    const rows = drawn.rows.map((row) => stripTerminalSequences(row))
    expect(rows.every((row) => row.length === rows[0]?.length)).toBe(true)
    // The bottom panel's row of tabs starts at the window's left edge: the rail stops above it.
    const strip = rows.findIndex((row, i) => i >= 2 && row.startsWith('━'))
    expect(strip).toBeGreaterThan(2)
    // The divider, all the way down: the open tile never runs on through it.
    for (const row of rows.slice(2, strip)) expect(row[RAIL.boxes]).toMatch(/[│┃]/)
    const edges = drawn.hits.filter(
      (hit) => hit.target.kind === 'divider' && hit.target.edge === 'rail',
    )
    expect(edges.length).toBe(strip - 2)
    expect(edges.every((hit) => hit.row < strip)).toBe(true)
    // The server is below the To-do tile and the short rail's first page.
    expect(machineBox(drawn, 'vps', 'V')).toBe(false)
    const reach = reachOf(drawn.hits, 'rail')
    expect(reach).toMatchObject({ total: 16, shown: 11 })
    const moved = scrollBy(world(), 'rail', 99, reach)
    expect(moved.railScroll).toBe(5)
    expect(machineBox(draw(moved, input), 'vps', 'V')).toBe(true)
  })

  it('draws no machine with no server linked on a narrow window, as it always was', () => {
    const drawn = draw(world(), frame({ width: RAIL.always - 1 }))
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

  // As Slack goes between workspaces: Cmd and a digit, without the leader.
  it('goes to the machine in that place with Cmd and a digit, from anywhere', () => {
    // Cmd+2 as a terminal that reports Cmd sends it (the kitty protocol).
    expect(appKey('\x1b[50;9u', {})).toBe('stand-2')
    expect(appKey('\x1b[49;9u', {})).toBe('stand-1')
    expect(appKey('\x1b[48;9u', {})).toBeNull()
    expect(keyAction('stand-2', world())).toEqual({ kind: 'run', action: 'stand-nth:2' })
    // A terminal below with the keyboard does not keep it: no terminal sends a program Cmd.
    const typing = { ...world(), keyboard: 'terminal' as const }
    expect(keyAction('stand-3', typing)).toEqual({ kind: 'run', action: 'stand-nth:3' })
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

  // Amir, 23 Dec: an agent opened on the laptop and another on the server, and
  // switching back and forth left neither selected. Each machine keeps its own.
  it('comes back to the agent each machine had open, switching back and forth', () => {
    const machines = linked(
      server('vps', {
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
          {
            name: 'web',
            title: null,
            more: 0,
            rev: 'p2',
            can: [],
            cannot: [],
            agents: [{ ...agent('page', 'idle'), id: 'web/page' }],
          },
        ],
      }),
    ).machines
    // What the heart does with every write (`keptThere`).
    const step = (state: AppState) => keptThere(state)
    const here = step(
      focusTask(
        world([{ task: 'search/index', state: 'working', lane: 'search/index/agent' }]),
        'search/index',
      ),
    )
    expect(here.focused).toBe('search/index')
    // To the server, and an agent opened in its second project.
    const there = step(
      goElsewhere(step(standOn(here, 'vps', machines)), {
        machine: 'vps',
        project: 'web',
        agent: 'web/page',
      }),
    )
    expect(there.elsewhere).toMatchObject({ project: 'web', agent: 'web/page' })
    // Back to the laptop: its agent, as it was.
    const back = step(standOn(there, null, machines))
    expect(back.machine).toBeNull()
    expect(back.focused).toBe('search/index')
    expect(back.project).toBe('search')
    // To the server again: its agent, as it was.
    const again = step(standOn(back, 'vps', machines))
    expect(again.machine).toBe('vps')
    expect(again.elsewhere).toMatchObject({ project: 'web', agent: 'web/page' })
    // An agent gone there since falls back to its project, then to the first.
    const gone = linked(
      server('vps', {
        projects: [
          ...(machines.remotes[0]?.projects.slice(0, 1) ?? []),
          { ...(machines.remotes[0]?.projects[1] as Machine['projects'][number]), agents: [] },
        ],
      }),
    ).machines
    expect(step(standOn(back, 'vps', gone)).elsewhere).toEqual({ machine: 'vps', project: 'web' })
    const noProject = linked(server('vps')).machines
    expect(step(standOn(back, 'vps', noProject)).elsewhere).toEqual({
      machine: 'vps',
      project: 'tade',
    })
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
    // Tall enough for both machines' boxes over the rail's foot (six rows since 785e32805).
    const rows = draw(standOn(here, 'lab', machines), frame({ machines, height: 40 })).rows.map(
      (row) => stripTerminalSequences(row),
    )
    expect(rows.some((row) => row.includes('refunds'))).toBe(false)
    // Its box is the one marked as where you stand, and this machine's is not.
    const at = (letter: string) =>
      rows.findIndex((row, i) => i >= 2 && row.includes(`[ ${letter} ]`)) - 2
    const open = openIn(standOn(here, 'lab', machines), { machines })
    expect(open).toContain(at('L'))
    expect(open).not.toContain(at('M'))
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
      '1 could not be attached: over 20 MB, or not a file that can be read',
    )
  })
})

describe('the wheel on the rail', () => {
  const many = linked(...['a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7'].map((name) => server(name)))
  // The Inbox, Threads, To-do, this machine and seven servers at three grid rows
  // each, plus the rule: 34 rows, so a rail of ten has a bar.
  const drawn = (state: AppState) =>
    renderRail(state, frame(many), RAIL.boxes, 10, PLAIN, NO_POINTER)

  it('scrolls a rail with more machines than rows, a bar in the gap’s column', () => {
    const rail = drawn(world())
    expect(rail.rows).toHaveLength(10)
    const reach = reachOf(rail.hits, 'rail')
    expect(reach).toMatchObject({ total: 34, shown: 10 })
    // Every row answers the wheel, wherever on it the pointer is.
    for (let row = 0; row < 10; row++) expect(scrollAt(rail.hits, 1, row)).toBe('rail')
    const moved = scrollBy(world(), 'rail', 9, reach)
    expect(moved.railScroll).toBe(9)
    const rows = drawn(moved).rows.map((row) => stripTerminalSequences(row))
    // Down past the Inbox's, Threads' and To-do's boxes: the rule is now at the top.
    expect(rows[0]?.slice(0, RAIL.boxes - 1)).toBe('───────')
    // Clamped to the last machine at the foot, with its name row actually drawn.
    const last = scrollBy(world(), 'rail', 99, reach)
    expect(last.railScroll).toBe(24)
    expect(
      drawn(last).hits.some((hit) => hit.target.kind === 'machine' && hit.target.machine === 'g7'),
    ).toBe(true)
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
