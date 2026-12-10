import { describe, expect, it } from 'vitest'
import { whereYouAre } from '../src/inbox.ts'
import { goElsewhere } from '../src/machines.ts'
import { initialState, laneThere, laneWithKeyboard, withProjects } from '../src/model.ts'

// An agent on a linked server, opened in this window: the terminal here that
// is it, and where you are as the orchestrator is told it. What a server sent
// about the agent is read in `servers.ts`, held in `servers.test.ts`.

const looking = (agent = 'tade/intake-door') =>
  goElsewhere(withProjects(initialState(), ['checkout']), {
    machine: 'vps',
    project: 'tade',
    agent,
  })

describe('a terminal here that is the agent there', () => {
  const LANE = 'remotes/vps/1'
  const attached = (over: Partial<ReturnType<typeof looking>> = {}) => {
    const state = looking()
    return {
      ...state,
      elsewhere: { ...state.elsewhere!, lane: LANE },
      terminals: [{ id: LANE, project: '', name: 'vps · intake-door' }],
      ...over,
    }
  }

  it('is the pane’s and has its keyboard — but not while the panel below has it, or it has gone', () => {
    expect(laneThere(attached())).toBe(LANE)
    expect(laneWithKeyboard(attached())).toBe(LANE)
    // One lane is drawn in one place: in front below, the pane reads it over the link.
    expect(laneThere(attached({ bottom: LANE }))).toBeNull()
    // A terminal that closed is not a lane to draw or type into.
    expect(laneThere(attached({ terminals: [] }))).toBeNull()
    // The orchestrator's line open is typing there, not into the lane.
    expect(laneWithKeyboard(attached({ dictation: '' }))).toBeNull()
    // An agent here in front is in front, whatever is remembered of a place there.
    expect(laneThere(attached({ focused: 'checkout/one' }))).toBeNull()
  })
})

describe('where you are, told to the orchestrator', () => {
  it('names the agent there you opened, as another machine’s and not one here', () => {
    expect(
      whereYouAre({
        project: 'checkout',
        agent: null,
        projects: ['checkout'],
        elsewhere: { machine: 'vps', project: 'tade', agent: 'tade/intake-door' },
      }),
    ).toBe(
      "You are looking at tade/intake-door on vps, an agent of another machine's Tade — not one here.",
    )
  })
})
