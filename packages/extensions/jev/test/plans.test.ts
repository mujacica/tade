import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { pairsToRead, planRubric, recordPlan } from '../src/plans.ts'

// A plan's reading is written down as evidence, and a record that cannot be
// written is said rather than dropped: the scoring folds what was kept.

const reading = { pairs: [], agents: [], starts: [], unread: 0, together: 0, version: 'j' }
const record = {
  at: '2026-12-17T00:00:00.000Z',
  project: 'shop',
  act: 'plan',
  agents: [],
  reading,
  rubric: planRubric(),
  requests: 0,
  cost_usd: 0,
}

describe('the record of a plan read', () => {
  it('says why it could not be written, rather than nothing', () => {
    const home = tmp('tade-jev-')
    // Where its folder should be, a file: nothing can be written under it.
    writeFileSync(join(home, 'jev'), 'not a folder')
    expect(recordPlan(home, record)).toMatch(/could not be written to jev\/plans\.jsonl/)
  })

  it('says nothing when it was written', () => {
    expect(recordPlan(tmp('tade-jev-'), record)).toBeNull()
  })
})

describe('which pairs are read', () => {
  const agent = (name: string, touches: string[], after: string[] = []) => ({
    name,
    prompt: name,
    touches,
    after,
  })

  it('reads every pair that could run together while there are few, none that wait on each other', () => {
    const read = pairsToRead([agent('a', []), agent('b', [], ['a']), agent('c', [])])
    expect(read.together).toBe(2)
    expect(read.read.map(([one, other]) => `${one.name}+${other.name}`)).toEqual(['a+c', 'b+c'])
  })

  it('past fifteen, reads only pairs whose paths overlap, a folder holding a file included', () => {
    const many = Array.from({ length: 7 }, (_, at) => agent(`x${at}`, [`src/own-${at}.ts`]))
    const read = pairsToRead([...many, agent('dir', ['lib']), agent('in', ['lib/a.ts'])])
    expect(read.together).toBeGreaterThan(15)
    expect(read.read.map(([one, other]) => `${one.name}+${other.name}`)).toEqual(['dir+in'])
  })
})
