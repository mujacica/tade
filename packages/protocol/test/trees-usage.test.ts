import { describe, expect, it } from 'vitest'
import { treeAsked } from '../src/trees.ts'
import { usageAsked } from '../src/usage.ts'

// What a `tree` and a `usage` read may ask, before anything reads it: a tree
// named by `task` and never by the query, and the Spend panel's own tabs.

const ask = (task: string, query: string, n: number | null = null) => ({ task, query, n })

describe('a tree read, as it is asked', () => {
  it('names the tree by its task, and the rest is the route’s own query', () => {
    const one = treeAsked(ask('app/a', 'kind=log&check=tests&log=r1'))
    expect(one).toMatchObject({ kind: 'log', project: 'app', task: 'app/a' })
    expect(one?.rest.toString()).toBe('check=tests&log=r1')
    expect(treeAsked(ask('app', 'kind=reviews'))).toMatchObject({ project: 'app', task: '' })
  })

  it('refuses a kind it has not, a tree in the query, a task’s own review, and an event', () => {
    for (const [task, query] of [
      ['app', 'kind=folder'],
      ['app', 'kind=checks&kind=log'],
      ['app/a', 'kind=checks&project=web'],
      ['app/a', 'kind=checks&task=web/b'],
      ['app/a', 'kind=review&number=1'],
      ['../etc', 'kind=checks'],
      ['App', 'kind=checks'],
    ] as const)
      expect(treeAsked(ask(task, query)), `${task} ${query}`).toBeNull()
    expect(treeAsked(ask('app', 'kind=checks', 1))).toBeNull()
  })
})

describe('a usage read, as it is asked', () => {
  it('is the panel’s first tab where nothing is said', () => {
    expect(usageAsked(ask('here', ''))).toEqual({ window: '7d', by: 'agent' })
    expect(usageAsked(ask('here', 'window=all&by=model'))).toEqual({ window: 'all', by: 'model' })
  })

  it('refuses a tab the panel has not, anything else in the query, and a task', () => {
    for (const query of ['window=year', 'by=harness', 'window=7d&window=30d', 'x=1'])
      expect(usageAsked(ask('here', query)), query).toBeNull()
    expect(usageAsked(ask('app/a', ''))).toBeNull()
    expect(usageAsked(ask('here', '', 0))).toBeNull()
  })
})
