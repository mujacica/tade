import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import {
  answerOn,
  compactionsIn,
  contextIn,
  conversationKey,
  historyLine,
  historyOn,
  limitsIn,
  rememberThread,
  rolloutFor,
  spentIn,
  spentOn,
  threadOf,
  turnIn,
  whoIn,
} from '../src/sessions.ts'

// Codex's own records, read as Codex writes them — against a real rollout of
// the shape a real one has, never a kinder one.

const THREAD = '01a0c2ef-021a-7c61-9d70-c2025f5a59ec'
const ROLLOUT = `rollout-2026-09-21T09-47-18-${THREAD}.jsonl`

const fixture = (name: string): string =>
  fileURLToPath(new URL(`../../../../test/fixtures/transcripts/codex/${name}`, import.meta.url))

/** A Codex home with one thread in it, filed the way Codex files one. */
function homeWith(file: string): string {
  const home = tmp('tade-codex-records-')
  const dir = join(home, 'sessions', '2026', '09', '21')
  mkdirSync(dir, { recursive: true })
  cpSync(file, join(dir, ROLLOUT))
  return home
}

describe('the thread a task talks in', () => {
  it('names a task the same way every time, and two tasks differently', () => {
    expect(conversationKey('app/refunds')).toBe(conversationKey('app/refunds'))
    expect(conversationKey('app/refunds')).not.toBe(conversationKey('app/refund'))
  })

  it('is nothing until Codex has said one, and is read back after', async () => {
    const state = tmp('tade-codex-state-')
    expect(await threadOf('app/refunds', state)).toBeNull()
    await rememberThread('app/refunds', state, THREAD)
    expect(await threadOf('app/refunds', state)).toBe(THREAD)
    // Another task's note is its own.
    expect(await threadOf('app/logout', state)).toBeNull()
  })

  it('finds the file Codex filed a thread in, by date, and says so when there is none', async () => {
    const home = homeWith(fixture(`0.154/${ROLLOUT}`))
    expect(await rolloutFor(THREAD, home)).toBe(join(home, 'sessions/2026/09/21', ROLLOUT))
    expect(await rolloutFor('nobody-at-all', home)).toBeNull()
    expect(await rolloutFor(THREAD, tmp('tade-codex-empty-'))).toBeNull()
  })
})

describe('what a rollout says', () => {
  const text = () => readFileSync(fixture(`0.154/${ROLLOUT}`), 'utf8')

  it('counts the thread’s tokens, with what was read from the cache kept apart', () => {
    const spent = spentIn(text())
    // Codex counts cached reads inside its input tokens; Tade does not.
    expect(spent).toMatchObject({
      input: 27871 - 23040,
      cacheRead: 23040,
      cacheWrite: 0,
      output: 71,
      tokens: 27942,
      messages: 2,
      model: 'gpt-5.6-terra',
    })
  })

  it('never prices a turn, because Codex writes no price down', () => {
    expect(spentIn(text()).usd).toBe(0)
  })

  it('says how full the context is, against the window its model has', () => {
    const full = contextIn(text())
    expect(full?.tokens).toBe(27942)
    expect(full?.percent).toBeCloseTo((27942 / 258400) * 100, 5)
  })

  it('reads each window by how long it is, the shorter first', () => {
    const limits = limitsIn(text(), 1_000)
    expect(limits).toEqual({
      at: 1_000,
      windows: [
        { minutes: 300, used: 13, resetsAt: 1792568749000 },
        { minutes: 10_080, used: 3.5, resetsAt: 1792999999000 },
      ],
    })
  })

  it('adds up what it can from a release that wrote no running total', () => {
    const older = readFileSync(
      fixture('0.104/rollout-2026-09-11T10-00-00-aaaaaaaa-0000-7000-8000-000000000002.jsonl'),
      'utf8',
    )
    // Nothing to count, and nothing invented: it says so rather than guessing.
    expect(spentIn(older)).toMatchObject({ tokens: 0, messages: 0, usd: 0 })
  })

  it('counts the compactions Codex wrote down, and none where it wrote none', () => {
    expect(compactionsIn(text())).toBe(0)
    expect(compactionsIn(readFileSync(fixture('0.154/work.jsonl'), 'utf8'))).toBe(1)
  })

  it('skips a line it cannot read rather than throwing over it', () => {
    const half = `${text().split('\n').slice(0, 8).join('\n')}\n{"type":"event_msg","payl`
    expect(spentIn(half).tokens).toBe(13645)
    expect(() => spentIn('not json at all\n\n{}\n[]\n')).not.toThrow()
    expect(spentIn('not json at all').tokens).toBe(0)
    expect(contextIn('{"type":"nonsense"}')).toBeNull()
    expect(limitsIn('{}', 1)).toBeNull()
  })
})

