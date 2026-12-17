import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui'
import { describe, expect, it } from 'vitest'
import type { Frame } from '../src/frame.ts'
import { hitAt } from '../src/hits.ts'
import { goElsewhere, type Machine, NO_DETAIL, type RemoteAgent } from '../src/machines.ts'
import {
  type AppState,
  focusTask,
  initialState,
  STALLED,
  selectProject,
  showTerminal,
  type TaskSnapshot,
  withProjectOrder,
  withProjects,
  withTasks,
  withTerminals,
} from '../src/model.ts'
import { COLOUR, MARK, PLAIN } from '../src/skin.ts'
import { NO_POINTER } from '../src/ui.ts'
import { projectStandings } from '../src/view/standing.ts'
import { projectSays, renderTop, searchIsTheLanes, tabsShown } from '../src/view/top.ts'

// What the row along the top says about the projects you are not looking at.
//
// Two projects and two plain names said nothing at all: which one the spinner
// at the right belonged to, whether anything in the other wanted you, whether
// what you asked for in it was finished. Each tab carries its own marks now,
// and the figures at the right say whose they are.

const frame = (over: Partial<Frame> = {}): Frame =>
  ({
    width: 160,
    height: 24,
    screen: '',
    skin: COLOUR,
    now: 0,
    voice: { keys: ['ctrl', 'space'], available: true },
    ...over,
  }) as Frame

const world = (tasks: TaskSnapshot[], projects = ['checkout', 'search', 'infra']): AppState =>
  withTasks(withProjects(initialState(), projects), tasks)

const strip = (state: AppState, width = 160): string =>
  stripTerminalSequences(
    renderTop(state, frame({ width }), width, COLOUR, NO_POINTER).rows[0] ?? '',
  )

const working: TaskSnapshot = {
  task: 'checkout/refunds',
  state: 'working',
  lane: 'checkout/refunds/agent',
}
const wantsYou: TaskSnapshot = {
  task: 'checkout/stripe-v15',
  state: 'blocked',
  lane: 'checkout/stripe-v15/agent',
  waiting: true,
  approval: { tool: 'bash', summary: 'npm i stripe@15' },
}
// Finished as the journal says: a turn that ended (`review`) is not, by itself.
const finished: TaskSnapshot = {
  task: 'search/pagination',
  state: 'review',
  finished: { by: 'agent', summary: 'Pages by cursor' },
}
const held: TaskSnapshot = {
  task: 'infra/rotate-keys',
  state: 'queued',
  queued: {
    state: { kind: 'held', on: 'infra/bump-node', because: 'infra/bump-node failed' },
    after: [{ task: 'infra/bump-node', why: 'both change the Dockerfile' }],
    prompt: 'Rotate the deploy keys.',
    touches: ['deploy/'],
    at: null,
  },
}

describe('what a project tab counts', () => {
  it('reads every mark the agent list reads, project by project', () => {
    const standings = projectStandings(world([working, wantsYou, finished]))
    expect(standings.get('checkout')?.counts).toMatchObject({ working: 1, 'needs-you': 1, done: 0 })
    expect(standings.get('search')?.counts).toMatchObject({ done: 1, working: 0 })
    // Nothing has been asked of it, so it has no standing at all — which is
    // not the same as everything in it being finished.
    expect(standings.get('infra')).toBeUndefined()
  })

  it('counts queued work, which is not an agent and has no mark of its own', () => {
    const queued: TaskSnapshot = {
      task: 'infra/tidy-logs',
      state: 'queued',
      queued: {
        state: { kind: 'ready' },
        after: [],
        prompt: 'Tidy the logs.',
        touches: [],
        at: null,
      },
    }
    const standings = projectStandings(world([queued]))
    expect(standings.get('infra')?.counts.queued).toBe(1)
    expect(standings.get('infra')?.counts.stopped).toBe(0)
  })

  it('counts held work as something waiting on you, the way the queue draws it', () => {
    const standings = projectStandings(world([held]))
    expect(standings.get('infra')?.counts['needs-you']).toBe(1)
    expect(standings.get('infra')?.counts.queued).toBe(0)
  })

  it('counts paused work as set aside, not as waiting its turn', () => {
    const paused: TaskSnapshot = {
      ...held,
      queued: { ...held.queued!, state: { kind: 'paused', all: false } },
    }
    expect(projectStandings(world([paused])).get('infra')?.counts.parked).toBe(1)
  })

  it('settles only where something finished and nothing is left', () => {
    const all = projectStandings(world([working, finished]))
    expect(all.get('search')?.settled).toBe(true)
    expect(all.get('checkout')?.settled).toBe(false)
    // A turn that ended is not a task that finished: an idle agent holds it open.
    const idle: TaskSnapshot = { task: 'search/rankings', state: 'blocked', reason: 'idle' }
    expect(projectStandings(world([finished, idle])).get('search')?.settled).toBe(false)
  })
})

