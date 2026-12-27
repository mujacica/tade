import type { EventFilter } from '@tade/core'
import type { StreamOf } from '@tade/protocol/frames'
import type { Asker } from '@tade/protocol/serve'
import { expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { AwayBackend } from '../../src/wire/away-link.ts'

// A backlog the journal could not read ended the stream with only a note on
// this machine: no `caught`, no `refused`, so the device waited for ever. Its
// bounded start was already told; the backlog itself is told the same way.

const asker: Asker = { user: 'u_1', device: '0123456789abcdef', kind: 'phone' }

/** A backend over a journal whose full read fails, and whose bounded one (`limit`) answers nothing. */
function failingBackend(noted: string[]): AwayBackend {
  return new AwayBackend({
    home: tmp('tade-away-refused-'),
    passkeyMs: () => 0,
    epoch: () => 'epoch',
    journal: {
      read: async (filter?: EventFilter) => {
        if (filter?.limit !== undefined) return []
        throw new Error('no index')
      },
      subscribe: () => () => {},
    },
    append: async () => {
      throw new Error('nothing is written here')
    },
    server: () => null,
    own: () => null,
    asked: () => {},
    noted: (line) => {
      if (line.type === 'refused') noted.push(line.why ?? '')
    },
  })
}

function refusedOn(stream: StreamOf, after: number, noted: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the device was never told')), 5_000)
    const following = failingBackend(noted).follow(
      asker,
      stream,
      after,
      () => {},
      () => reject(new Error('caught over a backlog that was never read')),
      () => {},
      (why) => {
        clearTimeout(timer)
        resolve(why)
      },
    )
    if (typeof following === 'string') reject(new Error(following))
  })
}

it('tells the device an unbounded stream whose backlog could not be read was refused', async () => {
  const noted: string[] = []
  const why = await refusedOn({ kind: 'conversation', conversation: 'orchestrator:u_1' }, 0, noted)
  expect(why).toBe('the journal could not be read: Error: no index')
  expect(noted).toEqual([why])
})

it('tells the device a tasks stream whose backlog failed after its start was known', async () => {
  const noted: string[] = []
  const why = await refusedOn({ kind: 'tasks' }, 5, noted)
  expect(why).toBe('the journal could not be read: Error: no index')
  expect(noted).toEqual([why])
})
