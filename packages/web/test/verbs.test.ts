import { describe, expect, it } from 'vitest'
import type { From, Outcome, ParkCall, WebActing } from '../src/acting.ts'
import {
  ANNOTATE_MOST,
  BOUNDS,
  NotOffered,
  projectRev,
  REVIEW_MOST,
  taskRev,
} from '../src/acting.ts'
import { clockRev, queueRev } from '../src/desk.ts'
import { BODY_MAX } from '../src/request.ts'
import {
  ACTS,
  CONNECTS,
  MACHINE as MACHINE_ROUTES,
  ROUTES,
  routeFor,
  routesFor,
} from '../src/routes.ts'
import { SOURCE_MOST } from '../src/trees.ts'
import {
  ACCOUNT,
  ADD,
  ALWAYS_NOT_KEPT,
  ANNOTATE,
  ANNOTATE_BODY_MOST,
  ANSWER,
  boundTo,
  CLOCK,
  CLOSE,
  COMMENT,
  DECIDE,
  DONE,
  KEY,
  MODEL,
  PARK,
  PLACE,
  QUEUE,
  QUEUES,
  REMOVE,
  RENAME,
  REVIEW,
  REVIEW_BODY_MOST,
  SAVE,
  SAVE_BODY_MOST,
  START,
  STEER,
  STOP,
  THINKING,
  targetOf,
  VERBS,
  type Verb,
  verbFor,
} from '../src/verbs.ts'
import { BRANCH, DELETE } from '../src/verbs-machine.ts'
import { actingStub, BASE, facts } from './harness.ts'

// The table of what a device may ask for, and the shape of an ask.
//
// **What these are about is the half a type cannot say.** That a verb is a
// target plus the state it expects, that a name nobody declared is not a verb,
// that a key is bound to what was actually asked for rather than to the bytes
// that carried it, and that the acting routes are absent until a person turns
// them on. Each of those is a sentence in `verbs.ts` and each is a crafted
// call away from being false.

/** The four fields every verb's body carries, and nothing else. */
const EVERY = {
  task: 'tade/away-action-gate',
  was: 'p0',
  key: 'abcdefgh12345678',
  rev: 4,
}

/** What a verb about a whole project carries instead: the project, not a task. */
const PROJECT = {
  project: 'tade',
  was: 'o1.c0',
  key: 'abcdefgh12345678',
  rev: 4,
}

/** What a verb about this machine carries: a word saying so, and neither of them. */
const MACHINE = { machine: 'here', was: 'r1', key: 'abcdefgh12345678', rev: 4 }

/** A park body: `EVERY` plus the one field park declares. */
const BODY = { ...EVERY, parked: true }

/**
 * One valid body per verb, by name.
 *
 * Written out rather than built, because the two cross-product tests below
 * need a body that **parses** for every verb before they can show that one
 * extra field makes it stop parsing — and a body built by guessing which
 * fields a verb takes would be a test about the guessing.
 */
const BODIES: Readonly<Record<string, Record<string, unknown>>> = {
  park: { ...EVERY, parked: true },
  answer: { ...EVERY, approval: 'req-1', allow: true },
  steer: { ...EVERY, said: 'try the other migration' },
  hurry: { ...EVERY },
  queue: { ...EVERY, change: 'pause' },
  done: { ...EVERY, confirm: true, summary: 'the migration runs' },
  stop: { ...EVERY, confirm: true },
  close: { ...PROJECT, confirm: true },
  start: { ...EVERY },
  remove: { ...EVERY, confirm: true },
  rename: { ...EVERY, title: 'the migration agent' },
  model: { ...EVERY, model: 'anthropic/claude-opus-5' },
  thinking: { ...EVERY, level: 'high' },
  account: { ...EVERY, account: 'work' },
  budget: { ...EVERY },
  place: { ...EVERY, from: 3, before: 'tade/away-projection' },
  add: { ...PROJECT, words: 'write the migration notes' },
  queues: { ...PROJECT, change: 'pause' },
  clock: { ...PROJECT, clock: 'tade-nightly', change: 'pause' },
  decide: {
    ...PROJECT,
    task: 'tade/plan',
    name: 'plan.md',
    decision: 'approve',
    said: 'the second one',
  },
  check: { ...PROJECT, task: '' },
  overrule: {
    ...PROJECT,
    task: 'tade/plan',
    scope: 'next push',
    hours: 0,
    reason: 'the network test is down everywhere',
  },
  merge: { ...PROJECT, review: 412, confirm: true },
  comment: { ...PROJECT, review: 412, thread: 'PRRT_x', as: 'mona', words: 'the words typed' },
  save: { ...PROJECT, task: '', path: 'src/a.ts', text: 'the file typed\n', was: 'b'.repeat(40) },
  review: {
    ...EVERY,
    comments: [
      { path: 'src/a.ts', line: 3, side: 'new', commit: '', words: 'the comment typed' },
      { path: 'src/a.ts', line: 2, side: 'old', commit: 'abc1234', words: 'and another' },
    ],
  },
  annotate: {
    ...EVERY,
    name: 'plan.md',
    written: 1_766_000_000_000,
    passages: [
      { passage: 'the passage selected', words: 'the comment typed' },
      { passage: 'another passage', words: 'and another' },
    ],
  },
  set: { ...MACHINE, setting: 'workers.harness', value: 'the value typed' },
  note: { ...MACHINE, change: 'add', note: '', words: 'the note typed', scope: '' },
  tool: { ...MACHINE, kind: 'server', name: 'linear', on: false },
  enable: { ...MACHINE, kind: 'server', name: 'linear' },
  connect: { ...MACHINE, name: 'linear' },
  delete: { ...MACHINE, name: 'linear', confirm: true },
  update: { ...MACHINE, what: 'check' },
  reload: { ...MACHINE, was: '0', stops: 0, confirm: false },
  chat: { ...MACHINE, change: 'open', chat: 'claude-code' },
  open: { ...MACHINE, path: '~/code/tade', name: 'the name typed', create: false },
  agent: { ...PROJECT, words: 'the agent’s words' },
  pick: { ...PROJECT, task: 'tade/one' },
  timer: { ...PROJECT, clock: 'nightly', change: 'run', name: '' },
  retell: { ...PROJECT, task: 'tade/one', change: 'told', words: 'do it' },
  move: { ...PROJECT, task: 'tade/one', to: 'vps' },
  branch: { ...PROJECT, task: 'tade/one', change: 'rename', branch: 'main' },
  // The presses a device was missing (`verbs-presses.ts`).
  proposal: {
    ...PROJECT,
    task: 'tade/plan',
    decision: 'leave',
    because: 'the reason typed',
    on: '',
    message: '',
  },
  finished: { ...MACHINE, confirm: true },
  quit: { ...MACHINE, job: 'j-abc123' },
  schedule: {
    ...PROJECT,
    name: 'the schedule typed',
    does: 'agent',
    words: 'the brief typed',
    when: 'every 2h',
  },
  hush: { ...PROJECT, clock: 'sentry-new-errors' },
  where: { ...PROJECT, task: '', check: 'lint', here: false },
  discard: { ...PROJECT, task: 'tade/plan', name: 'plan.md', why: 'the why typed', confirm: true },
  server: {
    ...MACHINE,
    name: 'linear',
    transport: 'stdio',
    command: 'npx',
    args: '-y linear-mcp',
    url: '',
    about: 'the about typed',
  },
  run: { ...MACHINE, extension: 'deps', action: 'update', project: '' },
  push: { ...PROJECT, task: 'tade/plan', confirm: true },
  approve: { ...PROJECT, review: 412, confirm: true },
  resolve: { ...PROJECT, review: 412, thread: 'PRRT_x' },
  question: { ...MACHINE, id: 'ask-1', picked: null, words: 'the answer typed' },
  later: { ...MACHINE, item: 'asked:q1', when: 'morning' },
  hand: { ...MACHINE, item: 'asked:q1' },
  seen: { ...MACHINE, items: [{ item: 'asked:q1', was: 'i1a2b3' }] },
  dismiss: { ...MACHINE, item: 'stuck:tade/plan' },
  todo: { ...MACHINE, item: 'tade/plan', confirmed: true },
  todoadd: { ...MACHINE, words: 'call the printer', project: '', whose: '', until: 0 },
  todochange: { ...MACHINE, item: 'todo:0a1b2c3d', until: 0 },
  leftovers: { ...MACHINE, task: 'tade/plan', decision: 'start' },
  // The threads (`verbs-threads.ts`): a thread pinned, a channel muted, a topic's agent started.
  thread: { ...MACHINE, change: 'pin', thread: 'topic:k7f2' },
  channel: { ...MACHINE, change: 'mute', channel: 'channel:releases' },
  threadagent: { ...MACHINE, change: 'start', thread: 'topic:k7f2' },
  channelmodel: {
    ...MACHINE,
    channel: 'channel:releases',
    model: 'small',
    account: '',
    thinking: '',
  },
  channelanswers: { ...MACHINE, channel: 'channel:releases', answers: 'agent' },
  catchup: { ...MACHINE, change: 'read', thread: 'topic:k7f2', line: 12 },
  // Settings' card pages (`verbs-cards.ts`): an account renamed, a link taken away.
  accounts: { ...MACHINE, press: { do: 'rename', account: 'work', name: 'office' } },
  projects: { ...MACHINE, press: { do: 'unlink', project: 'tade', account: 'work' } },
}