describe('a turn under way', () => {
  it('is read from where Codex wrote a turn starting and ending, since it started', () => {
    expect(turnIn(readFileSync(fixture(`0.154/${ROLLOUT}`), 'utf8'))).toBeNull()
    const asking = readFileSync(
      fixture('0.104/rollout-2026-09-11T10-00-00-aaaaaaaa-0000-7000-8000-000000000002.jsonl'),
      'utf8',
    )
    expect(turnIn(asking)).toEqual({ since: Date.parse('2026-09-11T10:00:01.000Z') })
    const cut =
      '{"timestamp":"2026-09-11T10:00:09.000Z","type":"event_msg","payload":{"type":"turn_aborted"}}'
    expect(turnIn(`${asking}${cut}\n`)).toBeNull()
    expect(turnIn('')).toBeNull()
  })
})

describe('what a task has spent', () => {
  it('is nothing for a task with no thread, and its thread’s total once it has one', async () => {
    const home = homeWith(fixture(`0.154/${ROLLOUT}`))
    const state = tmp('tade-codex-state-')
    expect(await spentOn('app/refunds', state, home)).toMatchObject({ tokens: 0, messages: 0 })
    await rememberThread('app/refunds', state, THREAD)
    expect(await spentOn('app/refunds', state, home)).toMatchObject({ tokens: 27942 })
    // A note pointing at a thread this home has never heard of is not spend.
    await rememberThread('app/logout', state, 'a-thread-nobody-kept')
    expect(await spentOn('app/logout', state, home)).toMatchObject({ tokens: 0 })
  })
})

describe('who a Codex home is signed in as', () => {
  it('reads the claims of the sign-in it keeps, and nothing else', async () => {
    const home = tmp('tade-codex-auth-')
    const claims = {
      email: 'someone@example.com',
      'https://api.openai.com/auth': { chatgpt_plan_type: 'plus' },
    }
    const jwt = `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`
    writeFileSync(join(home, 'auth.json'), JSON.stringify({ tokens: { id_token: jwt } }))
    expect(await whoIn(home)).toEqual({ who: 'someone@example.com', plan: 'plus' })
  })

  it('says nobody rather than throwing, for a home with nothing to read', async () => {
    expect(await whoIn(tmp('tade-codex-none-'))).toEqual({ who: null, plan: null })
    const broken = tmp('tade-codex-broken-')
    writeFileSync(join(broken, 'auth.json'), '{ not json')
    expect(await whoIn(broken)).toEqual({ who: null, plan: null })
    const shapeless = tmp('tade-codex-shapeless-')
    writeFileSync(join(shapeless, 'auth.json'), '{"tokens":{"id_token":"not-a-jwt"}}')
    expect(await whoIn(shapeless)).toEqual({ who: null, plan: null })
  })
})

describe('a conversation read back', () => {
  it('is what was sent, the tools it ran and what it said, out of the rollout of its thread', async () => {
    const state = tmp('tade-codex-state-')
    const home = homeWith(fixture(`0.154/${ROLLOUT}`))
    expect(await historyOn('app/search', state, home, { limit: 20 })).toEqual({
      items: [],
      earlier: null,
    })
    await rememberThread('app/search', state, THREAD)
    const page = await historyOn('app/search', state, home, { limit: 20 })
    expect(page.earlier).toBeNull()
    expect(page.items).toEqual([
      {
        kind: 'sent',
        text: 'delete the old pagination tests',
        images: [],
        at: Date.parse('2026-09-21T09:47:20.500Z'),
      },
      {
        kind: 'tool',
        id: 'c1',
        tool: 'shell',
        input: { input: 'rm -r test/old' },
        // It answered nothing, and nothing in the record says how it went.
        ok: null,
        result: '',
        at: Date.parse('2026-09-21T09:47:21.100Z'),
      },
      { kind: 'reply', text: 'Removed them.', at: Date.parse('2026-09-21T09:47:22.200Z') },
    ])
  })

  it("reads an older release's function calls, and says the same reply once", () => {
    const text = readFileSync(
      fixture('0.104/rollout-2026-09-11T09-00-00-aaaaaaaa-0000-7000-8000-000000000001.jsonl'),
      'utf8',
    )
    const items = text
      .split('\n')
      .filter(Boolean)
      .flatMap((line) => historyLine(line)?.items ?? [])
    expect(items.map((item) => item.kind)).toEqual(['sent', 'tool', 'reply'])
    expect(items[1]).toMatchObject({ tool: 'shell', input: { command: ['rg', 'paginate'] } })
    expect(historyLine('{"type":"turn_context","payload":{}}')).toBeNull()
    expect(historyLine('not json')).toBeNull()
  })
})

/** Every call in a rollout, with how it went and what it answered. */
function callsIn(name: string): [string, boolean | null, string | null][] {
  const lines = readFileSync(fixture(name), 'utf8').split('\n').filter(Boolean)
  const results = new Map(
    lines.flatMap((line) => historyLine(line)?.results ?? []).map((one) => [one.id, one]),
  )
  return lines
    .flatMap((line) => historyLine(line)?.items ?? [])
    .flatMap((item) => {
      if (item.kind !== 'tool') return []
      const answer = results.get(item.id)
      return [[item.id, answer?.ok ?? null, answer?.result.trimEnd() ?? null]]
    })
}

