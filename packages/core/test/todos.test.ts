import { describe, expect, it } from 'vitest'
import type { TadeEvent } from '../src/events.ts'
import { HELD_ON } from '../src/stopped.ts'
import {
  openProjectsOf,
  REMINDER_READS,
  remindersIn,
  TODO_READS,
  todoAskedBy,
  todoDue,
  todoMarks,
  todoNamed,
  todoOpen,
  todoPart,
  todosFrom,
  todosIn,
  todosInOrder,
  todosLeftOutSaid,
  todoTitle,
} from '../src/todos.ts'

// The to-do list is a fold over the journal: every piece of work asked for is
// an item, every stage after it a line Tade already wrote, and the person's
// tick the one line that is theirs.

let seq = 0
const at = (minute: number) => new Date(Date.UTC(2026, 11, 30, 9, minute)).toISOString()
const line = (
  type: string,
  task: string | null,
  minute: number,
  detail: Record<string, unknown> = {},
): TadeEvent =>
  ({
    seq: ++seq,
    ts: at(minute),
    type,
    urgency: 'notable',
    task,
    lane: null,
    run: null,
    detail,
  }) as TadeEvent

describe('todosFrom', () => {
  it('makes one item per piece of work asked for, newest first, in the words it was asked in', () => {
    const items = todosFrom([
      line('task_created', 'app/login', 0, {
        intent_spoken: 'Fix the login\nit drops the session',
      }),
      line('task_created', 'shop/refunds', 5, { intent_spoken: 'Refunds', by: 'orchestrator' }),
    ])
    expect(items.map((one) => one.id)).toEqual(['shop/refunds', 'app/login'])
    expect(items[1]?.asked).toBe('Fix the login\nit drops the session')
    expect(items[1]?.project).toBe('app')
    expect(todoTitle(items[1] ?? ({} as never))).toBe('Fix the login')
    expect(todoAskedBy(items[0] ?? ({} as never))).toBe('orchestrator')
    expect(items.every((one) => one.work[0]?.stage === 'asked' && one.confirmed === null)).toBe(
      true,
    )
  })

  it('follows the work through working, finished, tested and merged, saying only what is so', () => {
    const [item] = todosFrom([
      line('task_created', 'app/login', 0, { intent_spoken: 'Fix it' }),
      line('run_started', 'app/login', 1),
      line('check_ran', 'app/login', 2, { check: 'tests', state: 'failed' }),
      line('check_ran', 'app/login', 3, { check: 'tests', state: 'passed' }),
      line('check_ran', 'app/login', 3, { check: 'types', state: 'passed' }),
      line('task_done', 'app/login', 4, { by: 'agent', summary: 'fixed' }),
      line('review_settled', 'app/login', 5, { state: 'merged', url: 'https://x/1' }),
    ])
    expect(item?.work[0]?.stage).toBe('finished')
    expect(item?.work[0]?.finished).toEqual({ at: at(4), by: 'agent', summary: 'fixed' })
    expect(item?.work[0]?.tested).toBe('passed')
    expect(item?.work[0]?.reviewed).toEqual({ state: 'merged', url: 'https://x/1' })
    expect(item && todoMarks(item)).toEqual(['finished', 'tested', 'merged'])
    // Merged and green is not the person saying it is what they wanted.
    expect(item?.confirmed).toBeNull()
    expect(item && todoOpen(item)).toBe(true)
  })

  it('reads a check run in a shared checkout by whose it says it was', () => {
    const [item] = todosFrom([
      line('task_created', 'app/login', 0, {}),
      line('check_ran', null, 1, { by: 'app/login', check: 'tests', state: 'failed' }),
    ])
    expect(item?.work[0]?.tested).toBe('failed')
    expect(item && todoMarks(item)).toContain('checks red')
  })

  it('never calls work tested that no check ran on', () => {
    const [item] = todosFrom([
      line('task_created', 'app/login', 0, {}),
      line('check_ran', 'app/login', 1, { check: 'tests', state: 'skipped' }),
    ])
    expect(item?.work[0]?.tested).toBeNull()
  })

  it('takes the tick from the person, and back when the work starts again', () => {
    const ticked = [
      line('task_created', 'app/login', 0, {}),
      line('task_done', 'app/login', 1, { by: 'agent' }),
      line('todo_confirmed', 'app/login', 2, { confirmed: true, by: 'you' }),
    ]
    expect(todosFrom(ticked)[0]?.confirmed).toEqual({ at: at(2), by: 'you' })
    expect(todoOpen(todosFrom(ticked)[0] ?? ({} as never))).toBe(false)
    const again = [...ticked, line('run_started', 'app/login', 3, { told: true })]
    expect(todosFrom(again)[0]?.confirmed).toBeNull()
    expect(todosFrom(again)[0]?.work[0]?.stage).toBe('working')
    const untick = [...ticked, line('todo_confirmed', 'app/login', 4, { confirmed: false })]
    expect(todosFrom(untick)[0]?.confirmed).toBeNull()
  })

  it('keeps a request open when its task is removed with nothing built, until it is ticked', () => {
    const gone = [
      line('task_created', 'app/login', 0, {}),
      line('run_started', 'app/login', 1),
      line('run_exited', 'app/login', 2),
      line('task_removed', 'app/login', 3, {}),
    ]
    const [item] = todosFrom(gone)
    expect(item && todoMarks(item)).toEqual(['removed', 'not built'])
    expect(item && todoOpen(item)).toBe(true)
    const [ticked] = todosFrom([...gone, line('todo_confirmed', 'app/login', 4, {})])
    expect(ticked && todoOpen(ticked)).toBe(false)
  })

  it('takes built work off the open list once it is removed, started again since or not', () => {
    for (const again of [[], [line('run_started', 'app/login', 2)]]) {
      const [item] = todosFrom([
        line('task_created', 'app/login', 0, {}),
        line('task_done', 'app/login', 1, { by: 'agent' }),
        ...again,
        line('task_removed', 'app/login', 3, {}),
      ])
      expect(item && todoMarks(item)).toEqual(['removed'])
      expect(item && todoOpen(item)).toBe(false)
    }
  })

  // 30 Dec: #107 merged, its agent never said it was done, and the list read `working` for hours.
  it('is finished once its review merged, whatever its agent said or was woken for after', () => {
    const landed = [
      line('task_created', 'app/login', 0, {}),
      line('run_started', 'app/login', 1),
      line('review_settled', 'app/login', 2, { state: 'merged', url: 'https://x/1' }),
    ]
    expect(todosFrom(landed).map(todoMarks)).toEqual([['finished', 'merged']])
    const woken = [...landed, line('run_started', 'app/login', 3)]
    expect(todosFrom(woken).map(todoMarks)).toEqual([['working', 'merged']])
    const over = [...woken, line('run_exited', 'app/login', 4)]
    expect(todosFrom(over).map(todoMarks)).toEqual([['finished', 'merged']])
  })

  it('says an agent that ended without finishing stopped, and closed unmerged is not built', () => {
    const [item] = todosFrom([
      line('task_created', 'app/login', 0, {}),
      line('run_started', 'app/login', 1),
      line('review_settled', 'app/login', 2, { state: 'closed', url: 'https://x/1' }),
      line('run_exited', 'app/login', 3),
    ])
    expect(item && todoMarks(item)).toEqual(['stopped', 'review closed'])
    expect(item?.work[0]?.built).toBe(false)
  })

  it('puts what is done last, each part newest first', () => {
    const items = todosFrom([
      line('task_created', 'app/old', 0, {}),
      line('task_created', 'app/ticked', 1, {}),
      line('todo_confirmed', 'app/ticked', 2, {}),
      line('task_created', 'app/new', 3, {}),
    ])
    expect(todosInOrder(items, Date.parse(at(9))).map((one) => one.id)).toEqual([
      'app/new',
      'app/old',
      'app/ticked',
    ])
  })

  it('leaves out a proposal nobody started, and lists it once it runs', () => {
    const made = line('task_created', 'app/ci-red', 0, { proposed: true, title: 'CI red' })
    expect(todosFrom([made])).toEqual([])
    expect(todosFrom([made, line('run_started', 'app/ci-red', 1)])).toHaveLength(1)
  })

  it('ignores lines about work it has no item for, and lines with no task', () => {
    expect(
      todosFrom([
        line('task_done', 'app/old', 0, {}),
        line('todo_confirmed', 'app/old', 1, {}),
        line('check_ran', null, 2, { by: 'unknown' }),
      ]),
    ).toEqual([])
  })

  it('reads every kind of line it folds, so a caller asking TODO_READS misses nothing', () => {
    for (const type of [
      'task_created',
      'run_started',
      'box_started',
      'turn_started',
      'run_exited',
      'lane_exited',
      'agent_closed',
      'task_done',
      'todo_confirmed',
    ])
      expect(TODO_READS).toContain(type)
  })
})