/** That verb's own valid body, with whatever a test wants changed. */
function bodyFor(verb: Verb, over: Record<string, unknown> = {}): Record<string, unknown> {
  const made = BODIES[verb.name]
  if (made === undefined) throw new Error(`no body written for ${verb.name}`)
  return { ...made, ...over }
}

/** Every word of free text any body above carries, for the leakage check. */
const TYPED = [
  'try the other migration',
  'the migration runs',
  'the migration agent',
  'write the migration notes',
  'the second one',
  'the network test is down everywhere',
  'the value typed',
  'the note typed',
  'the name typed',
  'the title typed',
  'the agent’s words',
  'the reason typed',
  'the schedule typed',
  'the brief typed',
  'the why typed',
  'the about typed',
  'the file typed',
  'the answer typed',
]

/** The fields among those below that a person decided one verb takes. */
const DELIBERATE = [
  'set setting',
  'open path',
  // A tool server of the person's own is the program or address it is reached
  // at, as `tade mcp add` writes it — and it is written off (`SERVER`).
  'server command',
  'server url',
  // A file edited in the page (decided 16 Dec, the spike's P11): a path inside
  // the tree, which the window follows and confines at the act (`web-save.ts`).
  'save path',
  // What a thread's own agent runs on, and a channel's new threads (design §5.4, Amir 28 Dec):
  // a size, a route or a model id by its shape, resolved through the routes the config already
  // has (`threadModelOf`) — never a command, a path or a harness; a channel's is a setting, at
  // the `projects` scope `set` has.
  'thread model',
  'channelmodel model',
]

function asked(over: Record<string, unknown> = {}) {
  const got = PARK.read({ ...BODY, ...over })
  if (!got.ok) throw new Error('that body did not parse')
  return got.asked
}

describe('the verb table', () => {
  it('is closed: a name nobody declared is not a verb', () => {
    expect(verbFor('park')).not.toBeNull()
    // The four shapes somebody would try. None of them is a verb, and none of
    // them is a near miss that a prefix or a case-insensitive lookup would let
    // through — `verbFor` is an equality test against a literal list.
    for (const name of ['', 'Park', 'park ', 'park/../exec', 'exec', 'startAgent', 'settings']) {
      expect(verbFor(name), name).toBeNull()
    }
  })

  it('expresses every verb as a target plus the state it expects', () => {
    // The state re-check, mechanically: a verb whose body has no `was` is a verb
    // whose replay cannot be refused by a state re-check, and the nonce is
    // only ever a fast path. This is the assertion that keeps the next verb
    // honest rather than the comment above it.
    for (const verb of VERBS) {
      expect(verb.read(bodyFor(verb)).ok, `${verb.name} body`).toBe(true)
      // The target is a task, the project for a verb about a whole one, or this machine.
      for (const name of ['was', verb.on, 'key', 'rev']) {
        const body = bodyFor(verb, { [name]: undefined })
        expect(verb.read(body).ok, `${verb.name} with no ${name}`).toBe(false)
      }
    }
  })

  it('needs a scope out of the matrix, and each one is written down here', () => {
    // The scope matrix, as a table, because a verb filed one tier too low is a
    // device granted `answer` doing something at the `steer` tier. The two
    // gentle ones are gentle for the same reason: they answer something that
    // is **already waiting** and change nothing Tade would start by itself.
    // Everything else changes what gets done, and `done` changes what *other*
    // work does, which is the argument for its tier rather than a feeling
    // about buttons.
    expect(new Map(VERBS.map((verb) => [verb.name, verb.needs]))).toEqual(
      new Map([
        ['park', 'steer'],
        ['answer', 'steer'],
        ['steer', 'steer'],
        // What it was told already, read now: `steer`'s `now`, with no words of its own.
        ['hurry', 'steer'],
        ['queue', 'steer'],
        ['done', 'steer'],
        // The lifecycle, each at a scope of its own that neither acting
        // tier implies: stopping an agent is a say in whether it does anything
        // at all, and closing a project changes what every surface draws.
        ['stop', 'agents'],
        ['close', 'projects'],
        // The rest of an agent's own menu, at the agents scope: what may be
        // asked of an agent beyond telling it something.
        ['start', 'agents'],
        ['remove', 'agents'],
        ['rename', 'agents'],
        ['model', 'agents'],
        ['thinking', 'agents'],
        ['account', 'agents'],
        // Like a start, it lets an agent spend more.
        ['budget', 'agents'],
        // The Desk's project screen and Queue. Putting work in is the agents
        // scope's, because an agent is started on it in the end; the rest
        // change only what starts first and what starts by itself.
        ['place', 'steer'],
        ['add', 'agents'],
        ['queues', 'steer'],
        ['clock', 'steer'],
        // What is decided of a document: words to an agent that runs already, or
        // work somebody planned to wait for exactly this.
        ['decide', 'steer'],
        // A question put with tade_ask, answered as `answer` answers an
        // approval: what is already waiting.
        ['question', 'steer'],
        // Finishing: the machine put to work, a push let past a rule, and work
        // joined with everybody's.
        ['check', 'agents'],
        ['overrule', 'projects'],
        ['merge', 'projects'],
        ['comment', 'projects'],
        // A project's files are what everybody's work is made of.
        ['save', 'projects'],
        // Comments on a change are one message into a running conversation, as `steer` is.
        ['review', 'steer'],
        // And comments on a document's passages, to the task that wrote it.
        ['annotate', 'steer'],
        // About this machine, and two more about a project.
        ['set', 'projects'],
        ['note', 'steer'],
        ['tool', 'projects'],
        ['update', 'projects'],
        ['reload', 'projects'],
        ['chat', 'agents'],
        ['open', 'projects'],
        ['enable', 'projects'],
        ['connect', 'projects'],
        ['delete', 'projects'],
        ['agent', 'agents'],
        ['timer', 'agents'],
        ['retell', 'agents'],
        ['branch', 'agents'],
        // The presses a device was missing. Deciding proposed work and quieting
        // a watch answer what is already there, as `decide` does; the rest change
        // what a project is or what this machine has, as `overrule` and `set` do.
        ['proposal', 'steer'],
        // An Inbox item left for later or brought back: when it is yours again, as `question` answers it.
        ['later', 'steer'],
        // Inbox items looked at on a phone: whether they read as new, as `later` is about when.
        ['seen', 'steer'],
        ['dismiss', 'steer'],
        // The person's tick on what they asked for: it changes nothing of the work.
        ['todo', 'steer'],
        // One of their own added, reworded or left until later: it starts nothing.
        ['todoadd', 'steer'],
        ['todochange', 'steer'],
        // Handing an item to its orchestrator: the item already waiting, sent once as the person's line.
        ['hand', 'steer'],
        // An agent's leftovers started each or all left: what already waits, as `proposal` is.
        ['leftovers', 'steer'],
        ['finished', 'agents'],
        // Ending what the orchestrator left running, as stopping an agent is.
        ['quit', 'agents'],
        ['schedule', 'agents'],
        ['hush', 'steer'],
        ['where', 'projects'],
        ['discard', 'projects'],
        ['server', 'projects'],
        ['run', 'projects'],
        ['push', 'projects'],
        // A verdict and a settled conversation on a review, as `comment` is.
        ['approve', 'projects'],
        ['resolve', 'projects'],
        // Where things are drawn and what is followed, never what work does.
        ['thread', 'steer'],
        ['channel', 'steer'],
        // A topic's own agent costs like any agent.
        ['threadagent', 'agents'],
        // A channel's default model is a setting, as `set` is.
        ['channelmodel', 'projects'],
        ['channelanswers', 'projects'],
        ['catchup', 'steer'],
        // What accounts run as and which projects they carry are the config's, as `set` is.
        ['accounts', 'projects'],
        ['projects', 'projects'],
      ]),
    )
    // And none of them is `read`, which would skip what an act is asked.
    for (const verb of VERBS) {
      expect(['steer', 'agents', 'projects']).toContain(verb.needs)
    }
  })

  it('has a name and a sentence each, and no two share a name', () => {
    const names = VERBS.map((verb) => verb.name)
    expect(new Set(names).size).toBe(names.length)
    for (const verb of VERBS) {
      expect(verb.about.length, verb.name).toBeGreaterThan(10)
      // A name that is a path segment and nothing else: it goes straight into
      // a route's path, so anything with a separator or a dot in it would be
      // a path this table decided rather than a name.
      expect(verb.name, verb.name).toMatch(/^[a-z]+$/)
    }
  })

  it('takes no path, no command, no prompt and no setting, in any body', () => {
    // **The shape of every `never remote` line, asserted as the absence of a
    // field one could arrive in.** A verb that accepted any of these would be
    // the one that turns a request from a phone into a repository edit, a
    // command, a new agent or a widened grant — and none of them is refused
    // here, because the strict parse means there is nowhere to put one.
    for (const verb of VERBS) {
      for (const name of [
        'path',
        'file',
        'dir',
        'cwd',
        'cmd',
        'command',
        'prompt',
        'model',
        'harness',
        'setting',
        'scopes',
        'grant',
        'branch',
        'url',
      ]) {
        // A verb named for the thing takes it — **by name, out of the list the
        // machine itself offered**, asked again at the act (`agent-doors.ts`) —
        // and no other verb takes it at all.
        if (verb.name === name) continue
        // And two a person asked for: one setting, through the one path settings
        // are written by, and a folder of theirs, which the window checks.
        if (DELIBERATE.includes(`${verb.name} ${name}`)) continue
        expect(verb.read(bodyFor(verb, { [name]: 'anything' })).ok, `${verb.name} ${name}`).toBe(
          false,
        )
      }
    }
  })

  it('refuses a body of nothing, and one that is not an object at all', () => {
    for (const verb of VERBS) {
      for (const body of [undefined, null, '', 0, [], 'park', { task: 'tade/x' }]) {
        expect(verb.read(body).ok, `${verb.name} took ${JSON.stringify(body)}`).toBe(false)
      }
    }
  })
})

