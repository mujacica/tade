import { describe, expect, it } from 'vitest'
import type { SetupFacts } from '../src/setup.ts'
import { restartPending, WIZARD, wizardOf } from '../src/wizard.ts'

// The guided Setup's six steps (`wizard.ts`), read off what is there: their
// order, which is needed, what each screen is told, what is locked and why,
// and which kept keys wait on a restart. The drawing is
// `scripts/browser-desk.ts`'s.

const FRESH: SetupFacts = {
  passkey: true,
  mode: 'personal',
  origin: 'http://localhost:7480',
  github: null,
  models: [],
  sentry: { dsn: false, token: false },
  jev: false,
  hooks: { github: false, slack: false, linear: false, sentry: false, notion: false, jira: false },
}

const NAMED = 'https://next.tade.example'

describe('the guided Setup', () => {
  it('walks Node, Models, GitHub, Address, Apps and Extras, with Node and Models needed', () => {
    const wizard = wizardOf(FRESH)
    expect(wizard.steps.map((one) => one.id)).toEqual([...WIZARD])
    expect(wizard.steps.map((one) => one.need)).toEqual([
      'needed',
      'needed',
      'recommended',
      'optional',
      'optional',
      'optional',
    ])
    // A node nobody could ask about is never ticked, never offered as next, and holds nothing up.
    expect(wizard).toMatchObject({ next: 'models', done: 0, of: 6, ready: false })
    expect(wizard.steps.map((one) => one.summary)).toEqual([
      'Cannot tell whether a node is linked',
      'Not set up yet',
      'Not set up yet',
      'This machine only',
      'None yet',
      'None yet',
    ])
  })

  it('is ready once a model is kept, and names what is kept in the cards’ words', () => {
    const wizard = wizardOf({
      ...FRESH,
      models: ['openrouter', 'subscription'],
      subscriptions: ['claude-code', 'codex'],
    })
    expect(wizard.ready).toBe(true)
    expect(wizard.next).toBe('github')
    // Claude's subscription is the `subscription` key, signed in to or pasted: said once.
    expect(wizard.models.kept.map((one) => one.title)).toEqual([
      'Claude subscription',
      'ChatGPT subscription',
      'OpenRouter key',
    ])
    expect(wizard.steps[1]?.summary).toBe(
      'Claude subscription · ChatGPT subscription · OpenRouter key',
    )
  })

  it('locks Models where no node is known, and moves on to the next step that can be done', () => {
    const wizard = wizardOf({ ...FRESH, models: null })
    expect(wizard.models.node).toBe(false)
    expect(wizard.steps[1]?.locked).toContain('no node')
    expect(wizard.next).toBe('github')
  })

  it('needs a node linked before it is ready, and says one that stopped as failed, never as not done', () => {
    const run = 'tade node link --local /srv/tade --home /srv/node'
    const none = wizardOf({
      ...FRESH,
      models: ['anthropic'],
      node: { linked: 0, why: 'the node on this machine is not linked to this server', run },
    })
    expect(none.steps[0]).toMatchObject({
      id: 'node',
      done: false,
      failed: null,
      locked: null,
      summary: 'No node linked yet: nothing runs here',
    })
    expect(none).toMatchObject({ next: 'node', ready: false, node: { linked: 0, run } })

    const offline =
      'the node on this machine is linked but not connected to this server now, so there is no box to sign in from'
    expect(wizardOf({ ...FRESH, node: { linked: 0, why: offline, run } }).steps[0]?.failed).toBe(
      offline,
    )

    const two = wizardOf({ ...FRESH, models: ['anthropic'], node: { linked: 2, why: null, run } })
    expect(two.steps[0]).toMatchObject({ done: true, summary: '2 nodes linked', failed: null })
    expect(two).toMatchObject({ next: 'github', ready: true, done: 2 })
  })

  it('says where the server is reached, and the one command left after a tunnel is made', () => {
    expect(wizardOf({ ...FRESH, origin: NAMED }).address).toMatchObject({
      named: true,
      host: 'next.tade.example',
      tunnel: null,
      run: null,
    })
    const made = wizardOf({ ...FRESH, tunnel: 'tade.example.com' })
    expect(made.address.run).toBe(
      'sudo sh server-install.sh --origin https://tade.example.com --tunnel',
    )
    expect(made.steps[3]?.summary).toBe('Tunnel for tade.example.com made · one command left')
    // Once the server is at the tunnel's name, nothing is left.
    expect(
      wizardOf({ ...FRESH, origin: 'https://tade.example.com', tunnel: 'tade.example.com' }).address
        .run,
    ).toBeNull()
    // A quick tunnel's name is reachable but never kept.
    const quick = wizardOf({ ...FRESH, origin: 'https://red-fox-1.trycloudflare.com' })
    expect(quick.address).toMatchObject({ named: false, quick: true })
    expect(quick.steps[3]?.done).toBe(false)
  })

  it('locks the apps that need a public name, but never Slack, which Socket Mode hears without one', () => {
    const here = wizardOf(FRESH).apps
    expect(here.map((one) => [one.id, one.locked])).toEqual([
      ['slack', null],
      ['linear', 'Needs a name first (step 4)'],
      ['github', 'Needs a name first (step 4)'],
      ['sentry', 'Needs a name first (step 4)'],
      // Notion's half-hourly reconcile needs no name; Jira delivers only to one.
      ['notion', null],
      ['jira', 'Needs a name first (step 4)'],
    ])
    expect(here.every((one) => one.url === null)).toBe(true)
    // A webhook secret kept where nothing can deliver to it is no webhook.
    expect(
      wizardOf({ ...FRESH, hooks: { ...FRESH.hooks, github: true } }).apps.find(
        (one) => one.id === 'github',
      )?.done,
    ).toBe(false)

    const named = wizardOf({ ...FRESH, origin: NAMED }).apps
    expect(named.find((one) => one.id === 'slack')?.url).toBe(`${NAMED}/hooks/slack`)
    expect(named.find((one) => one.id === 'github')?.locked).toBe(
      'Comes with the GitHub App (step 3)',
    )
    expect(named.find((one) => one.id === 'linear')?.links.make).toContain('linear.app')
    // The install link comes once the client ID is held.
    expect(named.find((one) => one.id === 'linear')?.links.install).toBeUndefined()
    const withId = wizardOf({
      ...FRESH,
      origin: NAMED,
      github: { id: '1', slug: 'tade-next' },
      linear: { clientId: 'abcdefabcdefabcdef', clientSecret: true, token: false },
    }).apps
    expect(withId.find((one) => one.id === 'linear')?.links.install).toContain('client_id=abcdef')
    expect(withId.find((one) => one.id === 'github')?.locked).toContain('again')
  })

  it('counts an app done only once it can both hear and answer', () => {
    const slack = (facts: Partial<SetupFacts>) =>
      wizardOf({ ...FRESH, ...facts }).apps.find((one) => one.id === 'slack')?.done
    expect(slack({ hooks: { ...FRESH.hooks, slack: true } })).toBe(false)
    expect(
      slack({ hooks: { ...FRESH.hooks, slack: true }, slack: { bot: true, app: false } }),
    ).toBe(true)
    expect(slack({ slack: { bot: true, app: true } })).toBe(true)
    const wizard = wizardOf({ ...FRESH, origin: NAMED, hooks: { ...FRESH.hooks, sentry: true } })
    expect(wizard.steps[4]).toMatchObject({ done: true, summary: 'Sentry' })

    // Notion reads with its token; the webhook only makes an edit read sooner.
    const notion = (facts: Partial<SetupFacts>) =>
      wizardOf({ ...FRESH, ...facts }).apps.find((one) => one.id === 'notion')
    expect(notion({ hooks: { ...FRESH.hooks, notion: true } })?.done).toBe(false)
    expect(notion({ notion: true })).toMatchObject({
      done: true,
      held: { 'notion.token': true, 'hooks.notion': false },
    })
    // Jira hears by its webhook and answers as its account: all four and the secret.
    const all = { site: true, email: true, account: true, token: true }
    const jira = (facts: Partial<SetupFacts>) =>
      wizardOf({ ...FRESH, origin: NAMED, ...facts }).apps.find((one) => one.id === 'jira')?.done
    expect(jira({ jira: all })).toBe(false)
    expect(jira({ hooks: { ...FRESH.hooks, jira: true }, jira: { ...all, token: false } })).toBe(
      false,
    )
    expect(jira({ hooks: { ...FRESH.hooks, jira: true }, jira: all })).toBe(true)
  })

  it('hands Notion’s verification token back until its secret is kept', () => {
    const offered = { notion: 'secret_FAKEFAKEFAKEFAKEFAKEFAKE' }
    const notion = (hooks: SetupFacts['hooks']) =>
      wizardOf({ ...FRESH, origin: NAMED, hooks, offered }).apps.find((one) => one.id === 'notion')
    expect(notion(FRESH.hooks)?.offered).toBe(offered.notion)
    expect(notion({ ...FRESH.hooks, notion: true })?.offered).toBeNull()
    expect(notion(FRESH.hooks)?.url).toBe(`${NAMED}/hooks/notion`)
  })

  it('says which extras are on', () => {
    const wizard = wizardOf({ ...FRESH, sentry: { dsn: true, token: false }, jev: true })
    expect(wizard.steps[5]).toMatchObject({ done: true, summary: 'Error reports, Second opinions' })
  })
})

describe('what waits on a restart', () => {
  it('is what changed since the server started, by name, and nothing a key put back undoes', () => {
    const atStart = { telemetry: { dsn: '' }, extensions: { jev: { key: 'old-key-0123456789' } } }
    expect(restartPending(atStart, atStart)).toEqual([])
    expect(
      restartPending(atStart, {
        telemetry: { dsn: 'https://FAKE@sentry.example/1' },
        extensions: {
          jev: { key: 'old-key-0123456789' },
          intake: { slack_token: 'xoxb-FAKE' },
        },
      }),
    ).toEqual(['Error reports', 'Slack'])
    // A config with nothing in it, as a fresh home has, against one key kept.
    expect(restartPending({}, { extensions: { jev: { key: 'new-key-0123456789' } } })).toEqual([
      'Second opinions',
    ])
    // What Notion's and Jira's tiles keep waits on a restart too, as their Keep says.
    expect(
      restartPending(
        {},
        {
          extensions: {
            notion: { token: 'ntn_FAKEFAKEFAKEFAKEFAKEFAKE' },
            intake: { jira_site: 'https://acme.atlassian.net' },
          },
        },
      ),
    ).toEqual(['Notion', 'Jira'])
  })
})