describe('whether a call worked, read back', () => {
  it('is the exit code Codex printed above the output, where the rollout has nothing else (0.81)', () => {
    // A real 0.81 rollout: `rg` finding nothing exits 1, and the call failed.
    expect(
      callsIn('0.81/rollout-2026-01-19T09-19-12-019bd556-28e0-7ee1-9beb-95cfcb584c6a.jsonl'),
    ).toEqual([
      [
        'call_WNMJ0eqvqEaQI31URmLdJbiD',
        true,
        'Exit code: 0\nWall time: 0 seconds\nOutput:\n/work/search',
      ],
      [
        'call_frGG7K9WcouQjhqbODx8AMGT',
        true,
        'Exit code: 0\nWall time: 0 seconds\nOutput:\nMakefile\nREADME.md\napps',
      ],
      ['call_01dZZjqWj6UZqVI8EALUc8U5', false, 'Exit code: 1\nWall time: 0 seconds\nOutput:'],
    ])
  })

  it("is the older wrapper's metadata.exit_code (0.30)", () => {
    // Written in the shape 0.2x–0.3x serialised: no rollout of one is on this machine.
    expect(
      callsIn('0.30/rollout-2025-09-04T09-00-00-aaaaaaaa-0000-7000-8000-000000000030.jsonl'),
    ).toEqual([
      ['call_1', true, 'paginate.test.ts'],
      ['call_2', false, 'FAIL test/paginate.test.ts\n  expected 20 rows, got 0'],
    ])
  })

  it('is unknown where the answer does not say, never ok', () => {
    // 0.104 answered `{}`, 0.154 answered nothing: neither says how it went.
    expect(
      callsIn('0.104/rollout-2026-09-11T09-00-00-aaaaaaaa-0000-7000-8000-000000000001.jsonl'),
    ).toEqual([['c1', null, '{}']])
    expect(callsIn(`0.154/${ROLLOUT}`)).toEqual([['c1', null, '']])
  })

  it('reads the exit code from the header alone, in either of the words Codex prints it in', () => {
    const answer = (output: string) =>
      historyLine(
        JSON.stringify({
          timestamp: '2026-10-18T10:00:00.000Z',
          type: 'response_item',
          payload: { type: 'function_call_output', call_id: 'c1', output },
        }),
      )?.results[0]?.ok
    // Unified exec's header.
    expect(
      answer(
        'Chunk ID: 1f\nWall time: 0.2 seconds\nProcess exited with code 1\nOriginal token count: 3\nOutput:\nno\n',
      ),
    ).toBe(false)
    expect(answer('command timed out after 1000 milliseconds\nExit code: 124\nOutput:\n')).toBe(
      false,
    )
    // A file that says it in what it printed is not the command's own code.
    expect(answer('Exit code: 0\nOutput:\nExit code: 1\n')).toBe(true)
    expect(answer('notes.md:\nExit code: 1\n')).toBeNull()
    expect(answer('Process running with session ID 4\nOutput:\n')).toBeNull()
  })
})

describe("one call's whole answer, read again when it is opened", () => {
  it("is out of the rollout of its task's thread, whole, and nothing for one never answered", async () => {
    const state = tmp('tade-codex-state-')
    const home = homeWith(
      fixture('0.81/rollout-2026-01-19T09-19-12-019bd556-28e0-7ee1-9beb-95cfcb584c6a.jsonl'),
    )
    expect(await answerOn('app/search', state, home, 'call_01dZZjqWj6UZqVI8EALUc8U5')).toBeNull()
    await rememberThread('app/search', state, THREAD)
    expect(await answerOn('app/search', state, home, 'call_01dZZjqWj6UZqVI8EALUc8U5')).toEqual({
      ok: false,
      result: 'Exit code: 1\nWall time: 0 seconds\nOutput:',
    })
    expect(await answerOn('app/search', state, home, 'call_nobody')).toBeNull()
  })
})

describe("a tool call's answer read back", () => {
  it('is what it answered, in each shape a rollout writes it, whole', () => {
    const answer = (output: unknown) =>
      historyLine(
        JSON.stringify({
          timestamp: '2026-10-18T10:00:00.000Z',
          type: 'response_item',
          payload: { type: 'function_call_output', call_id: 'c1', output },
        }),
      )?.results
    expect(answer('Exit code: 0\nOutput:\nMakefile\n')).toEqual([
      { id: 'c1', ok: true, result: 'Exit code: 0\nOutput:\nMakefile\n' },
    ])
    expect(answer(JSON.stringify({ output: 'Makefile', metadata: { exit_code: 0 } }))).toEqual([
      { id: 'c1', ok: true, result: 'Makefile' },
    ])
    // A list of parts says nothing of how it went.
    expect(answer([{ type: 'input_text', text: 'seen' }, { type: 'input_image' }])).toEqual([
      { id: 'c1', ok: null, result: 'seen' },
    ])
    const long = `Exit code: 1\nOutput:\n${'a\n'.repeat(5_000)}`
    expect(answer(long)).toEqual([{ id: 'c1', ok: false, result: long }])
  })
})
