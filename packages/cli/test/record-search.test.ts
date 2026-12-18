import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ConfigSchema } from '@tade/core'
import { ORCHESTRATOR_TASK } from '@tade/orchestrator'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { claudeSessionIdFor as sessionIdFor } from '../../../test/fixtures/old-harnesses.ts'
import { callAnswers, historyThrough, recordSearch } from '../src/record-search.ts'

// The real thread, started as the window starts it, over a record Claude Code
// would have written.

const open: { close(): void }[] = []
afterEach(() => {
  for (const one of open.splice(0)) one.close()
})

describe('searching the orchestrator’s record', () => {
  it('reads it through the harness the orchestrator runs in', async () => {
    const home = tmp('tade-record-home-')
    const account = { harness: 'claude-code', kind: 'subscription' as const }
    const config = ConfigSchema.parse({
      orchestrator: { harness: 'claude-code', account: 'mine' },
      accounts: { mine: account },
    })
    const folder = join(home, 'accounts', 'mine', 'projects', 'somewhere')
    await mkdir(folder, { recursive: true })
    const line = (type: string, content: unknown, at: string) =>
      JSON.stringify({ type, timestamp: at, message: { role: type, content } })
    await writeFile(
      join(folder, `${sessionIdFor(ORCHESTRATOR_TASK)}.jsonl`),
      `${line('user', 'What about the pears?', '2026-10-01T10:00:00.000Z')}\n${line(
        'assistant',
        [{ type: 'text', text: 'The pears are ripe.' }],
        '2026-10-01T10:00:05.000Z',
      )}\n`,
    )
    const door = recordSearch(home, config)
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
      items: [{ kind: 'sent' }, { kind: 'reply', text: 'The pears are ripe.' }],
      earlier: null,
    })
  }, 30_000)

  it('reads one call’s whole answer out of the same record, and nothing for a call it does not hold', async () => {
    const home = tmp('tade-record-home-')
    const config = ConfigSchema.parse({
      orchestrator: { harness: 'claude-code', account: 'mine' },
      accounts: { mine: { harness: 'claude-code', kind: 'subscription' } },
    })
    const folder = join(home, 'accounts', 'mine', 'projects', 'somewhere')
    await mkdir(folder, { recursive: true })
    const line = (type: string, content: unknown) =>
      JSON.stringify({
        type,
        timestamp: '2026-10-01T10:00:00.000Z',
        message: { role: type, content },
      })
    const whole = `${'a line of what it printed\n'.repeat(5_000)}the last`
    await writeFile(
      join(folder, `${sessionIdFor(ORCHESTRATOR_TASK)}.jsonl`),
      `${line('assistant', [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }])}\n${line(
        'user',
        [{ type: 'tool_result', tool_use_id: 't1', content: whole }],
      )}\n`,
    )
    const answers = callAnswers(home, config)
    expect((await answers('t1'))?.result).toBe(whole)
    expect(await answers('t2')).toBeNull()
  })
})
