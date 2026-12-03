import { describe, expect, it } from 'vitest'
import { filterSaid, HOME, inFilter, pathOf, placeOf, toggled } from '../src/assets/next/place.js'

// Where the Desk is, in the address and back.

const at = (path: string) =>
  placeOf(path.slice(path.indexOf('?') === -1 ? path.length : path.indexOf('?')))

describe('the Desk’s address', () => {
  it('is the same place, read back', () => {
    const places = [
      HOME,
      { ...HOME, view: 'queue', projects: ['harbor-web'] },
      { ...HOME, projects: ['a b', 'é&=?#/%'], machines: ['', 'cellar'], byProject: true },
      { ...HOME, task: 'tade/fix/one', machine: 'cellar' },
      { ...HOME, task: 'ask:github:12', projects: ['tade'] },
      { ...HOME, view: 'settings', at: 'agents/one two', machines: ['cellar'] },
      { ...HOME, view: 'projects' },
      { ...HOME, view: 'project', project: 'a b/c', machines: ['cellar'] },
      { ...HOME, view: 'project', project: 'tade', task: 'tade/fix' },
    ]
    for (const place of places) expect(at(pathOf(place)), pathOf(place)).toEqual(place)
  })

  it('is short, and nothing where nothing is picked', () => {
    expect(pathOf(HOME)).toBe('/next')
    expect(pathOf({ ...HOME, task: 'tade/fix', machines: [''] })).toBe('/next?m=~&t=tade/fix')
  })

  it('is one address for one filter, whatever order it was ticked in', () => {
    const one = pathOf({ ...HOME, projects: ['b', 'a'] })
    expect(one).toBe(pathOf({ ...HOME, projects: toggled(['a'], 'b') }))
    expect(toggled(['a', 'b'], 'a')).toEqual(['b'])
  })

  it('leaves out what it does not know', () => {
    expect(placeOf('?v=spend&by=size&t=&p=&zz=1')).toEqual(HOME)
    // A project's name means something on a project's screen, and nowhere else.
    expect(placeOf('?v=queue&j=tade')).toEqual({ ...HOME, view: 'queue' })
    expect(placeOf('?v=project&j=')).toEqual({ ...HOME, view: 'projects' })
    expect(pathOf({ ...HOME, project: 'tade' })).toBe('/next')
  })
})

describe('the filter', () => {
  const row = (project: string, machine = '') => ({ project, machine })

  it('lets everything in where nothing is picked', () => {
    expect(inFilter(HOME, row('any', 'cellar'))).toBe(true)
  })

  it('lets in what is in one of the projects and on one of the machines', () => {
    const place = { ...HOME, projects: ['a', 'b'], machines: [''] }
    expect(inFilter(place, row('a'))).toBe(true)
    expect(inFilter(place, row('b'))).toBe(true)
    expect(inFilter(place, row('c'))).toBe(false)
    expect(inFilter(place, row('a', 'cellar'))).toBe(false)
  })

  it('says itself in words', () => {
    expect(filterSaid(HOME)).toBe('All projects, all machines')
    expect(filterSaid({ ...HOME, projects: ['a', 'b'] })).toBe('Only a, b')
    expect(filterSaid({ ...HOME, machines: ['', 'cellar'] })).toBe(
      'All projects on this machine, cellar',
    )
    expect(filterSaid({ ...HOME, projects: ['a'], machines: ['cellar'] })).toBe('Only a on cellar')
  })
})
