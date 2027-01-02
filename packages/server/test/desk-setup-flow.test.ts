import { describe, expect, it } from 'vitest'
import {
  appSteps,
  boardLine,
  boardRows,
  boardSaid,
  ENVIRONMENT_WORD,
  explain,
  lineDiff,
  linkAnother,
  restartSeen,
  screenOf,
  setupCount,
  signInStages,
  waitsSaid,
} from '../src/desk/setup-flow.js'
import type { SetupFacts } from '../src/setup.ts'
import { wizardOf } from '../src/wizard.ts'

// Setup's words, as the page draws them (`desk/setup-flow.js`): the board's
// rows each with a mark, a line and one button, a refusal said as what
// happened and what to do with its own words kept for Details, each
// connection's numbered steps — linking a node first, because nothing runs
// here until one is linked. The drawing is `scripts/browser-desk.ts`'s.

const FACTS: SetupFacts = {
  passkey: true,
  mode: 'personal',
  origin: 'http://localhost:7480',
  github: null,
  models: [],
  sentry: { dsn: false, token: false },
  jev: false,
  hooks: { github: false, slack: false, linear: false, sentry: false, notion: false, jira: false },
}

describe('the screens', () => {
  it('open a row’s own screen beside the board, and nothing for a word that is no row', () => {
    expect(screenOf(null, wizardOf(FACTS))).toBeNull()
    expect(screenOf('slack', wizardOf(FACTS))).toBe('slack')
    expect(screenOf('models', wizardOf(FACTS))).toBe('models')
    // The old walk's screens are no rows of the board.
    for (const gone of ['welcome', 'apps', 'extras', 'done', '../etc'])
      expect(screenOf(gone, wizardOf(FACTS))).toBeNull()
    expect(screenOf('slack', null)).toBeNull()
    // A tool server's sign-in row has no screen of its own: its press is Connect.
    const signIns = [{ name: 'figma', title: 'Figma', about: '', signedIn: false, problem: null }]
    expect(screenOf('mcp:figma', wizardOf(FACTS, signIns))).toBeNull()
  })

  it('press Connect on a tool server’s row to begin its sign-in, and offer nothing once it is kept', () => {
    const one = (signedIn: boolean | null) =>
      boardRows(
        wizardOf(FACTS, [
          { name: 'figma', title: 'Figma', about: 'Designs', signedIn, problem: 'EACCES' },
        ]),
      ).find((row) => row.id === 'mcp:figma')
    expect(one(false)).toMatchObject({
      group: 'connections',
      state: 'todo',
      said: 'Designs',
      act: { label: 'Connect', does: 'connect', server: 'figma' },
    })
    expect(one(true)).toMatchObject({ state: 'done', said: 'Connected, as you', act: null })
    expect(one(null)).toMatchObject({ state: 'failed', act: { does: 'connect' } })
  })

  it('say how long a sign-in still waits, and when it ran out', () => {
    expect(waitsSaid(552_000)).toBe('waits 9:12 more')
    expect(waitsSaid(1)).toBe('waits 0:01 more')
    expect(waitsSaid(0)).toBe('The sign-in ran out. Start again.')
  })
})

describe('a refusal', () => {
  it('says what happened and what to do, with the program’s own words under Details', () => {
    const raw = 'claude setup-token ended (127) before a link to sign in at: sh: claude: not found'
    expect(explain(raw, { account: 'claude' })).toEqual({
      said: 'Claude Code isn’t installed on this server.',
      fix: 'Install Claude Code on the server, then press Try again.',
      details: raw,
    })
    expect(
      explain('codex ended (127): codex: command not found', { account: 'chatgpt' }).said,
    ).toBe('Codex isn’t installed on this server.')
  })

  it('names a refused key, an unreachable provider and a wrong shape plainly', () => {
    expect(explain('openrouter.ai did not take that key (401)').said).toBe('That key was refused.')
    expect(
      explain('api.anthropic.com could not be reached to try the key: no answer within 15 seconds')
        .said,
    ).toContain('couldn’t reach the provider')
    expect(explain('that is not the shape of an OpenRouter key').said).toContain(
      'doesn’t look right',
    )
    expect(explain('not signed in').said).toBe('You’re not signed in any more.')
    expect(explain('The server did not answer within 150 seconds.').said).toBe(
      'The server didn’t answer in time.',
    )
  })

  it('is said as itself where nothing here knows it, never guessed at', () => {
    expect(explain('GitHub did not make it: name taken')).toEqual({
      said: 'GitHub did not make it: name taken.',
      fix: null,
      details: null,
    })
    expect(explain('').said).toContain('said nothing more')
  })
})

