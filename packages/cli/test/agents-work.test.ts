import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import type { WorkJob } from '@tade/app/wire/work'
import { storePath } from '@tade/harnesses-durable'
import type { WorkBatch, WorkOut, WorkPageOut } from '@tade/web'
import type { WorkSource } from '@tade/workbench'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { calling, type Stored, stored } from '../../harnesses/durable/test/stored.ts'
import { agentsWork } from '../src/agents-work.ts'

// The real thread, started as the window starts it, over Pi Durable stores a
// real Harness wrote on a faux model, where the agent host would have. Measured
// whole, over a record of 413 MB, by the commit that added it: a page was 0.3 s
// and the window was held up 9 ms at most.

const open: { close(): void | Promise<void> }[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await one.close()
})

const KEY = 'zz-secret-value-4411'
const never = new AbortController().signal

type Step = Parameters<typeof stored>[2][number]

/** pi-ai's faux answer, as `fauxAssistantMessage` makes one, so this package needs no pi-ai of its own. */
const answer = (content: unknown[], stopReason: 'stop' | 'toolUse' = 'stop'): Step =>
  ({
    role: 'assistant',
    content,
    api: 'faux',
    provider: 'faux',
    model: 'm',
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason,
    timestamp: Date.now(),
  }) as Step
const call = (id: string, name: string, args: Record<string, unknown>) =>
  ({ type: 'toolCall', id, name, arguments: args }) as Parameters<typeof calling>[0]
/** One answer reading `path` `count` times at once — two events each, the call and what it got. */
const reads = (id: string, count: number, path: string) =>
  answer(
    Array.from({ length: count }, (_, n) => call(`${id}-${n}`, 'read', { path })),
    'toolUse',
  )
const said = (text: string) => answer([{ type: 'text', text }])

/**
 * `steps` in order, whatever else the Harness asks its model: a long record runs past the faux
 * model's context, and the summary Pi Durable asks for then is answered as one rather than with
 * the next of `steps`.
 */
function answering(steps: Step[]): Step[] {
  let at = 0
  const next = ((context: { messages: unknown[] }) =>
    JSON.stringify(context.messages.at(-1)).includes('conversation to summarize')
      ? said('What came before, in short.')
      : steps[at++]) as unknown as Step
  return Array.from({ length: steps.length * 2 }, () => next)
}

