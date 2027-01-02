import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stripTerminalSequences } from '@earendil-works/pi-tui'
import {
  answeredFrom,
  approvedFrom,
  type Config,
  ConfigSchema,
  type Document,
  type EventInput,
  LEFTOVERS_KEY,
  type SetChange,
  setsRev,
  TADE,
  type TadeEvent,
  taskDocumentsDir,
  watchPath,
} from '@tade/core'
import {
  dismissRev,
  itemRev,
  Moved,
  NotOffered,
  noFacts,
  type PlaceActed,
  type TaskIn,
  taskRev,
  type WebActing,
} from '@tade/web'
import { describe, expect, it, vi } from 'vitest'
import { blocked, task } from '../../../web/test/fixtures.ts'
import type { Frame } from '../../src/frame.ts'
import type { AskedThere } from '../../src/machine-there.ts'
import { type Machines, NO_DETAIL } from '../../src/machines.ts'
import {
  type AppState,
  inboxBoxIn,
  initialState,
  withProjects,
  withTasks,
} from '../../src/model.ts'
import { COLOUR } from '../../src/skin.ts'
import { there } from '../../src/there.ts'
import { NO_POINTER } from '../../src/ui.ts'
import {
  DECISIONS_ACTIONS,
  renderDecision,
  threadOf,
  threadTakes,
  waitingAnswers,
  wordsFor,
} from '../../src/view/decisions.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Decisions } from '../../src/wire/decisions.ts'
import type { PressedDoors } from '../../src/wire/inbox-sets.ts'
import type { ThereDoor } from '../../src/wire/server-agent.ts'
import { type ActingDeps, answer as answerAct } from '../../src/wire/web-acting.ts'

// The window's DECISIONS subject over a stand-in window: what it counts for
// this machine's tile, what it writes down as seen, what it hands to Tade, and
// which door an answer goes through. The fold itself is core's and is held by
// `core/test/waiting.test.ts`; the drawing by `test/decisions.test.ts`.

const NOW = Date.parse('2026-10-08T15:00:00.000Z')

function windowWith(
  rows = [blocked(), task()],
  events: TadeEvent[] = [],
  home = '/nowhere',
  linked: {
    machines?: Machines
    there?: ThereDoor
    /** The projects open here; every one where not said. */
    projects?: readonly string[]
    /** The whole config, for a window with several orchestrators. */
    config?: Config
    finished?: readonly string[]
    /** The tasks a gate holds (`QueueFacts.gated`). */
    gated?: readonly string[]
    looked?: boolean
    readBrief?: (one: Document) => Promise<string | null>
    /** How long an answer is held; 0, sent at once, unless a test is about the hold. */
    holdMs?: number
    /** A verb carried to a linked machine (`placeAct`), as that machine answers it. */
    actThere?: (machine: string, verb: string, body: Record<string, unknown>) => Promise<PlaceActed>
    /** The answer door refuses with this sentence. */
    answerError?: string
    /** The supervisor's pending approvals, as the window's last look has them. */
    pending?: readonly { requestId: string; task: string; tool: string; tier: string }[]
    /** What applying a press's setting changes goes through. */
    pressed?: PressedDoors
  } = {},
) {
  let state: AppState = initialState()
  const appended: EventInput[] = []
  const noted: string[] = []
  const told: string[] = []
  const spoken: { text: string; id: string }[] = []
  const asked: { call: unknown; from: unknown }[] = []
  const answered: unknown[] = []
  const steered: [string, string][] = []
  /** The steers that asked to be read now (`now`), by task. */
  const steeredNow: string[] = []
  const decided: unknown[] = []
  const wire = {
    opts: {
      home,
      ...(linked.config ? { config: linked.config } : {}),
      ...(linked.projects
        ? { config: { projects: Object.fromEntries(linked.projects.map((one) => [one, {}])) } }
        : {}),
      client: {
        log: {
          append: async (line: EventInput) => {
            if (linked.answerError !== undefined && line.type === 'question_answered')
              throw new Error(linked.answerError)
            appended.push(line)
          },
          // The journal as read back: what it held, and what was written since.
          read: async () => [
            ...events,
            ...appended.map(
              (one, at) =>
                ({
                  seq: 10_000 + at,
                  ts: new Date(NOW).toISOString(),
                  urgency: 'notable',
                  lane: null,
                  run: null,
                  task: one.task ?? null,
                  type: one.type,
                  detail: one.detail ?? {},
                }) as TadeEvent,
            ),
          ],
        },
      },
    },
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    live: {
      queueFacts: () => ({
        events,
        finished: new Map((linked.finished ?? []).map((one) => [one, {}])),
        gated: new Set(linked.gated ?? []),
      }),
      hasLooked: linked.looked ?? false,
      pending: linked.pending ?? [],
      events: [],
      refresh: async () => {},
    },
    now: () => NOW,
    openedAt: 0,
    draw: () => {},
  } as unknown as Wiring
  const acting = {
    answer: async (call: unknown, from: unknown) => {
      answered.push({ call, from })
      return { did: true, rev: 'r', said: 'allowed Bash' }
    },
    decide: async (call: unknown, from: unknown) => {
      answered.push({ call, from })
      return { did: true, rev: 'r', said: 'Handed to Tade' }
    },
  } as unknown as WebActing
  const decisions = new Decisions(wire, {
    rows: () => rows,
    acting: () => acting,
    revOf: (id) => (id === 'sentry/blocked' ? 'rev-1' : null),
    decideProposal: async (req) => {
      decided.push(req)
      return 'decided'
    },
    decideLeftovers: async (req) => {
      decided.push(req)
      return 'listed'
    },
    note: (text) => noted.push(text),
    tell: async (text) => {
      told.push(text)
    },
    say: (text, id) => spoken.push({ text, id }),
    ask: async (call, from) => {
      asked.push({ call, from })
      return { did: true, rev: 'b0', said: 'Tade is answering' }
    },
    steer: async (task, said, opts) => {
      steered.push([task, said])
      if (opts?.now === true) steeredNow.push(task)
    },
    ...(linked.machines ? { machines: () => linked.machines as Machines } : {}),
    ...(linked.there ? { there: () => linked.there ?? null } : {}),
    ...(linked.readBrief ? { readBrief: linked.readBrief } : {}),
    ...(linked.actThere ? { actThere: linked.actThere } : {}),
    ...(linked.pressed ? { pressed: () => linked.pressed as PressedDoors } : {}),
    holdMs: linked.holdMs ?? 0,
  })
  return {
    decisions,
    appended,
    noted,
    told,
    spoken,
    asked,
    answered,
    steered,
    steeredNow,
    decided,
    get state() {
      return state
    },
    set: (next: Partial<AppState>) => {
      state = { ...state, ...next }
    },
  }
}

describe('what the window holds of what waits', () => {
  it('counts for this machine’s tile what the Inbox lists', () => {
    const red = task({
      id: 'sentry/red',
      checks: { state: 'fail', failed: ['tests'], missing: [], overridden: false },
    })
    const { decisions } = windowWith([blocked(), red, task()])
    expect(decisions.waiting().map((one) => one.kind)).toEqual(['approval', 'red'])
    // Not only what asks and what failed: red checks are the Inbox's too.
    expect(decisions.count()).toBe(2)
  })

  it('keeps an approval answered from the agent pane out of the count, and puts a refusal back', () => {
    const approval = task({
      id: 'sentry/spacing',
      state: 'blocked',
      reason: { kind: 'approval', tool: 'Bash', also: 0 },
      approval: { id: 'r1', tool: 'Bash', sinceAt: NOW, command: 'npm i' },
    })
    const w = windowWith([approval])
    expect(w.decisions.count()).toBe(1)

    w.set({ answered: { 'sentry/spacing': 'r1' } })
    expect(w.decisions.count()).toBe(0)
    expect(w.decisions.waiting()).toEqual([])

    w.set({ answered: {} })
    expect(w.decisions.count()).toBe(1)
  })

  it('writes down what DECISIONS showed as seen once, and never a line a frame', () => {
    const w = windowWith()
    w.decisions.facts()
    expect(w.appended).toHaveLength(0)
    w.set({ side: 'decisions' })
    w.decisions.facts()
    w.decisions.facts()
    expect(w.appended).toHaveLength(1)
    expect(w.appended[0]).toMatchObject({
      type: 'inbox_seen',
      detail: { items: ['approval:sentry/blocked:req_914@req_914'], surface: 'window', by: 'you' },
    })
  })
})

describe('what waits on a linked machine', () => {
  const vps: Machines = {
    here: 'this Mac',
    remotes: [
      {
        name: 'vps',
        link: 'live',
        rev: 3,
        said: null,
        asOf: NOW,
        heard: true,
        projects: [
          {
            name: 'tade',
            title: null,
            more: 0,
            rev: 'p1',
            can: [],
            cannot: [],
            agents: [
              {
                id: 'tade/asking',
                name: 'asking',
                title: null,
                mark: 'needs-you',
                counts: 'needs-you',
                queued: false,
                reason: 'which branch?',
                movedAt: NOW - 60_000,
                rev: 'r1',
                parked: false,
                can: [],
                cannot: [],
              },
            ],
          },
        ],
        talk: null,
        detail: NO_DETAIL,
      },
    ],
  }

  it('is listed in the Inbox beside this machine’s, and never counted or seen as this one’s', () => {
    const w = windowWith(undefined, [], '/nowhere', { machines: vps })
    w.set({ side: 'decisions' })
    const listed = w.decisions.facts().waiting ?? []
    expect(listed.map((one) => one.key)).toEqual([
      'approval:sentry/blocked:req_914',
      'there:vps:tade/asking',
    ])
    // This machine's tile and what it writes down stay its own.
    expect(w.decisions.count()).toBe(1)
    expect(JSON.stringify(w.appended)).not.toContain('there:vps')
  })

  it('opens its agent there, stood beside, and is never handed to this Tade', () => {
    const looked: [string, boolean | undefined][] = []
    const door = {
      look: (id: string, toggle: boolean | undefined) => looked.push([id, toggle]),
    } as unknown as ThereDoor
    const w = windowWith(undefined, [], '/nowhere', { machines: vps, there: door })
    w.set({
      machine: 'lab',
      elsewhere: { machine: 'lab', project: 'other', agent: 'other/old' },
      focused: null,
    })
    w.decisions.actions()[DECISIONS_ACTIONS.open]?.('there:vps:tade/asking')
    expect(looked).toEqual([[there('vps', 'tade/asking'), false]])
    expect(w.state.machine).toBe('vps')
    expect(w.state.focused).toBeNull()
    expect(w.state.elsewhere).toEqual({
      machine: 'vps',
      project: 'tade',
      agent: 'tade/asking',
    })
    w.set({ decision: 'there:vps:tade/asking' })
    w.decisions.actions()[DECISIONS_ACTIONS.hand]?.('')
    expect(w.noted).toEqual([])
  })
})

