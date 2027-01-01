import { lookHead, readLooks } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { claudeSaid } from '../src/checker.ts'
import { begins, checkerHeard, decided, endOf, letsGo, waits } from '../src/steps.ts'

// What a run says of itself as it goes: only what happened, and its end.

const TASK = 'shop/plans-page'
const finished = {
  at: 9,
  state: 'failed',
  summary: '1 looks wrong',
  decides: 'orchestrator',
} as never

describe('a run’s steps', () => {
  it('says each as it begins, drops a count with its step, and ends on the verdict', async () => {
    const home = tmp('tade-steps-')
    let now = 1_000
    await waits(home, TASK, now)
    expect((await readLooks(home, TASK)).map((one) => one.step)).toEqual(['waiting'])
    now = 2_000
    const steps = begins(home, TASK, 'r1', () => now)
    steps.say({ asked: 'Put the plans in order' })
    steps.say({ step: 'pictures', shots: ['a.png', 'b.png'], count: 2 })
    now = 5_000
    steps.say({ step: 'reading' })
    await steps.end(
      endOf(finished, [{ id: 'p1', point: 'in order', grade: 'looks wrong', evidence: 'e' }]),
    )
    // The one that waited gave its place to the run that took its turn.
    const looks = await readLooks(home, TASK)
    expect(looks).toHaveLength(1)
    expect(looks[0]).toMatchObject({
      run: 'r1',
      at: 2_000,
      since: 5_000,
      step: 'reading',
      asked: 'Put the plans in order',
      shots: ['a.png', 'b.png'],
      ended: { how: 'found', decides: 'orchestrator', points: [{ grade: 'looks wrong' }] },
    })
    expect(looks[0]).not.toHaveProperty('count')
    expect(steps.trouble()).toBeNull()
    // Nothing is said after the end.
    steps.say({ step: 'verdict' })
    await decided(home, TASK, 'r1', 'overruled')
    const after = (await readLooks(home, TASK))[0]
    expect(after?.step).toBe('reading')
    expect(after && lookHead(after)).toContain('overruled')
  })

  it('ends one that is let go with why, and never one that already ended', async () => {
    const home = tmp('tade-steps-')
    await waits(home, TASK, 1_000)
    await letsGo(home, TASK, 'no account had room', 3_000)
    await letsGo(home, TASK, 'again', 4_000)
    expect((await readLooks(home, TASK))[0]?.ended).toMatchObject({
      how: 'unable',
      says: 'no account had room',
    })
  })
})

describe('what the checker prints', () => {
  const line = (one: object) => `${JSON.stringify(one)}\n`
  const reads = (file: string) =>
    line({
      type: 'assistant',
      message: {
        content: [{ type: 'tool_use', name: 'Read', input: { file_path: `/r/shots/${file}` } }],
      },
    })
  const words = (text: string) =>
    line({
      type: 'stream_event',
      event: { type: 'content_block_delta', delta: { type: 'text_delta', text } },
    })
  const block = line({ type: 'stream_event', event: { type: 'content_block_start' } })

  it('counts each picture opened once, and its verdict once the answer has begun', () => {
    const on: string[] = []
    const heard = checkerHeard(['a.png', 'b.png'], {
      read: (count) => on.push(`read ${count}`),
      verdict: () => on.push('verdict'),
    })
    const printed = [
      'a warning on the other stream\n',
      block + words('I will look at the pictures first.'),
      reads('a.png') + reads('a.png') + reads('other.png') + reads('b.png'),
      block + words('`') + words('``json\n{') + words('"points":[]}'),
    ].join('')
    // However it is cut as it arrives.
    for (let at = 0; at < printed.length; at += 7) heard(printed.slice(at, at + 7))
    expect(on).toEqual(['read 1', 'read 2', 'verdict'])
  })

  it('reads live steps whose type key comes after their other keys', () => {
    const on: string[] = []
    const heard = checkerHeard(['a.png'], {
      read: (count) => on.push(`read ${count}`),
      verdict: () => on.push('verdict'),
    })
    heard(
      line({
        message: {
          content: [{ type: 'tool_use', name: 'Read', input: { file_path: '/r/shots/a.png' } }],
        },
        type: 'assistant',
      }) +
        line({ event: { type: 'content_block_start' }, type: 'stream_event' }) +
        line({
          event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '{' } },
          type: 'stream_event',
        }),
    )
    expect(on).toEqual(['read 1', 'verdict'])
  })

  it('reads a result by its type in either key order, alone and in a stream', () => {
    const oldOrder = line({ type: 'result', result: 'old', total_cost_usd: 0.1, num_turns: 3 })
    const newOrder = line({
      duration_api_ms: 20,
      result: 'new',
      total_cost_usd: 0.2,
      num_turns: 4,
      type: 'result',
    })
    for (const [result, word] of [
      [oldOrder, 'old'],
      [newOrder, 'new'],
    ] as const) {
      expect(claudeSaid(reads('a.png') + result)).toEqual(claudeSaid(result))
      expect(claudeSaid(reads('a.png') + result)?.result).toBe(word)
    }
  })

  it('returns null where the output really has no result', () => {
    expect(claudeSaid(reads('a.png') + words('still working'))).toBeNull()
    expect(claudeSaid(line({ type: 'assistant', message: { content: [] } }))).toBeNull()
    expect(claudeSaid('{"total_cost_usd":0.1,"num_turns":3}')).toBeNull()
  })
})
