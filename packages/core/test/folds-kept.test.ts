import { describe, expect, it } from 'vitest'
import { conflictsToTell } from '../src/conflicts.ts'
import type { EventType, TadeEvent } from '../src/events.ts'
import { intakeFrom } from '../src/intake-journal.ts'
import { leftoverListsIn } from '../src/leftovers.ts'
import { placesFrom } from '../src/places.ts'
import { proposalsIn } from '../src/proposals.ts'
import { writtenOrder } from '../src/queue-order.ts'
import { remindersIn } from '../src/todos.ts'
import {
  askedIn,
  inboxDismissedIn,
  inboxHandedIn,
  inboxLaterIn,
  inboxSeenIn,
} from '../src/waiting.ts'

// What the window asks of the whole journal at every look: each is folded once and then only
// stepped by what was written since. Counted in lines read, never timed: a whole fold on a refresh
// held the thread a typed letter waits for.

let seq = 0
const line = (
  type: EventType,
  task: string | null,
  detail: Record<string, unknown>,
): TadeEvent => ({
  seq: ++seq,
  ts: new Date(Date.UTC(2027, 0, 2) + seq * 1000).toISOString(),
  type,
  urgency: 'notable',
  task,
  lane: null,
  run: null,
  detail,
})

function counted(events: TadeEvent[]): { events: TadeEvent[]; reads: () => number } {
  let reads = 0
  const proxy = new Proxy(events, {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads++
      return Reflect.get(target, key, receiver)
    },
  })
  return { events: proxy, reads: () => reads }
}

const item = (title: string, where: string) => ({ title, where, why: 'not mine', sure: 'certain' })

function journal(): TadeEvent[] {
  const events: TadeEvent[] = []
  for (let i = 0; i < 200; i++) {
    events.push(line('watch_found', `app/w${i}`, { proposed: true, title: `w${i}`, key: `k${i}` }))
    events.push(
      line('leftovers_reported', `app/a${i}`, { items: [item(`one ${i}`, `src/a.ts:${i % 40}`)] }),
    )
    events.push(line('todo_added', null, { todo: `t${i}`, words: `do ${i}`, until: 1_000 + i }))
    events.push(line('queue_changed', null, { change: 'order', order: [`app/w${i}`] }))
    events.push(line('turn_started', `app/w${i}`, {}))
    events.push(
      line('question_asked', `app/w${i}`, { id: `q${i}`, question: `q ${i}?`, by: 'agent' }),
    )
    events.push(line('inbox_handed', null, { keys: [`asked:q${i}`], said: 'yours' }))
    events.push(line('thread_seen', null, { thread: `task:app/w${i}`, line: i + 1 }))
  }
  return events
}

const later = (): TadeEvent[] => [
  line('proposal_decided', 'app/w3', { by: 'orchestrator', decision: 'leave' }),
  line('task_removed', 'app/w4', {}),
  line('watch_found', 'app/w3', { proposed: true, title: 'again' }),
  line('leftovers_decided', 'app/a5', { leave: [1] }),
  line('leftovers_reported', 'app/a5', { items: [item('more', 'src/a.ts:5')], finishing: true }),
  line('leftovers_reported', 'app/a9', { items: [item('same', 'src/a.ts:5')] }),
  line('todo_confirmed', null, { todo: 't7' }),
  line('question_answered', null, { id: 'q3', answer: 'yes', by: 'you' }),
  line('question_asked', 'app/w4', { id: 'q4', to: 'person', passing: 'yours to say' }),
  line('person_answered', 'app/w5', { words: 'the second' }),
  line('inbox_back', null, { keys: ['asked:q3'] }),
  line('inbox_later', null, { key: 'asked:q4', rev: '1', until: 9_999 }),
  line('inbox_dismissed', null, { key: 'stuck:app/w6', rev: 'failed' }),
  line('inbox_seen', null, { items: ['asked:q4@1'] }),
  line('place_made', null, { place: 'channel:releases', name: 'releases' }),
  line('place_pinned', null, { place: 'channel:releases' }),
  line('thread_seen', null, { thread: 'task:app/w3', line: 900 }),
  line('threads_seen', null, { id: 'a', line: 950 }),
  line('threads_unseen', null, { id: 'a' }),
  line('todo_changed', null, { todo: 't8', until: 9_999 }),
  line('queue_changed', null, { change: 'order', order: ['app/w9', 'app/w8'] }),
]

describe('a fold of the whole journal asked at every look', () => {
  it.each([
    ['proposalsIn', proposalsIn],
    ['leftoverListsIn', leftoverListsIn],
    ['remindersIn', remindersIn],
    ['writtenOrder', writtenOrder],
    ['placesFrom', placesFrom],
    ['askedIn', askedIn],
    ['inboxHandedIn', inboxHandedIn],
    ['inboxLaterIn', inboxLaterIn],
    ['inboxDismissedIn', inboxDismissedIn],
    ['inboxSeenIn', inboxSeenIn],
  ] as const)('%s reads each line once, and only the new ones as it grows', (_, fold) => {
    const plain = journal()
    const { events, reads } = counted(plain)
    fold(events)
    // A read a line, and a few to see that the array is still the one folded.
    expect(reads()).toBeLessThanOrEqual(plain.length + 4)
    const first = reads()
    for (let i = 0; i < 20; i++) fold(events)
    expect(reads() - first).toBeLessThanOrEqual(20 * 2)
    for (const one of later()) {
      events.push(one)
      const before = reads()
      const grown = fold(events)
      expect(reads() - before).toBeLessThanOrEqual(4)
      expect(grown).toEqual(fold([...plain]))
    }
  })

  it.each([
    ['intakeFrom', (events: TadeEvent[]) => intakeFrom(events)],
    ['conflictsToTell', (events: TadeEvent[]) => conflictsToTell('app', [], events)],
  ] as const)('%s, asked at every pass of the queue, reads only what is new', (_, fold) => {
    const plain = journal()
    const { events, reads } = counted(plain)
    fold(events)
    const first = reads()
    for (let i = 0; i < 20; i++) fold(events)
    expect(reads() - first).toBeLessThanOrEqual(20 * 2)
    const received = { item: 'cli:1', source: 'cli', external_id: '1', revision: '1' }
    for (const one of [
      line('intake_received', null, { ...received, project: 'app', requester: 'kim' }),
      line('conflict_forecast', null, { project: 'app', kind: 'base', tasks: ['app/w1'] }),
    ]) {
      events.push(one)
      const before = reads()
      const grown = fold(events)
      expect(reads() - before).toBeLessThanOrEqual(4)
      expect(grown).toEqual(fold([...plain]))
    }
  })

  it('never changes an answer it gave before', () => {
    const events = journal()
    const proposals = proposalsIn(events)
    const lists = leftoverListsIn(events)
    const places = placesFrom(events)
    const asked = askedIn(events)
    const said = structuredClone({ proposals, lists, places, asked })
    events.push(...later())
    proposalsIn(events)
    leftoverListsIn(events)
    placesFrom(events)
    askedIn(events)
    expect({ proposals, lists, places, asked }).toEqual(said)
  })
})