describe('to-dos whose projects are closed', () => {
  it('distinguishes an unknown project list from a real empty one', () => {
    expect(openProjectsOf({}, undefined)).toBeNull()
    expect(openProjectsOf({}, false)).toBeNull()
    expect(openProjectsOf({}, true)).toEqual(new Set())
    expect(openProjectsOf({ app: {} }, undefined)).toEqual(new Set(['app']))
  })

  const mine = line('todo_added', null, 8, { todo: 'todo:mine', words: 'Call me', by: 'you' })

  it('leaves out every item whose projects are all closed, and says how many', () => {
    const events = [
      line('task_created', 'closed/a', 0, {}),
      line('task_created', 'closed/b', 1, {}),
      mine,
    ]
    const all = todosFrom(events)
    const shown = todosFrom(events, new Set())
    expect(shown.map((one) => one.id)).toEqual(['todo:mine'])
    expect(todosLeftOutSaid(all.length - shown.length)).toBe('2 to-dos left out in closed projects')
    expect(todosLeftOutSaid(0)).toBe('')
  })

  it('keeps an item with one of two projects open, and leaves it out when both are closed', () => {
    const events = [
      said(0, 'Fix it everywhere'),
      started('closed/a', 1, 'Fix it everywhere'),
      started('open/b', 2, 'Fix it everywhere'),
    ]
    expect(todosFrom(events, new Set(['open']))).toHaveLength(1)
    expect(todosFrom(events, new Set(['another']))).toEqual([])
    expect(todosFrom(events, new Set(['closed', 'open']))).toHaveLength(1)
  })

  it('puts an item back exactly as it was when its project opens again', () => {
    const events = [line('task_created', 'closed/a', 0, { intent_spoken: 'Fix it' })]
    const before = todosFrom(events)[0]
    expect(todosFrom(events, new Set())).toEqual([])
    expect(todosFrom(events, new Set(['closed']))).toEqual([before])
  })

  it('never leaves out an item about no project', () => {
    const events = [line('task_created', 'closed/a', 0, {}), mine]
    const shown = todosFrom(events, new Set())
    expect(shown.map((one) => one.id)).toEqual(['todo:mine'])
    expect(shown[0]?.projects).toEqual([])
  })

  it('says waiting to start, not Working, for asked work in an open project', () => {
    const events = [line('task_created', 'open/a', 0, {})]
    const [waiting] = todosFrom(events, new Set(['open']))
    expect(waiting && todoPart(waiting, Date.parse(at(9)))).toBe('look')
    expect(waiting && todoMarks(waiting)).toEqual(['waiting to start'])
    const [working] = todosFrom([...events, line('run_started', 'open/a', 1)], new Set(['open']))
    expect(working && todoPart(working, Date.parse(at(9)))).toBe('working')
  })
})

