import { addressPath, linkTo } from '@tade/core/addresses'
import { describe, expect, it } from 'vitest'
import { deskAt, inboxItemOf } from '../src/addresses.ts'
import { docOf, placeOf } from '../src/assets/next/place.js'
import { pathOf } from '../src/request.ts'
import { routeFor } from '../src/routes.ts'

// An address for everything, as this machine leads it: the route that answers
// it, and the Desk's own place it leads to — read back by the page's own
// `placeOf`, so the two never disagree about what a query names.

/** What the page reads of where it was led. */
const landed = (path: string) => {
  const to = deskAt(pathOf(path) ?? '')
  const query = to.indexOf('?')
  const hash = to.indexOf('#')
  const search = query < 0 ? '' : to.slice(query, hash < 0 ? undefined : hash)
  return { place: placeOf(search), hash: hash < 0 ? '' : to.slice(hash + 1) }
}

describe('an address on this machine', () => {
  it('is answered by its own route, public, owning what is under it', () => {
    for (const [path, name] of [
      ['/t/tade/fix', 'task address'],
      ['/d/tade/plan/notes%2Fone.md', 'document address'],
      ['/i/approval%3Atade%2Ffix%3A1', 'inbox address'],
      ['/f/tade%2Ffix%3Aq%40abc', 'finding address'],
      ['/c/topic%3Afan', 'thread address'],
    ] as const) {
      const found = routeFor('GET', pathOf(path) ?? '')
      expect(found?.route.name, path).toBe(name)
      expect(found?.route).toMatchObject({ public: true, mutates: false, leads: true })
    }
    expect(routeFor('POST', '/t/tade/fix')).toBeNull()
  })

  it('opens a task’s agent', () => {
    const at = addressPath({ kind: 'task', task: 'tade/fix' })
    expect(landed(at).place.task).toBe('tade/fix')
    expect(landed(at).place.view).toBe('you')
  })

  it('opens a document, under a folder too', () => {
    const at = addressPath({ kind: 'document', task: 'tade/plan', name: 'notes/one.md' })
    expect(docOf(landed(at).place.task)).toEqual({ task: 'tade/plan', name: 'notes/one.md' })
  })

  it('opens the Inbox item the fold’s key is drawn as', () => {
    const card = (key: string) => landed(addressPath({ kind: 'inbox', key })).place.item
    expect(card('approval:tade/fix:call_1')).toBe('tade/fix')
    expect(card('red:tade/fix')).toBe('tade/fix')
    expect(card('request:gh-12')).toBe('ask:gh-12')
    expect(card('asked:q1')).toBe('asked:q1')
    expect(card('tade/fix')).toBe('tade/fix')
    expect(inboxItemOf('persona:reviewer')).toBe('persona:reviewer')
  })

  it('opens a finding on its task’s checks, named after the #', () => {
    const key = 'tade/fix:test_missing@abc'
    const { place, hash } = landed(addressPath({ kind: 'finding', key }))
    expect(place).toMatchObject({ view: 'checks', project: 'tade', of: 'tade/fix' })
    expect(decodeURIComponent(hash)).toBe(key)
    const whole = landed(addressPath({ kind: 'finding', key: 'tade:main:q@abc' })).place
    expect(whole).toMatchObject({ view: 'checks', project: 'tade', of: '' })
  })

  it('opens a thread in Threads', () => {
    const { place } = landed(addressPath({ kind: 'thread', key: 'topic:fan' }))
    expect(place).toMatchObject({ view: 'threads', at: 'topic:fan' })
    expect(deskAt('/c/nothing')).toBe('/')
  })

  it('leads a path that names nothing to the Desk with nothing open', () => {
    expect(deskAt('/t/tade')).toBe('/')
    expect(deskAt('/f/nothing')).toBe('/')
  })

  it('is the same link whatever origin hands it out', () => {
    expect(linkTo('https://studio.local:7777', { kind: 'task', task: 'tade/fix' })).toBe(
      'https://studio.local:7777/t/tade/fix',
    )
  })
})
