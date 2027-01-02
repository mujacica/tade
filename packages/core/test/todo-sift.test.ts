import { describe, expect, it } from 'vitest'
import { NO_PROJECT, OPEN_TODOS, siftedWhose, siftsTodos, siftTodos } from '../src/todo-sift.ts'
import type { Todo } from '../src/todos.ts'

// What each filter over the list of every to-do leaves.

const now = Date.parse('2026-12-31T09:00:00.000Z')
const todo = (id: string, over: Partial<Todo> = {}): Todo => ({
  id,
  kind: 'yours',
  asked: id,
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
  todo('Call the bank'),
  todo('Refund the order', { projects: ['shop'] }),
  todo('Ship the page', {
    projects: ['web', 'shop'],
    confirmed: { at: '2026-12-30T10:00:00.000Z', by: 'you' },
  }),
  todo('Renew it', { with: 'northwind', until: now + 86_400_000 }),
]
const talks = [
  { id: '@tade', name: 'Tade', projects: ['web'] },
  { id: 'northwind', name: 'Northwind', projects: ['shop'] },
]
const left = (sift: Parameters<typeof siftTodos>[1], among = talks) =>
  siftTodos(items, sift, { now, talks: among }).map((one) => one.asked)

describe('siftTodos', () => {
  it('leaves everything, in its order, where nothing is narrowed', () => {
    expect(left({})).toEqual(items.map((one) => one.asked))
    expect(left({ q: '  ', part: '', project: '', whose: '' })).toHaveLength(4)
  })

  it('wants every word somewhere in the item, whatever its case, and what its row says', () => {
    expect(left({ q: 'ORDER refund' })).toEqual(['Refund the order'])
    expect(left({ q: 'order bank' })).toEqual([])
    expect(left({ q: 'web' })).toEqual(['Ship the page'])
    const said = (one: Todo) => (one.until === null ? '' : 'back Fri 1 Jan')
    expect(siftTodos(items, { q: 'back jan' }, { now, talks, said })).toEqual([items[3]])
  })

  it('narrows to a project, or to what is about none', () => {
    expect(left({ project: 'shop' })).toEqual(['Refund the order', 'Ship the page'])
    expect(left({ project: NO_PROJECT })).toEqual(['Call the bank', 'Renew it'])
  })

  it('narrows to one part, or to everything not over', () => {
    expect(left({ part: 'later' })).toEqual(['Renew it'])
    expect(left({ part: 'done' })).toEqual(['Ship the page'])
    expect(left({ part: OPEN_TODOS })).toEqual(['Call the bank', 'Refund the order', 'Renew it'])
  })

  it('narrows to one orchestrator’s list, and not at all where there is only one', () => {
    expect(left({ whose: 'northwind' })).toEqual(['Refund the order', 'Ship the page', 'Renew it'])
    expect(left({ whose: '@tade' })).toEqual(['Call the bank', 'Ship the page'])
    expect(left({ whose: 'northwind' }, [])).toHaveLength(4)
  })
})

describe('whether a filter is on', () => {
  it('is no for blanks and for whose with one orchestrator', () => {
    expect(siftsTodos({ q: ' ' }, talks)).toBe(false)
    expect(siftsTodos({ whose: 'northwind' }, [])).toBe(false)
    expect(siftsTodos({ whose: 'northwind' }, talks)).toBe(true)
    expect(siftsTodos({ part: 'done' }, [])).toBe(true)
  })

  it('puts what is added from a narrowed list on that orchestrator’s, Tade’s being the default', () => {
    expect(siftedWhose({ whose: 'northwind' }, talks)).toBe('northwind')
    expect(siftedWhose({ whose: '@tade' }, talks)).toBeUndefined()
    expect(siftedWhose({ whose: 'northwind' }, [])).toBeUndefined()
  })
})