describe('a sign-in being finished', () => {
  const states = (at: Parameters<typeof signInStages>[0]) =>
    signInStages(at).map((one) => `${one.state} ${one.label}${one.note ? ` · ${one.note}` : ''}`)

  it('draws each stage its node saw, with how long the one under way has had of its own deadline', () => {
    expect(states({ account: 'claude', at: 'checking', ms: 3_400, within: 60_000 })).toEqual([
      'done Code sent to the box',
      'now Claude checking the code · 3 s of 60 s',
      'later Token received',
      'later Token saved',
      'later Signed in',
    ])
    // Before the node has said anything, the code is on its way.
    expect(states({ account: 'claude', at: 'waiting' })[0]).toBe('now Code sent to the box · 0 s')
    expect(states({ account: 'claude', at: 'done' }).every((one) => one.startsWith('done'))).toBe(
      true,
    )
    // A device sign-in pastes nothing: the box is told the person entered the code.
    expect(
      states({ account: 'chatgpt', device: true, at: 'checking', ms: 0, within: 60_000 })[1],
    ).toBe('now ChatGPT finishing the sign-in · 0 s of 60 s')
  })

  it('marks where it stopped, and nothing after it as done', () => {
    expect(states({ account: 'claude', at: 'checking', failed: true })).toEqual([
      'done Code sent to the box',
      'failed Claude checking the code',
      'later Token received',
      'later Token saved',
      'later Signed in',
    ])
  })

  it('says why it stopped and what to do, the program’s screen under Details', () => {
    const screen = 'Its screen:\nPaste code here if prompted > ****'
    const deaf = `claude setup-token did not take the code: nothing on its screen changed within 10 seconds of Enter. ${screen}`
    expect(explain(deaf, { account: 'claude' })).toEqual({
      said: 'Claude Code didn’t take the code.',
      fix: 'Start again, and paste the whole code from the sign-in page in one go.',
      details: deaf,
    })
    expect(
      explain(
        "claude setup-token says the code was refused: That code wasn't accepted. It may be incomplete, expired, already used. Its screen:\n…",
        { account: 'claude' },
      ).said,
    ).toBe('Claude refused the code.')
    // Not a refusal at all where the program could not reach its vendor to ask.
    expect(
      explain(
        "claude setup-token says the code was refused: Couldn't get an answer from the sign-in service (EAI_AGAIN). Check your internet connection, then try again. Its screen:\n…",
        { account: 'claude' },
      ).said,
    ).toBe('Claude Code couldn’t reach Claude from its box to check the code.')
    expect(
      explain(`claude setup-token did not give a token within 60 seconds. ${screen}`, {
        account: 'claude',
      }).fix,
    ).toContain('check the server’s internet connection')
    expect(
      explain('claude setup-token ended (1) before a token. Its screen:\nboom', {
        account: 'claude',
      }).said,
    ).toBe('Claude Code stopped before it signed in.')
    // A device code that ran out is still said as running out.
    expect(
      explain('codex login ended (1) before it was signed in. Its screen:\ndevice code expired', {
        account: 'chatgpt',
      }).said,
    ).toBe('The sign-in ran out.')
  })
})

