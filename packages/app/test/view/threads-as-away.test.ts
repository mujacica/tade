import { stripTerminalSequences } from '@earendil-works/pi-tui'
import type { TadeEvent } from '@tade/core'
import type { Thread, ThreadLine } from '@tade/core/pure'
import { describe, expect, it } from 'vitest'
import type { ThreadsFacts } from '../../src/frame.ts'
import type { Hit } from '../../src/hits.ts'
import { type AppState, atOffset, newestRead, pageOf, scrollBy } from '../../src/model.ts'
import { reachOf } from '../../src/scroll.ts'
import { COLOUR, PLAIN } from '../../src/skin.ts'
import { NO_POINTER } from '../../src/ui.ts'
import { continues, lineRows, renderThread, THREADS_ACTIONS } from '../../src/view/threads.ts'
import { draw } from '../../src/view.ts'
import { frame, NOW } from '../screens/scenarios/fixtures.ts'
import { onThisMac } from '../screens/scenarios/machines.ts'
import {
  DAYS_LINES,
  RELEASE_WAITS,
  STREAM_LINES,
  THREAD_LINES,
  threadsFacts,
} from '../screens/scenarios/threads.ts'

// Where the window's channels and threads were corrected to say what away's say: a notice as a
// message, a replies row with nothing to press twice, the dot last, what came while you read
// further up, and a channel that says it asks you.

const MINUTE = 60_000
const PROJECTS = ['tade', 'tade-mobile', 'search']
const facts = (lines: readonly TadeEvent[]): ThreadsFacts =>
  threadsFacts([...THREAD_LINES, ...lines], PROJECTS, RELEASE_WAITS)
const on = (threads: AppState['threads'], over: Partial<AppState> = {}): AppState => ({
  ...onThisMac(),
  side: 'threads',
  threads,
  ...over,
})
const plain = (rows: readonly string[]) => rows.map((row) => stripTerminalSequences(row).trimEnd())
const names = (hits: readonly Hit[]) =>
  hits.flatMap((hit) => (hit.target.kind === 'action' ? [hit.target.name] : []))
const thread = (state: AppState, shown: ThreadsFacts, width = 90, height = 60) => {
  const drawn = renderThread(
    state,
    frame({ width, height, threads: shown, waiting: RELEASE_WAITS }),
    width,
    height,
    PLAIN,
    NO_POINTER,
  )
  if (drawn === null) throw new Error('the thread did not draw')
  return { rows: plain(drawn.rows), hits: drawn.hits }
}

describe('a notice in a thread', () => {
  const notice = (over: Partial<ThreadLine>): ThreadLine =>
    ({
      seq: 1,
      at: 0,
      type: 'ci_settled',
      by: 'tade',
      kind: 'notice',
      says: 'CI passed',
      ...over,
    }) as ThreadLine
  const of = { key: 'topic:t', kind: 'topic', task: null } as unknown as Thread
  const rows = (line: ThreadLine, continued = false) =>
    lineRows(line, of, 60, PLAIN, NO_POINTER, () => '12:40', new Map(), [], { continued }).map(
      (row) => stripTerminalSequences(row.text).trimEnd(),
    )

  it('is a message: its author and time on a head, its result behind a bar under it', () => {
    expect(rows(notice({}))).toEqual([' [T] Tade  12:40', '     ▌ CI passed'])
  })

  it('shares a head with Tade’s own words around it, and never with a card', () => {
    const said = notice({ type: 'said_back', by: 'orchestrator', kind: 'said', says: 'Pushed.' })
    expect(continues(notice({ at: MINUTE }), said)).toBe(true)
    expect(rows(notice({}), true)).toEqual(['     ▌ CI passed'])
    expect(continues(notice({ at: 6 * MINUTE }), said)).toBe(false)
    expect(continues(notice({ at: MINUTE }), notice({ kind: 'card' }))).toBe(false)
    expect(continues(notice({}), notice({ type: 'conversation_attached', task: 'tade/x' }))).toBe(
      false,
    )
    expect(continues(notice({ by: 'you' }), said)).toBe(false)
  })
})

describe('the row between a first message and its replies', () => {
  const place = 'channel:general'

  it('leaves who is asked to the thread’s foot, where it is said once by name', () => {
    const shown: ThreadsFacts = {
      ...facts(STREAM_LINES),
      called: new Map([['tade/login-safari', 'working' as const]]),
    }
    const state = on({ place, thread: 'topic:l0gin' })
    const { rows } = thread(state, shown)
    expect(rows.find((one) => /\d+ replies/.test(one))).toMatch(/replies *$/)
    expect(rows.filter((one) => one.includes('Tade is thinking…'))).toHaveLength(1)
    const channel = draw(
      on({ place, thread: null }),
      frame({ width: 150, height: 60, threads: shown, waiting: RELEASE_WAITS }),
    )
    expect(plain(channel.rows).join('\n')).toMatch(/\S (Tade is thinking|login-safari working)/)
  })

  it('holds no pin and no mute: those are in the thread’s info, beside their keys', () => {
    const shown = facts(STREAM_LINES)
    const acts = [THREADS_ACTIONS.pin, THREADS_ACTIONS.follow, THREADS_ACTIONS.mute].map(
      (one) => `${one}topic:l0gin`,
    )
    const shut = thread(on({ place, thread: 'topic:l0gin' }), shown)
    for (const act of acts) expect(names(shut.hits)).not.toContain(act)
    // ⋯ and `i` are the one act, and it is there to press.
    expect(names(shut.hits)).toContain(THREADS_ACTIONS.info)
    for (const width of [50, 74, 104]) {
      const open = thread(on({ place, thread: 'topic:l0gin', info: true }), shown, width)
      for (const act of acts) expect(names(open.hits), `${width}`).toContain(act)
      expect(open.rows.join('\n')).toMatch(/pin\S* p .*follow\S* f .*mute\S* m/)
    }
  })

  it('is not drawn, nor its lines, where it has nothing to say', () => {
    const shown = facts(STREAM_LINES)
    const { rows } = thread(on({ place, thread: 'topic:n0te' }), shown)
    expect(rows.join('\n')).toContain('note: ask Regal')
    // The one line is the head's.
    expect(rows.filter((row) => /^─+$/.test(row))).toHaveLength(1)
    expect(rows.join('\n')).not.toMatch(/0 repl|Nothing said/)
  })
})