describe('the project tabs', () => {
  it('says what is happening in each one, in marks and counts', () => {
    const text = strip(world([working, wantsYou, finished, held]))
    expect(text).toContain('checkout ! ⠋')
    expect(text).toContain('search ✓')
    expect(text).toContain('infra !')
  })

  it('answers "is everything I asked for done in there?" without going there', () => {
    expect(strip(world([working, finished]))).toContain('search ✓')
  })

  it('says nothing about a project nothing has been asked of', () => {
    const text = strip(world([working]))
    // Its own buttons after it and then the `+`, and nothing between the name
    // and them: no mark, no count, no tick.
    expect(text).toMatch(/infra\s+×\s+≡\s+\+/)
  })

  it('keeps no room for a mark that is not there', () => {
    // A quiet tab is its name and nothing after it. Two blank columns held
    // for a mark that might come read as a gap, not as a tab holding still.
    const text = strip(world([working]))
    const gap = (said: string) => {
      const at = text.indexOf(said)
      return text.indexOf('×', at) - (at + said.length)
    }
    expect(gap('search')).toBe(gap('checkout ⠋'))
    expect(gap('infra')).toBe(gap('checkout ⠋'))
  })

  it('counts where a count is a number you could not have guessed', () => {
    const more: TaskSnapshot[] = [
      working,
      { task: 'checkout/mailer', state: 'working', lane: 'checkout/mailer/agent' },
      { task: 'checkout/ledger', state: 'working', lane: 'checkout/ledger/agent' },
    ]
    expect(strip(world(more))).toContain('checkout ⠋3')
    expect(strip(world([working]))).toContain('checkout ⠋')
  })

  it('gives up its counts, then all but its busiest mark, as the room runs out', () => {
    const state = world([working, wantsYou, finished, held])
    const said = (width: number) => strip(state, width)
    expect(said(160)).toContain('checkout ! ⠋')
    // Narrower: the marks lose the spaces between them, then everything but
    // the first — which is the most urgent, because that is the order.
    expect(said(120)).toContain('checkout !⠋')
    expect(said(96)).not.toContain('checkout !⠋')
    expect(said(96)).toMatch(/checkout !\s/)
  })

  it('holds a stalled agent still, as the agent list does, and turns while one still speaks', () => {
    const stalled: TaskSnapshot = { ...working, stalled: true }
    const mailer: TaskSnapshot = {
      task: 'checkout/mailer',
      state: 'working',
      lane: 'checkout/mailer/agent',
    }
    // Still counted as working — it is — but drawn as the spinner's cell, full and still.
    expect(projectStandings(world([stalled])).get('checkout')).toMatchObject({
      counts: { working: 1 },
      stalled: 1,
    })
    const text = strip(world([stalled]))
    expect(text).toContain(`checkout ${STALLED}`)
    expect(text).toContain(`${STALLED} 1 working`)
    expect(text).not.toContain('⠋')
    // One of two quiet: the other is still going, so the mark turns for both.
    expect(strip(world([stalled, mailer]))).toContain('checkout ⠋2')
    expect(strip(world([stalled, mailer]))).toContain('⠋ 2 working')
  })
})