describe('an app’s steps', () => {
  it('give Slack’s three URLs and its manifest where there is a name, and Socket Mode where there is none', () => {
    const named = wizardOf({ ...FACTS, origin: 'https://next.tade.example' })
    const slack = named.apps.find((one) => one.id === 'slack')!
    const steps = appSteps(slack)
    // The app is made from its manifest in one step, every URL set.
    expect(steps[0]?.open).toContain('api.slack.com/apps?new_app=1&manifest_json=')
    expect(decodeURIComponent(steps[0]?.open ?? '')).toContain(
      'https://next.tade.example/hooks/slack/interactive',
    )
    // Socket Mode, said plainly: off, or an app-level token.
    expect(steps[1]?.say).toContain(
      'Socket Mode must be off in your Slack app, or add an app-level token',
    )
    expect(steps[1]?.urls).toEqual([
      {
        label: 'Event Subscriptions · Request URL',
        url: 'https://next.tade.example/hooks/slack',
      },
      {
        label: 'Interactivity & Shortcuts · Request URL',
        url: 'https://next.tade.example/hooks/slack/interactive',
      },
      {
        label: 'Slash command · Request URL',
        url: 'https://next.tade.example/hooks/slack/commands',
      },
    ])
    // No press has come back yet: said, so no button is trusted to.
    expect(steps[1]?.warn).toContain('No button press has reached this server yet')
    expect(steps.map((one) => one.field?.name).filter(Boolean)).toEqual([
      'hooks.slack',
      'slack.bot',
      'slack.app',
    ])
    // A press came: nothing to warn of.
    const pressed = wizardOf({
      ...FACTS,
      origin: 'https://next.tade.example',
      slack: { bot: true, app: false, pressed: true },
    }).apps.find((one) => one.id === 'slack')!
    expect(appSteps(pressed)[1]?.warn).toBeNull()

    const here = appSteps(wizardOf(FACTS).apps.find((one) => one.id === 'slack')!)
    expect(here.some((one) => one.urls)).toBe(false)
    expect(here[1]?.say).toContain('hears Slack over Socket Mode')
    expect(here.map((one) => one.field?.name).filter(Boolean)).toEqual(['slack.app', 'slack.bot'])
  })

  it('give Slack’s reaction for each state as a field, its value or off as the hint', () => {
    const slack = wizardOf({
      ...FACTS,
      slack: {
        bot: true,
        app: true,
        reactions: { seen: 'junior-thinking', working: null },
      },
    }).apps.find((one) => one.id === 'slack')!
    const reactions = appSteps(slack).at(-1)!
    expect(reactions.fields?.map((one) => [one.name, one.label, one.placeholder])).toEqual([
      ['slack.reactions.seen', 'Seen', 'junior-thinking'],
      ['slack.reactions.working', 'Working', 'off'],
      ['slack.reactions.needs_you', 'Needs you', 'raising_hand'],
      ['slack.reactions.done', 'Done', 'white_check_mark'],
      ['slack.reactions.failed', 'Failed', 'x'],
      ['slack.reactions.declined', 'Declined', 'no_entry_sign'],
    ])
  })

  it('give Linear’s install link once its client ID is held, and Sentry’s URL to paste', () => {
    const origin = 'https://next.tade.example'
    const linear = (clientId: string | null) =>
      appSteps(
        wizardOf({
          ...FACTS,
          origin,
          linear: { clientId, clientSecret: false, token: false },
        }).apps.find((one) => one.id === 'linear')!,
      )
    expect(linear(null)).toHaveLength(3)
    expect(linear('abcdefabcdefabcdef')[3]?.open).toContain('linear.app/oauth/authorize')
    const sentry = appSteps(wizardOf({ ...FACTS, origin }).apps.find((one) => one.id === 'sentry')!)
    expect(sentry[0]?.copy).toBe(`${origin}/hooks/sentry`)
    expect(sentry[2]?.field?.name).toBe('hooks.sentry')
  })

  it('give Notion’s token first, and its webhook and verification token only where there is a name', () => {
    const fields = (steps: ReturnType<typeof appSteps>) =>
      steps.flatMap((one) => [one.field?.name, one.also?.name]).filter(Boolean)
    const notion = (facts: Partial<SetupFacts>) =>
      appSteps(wizardOf({ ...FACTS, ...facts }).apps.find((one) => one.id === 'notion')!)
    const here = notion({})
    expect(fields(here)).toEqual(['notion.token'])
    expect(here.some((one) => one.copy)).toBe(false)

    const origin = 'https://next.tade.example'
    const named = notion({ origin })
    expect(fields(named)).toEqual(['notion.token', 'hooks.notion'])
    expect(named[2]?.copy).toBe(`${origin}/hooks/notion`)
    expect(named[3]?.copy).toBeUndefined()
    const sent = notion({ origin, offered: { notion: 'secret_FAKEFAKEFAKEFAKEFAKEFAKE' } })
    expect(sent[3]?.copy).toBe('secret_FAKEFAKEFAKEFAKEFAKEFAKE')
    // Once Notion sent it, it is kept with one press, never pasted back here.
    expect(sent[3]).toMatchObject({ keepOffered: true })
    expect(fields(sent)).toEqual(['notion.token'])
  })

  it('give Jira’s account, its token and its webhook, every one a field the desk keeps', () => {
    const origin = 'https://next.tade.example'
    const jira = wizardOf({ ...FACTS, origin }).apps.find((one) => one.id === 'jira')!
    const steps = appSteps(jira)
    expect(steps[0]?.open).toContain('id.atlassian.com')
    expect(steps.flatMap((one) => [one.field?.name, one.also?.name]).filter(Boolean)).toEqual([
      'jira.site',
      'jira.email',
      'jira.account',
      'jira.token',
      'hooks.jira',
    ])
    expect(steps[3]?.copy).toBe(`${origin}/hooks/jira`)
    // Every field is one the tile says it holds or not.
    expect(Object.keys(jira.held).sort()).toEqual(
      ['hooks.jira', 'jira.account', 'jira.email', 'jira.site', 'jira.token'].sort(),
    )
  })
})

