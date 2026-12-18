import { CONTINUE_AFTER_RESTART, type EventInput, RESTART_CUT_MS, type TadeEvent } from '@tade/core'
import type { RunId } from '@tade/harnesses-core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { FakeAdapter } from '../../workbench/test/workers-harness.ts'
import type { BoxedHarness } from '../src/harnesses.ts'
import { Supervision } from '../src/supervised.ts'

// A node restarted under a boxed agent mid-turn: its calls out leave through
// the node, so the call in flight went with it, and the harness — alive in its
// box — ended the turn in an error and waited at its prompt. On ipax, 13 Dec,
// the node that came back took the run up and nothing told it to carry on;
// somebody typed it in by hand. The node that comes back tells it, once.

const TASK = 'app/one'
const RUN = 'r_cut' as RunId

function journal(before: Array<{ type: 'turn_started' | 'turn_done'; run: string }>) {
  const lines: TadeEvent[] = before.map(
    (line, at) =>
      ({ seq: at + 1, ts: '2026-12-13T16:30:00Z', task: TASK, detail: {}, ...line }) as never,
  )
  return {
    lines,
    async append(input: EventInput): Promise<TadeEvent> {
      const line = { seq: lines.length + 1, ts: '2026-12-13T16:31:37Z', ...input } as TadeEvent
      lines.push(line)
      return line
    },
    async read(filter?: { task?: string; types?: readonly string[] }) {
      return lines.filter(
        (line) =>
          (!filter?.task || line.task === filter.task) &&
          (!filter?.types || filter.types.includes(line.type)),
      )
    },
    subscribe: () => () => {},
  }
}

async function takenBack(
  before: Parameters<typeof journal>[0],
  opts: { continues?: boolean; typed?: boolean } = {},
) {
  const adapter = new FakeAdapter()
  if (opts.continues === false) adapter.capabilities.continues = false
  if (opts.typed) adapter.capabilities.typed = true
  const harness: BoxedHarness = {
    routes: ['anthropic'],
    why: '',
    env: () => ({}),
    files: () => ({}),
    adapter: () => adapter,
  }
  const log = journal(before)
  const warned: string[] = []
  let now = 1_000
  const supervision = Supervision.reopen({
    home: tmp('tade-cut-'),
    box: 'b1',
    task: TASK,
    route: { kind: 'anthropic' },
    harness,
    approvals: 'bypass',
    base: 'http://127.0.0.1:1',
    journal: log,
    onWarning: (message) => warned.push(message),
    now: () => now,
  })
  expect(await supervision.resume(RUN, '/work')).toBe(true)
  return {
    adapter,
    supervision,
    warned,
    ended: (status: string) => adapter.emit(RUN, { type: 'turn_done', status }),
    continued: () => log.lines.filter((line) => line.type === 'agent_continued'),
    answered: () => log.lines.filter((line) => line.type === 'person_answered'),
    later: (ms: number) => {
      now += ms
    },
  }
}

const settled = () => new Promise((resolve) => setImmediate(resolve))

describe('a boxed agent its node restarted under', () => {
  it('is told to carry on once when the turn it was in ended in the error', async () => {
    const box = await takenBack([{ type: 'turn_started', run: RUN }])
    box.ended('error')
    await expect.poll(() => box.continued()).toHaveLength(1)
    // Queued, so it is never said across a turn it picked back up itself.
    expect(box.adapter.prompted).toEqual([
      { run: RUN, message: CONTINUE_AFTER_RESTART, whenBusy: 'queue' },
    ])
    expect(box.continued()[0]).toMatchObject({
      task: TASK,
      run: RUN,
      actor: `agent:${TASK}`,
      detail: { restarted: 'node' },
    })
    // One restart is one nudge: an error after that is the agent's own.
    box.ended('error')
    await settled()
    expect(box.adapter.prompted).toHaveLength(1)
    expect(box.continued()).toHaveLength(1)
  })

  it('is never taken for the person where its harness hears the nudge typed', async () => {
    const box = await takenBack([{ type: 'turn_started', run: RUN }], { typed: true })
    box.ended('error')
    await expect.poll(() => box.continued()).toHaveLength(1)
    box.adapter.emit(RUN, { type: 'typed_in_lane', words: CONTINUE_AFTER_RESTART })
    // What the person does type after it is still theirs.
    box.adapter.emit(RUN, { type: 'typed_in_lane', words: 'and run the tests' })
    await expect.poll(() => box.answered()).toHaveLength(1)
    expect(box.answered()[0]?.detail).toMatchObject({ words: 'and run the tests', how: 'lane' })
  })

  it('is left alone where it was idle when the node went', async () => {
    const box = await takenBack([
      { type: 'turn_started', run: RUN },
      { type: 'turn_done', run: RUN },
    ])
    box.ended('error')
    await settled()
    expect(box.adapter.prompted).toEqual([])
    expect(box.continued()).toEqual([])
  })

  it('is left alone where nothing says it had a turn, or another run had', async () => {
    const box = await takenBack([{ type: 'turn_started', run: 'r_other' }])
    box.ended('error')
    await settled()
    expect(box.adapter.prompted).toEqual([])
  })

  it('is left alone where the turn it was in went through after all', async () => {
    const box = await takenBack([{ type: 'turn_started', run: RUN }])
    box.ended('ok')
    box.ended('error')
    await settled()
    expect(box.adapter.prompted).toEqual([])
  })

  it('is left alone where the error is heard long after it was taken back', async () => {
    const box = await takenBack([{ type: 'turn_started', run: RUN }])
    box.later(RESTART_CUT_MS + 1)
    box.ended('error')
    await settled()
    expect(box.adapter.prompted).toEqual([])
  })

  it('is never nudged where its harness cannot pick a cut-off turn back up', async () => {
    const box = await takenBack([{ type: 'turn_started', run: RUN }], { continues: false })
    box.ended('error')
    await settled()
    expect(box.adapter.prompted).toEqual([])
  })

  it('says it could not be told, and writes down nothing it was not told', async () => {
    const box = await takenBack([{ type: 'turn_started', run: RUN }])
    box.adapter.prompt = async () => {
      throw new Error('it has no lane in its box to type into')
    }
    box.ended('error')
    await expect.poll(() => box.warned).toHaveLength(1)
    expect(box.warned[0]).toBe(
      `${TASK} was cut off when its node restarted and could not be told to carry on: it has no lane in its box to type into`,
    )
    expect(box.continued()).toEqual([])
  })

  it('stops listening to a run that is gone', async () => {
    const box = await takenBack([{ type: 'turn_started', run: RUN }])
    await box.supervision.gone(RUN, 0)
    box.ended('error')
    await settled()
    expect(box.adapter.prompted).toEqual([])
  })
})