describe('an agent opened again after it finished', () => {
  const done = [
    line('task_created', 'app/login', 0, {}),
    line('run_started', 'app/login', 1, { told: true }),
    line('turn_started', 'app/login', 1),
    line('task_done', 'app/login', 2, { by: 'agent', summary: 'fixed' }),
  ]
  const finished = { at: at(2), by: 'agent', summary: 'fixed' }

  it('is still finished, in the words it finished with, where it was only opened', () => {
    for (const detail of [{}, { back: true }]) {
      const opened = [...done, line('run_started', 'app/login', 3, detail)]
      expect(todosFrom(opened)[0]?.work[0]).toMatchObject({ stage: 'finished', finished })
      const ended = [...opened, line('run_exited', 'app/login', 4)]
      expect(todosFrom(ended)[0]?.work[0]).toMatchObject({ stage: 'finished', finished })
    }
  })

  it('is working once it is told something or a turn begins, and keeps what it said', () => {
    const told = [...done, line('run_started', 'app/login', 3, { told: true })]
    const turned = [
      ...done,
      line('run_started', 'app/login', 3),
      line('turn_started', 'app/login', 4),
    ]
    for (const again of [told, turned])
      expect(todosFrom(again)[0]?.work[0]).toMatchObject({ stage: 'working', finished })
  })

  it('takes back a tick given while it was only open, once it works again', () => {
    const ticked = [
      ...done,
      line('run_started', 'app/login', 3),
      line('todo_confirmed', null, 4, { todo: 'app/login', confirmed: true }),
    ]
    expect(todosFrom(ticked)[0]?.confirmed).not.toBeNull()
    const again = [...ticked, line('turn_started', 'app/login', 5)]
    expect(todosFrom(again)[0]?.confirmed).toBeNull()
  })
})

