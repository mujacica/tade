import { describe, expect, it } from 'vitest'
import type { SetupFacts } from '../src/setup.ts'
import { BOARD, restartPending, wizardOf } from '../src/wizard.ts'

// Setup's one board (`wizard.ts`), read off what is there: its rows and groups,
// which are needed, what each screen is told, the keys each row holds, what is
// locked and why, and which kept keys wait on a restart. The drawing is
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
  it('is one board: Needed, then Connections, then Extras, with Node and Models needed', () => {
    const wizard = wizardOf(FRESH)
    expect(wizard.rows.map((one) => one.id)).toEqual([...BOARD])
    expect(wizard.rows.map((one) => `${one.group} ${one.id} ${one.need}`)).toEqual([
      'needed node needed',
      'needed models needed',
      'connections github recommended',
      'connections project recommended',
      'connections address optional',
      'connections slack optional',
      'connections linear optional',
      'connections sentry optional',
      'connections notion optional',
      'connections jira optional',
      'extras errors optional',
      'extras jev optional',
    ])
    // A node nobody could ask about is never ticked, never offered as next, and holds nothing up.
    expect(wizard).toMatchObject({ next: 'models', working: 0, toDo: 2, ready: false })
    // A row with nothing there says what it is for.
    expect(wizard.rows.map((one) => one.summary)).toEqual([
      'Cannot tell whether a node is linked',
      'How your agents think',
      'Read and push your code',
      'The code your agents work on',
      'This machine only',
      'Talk to Tade in Slack',
      'Needs a name first: Address',
      'Needs a name first: Address',
      'Pages your agents can read',
      'Needs a name first: Address',
      'This server’s own crashes go to your Sentry',
      'Jev reads each change and flags what to look at',
    ])
  })

  it('has the first project, which waits for a Tade to open it, and is done once there is one', () => {
    const at = (project: SetupFacts['project']) =>
      wizardOf({ ...FRESH, ...(project ? { project } : {}) }).rows.find(
        (one) => one.id === 'project',
      )
    const none = { open: [], fetching: null, failed: null, can: true }
    expect(at({ ...none, can: false })?.locked).toBe('Your Tade on this server is not running yet')
    expect(at(none)).toMatchObject({ done: false, locked: null, failed: null })
    expect(at({ ...none, fetching: 'acme/shop' })?.summary).toBe('acme/shop is being fetched')
    const failed = 'acme/shop could not be fetched. The connection to GitHub dropped.'
    expect(at({ ...none, failed })).toMatchObject({ done: false, failed })
    // With one to work on, another that failed holds nothing up.
    expect(at({ ...none, open: ['shop'], failed })).toMatchObject({
      done: true,
      failed: null,
      summary: 'shop is open',
    })
    expect(at({ ...none, open: ['shop', 'web'] })?.summary).toBe('2 projects are open')
    const wizard = wizardOf({
      ...FRESH,
      models: ['anthropic'],
      github: { id: '1', slug: null },
      project: none,
    })
    expect(wizard).toMatchObject({ next: 'project', toDo: 1, ready: true })
  })

  it('has a Connections row for each tool server that signs in through a browser', () => {
    const wizard = wizardOf(FRESH, [
      { name: 'figma', title: 'Figma', about: 'Designs', signedIn: false, problem: null },
      { name: 'linear-mcp', title: 'Linear MCP', about: '', signedIn: true, problem: null },
      { name: 'cloudflare', title: 'Cloudflare', about: '', signedIn: null, problem: 'EACCES' },
    ])
    const signIns = wizard.rows.filter((one) => one.signIn !== undefined)
    // After the fixed Connections, before the Extras.
    expect(wizard.rows.map((one) => one.id).slice(10, 13)).toEqual([
      'mcp:figma',
      'mcp:linear-mcp',
      'mcp:cloudflare',
    ])
    expect(signIns.map((one) => [one.group, one.done, one.summary, one.failed])).toEqual([
      ['connections', false, 'Designs', null],
      ['connections', true, 'Connected, as you', null],
      [
        'connections',
        false,
        'Your agents use it as you',
        'Your sign-in with Cloudflare could not be read: EACCES',
      ],
    ])
    // Optional, so never the amber press; one that could not be read is one to look at.
    expect(wizard).toMatchObject({ next: 'models', toDo: 3 })
  })

  it('says the keys a row holds, set or not set, and never their values', () => {
    const wizard = wizardOf({
      ...FRESH,
      origin: NAMED,
      hooks: { ...FRESH.hooks, slack: true },
      slack: { bot: true, app: false },
      jev: true,
    })
    const keys = (id: string) => wizard.rows.find((one) => one.id === id)?.keys
    expect(keys('slack')).toEqual([
      { name: 'hooks.slack', title: 'Signing secret', set: true },
      { name: 'slack.bot', title: 'Bot token', set: true },
      { name: 'slack.app', title: 'App-level token', set: false },
    ])
    expect(keys('jev')).toEqual([{ name: 'jev.key', title: 'TypeSafe API key', set: true }])
    expect(keys('node')).toEqual([])
    expect(JSON.stringify(wizard.rows)).not.toMatch(/xox|secret_/)
  })

  it('is ready once a model is kept, and names what is kept in the cards’ words', () => {
    const wizard = wizardOf({
      ...FRESH,
      models: ['openrouter', 'subscription'],
      subscriptions: ['claude', 'chatgpt'],
    })
    expect(wizard.ready).toBe(true)
    expect(wizard.next).toBe('github')
    expect(wizard.toDo).toBe(1)
    // Claude's subscription is the `subscription` key, signed in to or pasted: said once.
    expect(wizard.models.kept.map((one) => one.title)).toEqual([
      'Claude subscription',
      'ChatGPT subscription',
      'OpenRouter key',
    ])
    expect(wizard.rows[1]?.summary).toBe(
      'Claude subscription · ChatGPT subscription · OpenRouter key',
    )
  })

  it('locks Models where no node is known, and moves on to the next step that can be done', () => {
    const wizard = wizardOf({ ...FRESH, models: null })
    expect(wizard.models.node).toBe(false)
    expect(wizard.rows[1]?.locked).toContain('no node')
    expect(wizard.next).toBe('github')
  })

  it('needs a node linked before it is ready, and says one that stopped as failed, never as not done', () => {
    const run = 'tade node link --local /srv/tade --home /srv/node'
    const none = wizardOf({
      ...FRESH,
      models: ['anthropic'],
      node: { linked: 0, why: 'the node on this machine is not linked to this server', run },
    })
    expect(none.rows[0]).toMatchObject({
      id: 'node',
      done: false,
      failed: null,
      locked: null,
      summary: 'No node linked yet: nothing runs here',
    })
    expect(none).toMatchObject({ next: 'node', ready: false, node: { linked: 0, run } })

    const offline =
      'the node on this machine is linked but not connected to this server now, so there is no box to sign in from'
    expect(wizardOf({ ...FRESH, node: { linked: 0, why: offline, run } }).rows[0]?.failed).toBe(
      offline,
    )

    const two = wizardOf({ ...FRESH, models: ['anthropic'], node: { linked: 2, why: null, run } })
    expect(two.rows[0]).toMatchObject({ done: true, summary: '2 nodes linked', failed: null })
    expect(two).toMatchObject({ next: 'github', ready: true, working: 2 })
    // A node that stopped is something to do, whatever else is.
    expect(
      wizardOf({
        ...FRESH,
        models: ['anthropic'],
        github: { id: '1', slug: null },
        node: { linked: 0, why: offline, run },
      }).toDo,
    ).toBe(1)
  })

  it('says where the server is reached, and the one command left after a tunnel is made', () => {
    expect(wizardOf({ ...FRESH, origin: NAMED }).address).toMatchObject({
      named: true,
      host: 'next.tade.example',
      tunnel: null,
      run: null,
    })
    const addressRow = (wizard: ReturnType<typeof wizardOf>) =>
      wizard.rows.find((row) => row.id === 'address')
    const made = wizardOf({ ...FRESH, tunnel: 'tade.example.com' })
    expect(made.address.run).toBe(
      'sudo sh server-install.sh --origin https://tade.example.com --tunnel',
    )
    expect(addressRow(made)?.summary).toBe('Tunnel for tade.example.com made · one command left')
    // Once the server is at the tunnel's name, nothing is left.
    expect(
      wizardOf({ ...FRESH, origin: 'https://tade.example.com', tunnel: 'tade.example.com' }).address
        .run,
    ).toBeNull()
    // A quick tunnel's name is reachable but never kept.
    const quick = wizardOf({ ...FRESH, origin: 'https://red-fox-1.trycloudflare.com' })
    expect(quick.address).toMatchObject({ named: false, quick: true })
    expect(addressRow(quick)?.done).toBe(false)
  })

  it('locks the apps that need a public name, but never Slack, which Socket Mode hears without one', () => {
    const here = wizardOf(FRESH).apps
    expect(here.map((one) => [one.id, one.locked])).toEqual([
      ['slack', null],
      ['linear', 'Needs a name first: Address'],
      ['github', 'Needs a name first: Address'],
      ['sentry', 'Needs a name first: Address'],
      // Notion's half-hourly reconcile needs no name; Jira delivers only to one.
      ['notion', null],
      ['jira', 'Needs a name first: Address'],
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
    expect(named.find((one) => one.id === 'github')?.locked).toBe('Comes with the GitHub App')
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
    expect(wizard.rows.find((one) => one.id === 'sentry')).toMatchObject({
      done: true,
      summary: 'Issues become tasks',
    })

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

  it('offers Add to Slack only at an https address, never where Slack could not deliver', () => {
    const slack = (origin: string) =>
      wizardOf({ ...FRESH, origin }).apps.find((one) => one.id === 'slack')?.slack
    // A LAN address over plain http is reachable for the steps by hand, and no Add to Slack.
    expect(slack('http://192.168.1.20:7480')).toMatchObject({
      canAdd: false,
      urls: { events: 'http://192.168.1.20:7480/hooks/slack' },
    })
    expect(slack('http://localhost:7480')?.canAdd).toBe(false)
    expect(slack(NAMED)?.canAdd).toBe(true)
  })

  it('says a connected Slack app lacks a scope a press needs, on the card and as its row stopped, with the fix', () => {
    const connected = { hooks: { ...FRESH.hooks, slack: true }, origin: NAMED }
    const slack = (missing: readonly string[] | null) =>
      wizardOf({ ...FRESH, ...connected, slack: { bot: true, app: false, missing } })
    const lacking = slack(['channels:read', 'groups:read'])
    expect(lacking.apps.find((one) => one.id === 'slack')?.slack?.missing).toEqual({
      scopes: ['channels:read', 'groups:read'],
      said: 'This app is missing channels:read and groups:read: remake it from the manifest',
    })
    expect(lacking.rows.find((one) => one.id === 'slack')?.failed).toBe(
      'This app is missing channels:read and groups:read: remake it from the manifest',
    )
    // And the manifest it is remade from asks for both.
    const link = lacking.apps.find((one) => one.id === 'slack')?.links.manifest ?? ''
    const manifest = JSON.parse(decodeURIComponent(link.split('manifest_json=')[1] ?? '{}'))
    expect(manifest.oauth_config.scopes.bot).toEqual(
      expect.arrayContaining([
        'channels:read',
        'groups:read',
        'users:read.email',
        'reactions:write',
      ]),
    )
    // Nothing missing, or nobody could ask: nothing said, and never read as all is well by itself.
    for (const none of [[], null]) {
      const ok = slack(none)
      expect(ok.apps.find((one) => one.id === 'slack')?.slack?.missing).toBeNull()
      expect(ok.rows.find((one) => one.id === 'slack')?.failed).toBeNull()
    }
  })

  it('says where the GitHub App is installed, and stops its row where it is installed nowhere', () => {
    const github = (installed: SetupFacts['installed']) =>
      wizardOf({ ...FRESH, github: { id: '1', slug: 'tade-next' }, installed }).rows.find(
        (one) => one.id === 'github',
      )
    expect(
      github({
        on: [
          { account: 'acme', repositories: 6 },
          { account: 'amir', repositories: 'all' },
        ],
        problem: null,
      }),
    ).toMatchObject({
      done: true,
      failed: null,
      summary: 'GitHub App tade-next · acme, 6 repositories · amir, every repository',
    })
    expect(github({ on: [], problem: null })).toMatchObject({
      summary: 'GitHub App tade-next · installed nowhere yet',
      failed:
        'The GitHub App is installed on no repositories yet: install it on the ones Tade may read',
    })
    // GitHub could not be asked: nothing said of where, and never stopped for it.
    expect(github({ on: [], problem: 'GitHub did not answer' })).toMatchObject({
      summary: 'GitHub App tade-next',
      failed: null,
    })
  })

  it('hands Notion’s verification token back until its secret is kept', () => {
    const offered = { notion: 'secret_FAKEFAKEFAKEFAKEFAKEFAKE' }
    const notion = (hooks: SetupFacts['hooks']) =>
      wizardOf({ ...FRESH, origin: NAMED, hooks, offered }).apps.find((one) => one.id === 'notion')
    expect(notion(FRESH.hooks)?.offered).toBe(offered.notion)
    expect(notion({ ...FRESH.hooks, notion: true })?.offered).toBeNull()
    expect(notion(FRESH.hooks)?.url).toBe(`${NAMED}/hooks/notion`)
  })

  it('says which extras are on, each on its own row', () => {
    const wizard = wizardOf({ ...FRESH, sentry: { dsn: true, token: false }, jev: true })
    const row = (id: string) => wizard.rows.find((one) => one.id === id)
    expect(row('errors')).toMatchObject({ done: true, summary: 'Crashes go to your Sentry' })
    expect(row('jev')).toMatchObject({ done: true, summary: 'Jev reads each change · key set' })
    // An optional row is never the next thing to do.
    expect(wizardOf(FRESH).next).not.toBe('errors')
  })
})

describe('what waits on a restart', () => {
  it('is only where error reports go: every other key the desk keeps is used at once', () => {
    const atStart = { telemetry: { dsn: '' }, extensions: { jev: { key: 'old-key-0123456789' } } }
    expect(restartPending(atStart, atStart)).toEqual([])
    expect(
      restartPending(atStart, {
        telemetry: { dsn: 'https://FAKE@sentry.example/1' },
        extensions: {
          jev: { key: 'new-key-0123456789' },
          sentry: { token: 'sntrys_FAKE', client_secret: 'f'.repeat(64) },
          intake: {
            slack_token: 'xoxb-FAKE',
            slack_signing_secret: 'f'.repeat(32),
            linear_agent_client_id: 'FAKE',
            jira_site: 'https://acme.atlassian.net',
          },
          notion: { token: 'ntn_FAKEFAKEFAKEFAKEFAKEFAKE' },
        },
      }),
    ).toEqual(['Error reports'])
    // Taken back, there is nothing to restart for.
    expect(restartPending({}, { telemetry: { dsn: '' } })).toEqual([])
  })
})
