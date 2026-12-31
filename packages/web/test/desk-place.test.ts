import { describe, expect, it } from 'vitest'
import {
  crossPlace,
  filterSaid,
  HOME,
  inFilter,
  onCard,
  onTimeline,
  pathOf,
  placeAt,
  placeOf,
  threadsUp,
  timelinePlace,
  toggled,
} from '../src/assets/next/place.js'

// Where the Desk is, in the address and back.

const at = (path: string) =>
  placeOf(path.slice(path.indexOf('?') === -1 ? path.length : path.indexOf('?')))

describe('the Desk’s address', () => {
  it('is the same place, read back', () => {
    const places = [
      HOME,
      { ...HOME, view: 'project', project: 'harbor-web', projects: ['harbor-web'] },
      { ...HOME, projects: ['a b', 'é&=?#/%'], byProject: true },
      { ...HOME, task: 'tade/fix/one' },
      { ...HOME, task: 'ask:github:12', projects: ['tade'] },
      { ...HOME, view: 'settings', at: 'agents/one two' },
      { ...HOME, view: 'projects' },
      { ...HOME, view: 'project', project: 'a b/c' },
      { ...HOME, view: 'machine' },
      { ...HOME, view: 'project', project: 'tade', task: 'tade/fix' },
    ]
    for (const place of places) expect(at(pathOf(place)), pathOf(place)).toEqual(place)
  })

  it('goes up from a thread to its channel, then to the channels asked for by name', () => {
    const thread = { ...HOME, view: 'threads', of: 'channel:a', at: 'topic:b' }
    const channel = threadsUp(thread)
    expect(pathOf(channel)).toBe('/?v=threads&w=channel:a')
    const list = threadsUp(channel)
    expect(pathOf(list)).toBe('/?v=threads&list=1')
    expect(at('/?v=threads&list=1')).toEqual(list)
    // The channels are only themselves: an address that names one says no list.
    expect(pathOf({ ...list, of: 'channel:a' })).toBe('/?v=threads&w=channel:a')
    // A thread whose link named no channel is the channels' next.
    expect(threadsUp({ ...thread, of: '' })).toEqual(list)
  })

  it('holds the Inbox item on the card, and only on the Inbox with no agent open', () => {
    const card = { ...HOME, item: 'doc:tade/plan:plan.md', projects: ['tade'] }
    expect(at(pathOf(card))).toEqual(card)
    expect(onCard(card)).toBe(true)
    expect(pathOf({ ...HOME, item: 'tade/fix' })).toBe('/?i=tade/fix')
    // An agent open, or another screen, is not the card: `i` there is nothing.
    expect(placeOf('?t=tade/fix&i=tade/other').item).toBeNull()
    expect(placeOf('?v=docs&i=tade/other').item).toBeNull()
    expect(pathOf({ ...HOME, view: 'docs', item: 'tade/fix' })).toBe('/?v=docs')
    expect(onCard(HOME)).toBe(false)
  })

  it('holds an agent’s Timeline, and is the list of projects where it names nobody', () => {
    const place = timelinePlace('tade', 'tade/fix')
    expect(onTimeline(place)).toBe(true)
    expect(pathOf(place)).toBe('/?v=timeline&j=tade&w=tade/fix')
    expect(at(pathOf(place))).toEqual(place)
    expect(placeOf('?v=timeline&j=tade').view).toBe('projects')
    expect(placeOf('?v=timeline&w=tade/fix').view).toBe('projects')
  })

  it('is short, and nothing where nothing is picked', () => {
    expect(pathOf(HOME)).toBe('/')
    expect(pathOf({ ...HOME, task: 'tade/fix' })).toBe('/?t=tade/fix')
    // A machine an older address filtered to, or named a task on, is no part of the place.
    expect(placeOf('?m=~&m=cellar&t=tade/fix&on=cellar&wm=cellar')).toEqual({
      ...HOME,
      task: 'tade/fix',
    })
  })

  it('keeps the machine on the rail it is on, so moving there stays there', () => {
    const there = placeOf('?m=ipax&v=agents&j=tade&t=tade/roam')
    expect(there).toEqual({
      ...HOME,
      view: 'agents',
      project: 'tade',
      task: 'tade/roam',
      machine: 'ipax',
    })
    expect(pathOf(there)).toBe('/?m=ipax&v=agents&j=tade&t=tade/roam')
    expect(pathOf({ ...there, view: 'notes', project: null, task: null })).toBe('/?m=ipax&v=notes')
    expect(placeOf('?m=../x')).toEqual(HOME)
  })

  it('is one address for one filter, whatever order it was ticked in', () => {
    const one = pathOf({ ...HOME, projects: ['b', 'a'] })
    expect(one).toBe(pathOf({ ...HOME, projects: toggled(['a'], 'b') }))
    expect(toggled(['a', 'b'], 'a')).toEqual(['b'])
  })

  it('leaves out what it does not know', () => {
    expect(placeOf('?v=spend&by=size&t=&p=&zz=1')).toEqual(HOME)
    // A project's name means something on a project's screen, and nowhere else.
    expect(placeOf('?v=docs&j=tade')).toEqual({ ...HOME, view: 'docs' })
    expect(placeOf('?v=project&j=')).toEqual({ ...HOME, view: 'projects' })
    expect(pathOf({ ...HOME, project: 'tade' })).toBe('/')
  })
})

