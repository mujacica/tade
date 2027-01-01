import { describe, expect, it } from 'vitest'
import {
  type AppState,
  attachedHere,
  boxBy,
  boxDraft,
  boxSettled,
  escapeMeans,
  initialState,
  leaveLine,
  openBox,
  openFront,
  openLine,
  typedInto,
  withAttached,
  wordsBack,
} from '../src/model.ts'

// The boxes of the Threads place and the orchestrator's line: which has the cursor, how it moves
// between them, and that what is half written in one is never lost or sent from another.

const CHANNEL = 'channel:general'
const THREAD = 'topic:t1'
const at = (thread: string | null = null): AppState => ({
  ...initialState(),
  side: 'threads',
  threads: { place: CHANNEL, thread },
})
const typed = (state: AppState, dictation: string): AppState => ({ ...state, dictation })

describe('the boxes', () => {
  it('keep what is half written in each while the cursor is in another', () => {
    let state = typed(openLine(at(THREAD)), 'for Tade')
    state = typed(openBox(state, CHANNEL), 'a new thread')
    state = withAttached(state, CHANNEL, ['/a.png'])
    state = typed(openBox(state, THREAD), 'a reply')
    expect(attachedHere(state)).toEqual([])
    state = openLine(state)
    expect(state.dictation).toBe('for Tade')
    expect(boxDraft(state, THREAD).text).toBe('a reply')
    state = openBox(state, CHANNEL)
    expect(state.dictation).toBe('a new thread')
    expect(attachedHere(state)).toEqual(['/a.png'])
    expect(state.orchestratorDraft).toBe('for Tade')
  })

  it('say where the words go: the box with the cursor', () => {
    expect(typedInto(openBox(at(THREAD), THREAD))).toEqual({ thread: THREAD, channel: null })
    expect(typedInto(openBox(at(THREAD), CHANNEL))).toEqual({ thread: null, channel: CHANNEL })
    expect(typedInto(openLine(at(THREAD)))).toEqual({ thread: null, channel: null })
  })

  it('are gone round in the order they are drawn, either way', () => {
    const round = (by: number, beside: boolean) => {
      const seen: (string | null)[] = []
      let state = at(THREAD)
      for (let i = 0; i < 4; i++) {
        state = boxBy(state, by, beside)
        expect(state.dictation).not.toBeNull()
        seen.push(state.typingIn)
      }
      return seen
    }
    expect(round(1, true)).toEqual([THREAD, null, CHANNEL, THREAD])
    expect(round(-1, true)).toEqual([null, THREAD, CHANNEL, null])
    expect(round(1, false)).toEqual([THREAD, null, THREAD, null])
  })

  it('are left by escape with their words kept, and opened again by typing', () => {
    const state = typed(openBox(at(), CHANNEL), 'half')
    expect(escapeMeans(state)).toBe('leave')
    const left = leaveLine(state)
    expect(left.dictation).toBeNull()
    expect(openFront(left)).toMatchObject({ typingIn: CHANNEL, dictation: 'half' })
  })

  it('give the cursor to the box now in front, or to none out of Threads', () => {
    const state = typed(openBox(at(), CHANNEL), 'half')
    const moved = boxSettled({ ...state, threads: { place: 'channel:ideas', thread: null } })
    expect(moved).toMatchObject({ typingIn: 'channel:ideas', dictation: '' })
    expect(boxDraft(moved, CHANNEL).text).toBe('half')
    const gone = boxSettled({ ...state, side: 'agents' })
    expect(gone).toMatchObject({ typingIn: null, dictation: null, orchestratorDraft: '' })
    expect(boxDraft(gone, CHANNEL).text).toBe('half')
  })

  it('get words that were refused back, unless something else is written there now', () => {
    expect(wordsBack(openBox(at(), CHANNEL), CHANNEL, 'said').dictation).toBe('said')
    const other = wordsBack(openLine(at()), CHANNEL, 'said')
    expect(other.dictation).toBe('')
    expect(boxDraft(other, CHANNEL).text).toBe('said')
    expect(wordsBack(typed(openBox(at(), CHANNEL), 'new'), CHANNEL, 'said').dictation).toBe('new')
  })
})
