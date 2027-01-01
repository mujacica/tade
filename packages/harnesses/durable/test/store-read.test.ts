import { execFile } from 'node:child_process'
import { copyFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { fauxAssistantMessage, fauxText } from '@earendil-works/pi-ai/providers/faux'
import { type WorkEvent, withSkill } from '@tade/harnesses-core'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { ASK, answerSaid } from '../src/ask.ts'
import { keptLimits, limitsIn, newer } from '../src/limits.ts'
import { historyItems } from '../src/store-history.ts'
import { entryItems, findInStore, liveEvents, PER, SCHEMA, workInStore } from '../src/store-read.ts'
import { aQuestion, aTurn, type Stored, stored, until } from './stored.ts'

// A durable agent's work, read out of its Pi Durable store beside the Harness that writes it: what
// a phone and the Desk page back through and follow, with no screen and no copy kept beside it.

const open: Stored[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await one.close()
})

async function storeWith(turns: number): Promise<{ path: string; one: Stored }> {
  const dir = tmp('tade-store-read-')
  const path = join(dir, 'agent.sqlite')
  const steps = Array.from({ length: turns }, (_, at) => aTurn(`c${at}`, `Answer ${at}.`)).flat()
  const one = await stored(path, dir, steps)
  open.push(one)
  for (let at = 0; at < turns; at++) await one.turn(`question ${at}`)
  return { path, one }
}

/** Everything, from the beginning, `limit` at a time. */
function all(path: string, limit: number): { events: WorkEvent[]; next: number; record: string } {
  const events: WorkEvent[] = []
  let after = -1
  let record: string | null = null
  for (let turn = 0; turn < 10_000; turn++) {
    const page = workInStore(path, { limit, after, record })
    expect(page.reset).toBe(false)
    events.push(...page.events)
    after = page.next
    record = page.record
    if (!page.more) return { events, next: after, record: page.record }
  }
  throw new Error('it never came to the end')
}

