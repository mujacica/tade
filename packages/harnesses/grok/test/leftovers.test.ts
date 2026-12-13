import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TaskId } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { GrokAdapter } from '../src/adapter.ts'
import { sessionIdFor } from '../src/record.ts'

// What Grok leaves on the disk past an agent, as the disk sweep is told it: a
// task's session folder under every working directory it worked in, and no
// temporary folders. Real folders, laid out as Grok lays them out.

describe('grok leftovers', () => {
  it('names a task’s session folder under every working directory, and no other task’s', async () => {
    const grokHome = tmp('tade-grok-left-')
    const adapter = new GrokAdapter({
      runDir: tmp('tade-grok-runs-'),
      grokHome,
      home: tmp('tade-grok-home-'),
      bin: '/nonexistent/grok',
      type: async () => {},
    })
    const id = sessionIdFor('shop/refunds')
    const here = join(grokHome, 'sessions', '%2Fwork%2Fshop', id)
    const there = join(grokHome, 'sessions', '%2Fwork%2Fshop-refunds', id)
    for (const folder of [here, there]) {
      mkdirSync(folder, { recursive: true })
      writeFileSync(join(folder, 'updates.jsonl'), '{}\n')
    }
    mkdirSync(join(grokHome, 'sessions', '%2Fwork%2Fshop', sessionIdFor('shop/returns')))
    // A file named like the session is not its folder.
    mkdirSync(join(grokHome, 'sessions', '%2Fwork%2Fother'))
    writeFileSync(join(grokHome, 'sessions', '%2Fwork%2Fother', id), '')

    const left = adapter.leftovers
    const named = await left.conversationFiles('shop/refunds' as TaskId)
    expect(named.sort()).toEqual([here, there].sort())
    for (const path of named) {
      expect(adapter.records().some((root) => path.startsWith(`${root}/`))).toBe(true)
    }
    expect(await left.conversationFiles('shop/nothing' as TaskId)).toEqual([])
    expect(await left.scratches()).toEqual([])
  })
})
