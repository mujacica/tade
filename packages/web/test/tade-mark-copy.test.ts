import { readFileSync } from 'node:fs'
import { EMPTY_PANE, markFrames, QUIET_PACE, turningRoom } from '@tade/core/tade-mark'
import { describe, expect, it } from 'vitest'
import { COPY, markSource } from '../scripts/tade-mark.ts'
import { emptyActs, MARK_BOX, markPixels, poseAt } from '../src/assets/next/empty.js'
import * as copy from '../src/assets/tade-mark.js'

// The away view's empty pane draws `@tade/core`'s mark — its frames, pace and
// words — from a generated copy, since a browser cannot import a `.ts` file.
// Here the committed copy is held to what the generator makes from the core
// file now, and the page's drawing of it to the window's poses.

describe('the page’s copy of the Tade mark', () => {
  it('is what the generator makes from the core file today', () => {
    // If this fails: `node packages/web/scripts/tade-mark.ts`, and commit the copy.
    expect(readFileSync(COPY, 'utf8')).toBe(markSource())
  })

  it('draws the same frames and says the same words as the core module', () => {
    expect(copy.markFrames(4, copy.QUIET_PACE)).toEqual(markFrames(4, QUIET_PACE))
    expect(copy.EMPTY_PANE).toEqual(EMPTY_PANE)
  })
})

describe('the away view’s empty pane', () => {
  const frames = markFrames(4, QUIET_PACE)

  it('lights the pixels of each pose, two to a cell, in the room the mark turns in', () => {
    expect(MARK_BOX).toBe(turningRoom(4))
    const rest = markPixels(frames[0]!)
    expect(rest).toHaveLength(MARK_BOX)
    for (const row of rest) expect(row).toHaveLength(MARK_BOX)
    // At rest: two 4×4 squares, upper right and lower left of the centre.
    const lit = rest.flatMap((row, y) => row.flatMap((on, x) => (on ? [[x, y]] : [])))
    expect(lit).toHaveLength(32)
    expect(rest[2]?.slice(6, 10)).toEqual([true, true, true, true])
    expect(rest[6]?.slice(2, 6)).toEqual([true, true, true, true])
    expect(rest[2]?.slice(2, 6)).toEqual([false, false, false, false])
  })

  it('shows the pose the window would at that moment, and how long until the next', () => {
    expect(poseAt(frames, 0)).toEqual({ at: 0, next: frames[0]!.ms })
    expect(poseAt(frames, frames[0]!.ms).at).toBe(1)
    const cycle = frames.reduce((sum, one) => sum + one.ms, 0)
    expect(poseAt(frames, cycle + 10)).toEqual(poseAt(frames, 10))
  })

  it('presses lead where the window’s do: a new agent in the project, and opening one', () => {
    expect(emptyActs('parcel-api').start).toBe('/?v=start&at=parcel-api')
    expect(emptyActs(null).open).toBe('/?v=folders')
  })
})
