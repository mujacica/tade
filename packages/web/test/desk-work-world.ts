import { PROTOCOL_VERSION } from '../src/protocol.ts'
import {
  noPiece,
  noWork,
  type WorkBatch,
  type WorkIn,
  type WorkOut,
  type WorkPageOut,
  workOut,
  workPiece,
  workText,
} from '../src/work.ts'
import { noFound, type WebWorkFinding, WORK_FOUND, workFound } from '../src/work-find.ts'
import { NOW } from './fixtures.ts'

// Made-up agents' work for the Desk, and a machine that reads it out as the
// window does: pages, a stream, the rest of a long text, and a search. Every
// name and word in it is invented.

const CLEANING = { known: [], places: { work: null, tade: null, home: null } }

type Said<T> = T extends unknown ? Omit<T, 'n' | 'at'> : never
export type DeskEvent = Said<WorkIn>

/** One agent's record, which can be written to. */
export class DeskRecord {
  readonly record: string
  readonly events: WorkIn[] = []
  threads: WorkPageOut['threads'] = []
  can: Record<string, string | null> = {}
  private waits: (() => void)[] = []

  constructor(record: string, events: readonly DeskEvent[] = []) {
    this.record = record
    this.add(...events)
  }

  /** Written now: whoever follows it is told. */
  add(...events: readonly DeskEvent[]): void {
    for (const one of events) {
      const n = this.events.length
      this.events.push({ ...one, n, at: NOW - 3_600_000 + n * 4_000 } as WorkIn)
    }
    for (const one of this.waits.splice(0)) one()
  }

  written(signal: AbortSignal): Promise<void> {
    return new Promise((done) => {
      this.waits.push(done)
      signal.addEventListener('abort', () => done(), { once: true })
    })
  }
}

/** The window's half, over records held here: `by` is told the task and the thread. */
export function deskWorkOf(
  by: (task: string, thread: string | null) => DeskRecord | null,
): WebWorkFinding {
  const out = (one: WorkIn): WorkOut => workOut(one, CLEANING)
  return {
    async page(task, wanted) {
      const held = by(task, wanted.thread)
      if (held === null) return JSON.stringify(noWork('none'))
      const reset = wanted.record !== null && wanted.record !== held.record
      const end = wanted.before ?? held.events.length
      const from = wanted.after !== null ? wanted.after + 1 : Math.max(0, end - wanted.limit)
      const events = held.events.slice(from, wanted.after !== null ? from + wanted.limit : end)
      return JSON.stringify({
        v: PROTOCOL_VERSION,
        why: null,
        harness: 'claude',
        can: held.can,
        record: held.record,
        reset,
        events: events.map(out),
        earlier: from > 0 ? from : null,
        next: (events.at(-1)?.n ?? from - 1) as number,
        more: from + events.length < held.events.length,
        threads: wanted.before === null && wanted.after === null ? held.threads : [],
      })
    },
    async piece(task, wanted) {
      const held = by(task, wanted.thread)
      const one = held?.events[wanted.n]
      const whole = one === undefined ? null : workText(one, wanted.text, CLEANING)
      return JSON.stringify(whole === null ? noPiece('gone') : workPiece(whole, wanted.from))
    },
    async follow(task, thread, cursor, signal): Promise<WorkBatch> {
      const held = by(task, thread)
      if (held === null) return { json: null, reset: true, record: '', next: -1, why: 'none' }
      const end = held.events.length - 1
      const at = { reset: false, record: held.record, why: null }
      if (cursor === null) return { ...at, json: null, next: end }
      if (cursor.record !== held.record) return { ...at, json: null, reset: true, next: end }
      while (held.events.length - 1 <= cursor.after && !signal.aborted) await held.written(signal)
      const events = held.events.slice(cursor.after + 1, cursor.after + 101).map(out)
      const next = events.at(-1)?.n ?? cursor.after
      const frame = { v: PROTOCOL_VERSION, record: held.record, next, events }
      return { ...at, json: events.length === 0 ? null : JSON.stringify(frame), next }
    },
    async find(task, wanted) {
      const held = by(task, wanted.thread)
      if (held === null) return JSON.stringify(noFound('none'))
      const found = []
      let n = wanted.before ?? held.events.length
      // Two hundred looked at an ask: a piece of it, as the thread's are.
      for (const stop = Math.max(0, n - 200); n > stop && found.length < WORK_FOUND; n -= 1) {
        const one = held.events[n - 1] as WorkIn
        const hit = workFound(one, wanted.words, CLEANING)
        if (hit !== null) found.push(hit)
      }
      const to = held.events[n]?.at
      return JSON.stringify({
        ...noFound(null),
        record: held.record,
        found,
        next: n === 0 ? null : n,
        to: to === undefined ? null : new Date(to).toISOString(),
      })
    },
  }
}

const reply = (text: string): DeskEvent => ({ kind: 'reply', message: null, text, part: null })
const sent = (text: string, images: string[] = []): DeskEvent => ({ kind: 'sent', text, images })
let calls = 0
/** A step and what came of it. */
export function step(
  tool: string,
  input: Record<string, unknown>,
  ok: boolean | null = true,
  text = 'done',
): DeskEvent[] {
  calls += 1
  const call = `call_${calls}`
  return [{ kind: 'call', call, tool, input }, { kind: 'result', call, ok, text } as DeskEvent]
}