describe('the figures at the right', () => {
  it('says whose they are where there is more than one project', () => {
    expect(strip(world([working, wantsYou]))).toContain('in checkout')
    // Wide enough for both counts. At 160 the row is a column short of them
    // once the focused agent's lane has the keyboard (`ctrl ] to Tade` is one
    // wider than `ctrl k search`), and the rung that fits counts only what
    // wants you — which is all in search, and says so.
    expect(strip(world([working, { ...wantsYou, task: 'search/pagination' }]), 180)).toContain(
      'in 2 projects',
    )
  })

  it('names the project the spinner belongs to, not the one you are in', () => {
    const text = strip(world([{ ...working, task: 'search/pagination' }]))
    expect(text).toContain('in search')
  })

  it('leaves the clause off where there is only one project to mean', () => {
    const text = strip(world([working, wantsYou], ['checkout']))
    expect(text).toContain('1 working')
    expect(text).not.toContain(' in ')
  })

  it('draws no total at all where there is no room to say whose it is', () => {
    // A figure nobody can place is the spinner this started as: short of room
    // the total is what goes, and the tabs carry the answer alone.
    const text = strip(world([working, wantsYou, finished]), 96)
    expect(text).not.toContain('! 1')
    expect(text).toContain('checkout !')
    expect(text).toContain('search ✓')
  })

  it('counts the agents working and waiting on a linked server, standing in its project there', () => {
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
    const vps: Machine = {
      name: 'vps',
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
    }
    const there = (state: AppState) =>
      stripTerminalSequences(
        renderTop(
          state,
          frame({ machines: { here: 'this Mac', remotes: [vps] } }),
          160,
          COLOUR,
          NO_POINTER,
        ).rows[0] ?? '',
      )
    const standing = goElsewhere(withProjects(initialState(), []), {
      machine: 'vps',
      project: 'tade',
      agent: 'tade/door',
    })
    // The working and the waiting there, said as one here is, and whose it is
    // said with it: `! N waiting` goes to the one there too (`nextWaiting`).
    expect(there(standing)).toContain('! 1 waiting')
    expect(there(standing)).toContain('⠋ 1 working')
    expect(there(standing)).toContain('in tade on vps')
    // Added to the figures here, never in place of them — and with vps's
    // tabs folded into its name, as every machine but the one you stand on
    // is, there is room to say them in words.
    const both = there(world([working, wantsYou], ['checkout']))
    expect(both).toContain('! 2 waiting')
    expect(both).toContain('⠋ 2 working')
    expect(both).toContain('in 2 projects')
  })
})

describe('one machine at a time along the top', () => {
  const vps: Machine = {
    name: 'vps',
    link: 'live',
    rev: 1,
    said: null,
    asOf: 0,
    heard: true,
    projects: ['web', 'api'].map((name) => ({
      name,
      title: null,
      more: 0,
      rev: 'p1',
      can: [],
      cannot: [],
      agents: [],
    })),
    talk: null,
    detail: NO_DETAIL,
  }
  const top = (state: AppState, width = 160) =>
    stripTerminalSequences(
      renderTop(
        state,
        frame({ machines: { here: 'this Mac', remotes: [vps] } }),
        width,
        COLOUR,
        NO_POINTER,
      ).rows[0] ?? '',
    )

  it('draws this machine’s tabs, and every other machine folded into its name', () => {
    const row = top(world([wantsYou], ['checkout', 'infra']))
    expect(row).toContain('checkout')
    expect(row).toContain('infra')
    expect(row).toContain('vps ⋯2')
    expect(row).not.toContain(' web ')
  })

  it('draws the tabs of the machine it stands on, and this one as a name whose menu is its projects', () => {
    const state = goElsewhere(world([wantsYou], ['checkout', 'infra']), {
      machine: 'vps',
      project: 'web',
    })
    expect(state.machine).toBe('vps')
    const row = top(state)
    expect(row).toContain(' web ')
    expect(row).toContain(' api ')
    // Its marks still say an agent here wants you, from the other machine's row.
    expect(row).toContain('this Mac ⋯2 !')
    expect(row).not.toContain(' infra ')
    const drawn = renderTop(
      state,
      frame({ machines: { here: 'this Mac', remotes: [vps] } }),
      160,
      COLOUR,
      NO_POINTER,
    )
    expect(drawn.hits.map((hit) => hit.target)).toContainEqual({
      kind: 'menu',
      subject: { kind: 'projects', hidden: ['checkout', 'infra'], on: 'this Mac' },
    })
    // No `+` there: a server's projects are opened on the server.
    expect(drawn.hits.map((hit) => hit.target)).not.toContainEqual({
      kind: 'action',
      name: 'open-project',
    })
  })

  it('folds the machine it stands on into its name before it runs out of room, keeping the tab it is in', () => {
    const state = goElsewhere(world([], ['checkout']), { machine: 'vps', project: 'api' })
    for (const width of [24, 40, 60, 80]) {
      const row = top(state, width)
      expect(visibleWidth(row)).toBe(width)
    }
    expect(top(state, 60)).toContain('api')
  })

  it('goes back to this machine with any project here, or an agent here put in front', () => {
    const there = goElsewhere(world([wantsYou], ['checkout']), { machine: 'vps', project: 'web' })
    expect(selectProject(there, 'checkout').machine).toBeNull()
    expect(focusTask(there, 'checkout/stripe-v15').machine).toBeNull()
  })
})

