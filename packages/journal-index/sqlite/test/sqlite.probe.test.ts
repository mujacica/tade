import { join } from 'node:path'
import type { IndexRow, Where } from '@tade/journal-index-core'
import { row } from '@tade/journal-index-core/conformance'
import { expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { openSqliteIndex } from '../src/index.ts'

// A read through the index costs what it finds, never what the journal holds.
//
// Left to itself, SQLite reads `ORDER BY seq LIMIT n` along the primary key and
// filters as it goes, which finds a busy user's latest hundred at once and walks
// the whole journal to find one task's fifty lines. So the same sparse reads are
// timed over an index of 20,000 rows and one of 200,000: a read that scans takes
// ten times as long on the second, and one that ranges over its column's index
// takes about the same. Best of many, by the ratio, so a busy machine moves both
// sides alike.

const SPARSE: Where[] = [
  { task: 'pay/needle' },
  { for: 'u_needle' },
  { project: 'needle' },
  { actor: 'agent:pay/needle' },
  { types: ['task_done'] },
]

function rows(n: number): IndexRow[] {
  const out: IndexRow[] = []
  for (let seq = 1; seq <= n; seq++) {
    // Fifty needles spread through the first tenth, and hay everywhere else.
    const needle = seq <= n / 10 && seq % Math.floor(n / 500) === 0
    out.push(
      row(seq, {
        task: needle ? 'pay/needle' : `hay/t${seq % 997}`,
        for: needle ? 'u_needle' : `u_${seq % 19}`,
        project: needle ? 'needle' : 'hay',
        actor: needle ? 'agent:pay/needle' : `agent:hay/t${seq % 997}`,
        type: needle ? 'task_done' : 'usage',
      }),
    )
  }
  return out
}

async function best(n: number): Promise<number> {
  const index = openSqliteIndex({ path: join(tmp('tade-index-probe-'), 'journal.db') })
  try {
    await index.rebuild('everything', rows(n))
    let fastest = Number.POSITIVE_INFINITY
    for (let round = 0; round < 30; round++) {
      const at = performance.now()
      for (const where of SPARSE) {
        const found = await index.range({ where, order: 'desc', limit: 100 })
        expect(found).toHaveLength(50)
      }
      fastest = Math.min(fastest, performance.now() - at)
    }
    return fastest
  } finally {
    await index.close()
  }
}

it('a sparse read costs what it finds, not what the index holds', async () => {
  const small = await best(20_000)
  const large = await best(200_000)
  console.info({ smallMs: small, largeMs: large })
  expect(large / small).toBeLessThan(3)
})
