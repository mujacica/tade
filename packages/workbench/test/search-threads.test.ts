import { join } from 'node:path'
import { ConfigSchema, type EventInput, type TaskId } from '@tade/core'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { answerAgentTool } from '../src/agent-tools.ts'
import { EventLog } from '../src/events.ts'
import { agentSearchesThreads, SEARCH_THREADS, THREAD_HITS_MOST } from '../src/search-threads.ts'
import { replyInThread, ThreadWords } from '../src/thread-words.ts'

// A thread agent searching the person's other threads (design §9.1): their words in this machine's
// topic threads, on a real journal and real thread files, newest first — never its own thread, never
// a task's, and lent to thread agents alone.

const logs: EventLog[] = []
afterEach(async () => {
  await Promise.all(logs.splice(0).map((one) => one.close().catch(() => {})))
})

async function threads() {
  const home = tmp('tade-search-threads-')
  const log = await EventLog.open({ path: join(home, 'events.jsonl') })
  logs.push(log)
  const append = (input: EventInput) => log.append(input)
  const words = new ThreadWords(home, append)
  const host = {
    home,
    config: ConfigSchema.parse({}),
    events: (filter: Parameters<EventLog['read']>[0]) => log.read(filter),
  }
  await append({ type: 'place_made', detail: { place: 'channel:ops', name: 'ops', by: 'you' } })
  for (const [thread, home_, title] of [
    ['topic:fan', 'channel:general', 'Fan noise'],
    ['topic:disk', 'channel:ops', 'Disk space'],
    ['topic:here', 'channel:general', 'This one'],
  ] as const) {
    await append({
      type: 'thread_started',
      detail: { thread, home: home_, title, said: title, by: 'you' },
    })
  }
  // Each said a moment after the one before, so newest first has one answer.
  const later = () => new Promise((resolve) => setTimeout(resolve, 5))
  await words.say('topic:fan', 'why is the fan loud? Spotlight maybe', {
    key: 'a',
    surface: 'tade',
  })
  await later()
  await replyInThread(home, append, 'topic:fan', 'Spotlight is reindexing ~/Library.', {
    author: 'agent',
    surface: 'tade',
  })
  await later()
  await words.say('topic:disk', 'Downloads is 40 GB, is Spotlight to blame?', {
    key: 'b',
    surface: 'tade',
  })
  await words.say('topic:here', 'Spotlight again?', { key: 'c', surface: 'tade' })
  // A task's thread is its project's work: never searched.
  await words.say('task:app/refunds', 'Spotlight in the refunds task', {
    key: 'd',
    surface: 'tade',
  })
  return { host, home, log }
}

describe('tade_search_threads', () => {
  it('finds every word in the other topics, newest first, with title, channel and who said it', async () => {
    const { host } = await threads()
    const said = await agentSearchesThreads(host, {
      task: 'here/here',
      input: { text: 'Spotlight' },
    })
    const lines = said.split('\n')
    expect(lines[0]).toBe('Found 3 with "spotlight" in 2 other threads, newest first:')
    expect(lines[1]).toMatch(
      /^- “Disk space” in #ops · \d{4}-\d\d-\d\d \d\d:\d\d · the person: Downloads is 40 GB/,
    )
    expect(lines[2]).toMatch(/^- “Fan noise” in #general · .* · its agent: Spotlight is reindexing/)
    expect(lines[3]).toMatch(/^- “Fan noise” in #general · .* · the person: why is the fan loud/)
    // Never its own thread, never a task's.
    expect(said).not.toContain('Spotlight again?')
    expect(said).not.toContain('refunds task')
  })

  it('needs every word, and says plainly when nothing has them', async () => {
    const { host } = await threads()
    expect(
      await agentSearchesThreads(host, {
        task: 'here/here',
        input: { text: 'spotlight downloads' },
      }),
    ).toContain('Found 1 with "spotlight", "downloads"')
    expect(
      await agentSearchesThreads(host, { task: 'here/here', input: { text: 'kubernetes' } }),
    ).toBe('Nothing said in 2 other threads has all of "kubernetes".')
  })

  it('is refused, by throwing, to an agent that is not a thread’s, and for no words', async () => {
    const { host } = await threads()
    await expect(
      agentSearchesThreads(host, { task: 'app/refunds', input: { text: 'fan' } }),
    ).rejects.toThrow(
      'tade_search_threads is for the agent of a thread, and app/refunds is not one',
    )
    await expect(
      agentSearchesThreads(host, { task: 'here/here', input: { text: ' a ' } }),
    ).rejects.toThrow(/say what to look for/)
  })

  it('caps how many it answers', async () => {
    const { host, home, log } = await threads()
    for (let n = 0; n < THREAD_HITS_MOST + 5; n++)
      await replyInThread(home, (input) => log.append(input), 'topic:fan', `fan ${n}`, {
        author: 'tade',
        surface: 'tade',
      })
    const said = await agentSearchesThreads(host, {
      task: 'here/here',
      input: { text: 'fan', limit: 500 },
    })
    expect(said.split('\n').filter((one) => one.startsWith('- '))).toHaveLength(THREAD_HITS_MOST)
  })

  it('is answered through the one door every agent tool goes through', async () => {
    const { host, home, log } = await threads()
    const answered = await answerAgentTool(
      { home, log, threads: () => host },
      {
        run: 'r1',
        task: 'here/here' as TaskId,
        cwd: home,
        tool: SEARCH_THREADS,
        callId: 'c',
        input: { text: 'fan' },
      },
    )
    expect(answered).toContain('“Fan noise” in #general')
    await expect(
      answerAgentTool(
        { home, log },
        {
          run: 'r1',
          task: 'here/here' as TaskId,
          cwd: home,
          tool: SEARCH_THREADS,
          callId: 'c',
          input: { text: 'fan' },
        },
      ),
    ).rejects.toThrow(/cannot read the threads here/)
  })
})
