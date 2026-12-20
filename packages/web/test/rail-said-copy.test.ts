import { readFileSync } from 'node:fs'
import * as core from '@tade/core/rail-said'
import { describe, expect, it } from 'vitest'
import { COPY, railSaidSource } from '../scripts/rail-said.ts'
import * as copy from '../src/assets/rail-said.js'

// The away view's rail says what is going on on each machine in the words the
// window's rail does, from a generated copy of `@tade/core`'s `rail-said.ts`,
// since a browser cannot import a `.ts` file. Here the committed copy is held
// to what the generator makes from the core file now, and both to the same words.

const MACHINES = [
  [],
  [{ mark: 'done' as const }],
  [{ mark: 'working' as const }, { mark: 'working' as const, stalled: true }],
  [
    { mark: 'working' as const },
    { mark: 'needs-you' as const },
    { mark: 'failed' as const },
    { mark: 'queued' as const },
  ],
]
const INBOXES = [
  [],
  [{ group: 'asks' as const }, { group: 'asks' as const }, { group: 'decide' as const }],
  [{ group: 'tade' as const }],
]

describe('the page’s copy of the rail’s words', () => {
  it('is what the generator makes from the core file today', () => {
    // If this fails: `node packages/web/scripts/rail-said.ts`, and commit the copy.
    expect(readFileSync(COPY, 'utf8')).toBe(railSaidSource())
  })

  it('says every machine and every Inbox as the core does, at every width', () => {
    for (const room of [6, 9, 13, 19, 40]) {
      for (const agents of MACHINES)
        expect(copy.machineParts(copy.machineCounts(agents), room)).toEqual(
          core.machineParts(core.machineCounts(agents), room),
        )
      for (const items of INBOXES)
        expect(copy.inboxParts(copy.inboxCounts(items), room)).toEqual(
          core.inboxParts(core.inboxCounts(items), room),
        )
    }
  })
})
