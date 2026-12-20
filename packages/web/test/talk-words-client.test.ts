import { readFileSync } from 'node:fs'
import * as core from '@tade/core/talk-words'
import { describe, expect, it } from 'vitest'
import { COPY, talkWordsSource } from '../scripts/talk-words.ts'
import * as copy from '../src/assets/talk-words.js'

// The away view's conversation with Tade is led by the marks the window's strip
// leads it by, and says what the strip says around them, from a generated copy
// of `@tade/core`'s `talk-words.ts`, since a browser cannot import a `.ts` file.

describe('the page’s copy of the conversation’s words', () => {
  it('is what the generator makes from the core file today', () => {
    // If this fails: `node packages/web/scripts/talk-words.ts`, and commit the copy.
    expect(readFileSync(COPY, 'utf8')).toBe(talkWordsSource())
  })

  it('leads each line with the window’s marks and says what it says', () => {
    expect(copy.TALK_MARKS).toEqual(core.TALK_MARKS)
    expect(copy.TALK_LEGEND).toEqual(core.TALK_LEGEND)
    expect(copy.notFromYou('Kitchen iPad')).toBe(core.notFromYou('Kitchen iPad'))
    for (const [seconds, stoppable] of [
      [0, false],
      [12, false],
      [12, true],
    ] as const)
      expect(copy.thinkingSaid(seconds, stoppable)).toBe(core.thinkingSaid(seconds, stoppable))
    expect(core.thinkingSaid(12, true)).toBe('thinking · 12s · esc stops it')
    expect(copy.SAID_BEFORE).toBe(core.SAID_BEFORE)
    expect(copy.READING_BEFORE).toBe(core.READING_BEFORE)
  })
})
