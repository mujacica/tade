import {
  describeQueueState,
  INBOX_STATES,
  joined as joinedHere,
  type QueueState,
  queuedThereSays,
  SOURCE_NEEDS_YOU,
  SOURCE_STATES,
  saidBy,
  TaskState,
} from '@tade/core'
import { describe, expect, it } from 'vitest'
import { shortClockOf } from '../src/assets/figures.js'
import {
  CHECK_STATES,
  checkMark,
  FRESH_MARKS,
  findingMark,
  freshMark,
  INTAKE_STATES,
  intakeMark,
  joined,
  originSaid,
  queueMark,
  queueSaid,
  REVIEW_STATES,
  reviewMark,
  SOURCE_STATES as SOURCE_STATES_HERE,
  sourceMark,
  stepMark,
  TASK_STATES,
  taskMark,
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

describe('a task’s state', () => {
  it('has a drawing for every state the domain has', () => {
    for (const state of TaskState.options) {
      expect(Object.keys(TASK_STATES), state).toContain(state)
      expect(taskMark(state).word, state).not.toBe('')
    }
    // And no drawing for a state that does not exist, which is how a renamed
    // state fails here rather than silently drawing a question mark for ever.
    expect(Object.keys(TASK_STATES).sort()).toEqual([...TaskState.options].sort())
  })

  it('names a state nothing here knows rather than drawing nothing', () => {
    expect(taskMark('invented').word).toBe('invented')
    expect(taskMark('').word).toBe('unknown')
  })

  it('tells the colliding pairs apart by shape as well as by hue', () => {
    // 1.4.1, and also what the window already does: a colour is not an answer.
    expect(taskMark('blocked').glyph).not.toBe(taskMark('working').glyph)
    expect(taskMark('failed').glyph).not.toBe(taskMark('review').glyph)
    expect(taskMark('blocked').word).not.toBe(taskMark('working').word)
    expect(taskMark('failed').word).not.toBe(taskMark('review').word)
  })

  it('gives every state a tone, and nothing a tone it does not have', () => {
    const tones = new Set(Object.values(TASK_STATES).map((mark) => mark.tone))
    for (const tone of tones) expect(tone).toMatch(/^t-/)
  })
})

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

describe('a judge’s finding', () => {
  const finding = (over: Record<string, unknown> = {}) => ({
    accounted: false,
    verdict: null,
    ...over,
  })

  it('is two different waits before anybody has read it, and says which', () => {
    // An unanswered finding waits on the agent; an answered one waits on a
    // person. Only the second is *wants you*, and drawing them the same way
    // would put every finding in somebody's morning.
    expect(findingMark(finding()).word).toBe('not answered yet')
    expect(findingMark(finding({ accounted: true })).word).toBe('wants reading')
    expect(findingMark(finding({ accounted: true })).tone).toBe('t-wants')
    expect(findingMark(finding()).tone).not.toBe('t-wants')
  })

  it('is the verdict once somebody has written one, whatever the account said', () => {
    expect(findingMark(finding({ accounted: true, verdict: { was: 'confirmed' } })).word).toBe(
      'confirmed',
    )
    expect(
      findingMark(finding({ accounted: false, verdict: { was: 'false positive' } })).word,
    ).toBe('false positive')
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

  it('says the same words for another machine’s queued work, through each copy’s own clock', () => {
    const at = Date.parse('2026-10-08T14:30:00.000Z')
    const clock = (ms: number) => shortClockOf(new Date(ms).toISOString())
    for (const one of [
      { machine: 'mac', heardAt: at, silentDays: null, parked: false, why: 'after schema' },
      { machine: 'mac', heardAt: null, silentDays: null, parked: true, why: 'parked' },
      { machine: 'mac', heardAt: at, silentDays: 3, parked: false, why: 'waiting for room' },
    ]) {
      const wire = {
        kind: 'there',
        ...one,
        heardAt: one.heardAt === null ? null : new Date(one.heardAt).toISOString(),
      }
      expect(queueSaid(wire, shortClockOf)).toBe(queuedThereSays(one, clock))
    }
    expect(queueMark({ kind: 'there', machine: 'mac', heardAt: null, silentDays: null }).word).toBe(
      'elsewhere',
    )
    expect(queueMark({ kind: 'there', machine: 'mac', parked: true }).word).toBe('parked elsewhere')
  })

  it('joins a list the way the domain joins one', () => {
    for (const items of [[], ['a'], ['a', 'b'], ['a', 'b', 'c']]) {
      expect(joined(items), items.join('|')).toBe(joinedHere(items))
    }
  })

  it('marks held work and nothing else as wrong', () => {
    expect(queueMark({ kind: 'held', because: 'x' }).tone).toBe('t-failed')
    expect(queueMark({ kind: 'ready' }).tone).toBe('t-working')
    // Parked work keeps a quiet drawing: it is a hold somebody chose, not a
    // failure, and it stays in the queue so they can pick it back up.
    expect(queueMark({ kind: 'paused', all: false, parked: true }).word).toBe('parked')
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

describe('how the page stands to the machine', () => {
  it('has a drawing for each of the seven standings, each with a word', () => {
    expect(Object.keys(FRESH_MARKS).sort()).toEqual([
      'closed',
      'connecting',
      'live',
      'reconnecting',
      'stale',
      'unpaired',
      'unreachable',
    ])
    for (const kind of Object.keys(FRESH_MARKS)) expect(freshMark(kind).word).not.toBe('')
  })

  it('never says a standing is nothing running', () => {
    for (const mark of Object.values(FRESH_MARKS)) {
      for (const word of ['nothing', 'stopped', 'idle', 'empty']) {
        expect(mark.word.toLowerCase(), mark.word).not.toContain(word)
      }
    }
  })

  it('answers unreachable for a standing nothing here knows', () => {
    // The safe default: a page that cannot name its own state must not claim
    // to be live.
    expect(freshMark('invented')).toEqual(FRESH_MARKS.unreachable)
  })
})

describe('where one request from outside stands', () => {
  it('has a drawing for every state the domain has, and no others', () => {
    // Both directions, like the task states: a word here the domain does not
    // have is a page drawing a state nothing produces, and one the domain has
    // that is missing here falls through to `?` on the row somebody is
    // actually waiting on.
    expect(Object.keys(INTAKE_STATES).sort()).toEqual([...INBOX_STATES].sort())
  })

  it('keeps proposed and started as far apart as wants-you and working', () => {
    // **The pair this exists for.** One is waiting for a person to say yes and
    // the other is an agent spending money, and the domain's own comment says
    // that drawing them as one word is what made the first version of this
    // unreadable.
    const proposed = INTAKE_STATES.proposed
    const started = INTAKE_STATES.started
    expect(proposed?.glyph).not.toBe(started?.glyph)
    expect(proposed?.tone).not.toBe(started?.tone)
    expect(proposed?.tone).toBe(TASK_STATES.blocked?.tone)
    expect(started?.tone).toBe(TASK_STATES.working?.tone)
  })

  it('gives every state a word, never a glyph alone', () => {
    for (const [state, mark] of Object.entries(INTAKE_STATES)) {
      expect(mark.word, state).not.toBe('')
      expect(mark.glyph, state).not.toBe('')
    }
  })

  it('draws a refusal quietly rather than red, because nothing went wrong', () => {
    // Somebody said no. A red row would have people looking for a bug.
    expect(INTAKE_STATES.refused?.tone).toBe('t-quiet')
    expect(INTAKE_STATES.failure?.tone).toBe('t-failed')
  })

  it('draws work that is started and finished as finished, not as a spinner', () => {
    // A spinner over work nobody is doing is the one reading of `started` that
    // is simply untrue. The window's own INTAKE section does this
    // (`inboxMark`), and this is the same rule rather than a second one.
    const over = intakeMark({
      state: 'started',
      work: [{ finished: true }, { finished: true }],
    })
    expect(over.word).toBe('finished')
    const going = intakeMark({ state: 'started', work: [{ finished: false }] })
    expect(going.word).toBe('started')
    // And a `started` row with no work at all is still started: *every* over
    // nothing is vacuously true, which would draw it as finished.
    expect(intakeMark({ state: 'started', work: [] }).word).toBe('started')
  })

  it('names a state it does not know rather than drawing nothing', () => {
    expect(intakeMark({ state: 'invented', work: [] }).word).toBe('invented')
    expect(intakeMark({ state: '', work: [] }).word).toBe('unknown')
  })
})

describe('where one door stands', () => {
  it('has a drawing for every state the domain has, and no others', () => {
    expect(Object.keys(SOURCE_STATES_HERE).sort()).toEqual([...SOURCE_STATES].sort())
  })

  it('draws the two somebody has to fix red, and the one that clears itself amber', () => {
    // A rate limit is over at a moment the source itself named; an outage and a
    // refusal stay until a person does something. Three words, three tones.
    for (const state of SOURCE_NEEDS_YOU) {
      expect(SOURCE_STATES_HERE[state]?.tone, state).toBe('t-failed')
    }
    expect(SOURCE_STATES_HERE['rate-limited']?.tone).toBe('t-working')
    // And the decisions are quiet: off, ungranted and paused are somebody
    // having chosen, not something going wrong.
    for (const state of ['off', 'ungranted', 'paused'] as const) {
      expect(SOURCE_STATES_HERE[state]?.tone, state).toBe('t-quiet')
    }
  })

  it('gives every state a word, and tells found-nothing from could-not-look', () => {
    for (const [state, mark] of Object.entries(SOURCE_STATES_HERE)) {
      expect(mark.word, state).not.toBe('')
    }
    expect(sourceMark('quiet').word).toContain('found nothing')
    expect(sourceMark('unreachable').word).toBe('unreachable')
    expect(sourceMark('invented').word).toBe('invented')
  })
})

describe('one step of a run', () => {
  it('reads the journal’s two facts over the state, and the state otherwise', () => {
    // A step the journal says is finished wears the finished mark however its
    // branch looks, and one with an agent on it *now* is the active step.
    expect(stepMark({ state: 'queued', finished: true, active: false }).word).toBe('finished')
    expect(stepMark({ state: 'queued', finished: false, active: true }).word).toBe('working')
    // Everything else is `taskMark`, so a step and the task row it is about
    // never disagree.
    expect(stepMark({ state: 'blocked', finished: false, active: false })).toEqual(
      taskMark('blocked'),
    )
  })
})
