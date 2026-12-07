import { describe, expect, it } from 'vitest'
import { meantForTade } from '../src/assets/next/work-acts.js'

// Words typed where work is added, read for whether they are something for
// Tade about work already there (`meantForTade`). On 6 Dec "Start lint and
// board agents now", typed on a phone's queue screen, became a new agent told
// to start the others — which could not, the work being on another machine —
// while the orchestrator that could never heard it. A sentence read as Tade's
// is not added on the first press; Ask Tade sends it, and pressing Add again
// adds it all the same.

describe('words for Tade, typed where new work is added', () => {
  it('reads a sentence that starts, stops or tidies work already there as Tade’s', () => {
    for (const words of [
      'Start lint and board agents now',
      'start the lint and board agents',
      'Please stop the board agent',
      'can you remove the old agents',
      'Restart it',
      'resume the queue',
      'Tade, start everything on the laptop',
      '@tade what is running?',
      'tell the lint agent to push',
      'merge them',
    ]) {
      expect(meantForTade(words), words).toBe(true)
    }
  })

  it('leaves new work as new work', () => {
    for (const words of [
      'Fix the flaky board test',
      'Start using vitest in the board package',
      'Add a stop button to the agent screen',
      'remove the deprecated config reader',
      'Write a lint rule that refuses a failed read',
      '',
      '   ',
    ]) {
      expect(meantForTade(words), words).toBe(false)
    }
  })
})