describe('a blueprint card', () => {
  it('draws a proposal against the applied blueprint line by line, in order', () => {
    const was = 'install:\n  - pnpm install\ntest: pnpm test\n'
    const now =
      'install:\n  - pnpm install --frozen-lockfile\ntest: pnpm test\nkeys:\n  - pnpm-lock.yaml\n'
    expect(lineDiff(was, now)).toEqual([
      { mark: ' ', line: 'install:' },
      { mark: '-', line: '  - pnpm install' },
      { mark: '+', line: '  - pnpm install --frozen-lockfile' },
      { mark: ' ', line: 'test: pnpm test' },
      { mark: '+', line: 'keys:' },
      { mark: '+', line: '  - pnpm-lock.yaml' },
    ])
  })

  it('draws every line added where nothing is applied yet', () => {
    expect(lineDiff(null, 'test: make test\n')).toEqual([{ mark: '+', line: 'test: make test' }])
  })

  it('has a word for every state a project’s environment can be in', () => {
    for (const state of ['none', 'proposed', 'unbuilt', 'building', 'failed', 'ready'] as const)
      expect(ENVIRONMENT_WORD[state]).toMatch(/\w/)
  })
})

describe('the board', () => {
  const RUN = 'tade node link --local /srv/tade --home /srv/tade-node'
  // `localNode`'s words for this machine's node, as the server says each.
  const UNLINKED = `the node on this machine is not linked to this server, so there is no box to sign in from: link it with tade node link --local <server-home> --home /srv/tade-node, start tade-node, then try again`
  const OFFLINE =
    'the node on this machine is linked but not connected to this server now, so there is no box to sign in from: start tade-node (its log says why it is not connecting: journalctl --user -u tade-node), then try again'
  const REFUSED =
    "the node on this machine is running, but this server refuses its sessions (bad_signature: the key or the origin it signs with is not this server's), so there is no box to sign in from: link it again — move /srv/tade-node/master/device.json aside, run tade node link --local <server-home> --home /srv/tade-node, restart tade-node — then try again"
  const node = (linked: number, why: string | null = null) => ({ linked, why, run: RUN })
  const row = (facts: SetupFacts, id = 'node') =>
    boardRows(wizardOf(facts)).find((one) => one.id === id)!

  it('has a row a thing, in its group, each with a mark, a line and one button: the amber one on the next thing to do', () => {
    const rows = boardRows(wizardOf({ ...FACTS, node: node(0, UNLINKED) }))
    expect(
      rows.map((one) => `${one.group} ${one.id} ${one.state} ${one.act?.label ?? '-'}`),
    ).toEqual([
      'needed node todo Set up',
      'needed models todo Set up',
      'connections github todo Connect',
      'connections project locked -',
      'connections address todo Connect',
      'connections slack todo Connect',
      'connections linear locked -',
      'connections sentry locked -',
      'connections notion todo Connect',
      'connections jira locked -',
      'extras errors todo Set up',
      'extras jev todo Set up',
    ])
    expect(rows.filter((one) => one.main).map((one) => one.id)).toEqual(['node'])
    expect(rows[0]).toMatchObject({
      title: 'Node',
      said: 'No node linked yet: nothing runs here',
      next: 'Link a node, so your agents have somewhere to run.',
      why: null,
    })
    // A locked row says what it waits on, and offers nothing it cannot do.
    expect(rows.find((one) => one.id === 'linear')).toMatchObject({
      said: 'Needs a name first: Address',
      act: null,
    })
  })

  it('offers to choose the first project, then another, and says a failed one in the server’s own words', () => {
    const none = { open: [], fetching: null, failed: null, can: true }
    expect(row({ ...FACTS, project: none }, 'project').act?.label).toBe('Choose')
    expect(row({ ...FACTS, project: { ...none, open: ['shop'] } }, 'project').act?.label).toBe(
      'Add another',
    )
    // A repository called after something a refusal is read by is still only a repository.
    const failed = 'acme/passkey-tunnel could not be fetched. The connection to GitHub dropped.'
    expect(row({ ...FACTS, project: { ...none, failed } }, 'project')).toMatchObject({
      state: 'failed',
      said: failed,
      act: { label: 'Fix' },
    })
  })

  it('ticks a linked node with how many, and offers to change it', () => {
    expect(row({ ...FACTS, node: node(1) })).toMatchObject({
      state: 'done',
      said: '1 node linked',
      next: null,
      act: { label: 'Change', does: 'open' },
    })
    expect(row({ ...FACTS, node: node(3) }).said).toBe('3 nodes linked')
  })

  it('says a node that stopped in red words: why, what to do, its own words under Details, and Fix', () => {
    expect(row({ ...FACTS, node: node(0, OFFLINE) })).toMatchObject({
      state: 'failed',
      said: 'The node on this machine is linked, but not connected now.',
      act: { label: 'Fix', does: 'open' },
      why: { details: OFFLINE },
    })
    expect(row({ ...FACTS, node: node(0, OFFLINE) }).next).toContain(
      'systemctl --user start tade-node',
    )
    const refused = row({ ...FACTS, node: node(0, REFUSED) })
    expect(refused).toMatchObject({
      state: 'failed',
      said: 'The node on this machine is running, but this server refuses it.',
      why: { details: REFUSED },
    })
    expect(refused.next).toContain('Link it again')
    // Never linked is a row not done yet, not one that failed.
    expect(row({ ...FACTS, node: node(0, UNLINKED) }).state).toBe('todo')
  })

  it('says a row it cannot do yet as waiting, with what it waits on and no button', () => {
    expect(row({ ...FACTS, models: null, node: node(0, UNLINKED) }, 'models')).toMatchObject({
      state: 'locked',
      said: expect.stringContaining('no node'),
      act: null,
    })
    // A server that could not say whether a node is linked never ticks it, nor sends anyone to it.
    const unknown = wizardOf(FACTS)
    expect(row(FACTS)).toMatchObject({ state: 'locked', act: null })
    expect(unknown.next).toBe('models')
  })

  it('says what holds the server up, a node before a model', () => {
    expect(
      boardSaid(wizardOf({ ...FACTS, models: ['anthropic'], node: node(0, UNLINKED) })),
    ).toEqual({
      title: 'Link a node first',
      line: 'Nothing runs here until a node is linked.',
    })
    expect(boardSaid(wizardOf({ ...FACTS, node: node(1) })).title).toBe('Pick a model')
    const ready = wizardOf({ ...FACTS, models: ['anthropic'], node: node(1) })
    expect(ready.ready).toBe(true)
    expect(boardSaid(ready)).toEqual({
      title: 'Your server is ready',
      line: 'What is left is optional: connect what you use.',
    })
  })

  it('explains each of the server’s words for this machine’s node, and why there is none', () => {
    expect(explain(UNLINKED)).toMatchObject({
      said: 'No node is linked yet, so nothing runs here.',
      details: UNLINKED,
    })
    expect(explain('no node is linked to this server yet').fix).toContain('try again')
    expect(
      explain(
        'this server was not told where the node on this machine lives (TADE_NODE_HOME), so there is no box to sign in from',
      ).said,
    ).toBe('This server doesn’t know of a node on its machine.')
  })
})