// ipax's orchestrator put its questions in ipax's own Inbox, which the person
// never saw from the laptop: a linked server's questions are this Inbox's too.
describe('a question a linked server put', () => {
  const route = {
    id: 'q-route',
    question: 'Which model route?',
    options: ['A', 'B'],
    recommended: 0,
    project: '',
    task: null,
    since: NOW - 60_000,
  }
  const ipax = (asked: readonly AskedThere[]): Machines => ({
    here: 'laptop',
    remotes: [
      {
        name: 'ipax',
        link: 'live',
        rev: 3,
        said: null,
        asOf: NOW,
        heard: true,
        projects: [],
        talk: null,
        detail: { asked },
      },
    ],
  })

  it('is listed here, marked with its server, answered there as the person’s, and gone once settled there', async () => {
    let machines = ipax([route])
    const carried: [string, string, Record<string, unknown>][] = []
    const w = windowWith([], [], '/nowhere', {
      get machines() {
        return machines
      },
      actThere: async (machine, verb, body) => {
        carried.push([machine, verb, body])
        return { kind: 'did', outcome: { did: true, rev: 'answered', said: 'ipax: Answered: A' } }
      },
    })
    w.set({ side: 'decisions' })
    const [item] = w.decisions.facts().waiting ?? []
    expect(item).toMatchObject({
      key: 'there:ipax:asked:q-route',
      kind: 'asked',
      owner: 'person',
      says: 'Which model route?',
      options: ['A', 'B'],
    })
    expect(waitingAnswers(item!)).toEqual(['A', 'B'])
    expect(wordsFor(item!.key)).toBe('answer')
    // Never this machine's own count, nor written down as seen here.
    expect(w.decisions.count()).toBe(0)
    expect(w.decisions.countThere()).toBe(1)
    // And on Away, with the server in front of where it is from.
    expect(w.decisions.forAway([]).waiting).toEqual([
      expect.objectContaining({ key: 'there:ipax:asked:q-route', project: 'ipax', task: null }),
    ])
    // Its option, by number: carried to ipax as the away view's `question` verb.
    await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.(`0 ${item!.key}`)
    expect(w.decisions.countThere()).toBe(0)
    expect(carried).toEqual([
      [
        'ipax',
        'question',
        expect.objectContaining({
          machine: 'here',
          id: 'q-route',
          picked: 0,
          words: '',
          was: 'open',
        }),
      ],
    ])
    // Nothing of it in this machine's journal: the answer is ipax's to write down.
    expect(w.appended).toEqual([])
    // In the person's own words, from the box.
    await w.decisions.actions()[DECISIONS_ACTIONS.say]?.(`${item!.key}\nB, and keep it cheap`)
    expect(carried[1]?.[2]).toMatchObject({
      id: 'q-route',
      picked: null,
      words: 'B, and keep it cheap',
    })
    // Answered or withdrawn there, the next glance leaves it out: gone here too.
    machines = ipax([])
    expect(w.decisions.facts().waiting ?? []).toEqual([])
    expect(w.decisions.forAway([]).waiting).toEqual([])
  })

  it('is answered from a phone’s Inbox by the same verb, carried there', async () => {
    const carried: Record<string, unknown>[] = []
    const w = windowWith([], [], '/nowhere', {
      machines: ipax([route]),
      actThere: async (_machine, _verb, body) => {
        carried.push(body)
        return { kind: 'did', outcome: { did: true, rev: 'answered', said: 'ipax: Answered: B' } }
      },
    })
    const done = await w.decisions.answerAsked(
      { was: 'open', id: 'there:ipax:q-route', picked: 1, words: '' },
      'device d1',
    )
    expect(done).toMatchObject({ did: true, said: 'ipax: Answered: B' })
    expect(carried).toEqual([expect.objectContaining({ id: 'q-route', picked: 1 })])
  })

  it('draws what an option changes there, and answers it at that machine’s revision of it', async () => {
    const off = {
      path: 'mcp.servers.linear.enabled',
      says: 'MCP server linear: on → off',
      reach: '',
    }
    const sets = [
      { was: 'open:0a1b2c3d', changes: [off] },
      { was: 'open', changes: [] },
    ]
    const carried: Record<string, unknown>[] = []
    const w = windowWith([], [], '/nowhere', {
      machines: ipax([{ ...route, sets }]),
      actThere: async (_machine, _verb, body) => {
        carried.push(body)
        return { kind: 'did', outcome: { did: true, rev: 'answered', said: 'ipax: Answered: A' } }
      },
    })
    w.set({ side: 'decisions' })
    const [item] = w.decisions.facts().waiting ?? []
    const card = renderDecision(
      { now: NOW, waiting: [item!] } as unknown as Frame,
      item!,
      100,
      30,
      COLOUR,
      NO_POINTER,
    )
    expect(card.rows.map((row) => stripTerminalSequences(row)).join('\n')).toContain(
      'sets MCP server linear: on → off',
    )
    // Its first option changes something there: sent at what the card drew, never `open`.
    await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.(`0 ${item!.key}`)
    // Its second changes nothing, and is answered at `open` as before.
    await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.(`1 ${item!.key}`)
    expect(carried).toEqual([
      expect.objectContaining({ id: 'q-route', picked: 0, was: 'open:0a1b2c3d' }),
      expect.objectContaining({ id: 'q-route', picked: 1, was: 'open' }),
    ])
  })

  it('says why, where the server would not take the answer', async () => {
    const w = windowWith([], [], '/nowhere', {
      machines: ipax([route]),
      actThere: async () => ({ kind: 'not', said: 'ipax: that question was withdrawn: moot' }),
    })
    await expect(
      w.decisions.answerAsked(
        { was: 'open', id: 'there:ipax:q-route', picked: 0, words: '' },
        'you',
      ),
    ).rejects.toThrow('withdrawn')
  })
})

