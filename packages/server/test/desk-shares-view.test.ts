import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  asleepSaid,
  changesSaid,
  daySaid,
  daysOffered,
  diffLines,
  mineLine,
  opensSaid,
  pickable,
  refusalSaid,
  withYouLine,
} from '../src/desk/shares.js'
import { deskScript } from '../src/desk.ts'
import type { MyShare, SharedWithYou } from '../src/desk-shares.ts'

// Shared's words on the server desk (`desk/shares.js`), out of what the server
// answered: who may read what, and for how long, is the server's
// (`desk-shares.ts`, held in `desk-shares.test.ts`); the page only says it —
// and reads, and never reaches anything that acts.

const withYou: SharedWithYou = {
  pick: 'p1',
  title: 'plan.md and cart’s changes',
  task: 'cart',
  from: 'Mia',
  document: 'plan.md',
  changes: true,
  comments: false,
  until: '2026-12-23T09:00:00.000Z',
  live: false,
}

const mine: MyShare = {
  place: 'mac',
  placeName: 'studio',
  live: true,
  id: '0000000000000001',
  title: 'plan.md',
  task: 'shop/cart',
  document: 'plan.md',
  changes: false,
  comments: true,
  until: '2026-12-23T09:00:00.000Z',
  people: [{ pick: 'p1', to: 'u_2', name: 'Ana', until: '2026-12-20T09:00:00.000Z' }],
}

describe('Shared, in words', () => {
  it('says what was handed to you, by whom, how and until when, and why it cannot be read while its laptop sleeps', () => {
    expect(withYouLine(withYou)).toBe('from Mia · Read only · until 23 Dec')
    expect(opensSaid(withYou)).toBe('plan.md and its changes')
    expect(opensSaid({ document: null, changes: true })).toBe('its changes')
    expect(asleepSaid(withYou)).toMatch(/not linked right now/)
    expect(asleepSaid({ live: true })).toBeNull()
    expect(daySaid('not a day')).toBe('not a day')
  })

  it('says your shares with the laptop and whom each is handed to, and offers only who is left', () => {
    expect(mineLine(mine)).toBe('studio · Read and comment · until 23 Dec · 1 person')
    expect(mineLine({ ...mine, people: [] })).toBe(
      'studio · Read and comment · until 23 Dec · a link only',
    )
    const people = [
      { id: 'u_2', name: 'Ana' },
      { id: 'u_3', name: 'Bo' },
    ]
    expect(pickable(people, mine)).toEqual([{ id: 'u_3', name: 'Bo' }])
    // Seven days unless said, thirty at the most, the server's own figures offered.
    expect(daysOffered(7, 30)).toEqual([1, 7, 14, 30])
    expect(daysOffered(3, 10)).toEqual([1, 3, 7, 10])
  })

  it('marks a diff and says a refusal as the reader’s page does', () => {
    expect(diffLines('+++ b\n+new\n-old\n same')).toEqual([
      { line: '+++ b', kind: '' },
      { line: '+new', kind: 'is-add' },
      { line: '-old', kind: 'is-del' },
      { line: ' same', kind: '' },
    ])
    expect(refusalSaid(404)).toMatch(/no longer shared with you/)
    expect(refusalSaid(423)).toBe('It is read-only.')
    expect(refusalSaid(503, 'asleep')).toMatch(/did not answer \(asleep\)/)
    expect(changesSaid({ all: 2, added: 3, removed: 1 })).toBe('2 files, +3 −1')
    expect(changesSaid({ all: 0, added: 0, removed: 0 })).toBe('Nothing has changed yet.')
  })

  it('is served to the desk, and its screen reads and presses only Shared’s own routes', async () => {
    expect(await deskScript('/desk/shares.js')).toContain('export const withYouLine')
    const view = await deskScript('/desk/shares-view.js')
    expect(view).toContain('export function sharesScreen')
    const routes = [...(view ?? '').matchAll(/['`](\/v1\/[^'`?]*)/g)].map((one) => one[1])
    expect(new Set(routes)).toEqual(new Set(['/v1/shares', '/v1/shared/read']))
    // Its imports are all served too.
    for (const [, path] of (view ?? '').matchAll(/from '([^']+)'/g))
      expect(await deskScript(path as string)).not.toBeNull()
    const html = readFileSync(join(import.meta.dirname, '../src/desk/desk.html'), 'utf8')
    expect(html).toMatch(/data-view="shared" hidden/)
  })
})
