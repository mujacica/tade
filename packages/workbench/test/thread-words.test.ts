import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { threadDir } from '@tade/core/home'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { EventLog } from '../src/events.ts'
import { readThreadWords, ThreadWords, threadFile } from '../src/thread-words.ts'

// A thread's words (THREADS.md §6, row 1.3): what the person says in a thread
// is a `said` line naming the thread and the words in its own `thread.jsonl`,
// keyed once; Tade's reply is a line of the file and a `said_back` with `n`.

async function opened() {
  const home = tmp('tade-thread-words-')
  const log = await EventLog.open({ path: join(home, 'events.jsonl') })
  return { home, log, words: new ThreadWords(home, (input) => log.append(input)) }
}

const fileLines = (path: string) =>
  readFileSync(path, 'utf8')
    .trim()
    .split('\n')
    .map((one) => JSON.parse(one) as Record<string, unknown>)

describe('ThreadWords', () => {
  it('lands a said in a thread in the journal and its words in the thread file', async () => {
    const { home, log, words } = await opened()
    const said = await words.say('topic:t1', 'what broke checkout?', { key: 'k1', surface: 'tade' })
    expect(said).toEqual({ seq: 1, again: false })
    const [event] = await log.read()
    expect(event?.type).toBe('said')
    expect(event?.detail).toMatchObject({
      text: 'what broke checkout?',
      thread: 'topic:t1',
      n: 1,
      key: 'k1',
    })
    const path = threadFile(home, 'topic:t1')
    expect(path.startsWith(join(home, 'threads'))).toBe(true)
    expect(fileLines(path)).toEqual([
      expect.objectContaining({
        n: 1,
        author: 'you',
        surface: 'tade',
        text: 'what broke checkout?',
      }),
    ])
    await log.close()
  })

  it('answers a repeated key with the first answer, and refuses it for other words', async () => {
    const { home, log, words } = await opened()
    const first = await words.say('general:shop', 'hello', { key: 'k', surface: 'tade' })
    const again = await words.say('general:shop', 'hello', { key: 'k', surface: 'tade' })
    expect(again).toEqual({ seq: (first as { seq: number }).seq, again: true })
    expect(await words.say('general:shop', 'other', { key: 'k', surface: 'tade' })).toBe(
      'that key was used for other words',
    )
    expect(await log.read()).toHaveLength(1)
    expect(fileLines(threadFile(home, 'general:shop'))).toHaveLength(1)
    await log.close()
  })

  it('remembers the keys already said across a restart, from the journal', async () => {
    const { home, log, words } = await opened()
    await words.say('topic:t1', 'once', { key: 'k', surface: 'tade' })
    const after = new ThreadWords(home, (input) => log.append(input))
    after.remember(await log.read())
    expect(await after.say('topic:t1', 'once', { key: 'k', surface: 'tade' })).toEqual({
      seq: 1,
      again: true,
    })
    expect(await log.read()).toHaveLength(1)
    await log.close()
  })

  it("files Tade's reply as the next line, its said_back carrying n and never the words", async () => {
    const { home, log, words } = await opened()
    await words.say('task:shop/refunds', 'why?', { key: 'k', surface: 'tade' })
    const back = await words.reply('task:shop/refunds', 'because', {
      author: 'tade',
      surface: 'tade',
    })
    expect(back.type).toBe('said_back')
    expect(back.task).toBe('shop/refunds')
    expect(back.detail).toEqual({
      thread: 'task:shop/refunds',
      n: 2,
      author: 'tade',
      surface: 'tade',
    })
    expect((await words.read('task:shop/refunds')).map((one) => one.text)).toEqual([
      'why?',
      'because',
    ])
    // A task's thread is in the task's own folder, as a Server keeps `thread:<task>`.
    expect(threadFile(home, 'task:shop/refunds')).toBe(
      join(home, 'projects', 'shop', 'tasks', 'refunds', 'thread.jsonl'),
    )
    await log.close()
  })

  it('files a summary beside the words, its thread_summary carrying upTo and n and never the words', async () => {
    const { log, words } = await opened()
    await words.say('topic:t3', 'ship 0.6.1?', { key: 'k3', surface: 'tade' })
    await words.reply('topic:t3', 'after the two agents land', { author: 'tade', surface: 'tade' })
    const kept = await words.summary('topic:t3', 'Release waits on two agents.', 1_700, {
      author: 'tade',
      surface: 'tade',
    })
    expect(kept.type).toBe('thread_summary')
    expect(kept.task).toBeNull()
    expect(kept.detail).toEqual({
      thread: 'topic:t3',
      upTo: 1_700,
      n: 3,
      author: 'tade',
      surface: 'tade',
    })
    // Beside, never in place of: every word before it is still there.
    expect((await words.read('topic:t3')).map((one) => one.text)).toEqual([
      'ship 0.6.1?',
      'after the two agents land',
      'Release waits on two agents.',
    ])
    await log.close()
  })

  it('numbers past a torn line and a gap rather than handing a number out twice', async () => {
    const { home, log } = await opened()
    const path = threadFile(home, 'topic:t2')
    const words = new ThreadWords(home, (input) => log.append(input))
    await words.say('topic:t2', 'one', { key: 'a', surface: 'tade' })
    writeFileSync(
      path,
      `${JSON.stringify({ n: 7, at: '', author: 'you', surface: 'tade', text: 'seven' })}\n{"n": 8, "te`,
    )
    const fresh = new ThreadWords(home, (input) => log.append(input))
    await fresh.say('topic:t2', 'next', { key: 'b', surface: 'tade' })
    expect((await fresh.read('topic:t2')).map((one) => one.n)).toEqual([7, 8])
    // Read again from the disk: the new line is a line of its own, not glued to the torn one.
    const reread = new ThreadWords(home, (input) => log.append(input))
    expect((await reread.read('topic:t2')).map((one) => one.text)).toEqual(['seven', 'next'])
    await log.close()
  })

  it('refuses what is not a thread, and keeps every key in its own folder outside any project', async () => {
    const { home, log, words } = await opened()
    await expect(words.say('nope', 'x', { key: 'k', surface: 'tade' })).rejects.toThrow(
      'is not a thread',
    )
    expect(threadDir(home, 'topic:a/b')).not.toBe(threadDir(home, 'topic:a-b'))
    expect(threadDir(home, 'topic:..')).toBe(join(home, 'threads', 'topic%3A%2E%2E'))
    const long = threadDir(home, `finding:${'x'.repeat(220)}`)
    expect(long.startsWith(join(home, 'threads', 'finding%3A'))).toBe(true)
    expect(long.length - join(home, 'threads').length).toBeLessThan(100)
    await log.close()
  })

  it('is read by whoever only reads it: the words, none for a thread never written, a torn line skipped', async () => {
    const { home, log, words } = await opened()
    await words.reply('topic:t3', 'the build is green', { author: 'tade', surface: 'tade' })
    writeFileSync(threadFile(home, 'topic:t3'), '{"n": 2, "te', { flag: 'a' })
    expect((await readThreadWords(home, 'topic:t3')).map((one) => one.text)).toEqual([
      'the build is green',
    ])
    expect(await readThreadWords(home, 'topic:never')).toEqual([])
    await expect(readThreadWords(home, 'nope')).rejects.toThrow('is not a thread')
    await log.close()
  })
})
