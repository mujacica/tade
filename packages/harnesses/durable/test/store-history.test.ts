import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { gunzipSync } from 'node:zlib'
import { fauxAssistantMessage, fauxText, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import { RESULT_HEAD } from '@tade/harnesses-core'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { DurableAdapter } from '../src/adapter.ts'
import { archivePath, conversationKey, storePath } from '../src/record.ts'
import {
  answerInStore,
  conversationInStore,
  historyInStore,
  limitsInStore,
  replayInStore,
  sessionInStore,
  spentOf,
  wroteInStore,
} from '../src/store-history.ts'
import { aTurn, calling, type Stored, stored } from './stored.ts'

// What Tade reads of a durable agent's conversation besides its work — a page for the window, a
// call's whole answer, what it spent, the plan its answers said, what a lane replays — all out of
// its Pi Durable store, with no copy kept beside it.

const open: Stored[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await one.close()
})

async function storeWith(turns: number): Promise<string> {
  const dir = tmp('tade-store-history-')
  const path = join(dir, 'agent.sqlite')
  const steps = Array.from({ length: turns }, (_, at) => aTurn(`c${at}`, `Answer ${at}.`)).flat()
  const one = await stored(path, dir, steps)
  open.push(one)
  for (let at = 0; at < turns; at++) await one.turn(`question ${at}`)
  return path
}

describe('a page of a durable agent’s conversation', () => {
  it('is what it was sent, its calls with their answers, and its replies, oldest first', async () => {
    const path = await storeWith(1)
    const page = historyInStore(path, { limit: 20 })
    expect(page.earlier).toBeNull()
    expect(page.items.map((one) => one.kind)).toEqual(['sent', 'tool', 'reply'])
    expect(page.items[1]).toMatchObject({ kind: 'tool', id: 'c0', tool: 'bash', ok: true })
    expect((page.items[1] as { result: string }).result).toContain('c0')
    expect(page.items[2]).toMatchObject({ kind: 'reply', text: 'Answer 0.' })
  })

  it('pages back from the newest, each page starting on something sent, to the beginning', async () => {
    const path = await storeWith(3)
    const newest = historyInStore(path, { limit: 1 })
    expect(newest.items[0]).toMatchObject({ kind: 'sent', text: 'question 2' })
    expect(newest.earlier).not.toBeNull()
    const sent: string[] = []
    let before: string | null = null
    for (let turn = 0; turn < 10; turn++) {
      const page = historyInStore(path, { limit: 1, before })
      sent.unshift(...page.items.flatMap((one) => (one.kind === 'sent' ? [one.text] : [])))
      before = page.earlier
      if (before === null) break
    }
    expect(sent).toEqual(['question 0', 'question 1', 'question 2'])
  })

  it('is nothing for a store not there yet, and for a place that is not one', async () => {
    const none = join(tmp('tade-store-history-'), 'none.sqlite')
    expect(historyInStore(none, { limit: 5 })).toEqual({ items: [], earlier: null })
    const path = await storeWith(1)
    expect(historyInStore(path, { limit: 5, before: 'x' })).toEqual({ items: [], earlier: null })
  })
})

describe('a call’s whole answer', () => {
  it('is read from the store, never cut, and null for a call it never answered', async () => {
    const dir = tmp('tade-store-history-')
    const path = join(dir, 'agent.sqlite')
    const long = Array.from({ length: RESULT_HEAD.lines * 3 }, (_, at) => `line ${at}`).join('\n')
    const one = await stored(path, dir, aTurn(`x; printf '${long.replace(/\n/g, '\\n')}'`, 'Done.'))
    open.push(one)
    await one.turn('print a lot')
    const call = historyInStore(path, { limit: 5 }).items.find((item) => item.kind === 'tool')
    expect(call).toMatchObject({ cut: true })
    const id = (call as { id: string }).id
    const whole = answerInStore(path, id)
    expect(whole?.ok).toBe(true)
    expect(whole?.result).toContain(`line ${RESULT_HEAD.lines * 3 - 1}`)
    expect(answerInStore(path, 'nobody')).toBeNull()
  })
})

