import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { DurableAdapter } from '../src/adapter.ts'
import { asideDir, setConversationAside, storePath } from '../src/record.ts'
import { conversationInStore, replayInStore } from '../src/store-history.ts'
import { aTurn, type Stored, stored } from './stored.ts'

// "Start fresh" sets a task's saved conversation aside: kept whole and readable, never deleted, so
// its next start opens a new store on the same task. Held against a real Pi Durable store.

const open: Stored[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await one.close()
})

describe('setting a conversation aside', () => {
  it('keeps it whole, readable where it went, and leaves the task with none', async () => {
    const runDir = tmp('tade-aside-run-')
    const task = 'tade/roam-search'
    const one = await stored(storePath(runDir, task), tmp('tade-aside-cwd-'), aTurn('c', 'Kept.'))
    await one.turn('what did you find')
    await one.close()
    const said = replayInStore(storePath(runDir, task), 50)

    const kept = await setConversationAside(runDir, task, 1_000)

    expect(kept).toBe(join(asideDir(runDir), `${kept?.split('/').pop()}`))
    expect(existsSync(storePath(runDir, task))).toBe(false)
    expect(conversationInStore(storePath(runDir, task))).toBe(false)
    // The old one reads back as it was, every line of it.
    expect(replayInStore(kept as string, 50)).toEqual(said)
    expect(said.some((line) => line.type === 'reply' && line.text.includes('Kept.'))).toBe(true)
  })

  it('is nothing where there is no conversation, and never overwrites one kept before', async () => {
    const runDir = tmp('tade-aside-run-')
    const task = 'tade/x'
    expect(await setConversationAside(runDir, task)).toBeNull()
    for (const at of [1, 2]) {
      const one = await stored(storePath(runDir, task), tmp('tade-aside-cwd-'), aTurn('c', 'Hi.'))
      await one.turn('hello')
      await one.close()
      await setConversationAside(runDir, task, at)
    }
    expect(readdirSync(asideDir(runDir)).filter((name) => name.endsWith('.sqlite'))).toHaveLength(2)
  })

  it('is what the durable harness offers for a fresh start', async () => {
    const runDir = tmp('tade-aside-run-')
    const adapter = new DurableAdapter({ runDir })
    const task = 'tade/y'
    const one = await stored(storePath(runDir, task), tmp('tade-aside-cwd-'), aTurn('c', 'Hi.'))
    await one.turn('hello')
    await one.close()
    expect(await adapter.hasConversation(task, '')).toBe(true)
    expect(await adapter.setAside?.(task)).toContain('/aside/')
    expect(await adapter.hasConversation(task, '')).toBe(false)
  })
})
