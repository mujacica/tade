import { describe, expect, it } from 'vitest'
import { callsAway, OFF_THREAD_FROM } from '../src/cleaning.ts'
import { type CallWaiting, callOf } from '../src/conversation.ts'
import type { ChatIn, TalkIn } from '../src/input.ts'
import { chatRows, withCalls } from '../src/snapshot.ts'
import { HELD_KEY, talk } from './fixtures.ts'

// A large call in the conversation with Tade, cleaned off the window's thread:
// its row crosses at once without it, and it is there when it is ready. Never
// uncleaned, not for a moment, and never one made for other keys.

const BROKEN = new URL('./fixtures/broken-cleaner.ts', import.meta.url)
const LATER_KEY = 'another-key-0123456789'
const WORDS = `/Users/someone/src/x.ts ${HELD_KEY} ${LATER_KEY} API_KEY=abcdefgh12345678\n`

let made = 0
/** One tool line handed `size` characters, as the window holds it: a line of its own each time. */
function line(size: number, over: Partial<NonNullable<ChatIn['call']>> = {}): ChatIn {
  made += 1
  return {
    id: `2026-12-02T10:00:00.000Z#${made}`,
    at: 1,
    kind: 'tool',
    from: '',
    text: '',
    tool: 'Write',
    outcome: 'ok',
    call: {
      id: `toolu_${made}`,
      input: {
        file_path: '/Users/someone/x.ts',
        content: WORDS.repeat(Math.ceil(size / WORDS.length)),
      },
      result: 'ok',
      ...over,
    },
    streaming: false,
  }
}

/** The conversation as the window hands it over, and what it was asked to clean elsewhere. */
function held(lines: ChatIn[], known: readonly string[] = [HELD_KEY]) {
  const asked: CallWaiting[][] = []
  const input = (over: Partial<TalkIn> = {}): TalkIn =>
    talk({ lines, known, later: (calls) => asked.push([...calls]), ...over })
  return {
    asked,
    input,
    calls: (over?: Partial<TalkIn>) =>
      withCalls(chatRows(lines), input(over)).map((row) => row.call),
  }
}

describe('a large call in the conversation with Tade', () => {
  it('crosses without its call, and with it once it was cleaned on a thread of its own', async () => {
    const one = line(1_000_000)
    const { asked, calls } = held([one])
    expect(calls()).toEqual([null])
    expect(asked).toHaveLength(1)
    // Asked for once, however often it is drawn meanwhile.
    expect(calls()).toEqual([null])
    expect(asked).toHaveLength(1)

    let turned = false
    const cleaning = callsAway(asked[0] ?? [])
    setImmediate(() => {
      turned = true
    })
    expect(calls()).toEqual([null])
    await cleaning
    expect(turned).toBe(true)

    const [call] = calls()
    // With the line the window draws under it, which withCalls adds to every call.
    expect(call).toEqual({
      ...callOf(one.call?.input, 'ok', [HELD_KEY], undefined, one.call?.id ?? null).call,
      preview: 'ok',
    })
    const said = JSON.stringify(call)
    expect(said.length).toBeGreaterThan(300_000)
    for (const secret of [HELD_KEY, 'abcdefgh12345678', '/Users/someone/src']) {
      expect(said).not.toContain(secret)
    }
    expect(asked).toHaveLength(1)
  })

  it('is a large answer too, where it goes with the row', () => {
    const { asked, calls } = held([line(10, { id: undefined, result: WORDS.repeat(2_000) })])
    expect(calls()).toEqual([null])
    expect(asked).toHaveLength(1)
  })

  it('is cleaned where it is asked while it is small, and beside a large one', () => {
    const { asked, calls } = held([line(100), line(OFF_THREAD_FROM)])
    const [small, large] = calls()
    expect(small?.input?.words).not.toContain(HELD_KEY)
    expect(large).toBeNull()
    expect(asked.map((one) => one.length)).toEqual([1])
  })

  it('is cleaned where it is asked by whoever has no thread to send it to', () => {
    const one = line(OFF_THREAD_FROM)
    const { calls } = held([one])
    expect(calls()).toEqual([null])
    const [call] = calls({ later: undefined })
    expect(call?.input?.words).not.toContain(HELD_KEY)
    expect(call?.input?.words.length).toBeGreaterThan(1_000)
  })

  it('is never the one made for other keys: a key added while it was cleaned is cleaned of', async () => {
    const one = line(OFF_THREAD_FROM)
    const { asked, calls } = held([one])
    const keys = [HELD_KEY, LATER_KEY]
    expect(calls()).toEqual([null])
    // A key is added while the first is still being cleaned.
    expect(calls({ known: keys })).toEqual([null])
    expect(asked).toHaveLength(2)
    // The newer ends first, and the older, made without that key, comes back after it.
    await callsAway(asked[1] ?? [])
    const ready = calls({ known: keys })
    expect(JSON.stringify(ready)).not.toContain(LATER_KEY)
    await callsAway(asked[0] ?? [])
    expect(calls({ known: keys })).toEqual(ready)
    expect(asked).toHaveLength(2)
  })

  it('is not shown as it was before a key was added, while it is cleaned of that key', async () => {
    const { asked, calls } = held([line(OFF_THREAD_FROM)])
    calls()
    await callsAway(asked[0] ?? [])
    expect(JSON.stringify(calls())).toContain(LATER_KEY)
    expect(calls({ known: [HELD_KEY, LATER_KEY] })).toEqual([null])
  })

  it('is two calls where there are two, each its own line’s', async () => {
    const lines = [line(OFF_THREAD_FROM), line(OFF_THREAD_FROM * 2)]
    const { asked, calls } = held(lines)
    expect(calls()).toEqual([null, null])
    await callsAway(asked[0] ?? [])
    expect(calls().map((call) => call?.id)).toEqual(lines.map((one) => one.call?.id))
    const [first, second] = calls().map((call) => call?.input?.words.length ?? 0)
    expect(second).toBeGreaterThan((first ?? 0) * 1.5)
  })

  it('stays on its row when it answers, and is not cleaned again for that', async () => {
    const one = line(OFF_THREAD_FROM, { result: null })
    const { asked, calls } = held([one])
    expect(calls()).toEqual([null])
    // It answered while it was being cleaned.
    if (one.call) one.call = { ...one.call, result: '' }
    expect(calls()).toEqual([null])
    await callsAway(asked[0] ?? [])
    expect(calls()[0]?.answered).toBe('nothing')
    if (one.call) one.call = { ...one.call, result: 'done' }
    expect(calls()[0]?.answered).toBe('words')
    expect(calls()[0]?.input?.words).not.toContain(HELD_KEY)
    expect(asked).toHaveLength(1)
  })

  it('stays off its row where the thread could not, which throws and says which', async () => {
    const { asked, calls } = held([line(OFF_THREAD_FROM)], ['throw'])
    calls()
    await expect(callsAway(asked[0] ?? [], { entry: BROKEN })).rejects.toThrow(
      /cleaning 0\.\d MB of the conversation with Tade failed: the cleaner fell over/,
    )
    expect(calls()).toEqual([null])
    expect(asked).toHaveLength(1)
  })
})