describe('Server › Setup in the sidebar and Boxes & nodes', () => {
  it('counts what is left to do until nothing is, then says nothing', () => {
    expect(setupCount(wizardOf(FACTS))).toBe('2 to do')
    expect(setupCount({ ...wizardOf(FACTS), toDo: 1 })).toBe('1 to do')
    expect(setupCount({ ...wizardOf(FACTS), toDo: 0 })).toBe('')
    // A count that could not be read is no count, never "0 to do".
    expect(setupCount(null)).toBe('')
    // An answer of another shape — the old steps' done and of — is no count, never "undefined".
    const other = { done: 2, of: 6 } as unknown as Parameters<typeof setupCount>[0]
    expect(setupCount(other)).toBe('')
    expect(boardLine(other as Parameters<typeof boardLine>[0])).toBe('')
    expect(boardLine({ ...wizardOf(FACTS), toDo: 2, working: 9 })).toBe('2 to do · 9 working')
    expect(boardLine({ ...wizardOf(FACTS), toDo: 0, working: 9 })).toBe('9 working')
  })

  it('links another machine to the address the page was opened at, the one way a node is linked', () => {
    const how = linkAnother('https://ipax.example/')
    expect(how.run).toBe('tade node link https://ipax.example')
    expect(how.refused).toBeNull()
    expect(how.steps.join(' ')).toMatch(/approve it there with your passkey/)
    expect(how.steps.join(' ')).toMatch(/`tade node run`/)
    // `tade node link` refuses plain http anywhere but this machine itself, so no such line is handed over.
    expect(linkAnother('http://127.0.0.1:7480').run).toBe('tade node link http://127.0.0.1:7480')
    expect(linkAnother('http://[::1]:7480').run).toBe('tade node link http://[::1]:7480')
    const plain = linkAnother('http://10.0.0.4:7480')
    expect(plain.run).toBeNull()
    expect(plain.refused).toMatch(/links over https.*give the server a name first/)
  })
})