describe('reading a body', () => {
  it('renames only an agent’s own branch', () => {
    const body = { ...PROJECT, task: 'tade/one', change: 'rename', branch: 'fix' }
    expect(BRANCH.read(body).ok).toBe(true)
    for (const change of ['switch', 'new', 'pull'])
      expect(BRANCH.read({ ...body, change }).ok, change).toBe(false)
    expect(BRANCH.read({ ...body, task: '' }).ok).toBe(false)
    expect(BRANCH.read({ ...body, task: 'other/one' }).ok).toBe(false)
    expect(BRANCH.read({ ...body, branch: '' }).ok).toBe(false)
  })

  it('refuses a field nobody declared, rather than ignoring it', () => {
    // Strict, so a crafted body cannot carry something along in the hope that
    // a later field name becomes meaningful.
    expect(PARK.read({ ...BODY, by: 'you' }).ok).toBe(false)
    expect(PARK.read({ ...BODY, scopes: ['steer'] }).ok).toBe(false)
  })

  it('refuses a task id that is not one', () => {
    for (const task of [
      '',
      'tade',
      '../../etc/passwd',
      'tade/../other',
      'tade/away/extra',
      'TADE/Away',
      'tade/away action',
    ]) {
      expect(PARK.read({ ...BODY, task }).ok, task).toBe(false)
    }
  })

  it('refuses a key that is not a key, and a revision that is not one', () => {
    for (const key of ['', 'short', 'a'.repeat(65), 'has space 1234567', 'a/../b1234567890']) {
      expect(PARK.read({ ...BODY, key }).ok, key).toBe(false)
    }
    expect(KEY.test('abcdefgh12345678')).toBe(true)
    for (const rev of [-1, 1.5, '4', null]) {
      expect(PARK.read({ ...BODY, rev }).ok, String(rev)).toBe(false)
    }
  })

  it('refuses a parked that is not a boolean, rather than taking it as one', () => {
    // `'false'`, `0` and `null` are all the shapes a loose parse reads as the
    // wrong answer, and the wrong answer here is parking work nobody parked.
    for (const parked of ['true', 'false', 0, 1, null]) {
      expect(PARK.read({ ...BODY, parked }).ok, String(parked)).toBe(false)
    }
  })

  it('carries the project out of the task id, which is the scope boundary', () => {
    expect(asked().project).toBe('tade')
  })
})