describe('an agent nobody saw end', () => {
  const working = [
    line('task_created', 'app/login', 0, {}),
    line('run_started', 'app/login', 1, { told: true }),
  ]
  const gone = (reason: string | null, lane = 'app/login/agent') => ({
    ...line('lane_exited', 'app/login', 2, reason === null ? { code: 0 } : { reason }),
    lane,
  })
  const stageOf = (events: TadeEvent[]) => todosFrom(events)[0]?.work[0]?.stage

  it('stopped where its lane was found gone or it was closed by itself, and is still open', () => {
    for (const end of [
      gone('gone: lanes do not outlive Tade under this driver'),
      line('agent_closed', 'app/login', 2, { idle_ms: 1 }),
    ]) {
      expect(stageOf([...working, end])).toBe('stopped')
      expect(todosFrom([...working, end]).map(todoOpen)).toEqual([true])
    }
  })

  it('is working where only its view ended, or a lane beside it', () => {
    expect(stageOf([...working, gone(HELD_ON)])).toBe('working')
    expect(stageOf([...working, gone(null)])).toBe('working')
    expect(stageOf([...working, gone('gone', 'app/login/shell')])).toBe('working')
  })

  it('is working again once it is started again or a turn of it begins', () => {
    const stopped = [...working, gone('gone: lanes do not outlive Tade under this driver')]
    for (const type of ['run_started', 'turn_started'])
      expect(stageOf([...stopped, line(type, 'app/login', 3)])).toBe('working')
  })

  it('stays finished where it had finished', () => {
    const done = [...working, line('task_done', 'app/login', 1, { by: 'agent' })]
    expect(stageOf([...done, line('agent_closed', 'app/login', 2)])).toBe('finished')
  })
})

