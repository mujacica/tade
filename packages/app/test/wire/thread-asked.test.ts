import { type EventType, TADE, type TadeEvent } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { askedTalk, laptopItem, laptopReading } from '../../src/wire/away-link.ts'

// Which orchestrator a line in a thread asked: what decides whose conversation on `tade/1` says
// the thread it was asked in (`Message.inThread`), and which begun threads are on one at all.

const event = (
  type: EventType,
  detail: Record<string, unknown>,
  task: string | null = null,
): TadeEvent =>
  ({
    seq: 7,
    ts: '2026-12-31T09:00:00.000Z',
    type,
    urgency: 'info',
    task,
    detail,
  }) as unknown as TadeEvent
const said = (to: readonly string[], more: Record<string, unknown> = {}) =>
  event('said', { text: 'why?', thread: 'topic:a1', surface: 'tade', to, ...more })
const began = (to: readonly string[], by = 'you', task: string | null = null) =>
  event('thread_started', { thread: 'topic:a1', title: 'Why', said: 'why?', to, by }, task)

describe('which orchestrator a line in a thread asked', () => {
  it('is the one it names, Tade’s own or a company’s', () => {
    expect(askedTalk(said([TADE]))).toBe(TADE)
    expect(askedTalk(said(['acme'], { with: 'acme' }))).toBe('acme')
    expect(askedTalk(began([TADE]))).toBe(TADE)
    expect(askedTalk(began(['app/fix', 'acme'], 'device d1'))).toBe('acme')
  })

  it('is none for a note, for an agent alone, and for words in no thread', () => {
    expect(askedTalk(said([]))).toBeNull()
    expect(askedTalk(said(['app/fix']))).toBeNull()
    expect(askedTalk(began(['here/a1']))).toBeNull()
    expect(askedTalk(event('said', { text: 'hello' }))).toBeNull()
  })

  it('is none for a thread Tade began itself, or one begun for a task', () => {
    expect(askedTalk(began([TADE], 'orchestrator'))).toBeNull()
    expect(askedTalk(began([TADE], 'you', 'app/fix'))).toBeNull()
  })

  it('puts a begun thread on the conversation of the one it asked, and no other', () => {
    const keeps = (conversation: string, one: TadeEvent) => {
      const reading = laptopReading({ kind: 'conversation', conversation } as never, 'u_1')
      if (typeof reading === 'string') throw new Error(reading)
      return reading.keep(one)
    }
    expect(keeps('orchestrator:u_1', began([TADE]))).toBe(true)
    expect(keeps('orchestrator:u_1~acme', began([TADE]))).toBe(false)
    expect(keeps('orchestrator:u_1~acme', began(['acme']))).toBe(true)
    expect(keeps('orchestrator:u_1', began([]))).toBe(false)
  })

  it('says a begun thread’s words once, as its message, and leaves a task’s line as it was', () => {
    const inThread = { key: 'topic:a1', channel: '#general', title: 'Why', fresh: true }
    const item = laptopItem(began([TADE], 'device d1'), undefined, [], inThread)
    expect(item.message).toMatchObject({ text: 'why?', surface: 'phone', inThread })
    expect(item.detail).not.toHaveProperty('said')
    const task = laptopItem(began([TADE], 'you', 'app/fix'))
    expect(task.message).toBeUndefined()
    expect(task.detail).toHaveProperty('said', 'why?')
  })
})
