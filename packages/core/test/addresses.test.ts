import { describe, expect, it } from 'vitest'
import {
  type Addressed,
  addressedBy,
  addressPath,
  findingAbout,
  linkTo,
  waitingAddressed,
} from '../src/addresses.ts'

// What a listener reads is the path decoded whole (`@tade/web`'s `pathOf`).
const read = (path: string) => addressedBy(decodeURIComponent(path))

describe('an address for everything', () => {
  const every: Addressed[] = [
    { kind: 'task', task: 'tade/fix-login' },
    { kind: 'document', task: 'tade/plan', name: 'plan.md' },
    { kind: 'document', task: 'tade/plan', name: 'notes/day one.md' },
    { kind: 'inbox', key: 'approval:tade/fix:call_12' },
    { kind: 'inbox', key: 'asked:q-1' },
    { kind: 'finding', key: 'tade/fix:test_missing@abc123' },
    { kind: 'finding', key: 'tade:tade/fix:secrets@0a1b..2c3d' },
  ]

  it('comes back from its own path, whatever is in a name', () => {
    for (const one of every) expect(read(addressPath(one))).toEqual(one)
  })

  it('keeps every part one part of the path on the wire', () => {
    expect(addressPath({ kind: 'task', task: 'tade/fix' })).toBe('/t/tade/fix')
    expect(addressPath({ kind: 'document', task: 'tade/p', name: 'a/b.md' })).toBe(
      '/d/tade/p/a%2Fb.md',
    )
    expect(addressPath({ kind: 'inbox', key: 'held:tade/fix' })).toBe('/i/held%3Atade%2Ffix')
  })

  it('is a link at an origin, with the machine that holds it where that is another', () => {
    const task: Addressed = { kind: 'task', task: 'tade/fix' }
    expect(linkTo('https://tade.example.com/', task)).toBe('https://tade.example.com/t/tade/fix')
    expect(linkTo('http://localhost:7777', task, 'dev_1')).toBe(
      'http://localhost:7777/t/tade/fix?m=dev_1',
    )
  })

  it('names nothing for a path that is not one', () => {
    for (const path of [
      '/',
      '/t',
      '/t/tade',
      '/t/tade/fix/more',
      '/t/../fix',
      '/d/tade/fix',
      '/d/tade/fix/../x',
      '/i/',
      '/x/a/b',
      't/tade/fix',
    ])
      expect(addressedBy(path), path).toBeNull()
  })

  it('says whose a finding is', () => {
    expect(findingAbout('tade/fix:test_missing@abc')).toEqual({ project: 'tade', task: 'tade/fix' })
    expect(findingAbout('tade:main:test_missing@abc')).toEqual({ project: 'tade', task: '' })
    expect(findingAbout('nothing')).toBeNull()
  })

  it('gives a document waiting its own address, never the path in its key', () => {
    const named = (task: string, path: string) => `${task}:${path.split('/').at(-1)}`
    expect(
      waitingAddressed(
        { key: 'doc:tade/plan:/home/me/.tade/plan.md', kind: 'document', task: 'tade/plan' },
        named,
      ),
    ).toEqual({ kind: 'document', task: 'tade/plan', name: 'tade/plan:plan.md' })
    expect(
      waitingAddressed({ key: 'document:tade/plan', kind: 'document', task: 'tade/plan' }, named),
    ).toEqual({ kind: 'task', task: 'tade/plan' })
    expect(waitingAddressed({ key: 'red:tade/fix', kind: 'red', task: 'tade/fix' }, named)).toEqual(
      {
        kind: 'inbox',
        key: 'red:tade/fix',
      },
    )
  })
})