describe('todosIn', () => {
  it('is every item for null, and those in the projects named otherwise', () => {
    const items = todosFrom([
      line('task_created', 'app/a', 0, {}),
      line('task_created', 'shop/b', 1, {}),
      line('task_created', 'docs/c', 2, {}),
    ])
    expect(todosIn(items, null)).toHaveLength(3)
    expect(todosIn(items, new Set(['app', 'shop'])).map((one) => one.id)).toEqual([
      'shop/b',
      'app/a',
    ])
  })
})

const said = (minute: number, words: string) => line('said', null, minute, { text: words })
const started = (task: string, minute: number, words: string, more: object = {}) =>
  line('task_created', task, minute, { intent_spoken: words, by: 'orchestrator', ...more })

describe('one instruction is one item', () => {
  it('is one item for the words of one message, whatever it was split into', () => {
    const items = todosFrom([
      said(0, 'The checkout is broken on a phone, fix it everywhere'),
      started('app/checkout', 1, 'The checkout is broken on a phone'),
      started('shop/totals', 2, 'the checkout is  broken on a phone'),
    ])
    expect(items).toHaveLength(1)
    expect(items[0]?.work.map((one) => one.task)).toEqual(['app/checkout', 'shop/totals'])
    expect(items[0]?.projects).toEqual(['app', 'shop'])
    expect(items[0]?.said?.words).toContain('everywhere')
    expect(items[0] && todoMarks(items[0])).toEqual(['0 of 2 finished', '2 waiting to start'])
  })

  it('keeps two requests of one message, and the same words said twice, apart', () => {
    const one = todosFrom([
      said(0, 'Fix the login. And update the docs'),
      started('app/login', 1, 'Fix the login'),
      started('app/docs', 1, 'update the docs'),
    ])
    expect(one).toHaveLength(2)
    const twice = todosFrom([
      said(0, 'Fix the login'),
      started('app/login', 1, 'Fix the login'),
      said(5, 'Fix the login'),
      started('app/login-2', 6, 'Fix the login'),
    ])
    expect(twice).toHaveLength(2)
  })

  it('groups work with no message only under one plan, and says the message is not there', () => {
    const items = todosFrom([
      started('app/a', 1, 'Fix the login', { effort: 'login' }),
      started('shop/a', 1, 'Fix the login', { effort: 'login' }),
      started('app/b', 2, 'Fix the login'),
    ])
    expect(items.map((one) => one.work.length).sort()).toEqual([1, 2])
    expect(items.every((one) => todoMarks(one).includes('message not found'))).toBe(true)
  })

  it('folds what an agent started under the instruction it came out of, and never counts it', () => {
    const items = todosFrom([
      said(0, 'Fix the login'),
      started('app/login', 1, 'Fix the login'),
      line('task_created', 'app/test', 2, { intent_spoken: 'Add a test', by: 'agent:app/login' }),
      line('task_created', 'app/lost', 3, { intent_spoken: 'Odd job', by: 'agent:app/gone' }),
    ])
    const [lost, login] = items
    expect(login?.work.map((one) => one.task)).toEqual(['app/login'])
    expect(login?.followUps.map((one) => one.task)).toEqual(['app/test'])
    expect(lost?.kind).toBe('agents')
    expect(lost && todoPart(lost, 0)).toBe('agents')
  })

  it('is not kept open by a task removed before it ran, once another of it was built', () => {
    const made = [
      said(0, 'Fix the login'),
      started('app/login', 1, 'Fix the login'),
      started('app/login-2', 2, 'Fix the login'),
      line('task_removed', 'app/login', 3),
    ]
    const built = [
      line('run_started', 'app/login-2', 4),
      line('task_done', 'app/login-2', 5, { by: 'agent' }),
    ]
    const removed = line('task_removed', 'app/login-2', 6)
    const open = (events: TadeEvent[]) => todosFrom(events).map(todoOpen)
    expect(open([...made, ...built, removed])).toEqual([false])
    // Nothing here ticks it: that stays the person's.
    expect(todosFrom([...made, ...built, removed])[0]?.confirmed).toBeNull()
    // The one that was built is still there to look at.
    expect(open([...made, ...built])).toEqual([true])
    // Nothing was built, whether the other one ran or not.
    expect(open([...made, removed])).toEqual([true])
    expect(open([...made, line('run_started', 'app/login-2', 4), removed])).toEqual([true])
    // The removed one did run, on a machine or in a box, and came to nothing.
    for (const type of ['run_started', 'box_started']) {
      const ran = [...made.slice(0, 3), line(type, 'app/login', 2), ...made.slice(3)]
      expect(open([...ran, ...built, removed])).toEqual([true])
    }
  })

  it('is ticked by old ticks once every row of it was, and unticked by more work for it', () => {
    const made = [
      said(0, 'Fix the login'),
      started('app/login', 1, 'Fix the login'),
      started('shop/login', 1, 'Fix the login'),
      line('todo_confirmed', 'app/login', 2, { confirmed: true, by: 'you' }),
    ]
    expect(todosFrom(made)[0]?.confirmed).toBeNull()
    const all = [...made, line('todo_confirmed', 'shop/login', 3, { confirmed: true, by: 'you' })]
    expect(todosFrom(all)[0]?.confirmed).not.toBeNull()
    const now = [...made, line('todo_confirmed', null, 4, { todo: 'app/login', confirmed: true })]
    expect(todosFrom(now)[0]?.confirmed).not.toBeNull()
    const more = [...now, started('docs/login', 5, 'Fix the login', { todo: 'app/login' })]
    expect(todosFrom(more)).toHaveLength(1)
    expect(todosFrom(more)[0]?.confirmed).toBeNull()
  })

  it('stays ticked where an agent known to be at work carries on', () => {
    const ticked = [
      said(0, 'Fix the login'),
      started('app/login', 1, 'Fix the login'),
      line('run_started', 'app/login', 2),
      line('todo_confirmed', null, 3, { todo: 'app/login', confirmed: true }),
      line('run_exited', 'app/login', 4),
      line('run_started', 'app/login', 5),
    ]
    expect(todosFrom(ticked)[0]?.confirmed).not.toBeNull()
    const again = [
      ...ticked,
      line('task_done', 'app/login', 6),
      line('run_started', 'app/login', 7),
    ]
    expect(todosFrom(again)[0]?.confirmed).toBeNull()
  })
})

