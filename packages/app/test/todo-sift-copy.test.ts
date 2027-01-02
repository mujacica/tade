import {
  NO_PROJECT,
  OPEN_TODOS,
  siftTodos,
  type Todo,
  type TodoSift,
  todoMarks,
  todoOpen,
  todoPart,
} from '@tade/core'
import { describe, expect, it } from 'vitest'
import * as its from '../../web/src/assets/next/todo-sift.js'

// The away view's page is browser code and imports nothing of core's, so it has a copy of the
// filter: the two leave the same items of one list, whatever it is narrowed by.

/** Its two names for what is no project's and no part's, which its typings leave out. */
const page = its as typeof its & { NO_PROJECT: string; OPEN: string }

const now = Date.parse('2026-12-31T09:00:00.000Z')
const todo = (id: string, over: Partial<Todo> = {}): Todo => ({
  id,
  kind: 'yours',
  asked: `Do ${id}`,
  by: 'you',
  at: '2026-12-30T09:00:00.000Z',
  said: null,
  project: '',
  projects: [],
  work: [],
  followUps: [],
  until: null,
  confirmed: null,
  ...over,
})
const items = [
  todo('bank'),
  todo('refund', { projects: ['shop'] }),
  todo('page', {
    projects: ['web', 'shop'],
    confirmed: { at: '2026-12-30T10:00:00.000Z', by: 'you' },
  }),
  todo('renew', { with: 'northwind', until: now + 86_400_000 }),
]
const talks = [
  { id: '@tade', name: 'Tade', projects: ['web'] },
  { id: 'northwind', name: 'Northwind', projects: ['shop'] },
]
/** An item as `/api/todos` sends it, as far as the filter reads. */
const sent = items.map((one) => ({
  ...one,
  task: one.id,
  marks: todoMarks(one),
  part: todoPart(one, now),
  open: todoOpen(one),
  asks: null,
}))

describe('the page’s copy of the to-do filter', () => {
  it('names no project and open the same', () => {
    expect([page.NO_PROJECT, page.OPEN]).toEqual([NO_PROJECT, OPEN_TODOS])
  })

  it.each<TodoSift>([
    {},
    { q: 'DO refund' },
    { q: 'shop' },
    { q: 'nowhere' },
    { project: 'shop' },
    { project: NO_PROJECT },
    { part: OPEN_TODOS },
    { part: 'done' },
    { part: 'later' },
    { part: 'yours', q: 'bank' },
    { whose: '@tade' },
    { whose: 'northwind' },
    { whose: 'northwind', project: 'shop', part: OPEN_TODOS },
  ])('leaves the same for %j', (sift) => {
    for (const among of [talks, []]) {
      const theirs = page.siftTodos(sent, sift, among, now) as { id: string }[]
      expect(theirs.map((one) => one.id)).toEqual(
        siftTodos(items, sift, { now, talks: among }).map((one) => one.id),
      )
    }
  })
})
