import { join } from 'node:path'
import type { SaidEntry } from '@tade/journal-index-core'
import { said } from '@tade/journal-index-core/said-conformance'
import { expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { openSqliteSaidIndex } from '../src/index.ts'

// A search for a rare word costs what it finds, never what the index holds.
//
// A search that read every row and matched as it went would take ten times as
// long over 200,000 entries as over 20,000; one that goes through the full-text
// index and sorts only what matched takes about the same. Best of many, by the
// ratio, so a busy machine moves both sides alike.

const HAY = ['the build is green', 'reading the tests', 'pushing the branch', 'all done here']

function entries(n: number): SaidEntry[] {
  const out: SaidEntry[] = []
  for (let i = 1; i <= n; i++) {
    // Fifty needles spread through the first tenth, and hay everywhere else.
    const needle = i <= n / 10 && i % Math.floor(n / 500) === 0
    out.push(
      said(i, needle ? 'the refresh token expired' : `${HAY[i % HAY.length]} ${i % 997}`, {
        conversation: `agent:hay/t${i % 97}`,
      }),
    )
  }
  return out
}

async function best(n: number): Promise<number> {
  const index = openSqliteSaidIndex({ path: join(tmp('tade-said-probe-'), 'said.db') })
  try {
    const all = entries(n)
    const by = new Map<string, SaidEntry[]>()
    for (const one of all) by.set(one.conversation, [...(by.get(one.conversation) ?? []), one])
    for (const [conversation, list] of by)
      await index.put({ conversation, record: 'r', through: n, entries: list })
    let fastest = Number.POSITIVE_INFINITY
    for (let round = 0; round < 30; round++) {
      const at = performance.now()
      const found = await index.search({ words: ['refresh', 'tok'], limit: 100 })
      expect(found).toHaveLength(50)
      fastest = Math.min(fastest, performance.now() - at)
    }
    return fastest
  } finally {
    await index.close()
  }
}

it('a search for a rare word costs what it finds, not what the index holds', async () => {
  const small = await best(20_000)
  const large = await best(200_000)
  console.info({ smallMs: small, largeMs: large })
  expect(large / small).toBeLessThan(3)
})