describe('what each verb will and will not read', () => {
  it('refuses an approval id that is empty or absurd, and a decision that is not a boolean', () => {
    // The id is **compared** and never parsed, so what is asked of it is only
    // that it is a string somebody could have been given. A missing one would
    // mean answering whichever approval happened to be waiting.
    expect(ANSWER.read({ ...EVERY, approval: 'req-1', allow: true }).ok).toBe(true)
    expect(ANSWER.read({ ...EVERY, approval: '', allow: true }).ok).toBe(false)
    expect(ANSWER.read({ ...EVERY, approval: 'a'.repeat(201), allow: true }).ok).toBe(false)
    expect(ANSWER.read({ ...EVERY, allow: true }).ok).toBe(false)
    for (const allow of ['true', 1, 0, null, undefined]) {
      expect(ANSWER.read({ ...EVERY, approval: 'req-1', allow }).ok, String(allow)).toBe(false)
    }
  })

  it('refuses a message of nothing, and one past the bound, and never truncates', () => {
    expect(STEER.read({ ...EVERY, said: 'try the other migration' }).ok).toBe(true)
    // Whitespace is nothing to say: a body of spaces delivered into a running
    // turn is a message an agent has to decide what to do with.
    for (const said of ['', ' ', '\n\t ', undefined, null, 4]) {
      expect(STEER.read({ ...EVERY, said }).ok, JSON.stringify(said)).toBe(false)
    }
    expect(STEER.read({ ...EVERY, said: 'x'.repeat(BOUNDS.said) }).ok).toBe(true)
    expect(STEER.read({ ...EVERY, said: 'x'.repeat(BOUNDS.said + 1) }).ok).toBe(false)
  })

  it('keeps a message exactly as it arrived, spaces and newlines and all', () => {
    // **Trimmed to decide, never trimmed to store.** `trim` answers whether
    // there is anything to say; what travels is what was typed, because a
    // message delivered with its indentation removed is a different message.
    const said = '  first line\n\n    indented  '
    const got = STEER.read({ ...EVERY, said })
    expect(got.ok && got.asked.payload).toBe(`said=${said}`)
  })

  it('takes the queue\u2019s own words and nothing else', () => {
    for (const change of ['pause', 'resume', 'start', 'wait', 'first']) {
      expect(QUEUE.read({ ...EVERY, change }).ok, change).toBe(true)
    }
    // `order` is the one a device may never ask for: it is a list of task
    // ids, and a list in a body could reorder work in a project this device
    // cannot see. `remove` is not a queue change at all.
    for (const change of ['order', 'remove', 'start ', 'Pause', '', null]) {
      expect(QUEUE.read({ ...EVERY, change }).ok, String(change)).toBe(false)
    }
    expect(QUEUE.read({ ...EVERY, change: 'order', order: ['app/one'] }).ok).toBe(false)
  })

  it('has no shape of a done body that means *do not*', () => {
    expect(DONE.read({ ...EVERY, confirm: true }).ok).toBe(true)
    // The literal is the point: `false`, `0` and a missing field all fail the
    // parse rather than quietly meaning no.
    for (const confirm of [false, 0, 1, 'true', 'yes', null, undefined]) {
      expect(DONE.read({ ...EVERY, confirm }).ok, String(confirm)).toBe(false)
    }
    // A summary is what it finished as, and having nothing to add is allowed.
    expect(DONE.read({ ...EVERY, confirm: true, summary: '' }).ok).toBe(true)
    expect(DONE.read({ ...EVERY, confirm: true, summary: 'x'.repeat(501) }).ok).toBe(false)
  })

  it('asks the same of removing an agent, which asking again does not undo', () => {
    expect(REMOVE.read({ ...EVERY, confirm: true }).ok).toBe(true)
    for (const confirm of [false, 'true', null, undefined]) {
      expect(REMOVE.read({ ...EVERY, confirm }).ok, String(confirm)).toBe(false)
    }
  })

  it('removes a tool server only on the owner’s literal second press', async () => {
    expect(DELETE.ownerOnly).toBe(true)
    const body = bodyFor(DELETE)
    expect(DELETE.read(body).ok).toBe(true)
    for (const confirm of [false, 0, 1, 'true', null, undefined]) {
      expect(DELETE.read({ ...body, confirm }).ok, String(confirm)).toBe(false)
    }
    let received: unknown = null
    const acting = actingStub({
      delete: (call) => {
        received = call
        return Promise.resolve<Outcome>({ did: true, rev: 'gone', said: 'removed' })
      },
    })
    const got = DELETE.read(body)
    if (!got.ok) throw new Error('the delete body did not parse')
    await got.asked.run(acting, { how: 'remote', device: '00112233445566aa' })
    expect(received).toEqual({ was: MACHINE.was, name: 'linear', confirm: true })
  })

  it('names a model, a level and an account, never a sentence', () => {
    // A name out of a list the machine offered, asked again at the act: the
    // body bounds its shape so nothing that reads as an instruction or a path
    // from the root can arrive in one.
    expect(MODEL.read({ ...EVERY, model: 'claude-opus-5' }).ok).toBe(true)
    for (const model of ['', '/etc/passwd', 'opus 5', '-rf', 'x'.repeat(201), 'a\nb']) {
      expect(MODEL.read({ ...EVERY, model }).ok, model).toBe(false)
    }
    expect(THINKING.read({ ...EVERY, level: 'xhigh' }).ok).toBe(true)
    for (const level of ['ultra', 'High', '', null]) {
      expect(THINKING.read({ ...EVERY, level }).ok, String(level)).toBe(false)
    }
    // Its own sign-in has no name of Tade's: the empty string, and only it.
    expect(ACCOUNT.read({ ...EVERY, account: '' }).ok).toBe(true)
    expect(ACCOUNT.read({ ...EVERY, account: 'sk-ant-api03 key' }).ok).toBe(false)
    expect(RENAME.read({ ...EVERY, title: '   ' }).ok).toBe(false)
    expect(RENAME.read({ ...EVERY, title: 'x'.repeat(BOUNDS.title + 1) }).ok).toBe(false)
    expect(START.read({ ...EVERY, prompt: 'do the work' }).ok).toBe(false)
  })

  it('changes a link’s model or thinking from a device, and never reads what it would do as a press', () => {
    const projects = verbFor('projects')
    const relink = { project: 'tade', row: 1, account: 'work', thinking: 'low' }
    const read = projects?.read({ ...MACHINE, press: { do: 'relink', ...relink, seen: 'it said' } })
    expect(read?.ok).toBe(true)
    expect(read?.ok && read.asked.said).toBe('changed a link’s model or thinking')
    // What it would do is a read (`says=`), never a verb.
    expect(projects?.read({ ...MACHINE, press: { do: 'says-relink', ...relink } }).ok).toBe(false)
    expect(projects?.read({ ...MACHINE, press: { do: 'relink', ...relink } }).ok).toBe(false)
    expect(
      projects?.read({
        ...MACHINE,
        press: { ...relink, do: 'relink', seen: 'x', thinking: 'ultra' },
      }).ok,
    ).toBe(false)
  })

  it('says what was asked for in Tade’s own words, never in the sender’s', () => {
    // **The `said` on an `Asked` is what goes in the journal and in the
    // receipt**, so a verb that put the message in it would put somebody's
    // typing into a record whose detail keys telemetry reads. Asserted of
    // every verb against every piece of free text any body carries.
    for (const verb of VERBS) {
      const got = verb.read(bodyFor(verb))
      if (!got.ok) throw new Error(`${verb.name} did not parse its own body`)
      expect(got.asked.said.length, verb.name).toBeGreaterThan(0)
      for (const words of TYPED) {
        expect(got.asked.said, `${verb.name} said ${words}`).not.toContain(words)
      }
    }
  })
})