function here() {
  const root = tmp('tade-agents-work-')
  const cwd = tmp('tade-agents-work-shop-')
  const runDir = join(root, 'runs')
  const door = agentsWork()
  open.push(door)
  const source = (task: string): WorkSource => ({
    harness: 'durable',
    task,
    cwd,
    options: {
      runDir,
      socketDir: join(root, 'sockets'),
      approvals: 'bypass',
      account: { name: 'mine', dir: join(root, 'account'), kind: 'subscription' },
    },
    everyMs: 500,
    can: {} as WorkSource['can'],
  })
  const on = (task: string) => ({
    source: source(task),
    cleaning: { known: [KEY], places: { work: cwd, tade: null, home: null } },
  })
  return {
    /** The agent's store, where its host keeps it, with a Harness answering `steps` in turn. */
    cwd,
    async agent(task: string, steps: Step[]): Promise<Stored> {
      const one = await stored(storePath(runDir, task), cwd, answering(steps))
      open.push(one)
      return one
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

const numbers = (events: readonly WorkOut[]) => events.map((one) => one.n)
const eventsIn = (batch: WorkBatch): WorkOut[] =>
  (JSON.parse(batch.json ?? '{"events":[]}') as { events: WorkOut[] }).events

describe('reading agents’ own records', () => {
  it('reads each through the harness its agent runs in, with every key out', async () => {
    const it = here()
    const one = await it.agent('shop/refunds', [
      calling(call('t1', 'bash', { command: `echo the key is ${KEY}` })),
      said('Done.'),
    ])
    await one.turn('look')
    const page = await it.page('shop/refunds')
    expect(page).toMatchObject({ harness: 'durable', why: null, earlier: null })
    expect(page.events).toMatchObject([
      { kind: 'sent', text: { words: 'look' } },
      { kind: 'call', call: 't1', tool: 'bash', input: { words: 'command: echo the key is …' } },
      { kind: 'result', call: 't1', text: { words: 'the key is …' } },
      { kind: 'reply', text: { words: 'Done.' } },
      { kind: 'turn', state: 'done' },
    ])
    expect(JSON.stringify(page)).not.toContain(KEY)
    expect(await it.page('shop/nobody')).toMatchObject({ record: '', events: [] })
  })

  it('reads ten thousand events, and follows ten agents at once, and holds nothing up', async () => {
    const it = here()
    // One short line, named from where the agent works: ten thousand calls of
    // anything longer are past the faux model's context, which then compacts.
    const printed = 'printed.txt'
    writeFileSync(join(it.cwd, printed), 'ok\n')
    const tasks = Array.from({ length: 10 }, (_, n) => `shop/agent-${n}`)
    // Five more turns of each, said after it is first read, then followed.
    const later = () =>
      Array.from({ length: 5 }, (_, n) => [reads(`m${n}`, 1, printed), said('Again.')]).flat()
    const agents = await Promise.all(
      tasks.map(async (task) => {
        // The first is the long one: 5,000 calls, each answered, in one turn.
        const first = task === tasks[0]
        const steps = first
          ? Array.from({ length: 10 }, (_, s) => reads(`c${s}`, 500, printed))
          : [reads('c', 50, printed)]
        const one = await it.agent(task, [...steps, said('Done.'), ...later()])
        await one.turn('begin')
        return one
      }),
    )
    // The thread starting is not what is measured.
    await it.page(tasks[1] ?? '')
    // How long the window's thread was held up, read over each stretch that is
    // the reading alone: one histogram turned off and on again counts the gap.
    const held: number[] = []
    const measured = async <T>(read: () => Promise<T>): Promise<T> => {
      const delay = monitorEventLoopDelay({ resolution: 5 })
      delay.enable()
      try {
        return await read()
      } finally {
        delay.disable()
        held.push(delay.percentile(99) / 1e6)
      }
    }

    const all: WorkOut[] = []
    await measured(async () => {
      let after = -1
      for (;;) {
        const page = await it.page(tasks[0] ?? '', { after, limit: 500 })
        all.push(...page.events)
        after = page.next
        if (!page.more) break
      }
    })
    // What it was sent, 5,000 calls and their answers, its reply and the turn's end.
    expect(all.filter((one) => one.kind === 'call')).toHaveLength(5_000)
    expect(all.filter((one) => one.kind === 'result')).toHaveLength(5_000)
    expect(all.filter((one) => one.kind === 'reply')).toMatchObject([{ text: { words: 'Done.' } }])
    const order = numbers(all)
    expect(order.every((n, at) => at === 0 || n > (order[at - 1] ?? 0))).toBe(true)

    // Each round is written first and then followed, ten agents at once: the
    // Harness writing is the agent host's work, on a process of its own in
    // Tade, so it is kept out of what the window is measured as held up by.
    const cursors = await Promise.all(
      tasks.map(async (task) => {
        const { record, next } = await it.page(task, { limit: 1 })
        return { record, after: next }
      }),
    )
    const got: WorkOut[][] = tasks.map(() => [])
    for (let n = 0; n < 5; n++) {
      await Promise.all(agents.map((agent) => agent.turn(`more ${n}`)))
      await measured(() =>
        Promise.all(
          tasks.map(async (task, at) => {
            const seen = got[at] as WorkOut[]
            while (seen.filter((one) => one.kind === 'turn').length < n + 1) {
              const batch = await it.follow(task, cursors[at] as { record: string; after: number })
              expect(batch.reset).toBe(false)
              seen.push(...eventsIn(batch))
              cursors[at] = { record: batch.record, after: batch.next }
            }
          }),
        ),
      )
    }
    for (const seen of got) {
      // Each turn's call followed once, never twice, in the order it was written.
      expect(seen.filter((one) => one.kind === 'call')).toHaveLength(5)
      expect(seen.filter((one) => one.kind === 'sent')).toHaveLength(5)
      const n = numbers(seen)
      expect(n.every((one, at) => at === 0 || one > (n[at - 1] ?? 0))).toBe(true)
    }
    expect(Math.max(...held)).toBeLessThan(50)
  }, 120_000)
})