describe('one of their own', () => {
  const now = Date.parse(at(30))
  const mine = line('todo_added', null, 0, { todo: 'todo:1', words: 'Call the shop', by: 'you' })

  it('has no agent, and is theirs until it is given to Tade', () => {
    const [item] = todosFrom([mine])
    expect(item).toMatchObject({ id: 'todo:1', kind: 'yours', work: [], project: '' })
    expect(item && todoPart(item, now)).toBe('yours')
    const [given] = todosFrom([
      mine,
      said(1, `Call the shop ${todoNamed('todo:1')}`),
      started('app/shop', 2, 'Call the shop'),
    ])
    expect(given).toMatchObject({ id: 'todo:1', kind: 'yours' })
    expect(given?.work.map((one) => one.task)).toEqual(['app/shop'])
  })

  it('is later until its time, then due at the top, and gone from there once ticked', () => {
    const later = line('todo_changed', null, 1, { todo: 'todo:1', until: now })
    const [item] = todosFrom([mine, later])
    if (item === undefined) throw new Error('no item')
    expect([todoPart(item, now - 1), todoPart(item, now)]).toEqual(['later', 'look'])
    expect(todoDue(item, now)).toBe(true)
    expect(remindersIn([mine, later])).toEqual([
      { id: 'todo:1', words: 'Call the shop', project: '', until: now },
    ])
    const ticked = line('todo_confirmed', null, 2, { todo: 'todo:1', confirmed: true })
    expect(remindersIn([mine, later, ticked])).toEqual([])
    expect(REMINDER_READS).toContain('todo_confirmed')
  })
})