describe('answering', () => {
  it('allows an approval through the away view’s own act, as the keyboard', async () => {
    const w = windowWith()
    const [item] = w.decisions.waiting()
    await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.(`0 ${item?.key}`)
    expect(w.answered).toEqual([
      {
        call: { task: 'sentry/blocked', was: 'rev-1', approval: 'req_914', allow: true },
        from: { how: 'local' },
      },
    ])
  })

  it('offers Always allow where the machine keeps the rule, shows what it sets, and writes it only when pressed', async () => {
    const policy = ConfigSchema.parse({ approvals: { mode: 'policy', auto_allow: ['read'] } })
    const settings: Record<string, string> = { 'approvals.auto_allow': 'read' }
    const writes: { path: string; value: string; by: string }[] = []
    const pressed: PressedDoors = {
      reaches: () => ({}),
      valueOf: (path) => settings[path],
      write: async (path, value, by) => {
        writes.push({ path, value, by })
        settings[path] = value
        return 'Saved.'
      },
      watching: () => false,
      turnWatch: async () => '',
    }
    const pending = [{ requestId: 'req_914', task: 'sentry/blocked', tool: 'Bash', tier: 'soft' }]
    const w = windowWith(undefined, [], '/nowhere', { config: policy, pending, pressed })
    const [item] = w.decisions.waiting()
    expect(waitingAnswers(item!)).toEqual(['Allow', 'Deny', 'Always allow Bash'])
    // The card says the exact change under the press.
    const card = renderDecision(
      { now: NOW, waiting: [item!] } as unknown as Frame,
      item!,
      100,
      40,
      COLOUR,
      NO_POINTER,
    )
    expect(card.rows.map((row) => stripTerminalSequences(row)).join('\n')).toContain(
      'sets Tools that never ask: read → read Bash',
    )
    // Drawn is not pressed: nothing is written until it is.
    expect(writes).toEqual([])
    await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.(`2 ${item?.key}`)
    expect(writes).toEqual([{ path: 'approvals.auto_allow', value: 'read Bash', by: 'you' }])
    // And this one call is allowed too, through the same act as Allow.
    expect(w.answered).toEqual([
      {
        call: { task: 'sentry/blocked', was: 'rev-1', approval: 'req_914', allow: true },
        from: { how: 'local' },
      },
    ])
  })

  it('offers no Always allow under bypass, or on a hard approval, where no rule would hold', () => {
    const pending = [{ requestId: 'req_914', task: 'sentry/blocked', tool: 'Bash', tier: 'hard' }]
    const policy = ConfigSchema.parse({ approvals: { mode: 'policy' } })
    const hard = windowWith(undefined, [], '/nowhere', { config: policy, pending })
    expect(waitingAnswers(hard.decisions.waiting()[0]!)).toEqual(['Allow', 'Deny'])
    const soft = [{ ...pending[0]!, tier: 'soft' }]
    const bypass = windowWith(undefined, [], '/nowhere', {
      config: ConfigSchema.parse({}),
      pending: soft,
    })
    expect(waitingAnswers(bypass.decisions.waiting()[0]!)).toEqual(['Allow', 'Deny'])
  })

  it('takes Always allow from a device only at the change it drew, writing it before the call is allowed', async () => {
    const policy = ConfigSchema.parse({ approvals: { mode: 'policy' } })
    const settings: Record<string, string> = { 'approvals.auto_allow': '' }
    const order: string[] = []
    const pressed: PressedDoors = {
      reaches: () => ({}),
      valueOf: (path) => settings[path],
      write: async (path, value, by) => {
        order.push(`write ${path}=${value} by ${by}`)
        settings[path] = value
        return 'Saved.'
      },
      watching: () => false,
      turnWatch: async () => '',
    }
    const pending = [{ requestId: 'req_914', task: 'sentry/blocked', tool: 'Bash', tier: 'soft' }]
    const w = windowWith(undefined, [], '/nowhere', { config: policy, pending, pressed })
    const facts = { ...noFacts(), approval: true }
    const deps = {
      seen: () => facts,
      tade: {
        pendingApprovals: () => [{ run: 'r1', requestId: 'req_914', tool: 'Bash' }],
        decideApproval: async (_run: string, _id: string, how: { allow: boolean }) =>
          void order.push(`allow ${how.allow}`),
      },
      always: (call: { task: string; approval: string; was: string }, by: string) =>
        w.decisions.alwaysAs(call, by),
    } as unknown as ActingDeps
    const from = { how: 'remote', device: '0123456789abcdef' } as const
    const call = { task: 'sentry/blocked', was: taskRev(facts), approval: 'req_914', allow: true }
    // A screen that drew some other change: refused, nothing written and nothing allowed.
    await expect(answerAct(deps, { ...call, keep: 'open:00000000' }, from)).rejects.toThrow(
      NotOffered,
    )
    expect(order).toEqual([])
    const drawn = w.decisions.waiting()[0]?.always
    const done = await answerAct(deps, { ...call, keep: setsRev([drawn!.change]) }, from)
    expect(order).toEqual([
      'write approvals.auto_allow=Bash by device 0123456789abcdef',
      'allow true',
    ])
    expect(done.said).toContain('allowed Bash')
  })

  it('puts what comes after the one answered in front, so answering steps through the list', async () => {
    const red = task({
      id: 'sentry/red',
      checks: { state: 'fail', failed: ['tests'], missing: [], overridden: false },
    })
    const w = windowWith([blocked(), red])
    const [first, second] = w.decisions.waiting()
    w.set({ side: 'decisions', decision: first?.key ?? null })
    await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.(`0 ${first?.key}`)
    expect(w.state.decision).toBe(second?.key)
  })

  it('puts the keyboard in the answer box on a click there, before any key is typed', () => {
    const w = windowWith([blocked()])
    const [first] = w.decisions.waiting()
    w.set({ side: 'decisions', decision: first?.key ?? null, inboxMode: 'keys', dictation: 'half' })
    expect(inboxBoxIn(w.state)).toBeNull()
    w.decisions.actions()[DECISIONS_ACTIONS.box]?.('')
    expect(w.state.inboxMode).toBe('box')
    expect(w.state.dictation).toBeNull()
    expect(inboxBoxIn(w.state)).toBe(first?.key)
    // Another machine's card has no box here: a press there leaves it in key mode.
    w.set({ decision: 'there:vps:tade/asking', inboxMode: 'keys' })
    w.decisions.actions()[DECISIONS_ACTIONS.box]?.('')
    expect(w.state.inboxMode).toBe('keys')
  })

  it('dismisses a failed one, from the card or a device, and only as it was drawn', async () => {
    const failed = (over: Partial<TaskIn> = {}) =>
      task({
        id: 'sentry/gone',
        state: 'failed',
        mark: 'failed',
        reason: { kind: 'clause', said: 'agent exited without committing' },
        since: NOW - 60_000,
        ...over,
      })
    const w = windowWith([failed()])
    const [item] = w.decisions.waiting()
    expect(waitingAnswers(item!)).toEqual(['Dismiss'])
    await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.(`0 ${item?.key}`)
    expect(w.appended).toEqual([
      {
        type: 'inbox_dismissed',
        task: 'sentry/gone',
        detail: { key: 'stuck:sentry/gone', rev: item?.rev, surface: 'window', by: 'you' },
      },
    ])

    const phone = windowWith([failed()])
    const call = { item: 'stuck:sentry/gone', was: dismissRev(item!) }
    await expect(phone.decisions.dismissAs({ ...call, was: 'i0' }, 'device p')).rejects.toThrow(
      'changed since',
    )
    expect((await phone.decisions.dismissAs(call, 'device p')).did).toBe(true)
    expect(phone.appended).toHaveLength(1)

    // Its line read back: the item is gone, and there is nothing left to dismiss.
    const line = {
      ...(w.appended[0] as object),
      seq: 1,
      ts: new Date(NOW).toISOString(),
    } as unknown as TadeEvent
    const after = windowWith([failed()], [line])
    expect(after.decisions.waiting()).toEqual([])
    await expect(after.decisions.dismissAs(call, 'device p')).rejects.toThrow('not waiting')
  })

  it('dismisses a blocked one, and lets Tade put away only what it was handed', async () => {
    const stopped = task({
      id: 'sentry/files',
      state: 'blocked',
      reason: { kind: 'clause', said: 'turn ended with 64 uncommitted files' },
      since: NOW - 60_000,
    })
    const key = 'blocked:sentry/files'
    const w = windowWith([stopped])
    const [item] = w.decisions.waiting()
    expect(item?.key).toBe(key)
    expect(waitingAnswers(item!)).toEqual(['Dismiss'])
    expect(
      (await w.decisions.dismissAs({ item: key, was: dismissRev(item!) }, 'device p')).did,
    ).toBe(true)

    const theirs = windowWith([stopped])
    await expect(theirs.decisions.dismissHanded('sentry/files', 'done', TADE)).rejects.toThrow(
      'with the person',
    )
    expect(theirs.appended).toEqual([])

    const handed = {
      seq: 1,
      ts: new Date(NOW - 30_000).toISOString(),
      type: 'inbox_handed',
      urgency: 'notable',
      task: null,
      lane: null,
      run: null,
      detail: { keys: [key], said: 'settle it' },
    } as unknown as TadeEvent
    const given = windowWith([stopped], [handed])
    await given.decisions.dismissHanded('sentry/files', 'they said to leave it', TADE)
    expect(given.appended).toEqual([
      {
        type: 'inbox_dismissed',
        task: 'sentry/files',
        detail: {
          key,
          rev: 'turn ended with 64 uncommitted files',
          surface: 'orchestrator',
          by: 'orchestrator',
          why: 'they said to leave it',
        },
      },
    ])
    const line = { ...(given.appended[0] as object), seq: 2, ts: new Date(NOW).toISOString() }
    const after = windowWith([stopped], [handed, line as unknown as TadeEvent])
    expect(after.decisions.waiting()).toEqual([])
  })

  it('refuses to dismiss what waits for an answer', async () => {
    const w = windowWith([blocked()])
    const [item] = w.decisions.waiting()
    await expect(
      w.decisions.dismissAs({ item: item!.key, was: dismissRev(item!) }, 'device p'),
    ).rejects.toThrow('waits for an answer')
    expect(w.appended).toEqual([])
  })

  it('leaves one for later: its choices up, then written down, the next in front, nothing answered', async () => {
    const red = task({
      id: 'sentry/red',
      checks: { state: 'fail', failed: ['tests'], missing: [], overridden: false },
    })
    const w = windowWith([blocked(), red])
    const [first, second] = w.decisions.waiting()
    w.set({ side: 'decisions', decision: first?.key ?? null })
    // Later first puts its choices up, and pressed again puts them away.
    w.decisions.actions()[DECISIONS_ACTIONS.later]?.('')
    expect(w.state.inboxMode).toBe('later')
    expect(w.state.decision).toBe(first?.key)
    await w.decisions.actions()[DECISIONS_ACTIONS.laterFor]?.(`1 ${first?.key}`)
    expect(w.appended).toEqual([
      {
        type: 'inbox_later',
        task: 'sentry/blocked',
        detail: {
          key: first?.key,
          rev: first?.rev,
          until: NOW + 60 * 60_000,
          surface: 'window',
          by: 'you',
        },
      },
    ])
    expect(w.state).toMatchObject({ decision: second?.key, inboxMode: 'keys' })
    expect(w.answered).toEqual([])
  })

  it('answers a question put with tade_ask, writes who, and tells the orchestrator that asked', async () => {
    const asked: TadeEvent = {
      seq: 1,
      ts: new Date(NOW - 60_000).toISOString(),
      type: 'question_asked',
      urgency: 'blocking',
      task: null,
      lane: null,
      run: null,
      detail: {
        id: 'q1',
        question: 'A or B?',
        options: ['A', 'B'],
        to: 'person',
        by: 'orchestrator',
      },
    }
    const w = windowWith([], [asked])
    await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.('1 asked:q1')
    expect(w.appended).toEqual([
      expect.objectContaining({
        type: 'question_answered',
        detail: { id: 'q1', answer: 'B', picked: 1, by: 'you' },
      }),
    ])
    expect(w.told).toEqual(['The person answered "A or B?" from the Inbox: B.'])
  })

  it('says on the page which orchestrator asked, and on its answer after', async () => {
    const asked = line(1, 'question_asked', {
      id: 'q1',
      question: 'A or B?',
      options: ['A', 'B'],
      to: 'person',
      by: 'orchestrator',
      with: 'gale',
    })
    const own = line(2, 'question_asked', {
      id: 'q2',
      question: 'C or D?',
      options: ['C', 'D'],
      to: 'person',
      by: 'orchestrator',
    })
    const config = ConfigSchema.parse({
      groups: { gale: { title: 'Gale', company: true } },
      orchestrator: { per_company: true },
    })
    const w = windowWith([], [asked, own], '/nowhere', { config })
    const waiting = w.decisions.forAway([]).waiting
    expect(waiting.map((one) => [one.key, one.from])).toEqual(
      expect.arrayContaining([
        ['asked:q1', 'Gale'],
        ['asked:q2', undefined],
      ]),
    )
    // The answer says whose it was, or the orchestrator that asked never reads it.
    await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.('1 asked:q1')
    expect(w.appended[0]?.detail).toMatchObject({ id: 'q1', answer: 'B', with: 'gale' })
    const answered = line(3, 'question_answered', { id: 'q1', answer: 'B', picked: 1, by: 'you' })
    const after = windowWith([], [asked, answered], '/nowhere', { config })
    expect(after.decisions.forAway([]).answered[0]).toMatchObject({ answer: 'B', from: 'Gale' })
  })

  it('answers a Tade Server surface proposal silently, for the server to read', async () => {
    const id = 'surface-proposal:0123456789abcdef01234567'
    const asked = line(1, 'question_asked', {
      id,
      question: 'Is this Slack account you?',
      options: ['Yes, it’s me', 'Not me'],
      to: 'person',
      by: 'tade',
      proposal: 'p1',
    })
    const w = windowWith([], [asked])
    await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.(`0 asked:${id}`)
    expect(w.appended).toEqual([
      expect.objectContaining({
        type: 'question_answered',
        detail: { id, answer: 'Yes, it’s me', picked: 0, by: 'you' },
      }),
    ])
    // The server's surface layer reads the answer and links the account; nobody here acts again.
    expect(w.told).toEqual([])
    expect(w.steered).toEqual([])
    expect(w.noted).toEqual([])
  })

  it('answers an agent’s question in the person’s own words from the card’s box, and tells its agent', async () => {
    const asked = line(1, 'question_asked', {
      id: 'q2',
      question: 'Which spacing?',
      options: ['one row', 'two rows'],
      to: 'orchestrator',
      by: 'agent',
    })
    asked.task = 'sentry/spacing'
    const passed = line(2, 'question_asked', { id: 'q2', to: 'person', by: 'orchestrator' })
    passed.task = 'sentry/spacing'
    const w = windowWith([], [asked, passed])
    const [item] = w.decisions.waiting()
    expect(item).toMatchObject({ key: 'asked:q2', asked: 'q2', owner: 'person' })
    // Its options are the answers; the box under them is not one of them.
    expect(waitingAnswers(item!)).toEqual(['one row', 'two rows'])
    expect(wordsFor('asked:q2')).toBe('answer')
    w.set({ side: 'decisions', decision: 'asked:q2', inboxWords: { 'asked:q2': 'neither\nquite' } })
    await w.decisions.actions()[DECISIONS_ACTIONS.say]?.('asked:q2\n  neither\nquite  ')
    expect(w.appended).toEqual([
      expect.objectContaining({
        type: 'question_answered',
        task: 'sentry/spacing',
        detail: { id: 'q2', answer: 'neither\nquite', picked: null, by: 'you' },
      }),
    ])
    expect(w.steered).toEqual([
      ['sentry/spacing', 'The person answered "Which spacing?" from the Inbox: neither\nquite.'],
    ])
    // Sent with enter, it is read at its turn's next boundary.
    expect(w.steeredNow).toEqual([])
    // Answered: the box is emptied, nothing modal was ever opened, and with
    // nothing after it no card holds the keys.
    expect(w.state.inboxWords).toEqual({})
    expect(w.state.panel).toBeNull()
    expect(w.state.decision).toBeNull()
  })

  it('tells its agent the answer to read now when the box is sent with ctrl+enter or ctrl+s', async () => {
    const asked = line(1, 'question_asked', {
      id: 'q3',
      question: 'Which spacing?',
      options: ['one row'],
      to: 'person',
      by: 'agent',
    })
    asked.task = 'sentry/spacing'
    const w = windowWith([], [asked])
    w.set({ side: 'decisions', decision: 'asked:q3', inboxWords: { 'asked:q3': 'two' } })
    await w.decisions.actions()[DECISIONS_ACTIONS.sayNow]?.('asked:q3\ntwo')
    expect(w.steered).toEqual([
      ['sentry/spacing', 'The person answered "Which spacing?" from the Inbox: two.'],
    ])
    expect(w.steeredNow).toEqual(['sentry/spacing'])
  })

  it('sends nothing for an empty box', async () => {
    const asked = line(1, 'question_asked', { id: 'q3', question: 'Go?', to: 'person' })
    const w = windowWith([], [asked])
    await w.decisions.actions()[DECISIONS_ACTIONS.say]?.('asked:q3\n   ')
    expect(w.appended).toEqual([])
  })

  it('takes a digit at an empty box as the answer it numbers, and types any other', async () => {
    const asked = line(1, 'question_asked', {
      id: 'q4',
      question: 'Which?',
      options: ['A', 'B'],
      to: 'person',
    })
    const w = windowWith([], [asked])
    await w.decisions.actions()[DECISIONS_ACTIONS.digit]?.('3 asked:q4')
    expect(w.appended).toEqual([])
    expect(w.state.inboxWords).toEqual({ 'asked:q4': '3' })
    w.set({ inboxWords: {} })
    await w.decisions.actions()[DECISIONS_ACTIONS.digit]?.('2 asked:q4')
    expect(w.appended).toEqual([
      expect.objectContaining({ detail: { id: 'q4', answer: 'B', picked: 1, by: 'you' } }),
    ])
  })

  it('hands anything else to Tade with the box’s words, and empties the box', async () => {
    const w = windowWith()
    const [item] = w.decisions.waiting()
    expect(wordsFor(item!.key)).toBe('hand')
    w.set({ inboxWords: { [item!.key]: 'deny it, then ask why' } })
    await w.decisions.actions()[DECISIONS_ACTIONS.say]?.(`${item!.key}\ndeny it, then ask why`)
    expect(w.noted).toHaveLength(1)
    expect(w.noted[0]).toContain('[approval:sentry/blocked:req_914]')
    expect(w.answered).toEqual([])
    expect(w.state.inboxWords).toEqual({})
  })

  it('puts the first that waits in front when the one in front is answered elsewhere', () => {
    const w = windowWith()
    const [item] = w.decisions.waiting()
    w.set({ side: 'decisions', decision: 'asked:gone' })
    w.decisions.attend(true, 'full')
    expect(w.state.decision).toBe(item!.key)
  })

  it('hands what is ticked to Tade as news in its own words, and unticks it', () => {
    const w = windowWith()
    const [item] = w.decisions.waiting()
    w.set({ ticked: [item!.key] })
    w.decisions.actions()[DECISIONS_ACTIONS.hand]?.('')
    expect(w.noted).toHaveLength(1)
    expect(w.noted[0]).toContain('[approval:sentry/blocked:req_914]')
    expect(w.state.ticked).toEqual([])
  })
})

