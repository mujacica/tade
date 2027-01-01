import { mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { claim } from '../src/claim.ts'
import { LOST_MS } from '../src/record.ts'

// One look at one commit, whoever starts it: a real file in a real home.

const free = async (taken: Awaited<ReturnType<typeof claim>>) => {
  if (!('release' in taken)) throw new Error(`it is taken by ${taken.by}`)
  await taken.release()
}

describe('taking a commit to look at', () => {
  it('lets one have it, says who, and gives it back', async () => {
    const home = tmp('tade-dg-claim-')
    const both = await Promise.all([claim(home, 'abc', 'shop/a'), claim(home, 'abc', 'shop/b')])
    expect(both.filter((one) => 'release' in one)).toHaveLength(1)
    expect(both).toContainEqual({ by: 'shop/a' })
    // Another commit is another look.
    await free(await claim(home, 'def', 'shop/b'))
    for (const one of both) if ('release' in one) await one.release()
    await free(await claim(home, 'abc', 'shop/b'))
  })

  it('waits for another process that is there, and takes over from one that is gone', async () => {
    const home = tmp('tade-dg-claim-')
    const dir = join(home, 'done-gate', 'looking')
    mkdirSync(dir, { recursive: true })
    const at = join(dir, 'abc')
    // The process that started this one is there for as long as the test is.
    writeFileSync(at, `${process.ppid} shop/theirs\n`)
    expect(await claim(home, 'abc', 'shop/mine')).toEqual({ by: 'shop/theirs' })
    // Held for longer than a run may take: lost, whoever has that pid now.
    const old = new Date(Date.now() - LOST_MS - 60_000)
    utimesSync(at, old, old)
    await free(await claim(home, 'abc', 'shop/mine'))
    // Left by a process with this one's pid that is not this one's claim: a reload.
    writeFileSync(at, `${process.pid} shop/theirs\n`)
    await free(await claim(home, 'abc', 'shop/mine'))
  })
})
