import { stripTerminalSequences } from '@earendil-works/pi-tui'
import { describe, expect, it } from 'vitest'
import { type AppState, initialState } from '../../src/model.ts'
import { PLAIN } from '../../src/skin.ts'
import { talkTab } from '../../src/talk-tab.ts'
import { NO_POINTER } from '../../src/ui.ts'
import { inputBox } from '../../src/view/line.ts'
import { INBOX } from '../screens/scenarios/machines.ts'
import { THREAD_LINES, threadsFacts } from '../screens/scenarios/threads.ts'

// The line you type on says where what you type goes before you send it: with
// a thread open in the Threads place a line is that thread's (`threadTyping`),
// and a box that read "Ask Tade anything" there sent words somewhere the
// person could not see.

const facts = threadsFacts(THREAD_LINES, ['checkout', 'search', 'tade'], INBOX)
const drawn = (state: AppState, withFacts = true): string[] =>
  inputBox(
    state,
    { width: 120, height: 34, screen: '', ...(withFacts ? { threads: facts } : {}) },
    120,
    2,
    PLAIN,
    NO_POINTER,
    0,
  ).rows.map((row) => stripTerminalSequences(row))

const inThread = (thread: string | null): AppState => ({
  ...initialState(),
  side: 'threads',
  threads: { place: 'channel:releases', thread },
})

describe('where the line goes', () => {
  it('names the open thread on its rule, and invites words in it', () => {
    const [rule, line] = drawn(inThread('topic:r060'))
    expect(rule).toContain('↳ Release 0.6.0')
    // A topic's bare line is its own agent's (design §10); `@tade` still asks Tade.
    expect(line).toContain('Reply to the agent · @tade asks Tade')
  })

  it('names the thread by its key while its title is not read yet', () => {
    expect(drawn(inThread('topic:r060'), false)[0]).toContain('↳ topic:r060')
  })

  it('is the orchestrator’s with no thread open, or the Threads place not in front', () => {
    for (const state of [inThread(null), { ...inThread('topic:r060'), side: 'agents' as const }]) {
      const [rule, line] = drawn(state)
      expect(rule).not.toContain('↳')
      expect(line).toContain('Ask Tade anything')
    }
  })

  it('is a server’s orchestrator’s when that is on the lower pane, which takes the line first', () => {
    const [rule, line] = drawn({ ...inThread('topic:r060'), bottom: talkTab('box') })
    expect(rule).not.toContain('↳')
    expect(line).toContain('Ask Tade anything')
  })
})