describe('the lifecycle verbs', () => {
  it('has no shape of a stop or a close body that means *do not*', () => {
    // Two presses on the page and a literal here, for the two that cut off a
    // turn or take a project's own settings with it.
    for (const [verb, base] of [
      [STOP, EVERY],
      [CLOSE, PROJECT],
    ] as const) {
      expect(verb.read({ ...base, confirm: true }).ok, verb.name).toBe(true)
      for (const confirm of [false, 0, 1, 'true', null, undefined]) {
        expect(verb.read({ ...base, confirm }).ok, `${verb.name} ${String(confirm)}`).toBe(false)
      }
    }
  })

  it('names a project by the config\u2019s own rule for one, and never a path or a task', () => {
    for (const project of ['tade', 'my-app', 'a1']) {
      expect(CLOSE.read({ ...PROJECT, project, confirm: true }).ok, project).toBe(true)
    }
    // A path, a task id, a key path into the config and a name the config
    // would refuse: none of them is a project a device may name.
    for (const project of [
      '',
      '../tade',
      '/Users/someone/src/app',
      '~/src/app',
      'tade/away',
      'projects.tade.root',
      'Tade',
      '-tade',
      'tade app',
      'a'.repeat(201),
    ]) {
      expect(CLOSE.read({ ...PROJECT, project, confirm: true }).ok, project).toBe(false)
    }
    // And a project verb takes no task, so a body cannot carry both.
    expect(CLOSE.read({ ...PROJECT, confirm: true, task: 'tade/x' }).ok).toBe(false)
  })

  it('is about a task or a whole project, and says which', () => {
    expect(VERBS.filter((verb) => verb.on === 'project').map((verb) => verb.name)).toEqual([
      'close',
      'add',
      'queues',
      'clock',
      'decide',
      'check',
      'overrule',
      'merge',
      'comment',
      'save',
      'agent',
      'timer',
      'retell',
      'branch',
      'proposal',
      'schedule',
      'hush',
      'where',
      'discard',
      'push',
      'approve',
      'resolve',
    ])
    expect(VERBS.filter((verb) => verb.on === 'machine').map((verb) => verb.name)).toEqual([
      'question',
      'set',
      'note',
      'tool',
      'update',
      'reload',
      'chat',
      'open',
      'enable',
      'connect',
      'delete',
      'later',
      'seen',
      'dismiss',
      'todo',
      'todoadd',
      'todochange',
      'hand',
      'leftovers',
      'finished',
      'quit',
      'server',
      'run',
      'thread',
      'channel',
      'threadagent',
      'channelmodel',
      'channelanswers',
      'catchup',
      'accounts',
      'projects',
    ])
    const got = CLOSE.read({ ...PROJECT, confirm: true })
    if (!got.ok) throw new Error('that body did not parse')
    // The target is the project, and the task is empty: a project is not a
    // task, and nothing downstream may read one as if it were.
    expect(got.asked.task).toBe('')
    expect(got.asked.project).toBe('tade')
    expect(targetOf(got.asked)).toBe('tade')
    expect(boundTo('00112233445566aa', got.asked)).toBe('00112233445566aa\nclose\ntade\nclose')
  })

  it('binds a key to the target, so one project\u2019s close is not another\u2019s', () => {
    const one = CLOSE.read({ ...PROJECT, project: 'tade', confirm: true })
    const two = CLOSE.read({ ...PROJECT, project: 'shop', confirm: true })
    if (!one.ok || !two.ok) throw new Error('those bodies did not parse')
    expect(boundTo('00112233445566aa', one.asked)).not.toBe(boundTo('00112233445566aa', two.asked))
  })

  it('reaches the verb\u2019s own method, with the provenance carried in', async () => {
    const calls: { verb: string; call: unknown; from: From }[] = []
    const record =
      (verb: string) =>
      (call: unknown, from: From): Promise<Outcome> => {
        calls.push({ verb, call, from })
        return Promise.resolve({ did: true, rev: 'x', said: verb })
      }
    const acting = actingStub({
      stop: record('stop'),
      close: record('close'),
    })
    const from: From = { how: 'remote', device: '00112233445566aa' }
    for (const verb of [STOP, CLOSE]) {
      const got = verb.read(bodyFor(verb))
      if (!got.ok) throw new Error(`${verb.name} did not parse`)
      await got.asked.run(acting, from)
    }
    expect(calls).toEqual([
      { verb: 'stop', call: { task: EVERY.task, was: 'p0', confirm: true }, from },
      { verb: 'close', call: { project: 'tade', was: 'o1.c0', confirm: true }, from },
    ])
  })
})