/** A journal line, as the whole-journal fold reads it. */
function line(
  seq: number,
  type: string,
  detail: Record<string, unknown>,
  task: string | null = null,
): TadeEvent {
  return {
    seq,
    ts: new Date(NOW - 60_000 + seq).toISOString(),
    type,
    urgency: 'blocking',
    task,
    lane: null,
    run: null,
    detail,
  } as TadeEvent
}

const DEVICE = 'device 00112233445566aa'

describe('answering a document', () => {
  const ready: TadeEvent = {
    seq: 1,
    ts: new Date(NOW - 60_000).toISOString(),
    type: 'document_ready',
    urgency: 'blocking',
    task: 'sentry/plan',
    lane: null,
    run: null,
    detail: { produces: '/nowhere/plan.md', asked: 'Which way?' },
  }
  const docOf = (w: ReturnType<typeof windowWith>) =>
    w.decisions.waiting().find((one) => one.kind === 'document')!

  it('offers Accept and Reject, and takes their own words from the card’s box', async () => {
    const w = windowWith([], [ready])
    const doc = docOf(w)
    expect(waitingAnswers(doc)).toEqual(['Accept', 'Reject'])
    expect(wordsFor(doc.key)).toBe('answer')
    await w.decisions.actions()[DECISIONS_ACTIONS.say]?.(`${doc.key}\n  go with B  `)
    expect(w.answered).toEqual([
      {
        call: expect.objectContaining({
          task: 'sentry/plan',
          decision: 'answer',
          said: 'go with B',
        }),
        from: { how: 'local' },
      },
    ])
    expect(w.state.panel).toBeNull()
  })

  it('sends nothing for an empty box', async () => {
    const w = windowWith([], [ready])
    await w.decisions.actions()[DECISIONS_ACTIONS.say]?.(`${docOf(w).key}\n   `)
    expect(w.answered).toEqual([])
  })

  it('approves it with Accept', async () => {
    const w = windowWith([], [ready])
    const doc = docOf(w)
    await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.(`0 ${doc.key}`)
    expect(w.answered).toEqual([
      { call: expect.objectContaining({ decision: 'approve', said: '' }), from: { how: 'local' } },
    ])
  })

  it('closes it with nothing to do with Reject', async () => {
    const w = windowWith([], [ready])
    const doc = docOf(w)
    await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.(`1 ${doc.key}`)
    expect(w.answered).toEqual([
      { call: expect.objectContaining({ decision: 'nothing', said: '' }), from: { how: 'local' } },
    ])
  })

  it('carries the handoff summary to Away on the first fold, without waiting on a file read', () => {
    const summary = 'Two fixes are possible.\nChoose B.\nDecide whether to retain token-123456.'
    const w = windowWith(
      [],
      [{ ...ready, detail: { ...ready.detail, documentSummary: summary } }],
      '/nowhere',
      { readBrief: async () => null },
    )
    expect(docOf(w).brief).toContain(summary)
    const brief = w.decisions.forAway(['token-123456']).waiting[0]?.brief
    expect(brief).toContain('Executive summary\nTwo fixes are possible.\nChoose B.')
    expect(brief).not.toContain('token-123456')
  })

  it('cleans each word once for the away view, and again only for other keys', () => {
    const summary = 'Two fixes are possible.\nChoose token-123456.'
    const w = windowWith(
      [],
      [{ ...ready, detail: { ...ready.detail, documentSummary: summary } }],
      '/nowhere',
      { readBrief: async () => null },
    )
    // `cleanText` walks the keys once for each text it reads, and nothing else here does.
    let cleaned = 0
    const keys = (...known: string[]) =>
      Object.assign(known, {
        [Symbol.iterator]: () => {
          cleaned++
          return Array.prototype.values.call(known)
        },
      })
    const first = w.decisions.forAway(keys('token-123456'))
    expect(cleaned).toBeGreaterThan(0)
    const once = cleaned
    for (let i = 0; i < 10; i++) expect(w.decisions.forAway(keys('token-123456'))).toEqual(first)
    expect(cleaned).toBe(once)
    const other = w.decisions.forAway(keys('Choose', 'possible'))
    expect(cleaned).toBeGreaterThan(once)
    expect(other.waiting[0]?.brief).toContain('token-123456')
  })

  it('reads the opening summary of a finished document that was not handed over', async () => {
    const summary =
      'The audit found stale entries.\nRecommend a nightly rebuild.\nApprove the rebuild or leave it alone.'
    const done: TadeEvent = {
      ...ready,
      type: 'task_done',
      detail: { produces: ready.detail.produces },
    }
    const w = windowWith([], [done], '/nowhere', {
      readBrief: async () => `# Audit\n\n## Summary\n${summary}\n\n## Findings\nDetails.`,
    })
    await vi.waitFor(() => expect(docOf(w).brief).toContain(summary))
    expect(w.decisions.forAway([]).waiting[0]?.brief).toContain(summary)
  })

  it('reads the first paragraph of a legacy document and labels the excerpt in Away', async () => {
    const w = windowWith([], [ready], '/nowhere', {
      readBrief: async () => '# Plan\n\nTwo fixes are possible.',
    })
    const excerpt = 'Executive summary missing — document excerpt: Two fixes are possible.'
    await vi.waitFor(() => expect(docOf(w).brief).toContain(excerpt))
    expect(w.decisions.forAway([]).waiting[0]?.brief).toContain(excerpt)
  })

  it('says when the brief read fails and keeps the metadata fallback', async () => {
    const w = windowWith([], [ready], '/nowhere', {
      readBrief: async () => {
        throw new Error('disk gone')
      },
    })
    docOf(w)
    await vi.waitFor(() =>
      expect(w.state.notice).toContain('Could not read the brief for sentry/plan: disk gone'),
    )
    expect(docOf(w).brief).toContain(
      'Executive summary missing — read the document before deciding.',
    )
  })

  it('reads a long document backlog four at a time', async () => {
    const events = Array.from({ length: 6 }, (_, n) =>
      line(n + 1, 'document_ready', { produces: `/nowhere/plan-${n}.md` }, `sentry/plan-${n}`),
    )
    let active = 0
    let most = 0
    let calls = 0
    const w = windowWith([], events, '/nowhere', {
      readBrief: async () => {
        calls += 1
        active += 1
        most = Math.max(most, active)
        await Promise.resolve()
        active -= 1
        return 'text'
      },
    })
    const documents = () => w.decisions.waiting().filter((one) => one.kind === 'document')
    expect(documents()).toHaveLength(6)
    await vi.waitFor(() =>
      expect(
        documents().every((one) =>
          one.brief?.includes('Executive summary missing — document excerpt: text'),
        ),
      ).toBe(true),
    )
    expect(calls).toBe(6)
    expect(most).toBeLessThanOrEqual(4)
  })
})