describe('a durable agent’s work, out of its store', () => {
  it('is what it was sent, thought, called, got back and answered, in order', async () => {
    const { path } = await storeWith(1)
    const { events } = all(path, 100)
    expect(events.map((one) => one.kind)).toEqual([
      'sent',
      'thought',
      'call',
      'result',
      'reply',
      'turn',
    ])
    expect(events[0]).toMatchObject({ kind: 'sent', text: 'question 0' })
    expect(events[2]).toMatchObject({ kind: 'call', call: 'c0', tool: 'bash' })
    expect(events[3]).toMatchObject({ kind: 'result', call: 'c0', ok: true })
    expect((events[3] as { text: string }).text).toContain('c0')
    expect(events[4]).toMatchObject({ kind: 'reply', text: 'Answer 0.', part: null })
    expect(events[5]).toMatchObject({ kind: 'turn', state: 'done' })
  })

  it('is read while the Harness that writes it holds it open', async () => {
    const { path, one } = await storeWith(1)
    // Still open, as the agent host keeps it: the read is beside it, never instead of it.
    expect(one.harness).toBeDefined()
    expect(workInStore(path, { limit: 10 }).events.length).toBeGreaterThan(0)
  })

  it('pages back with nothing lost and nothing twice, a page ending where the next begins', async () => {
    const { path } = await storeWith(3)
    const { events, record } = all(path, 100)
    const back: WorkEvent[] = []
    let before: number | null = null
    for (let turn = 0; turn < 1_000; turn++) {
      const page = workInStore(path, { limit: 2, before, record })
      expect(page.reset).toBe(false)
      back.unshift(...page.events)
      before = page.earlier
      if (before === null) break
    }
    expect(back).toEqual(events)
    for (const [at, event] of events.entries()) {
      expect(workInStore(path, { limit: 1_000, before: event.n, record }).events).toEqual(
        events.slice(0, at),
      )
      expect(workInStore(path, { limit: 1_000, after: event.n, record }).events).toEqual(
        events.slice(at + 1),
      )
    }
  })

  it('carries on by number after the agent said more', async () => {
    const dir = tmp('tade-store-read-')
    const path = join(dir, 'agent.sqlite')
    const one = await stored(path, dir, [...aTurn('a', 'First.'), ...aTurn('b', 'Second.')])
    open.push(one)
    await one.turn('one')
    const was = all(path, 100)
    expect(workInStore(path, { limit: 10, after: was.next, record: was.record })).toMatchObject({
      events: [],
      more: false,
      reset: false,
      next: was.next,
    })
    await one.turn('two')
    const more = workInStore(path, { limit: 100, after: was.next, record: was.record })
    expect(more.events.map((event) => event.kind)).toEqual([
      'sent',
      'thought',
      'call',
      'result',
      'reply',
      'turn',
    ])
    expect([...was.events, ...more.events]).toEqual(all(path, 100).events)
  })

  it('refuses a number that is not this store’s rather than guessing a place', async () => {
    const { path } = await storeWith(1)
    const { next, record } = all(path, 100)
    for (const ask of [
      { after: 3, record: 'another' },
      { after: Number.MAX_SAFE_INTEGER, record },
      { before: Number.MAX_SAFE_INTEGER, record },
      { after: 1.5, record },
      { after: -7, record },
      // Inside an entry, past what it holds.
      { after: 2 * PER - 2, record },
    ]) {
      expect(workInStore(path, { limit: 5, ...ask })).toMatchObject({
        reset: true,
        events: [],
        record,
        next,
      })
    }
  })

  it('is another record once the store is another conversation', async () => {
    const { path } = await storeWith(1)
    const { record } = all(path, 100)
    const elsewhere = join(tmp('tade-store-read-'), 'agent.sqlite')
    const other = await stored(elsewhere, tmp('tade-store-read-'), aTurn('x', 'Elsewhere.'))
    open.push(other)
    await other.turn('something else')
    expect(workInStore(elsewhere, { limit: 5 }).record).not.toBe(record)
    expect(workInStore(elsewhere, { limit: 5, after: -1, record }).reset).toBe(true)
  })

  it('is nothing for a store that is not there, and said as another record once one was asked for', () => {
    const path = join(tmp('tade-store-read-'), 'none.sqlite')
    expect(workInStore(path, { limit: 5 })).toMatchObject({ events: [], record: '', reset: false })
    expect(workInStore(path, { limit: 5, after: 3, record: 'was' }).reset).toBe(true)
  })

  it('says a store of another schema rather than reading it wrong', async () => {
    const { path } = await storeWith(1)
    const copy = join(tmp('tade-store-read-'), 'copy.sqlite')
    // Its file whole, as SQLite keeps it once the writer let go.
    const db = new DatabaseSync(path)
    db.exec(`VACUUM INTO '${copy}'`)
    db.close()
    const changed = new DatabaseSync(copy)
    changed.exec(`UPDATE durable_schema SET version = ${SCHEMA + 1}`)
    changed.close()
    expect(() => workInStore(copy, { limit: 5 })).toThrow(`schema ${SCHEMA + 1}`)
  })

  it('throws, saying which, for a file that is there and is not a store it can open', () => {
    const path = join(tmp('tade-store-read-'), 'agent.sqlite')
    writeFileSync(path, 'not a database at all, and long enough to be read as one')
    expect(() => workInStore(path, { limit: 5 })).toThrow()
  })

  it('reads a copy of a store whose writer has gone, as after the host ends', async () => {
    const { path, one } = await storeWith(1)
    const events = all(path, 100).events
    await one.close()
    open.splice(open.indexOf(one), 1)
    const copy = join(tmp('tade-store-read-'), 'copy.sqlite')
    copyFileSync(path, copy)
    expect(all(copy, 100).events).toEqual(events)
  })
})

