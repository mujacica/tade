import { stripTerminalSequences } from '@earendil-works/pi-tui'
import type { Askable } from '@tade/core/pure'
import { describe, expect, it } from 'vitest'
import { type AppState, initialState } from '../../src/model.ts'
import { PLAIN } from '../../src/skin.ts'
import { talkTab } from '../../src/talk-tab.ts'
import { NO_POINTER } from '../../src/ui.ts'
import { inputBox } from '../../src/view/line.ts'
import { INBOX } from '../screens/scenarios/machines.ts'
import { ASKABLE, THREAD_LINES, threadsFacts } from '../screens/scenarios/threads.ts'

// The line you type on says where what you type goes before you send it: with
// a thread open in the Threads place a line is that thread's (`threadTyping`),
// and a box that read "Ask Tade anything" there sent words somewhere the
// person could not see.

const facts = threadsFacts(THREAD_LINES, ['checkout', 'search', 'tade'], INBOX)
const drawn = (state: AppState, withFacts = true, askable?: readonly Askable[]): string[] =>
  inputBox(
    state,
    {
      width: 120,
      height: 34,
      screen: '',
      ...(withFacts ? { threads: facts } : {}),
      ...(askable ? { askable } : {}),
    },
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
  it('names the open thread and its channel on its rule, and who answers there', () => {
    const [rule, line] = drawn(inThread('topic:r060'))
    expect(rule).toContain('↳ # releases › Release 0.6.0 ─ To Tade ▾')
    expect(line).toContain('Add a reply · @ asks somebody else')
  })

  it('names the thread by its key while its title is not read yet', () => {
    expect(drawn(inThread('topic:r060'), false)[0]).toContain('↳ topic:r060')
  })

  it('is the open channel’s with no thread open, or while its own line is chosen beside one', () => {
    for (const state of [
      inThread(null),
      {
        ...inThread(null),
        threads: { place: 'channel:releases', thread: 'topic:r060', line: 'channel' as const },
      },
    ]) {
      const [rule, line] = drawn(state)
      expect(rule).toContain('↳ # releases ─ Tade answers ▾')
      expect(line).toContain('Message # releases')
    }
  })

  it('says who the words go to as they are typed, and what would not go', () => {
    const typed = (dictation: string) =>
      drawn({ ...inThread('topic:r060'), dictation }, true, ASKABLE)[0]
    expect(typed('is it in?')).toContain('To Tade ▾')
    expect(typed('@ci-cache is it in?')).toContain('To ci-cache ▾')
    expect(typed('@ci-cache and @tade?')).toContain('To ci-cache, Tade ▾')
    expect(typed('@kenan is it in?')).toContain('To Tade ▾  @kenan is nobody here')
    expect(typed('@northwind?')).toContain('answers only in its own channels')
  })

  it('says a note is one, and what a new agent would run on', () => {
    const chosen = (answers: 'agent' | 'nobody') =>
      drawn({
        ...inThread(null),
        threads: {
          place: 'channel:releases',
          thread: null,
          draft: { place: 'channel:releases', with: answers },
        },
      })[0]
    expect(chosen('nobody')).toContain('─ Just a note ▾')
    expect(chosen('agent')).toContain('─ a new agent answers ▾')
  })

  it('is the orchestrator’s with the Threads place not in front', () => {
    const [rule, line] = drawn({ ...inThread('topic:r060'), side: 'agents' as const })
    expect(rule).not.toContain('↳')
    expect(line).toContain('Ask Tade anything')
  })

  it('is a server’s orchestrator’s when that is on the lower pane, which takes the line first', () => {
    const [rule, line] = drawn({ ...inThread('topic:r060'), bottom: talkTab('box') })
    expect(rule).not.toContain('↳')
    expect(line).toContain('Ask Tade anything')
  })
})