describe('a document and the question about it', () => {
  const PATH = '/nowhere/projects/unsampled/documents/cheaper/options.md'
  const ready: TadeEvent = {
    seq: 1,
    ts: new Date(NOW - 120_000).toISOString(),
    type: 'document_ready',
    urgency: 'blocking',
    task: 'unsampled/cheaper',
    lane: null,
    run: null,
    detail: { produces: PATH, asked: '(a), (b) or both?', waits: true },
  }
  const ask = line(2, 'question_asked', {
    id: 'q7',
    question: 'After those, what should be built next?',
    options: ['Both', 'Neither'],
    recommended: 0,
    to: 'person',
    by: 'orchestrator',
    about: 'doc:unsampled/cheaper',
  })
  const triaged = (w: ReturnType<typeof windowWith>) =>
    w.appended.filter((one) => one.type === 'document_triaged')

  it('is one item, which picking an option answers and decides, in the person’s words', async () => {
    const w = windowWith([], [ready, ask])
    const items = w.decisions.waiting()
    expect(items).toHaveLength(1)
    const item = items[0]!
    expect(item).toMatchObject({ kind: 'document', group: 'asks', asked: 'q7' })
    // The question's options, and nothing a document alone would offer.
    expect(waitingAnswers(item)).toEqual(['Both', 'Neither'])
    await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.(`0 ${item.key}`)
    expect(w.appended.map((one) => one.type)).toEqual(['document_triaged', 'question_answered'])
    expect(triaged(w)[0]).toMatchObject({
      task: 'unsampled/cheaper',
      detail: { path: PATH, by: 'person', decided: 'Both', said: 'Both', via: 'answer' },
    })
    expect(w.appended[1]).toMatchObject({ detail: { id: 'q7', answer: 'Both', picked: 0 } })
    // The orchestrator asked: told now, that the document is decided and recorded.
    expect(w.told).toHaveLength(1)
    expect(w.told[0]).toContain('from the Inbox: Both.')
    expect(w.told[0]).toContain('do not record it with tade_document_triage again')
    // Nothing went through the document's own door: one decision, written once.
    expect(w.answered).toEqual([])
  })

  it('says once that the look for the one its words name failed, and looks again', async () => {
    const home = await mkdtemp(join(tmpdir(), 'tade-named-'))
    const folder = taskDocumentsDir(home, 'unsampled/cheaper')
    await mkdir(join(folder, '..'), { recursive: true })
    // A folder that links to itself can be looked at by nobody: a failure, and not "nothing there".
    await symlink(folder, folder)
    const path = join(folder, 'options.md')
    const events = [
      line(
        1,
        'question_asked',
        { id: 'q1', question: `Read ${path}?`, to: 'person' },
        'unsampled/cheaper',
      ),
    ]
    const w = windowWith([], events, home)
    const again = () => {
      events.push(line(events.length + 1, 'warning', { message: 'something else' }))
      return w.decisions.waiting()
    }
    expect(w.decisions.waiting()[0]?.kind).toBe('asked')
    await vi.waitFor(() => expect(JSON.stringify(w.state.notice)).toContain('Could not look for'))
    w.set({ notice: null })
    again()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(w.state.notice).toBeNull()

    await rm(folder)
    await mkdir(folder)
    await writeFile(path, '# Options\n')
    await vi.waitFor(() => expect(JSON.stringify(again())).toContain('options.md"'))
    expect(w.state.notice).toBeNull()
  })

  it('approves the document when the option pressed approves it, so work waiting on that starts', async () => {
    // "If I approve a thing in inbox you are to accept it" (2026-12-25).
    const vein = line(2, 'question_asked', {
      id: 'q9',
      question: 'Approve it and start the first milestone?',
      options: ['Approve and start E1', "Approve, but don't start yet", 'Change something first'],
      recommended: 0,
      to: 'person',
      by: 'orchestrator',
      about: 'doc:unsampled/cheaper',
    })
    const w = windowWith([], [ready, vein])
    const item = w.decisions.waiting()[0]!
    await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.(`0 ${item.key}`)
    expect(triaged(w)[0]?.detail).toMatchObject({
      by: 'person',
      approved: true,
      said: 'Approve and start E1',
      via: 'answer',
    })
    const journal = [
      ready,
      vein,
      ...w.appended.map(
        (one, at) =>
          ({ ...ready, seq: 100 + at, ts: new Date(NOW).toISOString(), ...one }) as TadeEvent,
      ),
    ]
    expect(approvedFrom(journal).get('unsampled/cheaper')?.approved).toBe(true)
    expect(w.told[0]).toContain('That approves the document')
    expect(w.told[0]).toContain('starts on it')

    // An option that holds it back decides it, and approves nothing.
    const held = windowWith([], [ready, vein])
    await held.decisions
      .actions()
      [DECISIONS_ACTIONS.pick]?.(`1 ${held.decisions.waiting()[0]!.key}`)
    expect(triaged(held)[0]?.detail).not.toHaveProperty('approved')
    expect(held.told[0]).toContain('their Inbox answer counts as their words')
  })

  it('answering moves the machine, project and agent together, behind the next card', async () => {
    const w = windowWith([], [ready, ask])
    w.set(
      withTasks(withProjects(initialState(), ['sentry', 'unsampled']), [
        { task: 'sentry/other', state: 'working' },
        { task: 'unsampled/cheaper', state: 'blocked' },
      ]),
    )
    w.set({ side: 'decisions' })
    const item = w.decisions.waiting()[0]!
    await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.(`0 ${item.key}`)
    expect(w.state.machine).toBeNull()
    expect(w.state.project).toBe('unsampled')
    expect(w.state.focused).toBe('unsampled/cheaper')
    expect(w.state.side).toBe('decisions')
  })

  it('is decided by an answer in their own words, too', async () => {
    const w = windowWith([], [ready, ask])
    const item = w.decisions.waiting()[0]!
    await w.decisions.actions()[DECISIONS_ACTIONS.say]?.(`${item.key}\n  (a) first, then (b)  `)
    expect(triaged(w)[0]?.detail).toMatchObject({ decided: '(a) first, then (b)', via: 'answer' })
    expect(w.appended[1]).toMatchObject({
      type: 'question_answered',
      detail: { id: 'q7', answer: '(a) first, then (b)', picked: null },
    })
  })

  it('tells the agent that asked, and the orchestrator that it is decided', async () => {
    const asked = line(
      2,
      'question_asked',
      {
        id: 'q8',
        question: 'A or B?',
        options: ['A', 'B'],
        to: 'person',
        by: 'agent',
      },
      'unsampled/cheaper',
    )
    const w = windowWith([], [ready, asked])
    const item = w.decisions.waiting()[0]!
    expect(item.kind).toBe('document')
    await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.(`1 ${item.key}`)
    expect(triaged(w)).toHaveLength(1)
    expect(w.steered).toEqual([
      ['unsampled/cheaper', 'The person answered "A or B?" from the Inbox: B.'],
    ])
    expect(w.noted[0]).toContain('That decides the document')
  })

  it('opens the line to Tade, with the item and its whole selection, when it is handed over', () => {
    const w = windowWith([], [ready, ask])
    w.set(
      withTasks(withProjects(initialState(), ['sentry', 'unsampled']), [
        { task: 'sentry/other', state: 'working' },
        { task: 'unsampled/cheaper', state: 'blocked' },
      ]),
    )
    const item = w.decisions.waiting()[0]!
    w.set({
      side: 'decisions',
      decision: item.key,
      panel: null,
      machine: 'lab',
      elsewhere: { machine: 'lab', project: 'other', agent: 'other/old' },
      focused: null,
    })
    w.decisions.actions()[DECISIONS_ACTIONS.hand]?.('')
    expect(w.noted[0]).toContain(`[${item.key}]`)
    expect(w.state.dictation).not.toBeNull()
    expect(w.state.bottomMode).not.toBe('min')
    expect(w.state.machine).toBeNull()
    expect(w.state.project).toBe('unsampled')
    expect(w.state.focused).toBe('unsampled/cheaper')
    expect(w.state.bottom).toBe('orchestrator')
  })
})

describe('undo, and the thread of one agent', () => {
  const ask = (seq: number, id: string, recommended: number | null, task = 'sentry/spacing') => {
    const one = line(seq, 'question_asked', {
      id,
      question: `Question ${id}?`,
      options: ['first', 'second'],
      to: 'person',
      by: 'orchestrator',
      ...(recommended === null ? {} : { recommended }),
    })
    one.task = task
    return one
  }

  /** What was written that is not a look: a look is `facts()`'s doing, not the answer's. */
  const wrote = (w: ReturnType<typeof windowWith>) =>
    w.appended.filter((one) => one.type !== 'inbox_seen')

  it('holds an answer before it is written: u takes it back unsent, and the item is in front again', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const w = windowWith([], [ask(1, 'q1', null), ask(2, 'q2', null)], '/nowhere', {
        holdMs: 5_000,
      })
      w.set({ side: 'decisions', decision: 'asked:q1' })
      await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.('0 asked:q1')
      // Held: nothing written, the next in front, and the card says so with u.
      expect(wrote(w)).toEqual([])
      expect(w.state.decision).toBe('asked:q2')
      expect(w.decisions.waiting().map((one) => one.key)).toEqual(['asked:q2'])
      expect(w.decisions.count()).toBe(1)
      expect(w.decisions.facts().inboxHeld).toMatchObject({ said: 'first', sending: true })
      w.decisions.actions()[DECISIONS_ACTIONS.undo]?.('')
      await vi.advanceTimersByTimeAsync(10_000)
      expect(wrote(w)).toEqual([])
      expect(w.state.decision).toBe('asked:q1')
      expect(w.decisions.count()).toBe(2)
      expect(w.decisions.facts().inboxHeld).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps a sent answer out of the count until a look says it went', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const w = windowWith([], [ask(1, 'q1', null), ask(2, 'q2', null)], '/nowhere', {
        holdMs: 5_000,
      })
      w.set({ side: 'decisions', decision: 'asked:q1' })
      await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.('0 asked:q1')
      expect(w.decisions.count()).toBe(1)
      await vi.advanceTimersByTimeAsync(5_000)
      // The journal still has the old look: the answer is not back merely because it was sent.
      expect(w.decisions.count()).toBe(1)
      w.decisions.actions()[DECISIONS_ACTIONS.undo]?.('')
      expect(w.decisions.count()).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('puts a refused answer back in the list and the count', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const w = windowWith([], [ask(1, 'q1', null), ask(2, 'q2', null)], '/nowhere', {
        holdMs: 5_000,
        answerError: 'the machine refused it',
      })
      w.set({ side: 'decisions', decision: 'asked:q1' })
      await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.('0 asked:q1')
      expect(w.decisions.count()).toBe(1)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(w.decisions.waiting().map((one) => one.key)).toEqual(['asked:q1', 'asked:q2'])
      expect(w.decisions.count()).toBe(2)
      expect(w.state.notice).toContain('the machine refused it')
    } finally {
      vi.useRealTimers()
    }
  })

  it('sends it once the hold is over, and then u hands it to Tade to undo what it can', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const w = windowWith([], [ask(1, 'q1', null)], '/nowhere', { holdMs: 5_000 })
      w.set({ side: 'decisions', decision: 'asked:q1' })
      await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.('1 asked:q1')
      await vi.advanceTimersByTimeAsync(5_000)
      expect(wrote(w)).toEqual([
        expect.objectContaining({
          type: 'question_answered',
          detail: expect.objectContaining({ id: 'q1', answer: 'second' }),
        }),
      ])
      // What was done stays over the card, with u for the way back.
      expect(w.decisions.facts().inboxHeld).toMatchObject({ sending: false })
      w.decisions.actions()[DECISIONS_ACTIONS.undo]?.('')
      expect(w.noted.at(-1)).toContain('changed their mind')
      expect(w.noted.at(-1)).toContain('answered "second"')
      expect(wrote(w)).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('lists one agent’s questions together, and Y takes the recommendations it lists, never an approval', async () => {
    const approval = task({
      id: 'sentry/spacing',
      state: 'blocked',
      reason: { kind: 'approval', tool: 'Bash', also: 0 },
      approval: { id: 'r1', tool: 'Bash', sinceAt: NOW, command: 'npm i' },
    })
    const w = windowWith(
      [approval],
      [ask(1, 'q1', 1), ask(2, 'q2', 0), ask(3, 'q3', null), ask(4, 'q4', 0, 'sentry/other')],
    )
    const first = w.decisions.waiting().find((one) => one.key === 'asked:q1')!
    const thread = threadOf(w.decisions.waiting(), first)
    expect(thread.map((one) => one.key).sort()).toEqual(
      ['approval:sentry/spacing:r1', 'asked:q1', 'asked:q2', 'asked:q3'].sort(),
    )
    expect(threadTakes(thread).map((one) => [one.item.key, one.answer])).toEqual([
      ['asked:q1', 'second'],
      ['asked:q2', 'first'],
    ])
    w.set({ side: 'decisions', decision: 'asked:q1' })
    w.decisions.actions()[DECISIONS_ACTIONS.thread]?.('asked:q1')
    await new Promise((done) => setTimeout(done, 0))
    expect(wrote(w).map((one) => [one.detail?.id, one.detail?.answer])).toEqual([
      ['q1', 'second'],
      ['q2', 'first'],
    ])
    // The approval, the unrecommended question and another agent's are left for the person.
    expect(w.answered).toEqual([])
    expect(w.state.decision).not.toBe('asked:q2')
  })
})