describe('whether there is a conversation', () => {
  it('is whether anything was said in its store', async () => {
    expect(conversationInStore(join(tmp('tade-store-history-'), 'none.sqlite'))).toBe(false)
    expect(conversationInStore(await storeWith(1))).toBe(true)
  })
})

describe('a conversation to bring back', () => {
  it('is when it was last written to and the first thing sent, and nothing where none was said', async () => {
    expect(sessionInStore(join(tmp('tade-store-history-'), 'none.sqlite'))).toBeNull()
    const kept = sessionInStore(await storeWith(2))
    expect(kept?.first).toBe('question 0')
    expect(kept?.at).toBeGreaterThan(0)
  })

  it('is offered by the adapter for each asked task whose store holds one', async () => {
    const runDir = tmp('tade-store-history-runs-')
    const cwd = tmp('tade-store-history-cwd-')
    const one = await stored(storePath(runDir, 'chats/1'), cwd, aTurn('c0', 'Done.'))
    open.push(one)
    await one.turn('why is my fan running at night')
    const adapter = new DurableAdapter({
      runDir,
      home: tmp('tade-store-history-home-'),
      env: { PATH: tmp('tade-store-history-path-') },
    })
    const found = await adapter.sessions(cwd, ['chats/1', 'chats/2'] as never)
    expect(found).toEqual([
      {
        id: adapter.conversationKey('chats/1'),
        task: 'chats/1',
        at: expect.any(Number),
        first: 'why is my fan running at night',
      },
    ])
  })
})

describe('what it spent', () => {
  it('counts every model’s tokens, and money only where no plan paid', () => {
    const usage = {
      models: {
        'claude-code/claude-opus-5-5': {
          input: 10,
          output: 5,
          cacheRead: 100,
          cacheWrite: 0,
          totalTokens: 115,
          cost: { total: 9 },
        },
        'anthropic/claude-opus-5-5': {
          input: 1,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 2,
          cost: { total: 0.5 },
        },
      },
    }
    expect(spentOf(usage, 3, 'anthropic/claude-opus-5-5')).toEqual({
      input: 11,
      output: 6,
      cacheRead: 100,
      cacheWrite: 0,
      tokens: 117,
      usd: 0.5,
      usdExact: 0,
      usdEstimated: 0.5,
      plan: { input: 10, output: 5, cacheRead: 100, cacheWrite: 0, tokens: 115 },
      messages: 3,
      model: 'anthropic/claude-opus-5-5',
    })
  })

  it('is nothing for a conversation that used nothing', () => {
    expect(spentOf(null, 0, null)).toMatchObject({ tokens: 0, usd: 0, messages: 0 })
  })

  it('is read out of a real store, with the model its last answer ran on', async () => {
    const runDir = tmp('tade-store-history-run-')
    const adapter = new DurableAdapter({
      runDir,
      home: tmp('tade-store-history-home-'),
      env: { PATH: tmp('tade-store-history-path-') },
    })
    const task = 'demo/spent'
    const dir = tmp('tade-store-history-')
    const one = await stored(storePath(runDir, task), dir, aTurn('c', 'Spent.'))
    open.push(one)
    await one.turn('spend')
    const spent = await adapter.spent(task as never, dir)
    expect(spent.model).toBe('faux/m')
    expect(spent.messages).toBe(2)
    expect(await adapter.hasConversation(task as never, dir)).toBe(true)
    expect(await adapter.history(task as never, dir, { limit: 5 })).toMatchObject({
      earlier: null,
    })
    expect(await adapter.forgetRecord(task as never)).toBe(true)
    expect(await adapter.forgetRecord(task as never)).toBe(false)
  })

  it('is kept compressed when its task is removed with archiving on, and can still be read', async () => {
    const runDir = tmp('tade-store-history-run-')
    const adapter = new DurableAdapter({
      runDir,
      home: tmp('tade-store-history-home-'),
      env: { PATH: tmp('tade-store-history-path-') },
    })
    const task = 'demo/removed'
    const dir = tmp('tade-store-history-')
    const one = await stored(storePath(runDir, task), dir, aTurn('c', 'Kept.'))
    await one.turn('what did you find')
    const before = await adapter.history(task as never, dir, { limit: 5 })
    await one.close()
    expect(await adapter.forgetRecord(task as never, { archive: true })).toBe(true)
    expect(existsSync(storePath(runDir, task))).toBe(false)
    expect(existsSync(archivePath(runDir, task))).toBe(true)
    const [kept] = await adapter.archived()
    expect(kept).toMatchObject({ key: conversationKey(task), path: archivePath(runDir, task) })
    expect(
      gunzipSync(readFileSync(archivePath(runDir, task)))
        .subarray(0, 15)
        .toString(),
    ).toBe('SQLite format 3')
    expect(before.items.length).toBeGreaterThan(0)
    expect(await adapter.history(task as never, dir, { limit: 5 })).toEqual(before)
  })
})