describe('finding what it said and did', () => {
  it('finds what it was told, thought, called and said by every word, newest first', async () => {
    const { path } = await storeWith(3)
    const { events } = all(path, 100)
    const found = findInStore(path, { words: ['C1'], limit: 20 })
    // Its thought and its call, and never the result that printed `c1`.
    expect(found.map((one) => one.kind)).toEqual(['call', 'thought'])
    for (const one of found) expect(events).toContainEqual(one)
    const replies = findInStore(path, { words: ['answer', '.'], limit: 20 })
    expect(replies.map((one) => (one.kind === 'reply' ? one.text : one.kind))).toEqual([
      'Answer 2.',
      'Answer 1.',
      'Answer 0.',
    ])
    expect(findInStore(path, { words: ['question', '2'], limit: 20 })).toHaveLength(1)
    expect(findInStore(path, { words: ['answer', 'nowhere'], limit: 20 })).toEqual([])
  })

  it('never finds what a command printed, however plainly it says the words', async () => {
    const { path } = await storeWith(1)
    const { events } = all(path, 100)
    expect(events.some((one) => one.kind === 'result' && one.text.includes('c0'))).toBe(true)
    expect(findInStore(path, { words: ['c0'], limit: 20 }).map((one) => one.kind)).not.toContain(
      'result',
    )
  })

  it('stops at its limit and carries on before a number', async () => {
    const { path } = await storeWith(3)
    const first = findInStore(path, { words: ['answer'], limit: 1 })
    expect(first).toHaveLength(1)
    const rest = findInStore(path, { words: ['answer'], limit: 20, before: first[0]?.n ?? 0 })
    expect(rest.map((one) => (one.kind === 'reply' ? one.text : one.kind))).toEqual([
      'Answer 1.',
      'Answer 0.',
    ])
  })

  it('finds a question it asked and what it was answered', async () => {
    const dir = tmp('tade-store-find-')
    const path = join(dir, 'agent.sqlite')
    const one = await stored(path, dir, aQuestion('q1', 'Going with A.'))
    open.push(one)
    await one.asked('ask me', 'A')
    const kinds = findInStore(path, { words: ['a or b'], limit: 20 }).map((event) => event.kind)
    expect(kinds).toContain('question')
  })

  it('is nothing for a store that is not there, or no words at all', async () => {
    expect(findInStore(join(tmp('tade-none-'), 'x.sqlite'), { words: ['a'], limit: 5 })).toEqual([])
    const { path } = await storeWith(1)
    expect(findInStore(path, { words: [], limit: 5 })).toEqual([])
    expect(findInStore(path, { words: [' '], limit: 5 })).toEqual([])
  })
})

describe('a question it asked', () => {
  it('is a question with the answers it offered, then what it was answered', async () => {
    const dir = tmp('tade-store-read-')
    const path = join(dir, 'agent.sqlite')
    const one = await stored(path, dir, aQuestion('q1', 'Going with B.'))
    open.push(one)
    await one.asked('decide', 'B')
    const { events } = all(path, 100)
    expect(events.find((event) => event.kind === 'question')).toMatchObject({
      call: 'q1',
      asks: [{ ask: 'A or B?', many: false, options: [{ label: 'A' }, { label: 'B' }] }],
      plan: null,
    })
    expect(events.find((event) => event.kind === 'answered')).toMatchObject({
      call: 'q1',
      ok: true,
      text: answerSaid('B'),
    })
  })
})

describe('words being written', () => {
  it('arrive before the answer is stored, whole so far, and the answer takes their place by name', async () => {
    const dir = tmp('tade-store-read-')
    const path = join(dir, 'agent.sqlite')
    const long = 'word '.repeat(200).trim()
    const one = await stored(path, dir, [fauxAssistantMessage(fauxText(long))], { slow: true })
    open.push(one)
    const done = one.turn('say a lot')
    let live: WorkEvent | undefined
    await until(() => {
      live = workInStore(path, { limit: 50 }).events.find(
        (event) => event.kind === 'reply' && event.text.length < long.length,
      )
      return live !== undefined
    })
    expect(live).toMatchObject({ kind: 'reply', part: null })
    const named = (live as { message: string }).message
    const record = workInStore(path, { limit: 50 }).record
    // Carried on from the words so far, what comes next is more of them, or the answer.
    const from = (live as WorkEvent).n
    await done
    const after = workInStore(path, { limit: 50, after: from, record })
    expect(after.reset).toBe(false)
    const answer = after.events.find((event) => event.kind === 'reply')
    expect(answer).toMatchObject({ kind: 'reply', message: named, text: long, part: null })
    // And once it is stored, the newest page holds the answer alone.
    const replies = workInStore(path, { limit: 50 }).events.filter((one) => one.kind === 'reply')
    expect(replies).toEqual([answer])
  })

  it('move their number on as they grow, inside the span of the answer that will hold them', () => {
    const at = 5
    const short = liveEvents({ task: at, thought: '', reply: 'a' }, 1)
    const longer = liveEvents({ task: at, thought: '', reply: 'a'.repeat(1_000) }, 1)
    expect(short).toHaveLength(1)
    expect(longer[0]?.n).toBeGreaterThan(short[0]?.n ?? Number.POSITIVE_INFINITY)
    for (const one of [...short, ...longer]) {
      expect(one.n).toBeGreaterThan(at * PER)
      expect(one.n).toBeLessThan((at + 1) * PER - 1)
    }
    // Gone on to write a call: the end of the sentence is newer than what was shown of it.
    const sentence = { task: at, thought: '', reply: 'adding to it.' }
    const ns = [0, 1, 2].map((calls) => liveEvents({ ...sentence, calls }, 1)[0]?.n ?? 0)
    expect(new Set(ns).size).toBe(3)
    expect(ns).toEqual([...ns].sort((a, b) => a - b))
    const both = liveEvents({ task: at, thought: 'hmm', reply: 'so' }, 1)
    expect(both.map((one) => one.kind)).toEqual(['thought', 'reply'])
    expect(liveEvents(null, 1)).toEqual([])
    expect(liveEvents({ task: at, thought: ' ', reply: '' }, 1)).toEqual([])
  })
})