describe('answering from a paired device, as DECISIONS answers', () => {
  const asked = line(1, 'question_asked', {
    id: 'q1',
    question: 'Which key?',
    options: ['staging', 'production'],
    to: 'person',
    by: 'orchestrator',
  })

  it('answers a tade_ask question by its option, read again here, and the trace names the device', async () => {
    const w = windowWith([], [asked])
    const done = await w.decisions.answerAsked(
      { was: 'open', id: 'q1', picked: 1, words: '' },
      DEVICE,
    )
    expect(done).toMatchObject({ did: true, rev: 'answered' })
    expect(w.appended).toEqual([
      expect.objectContaining({
        type: 'question_answered',
        detail: { id: 'q1', answer: 'production', picked: 1, by: DEVICE },
      }),
    ])
    expect(w.told).toEqual(['The person answered "Which key?" from the Inbox: production.'])
    // Who answered is kept: the trace reads the line the act wrote.
    const written = line(2, 'question_answered', w.appended[0]?.detail ?? {})
    expect(answeredFrom([asked, written])[0]).toMatchObject({
      key: 'asked:q1',
      answer: 'production',
      by: 'person',
      device: '00112233445566aa',
    })
  })

  it('takes the person’s own words where nothing was picked', async () => {
    const w = windowWith([], [asked])
    await w.decisions.answerAsked(
      { was: 'open', id: 'q1', picked: null, words: '  neither: use mine ' },
      DEVICE,
    )
    expect(w.appended[0]).toMatchObject({
      detail: { answer: 'neither: use mine', picked: null, by: DEVICE },
    })
  })

  it('refuses a question answered since, or an option it never offered', async () => {
    const answered = line(2, 'question_answered', { id: 'q1', answer: 'staging', by: 'you' })
    const late = windowWith([], [asked, answered])
    await expect(
      late.decisions.answerAsked({ was: 'open', id: 'q1', picked: 0, words: '' }, DEVICE),
    ).rejects.toBeInstanceOf(Moved)
    const w = windowWith([], [asked])
    await expect(
      w.decisions.answerAsked({ was: 'open', id: 'q1', picked: 5, words: '' }, DEVICE),
    ).rejects.toThrow('offers no answer 6')
    await expect(
      w.decisions.answerAsked({ was: 'open', id: 'nope', picked: 0, words: '' }, DEVICE),
    ).rejects.toThrow('no question nope')
    expect(w.appended).toEqual([])
  })

  it('writes what a device looked at as seen, as a look here does, and only what still waits as drawn', async () => {
    const w = windowWith([], [asked])
    const one = w.decisions.waiting().find((each) => each.key === 'asked:q1')!
    expect(one.seen).toBe(false)
    const done = await w.decisions.seenAs(
      {
        was: 'x',
        items: [
          { item: 'asked:q1', was: itemRev(one.rev) },
          // Changed since it was drawn, and gone: passed over, never refused.
          { item: 'asked:q1', was: 'i-old' },
          { item: 'asked:nope', was: 'i1' },
        ],
      },
      DEVICE,
    )
    expect(done.did).toBe(true)
    expect(w.appended).toEqual([
      {
        type: 'inbox_seen',
        detail: { items: [`asked:q1@${one.rev}`], surface: 'away', by: DEVICE },
      },
    ])
    // The same look again writes nothing more.
    const again = await w.decisions.seenAs(
      { was: 'x', items: [{ item: 'asked:q1', was: itemRev(one.rev) }] },
      DEVICE,
    )
    expect(again.did).toBe(false)
    expect(w.appended).toHaveLength(1)
  })
})

describe('what one agent left, as one item', () => {
  let seq = 0
  const reported = (from: string, items: object[]): TadeEvent => ({
    seq: ++seq,
    ts: new Date(NOW - 3_600_000 + seq * 1000).toISOString(),
    type: 'leftovers_reported',
    urgency: 'notable',
    task: from,
    lane: null,
    run: null,
    detail: { items },
  })
  const item = (title: string, where: string, sure = 'likely') => ({
    title,
    where,
    why: 'out of scope',
    sure,
  })
  const events = [
    reported('sentry/finder', [item('the ledger double counts', 'src/a.ts:1')]),
    reported('sentry/finder', [
      item('the README says npm', 'README.md:3'),
      item('it feels slow', 'opening it', 'unsure'),
    ]),
  ]
  const lists = (w: ReturnType<typeof windowWith>) =>
    w.decisions.waiting().filter((one) => one.key.startsWith(LEFTOVERS_KEY))

  it('is one item for the whole list, the orchestrator’s, counting only what is open', () => {
    const w = windowWith([], events, '/nowhere', { projects: ['sentry'] })
    expect(lists(w)).toMatchObject([
      {
        key: 'leftovers:sentry/finder',
        kind: 'proposal',
        task: 'sentry/finder',
        owner: 'orchestrator',
        says: 'it left 2 things: the ledger double counts, and 1 more',
      },
    ])
    // A project not open here is nobody's to decide.
    expect(lists(windowWith([], events, '/nowhere', { projects: ['other'] }))).toEqual([])
  })

  it('starts each open item as its own agent, or leaves them all, in one call', async () => {
    const w = windowWith([], events, '/nowhere', { projects: ['sentry'] })
    const [list] = lists(w)
    expect(waitingAnswers(list!)).toEqual(['Start each', 'Leave all'])
    await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.(`0 ${list?.key}`)
    await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.(`1 ${list?.key}`)
    expect(w.decided).toEqual([
      {
        task: 'sentry/finder',
        start: [{ items: [1] }, { items: [2] }],
        because: 'started from the Inbox',
        by: 'you',
      },
      { task: 'sentry/finder', because: 'left from the Inbox', by: 'you' },
    ])
  })

  it('is decided from a paired device as the window decides it, only at the list it drew', async () => {
    const w = windowWith([], events, '/nowhere', { projects: ['sentry'] })
    const [list] = lists(w)
    const was = itemRev(list?.rev ?? '')
    // A list that grew since it was drawn is refused, and nothing is decided.
    await expect(
      w.decisions.leftoversAs({ task: 'sentry/finder', decision: 'start', was: 'i0' }, 'phone'),
    ).rejects.toThrow('changed since')
    expect(w.decided).toEqual([])
    const done = await w.decisions.leftoversAs(
      { task: 'sentry/finder', decision: 'start', was },
      'phone',
    )
    expect(done).toMatchObject({ did: true, said: 'listed' })
    expect(w.decided).toEqual([
      {
        task: 'sentry/finder',
        start: [{ items: [1] }, { items: [2] }],
        because: 'started from the Inbox',
        by: 'you',
      },
    ])
    // A task that left nothing is not waiting, and says so.
    await expect(
      w.decisions.leftoversAs({ task: 'sentry/other', decision: 'leave', was }, 'phone'),
    ).rejects.toThrow('waiting any more')
  })

  it('is gone once nothing on it waits', () => {
    const decided: TadeEvent = {
      ...reported('sentry/finder', []),
      type: 'leftovers_decided',
      detail: { start: [{ item: 1, task: 'sentry/the-ledger' }], fold: [], leave: [2] },
    }
    const w = windowWith([], [...events, decided], '/nowhere', { projects: ['sentry'] })
    expect(lists(w)).toEqual([])
  })
})

describe('a proposal that waits on nobody any more', () => {
  // 19 Dec: vrolta/a-roster-helper-reset-the-shared-git stayed under "With
  // Tade" for 51 days — its project closed, then the task marked finished —
  // and Start and Leave each answered "not parked any more".
  let seq = 0
  const line = (
    type: TadeEvent['type'],
    id: string,
    detail: Record<string, unknown>,
  ): TadeEvent => ({
    seq: ++seq,
    ts: new Date(NOW - 3_600_000 + seq * 1000).toISOString(),
    type,
    urgency: 'notable',
    task: id,
    lane: null,
    run: null,
    detail,
  })
  const left = (id: string): TadeEvent =>
    line('leftovers_reported', 'sentry/finder', {
      items: [
        {
          task: id,
          title: `left: ${id}`,
          where: 'src/a.ts:1',
          why: 'out of scope',
          sure: 'likely',
        },
      ],
    })
  const parkedRow = (id: string) => task({ id, state: 'parked', parked: true })
  const proposals = (w: ReturnType<typeof windowWith>) =>
    w.decisions
      .waiting()
      .filter((one) => one.kind === 'proposal')
      .map((one) => one.task)

  it('stays while its task is parked in an open project and nothing settled it', () => {
    const w = windowWith([parkedRow('sentry/fix-it')], [left('sentry/fix-it')], '/nowhere', {
      projects: ['sentry'],
      looked: true,
    })
    expect(proposals(w)).toEqual(['sentry/fix-it'])
  })

  it('leaves once its task is marked finished, with nothing decided', () => {
    const events = [
      left('sentry/fix-it'),
      line('task_done', 'sentry/fix-it', { by: 'orchestrator' }),
    ]
    const w = windowWith([parkedRow('sentry/fix-it')], events, '/nowhere', {
      projects: ['sentry'],
      looked: true,
    })
    expect(proposals(w)).toEqual([])
  })

  it('leaves once the queue says it finished, before the journal line reaches this fold', () => {
    const w = windowWith([parkedRow('sentry/fix-it')], [left('sentry/fix-it')], '/nowhere', {
      projects: ['sentry'],
      finished: ['sentry/fix-it'],
      looked: true,
    })
    expect(proposals(w)).toEqual([])
  })

  it('leaves once its task is no longer parked, or no longer there', () => {
    const events = [left('sentry/picked-up'), left('sentry/gone')]
    const w = windowWith([task({ id: 'sentry/picked-up', parked: false })], events, '/nowhere', {
      projects: ['sentry'],
      looked: true,
    })
    expect(proposals(w)).toEqual([])
  })

  it('is left out while its project is not open here', () => {
    const w = windowWith([], [left('vrolta/a-roster-helper')], '/nowhere', {
      projects: ['sentry'],
      looked: true,
    })
    expect(proposals(w)).toEqual([])
  })

  it('stays until the first look, rather than reading every task as gone', () => {
    const w = windowWith([], [left('sentry/fix-it')], '/nowhere', { projects: ['sentry'] })
    expect(proposals(w)).toEqual(['sentry/fix-it'])
  })

  it('answers Start or Leave on one that went since it was drawn with words, never an error', async () => {
    const rows = [parkedRow('sentry/fix-it')]
    const events = [left('sentry/fix-it')]
    const w = windowWith(rows, events, '/nowhere', { projects: ['sentry'], looked: true })
    const [item] = w.decisions.waiting()
    expect(item?.kind).toBe('proposal')
    // Marked finished meanwhile, by the orchestrator.
    events.push(line('task_done', 'sentry/fix-it', { by: 'orchestrator' }))
    w.set({ side: 'decisions', decision: item?.key ?? null })
    await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.(`0 ${item?.key}`)
    expect(w.decided).toEqual([])
    expect(w.decisions.waiting()).toEqual([])
  })

  it('still decides one that waits, through the queue’s door', async () => {
    const w = windowWith([parkedRow('sentry/fix-it')], [left('sentry/fix-it')], '/nowhere', {
      projects: ['sentry'],
      looked: true,
    })
    const [item] = w.decisions.waiting()
    await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.(`1 ${item?.key}`)
    expect(w.decided).toEqual([
      { task: 'sentry/fix-it', decision: 'leave', because: 'left from the Inbox', by: 'you' },
    ])
  })
})

