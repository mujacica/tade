import { describe, expect, it } from 'vitest'
import {
  appSteps,
  checklist,
  checklistSaid,
  ENVIRONMENT_WORD,
  explain,
  lineDiff,
  linkAnother,
  restartSeen,
  SCREENS,
  screenAfter,
  screenOf,
  setupCount,
  signInStages,
  stepLine,
  waitsSaid,
} from '../src/desk/setup-flow.js'
import type { SetupFacts } from '../src/setup.ts'
import { wizardOf } from '../src/wizard.ts'

// The guided Setup's words and order, as the page draws them
// (`desk/setup-flow.js`): which screen follows which, a refusal said as what
// happened and what to do with its own words kept for Details, each app's
// numbered steps, and the checklist's rows — linking a node first, because
// nothing runs here until one is linked. The drawing is `scripts/browser-desk.ts`'s.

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
  it('go welcome, the six steps in order, then the checklist', () => {
    expect(SCREENS).toEqual([
      'welcome',
      'node',
      'models',
      'github',
      'address',
      'apps',
      'extras',
      'done',
    ])
    expect(screenAfter('welcome')).toBe('node')
    expect(screenAfter('node')).toBe('models')
    expect(screenAfter('extras')).toBe('done')
    expect(screenAfter('done')).toBe('done')
    expect(screenAfter('nowhere')).toBe('done')
  })

  it('open on the welcome until any step is done, then on the checklist, unless one is asked for', () => {
    expect(screenOf(null, wizardOf(FACTS))).toBe('welcome')
    expect(screenOf(null, wizardOf({ ...FACTS, models: ['anthropic'] }))).toBe('done')
    // A model kept and no node linked is not ready, and still opens on the checklist that says so.
    const waiting = wizardOf({
      ...FACTS,
      models: ['anthropic'],
      node: { linked: 0, why: null, run: null },
    })
    expect(waiting.ready).toBe(false)
    expect(screenOf(null, waiting)).toBe('done')
    expect(screenOf('apps', wizardOf(FACTS))).toBe('apps')
    expect(screenOf('../etc', wizardOf(FACTS))).toBe('welcome')
  })

  it('say which step of six and whether it is needed', () => {
    const wizard = wizardOf(FACTS)
    expect(stepLine(wizard, 'node')).toBe('Step 1 of 6 · needed')
    expect(stepLine(wizard, 'models')).toBe('Step 2 of 6 · needed')
    expect(stepLine(wizard, 'github')).toBe('Step 3 of 6 · recommended')
    expect(stepLine(wizard, 'models', 'Claude subscription')).toBe(
      'Step 2 of 6 · Claude subscription',
    )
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
  it('give Slack’s webhook where there is a name, and Socket Mode where there is none', () => {
    const named = wizardOf({ ...FACTS, origin: 'https://next.tade.example' })
    const slack = named.apps.find((one) => one.id === 'slack')!
    const steps = appSteps(slack)
    expect(steps[0]?.copy).toBe('https://next.tade.example/hooks/slack')
    expect(steps.map((one) => one.field?.name).filter(Boolean)).toEqual([
      'hooks.slack',
      'slack.bot',
    ])

    const here = appSteps(wizardOf(FACTS).apps.find((one) => one.id === 'slack')!)
    expect(here.some((one) => one.copy)).toBe(false)
    expect(here.map((one) => one.field?.name).filter(Boolean)).toEqual(['slack.app', 'slack.bot'])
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

describe('the checklist', () => {
  const RUN = 'tade node link --local /srv/tade --home /srv/tade-node'
  // `localNode`'s words for this machine's node, as the server says each.
  const UNLINKED = `the node on this machine is not linked to this server, so there is no box to sign in from: link it with tade node link --local <server-home> --home /srv/tade-node, start tade-node, then try again`
  const OFFLINE =
    'the node on this machine is linked but not connected to this server now, so there is no box to sign in from: start tade-node (its log says why it is not connecting: journalctl --user -u tade-node), then try again'
  const REFUSED =
    "the node on this machine is running, but this server refuses its sessions (bad_signature: the key or the origin it signs with is not this server's), so there is no box to sign in from: link it again — move /srv/tade-node/master/device.json aside, run tade node link --local <server-home> --home /srv/tade-node, restart tade-node — then try again"
  const node = (linked: number, why: string | null = null) => ({ linked, why, run: RUN })
  const row = (facts: SetupFacts, id = 'node') =>
    checklist(wizardOf(facts)).find((one) => one.id === id)!

  it('has a row a step, linking a node first, each saying what it needs, whether it is done and what next', () => {
    const rows = checklist(wizardOf({ ...FACTS, node: node(0, UNLINKED) }))
    expect(rows.map((one) => `${one.id} ${one.need} ${one.state}`)).toEqual([
      'node Needed todo',
      'models Needed todo',
      'github Recommended todo',
      'address Optional todo',
      'apps Optional todo',
      'extras Optional todo',
    ])
    expect(rows[0]).toMatchObject({
      title: 'Node',
      said: 'No node linked yet: nothing runs here',
      next: 'Link a node, so your agents have somewhere to run.',
      why: null,
      act: { label: 'Set up', does: 'open' },
    })
    // Every row not done says what to do next, in words.
    expect(rows.every((one) => one.state === 'done' || (one.next ?? '').length > 0)).toBe(true)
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

  it('says a node that stopped as failed: why in plain words, what to do, its own words under Details, and Try again', () => {
    expect(row({ ...FACTS, node: node(0, OFFLINE) })).toMatchObject({
      state: 'failed',
      said: 'The node on this machine is linked, but not connected now.',
      act: { label: 'Try again', does: 'retry' },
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
    // Never linked is a step not done yet, not one that failed.
    expect(row({ ...FACTS, node: node(0, UNLINKED) }).state).toBe('todo')
  })

  it('says a step it cannot do yet as waiting, with what it waits on and no button', () => {
    expect(row({ ...FACTS, models: null, node: node(0, UNLINKED) }, 'models')).toMatchObject({
      state: 'locked',
      next: expect.stringContaining('no node'),
      act: null,
    })
    // A server that could not say whether a node is linked never ticks it, nor sends anyone to it.
    const unknown = wizardOf(FACTS)
    expect(row(FACTS)).toMatchObject({ state: 'locked', act: null })
    expect(unknown.next).toBe('models')
  })

  it('heads the checklist with what holds it up, a node before a model', () => {
    expect(
      checklistSaid(wizardOf({ ...FACTS, models: ['anthropic'], node: node(0, UNLINKED) })),
    ).toEqual({
      title: 'Setup',
      line: '1 of 6 set up. Nothing runs here until a node is linked: link one first.',
    })
    expect(checklistSaid(wizardOf({ ...FACTS, node: node(1) })).line).toBe(
      '1 of 6 set up. Your agents need a model first.',
    )
    const ready = wizardOf({ ...FACTS, models: ['anthropic'], node: node(1) })
    expect(ready.ready).toBe(true)
    expect(checklistSaid(ready)).toEqual({
      title: 'Your server is ready',
      line: '2 of 6 set up. The rest is optional.',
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
  it('counts the steps done until all of them are, then says nothing', () => {
    expect(setupCount(wizardOf(FACTS))).toBe(`${wizardOf(FACTS).done} of 6`)
    expect(setupCount({ ...wizardOf(FACTS), done: 2 })).toBe('2 of 6')
    expect(setupCount({ ...wizardOf(FACTS), done: 6 })).toBe('')
    // A count that could not be read is no count, never "0 of 6".
    expect(setupCount(null)).toBe('')
    // Nor is an answer of another shape: never "undefined of undefined".
    const other = { toDo: 2, working: 9 } as unknown as Parameters<typeof setupCount>[0]
    expect(setupCount(other)).toBe('')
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