describe('one entry', () => {
  it('is nothing for what is not an entry, never a throw', () => {
    expect(entryItems('not json')).toEqual([])
    expect(entryItems('[1,2]')).toEqual([])
    expect(entryItems(JSON.stringify({ kind: 'pi.system', model: [{ role: 'system' }] }))).toEqual(
      [],
    )
  })

  it('says a turn that failed, with why, and one that was stopped', () => {
    const failed = entryItems(
      JSON.stringify({
        id: 9,
        kind: 'pi.assistant',
        model: [
          { role: 'assistant', content: [], stopReason: 'error', errorMessage: 'overloaded' },
        ],
      }),
    )
    expect(failed).toContainEqual({ kind: 'turn', at: 0, state: 'failed', text: 'overloaded' })
    const stopped = entryItems(
      JSON.stringify({
        id: 9,
        kind: 'pi.assistant',
        model: [{ role: 'assistant', content: [], stopReason: 'aborted' }],
      }),
    )
    expect(stopped).toContainEqual({ kind: 'turn', at: 0, state: 'stopped', text: null })
  })

  it('says a result whose record does not say whether it worked as not said, never as worked', () => {
    const [one] = entryItems(
      JSON.stringify({
        id: 9,
        kind: 'pi.tool-result',
        model: [{ role: 'toolResult', toolCallId: 'c', content: 'x' }],
      }),
    )
    expect(one).toMatchObject({ kind: 'result', ok: null })
  })

  it("names the pictures said with a person's words in the history, so their line draws them again", () => {
    const user = JSON.stringify({
      id: 7,
      kind: 'pi.user',
      model: [
        {
          role: 'user',
          content:
            'How it looks today\n\n[picture: /home/a/.tade/orchestrator/durable/c/attachments/a8d3.jpg]',
          timestamp: 1_798_560_000_904,
        },
      ],
    })
    expect(historyItems(user).items).toEqual([
      {
        kind: 'sent',
        text: 'How it looks today',
        images: ['/home/a/.tade/orchestrator/durable/c/attachments/a8d3.jpg'],
        at: 1_798_560_000_904,
      },
    ])
  })

  it('shows what a person said without the skill sent under it, an answer to a question too', () => {
    const skill = { name: 'deploy', path: '/s/deploy/SKILL.md', text: 'Run it.' }
    const sent = withSkill('/deploy the site', skill)
    const user = JSON.stringify({
      id: 4,
      kind: 'pi.user',
      model: [{ role: 'user', content: sent }],
    })
    expect(entryItems(user)).toMatchObject([{ kind: 'sent', text: '/deploy the site' }])
    expect(historyItems(user).items).toMatchObject([{ kind: 'sent', text: '/deploy the site' }])
    const answered = JSON.stringify({
      id: 5,
      kind: 'pi.tool-result',
      model: [{ role: 'toolResult', toolCallId: 'q', toolName: ASK, content: answerSaid(sent) }],
    })
    for (const one of entryItems(answered))
      expect(one).toMatchObject({ text: 'The answer: /deploy the site' })
  })

  it('says a summary in place of what came before it', () => {
    expect(entryItems(JSON.stringify({ id: 3, kind: 'pi.compaction' }))[0]).toMatchObject({
      kind: 'note',
      about: 'shortened',
    })
  })
})