describe('the Desk\u2019s verbs', () => {
  it('moves one piece to before another of the same project, and never names a list', () => {
    expect(PLACE.read({ ...EVERY, from: 0, before: '' }).ok).toBe(true)
    // Another project's queue is another order; itself is nowhere to go.
    for (const before of ['shop/away-projection', EVERY.task, 'tade', '../tade/x', null]) {
      expect(PLACE.read({ ...EVERY, from: 0, before }).ok, String(before)).toBe(false)
    }
    for (const from of [-1, 1.5, '3', null, undefined, 1e6]) {
      expect(PLACE.read({ ...EVERY, from, before: '' }).ok, String(from)).toBe(false)
    }
    expect(PLACE.read({ ...EVERY, from: 0, before: '', order: ['tade/x'] }).ok).toBe(false)
  })

  it('takes work to do whole, in the sender\u2019s words, and nothing beside them', () => {
    const words = '  first line\n\n    indented  '
    const got = ADD.read({ ...PROJECT, words })
    expect(got.ok && got.asked.payload).toBe(`words=${words}`)
    expect(ADD.read({ ...PROJECT, words: 'x'.repeat(BOUNDS.words) }).ok).toBe(true)
    for (const wrong of ['', ' \n ', 'x'.repeat(BOUNDS.words + 1), null, 4]) {
      expect(ADD.read({ ...PROJECT, words: wrong }).ok, String(wrong).slice(0, 20)).toBe(false)
    }
    // What its agent is started with is the project's own answer, never a body's.
    for (const name of ['harness', 'model', 'effort', 'done', 'produces', 'after', 'slug', 'by']) {
      expect(ADD.read({ ...PROJECT, words: 'do it', [name]: 'x' }).ok, name).toBe(false)
    }
  })

  it('takes what the work needs of a machine, spelled as machines spell their labels', () => {
    const got = ADD.read({ ...PROJECT, words: 'build the app', needs: ['os-macos', 'xcode'] })
    // Bound to the key with the words, so other needs under one key are another act.
    expect(got.ok && got.asked.payload).toBe('words=build the app\nneeds=os-macos,xcode')
    expect(ADD.read({ ...PROJECT, words: 'do it', needs: [] }).ok).toBe(true)
    for (const wrong of [['os:macos'], ['Xcode'], [''], 'xcode', Array(33).fill('l')]) {
      expect(ADD.read({ ...PROJECT, words: 'do it', needs: wrong }).ok, String(wrong)).toBe(false)
    }
  })

  it('pauses or resumes, and has no third word', () => {
    for (const change of ['start', 'remove', 'order', 'Pause', '', null]) {
      expect(QUEUES.read({ ...PROJECT, change }).ok, String(change)).toBe(false)
      expect(CLOCK.read({ ...PROJECT, clock: 'a', change }).ok, String(change)).toBe(false)
    }
    expect(QUEUES.read({ ...PROJECT, change: 'resume' }).ok).toBe(true)
    expect(CLOCK.read({ ...PROJECT, clock: '', change: 'pause' }).ok).toBe(false)
    expect(CLOCK.read({ ...PROJECT, clock: 'x'.repeat(201), change: 'pause' }).ok).toBe(false)
  })

  it('saves all of a file where it is still the blob that was shown, and nothing else', () => {
    const body = bodyFor(SAVE)
    const ok = (over: object) => SAVE.read({ ...body, ...over }).ok
    expect(ok({})).toBe(true)
    // A task's own tree, an emptied file, and as much as may be opened.
    expect(ok({ task: 'tade/plan' })).toBe(true)
    expect(ok({ text: '' })).toBe(true)
    expect(ok({ text: 'x'.repeat(SOURCE_MOST) })).toBe(true)
    for (const [field, value] of [
      ['text', 'x'.repeat(SOURCE_MOST + 1)],
      ['text', 'é'.repeat(SOURCE_MOST / 2 + 1)],
      ['text', 'a\r\nb'],
      ['text', 'a\0b'],
      ['was', 'p0'],
      ['was', 'B'.repeat(40)],
      ['task', 'shop/plan'],
      ['path', '../x'],
      ['path', '.git/config'],
      ['path', '/etc/passwd'],
      ['path', 'a//b'],
      ['path', ''],
    ] as const)
      expect(ok({ [field]: value }), `${field} ${value.slice(0, 20)}`).toBe(false)
    for (const more of ['mode', 'create', 'append', 'from', 'confirm'])
      expect(ok({ [more]: 'x' }), more).toBe(false)
    // The words are bound, so other words under one key are another act; the
    // journal says which file and never what is in it.
    const got = SAVE.read(body)
    if (!got.ok) throw new Error('that body did not parse')
    expect(got.asked.payload).toBe('task=\npath=src/a.ts\ntext=the file typed\n')
    expect(got.asked.said).toBe('saved src/a.ts')
    const other = SAVE.read({ ...body, text: 'other\n' })
    expect(other.ok && boundTo('00112233445566aa', other.asked)).not.toBe(
      boundTo('00112233445566aa', got.asked),
    )
  })

  it('takes a body as long as all of a file only for a save, and every comment of a review', () => {
    const route = ACTS.find((one) => one.verb === 'save')
    expect(route?.most).toBe(SAVE_BODY_MOST)
    // Every byte of a file escaped, at its longest, still fits.
    expect(JSON.stringify({ text: '\u0001'.repeat(SOURCE_MOST) }).length).toBeLessThan(
      SAVE_BODY_MOST,
    )
    expect(ACTS.find((one) => one.verb === 'review')?.most).toBe(REVIEW_BODY_MOST)
    expect(ACTS.find((one) => one.verb === 'annotate')?.most).toBe(ANNOTATE_BODY_MOST)
    for (const one of ACTS)
      if (!['save', 'review', 'annotate'].includes(one.verb ?? ''))
        expect(one.most, one.name).toBeUndefined()
    expect(SAVE_BODY_MOST).toBeGreaterThan(BODY_MAX)
    // Every comment there may be, each with as long a path and as many words as it may have.
    const most = {
      ...BODIES.review,
      comments: Array.from({ length: REVIEW_MOST }, (_, n) => ({
        path: `${'d/'.repeat(999)}${n}`,
        line: 9_999_999,
        side: 'old',
        commit: 'f'.repeat(40),
        words: n === 0 ? '\u0001'.repeat(BOUNDS.review) : '',
      })),
    }
    expect(JSON.stringify(most).length).toBeLessThan(REVIEW_BODY_MOST)
    // And every passage there may be, all of it escaped.
    const passages = {
      ...BODIES.annotate,
      passages: Array.from({ length: REVIEW_MOST }, (_, n) => ({
        passage: n === 0 ? '\u0001'.repeat(BOUNDS.said) : `p${n}`,
        words: n === 0 ? '\u0001'.repeat(BOUNDS.said) : 'w',
      })),
    }
    expect(JSON.stringify(passages).length).toBeLessThan(ANNOTATE_BODY_MOST)
  })

  it('sends a document’s comments as passages and words, and says only how many', () => {
    const body = bodyFor(ANNOTATE)
    const got = ANNOTATE.read(body)
    if (!got.ok) throw new Error('comments on a document were refused')
    expect(got.asked.verb).toBe('annotate')
    expect(got.asked.task).toBe(EVERY.task)
    expect(got.asked.said).toBe('sent its agent 2 comments on its document')
    const calls: unknown[] = []
    void got.asked.run(
      actingStub({
        annotate: (call) => {
          calls.push(call)
          return Promise.resolve({ did: true, rev: 'r', said: 'sent' })
        },
      }),
      { how: 'remote', device: '00112233445566aa' },
    )
    expect(calls).toEqual([
      {
        task: EVERY.task,
        was: EVERY.was,
        name: 'plan.md',
        written: body.written,
        passages: body.passages,
      },
    ])
    // Other words are another act.
    const other = ANNOTATE.read({
      ...body,
      passages: [{ ...(body.passages as object[])[0], words: 'x' }],
    })
    expect(other.ok && boundTo('00112233445566aa', other.asked)).not.toBe(
      boundTo('00112233445566aa', got.asked),
    )
    const one = (over: object) => ({ ...(body.passages as object[])[0], ...over })
    const long = 'w'.repeat(BOUNDS.said)
    const refused = [
      [],
      [one({ passage: '  ' })],
      [one({ words: '\n' })],
      [one({ passage: 'a\u001b[2Jb' })],
      [one({ path: 'plan.md' })],
      // One comment a passage: two on one are one changed.
      [one({}), one({ words: 'again' })],
      Array.from({ length: REVIEW_MOST + 1 }, (_, n) => one({ passage: `p${n}` })),
      Array.from({ length: 5 }, (_, n) =>
        one({ passage: `${n}${long}`.slice(0, BOUNDS.said), words: long }),
      ),
    ]
    expect(5 * 2 * BOUNDS.said).toBeGreaterThan(ANNOTATE_MOST)
    for (const passages of refused) expect(ANNOTATE.read({ ...body, passages }).ok).toBe(false)
    for (const over of [{ name: '' }, { written: -1 }, { written: 1.5 }, { name: 'x'.repeat(301) }])
      expect(ANNOTATE.read({ ...body, ...over }).ok, JSON.stringify(over)).toBe(false)
  })

  it('sends a review’s comments where each is and as typed, and says only how many', () => {
    const body = bodyFor(REVIEW)
    const got = REVIEW.read(body)
    if (!got.ok) throw new Error('a review was refused')
    expect(got.asked.verb).toBe('review')
    expect(got.asked.task).toBe(EVERY.task)
    expect(got.asked.said).toBe('sent its agent 2 comments on its change')
    expect(got.asked.said).not.toContain('typed')
    const calls: unknown[] = []
    void got.asked.run(
      actingStub({
        review: (call) => {
          calls.push(call)
          return Promise.resolve({ did: true, rev: 'r', said: 'sent' })
        },
      }),
      { how: 'remote', device: '00112233445566aa' },
    )
    expect(calls).toEqual([{ task: EVERY.task, was: EVERY.was, comments: body.comments }])
    // Other words are another act; the same words in another order of keys are not.
    const other = REVIEW.read({
      ...body,
      comments: [{ ...(body.comments as object[])[0], words: 'x' }],
    })
    expect(other.ok && boundTo('00112233445566aa', other.asked)).not.toBe(
      boundTo('00112233445566aa', got.asked),
    )
    const comment = (over: object) => ({ ...(body.comments as object[])[0], ...over })
    const refused = [
      [],
      [comment({ line: 0 })],
      [comment({ side: 'both' })],
      [comment({ commit: 'HEAD' })],
      [comment({ path: '../outside.ts' })],
      [comment({ path: '.git/config' })],
      [comment({ words: '   ' })],
      [comment({ hunk: ['+source'] })],
      // One comment a line: two on one are one changed, as the window keeps them.
      [comment({}), comment({ words: 'again' })],
      Array.from({ length: REVIEW_MOST + 1 }, (_, n) => comment({ line: n + 1 })),
      Array.from({ length: 5 }, (_, n) => comment({ line: n + 1, words: 'w'.repeat(BOUNDS.said) })),
    ]
    for (const comments of refused) expect(REVIEW.read({ ...body, comments }).ok).toBe(false)
  })

  it('writes a comment as it was typed, bound to its review, conversation and account', () => {
    const body = bodyFor(COMMENT)
    const ok = (over: object) => COMMENT.read({ ...body, ...over }).ok
    expect(ok({})).toBe(true)
    expect(ok({ thread: '' })).toBe(true)
    expect(ok({ words: 'a\tb\nc \u{1f44d}' })).toBe(true)
    for (const words of [
      '',
      ' \n',
      'x'.repeat(BOUNDS.comment + 1),
      'a\0b',
      'a\u001b[2Jb',
      'a\rb',
      7,
    ])
      expect(ok({ words }), JSON.stringify(words).slice(0, 20)).toBe(false)
    for (const as of ['', 'mo na', 'mona\n', 'x'.repeat(101)]) expect(ok({ as }), as).toBe(false)
    for (const thread of ['a b', 'x'.repeat(201), null]) expect(ok({ thread })).toBe(false)
    for (const review of [0, -1, 1.5, '412']) expect(ok({ review })).toBe(false)
    for (const more of ['approve', 'resolve', 'event', 'confirm', 'task', 'was2'])
      expect(ok({ [more]: 'x' }), more).toBe(false)
    // What a receipt binds the key to, with the screen it was pressed on: each change is another act.
    const bound = (over: object) => {
      const got = COMMENT.read({ ...body, ...over })
      return got.ok ? `${boundTo('00112233445566aa', got.asked)}\n${got.asked.was}` : null
    }
    const all = [
      {},
      { words: 'other' },
      { words: 'the words typed ' },
      { thread: '' },
      { review: 9 },
      { as: 'lee' },
      { was: 'c9' },
      { thread: '', words: 'PRRT_x' },
    ]
    expect(new Set(all.map(bound)).size).toBe(all.length)
    // No passkey of its own (two doors): its door asked it, at the login.
    expect(COMMENT).not.toHaveProperty('proof')
  })

  it('decides about a document of that project, by a word and never a path', () => {
    const body = bodyFor(DECIDE)
    for (const decision of ['answer', 'approve', 'nothing']) {
      expect(DECIDE.read({ ...body, decision }).ok, decision).toBe(true)
    }
    for (const decision of ['merge', 'Approve', '', null]) {
      expect(DECIDE.read({ ...body, decision }).ok, String(decision)).toBe(false)
    }
    // An answer is words; the other two may be a button alone.
    for (const said of ['', '  ', undefined]) {
      expect(DECIDE.read({ ...body, decision: 'answer', said }).ok).toBe(false)
      expect(DECIDE.read({ ...body, decision: 'nothing', said }).ok).toBe(true)
    }
    expect(DECIDE.read({ ...body, said: 'x'.repeat(BOUNDS.said + 1) }).ok).toBe(false)
    expect(DECIDE.read({ ...body, task: 'shop/plan' }).ok).toBe(false)
    expect(DECIDE.read({ ...body, name: '' }).ok).toBe(false)
    // Another document, another decision and other words are each another act.
    const bound = (over: object) => {
      const got = DECIDE.read({ ...body, ...over })
      return got.ok ? boundTo('00112233445566aa', got.asked) : null
    }
    const all = [{}, { name: 'b.md' }, { decision: 'nothing' }, { said: 'the first' }].map(bound)
    expect(new Set(all).size).toBe(4)
  })

  it('reaches its own method, with the press\u2019s key where the machine writes it down', async () => {
    const calls: { verb: string; call: unknown }[] = []
    const record = (verb: string) => (call: unknown) => {
      calls.push({ verb, call })
      return Promise.resolve<Outcome>({ did: true, rev: 'x', said: verb })
    }
    const acting = actingStub({
      place: record('place'),
      add: record('add'),
      queues: record('queues'),
      clock: record('clock'),
      decide: record('decide'),
    })
    for (const verb of [PLACE, ADD, QUEUES, CLOCK, DECIDE]) {
      const got = verb.read(bodyFor(verb))
      if (!got.ok) throw new Error(`${verb.name} did not parse`)
      await got.asked.run(acting, { how: 'remote', device: '00112233445566aa' })
    }
    expect(calls).toEqual([
      {
        verb: 'place',
        call: { task: EVERY.task, was: 'p0', from: 3, before: 'tade/away-projection' },
      },
      {
        verb: 'add',
        call: {
          project: 'tade',
          was: 'o1.c0',
          words: 'write the migration notes',
          asked: PROJECT.key,
        },
      },
      { verb: 'queues', call: { project: 'tade', was: 'o1.c0', change: 'pause' } },
      {
        verb: 'clock',
        call: { project: 'tade', was: 'o1.c0', clock: 'tade-nightly', change: 'pause' },
      },
      {
        verb: 'decide',
        call: {
          project: 'tade',
          was: 'o1.c0',
          task: 'tade/plan',
          name: 'plan.md',
          decision: 'approve',
          said: 'the second one',
        },
      },
    ])
  })
})

