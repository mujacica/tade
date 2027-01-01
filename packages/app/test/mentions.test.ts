import type { Askable } from '@tade/core/pure'
import { describe, expect, it } from 'vitest'
import { type AppState, initialState } from '../src/model.ts'
import { PLAIN } from '../src/skin.ts'
import { mentionEmpty, mentionRows, mentionTyped, withMention } from '../src/view/mentions.ts'
import type { Wiring } from '../src/wire/context.ts'
import { type AskedAt, Mentions } from '../src/wire/mentions.ts'
import { ASKABLE } from './screens/scenarios/threads.ts'

// The `@` picker on the terminal's line: when a name is being typed, what a pick puts in, what each
// row says, and that the list is read when it is wanted and never on a beat.

const at = (dictation: string | null, threads: Partial<AppState['threads']> = {}): AppState => ({
  ...initialState(),
  side: 'threads',
  dictation,
  typingIn: threads.thread ?? 'channel:releases',
  threads: { place: 'channel:releases', thread: null, ...threads },
})

describe('the name being typed', () => {
  it('is the one at the end of the line, in a thread’s or a channel’s box, and nowhere else', () => {
    expect(mentionTyped(at('@'))).toEqual({ q: '', from: 0 })
    expect(mentionTyped(at('is it in, @ci-c'))).toEqual({ q: 'ci-c', from: 10 })
    for (const said of ['@ci-cache is it in', 'me@tade', '`@ci', '', null])
      expect(mentionTyped(at(said)), String(said)).toBeNull()
    expect(mentionTyped({ ...at('@ci'), typingIn: null })).toBeNull()
  })

  it('becomes the one picked, with room to go on and what was before it kept', () => {
    expect(withMention('is it in, @ci', 10, { says: 'ci-cache' })).toBe('is it in, @ci-cache ')
  })
})

describe('its rows', () => {
  it('say who each is and how they stand, and why one cannot be asked', () => {
    const away: Askable = {
      id: 'tade/old-login',
      says: 'old-login',
      kind: 'agent',
      name: 'old-login',
      project: 'tade',
      state: null,
      inThread: false,
      why: 'its work is gone',
    }
    const rows = mentionRows({ mention: { q: '', who: [...ASKABLE, away] } }, PLAIN).map(
      (one) => one.text,
    )
    expect(rows.find((row) => row.startsWith('@login-safari'))).toContain(
      'tade · working · in this thread',
    )
    expect(rows.find((row) => row.startsWith('@tade'))).toContain('orchestrator')
    expect(rows.find((row) => row.startsWith('@old-login'))).toContain('its work is gone')
  })

  it('tell a list still being read from a name that is nobody here', () => {
    expect(mentionEmpty({ q: '', who: null })).toContain('reading who is here')
    expect(mentionEmpty({ q: 'kenan', who: [] })).toContain('nobody here is called @kenan')
  })
})

describe('who it offers', () => {
  function picker(answer: (at: AskedAt) => Promise<readonly Askable[]>) {
    const asked: AskedAt[] = []
    const noted: unknown[] = []
    const wire = { state: at('hello'), draw: () => {}, note: (err: unknown) => noted.push(err) }
    const made = new Mentions(wire as unknown as Wiring, (where) => {
      asked.push(where)
      return answer(where)
    })
    const type = async (state: AppState) => {
      wire.state = state
      made.facts()
      await new Promise((done) => setImmediate(done))
      return made.facts()
    }
    return { made, asked, noted, type }
  }

  it('is read once an @ is typed, once while it is there, and again for another place', async () => {
    const { asked, type } = picker(async () => ASKABLE)
    await type(at('hello'))
    expect(asked).toEqual([])
    const facts = await type(at('@'))
    expect(facts.mention?.who).toHaveLength(ASKABLE.length)
    expect((await type(at('@ci'))).mention?.who?.map((one) => one.says)).toEqual(['ci-cache'])
    expect(asked).toEqual([{ thread: null, channel: 'channel:releases' }])
    await type(at('@', { thread: 'topic:t1' }))
    expect(asked[1]?.thread).toBe('topic:t1')
  })

  it('says a read that failed, and asks again at the next @', async () => {
    let broken = true
    const { asked, noted, type } = picker(async () => {
      if (broken) throw new Error('no')
      return ASKABLE
    })
    expect((await type(at('@'))).mention?.who).toBeNull()
    expect(noted).toHaveLength(1)
    broken = false
    await type(at('hello'))
    expect((await type(at('@'))).mention?.who).not.toBeNull()
    expect(asked).toHaveLength(2)
  })
})