// "Restart now", across the restart (`restartSeen`): the server asked is the
// one the restart stops, so the page knows it happened by seeing another start
// of it, and the gap while it is down is the restart, never "could not be read".
describe('the desk across a restart it asked for', () => {
  /** A clock that moves only as the page sleeps, and reads answered in turn. */
  function across(
    answers: Array<'down' | null | { boot?: string; restart?: { pending: string[] } }>,
  ) {
    let at = 0
    let reads = 0
    return {
      reads: () => reads,
      now: () => at,
      sleep: async (ms: number) => {
        at += ms
      },
      read: async () => {
        const one = answers[Math.min(reads++, answers.length - 1)] ?? null
        if (one === 'down') throw new Error('The server could not be reached: fetch failed')
        return one
      },
    }
  }

  it('waits through the old start still answering and the server being down, then says it restarted', async () => {
    const page = across([
      { boot: 'a', restart: { pending: ['Slack'] } },
      'down',
      null,
      { boot: 'b', restart: { pending: [] } },
    ])
    const seen = await restartSeen({ was: 'a', ...page })
    expect(seen.ok).toBe('Restarted. Every change is in use.')
    expect(seen.got.boot).toBe('b')
    expect(page.reads()).toBe(4)
  })

  it('says what still waits where the new start has something left to restart for', async () => {
    const page = across([{ boot: 'b', restart: { pending: ['Slack'] } }])
    expect((await restartSeen({ was: 'a', ...page })).ok).toBe(
      'Restarted. Still waiting on a restart: Slack.',
    )
  })

  it('takes a server too old to say its start as back once nothing waits on a restart', async () => {
    const page = across([{ restart: { pending: ['Slack'] } }, { restart: { pending: [] } }])
    expect((await restartSeen({ was: null, ...page })).ok).toBe(
      'Restarted. Every change is in use.',
    )
  })

  it('says it did not come back, in seconds, once the wait is over', async () => {
    const page = across(['down'])
    await expect(restartSeen({ was: 'a', waitMs: 10_000, ...page })).rejects.toThrow(
      'The server did not come back within 10 seconds: The server could not be reached: fetch failed',
    )
    expect(page.reads()).toBe(5)
  })
})
