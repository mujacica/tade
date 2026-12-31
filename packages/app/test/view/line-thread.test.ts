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
  it('names the open thread and its channel on its rule, and says a note is one', () => {
    const [rule, line] = drawn(inThread('topic:r060'))
    expect(rule).toContain('↳ # releases › Release 0.6.0 ─ A note')
    expect(line).toContain('Write a note · @orch asks Tade · @name asks an agent · / commands')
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
      expect(rule).toContain('↳ # releases ─ A note')
      expect(line).toContain('Write a note · @orch asks Tade')
    }
  })

  it('says who the words go to as they are typed, and what would not go', () => {
    const typed = (dictation: string) =>
      drawn({ ...inThread('topic:r060'), dictation }, true, ASKABLE)[0]
    expect(typed('is it in?')).toContain('A note')
    expect(typed('@ci-cache is it in?')).toContain('To ci-cache')
    expect(typed('@ci-cache and @tade?')).toContain('To ci-cache, Tade')
    expect(typed('@orch is it in?')).toContain('To Tade')
    expect(typed('is it in, @kenan?')).toContain('A note  @kenan is nobody here')
    expect(typed('@kenan is it in?')).toContain('@kenan is nobody here to ask')
    expect(typed('mail me@tade.sh')).not.toContain('To ')
  })

  it('never calls a note what names somebody while who is here is still being read', () => {
    const [rule] = drawn({ ...inThread('topic:r060'), dictation: '@ci-cache is it in?' })
    expect(rule).toContain('Reading who is here')
    expect(rule).not.toContain('A note')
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