describe('Tade’s own MCP server, as the light along the top', () => {
  const lit = (mcp: Frame['mcp'], width = 160): string =>
    stripTerminalSequences(
      renderTop(world([]), frame({ width, mcp }), width, COLOUR, NO_POINTER).rows[0] ?? '',
    )

  it('is not there at all where no agent takes its tools that way', () => {
    // pi is handed Tade's tools directly rather than over MCP, so a window with
    // only pi agents in it has no server of this kind to be lit about.
    expect(lit(undefined)).not.toContain('mcp')
    expect(lit({ expected: 0, alive: 0, looked: true })).not.toContain('mcp')
  })

  it('is a quiet dot while every agent still has its tools', () => {
    expect(lit({ expected: 4, alive: 4, looked: true })).toContain('● mcp')
  })

  it('says how many agents have lost their tools, which is the drop', () => {
    // One of four gone and all four gone are different mornings, so the lamp
    // says which: the count is the part you could not have guessed.
    expect(lit({ expected: 4, alive: 3, looked: true })).toContain('✕ mcp 1 down')
    expect(lit({ expected: 4, alive: 0, looked: true })).toContain('✕ mcp 4 down')
  })

  it('never draws a scan that could not look as every server having gone', () => {
    // A `ps` that lost its race with four agents running a suite is not four
    // dead servers, and a lamp that cried wolf then would be worth nothing.
    const text = lit({ expected: 4, alive: 0, looked: false })
    expect(text).toContain('◌ mcp')
    expect(text).not.toContain('down')
    expect(text).not.toContain('✕')
  })

  it('is a dot and never a complaint where more are alive than were expected', () => {
    // A run that has just ended still has its server for a moment, so `alive`
    // can lead `expected`. That is not news, and must not read as one.
    expect(lit({ expected: 1, alive: 2, looked: true })).toContain('● mcp')
  })

  it('gives up the word beside it before the label, which says which lamp it is', () => {
    // Swept rather than asserted at one width: which rung of the ladder a
    // width lands on is the tabs' business and moves when they do, and what
    // this is about is the order the lamp gives ground in. A bare `✕` beside
    // the talk key is a mark nobody can place — this row already has one on it
    // for a muted speaker — so the label outlives the word every time.
    const forms = new Set<string>()
    for (let width = 40; width <= 200; width++) {
      const text = lit({ expected: 2, alive: 1, looked: true }, width)
      if (!text.includes('✕')) continue
      expect(text, `at ${width} columns`).toContain('✕ mcp')
      forms.add(text.includes('1 down') ? 'with the count' : 'the label alone')
    }
    expect([...forms].sort()).toEqual(['the label alone', 'with the count'])
  })

  it('goes to the Extensions page, which is where everything about tools lives', () => {
    const width = 160
    const drawn = renderTop(
      world([]),
      frame({ width, mcp: { expected: 1, alive: 0, looked: true } }),
      width,
      COLOUR,
      NO_POINTER,
    )
    expect(
      drawn.hits.some((hit) => hit.target.kind === 'action' && hit.target.name === 'extensions'),
    ).toBe(true)
  })
})

// More projects than the row has room for.
//
// It used to be cut off at the edge of the terminal: the last tab half drawn,
// the `+` gone, the marks gone, and the talk key — the one thing on this row
// that must survive a narrow window — gone with them. Twelve projects at 120
// columns drew `checkout search infra … platfor` and nothing else at all.

const TWELVE = [
  'checkout',
  'search',
  'infra',
  'docs',
  'payments',
  'billing',
  'identity',
  'mobile',
  'analytics',
  'platform',
  'ledger',
  'webhooks',
]

