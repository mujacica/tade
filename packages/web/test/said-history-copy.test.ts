import { readFileSync } from 'node:fs'
import * as core from '@tade/core/said-history'
import { describe, expect, it } from 'vitest'
import { COPY, saidHistorySource } from '../scripts/said-history.ts'
import * as copy from '../src/assets/said-history.js'

// The away view's boxes go back through what was said as the window's lines do,
// from a generated copy of `@tade/core`'s `said-history.ts`, since a browser
// cannot import a `.ts` file. Here the committed copy is held to what the
// generator makes from the core file now, and both to the same answers.

const HISTORY = ['park refunds', 'run the tests', 'park billing']

describe('the page’s copy of what ↑, ↓ and ctrl+r do', () => {
  it('is what the generator makes from the core file today', () => {
    // If this fails: `node packages/web/scripts/said-history.ts`, and commit the copy.
    expect(readFileSync(COPY, 'utf8')).toBe(saidHistorySource())
  })

  it('walks and searches as the core does', () => {
    for (const way of [-1, 1] as const)
      for (const at of [-1, 0, 1, 2]) {
        const walk = { at, draft: 'half' }
        expect(copy.walkStep(HISTORY, walk, way, 'now')).toEqual(
          core.walkStep(HISTORY, walk, way, 'now'),
        )
      }
    const started = core.startSearch(HISTORY, 'draft')
    expect(copy.startSearch(HISTORY, 'draft')).toEqual(started)
    for (const [key, text] of [
      ['ctrl+r', '\x12'],
      [undefined, 'p'],
      ['backspace', ''],
      ['enter', '\r'],
      ['escape', '\x1b'],
      ['right', ''],
    ] as const)
      expect(copy.searchStep(started.search, HISTORY, started.line, key, text)).toEqual(
        core.searchStep(started.search, HISTORY, started.line, key, text),
      )
    expect(copy.remembered(HISTORY, 'park billing')).toEqual(
      core.remembered(HISTORY, 'park billing'),
    )
  })
})