describe('a plan reading kept in the store’s folder', () => {
  const reading = {
    at: 7,
    windows: [
      { minutes: 10_080, used: 20, resetsAt: 9 },
      { minutes: 300, used: 50 },
    ],
  }

  it('is read back shortest window first, a reset it did not keep as not said', () => {
    expect(keptLimits(JSON.stringify(reading))).toEqual({
      at: 7,
      windows: [
        { minutes: 300, used: 50, resetsAt: 0 },
        { minutes: 10_080, used: 20, resetsAt: 9 },
      ],
    })
  })

  it('is nothing where it is not one: half-written, empty or another shape', () => {
    expect(keptLimits('{"at":')).toBeNull()
    expect(keptLimits('{"at":1,"windows":[]}')).toBeNull()
    expect(keptLimits('{"windows":[{"minutes":1,"used":1}]}')).toBeNull()
    expect(keptLimits('[]')).toBeNull()
  })

  it('is read from its file, and nothing where there is no file', () => {
    const path = join(tmp('tade-limits-'), 'plan.json')
    expect(limitsIn(path)).toBeNull()
    writeFileSync(path, JSON.stringify(reading))
    expect(limitsIn(path)?.at).toBe(7)
  })

  it('is the newer of what is held and what was kept', () => {
    const old = { at: 1, windows: [{ minutes: 300, used: 1, resetsAt: 0 }] }
    const now = { at: 2, windows: [{ minutes: 300, used: 2, resetsAt: 0 }] }
    expect(newer(old, now)).toBe(now)
    expect(newer(now, old)).toBe(now)
    expect(newer(null, old)).toBe(old)
    expect(newer(old, null)).toBe(old)
  })
})

describe('the plan the adapter says', () => {
  it('is the one its agents kept, after a restart and before any of them answers again', async () => {
    const { DurableAdapter } = await import('../src/adapter.ts')
    const runDir = tmp('tade-limits-run-')
    const make = () =>
      new DurableAdapter({
        runDir,
        home: tmp('tade-limits-home-'),
        env: { PATH: tmp('tade-limits-path-') },
      })
    const first = make()
    expect(first.limits()).toBeNull()
    // Where its agents keep it: the file the launch names (`launch.limits`).
    const kept = (first as unknown as { limitsFile(): string }).limitsFile()
    const { mkdirSync } = await import('node:fs')
    const { dirname } = await import('node:path')
    mkdirSync(dirname(kept), { recursive: true })
    writeFileSync(
      kept,
      JSON.stringify({ at: 5, windows: [{ minutes: 300, used: 40, resetsAt: 6 }] }),
    )
    expect(make().limits()).toEqual({ at: 5, windows: [{ minutes: 300, used: 40, resetsAt: 6 }] })
  })
})

describe('reading a store, as every `tade` command imports it', () => {
  // Node 22 prints an ExperimentalWarning to stderr the moment `node:sqlite` is loaded. Every
  // command imports this harness, so loading it with the file put that line in front of what each
  // one says — `tade queue`, `tade web connect`, `tade accounts` — and in the window's drawing.
  it('loads SQLite only when a store is read, and says nothing on stderr when it is', async () => {
    const { path } = await storeWith(1)
    const index = fileURLToPath(new URL('../src/index.ts', import.meta.url))
    const reader = fileURLToPath(new URL('../src/store-read.ts', import.meta.url))
    const script = [
      `await import(${JSON.stringify(index)})`,
      `const before = process.moduleLoadList.some((one) => /sqlite/i.test(one))`,
      `const { workInStore } = await import(${JSON.stringify(reader)})`,
      `const page = workInStore(${JSON.stringify(path)}, { limit: 10, after: -1, record: null })`,
      `process.stdout.write(JSON.stringify({ before, read: page.events.length }))`,
    ].join('\n')
    const said = await new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
      execFile(
        process.execPath,
        ['--input-type=module', '-e', script],
        { timeout: 30_000 },
        (error, stdout, stderr) => (error ? reject(error) : resolve({ stdout, stderr })),
      )
    })
    expect(JSON.parse(said.stdout)).toEqual({ before: false, read: 6 })
    expect(said.stderr).toBe('')
  })
})