describe('more projects than room', () => {
  const crowded = (at?: string): AppState => {
    const state = world([working, wantsYou, finished, held], TWELVE)
    return at === undefined ? state : selectProject(state, at)
  }
  const drawnAt = (width: number, at?: string) =>
    renderTop(crowded(at), frame({ width }), width, COLOUR, NO_POINTER)
  const row = (width: number, at?: string): string => strip(crowded(at), width)

  it('keeps the ones arranged first, and never leaves out the one you are in', () => {
    expect(tabsShown(['a', 'b', 'c', 'd'], 'a', 2)).toEqual(['a', 'b'])
    expect(tabsShown(['a', 'b', 'c', 'd'], 'd', 2)).toEqual(['a', 'd'])
    expect(tabsShown(['a', 'b', 'c', 'd'], 'd', 1)).toEqual(['d'])
    // Room for more than there are is all of them; and no room at all is still
    // the one you are standing in, because a row with no tab for where you are
    // is not a shortened row, it is a wrong one.
    expect(tabsShown(['a', 'b'], 'a', 9)).toEqual(['a', 'b'])
    expect(tabsShown(['a', 'b', 'c'], 'c', 0)).toEqual(['c'])
  })

  it('says nothing about room while there is room for every tab', () => {
    expect(strip(world([working, finished]))).not.toContain('⋯')
  })

  it('puts the ones with no room in the `⋯` rather than cutting the row', () => {
    const text = row(120)
    expect(text).toContain('⋯')
    // The `+` is still there, and so is the talk key.
    expect(text).toContain('+')
    expect(text).toContain('space')
  })

  it('says how many have no tab, and that one of them wants you', () => {
    // The whole point of a tab is that an agent wanting you where you are not
    // looking says so, and `webhooks` is the twelfth of twelve: the `⋯` carries
    // the most urgent mark of everything behind it, so putting a tab away is
    // never putting a decision away.
    const far: TaskSnapshot = { ...wantsYou, task: 'webhooks/certs', lane: 'webhooks/certs/agent' }
    const text = strip(world([working, finished, far], TWELVE), 120)
    expect(text).not.toContain('webhooks')
    expect(text).toMatch(/⋯\d+ !/)
  })

  it('keeps the tab of the project you are in, last in the row or not', () => {
    expect(row(120, 'webhooks')).toContain('webhooks')
    expect(row(80, 'webhooks')).toContain('webhooks')
    expect(row(64, 'ledger')).toContain('ledger')
  })

  it('keeps a mark on every tab it does draw, rather than a row of plain names', () => {
    // Twelve names fit at 140 where twelve names and a glyph each do not, and
    // the row takes the glyphs: a tab that says nothing is the row this file
    // was written to be rid of.
    const text = row(140, 'checkout')
    expect(text).toMatch(/checkout\s+!/)
    expect(text).toContain('⋯')
  })

  it('draws exactly the width it was given, however many there are', () => {
    for (const width of [200, 160, 140, 120, 100, 80, 64]) {
      const drawn = drawnAt(width, 'webhooks')
      for (const line of drawn.rows) expect(visibleWidth(line), `${width} columns`).toBe(width)
    }
  })

  it('carries what a hidden tab was saying into the menu beside the row', () => {
    // A project put away keeps its marks and its counts: the menu says what the
    // tab would have, which is what makes putting one away a shortening of the
    // row rather than a hole in it.
    const standings = projectStandings(world([working, wantsYou], TWELVE))
    expect(projectSays(standings.get('checkout'), 0)).toBe('! ⠋')
    // Nothing has been asked of it, so there is nothing to say — which is not
    // the same as everything in it being done.
    expect(projectSays(standings.get('ledger'), 0)).toBe('')
    expect(projectSays(undefined, 0)).toBe('')
  })

  it('offers the ones with no tab as a menu of exactly them', () => {
    // Nothing is cut from the program: every project is a tab or an item in
    // that menu, and never both.
    const drawn = drawnAt(120, 'webhooks')
    const hidden = drawn.hits.flatMap((hit) =>
      hit.target.kind === 'menu' && hit.target.subject.kind === 'projects'
        ? hit.target.subject.hidden
        : [],
    )
    const tabs = [
      ...new Set(
        drawn.hits.flatMap((hit) => (hit.target.kind === 'project' ? [hit.target.project] : [])),
      ),
    ]
    expect(hidden.length).toBeGreaterThan(0)
    expect(hidden.filter((name) => tabs.includes(name))).toEqual([])
    expect([...tabs, ...hidden].sort()).toEqual([...TWELVE].sort())
  })
})

