import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TaskId } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { PiAdapter, sessionIdFor } from '../src/adapter.ts'
import { sessionDirFor } from '../src/sessions.ts'

// What pi leaves on the disk past an agent, as the disk sweep is told it: a
// task's sessions, in every working directory's folder under pi's own, and no
// temporary folders. Real folders, laid out as pi lays them out.

describe('pi leftovers', () => {
  it('names every session of a task under its sessions folder, compressed or not, and no other task’s', async () => {
    const root = tmp('tade-pi-left-')
    const adapter = new PiAdapter({ runDir: tmp('tade-pi-run-'), sessionsRoot: root })
    const id = sessionIdFor('shop/refunds')
    const here = sessionDirFor('/work/shop', root)
    const there = sessionDirFor('/work/shop-refunds', root)
    mkdirSync(here, { recursive: true })
    mkdirSync(there, { recursive: true })
    writeFileSync(join(here, `2026-12-01T10-00-00-000Z_${id}.jsonl`), '{}\n')
    writeFileSync(join(there, `2026-12-02T10-00-00-000Z_${id}.jsonl.gz`), '')
    writeFileSync(
      join(here, `2026-12-01T10-00-00-000Z_${sessionIdFor('shop/returns')}.jsonl`),
      '{}\n',
    )
    // A file at the top of the folder is no working directory's.
    writeFileSync(join(root, 'stray.txt'), '')

    const left = adapter.leftovers
    expect((await left.conversationFiles('shop/refunds' as TaskId)).sort()).toEqual(
      [
        join(here, `2026-12-01T10-00-00-000Z_${id}.jsonl`),
        join(there, `2026-12-02T10-00-00-000Z_${id}.jsonl.gz`),
      ].sort(),
    )
    for (const path of await left.conversationFiles('shop/refunds' as TaskId)) {
      expect(adapter.records().some((one) => path.startsWith(`${one}/`))).toBe(true)
    }
    expect(await left.conversationFiles('shop/nothing' as TaskId)).toEqual([])
    expect(await left.scratches()).toEqual([])
  })

  it('names nothing where pi has no sessions folder yet', async () => {
    const adapter = new PiAdapter({
      runDir: tmp('tade-pi-run-'),
      sessionsRoot: join(tmp('tade-pi-left-'), 'never'),
    })
    expect(await adapter.leftovers.conversationFiles('shop/refunds' as TaskId)).toEqual([])
  })
})