it('says how many are new last on a message’s foot, after when its last reply came', () => {
  const drawn = draw(
    on({ place: 'channel:general', thread: null }),
    frame({ width: 150, height: 60, threads: facts(DAYS_LINES), waiting: RELEASE_WAITS }),
  )
  const feet = plain(drawn.rows).filter((row) => /\d+ repl(y|ies) /.test(row))
  expect(feet.some((row) => /Today at \d\d:\d\d {2}\d+ new/.test(row))).toBe(true)
  for (const row of feet) expect(row).not.toMatch(/new.*repl/)
})

describe('the way to the newest, further up', () => {
  const place = 'channel:general'
  const key = 'topic:cook1e'
  const at = (state: AppState, lines: readonly TadeEvent[]) =>
    draw(state, frame({ width: 150, height: 26, threads: facts(lines), waiting: RELEASE_WAITS }))
  const later = (seq: number, type: string, detail: TadeEvent['detail']): TadeEvent => ({
    ...(DAYS_LINES[0] as TadeEvent),
    seq: 90_000 + seq,
    ts: new Date(NOW - 2 * MINUTE + seq * 1_000).toISOString(),
    type: type as TadeEvent['type'],
    detail,
  })
  const more: TadeEvent[] = [
    ...DAYS_LINES,
    later(1, 'said_back', { text: 'It is out.', thread: key }),
    later(2, 'said', { text: 'thank you', thread: key }),
    later(3, 'thread_started', {
      thread: 'topic:l8er',
      home: place,
      title: 'Later',
      said: 'One more.',
      by: 'agent',
    }),
  ]
  const chip = (state: AppState, lines: readonly TadeEvent[], which: string) => {
    const drawn = at(state, lines)
    const hit = drawn.hits.find(
      (one) =>
        one.target.kind === 'action' && one.target.name === `${THREADS_ACTIONS.newest}${which}`,
    )
    if (hit === undefined) return null
    return stripTerminalSequences(drawn.rows[hit.row] ?? '')
      .slice(hit.from, hit.to)
      .trim()
  }

  it.each([
    ['thread', 'page'],
    ['channel', 'list'],
  ] as const)('counts what came in a %s since its foot was left', (which, area) => {
    const foot = on({ place, thread: key, ...(which === 'channel' ? { line: 'channel' } : {}) })
    expect(chip(foot, DAYS_LINES, which)).toBeNull()
    // Turned up by the wheel, against what the last drawing said.
    const up = scrollBy(foot, area, -4, reachOf(at(foot, DAYS_LINES).hits, area))
    expect(chip(up, DAYS_LINES, which)).toContain('↓ newest')
    // One came from somebody else; your own is never news to you.
    expect(chip(up, more, which)).toContain('↓ 1 new')
    // On up again counts from where the foot was left, not from here.
    const further = scrollBy(up, area, -2, reachOf(at(up, more).hits, area))
    expect(newestRead(further, area)).toBe(newestRead(up, area))
    expect(chip(further, more, which)).toContain('↓ 1 new')
    // Back at the foot there is nothing to go back to, and nothing kept.
    const reach = reachOf(at(further, more).hits, area)
    const back = atOffset(further, area, reach.total - reach.shown, reach)
    expect(newestRead(back, area)).toBeUndefined()
    expect(chip(back, more, which)).toBeNull()
  })

  it('is amber once something came', () => {
    const foot = on({ place, thread: key })
    const state = {
      ...foot,
      page: { of: pageOf(foot), offset: 0, end: NOW - 80 * MINUTE },
    }
    const drawn = draw(
      state,
      frame({
        width: 150,
        height: 26,
        threads: facts(more),
        waiting: RELEASE_WAITS,
        skin: COLOUR,
      }),
    )
    expect(drawn.rows.join('\n')).toMatch(/↓ \d+ new/)
    const label = /↓ \d+ new/.exec(drawn.rows.map(stripTerminalSequences).join('\n'))?.[0] ?? ''
    expect(drawn.rows.join('\n')).toContain(COLOUR.chip(label, 'primary'))
  })
})

describe('a channel down the side', () => {
  const side = (width: number, sidebarWidth?: number) => {
    const state = on({ place: 'channel:general', thread: null })
    return plain(
      draw(
        sidebarWidth === undefined ? state : { ...state, sizes: { ...state.sizes, sidebarWidth } },
        frame({ width, height: 40, threads: facts([]), waiting: RELEASE_WAITS }),
      ).rows,
    )
  }

  it('says it asks you, before its number, where a thread in it does', () => {
    const rows = side(150)
    const asking = rows.filter((row) => /│ +# \S+ +\? asks you/.test(row))
    expect(asking).toHaveLength(1)
    expect(asking[0]).toContain('# releases')
  })

  it('keeps the name, and the mark alone, where the side is narrow', () => {
    const row = side(110, 22).find((one) => one.includes('# rel')) ?? ''
    expect(row).toMatch(/# rel\S* +\?/)
    expect(row).not.toContain('asks you')
  })
})
