import { describe, expect, it } from 'vitest'
import { agentOf } from '../src/agent.ts'
import { hereView, VIEW_TURNS } from '../src/viewed.ts'
import { agentHeld, HELD_KEY, input, PRIVATE } from './fixtures.ts'

// One of this machine's agents as its Tade Server's desk is shown it
// (`viewed.ts`): made of the very answer this machine's own away view gives a
// paired phone, so what was cleaned there is what crosses, and nothing more.

const TASK = 'sentry/away-projection'
const tasks = input().tasks

describe('an agent of this machine, looked at from its server', () => {
  it('carries the screen and the conversation as the away view cleaned them, and nothing of the activity', () => {
    const answer = agentOf(tasks, TASK, agentHeld())
    const view = hereView(answer)
    expect(view).toMatchObject({ task: TASK, here: true, why: null, unread: null })
    expect(view.screen?.lines).toEqual(answer.screen?.lines)
    expect(view.screen?.taken).toBe(answer.screen?.taken)
    expect(view.conversation?.rev).toBe(answer.conversation?.rev)
    expect(view.conversation?.earlier).toBe(true)
    expect(view.conversation?.turns).toHaveLength(answer.conversation?.turns?.length ?? -1)
    const said = JSON.stringify(view)
    for (const one of [PRIVATE.root, PRIVATE.credential, PRIVATE.opaque, HELD_KEY, 'testperson'])
      expect(said).not.toContain(one)
    // Its moments are its own page's: a look is its screen and its words.
    expect(view).not.toHaveProperty('activity')
  })

  it('sends no turns where the asker holds them, and says a task that is not there', () => {
    const rev = agentOf(tasks, TASK, agentHeld()).conversation?.rev ?? null
    const again = hereView(agentOf(tasks, TASK, agentHeld(), undefined, rev))
    expect(again.conversation?.turns).toBeNull()
    expect(hereView(agentOf(tasks, 'sentry/nothing', agentHeld()))).toMatchObject({
      here: false,
      screen: null,
      why: 'not here',
    })
  })

  it('carries the newest turns, counts the older ones, and cuts long words saying so', () => {
    const answer = agentOf(tasks, TASK, agentHeld())
    const turn = answer.conversation?.turns?.[0]
    if (!answer.conversation || !turn) throw new Error('no conversation in the fixture')
    const many = Array.from({ length: VIEW_TURNS + 5 }, (_, i) => ({
      ...turn,
      id: String(i),
      text: { words: i === VIEW_TURNS + 4 ? 'y'.repeat(9_000) : 'said', more: false },
    }))
    const view = hereView({ ...answer, conversation: { ...answer.conversation, turns: many } })
    expect(view.conversation?.turns).toHaveLength(VIEW_TURNS)
    expect(view.conversation?.more).toBe(5)
    expect(view.conversation?.turns?.[0]?.id).toBe('5')
    const last = view.conversation?.turns?.at(-1)
    expect(last?.text).toHaveLength(4_000)
    expect(last?.more).toBe(true)
  })
})
