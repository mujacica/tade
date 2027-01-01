import { agent, only } from '../../web/test/desk-plan-world.ts'
import { initialState, type TaskSnapshot, withProjects, withTasks } from '../src/model.ts'

// The same made-up rows as the window and the away view's page each get them: what
// `plan-page.test.ts` holds the two plans together by, and `browser-plan.ts` takes pictures of.

/** Each task, whether it started, and what it waits on. */
export type Row = [name: string, started: boolean, on: string[]]
const idOf = (name: string) => (name.includes('/') ? name : `app/${name}`)

export function both(rows: Row[]) {
  const why = (on: string) => `after ${on}`
  const state = withTasks(
    { ...withProjects(initialState(), ['app', 'api']), project: 'app' },
    rows.map(([name, started, on]): TaskSnapshot => {
      const after = on.map((one) => ({ task: idOf(one), why: why(one) }))
      return started
        ? { task: idOf(name), state: 'working', lane: `${idOf(name)}/agent`, waitsOn: after }
        : {
            task: idOf(name),
            state: 'queued',
            queued: {
              state: { kind: 'waiting', on: after.map((one) => one.task) },
              after,
              prompt: '',
              touches: [],
              at: null,
            },
          }
    }),
  )
  const made = only(
    rows
      .filter(([, started]) => !started)
      .map(([name, , on]) => ({
        task: idOf(name),
        state: { kind: 'waiting' as const, on: on.map(idOf) },
        waitsOn: on.map((one) => ({ task: idOf(one), why: why(one) })),
      })),
    rows
      .filter(([, started]) => started)
      .map(([name, , on]) =>
        agent(name, [], { waitsOn: on.map((one) => ({ task: idOf(one), why: why(one) })) }),
      ),
  )
  return { state: { ...state, project: 'app' }, page: made.rows, input: made.input }
}

export const CASES: [string, Row[]][] = [
  [
    'nothing waiting',
    [
      ['a', true, []],
      ['b', true, []],
    ],
  ],
  [
    'one chain of 5, two of it started',
    [
      ['a', true, []],
      ['b', true, ['a']],
      ['c', false, ['b']],
      ['d', false, ['c', 'a']],
      ['e', false, ['d']],
    ],
  ],
  [
    '20 waiting on one',
    [
      ['first', true, []],
      ...Array.from({ length: 20 }, (_, i): Row => [`w${i}`, false, ['first']]),
    ],
  ],
  [
    '60 in several chains',
    Array.from(
      { length: 60 },
      (_, i): Row => [`t${i}`, i % 12 < 4, i % 12 === 0 ? [] : [`t${i - 1}`]],
    ),
  ],
  [
    'a wait on a task that is gone',
    [
      ['a', true, []],
      ['b', false, ['a', 'gone']],
    ],
  ],
]
