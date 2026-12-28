import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema } from '@tade/core'
import { storePath } from '@tade/harnesses-durable'
import { ORCHESTRATOR_TASK } from '@tade/orchestrator'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { calling, type Stored, stored } from '../../harnesses/durable/test/stored.ts'
import { callAnswers, historyThrough, recordAt, recordSearch } from '../src/record-search.ts'

// The real thread, started as the window starts it, over the orchestrator's
// Pi Durable store, written by a real Harness on a faux model where the
// orchestrator's agent host would have.

const open: { close(): void | Promise<void> }[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await one.close()
})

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
const said = (text: string) => answer([{ type: 'text', text }])

/** The orchestrator's own store under `home`, with a Harness answering `steps` in turn. */
async function orchestrating(home: string, cwd: string, steps: Step[]): Promise<Stored> {
  const config = ConfigSchema.parse({})
  const one = await stored(storePath(recordAt(home, config).runDir, ORCHESTRATOR_TASK), cwd, steps)
  open.push(one)
  return one
}

describe('searching the orchestrator’s record', () => {
  it('reads it through the harness the orchestrator runs in', async () => {
    const home = tmp('tade-record-home-')
    const config = ConfigSchema.parse({ orchestrator: { harness: 'durable' } })
    const one = await orchestrating(home, home, [said('The pears are ripe.')])
    await one.turn('What about the pears?')
    const door = recordSearch(home, () => config)
    open.push(door)
    const got = await door.ask(
      {
        kind: 'find',
        words: ['ripe'],
        from: 'end',
        first: null,
        theirs: [],
        known: [],
        places: { work: null, tade: home, home: null },
      },
      new AbortController().signal,
    )
    expect(got).toMatchObject({
      found: [{ kind: 'reply', said: 'The pears are ripe.', page: 'end' }],
      next: null,
    })
    // And the same record read back as the window reads its own scrollback.
    const page = await historyThrough(door)({ limit: 60 })
    expect(page).toMatchObject({
      items: [
        { kind: 'sent', text: 'What about the pears?' },
        { kind: 'reply', text: 'The pears are ripe.' },
      ],
      earlier: null,
    })
  }, 30_000)

  it('reads one call’s whole answer out of the same record, and nothing for a call it does not hold', async () => {
    const home = tmp('tade-record-home-')
    const config = ConfigSchema.parse({})
    // Far past the head a page of history holds of it, and short of where the
    // bash tool cuts what a command printed before it is ever stored.
    const whole = `${'a line of what it printed\n'.repeat(1_000)}the last`
    writeFileSync(join(home, 'printed.txt'), whole)
    const one = await orchestrating(home, home, [
      calling({
        type: 'toolCall',
        id: 't1',
        name: 'bash',
        arguments: { command: 'cat printed.txt' },
      } as Parameters<typeof calling>[0]),
      said('Read it.'),
    ])
    await one.turn('print it')
    const door = recordSearch(home, () => config)
    open.push(door)
    const page = await historyThrough(door)({ limit: 60 })
    expect(page.items.find((item) => item.kind === 'tool')).toMatchObject({ id: 't1', cut: true })
    const answers = callAnswers(home, () => config)
    expect((await answers('t1'))?.result).toBe(whole)
    expect(await answers('t2')).toBeNull()
  }, 30_000)
})