describe('the × that closes a project', () => {
  /** Every close button the row drew, in the order it drew them. */
  const closers = (drawn: ReturnType<typeof renderTop>): { project: string; at: number }[] =>
    drawn.hits
      .filter((hit) => hit.target.kind === 'action' && hit.target.name.startsWith('close-project:'))
      .map((hit) => ({
        project: hit.target.kind === 'action' ? hit.target.name.slice('close-project:'.length) : '',
        at: hit.from,
      }))
      .sort((a, b) => a.at - b.at)

  const drawn = (state: AppState, width = 160) =>
    renderTop(state, frame({ width }), width, COLOUR, NO_POINTER)

  /** What a press on a cell would mean, which is the whole of what a click is. */
  const pressing = (state: AppState, width: number, x: number) =>
    hitAt(drawn(state, width).hits, x, 0)

  it('belongs to the tab it was drawn beside, in the order the tabs are in', () => {
    const state = world([working, wantsYou, finished])
    expect(closers(drawn(state)).map((one) => one.project)).toEqual(['checkout', 'search', 'infra'])
    // And where it was drawn is where pressing it closes that project: read off
    // the map rather than worked out a second time, which is the whole reason
    // the drawing declares its hits.
    for (const { project, at } of closers(drawn(state))) {
      expect(pressing(state, 160, at)).toEqual({
        kind: 'action',
        name: `close-project:${project}`,
      })
    }
  })

  it('goes where its tab goes when the tabs are moved', () => {
    const moved = withProjectOrder(world([working, wantsYou, finished]), [
      'infra',
      'checkout',
      'search',
    ])
    expect(closers(drawn(moved)).map((one) => one.project)).toEqual(['infra', 'checkout', 'search'])
    for (const { project, at } of closers(drawn(moved))) {
      expect(pressing(moved, 160, at)).toEqual({
        kind: 'action',
        name: `close-project:${project}`,
      })
    }
  })

  it('is never drawn for a project with no tab, at any width', () => {
    // A button for a project in the `⋯` would be a button six columns from a
    // tab it is not beside. The ladder already makes that impossible — the
    // buttons are given up before a tab is put away — and this is what says
    // so, over every width, rather than leaving it to be read off `LADDER`.
    const crowded = selectProject(world([working, wantsYou, finished, held], TWELVE), 'webhooks')
    for (const width of [300, 260, 200, 160, 140, 120, 100, 80, 64]) {
      const row = drawn(crowded, width)
      const tabbed = new Set(
        row.hits.flatMap((hit) => (hit.target.kind === 'project' ? [hit.target.project] : [])),
      )
      expect(tabbed.size, `${width} columns`).toBeGreaterThan(0)
      for (const { project } of closers(row))
        expect(tabbed.has(project), `${project} at ${width} columns`).toBe(true)
    }
  })

  it('is given up on the other tabs before a tab says less, and claims no cell once it is', () => {
    // Six columns a tab is the most expensive thing on this row, so the
    // buttons go before the marks do (`LADDER`) — on every tab but the one you
    // are in. What must not happen is a button that is no longer drawn still
    // answering for the cell it was on.
    const state = world([working, wantsYou, finished])
    expect(closers(drawn(state, 160)).length).toBe(3)
    const narrow = drawn(state, 100)
    expect(closers(narrow).map((one) => one.project)).toEqual(['checkout'])
    for (let x = 0; x < 100; x++) {
      const target = hitAt(narrow.hits, x, 0)
      if (target?.kind !== 'action' || !target.name.startsWith('close-project:')) continue
      expect(target.name).toBe('close-project:checkout')
    }
    // And the other tabs are still there to be pressed, which is what keeps
    // their menu — where closing also lives — reachable at every width.
    expect(
      narrow.hits.some((hit) => hit.target.kind === 'project' && hit.target.project === 'search'),
    ).toBe(true)
  })

  it('cuts the names of the other tabs before the one you are in gives it up', () => {
    // Five projects, one with a long name, in 120 columns: every tab on the
    // row and the close beside the one you are in, bought by cutting the names
    // of the others with `…` — never the name of the one you are in.
    const FIVE = ['tade', 'tade-web', 'vrolta', 'sentry', 'sentry-options-automator']
    for (const here of ['tade', 'sentry-options-automator']) {
      const state = selectProject(world([], FIVE), here)
      const row = drawn(state, 120)
      expect(closers(row).map((one) => one.project)).toEqual([here])
      const tabbed = new Set(
        row.hits.flatMap((hit) => (hit.target.kind === 'project' ? [hit.target.project] : [])),
      )
      expect([...tabbed].sort(), here).toEqual([...FIVE].sort())
      expect(strip(state, 120), here).toContain(` ${here} `)
    }
    expect(strip(selectProject(world([], FIVE), 'tade'), 120)).toContain('sentry-op…')
  })

  it('stays on the tab you are in however many projects are open', () => {
    // Every tab's `×` going at once is what took the close away from somebody
    // with a fifth project open in a terminal 170 columns wide. However crowded
    // the row, the project you are in — first, in the middle or last — keeps a
    // `×` beside its own tab, and pressing that cell closes that project.
    for (const here of ['checkout', 'billing', 'webhooks']) {
      const state = selectProject(world([working, wantsYou, finished, held], TWELVE), here)
      for (const width of [300, 260, 200, 177, 160, 143, 120, 100, 90, 80]) {
        const row = drawn(state, width)
        const own = closers(row).filter((one) => one.project === here)
        expect(own.length, `${here} at ${width} columns`).toBe(1)
        const at = own[0]?.at ?? -1
        expect(pressing(state, width, at), `${here} at ${width} columns`).toEqual({
          kind: 'action',
          name: `close-project:${here}`,
        })
        // Beside its own tab: the nearest tab to its left is the project it closes.
        const tab = row.hits
          .filter((hit) => hit.target.kind === 'project' && hit.from < at)
          .sort((a, b) => b.from - a.from)[0]
        expect(tab?.target, `${here} at ${width} columns`).toEqual({
          kind: 'project',
          project: here,
        })
      }
    }
  })
})

