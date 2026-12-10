import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { sessionIdFor } from '../src/adapter.ts'
import { piRecordFor } from '../src/conversation.ts'

// Where pi keeps a headless run's session, named so it can be measured.

const TASK = 'tade/orchestrator-pi-test'

describe("where a task's headless session is", () => {
  it('is a new name in the shape pi gives one before there is any, in the folder asked', async () => {
    const dir = join(tmp('tade-pi-record-'), 'sessions')
    const fresh = await piRecordFor(TASK, dir)
    expect(dirname(fresh)).toBe(dir)
    expect(basename(fresh)).toMatch(
      new RegExp(`^\\d{4}-\\d\\d-\\d\\dT[\\d-]+Z_${sessionIdFor(TASK)}\\.jsonl$`),
    )
  })

  it('is the newest pi keeps for the task, and never another task’s', async () => {
    const dir = tmp('tade-pi-record-')
    mkdirSync(dir, { recursive: true })
    const id = sessionIdFor(TASK)
    for (const name of [
      `2026-11-23T10-00-00-000Z_${id}.jsonl`,
      `2026-11-24T10-00-00-000Z_${id}.jsonl`,
      `2026-11-25T10-00-00-000Z_${sessionIdFor('tade/other')}.jsonl`,
    ])
      writeFileSync(join(dir, name), '')
    expect(await piRecordFor(TASK, dir)).toBe(join(dir, `2026-11-24T10-00-00-000Z_${id}.jsonl`))
  })
})