describe('the plan its answers said', () => {
  it('is the newest reading an answer carried, after any restart', async () => {
    const path = await storeWith(1)
    expect(limitsInStore(path)).toBeNull()
    // An answer with Claude Code's reading on it, as pi-claude-code stores one.
    const db = new DatabaseSync(path)
    const row = db
      .prepare(
        `SELECT id, record FROM entries WHERE json_extract(record, '$.kind') = 'pi.assistant'
         ORDER BY id DESC LIMIT 1`,
      )
      .get() as { id: number; record: string }
    const entry = JSON.parse(row.record)
    entry.model[0].timestamp = 42
    entry.model[0].diagnostics = [
      {
        type: 'claude-code.rate-limit',
        timestamp: 42,
        details: { unifiedWindows: { five_hour: { utilization: 0.5, resetsAt: 100 } } },
      },
    ]
    db.prepare('UPDATE entries SET record = ? WHERE id = ?').run(JSON.stringify(entry), row.id)
    db.close()
    expect(limitsInStore(path)).toEqual({
      at: 42,
      windows: [{ minutes: 300, used: 50, resetsAt: 100_000 }],
    })
  })
})

describe('what a lane opened again replays', () => {
  it('is its newest entries as the lane draws the past, oldest first', async () => {
    const path = await storeWith(2)
    const lines = replayInStore(path, 400)
    expect(lines.map((one) => one.type)).toEqual([
      'sent',
      'thought',
      'tool',
      'tool_result',
      'reply',
      'turn',
      'sent',
      'thought',
      'tool',
      'tool_result',
      'reply',
      'turn',
    ])
    expect(lines.at(-2)).toMatchObject({ type: 'reply', text: 'Answer 1.' })
    expect(replayInStore(path, 1).map((one) => one.type)).toEqual(['reply', 'turn'])
    expect(replayInStore(join(tmp('tade-store-history-'), 'none.sqlite'), 5)).toEqual([])
  })
})

describe('which files it wrote', () => {
  it('is every file a write or an edit that worked named, with when, read back after a restart', async () => {
    const dir = tmp('tade-store-history-')
    const path = join(dir, 'agent.sqlite')
    const one = await stored(path, dir, [
      calling(fauxToolCall('write', { path: 'src/a.ts', content: 'a' }, { id: 'w1' })),
      // An edit of a file that is not there fails, and a write that failed wrote nothing.
      calling(fauxToolCall('edit', { path: 'gone.ts', oldText: 'x', newText: 'y' }, { id: 'e1' })),
      calling(fauxToolCall('bash', { command: 'echo write > b.ts' }, { id: 'b1' })),
      fauxAssistantMessage(fauxText('Wrote it.')),
    ])
    open.push(one)
    await one.turn('write a')
    const wrote = wroteInStore(path)
    expect(wrote.map((file) => file.path)).toEqual(['src/a.ts'])
    expect(wrote[0]?.at).toBeGreaterThan(0)
    expect(wroteInStore(join(tmp('tade-store-history-'), 'none.sqlite'))).toEqual([])
  })
})