describe('what a key is bound to', () => {
  it('is the device, the verb, the target and the payload, and nothing else', () => {
    const bound = boundTo('00112233445566aa', asked())
    expect(bound).toBe('00112233445566aa\npark\ntade/away-action-gate\nparked=true')
  })

  it('is the same for two bodies that differ only in how they were written', () => {
    // The canonical form is built from the parsed fields, so key order and
    // whitespace cannot make one act look like two — and `rev`, which is about
    // the screen rather than about the act, is deliberately not in it.
    const one = boundTo('00112233445566aa', asked({ rev: 4 }))
    const two = boundTo('00112233445566aa', asked({ rev: 9 }))
    expect(one).toBe(two)
  })

  it('differs for a different device, task, verb or payload', () => {
    const mine = boundTo('00112233445566aa', asked())
    expect(boundTo('00112233445566bb', asked())).not.toBe(mine)
    expect(boundTo('00112233445566aa', asked({ parked: false }))).not.toBe(mine)
    expect(boundTo('00112233445566aa', asked({ task: 'tade/away-projection' }))).not.toBe(mine)
  })
})

describe('what running one reaches', () => {
  it('is the verb\u2019s own method, with the provenance carried in', async () => {
    const calls: { call: ParkCall; from: From }[] = []
    const acting: WebActing = actingStub({
      park: (call, from) => {
        calls.push({ call, from })
        return Promise.resolve<Outcome>({ did: true, rev: 'p1', said: 'set aside' })
      },
    })
    await asked().run(acting, { how: 'remote', device: '00112233445566aa' })
    expect(calls).toEqual([
      {
        call: { task: 'tade/away-action-gate', was: 'p0', parked: true },
        from: { how: 'remote', device: '00112233445566aa' },
      },
    ])
  })
})

