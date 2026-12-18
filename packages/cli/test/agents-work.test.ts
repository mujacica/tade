import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import type { WorkJob } from '@tade/app/wire/work'
import type { WorkBatch, WorkOut, WorkPageOut } from '@tade/web'
import type { WorkSource } from '@tade/workbench'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { claudeSessionIdFor as sessionIdFor } from '../../../test/fixtures/old-harnesses.ts'
import { agentsWork } from '../src/agents-work.ts'

// The real thread, started as the window starts it, over records Claude Code
// would have written. Measured whole, over a record of 413 MB, by the commit
// that added it: a page was 0.3 s and the window was held up 9 ms at most.

const open: { close(): void }[] = []
afterEach(() => {
  for (const one of open.splice(0)) one.close()
})

const KEY = 'zz-secret-value-4411'
const never = new AbortController().signal

function here() {
  const root = tmp('tade-agents-work-')
  const door = agentsWork()
  open.push(door)
  const source = (task: string): WorkSource => ({
    harness: 'claude-code',
    task,
    cwd: '/work/shop',
    options: {
      runDir: join(root, 'runs'),
      socketDir: join(root, 'sockets'),
      approvals: 'bypass',
      account: { name: 'mine', dir: join(root, 'account'), kind: 'subscription' },
    },
    everyMs: 500,
    can: {} as WorkSource['can'],
  })
  const on = (task: string) => ({
    source: source(task),
    cleaning: { known: [KEY], places: { work: '/work/shop', tade: null, home: null } },
  })
  return {
    file(task: string) {
      const file = join(root, 'account', 'projects', '-work-shop', `${sessionIdFor(task)}.jsonl`)
      mkdirSync(dirname(file), { recursive: true })
      return file
    },
    page: async (task: string, wanted: object = {}) =>
      JSON.parse(
        (await door.ask(
          {
            ...on(task),
            kind: 'page',
            wanted: {
              thread: null,
              record: null,
              before: null,
              after: null,
              limit: 100,
              ...wanted,
            },
          },
          never,
        )) as string,
      ) as WorkPageOut,
    follow: async (task: string, cursor: { record: string; after: number }) => {
      const job: WorkJob = { ...on(task), kind: 'follow', thread: null, cursor, waitMs: 5_000 }
      return (await door.ask(job, never)) as WorkBatch
    },
  }
}

const line = (n: number, content: unknown[], type = 'assistant') =>
  `${JSON.stringify({
    parentUuid: null,
    isSidechain: false,
    type,
    message: { id: `m${n}`, content },
    uuid: `u${type}${n}`,
    timestamp: '2026-11-30T10:00:00.000Z',
  })}\n`
/** A call and what it answered: two events. */
const call = (n: number, answer: string) =>
  line(n, [{ type: 'tool_use', id: `t${n}`, name: 'Bash', input: { command: `test ${n}` } }]) +
  line(n, [{ type: 'tool_result', tool_use_id: `t${n}`, content: answer }], 'user')
const numbers = (events: readonly WorkOut[]) => events.map((one) => one.n)
const eventsIn = (batch: WorkBatch): WorkOut[] =>
  (JSON.parse(batch.json ?? '{"events":[]}') as { events: WorkOut[] }).events

describe('reading agents’ own records', () => {
  it('reads each through the harness its agent runs in, with every key out', async () => {
    const it = here()
    writeFileSync(it.file('shop/refunds'), call(1, `the key is ${KEY}`))
    const page = await it.page('shop/refunds')
    expect(page).toMatchObject({ harness: 'claude-code', why: null, earlier: null })
    expect(page.events).toMatchObject([
      { kind: 'call', call: 't1', tool: 'Bash', input: { words: 'command: test 1' } },
      { kind: 'result', call: 't1', text: { words: 'the key is …' } },
    ])
    expect(await it.page('shop/nobody')).toMatchObject({ record: '', events: [] })
  })

  it('reads ten thousand events, and follows ten agents at once, and holds nothing up', async () => {
    const it = here()
    const answer = 'what a command printed, a line of it\n'.repeat(40)
    const tasks = Array.from({ length: 10 }, (_, n) => `shop/agent-${n}`)
    for (const task of tasks) {
      const pairs = task === tasks[0] ? 5_000 : 100
      writeFileSync(
        it.file(task),
        Array.from({ length: pairs }, (_, n) => call(n, answer)).join(''),
      )
    }
    // The thread starting is not what is measured.
    await it.page(tasks[1] ?? '')
    const delay = monitorEventLoopDelay({ resolution: 5 })
    delay.enable()

    const all: number[] = []
    let after = -1
    for (;;) {
      const page = await it.page(tasks[0] ?? '', { after, limit: 500 })
      all.push(...numbers(page.events))
      after = page.next
      if (!page.more) break
    }
    expect(all).toHaveLength(10_000)
    expect(all.every((n, at) => at === 0 || n > (all[at - 1] ?? 0))).toBe(true)

    const got = await Promise.all(
      tasks.map(async (task) => {
        const { record, next } = await it.page(task, { limit: 1 })
        const seen: WorkOut[] = []
        let cursor = { record, after: next }
        for (let n = 0; n < 5; n++) {
          appendFileSync(it.file(task), call(90_000 + n, answer))
          while (seen.length < (n + 1) * 2) {
            const batch = await it.follow(task, cursor)
            seen.push(...eventsIn(batch))
            cursor = { record: batch.record, after: batch.next }
          }
        }
        return seen
      }),
    )
    delay.disable()
    for (const seen of got) {
      expect(seen).toHaveLength(10)
      expect(new Set(numbers(seen)).size).toBe(10)
    }
    expect(delay.percentile(99) / 1e6).toBeLessThan(50)
  }, 60_000)
})
