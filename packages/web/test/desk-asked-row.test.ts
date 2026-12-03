import { afterEach, beforeEach, expect, it } from 'vitest'
import { StillDocument } from '../scripts/still-dom.ts'
import { listOf } from '../src/assets/next/list.js'
import { HOME } from '../src/assets/next/place.js'
import { NOW } from './fixtures.ts'

// Work another machine was asked to start, drawn in the list before that
// machine reported it: nowhere to go, and the same row once it is.

const was = Object.getOwnPropertyDescriptor(globalThis, 'document')
beforeEach(() => {
  Object.defineProperty(globalThis, 'document', {
    value: new StillDocument(),
    configurable: true,
    writable: true,
  })
})
afterEach(() => {
  if (was === undefined) Reflect.deleteProperty(globalThis, 'document')
  else Object.defineProperty(globalThis, 'document', was)
})

const asked = {
  kind: 'asked',
  key: 'ipax/app/one',
  id: 'app/one',
  machine: 'ipax',
  project: 'app',
  name: 'one',
  group: 'queue',
  mark: 'asked',
  task: null,
  at: null,
  what: 'Starting',
}
const { mark: _mark, ...reported } = { ...asked, kind: 'task', task: {}, what: 'Queued' }

it('leads nowhere until it is reported, and is then the same row, leading there', () => {
  const list = listOf({ peek: () => {} })
  const draw = (row: object) =>
    list.update({
      sections: [{ key: 'queue', word: 'Next in the queue', open: true, rows: [row] }],
      place: HOME,
      open: null,
      now: NOW,
      none: '',
    })
  draw(asked)
  const [link] = list.node.querySelectorAll('a')
  expect(link?.getAttribute('href')).toBeNull()
  expect(link?.textContent).toContain('asked to start')
  expect(link?.textContent).toContain('Starting')

  draw(reported)
  const now = list.node.querySelectorAll('a')
  expect(now).toHaveLength(1)
  expect(now[0]).toBe(link)
  expect(link?.getAttribute('href')).toContain('app')
  expect(link?.textContent).toContain('waiting in the queue')
})