describe('the corner', () => {
  // The away view's favicon and tade-web's mark, in the window's own corner:
  // the two squares, then the name. Not a control — the brand is the one thing
  // in the row nothing happens to when it is pressed.
  it('is the two squares, then the name, with colour and without', () => {
    const state = world([])
    const corner = ` ${MARK}   T A D E  `
    expect(strip(state).startsWith(corner)).toBe(true)
    const plain = renderTop(state, frame({ skin: PLAIN }), 160, PLAIN, NO_POINTER)
    expect(plain.rows[0]?.startsWith(corner)).toBe(true)
    const painted = renderTop(state, frame(), 160, COLOUR, NO_POINTER)
    expect(painted.rows[0]).toContain(COLOUR.brand(MARK))
    for (let x = 0; x < corner.length; x++) expect(hitAt(painted.hits, x, 0)).toBeNull()
  })
})

// ctrl+k from a lane: Search from an agent and from a shell at its prompt, the
// program's own in a full-screen one — and the strip says which, from the last
// look at the lane, naming the leader where the program keeps the key.
describe('the search chip with a lane at the keyboard', () => {
  const terminal = { id: 'checkout/terminals/1', project: 'checkout', name: 'shell' }
  const inShell = showTerminal(
    withTerminals(world([working], ['checkout']), [terminal]),
    terminal.id,
  )
  const chip = (state: AppState, over: Partial<Frame>) =>
    stripTerminalSequences(renderTop(state, frame(over), 160, COLOUR, NO_POINTER).rows[0] ?? '')
  const screen = (scrolling: 'window' | 'lane' | 'nobody') => ({
    terminal: { screen: '', view: { lines: 24, cursor: { back: 0, column: 0 }, scrolling } },
  })

  it('says search at a prompt, and the leader where a full-screen program has it', () => {
    expect(searchIsTheLanes(inShell, frame(screen('window')))).toBe(false)
    expect(chip(inShell, screen('window'))).toMatch(/k\W+search/)
    for (const scrolling of ['lane', 'nobody'] as const) {
      expect(searchIsTheLanes(inShell, frame(screen(scrolling)))).toBe(true)
      expect(chip(inShell, screen(scrolling))).toContain('to Tade')
    }
    // Lit once the leader is pressed, either way: the next key is the window's.
    expect(chip({ ...inShell, leading: true }, screen('window'))).toContain('now a key')
  })

  it('says search over an agent, whatever it draws', () => {
    const atAgent = focusTask(world([working], ['checkout']), 'checkout/refunds')
    const own = {
      paneScreen: { lines: 24, cursor: { back: 0, column: 0 }, scrolling: 'nobody' as const },
    }
    expect(searchIsTheLanes(atAgent, frame(own))).toBe(false)
    expect(chip(atAgent, own)).toMatch(/k\W+search/)
  })
})