/** An agent in the middle of its work, with every kind of event there is. */
export function deskWork(over: { question?: boolean; going?: boolean } = {}): DeskRecord {
  const held = new DeskRecord('wk', [
    sent('Webhooks that fail are retried with an empty body. Find out why and fix it.', [
      'screenshot.png',
    ]),
    {
      kind: 'thought',
      message: null,
      text: 'The body is probably a stream. A stream is read once, so the second try has nothing to send.',
      part: null,
    },
    reply('I will look at how a retry is sent first.'),
    ...step(
      'Read',
      { file_path: 'src/webhooks/retry.ts' },
      true,
      'export async function retry() {}',
    ),
    ...step('Grep', { pattern: 'duplex' }),
    ...step(
      'Bash',
      { command: 'pnpm vitest run test/retry.test.ts' },
      false,
      'expected 312 to be 0',
    ),
    ...step('Read', { file_path: 'test/retry.test.ts' }, null),
    ...step(
      'Bash',
      {
        command:
          'node --inspect-brk node_modules/vitest/vitest.mjs run test/retry.test.ts --reporter=verbose --only-this-file --and-a-long-list-of-flags --that-goes-on',
      },
      true,
      'Tests 48 passed (48)\n'.repeat(700),
    ),
    reply(
      'The first retry sends an empty body. I can repeat it every time.\n\n| Try | Body sent |\n|---|---|\n| 1 | 312 bytes |\n| 2 | 0 bytes |\n\nThe body is a stream, and a stream is read **once**:\n\n```ts\nawait fetch(url, { method: "POST", body: request.body, duplex: "half" })\n```',
    ),
    {
      kind: 'todo',
      whole: true,
      items: [
        { id: '1', text: 'Find why the body is empty', state: 'done' },
        { id: '2', text: 'Keep the body in memory', state: 'doing' },
        { id: '3', text: 'Add a test that fails without this', state: 'waiting' },
        { id: '4', text: 'Upgrade the whole client', state: 'dropped' },
      ],
    },
    {
      kind: 'call',
      call: 'h1',
      tool: 'Task',
      input: { prompt: 'look' },
    },
    {
      kind: 'helper',
      thread: 'side1',
      call: 'h1',
      name: 'Explore',
      about: 'Find every place that sends a webhook',
      state: 'done',
      text: 'Three places send one: retry.ts, first.ts and replay.ts.',
    },
    { kind: 'result', call: 'h1', ok: true, text: 'Three places' } as DeskEvent,
    { kind: 'note', about: 'shortened', text: 'It made its own notes shorter.' },
    sent('Can you keep the change small?'),
    ...step('Edit', { file_path: 'src/webhooks/retry.ts' }),
    { kind: 'turn', state: 'failed', text: 'The model was too busy to answer.' },
    sent('Go on'),
    reply(
      'Yes. The built-in fetch cannot send a half-read body again, and `undici` 8 can:\n\n1. Keep the body in memory, as it is under 1 MB.\n2. Send the same bytes on every try.\n3. Add a test that fails without this.',
    ),
  ])
  held.threads = [{ id: 'side1', call: 'h1', name: 'Explore', about: null, done: true, at: null }]
  if (over.question === true)
    held.add({
      kind: 'question',
      call: 'q1',
      plan: null,
      asks: [
        {
          ask: 'Crash reports come from iOS 16 and later. Which should the fix support?',
          short: 'Versions',
          many: false,
          options: [
            { label: 'iOS 16 and later', about: 'Everyone who has the app now.' },
            {
              label: 'iOS 17 and later',
              about: 'Simpler, and 4 in 100 people stay on the old one.',
            },
          ],
        },
      ],
    })
  if (over.going === true)
    held.add({
      kind: 'call',
      call: 'going',
      tool: 'Bash',
      input: { command: 'pnpm vitest run' },
    })
  return held
}

/** A helper's own work. */
export const deskHelper = () =>
  new DeskRecord('side', [
    sent('Find every place that sends a webhook'),
    ...step('Grep', { pattern: 'sendWebhook' }),
    ...step('Read', { file_path: 'src/webhooks/replay.ts' }),
    reply('Three places send one: `retry.ts`, `first.ts` and `replay.ts`.'),
  ])

/** A long day: `rounds` of being told, four steps and an answer. */
export function longWork(rounds: number): DeskRecord {
  const held = new DeskRecord('long')
  for (let n = 0; n < rounds; n += 1)
    held.add(
      sent(`Round ${n}: what is next?`),
      ...step('Read', { file_path: `src/file-${n}.ts` }),
      ...step('Bash', { command: `pnpm vitest run test/file-${n}.test.ts` }),
      reply(
        `Answer ${n}. ${'It does what was asked, and nothing else changed. '.repeat(1 + (n % 5))}${n === 7 ? 'The lighthouse is here.' : ''}`,
      ),
    )
  return held
}
