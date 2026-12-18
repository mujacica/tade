import {
  describeQueueState,
  joined as joinedHere,
  type QueueState,
  saidBy,
  toolSaid,
} from '@tade/core'
import { describe, expect, it } from 'vitest'
import { shortClockOf } from '../src/assets/figures.js'
import {
  CHECK_STATES,
  checkMark,
  joined,
  originSaid,
  queueSaid,
  REVIEW_STATES,
  reviewMark,
  toolNamed,
} from '../src/assets/glyphs.js'

// What a state looks like, and the three properties that make the page readable
// to somebody who is not looking at the colour.
//
// 1. **Every state has a word.** A glyph with no word is colour-coding with
//    extra steps, and the word is what an `sr-only` span and a chip both use.
// 2. **The pairs that would collide differ in shape.** *Wants you* against
//    *working*, and *failed* against *finished*, are the two that matter —
//    violet/amber and red/green are exactly the pairs somebody may not be able
//    to tell apart.
// 3. **The queue's words are the domain's.** `queueSaid` is a copy of
//    `describeQueueState`, and the same table runs through both here.

describe('a check rollup', () => {
  it('never draws unknown as a pass', () => {
    // A check nobody ran here is not a check that passed, and a rollup is what
    // a run *here* adds up to.
    expect(checkMark('unknown').word).toBe('not run here')
    expect(checkMark('unknown').glyph).toBe('—')
    expect(checkMark('unknown').tone).not.toBe(checkMark('pass').tone)
  })

  it('answers unknown for a word nothing here knows', () => {
    expect(checkMark('weird')).toEqual(CHECK_STATES.unknown)
  })

  it('tells green from red by glyph as well as by hue', () => {
    expect(checkMark('pass').glyph).not.toBe(checkMark('fail').glyph)
  })
})

describe('a review', () => {
  it('has a drawing for each of the forge’s four states', () => {
    expect(Object.keys(REVIEW_STATES).sort()).toEqual(['closed', 'draft', 'merged', 'open'])
    for (const state of Object.keys(REVIEW_STATES)) expect(reviewMark(state).word).toBe(state)
  })
})

describe('where queued work stands', () => {
  const table: { said: string; state: QueueState }[] = [
    { said: 'ready', state: { kind: 'ready' } },
    { said: 'waiting on one', state: { kind: 'waiting', on: ['a'] } },
    { said: 'waiting on three', state: { kind: 'waiting', on: ['a', 'b', 'c'] } },
    {
      said: 'held',
      state: { kind: 'held', on: 'a', because: 'upstream failed', changed: ['b'], by: ['b'] },
    },
    { said: 'paused', state: { kind: 'paused', all: false, parked: false } },
    { said: 'paused with the queue', state: { kind: 'paused', all: true, parked: false } },
    { said: 'parked', state: { kind: 'paused', all: false, parked: true } },
  ]

  for (const row of table) {
    it(`says the same words in both copies: ${row.said}`, () => {
      // The wire carries a moment as a string and the domain as a number, so
      // the clock is the one argument that differs; everything else must agree
      // exactly, because one wording of a state is the whole point.
      const here = describeQueueState(row.state, () => 'CLOCK')
      expect(queueSaid(wire(row.state), () => 'CLOCK')).toBe(here)
    })
  }

  it('says the same words for a scheduled start, through each copy’s own clock', () => {
    const at = Date.parse('2026-10-08T14:30:00.000Z')
    const here = describeQueueState({ kind: 'scheduled', at }, (ms) =>
      shortClockOf(new Date(ms).toISOString()),
    )
    expect(queueSaid({ kind: 'scheduled', at: new Date(at).toISOString() }, shortClockOf)).toBe(
      here,
    )
  })

  it('joins a list the way the domain joins one', () => {
    for (const items of [[], ['a'], ['a', 'b'], ['a', 'b', 'c']]) {
      expect(joined(items), items.join('|')).toBe(joinedHere(items))
    }
  })
})

/** The same state as it crosses the wire: a moment becomes a string. */
function wire(state: QueueState): Record<string, unknown> {
  if (state.kind === 'scheduled') return { ...state, at: new Date(state.at).toISOString() }
  return { ...state }
}

describe('whose a task is', () => {
  it('says what the domain says, for each origin it knows', () => {
    // `saidBy` is the domain's sentence about the same fact. The wordings are
    // not identical — this is a page and that is a prompt — so what is held is
    // that neither invents an origin the other does not have.
    for (const kind of [
      'you',
      'orchestrator',
      'extension',
      'schedule',
      'intake',
      'agent',
    ] as const) {
      expect(originSaid({ kind, name: 'dependencies' })).not.toBe('')
      expect(saidBy({ kind, name: 'dependencies' })).not.toBe('')
    }
    expect(originSaid({ kind: 'you', name: '' })).toBe('you')
    // The one wording this page must never give an outside request. A ticket
    // somebody else filed reading as "you" is the page saying the owner asked
    // for it, which is the whole of what the origin field is for.
    expect(originSaid({ kind: 'intake', name: 'github' })).not.toBe('you')
    // Nor what another agent found and left: nobody here asked for it.
    expect(originSaid({ kind: 'agent', name: 'tade/remote' })).toBe('the agent on tade/remote')
  })

  it('falls back to a name for an origin with none', () => {
    expect(originSaid({ kind: 'extension', name: '' })).toBe('an extension')
    expect(originSaid({ kind: 'schedule', name: '' })).toBe('a schedule')
    expect(originSaid({ kind: 'intake', name: '' })).toBe('a request from outside')
    expect(originSaid({ kind: 'agent', name: '' })).toBe('another agent')
  })
})

// A tool's name, as the window says it: the page's copy and the domain's, one table.
describe("a tool's name", () => {
  it('reads the same on the page as in the window, whoever lent the tool', () => {
    for (const tool of [
      'tade_task_create',
      'Read',
      'mcp_tracker_search_issues',
      'mcp__tracker__search_issues',
      'mcp__host__mcp_tracker_search_issues',
      'mcp_ledger_rows',
      'mcp_',
      'web_fetch',
    ]) {
      expect(toolNamed(tool), tool).toBe(toolSaid(tool))
    }
    expect(toolNamed('mcp_tracker_search_issues')).toBe('tracker · search issues')
  })
})