describe('cross-project places', () => {
  it('names the place alone rather than drawing a project tab', () => {
    for (const view of [
      'you',
      'threads',
      'tade',
      'docs',
      'machine',
      'projects',
      'settings',
      'usage',
      'notes',
      'terminals',
    ])
      expect(crossPlace({ ...HOME, view }), view).toBe(true)
    for (const view of ['agents', 'project', 'timeline', 'changes'])
      expect(crossPlace({ ...HOME, view }), view).toBe(false)
    expect(crossPlace({ ...HOME, view: 'terminals', project: 'parcel-api' })).toBe(false)
    expect(crossPlace({ ...HOME, view: 'settings', task: 'parcel-api/refill-limiter' })).toBe(false)
  })
})

describe('the filter', () => {
  const row = (project: string) => ({ project })

  it('lets everything in where nothing is picked', () => {
    expect(inFilter(HOME, row('any'))).toBe(true)
  })

  it('lets in what is in one of the projects', () => {
    const place = { ...HOME, projects: ['a', 'b'] }
    expect(inFilter(place, row('a'))).toBe(true)
    expect(inFilter(place, row('b'))).toBe(true)
    expect(inFilter(place, row('c'))).toBe(false)
  })

  it('says itself in words', () => {
    expect(filterSaid(HOME)).toBe('All projects')
    expect(filterSaid({ ...HOME, projects: ['a', 'b'] })).toBe('Only a, b')
  })
})

describe('an address that led here before', () => {
  it('is the same place, written the Desk’s way', () => {
    expect(pathOf(placeAt('/next', '?v=docs&p=tade'))).toBe('/?v=docs&p=tade')
  })

  it('of the Queue screen that was is the project overview that draws its queue now', () => {
    expect(placeOf('?v=queue&p=tade')).toEqual({
      ...HOME,
      view: 'project',
      project: 'tade',
      projects: ['tade'],
    })
    expect(placeOf('?v=queue')).toEqual({ ...HOME, view: 'projects' })
    expect(placeOf('?v=queue&p=a&p=b')).toEqual({ ...HOME, view: 'projects', projects: ['a', 'b'] })
    expect(placeAt('/', '?t=tade/fix')).toEqual(placeOf('?t=tade/fix'))
  })

  it('of the full view opens the agent it named, and none of another machine’s', () => {
    expect(placeAt('/draw/', '')).toEqual(HOME)
    expect(pathOf(placeAt('/draw/', '?agent=tade%2Ffix'))).toBe('/?t=tade/fix')
    expect(placeAt('/draw/', `?agent=${encodeURIComponent('@vps\u001ftade/fix')}`)).toEqual(HOME)
    expect(placeAt('/draw', '?agent=@vps')).toEqual(HOME)
  })
})
