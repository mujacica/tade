import { describe, expect, it } from 'vitest'
import { actions, matchActions } from '../../src/commands.ts'
import { type AppState, initialState } from '../../src/model.ts'
import { talkTab } from '../../src/talk-tab.ts'

// `/login` on the orchestrator's line. The orchestrator's harness runs
// headless, so its own TUI commands never reach it, and a `/login` handed to
// the model as a sentence is a model asked to sign itself in. So it is one of
// the window's commands: here, the harness's own sign-in in a terminal over
// the window (`Machine.logIn`, held in `machine.test.ts`). On a linked
// server's tab it is not offered: that orchestrator signs in on the server.

describe('/login, in the commands', () => {
  it('is listed here, and not offered on a linked server’s tab, saying where that one signs in', () => {
    const here = initialState()
    expect(matchActions(here, '/log').map((one) => one.name)).toEqual(['/login'])
    expect(actions(here).find((one) => one.name === '/login')).toEqual({
      name: '/login',
      about: "sign the orchestrator in: its harness's own sign-in, in a terminal here",
      ready: true,
    })
    const there: AppState = { ...here, bottom: talkTab('ipax') }
    expect(actions(there).find((one) => one.name === '/login')).toEqual({
      name: '/login',
      about: "ipax's orchestrator is signed in on ipax",
      ready: false,
    })
  })
})