describe('handed to Tade', () => {
  const asked: TadeEvent = {
    seq: 1,
    ts: new Date(NOW - 60_000).toISOString(),
    type: 'question_asked',
    urgency: 'blocking',
    task: null,
    lane: null,
    run: null,
    detail: {
      id: 'q1',
      question: 'A or B?',
      options: ['A', 'B'],
      to: 'person',
      by: 'orchestrator',
    },
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

  it('sends at the press, once, as the person’s line, and keeps the unsent composer', async () => {
    const w = windowWith([], [asked])
    w.set({
      side: 'decisions',
      decision: 'asked:q1',
      dictation: 'half a thought',
      orchestratorDraft: 'half a thought',
      attached: ['/tmp/unsent.png'],
    })
    w.decisions.actions()[DECISIONS_ACTIONS.hand]?.('')
    w.decisions.actions()[DECISIONS_ACTIONS.hand]?.('')
    await settle()
    expect(w.spoken).toHaveLength(1)
    const line = w.spoken[0]?.text ?? ''
    expect(line).toContain('Please settle this Inbox item now:')
    expect(line).toContain('[asked:q1]')
    expect(line).not.toContain('A or B?')
    expect(w.noted[0]).toContain('The person handed you this')
    expect(w.appended).toEqual([
      expect.objectContaining({
        type: 'inbox_handed',
        detail: {
          keys: ['asked:q1'],
          said: line,
          surface: 'window',
          by: 'you',
        },
      }),
    ])
    expect(w.state.dictation).toBe('half a thought')
    expect(w.state.orchestratorDraft).toBe('half a thought')
    expect(w.state.attached).toEqual(['/tmp/unsent.png'])
  })

  it('takes a device’s keys with its words, only what still waits, and never twice', async () => {
    const w = windowWith([], [asked])
    expect(w.decisions.handedWith('you decide', 'abc', ['asked:q1', 'asked:gone'])).toContain(
      'The person handed you',
    )
    expect(w.decisions.handedWith('you decide', 'abc', ['asked:q1'])).toBeNull()
    await settle()
    expect(w.appended).toHaveLength(1)
    expect(w.appended[0]).toMatchObject({
      type: 'inbox_handed',
      detail: { keys: ['asked:q1'], surface: 'away', by: 'device abc' },
    })
  })

  it('hands a device item through Away asking, with the words made here', async () => {
    const w = windowWith([], [asked])
    const item = w.decisions.waiting()[0]!
    const from = { how: 'remote', device: 'abc' } as const
    const outcome = await w.decisions.handAs({ was: itemRev(item.rev), item: item.key }, from)
    expect(outcome).toMatchObject({ did: true, rev: itemRev(item.rev) })
    expect(w.asked).toHaveLength(1)
    expect(w.asked[0]?.call).toMatchObject({
      inbox: [item.key],
      said: expect.stringContaining('Please settle this Inbox item now:'),
    })
    expect(w.asked[0]?.from).toEqual(from)
    await expect(w.decisions.handAs({ was: 'stale', item: item.key }, from)).rejects.toThrow(Moved)
    expect(w.asked).toHaveLength(1)
  })

  it('gives it back after a turn that heard it and left it unsettled, and not before', async () => {
    const w = windowWith([], [asked])
    w.decisions.handedWith('you decide', 'abc', ['asked:q1'])
    await settle()
    // A turn already ending when it was handed never heard it.
    w.decisions.turned(true)
    await settle()
    expect(w.appended.map((one) => one.type)).toEqual(['inbox_handed'])
    w.decisions.turned(false)
    w.decisions.turned(true)
    await settle()
    expect(w.appended.at(-1)).toMatchObject({
      type: 'inbox_back',
      detail: { keys: ['asked:q1'] },
    })
  })

  it('never gives back what a gate holds: Tade is told again, and the person is not', async () => {
    // A done-gate red on a task, handed over: the 26 Dec item that came back three times.
    const red = task({
      id: 'shop/plans',
      project: 'shop',
      state: 'blocked',
      reason: { kind: 'clause', said: 'done-gate red · 1 looks wrong' },
    })
    const w = windowWith([red], [], '/nowhere', { gated: ['shop/plans'] })
    expect(w.decisions.waiting().map((one) => one.key)).toEqual(['blocked:shop/plans'])
    w.decisions.handedWith('send it back', 'abc', ['blocked:shop/plans'])
    await settle()
    w.decisions.turned(false)
    w.decisions.turned(true)
    await settle()
    await settle()
    expect(w.appended.map((one) => one.type)).toEqual(['inbox_handed'])
    expect(w.told.at(-1)).toMatch(/shop\/plans, held by a gate.*stays with you, not them/)
    // That it stays Tade's in the fold is core's (`waiting.test.ts`, a gate's red).
  })

  it('gives nothing back that the turn settled', async () => {
    const events = [asked]
    const w = windowWith([], events)
    w.decisions.handedWith('A', 'abc', ['asked:q1'])
    await settle()
    w.decisions.turned(false)
    events.push({
      ...asked,
      seq: 2,
      type: 'question_answered',
      detail: { id: 'q1', answer: 'A', by: 'orchestrator' },
    })
    w.decisions.turned(true)
    await settle()
    expect(w.appended.map((one) => one.type)).toEqual(['inbox_handed'])
  })
})

describe('a decided document that was handed to Tade', () => {
  const at = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()
  const line = (minutes: number, type: string, detail: Record<string, unknown>, of = true) =>
    ({
      seq: 1_000 - minutes,
      ts: at(minutes),
      type,
      urgency: 'notable',
      task: of ? 'sentry/plan' : null,
      lane: null,
      run: null,
      detail,
    }) as TadeEvent
  const path = '/nowhere/plan.md'
  const key = `doc:sentry/plan:${path}`
  const ready = line(90, 'document_ready', { produces: path })
  const handed = line(31, 'inbox_handed', { keys: [key], said: 'settle it' }, false)
  const back = line(20, 'inbox_back', { keys: [key] }, false)
  const decided = line(80, 'document_triaged', { path, by: 'person', decided: 'keep it' })
  const removed = line(40, 'task_removed', { produces: path, written: true, kept: true })

  // The five of 1 Jan 2027 came back thirty minutes after they were handed over, to the second.
  it.each([
    ['the half hour', [handed]],
    ['a turn that ended', [handed, back]],
  ])('never comes back by %s, where an undecided one does', (_, after) => {
    expect(windowWith([], [ready, ...after]).decisions.waiting()).toMatchObject([
      { key, owner: 'person' },
    ])
    for (const before of [
      [ready, decided, removed],
      // Its finish not among the lines read.
      [decided, removed],
    ]) {
      expect(windowWith([], [...before, ...after]).decisions.waiting()).toEqual([])
    }
  })

  it('is settled where it is handed over again: said to be decided, and nobody is asked', async () => {
    const w = windowWith([], [ready, decided, removed])
    const from = { how: 'remote', device: 'abc' } as const
    const said = expect.stringMatching(/^Already decided (today|on \d+ \w+)\.$/)
    expect(await w.decisions.handAs({ was: 'r', item: key }, from)).toEqual({
      did: false,
      rev: 'r',
      said,
    })
    expect(w.decisions.handedWith('settle it', 'abc', [key])).toEqual({ already: said })
    w.decisions.turned(false)
    w.decisions.turned(true)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(w.asked).toEqual([])
    expect(w.appended).toEqual([])
  })
})

describe('the card’s keys and Later', () => {
  const ask = (id: string, minute: number, recommended?: number): TadeEvent => ({
    seq: minute,
    ts: new Date(NOW - (10 - minute) * 60_000).toISOString(),
    type: 'question_asked',
    urgency: 'blocking',
    task: null,
    lane: null,
    run: null,
    detail: {
      id,
      question: `${id}: A or B?`,
      options: ['A', 'B'],
      to: 'person',
      by: 'orchestrator',
      ...(recommended === undefined ? {} : { recommended }),
    },
  })

  it('takes Tade’s recommendation with y, and says so where there is none', async () => {
    const w = windowWith([], [ask('q1', 1, 1), ask('q2', 2)])
    w.set({ side: 'decisions', decision: 'asked:q1' })
    await w.decisions.actions()[DECISIONS_ACTIONS.recommended]?.('asked:q1')
    expect(w.appended).toEqual([
      expect.objectContaining({ detail: { id: 'q1', answer: 'B', picked: 1, by: 'you' } }),
    ])
    expect(w.state.decision).toBe('asked:q2')
    await w.decisions.actions()[DECISIONS_ACTIONS.recommended]?.('asked:q2')
    expect(w.appended).toHaveLength(1)
  })

  it('steps through what waits on you with j and k, in the list’s order', () => {
    const w = windowWith([], [ask('q1', 1), ask('q2', 2), ask('q3', 3)])
    w.set({ side: 'decisions', decision: 'asked:q1', inboxMode: 'box' })
    w.decisions.actions()[DECISIONS_ACTIONS.step]?.('1')
    expect(w.state).toMatchObject({ decision: 'asked:q2', inboxMode: 'keys' })
    w.decisions.actions()[DECISIONS_ACTIONS.step]?.('-1')
    w.decisions.actions()[DECISIONS_ACTIONS.step]?.('-1')
    expect(w.state.decision).toBe('asked:q1')
  })

  it('keeps one left for later in LATER, and brings it back now when asked', async () => {
    const later: TadeEvent = {
      ...ask('q9', 4),
      seq: 9,
      type: 'inbox_later',
      detail: { key: 'asked:q1', rev: 'person:q1', until: null },
    }
    const w = windowWith([], [ask('q1', 1), ask('q2', 2), later])
    expect(w.decisions.waiting().map((one) => [one.key, one.group])).toEqual([
      ['asked:q2', 'asks'],
      ['asked:q1', 'later'],
    ])
    expect(w.decisions.count()).toBe(1)
    await w.decisions.actions()[DECISIONS_ACTIONS.unlater]?.('asked:q1')
    expect(w.appended).toEqual([
      expect.objectContaining({
        type: 'inbox_later',
        detail: expect.objectContaining({ key: 'asked:q1', until: 0 }),
      }),
    ])
    expect(w.state.decision).toBe('asked:q1')
  })

  it('says what followed your answer under it in Answered', () => {
    const asked = { ...ask('q1', 1), task: 'sentry/plan' }
    const answered: TadeEvent = {
      ...asked,
      seq: 5,
      ts: new Date(NOW - 5 * 60_000).toISOString(),
      type: 'question_answered',
      detail: { id: 'q1', answer: 'A', picked: 0, by: 'you' },
    }
    const queued: TadeEvent = {
      ...asked,
      seq: 6,
      ts: new Date(NOW - 4 * 60_000).toISOString(),
      task: 'sentry/next',
      type: 'task_created',
      detail: { follows: ['sentry/plan'] },
    }
    const w = windowWith([], [asked, answered, queued])
    expect(w.decisions.answered()[0]?.followed).toEqual({
      lines: ['queued next (waits)'],
      nothingYet: false,
    })
  })

  it('opens a document card’s agent with its door, and still reads the document with o', async () => {
    const home = await mkdtemp(join(tmpdir(), 'tade-open-'))
    const path = join(home, 'plan.md')
    await writeFile(path, '# the plan\n')
    const ready: TadeEvent = {
      ...ask('q1', 1),
      task: 'sentry/plan',
      type: 'document_ready',
      detail: { produces: path, asked: 'A or B?', waits: true },
    }
    const w = windowWith([], [ready], home)
    w.set(
      withTasks(withProjects(initialState(), ['sentry']), [
        { task: 'sentry/other', state: 'working' },
        { task: 'sentry/plan', state: 'blocked' },
      ]),
    )
    const read: string[] = []
    w.decisions.reads = (one) => read.push(one)
    const item = w.decisions.waiting()[0]!

    w.decisions.actions()[DECISIONS_ACTIONS.agent]?.(item.key)
    expect(read).toEqual([])
    expect(w.state.side).toBe('agents')
    expect(w.state.project).toBe('sentry')
    expect(w.state.focused).toBe('sentry/plan')

    w.set({ side: 'decisions', decision: item.key })
    w.decisions.actions()[DECISIONS_ACTIONS.open]?.(item.key)
    expect(read).toEqual([path])
  })
})

// A decision pressed in the Inbox changes a setting: an option carries the
// exact changes (`tade_ask`'s `sets`), the card shows them, and pressing it
// applies exactly those as the person's act — written by them, pressed in the
// Inbox, on that question. An option's words alone still change nothing, and
// a question asked before the setting moved is refused rather than applied.

const SETS_NOW = Date.parse('2026-12-27T22:00:00.000Z')
const SETS_DEVICE = 'device 0123456789abcdef'

const OFF: SetChange = {
  path: 'mcp.servers.linear.enabled',
  value: 'false',
  was: 'true',
  title: 'linear MCP server',
  reach: 'an MCP server is somebody else’s code with tools your agents will call',
}
const WATCH_OFF: SetChange = {
  path: watchPath('app', 'review.ci'),
  value: 'off',
  was: 'on',
  title: 'review.ci watch in app',
  reach: 'a watch starts work on a clock',
}

/** The orchestrator's own question, as `inbox/ask` writes it. */
function setsAsked(detail: Record<string, unknown>): TadeEvent {
  return {
    seq: 1,
    ts: new Date(SETS_NOW - 60_000).toISOString(),
    type: 'question_asked',
    urgency: 'blocking',
    task: null,
    lane: null,
    run: null,
    detail: { to: 'person', by: 'orchestrator', ...detail },
  }
}

/** A stand-in window whose settings and watches are a map, written only through the doors. */
function windowWithSets(events: TadeEvent[], settings: Record<string, string>, on = true) {
  let state: AppState = initialState()
  const appended: EventInput[] = []
  const told: string[] = []
  const writes: { path: string; value: string; by: string; said: string }[] = []
  const turned: { watch: string; project: string; on: boolean; by: string; said: string }[] = []
  let watching = on
  const wire = {
    opts: {
      home: '/nowhere',
      client: { log: { append: async (line: EventInput) => void appended.push(line) } },
    },
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    live: {
      queueFacts: () => ({ events, finished: new Map(), gated: new Set() }),
      refresh: async () => {},
    },
    now: () => SETS_NOW,
    openedAt: 0,
    draw: () => {},
  } as unknown as Wiring
  const pressed: PressedDoors = {
    reaches: () => ({}),
    valueOf: (path) => settings[path],
    write: async (path, value, by, said) => {
      writes.push({ path, value, by, said })
      settings[path] = value
      return 'Saved. It applies now.'
    },
    watching: () => watching,
    turnWatch: async (watch, project, turn, by, said) => {
      turned.push({ watch, project, on: turn, by, said })
      watching = turn
      return 'turned'
    },
  }
  const decisions = new Decisions(wire, {
    rows: () => [],
    acting: () => ({}) as WebActing,
    revOf: () => null,
    decideProposal: async () => 'decided',
    note: () => {},
    tell: async (text) => void told.push(text),
    say: () => {},
    steer: async () => {},
    holdMs: 0,
    pressed: () => pressed,
  })
  return { decisions, appended, told, writes, turned }
}

const setsQuestion = (sets: unknown) =>
  setsAsked({
    id: 'q1',
    question: 'Turn the linear server off?',
    options: ['Turn it off', 'Leave it'],
    sets,
  })

describe('an option that changes settings, pressed', () => {
  it('applies exactly what it showed, as theirs, pressed in the Inbox on that question', async () => {
    const w = windowWithSets([setsQuestion([[OFF, WATCH_OFF], []])], {
      'mcp.servers.linear.enabled': 'true',
      'agents.commit': 'when done',
    })
    const [item] = w.decisions.waiting()
    expect(item?.sets?.[0]).toEqual([OFF, WATCH_OFF])
    await w.decisions.actions()[DECISIONS_ACTIONS.pick]?.(`0 ${item?.key}`)
    await new Promise((resolve) => setImmediate(resolve))
    const said = 'pressed “Turn it off” in the Inbox, on question q1'
    expect(w.writes).toEqual([
      { path: 'mcp.servers.linear.enabled', value: 'false', by: 'you', said },
    ])
    expect(w.turned).toEqual([{ watch: 'review.ci', project: 'app', on: false, by: 'you', said }])
    expect(w.appended).toEqual([
      expect.objectContaining({
        type: 'question_answered',
        detail: { id: 'q1', answer: 'Turn it off', picked: 0, by: 'you', applied: 2 },
      }),
    ])
    // Told it is done, so the orchestrator does not change it a second time.
    expect(w.told[0]).toContain('Their press applied it, as theirs — do not change it again')
  })

  it('changes nothing on the option that shows nothing, or on an option’s words alone', async () => {
    const w = windowWithSets([setsQuestion([[OFF], []])], { 'mcp.servers.linear.enabled': 'true' })
    await w.decisions.answerAsked({ was: 'open', id: 'q1', picked: 1, words: '' }, SETS_DEVICE)
    expect(w.writes).toEqual([])
    // A question with no sets, whose option's words name the setting exactly: nothing.
    const v = windowWithSets(
      [
        setsAsked({
          id: 'q2',
          question: 'Set mcp.servers.linear.enabled to false?',
          options: ['mcp.servers.linear.enabled false'],
        }),
      ],
      { 'mcp.servers.linear.enabled': 'true' },
    )
    await v.decisions.answerAsked({ was: 'open', id: 'q2', picked: 0, words: '' }, SETS_DEVICE)
    expect(v.writes).toEqual([])
    expect(v.appended[0]?.detail).not.toHaveProperty('applied')
  })

  it('is applied from a device only at what that device drew, never bare', async () => {
    const w = windowWithSets([setsQuestion([[OFF], []])], { 'mcp.servers.linear.enabled': 'true' })
    // A device that drew no changes sends `open`: refused, and nothing is answered.
    await expect(
      w.decisions.answerAsked({ was: 'open', id: 'q1', picked: 0, words: '' }, SETS_DEVICE),
    ).rejects.toThrow(NotOffered)
    expect(w.writes).toEqual([])
    expect(w.appended).toEqual([])
    // At what it drew: applied, as that device's.
    await w.decisions.answerAsked(
      { was: setsRev([OFF]), id: 'q1', picked: 0, words: '' },
      SETS_DEVICE,
    )
    expect(w.writes).toEqual([
      expect.objectContaining({
        path: 'mcp.servers.linear.enabled',
        value: 'false',
        by: SETS_DEVICE,
      }),
    ])
  })

  it('refuses a question asked before the setting moved, and answers nothing', async () => {
    const w = windowWithSets([setsQuestion([[OFF], []])], { 'mcp.servers.linear.enabled': 'maybe' })
    await expect(
      w.decisions.answerAsked({ was: setsRev([OFF]), id: 'q1', picked: 0, words: '' }, 'you'),
    ).rejects.toThrow(/has changed since this was asked.*nothing was changed/)
    expect(w.writes).toEqual([])
    expect(w.appended).toEqual([])
  })

  it('refuses what no words reach, whatever the line says, before writing any of it', async () => {
    const name: SetChange = {
      path: 'machine.name',
      value: 'other',
      was: 'ipax',
      title: 'Machine name',
      reach: '',
    }
    const w = windowWithSets([setsQuestion([[OFF, name], []])], {
      'mcp.servers.linear.enabled': 'true',
      'machine.name': 'ipax',
    })
    await expect(
      w.decisions.answerAsked({ was: setsRev([OFF, name]), id: 'q1', picked: 0, words: '' }, 'you'),
    ).rejects.toThrow(/Machine name is not changed by an Inbox press/)
    expect(w.writes).toEqual([])
    expect(w.appended).toEqual([])
  })

  it('carries no changes on an agent’s question, however it was passed on', async () => {
    const agent: TadeEvent = {
      ...setsQuestion([[OFF], []]),
      task: 'app/plan',
      detail: { ...setsQuestion([[OFF], []]).detail, to: 'orchestrator', by: 'agent' },
    }
    const passed = setsAsked({ id: 'q1', passing: 'yours', sets: [[OFF], []] })
    const w = windowWithSets([agent, { ...passed, task: 'app/plan' }], {
      'mcp.servers.linear.enabled': 'true',
    })
    expect(w.decisions.waiting().find((one) => one.asked === 'q1')?.sets ?? null).toBeNull()
    await w.decisions.answerAsked({ was: 'open', id: 'q1', picked: 0, words: '' }, 'you')
    expect(w.writes).toEqual([])
  })
})