describe('the route table', () => {
  it('has no acting route at all until a person turns it on', () => {
    // **Read-only enforced by absence, and this is the assertion of it.** Not
    // "the route refuses", which a bug can get past — there is no route, so a
    // crafted call is the `404` of a path nobody built.
    // The machine's own routes are in every table and none is an acting route
    // (`MACHINE`), and nor is connecting a source, this machine's alone (`CONNECTS`).
    expect(routesFor({ ...BASE, acting: false })).toEqual([
      ...ROUTES,
      ...MACHINE_ROUTES,
      ...CONNECTS,
    ])
    expect(routeFor('POST', '/api/act/park', routesFor({ ...BASE, acting: false }))).toBeNull()
    expect(routeFor('POST', '/api/act/park', routesFor({ ...BASE, acting: true }))).not.toBeNull()
  })

  it('has one path per verb, each carrying its own scope', () => {
    expect(ACTS.map((route) => route.path)).toEqual([
      '/api/act/park',
      '/api/act/answer',
      '/api/act/steer',
      '/api/act/hurry',
      '/api/act/queue',
      '/api/act/done',
      '/api/act/stop',
      '/api/act/close',
      '/api/act/start',
      '/api/act/remove',
      '/api/act/rename',
      '/api/act/model',
      '/api/act/thinking',
      '/api/act/account',
      '/api/act/budget',
      '/api/act/place',
      '/api/act/add',
      '/api/act/queues',
      '/api/act/clock',
      '/api/act/decide',
      '/api/act/question',
      '/api/act/check',
      '/api/act/overrule',
      '/api/act/merge',
      '/api/act/comment',
      '/api/act/save',
      '/api/act/review',
      '/api/act/annotate',
      '/api/act/set',
      '/api/act/note',
      '/api/act/tool',
      '/api/act/update',
      '/api/act/reload',
      '/api/act/chat',
      '/api/act/open',
      '/api/act/enable',
      '/api/act/connect',
      '/api/act/delete',
      '/api/act/agent',
      '/api/act/timer',
      '/api/act/retell',
      '/api/act/branch',
      '/api/act/proposal',
      '/api/act/later',
      '/api/act/seen',
      '/api/act/dismiss',
      '/api/act/todo',
      '/api/act/todoadd',
      '/api/act/todochange',
      '/api/act/hand',
      '/api/act/leftovers',
      '/api/act/finished',
      '/api/act/quit',
      '/api/act/schedule',
      '/api/act/hush',
      '/api/act/where',
      '/api/act/discard',
      '/api/act/server',
      '/api/act/run',
      '/api/act/push',
      '/api/act/approve',
      '/api/act/resolve',
      '/api/act/thread',
      '/api/act/channel',
      '/api/act/threadagent',
      '/api/act/channelmodel',
      '/api/act/channelanswers',
      '/api/act/catchup',
      '/api/act/accounts',
      '/api/act/projects',
    ])
    for (const route of ACTS) {
      expect(route.method).toBe('POST')
      expect(route.mutates).toBe(true)
      // Never public and never the pairing route: both would take the whole
      // credential layer off a verb.
      expect(route.public).toBeUndefined()
      expect(route.opens).toBeUndefined()
      const verb = verbFor(route.verb ?? '')
      expect(verb?.needs).toBe(route.needs)
    }
  })

  it('answers nothing for a verb that is not in the table, under any method', () => {
    const table = routesFor({ ...BASE, acting: true })
    for (const path of ['/api/act', '/api/act/', '/api/act/exec', '/api/act/park/extra']) {
      expect(routeFor('POST', path, table), path).toBeNull()
    }
    // And not under another method either: a `GET` of a verb is a `404` rather
    // than a `405`, because a `405` says the path is real.
    expect(routeFor('GET', '/api/act/park', table)).toBeNull()
    expect(routeFor('DELETE', '/api/act/park', table)).toBeNull()
  })

  it('takes no path, no command and no setting, in either table', () => {
    // The shape of every `never remote` line, asserted as the absence of a
    // parameter it could arrive in, in the reading table and the
    // acting one alike: a route with a `path`, `file`, `dir`, `cmd` or `setting`
    // parameter is the one that turns a verb into arbitrary execution.
    for (const route of [...ROUTES, ...ACTS]) {
      for (const name of [':path', ':file', ':dir', ':cmd', ':command', ':setting', ':key']) {
        expect(route.path.includes(name), `${route.name} ${name}`).toBe(false)
      }
    }
  })
})

describe('a task’s own revision', () => {
  it('is one rule, so the two sides cannot disagree', () => {
    expect(taskRev(facts())).toBe(taskRev(facts()))
    expect(taskRev(facts({ parked: true }))).not.toBe(taskRev(facts({ parked: false })))
  })

  it('moves when any one thing a verb assumes moves, and for nothing else', () => {
    // **The whole of what belongs in a revision, asserted field by field.** A
    // field here that no verb assumes would refuse acts that are perfectly
    // current every time a figure moved; a thing a verb assumes and that is
    // *not* here is a replay nothing refuses. Both failures are silent, which
    // is why this is a table rather than a sentence.
    const base = taskRev(facts())
    for (const moved of [
      { parked: true },
      { approval: true },
      { question: true },
      { agents: 1 },
      { finished: true },
      { queue: 'ready' },
      { lane: 'running' },
      { lane: 'stopped' },
      { starts: 1 },
    ] as const) {
      expect(taskRev(facts(moved)), JSON.stringify(moved)).not.toBe(base)
    }
  })

  it('tells one run of a task\u2019s agent from the next, which is what refuses a stale stop', () => {
    // Stop, open again, and the lane is running exactly as it was: only the
    // count of starts says this is a different agent from the one the screen
    // was of — so a captured stop replayed after its receipt is gone meets a
    // revision that moved, rather than stopping the agent somebody opened.
    const before = taskRev(facts({ lane: 'running', starts: 1 }))
    const after = taskRev(facts({ lane: 'running', starts: 2 }))
    expect(after).not.toBe(before)
  })

  it('reads nine agents and ten as the same answer', () => {
    // A count in a revision is about *whether what you saw is still true*, and
    // a task with nine agents and one with ten are the same answer to every
    // verb there is. Capped, so a number nobody acts on cannot churn one.
    expect(taskRev(facts({ agents: 9 }))).toBe(taskRev(facts({ agents: 10 })))
    expect(taskRev(facts({ agents: 1 }))).not.toBe(taskRev(facts({ agents: 2 })))
  })

  it('fits what a caller may echo back', () => {
    // `Was` is 64 characters. A revision over the bound would be one no device
    // could ever send back, which reads as every act being refused.
    const longest = taskRev(
      facts({ agents: 9, queue: 'scheduled', parked: true, lane: 'stopped', starts: 1e9 }),
    )
    expect(longest.length).toBeLessThanOrEqual(64)
    expect(projectRev({ open: true, changes: 1e9 }).length).toBeLessThanOrEqual(64)
  })
})

describe('a queue\u2019s revision and a schedule\u2019s', () => {
  it('moves with each pause and resume, so a replayed one is told from a fresh ask', () => {
    for (const rev of [
      (paused: boolean, n: number) => queueRev({ paused, changes: n }),
      (paused: boolean, n: number) => clockRev({ paused, times: n }),
    ]) {
      expect(rev(true, 1)).not.toBe(rev(false, 1))
      // Paused, resumed and paused again: paused as it was, and not the same.
      expect(rev(true, 3)).not.toBe(rev(true, 1))
      expect(rev(false, 0)).toBe(rev(false, 0))
      expect(rev(true, 1e9).length).toBeLessThanOrEqual(64)
    }
  })
})

describe('a project\u2019s own revision', () => {
  it('moves when it opens or closes, and with every line about where it lives', () => {
    // Close it, open it again, and it is open exactly as it was: only the
    // count of lines says it is not the project the screen was of, so a
    // captured close replayed later is refused rather than closing it again.
    const open = projectRev({ open: true, changes: 0 })
    expect(projectRev({ open: false, changes: 0 })).not.toBe(open)
    expect(projectRev({ open: true, changes: 2 })).not.toBe(open)
    expect(projectRev({ open: true, changes: 0 })).toBe(open)
  })
})

describe('answering what an agent put up in its lane', () => {
  it('is no verb: an older page’s reply is never read as one', () => {
    expect(verbFor('reply')).toBeNull()
  })
})

describe('allowing an approval for the rest of its task', () => {
  const body = { ...EVERY, approval: 'req-1', allow: true }

  it('is read, so a press for it is refused in words rather than as malformed', () => {
    const got = ANSWER.read({ ...body, always: 'task' })
    expect(got.ok).toBe(true)
    // A different payload from a yes once, so one key never stands for both.
    const once = ANSWER.read(body)
    if (!got.ok || !once.ok) throw new Error('answer did not parse')
    expect(got.asked.payload).not.toBe(once.asked.payload)
  })

  it('is refused whole, and never carried out as a yes once', async () => {
    let answered = 0
    const acting = actingStub({
      answer: () => {
        answered += 1
        return Promise.resolve({ did: true, rev: 'x', said: 'allowed' })
      },
    })
    const got = ANSWER.read({ ...body, always: 'task' })
    if (!got.ok) throw new Error('answer did not parse')
    const run = got.asked.run(acting, { how: 'remote', device: '00112233445566aa' })
    await expect(run).rejects.toBeInstanceOf(NotOffered)
    await expect(run).rejects.toThrow(ALWAYS_NOT_KEPT)
    expect(answered).toBe(0)
  })

  it('is only beside a yes, and only for a task', () => {
    expect(ANSWER.read({ ...body, allow: false, always: 'task' }).ok).toBe(false)
    expect(ANSWER.read({ ...body, always: 'session' }).ok).toBe(false)
    expect(ANSWER.read({ ...body, always: true }).ok).toBe(false)
  })
})
