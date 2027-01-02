import { REACTION_DEFAULTS, REACTION_STATES } from '@tade/core/slack-reactions'
import { linearAgentInstallUrl, linearAgentMakeUrl } from '@tade/integrations-linear'
import { manifestLink, slackManifest } from '@tade/integrations-slack'
import type { McpSignIn } from './mcp-oauth.ts'
import type { ProjectEnvironment, SetupFacts } from './setup.ts'
import { isQuickTunnel } from './tunnel.ts'

// Server › Setup, the one board (`server-setup-simple.md` §1, decided 20 Dec
// 2026): a row per thing the server can be given, grouped Needed, Connections
// and Extras, each with a mark — works, not yet, stopped — one line of what is
// there, and the keys it holds, each said set or not set and never its value.
// **Node is first because nothing runs here until one is linked**
// (`Nodes.nowhere`): a model kept with no node runs nothing. The owner's
// passkey is made before any of it, and the mode is a line on the board,
// never a row.
//
// **A row is a fold of the home, and nothing is remembered**: each is read off
// what is there (`SetupFacts`), so a key put in a file by hand is a row done
// here too. What a row's screen needs beyond done-or-not is said with it (what
// is kept, the URLs to paste, what is locked and why), so the page decides
// nothing about the server and only draws. There is no second fold of the same
// facts: this is the one `GET /v1/setup` answers with.
//
// **What applies after a restart is a difference, never a tally**
// (`restartPending`): the config the server started with against the config
// now, so a key kept and then taken back again is nothing to restart for, and
// a restart clears the list by itself.
//
// Pure: no I/O, no clock (`test/wizard.test.ts`).

/** The board's groups, in order. */
export const BOARD_GROUPS = ['needed', 'connections', 'extras'] as const
export type BoardGroup = (typeof BOARD_GROUPS)[number]

/** The board's rows, in order. */
export const BOARD = [
  'node',
  'models',
  'github',
  'project',
  'address',
  'slack',
  'linear',
  'sentry',
  'notion',
  'jira',
  'errors',
  'jev',
] as const
/**
 * A row's id: one of the fixed rows, or `mcp:<server>` for each tool server
 * that is on and signs in through a browser (`auth: 'oauth'`), which are as
 * many as the config says and so are not in `BOARD`.
 */
export type BoardId = (typeof BOARD)[number] | `mcp:${string}`

/** The row of a tool server that signs in through a browser, by its name. */
export const mcpRowId = (server: string): BoardId => `mcp:${server}`

/** A key a row holds: whether it is set, never its value. `name` is the desk's write (`WRITES` in `setup.ts`). */
export interface BoardKey {
  name: string
  title: string
  set: boolean
}

export interface BoardRow {
  id: BoardId
  group: BoardGroup
  title: string
  /** What it is for, in a few words: its line while nothing is there. */
  blurb: string
  need: 'needed' | 'recommended' | 'optional'
  done: boolean
  /** The row's one line: what is there, or what it is for while nothing is. */
  summary: string
  /** Why it cannot be done from the desk yet, or null where it can. */
  locked: string | null
  /**
   * Why something set up has stopped working, in the server's own words
   * (the desk says them plainly, `explain`); null where nothing has.
   */
  failed: string | null
  /** The keys it holds, by the desk's own write: each said set or not set. */
  keys: BoardKey[]
  /**
   * The tool server whose browser sign-in this row is (`mcp-oauth.ts`): its
   * one press is Connect, which begins the signed-in user's own sign-in, and
   * it has no screen. Absent on every other row.
   */
  signIn?: string
}

/** The owner's passkey in words: one held to a name the server no longer serves is no way in. */
function ownerSays(facts: SetupFacts): string {
  if (facts.passkey) return 'your passkey is made'
  const at = facts.passkeysAt ?? []
  if (at.length === 0) return 'make your passkey with the setup link'
  return `your passkeys are held to ${at.join(', ')}, not ${new URL(facts.origin).hostname}: make one here with tade server owner-link, on the server`
}

/** A connection as its screen needs it: where its deliveries go, what it holds and the links it opens. */
export interface WizardApp {
  id: 'slack' | 'linear' | 'github' | 'sentry' | 'notion' | 'jira'
  title: string
  blurb: string
  done: boolean
  /** Why it cannot be set up yet, or null where it can. */
  locked: string | null
  /** Where its deliveries go; null where the server has no public name. */
  url: string | null
  /** Which of its secrets the server holds, by the desk's write (`WRITES` in `setup.ts`). */
  held: Record<string, boolean>
  /** Links the person opens in that service, by what they are for. */
  links: Record<string, string>
  /**
   * What the service delivered to the door before the server held its secret
   * (Notion's verification token), for the person to paste back; null where nothing came.
   */
  offered: string | null
  /**
   * Slack's alone: every URL its app sends to (events, button presses, the
   * slash command), each null where the server has no public name; whether a
   * press ever reached the server; and the reaction each state is marked
   * with, null where it is turned off.
   */
  slack?: {
    urls: { events: string | null; interactive: string | null; commands: string | null }
    pressed: boolean
    reactions: { state: string; name: string | null; default: string }[]
    /** This server made its own app and keeps what fixes it (`slack-making.ts`). */
    made: boolean
    /**
     * Whether Add to Slack can be pressed here: Slack delivers to an https
     * address only, so a server reached over plain http — this machine or a
     * LAN address — says so and offers the steps by hand alone.
     */
    canAdd: boolean
    /**
     * The scopes the manifest asks for that the connected app was not granted,
     * and what to do about it, said on the card before a press is refused for
     * them; null where none is missing or Slack could not be asked.
     */
    missing: { scopes: string[]; said: string } | null
  }
}

export interface Wizard {
  rows: BoardRow[]
  /** The first row to do that can be done now and is wanted: the board's one amber press; null once there is none. */
  next: BoardId | null
  /** What is left to do: a needed or recommended row not done, and every row that stopped. */
  toDo: number
  /** How many rows work. */
  working: number
  /**
   * Whether the needed rows are done. A node nobody could ask about holds
   * nothing up, and is never ticked.
   */
  ready: boolean
  /**
   * The owner's way in: a passkey held to the name the server serves now, or
   * what to do where theirs are held to another name (a server that moved).
   */
  owner: { done: boolean; says: string }
  node: {
    /** How many nodes are linked now; null where nobody could ask. */
    linked: number | null
    /** The line that links this machine's node, run on the server; null where its home is unknown. */
    run: string | null
  }
  models: {
    /** Whether the server knows of a node on this machine to keep keys and sign-ins on. */
    node: boolean
    /** Each way to a model this server can use, and what pays for it. */
    kept: Array<{ id: string; title: string; pays: string | null }>
    /** What the server's orchestrator runs on, or why nothing, where that is known (`Lending.said`). */
    orchestrator: string | null
  }
  github: { id: string; slug: string | null } | null
  address: {
    origin: string
    host: string
    /** A name that stays: neither this machine only nor a quick tunnel's. */
    named: boolean
    quick: boolean
    /** A tunnel made on the desk that the server has not moved to yet, and the line that moves it. */
    tunnel: string | null
    run: string | null
  }
  apps: WizardApp[]
  extras: { dsn: boolean; token: boolean; jev: boolean }
  /**
   * Each project and its environment: **a project is not set up until its
   * tests ran green in a build** (design §14.3), so `set` counts only the
   * ready ones, and each other one says what it waits on.
   */
  projects: { list: WizardProject[]; set: number; of: number }
}

/** A project as the wizard draws it: its environment, and what is next for it in words. */
export interface WizardProject extends ProjectEnvironment {
  set: boolean
  /** What it waits on, in a line. */
  summary: string
}

/** A project's environment in a line, as the checklist says it. Pure. */
export function projectSaid(one: ProjectEnvironment): string {
  const waiting =
    one.proposals === 1 ? 'a proposal waits for you' : `${one.proposals} proposals wait for you`
  switch (one.state) {
    case 'none':
      return 'No environment yet: its agents start in a plain box'
    case 'proposed':
      return `Not set up: ${waiting} to apply`
    case 'unbuilt':
      return 'Not set up: its environment is applied and waits to be built'
    case 'building':
      return 'Not set up: its environment is being built and its tests run'
    case 'failed':
      return `Not set up: its environment stopped at ${one.where ?? 'a step'}${one.proposals ? `, and ${waiting}` : ''}`
    case 'ready':
      return one.proposals
        ? `Set up, its tests passing; ${waiting}`
        : 'Set up: its tests pass in its environment'
  }
}

export const isLoopback = (origin: string) =>
  /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)

/** The install's line that moves the server to a tunnel made on the desk: it needs root. */
export const moveToTunnel = (name: string) =>
  `sudo sh server-install.sh --origin https://${name} --tunnel`

/** A kept model, in the words the cards use. */
const KEPT_TITLES: Record<string, string> = {
  subscription: 'Claude subscription',
  chatgpt: 'ChatGPT subscription',
  anthropic: 'Anthropic key',
  openrouter: 'OpenRouter key',
  openai: 'OpenAI key',
}

/** Where the GitHub App is installed, in a few words; null where nobody could ask. */
function installedSaid(installed: SetupFacts['installed']): string | null {
  if (!installed || installed.problem !== null) return null
  if (installed.on.length === 0) return 'installed nowhere yet'
  return installed.on
    .map((one) =>
      one.repositories === 'all'
        ? `${one.account}, every repository`
        : `${one.account}, ${one.repositories} ${one.repositories === 1 ? 'repository' : 'repositories'}`,
    )
    .join(' · ')
}

/** A connected app's missing scopes in words, with what to do; null where none are, or nobody could ask. */
function missingSaid(
  missing: readonly string[] | null | undefined,
): { scopes: string[]; said: string } | null {
  if (!missing || missing.length === 0) return null
  const names =
    missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(', ')} and ${missing.at(-1)}`
  return {
    scopes: [...missing],
    said: `This app is missing ${names}: remake it from the manifest`,
  }
}

/** What pays for each way to a model, as Models says it beside the way. */
const KEPT_PAYS: Record<string, string> = {
  subscription: 'your Claude plan',
  chatgpt: 'your ChatGPT plan',
  anthropic: 'pay per use, on the key',
  openrouter: 'pay per use, your OpenRouter credit',
  openai: 'pay per use, on the key',
}

const NEEDS_NAME = 'Needs a name first: Address'

/**
 * A node that was linked and is not working now: refused by the server, or
 * linked and not connected (`localNode`'s words). Not linked at all is a row
 * not done yet, never one that failed.
 */
const NODE_STOPPED = /refuses its sessions|linked but not connected/

/** Each key a connection's row holds, by the desk's write, in the words its screen uses. */
const KEY_TITLES: Record<string, string> = {
  'hooks.slack': 'Signing secret',
  'slack.bot': 'Bot token',
  'slack.app': 'App-level token',
  'hooks.linear': 'Webhook signing secret',
  'linear.client_id': 'Client ID',
  'linear.client_secret': 'Client secret',
  'linear.token': 'App token',
  'hooks.github': 'Webhook secret',
  'hooks.sentry': 'Client secret',
  'notion.token': 'Integration secret',
  'hooks.notion': 'Verification token',
  'hooks.jira': 'Webhook secret',
  'jira.site': 'Site',
  'jira.email': 'Account’s email',
  'jira.account': 'Account id',
  'jira.token': 'API token',
}

const keysOf = (held: Record<string, boolean>): BoardKey[] =>
  Object.entries(held).map(([name, set]) => ({ name, title: KEY_TITLES[name] ?? name, set }))

/**
 * A tool server's browser sign-in as a Connections row: Connect while the user
 * has none, connected once they have, and stopped where theirs could not be
 * read — never drawn as no sign-in over a look that could not look.
 */
function signInRow(one: McpSignIn): BoardRow {
  const blurb = one.about || 'Your agents use it as you'
  return {
    id: mcpRowId(one.name),
    group: 'connections',
    title: one.title,
    blurb,
    need: 'optional',
    done: one.signedIn === true,
    summary: one.signedIn === true ? 'Connected, as you' : blurb,
    locked: null,
    failed:
      one.signedIn === null
        ? `Your sign-in with ${one.title} could not be read: ${one.problem ?? 'no reason given'}`
        : null,
    keys: [],
    signIn: one.name,
  }
}

/**
 * The first project: done once the server has any, and stopped where the one
 * chosen for it could not be fetched. A later one that failed is said on the
 * step's screen alone, since the server has something to work on.
 */
function projectRow(project: SetupFacts['project'] | null): BoardRow {
  const blurb = 'The code your agents work on'
  const open = project?.open ?? []
  const done = open.length > 0
  return {
    id: 'project',
    group: 'connections',
    title: 'First project',
    blurb,
    need: 'recommended',
    done,
    summary: done
      ? open.length === 1
        ? `${open[0]} is open`
        : `${open.length} projects are open`
      : project?.fetching
        ? `${project.fetching} is being fetched`
        : blurb,
    // Only the owner's Tade opens one, so nothing here can until it runs.
    locked: done || project?.can ? null : 'Your Tade on this server is not running yet',
    failed: done ? null : (project?.failed ?? null),
    keys: [],
  }
}

/**
 * The board's rows and what each screen needs, from what is there. Pure.
 * `signIns` are the tool servers that sign in through a browser, as the
 * signed-in user has them (`mcpSignIns`): one Connections row each.
 */
export function wizardOf(facts: SetupFacts, signIns: readonly McpSignIn[] = []): Wizard {
  const named = !isLoopback(facts.origin) && !isQuickTunnel(facts.origin)
  const reachable = !isLoopback(facts.origin)
  const host = hostOf(facts.origin)

  // Claude's subscription is the `subscription` key, signed in to or pasted.
  const models = facts.models ?? []
  const kept = [
    ...(models.includes('subscription') || facts.subscriptions?.includes('claude')
      ? ['subscription']
      : []),
    ...(facts.subscriptions?.includes('chatgpt') ? ['chatgpt'] : []),
    ...models.filter((one) => one !== 'subscription'),
  ].map((id) => ({ id, title: KEPT_TITLES[id] ?? id, pays: KEPT_PAYS[id] ?? null }))

  const tunnel =
    facts.tunnel && facts.origin !== `https://${facts.tunnel}` ? (facts.tunnel ?? null) : null

  const node = facts.node ?? null
  const linked = node?.linked ?? null

  const apps = appsOf(facts, reachable)
  const extras = { dsn: facts.sentry.dsn, token: facts.sentry.token, jev: facts.jev }
  const app = (id: WizardApp['id']) => apps.find((one) => one.id === id) as WizardApp

  /** A connection's row, from its screen's facts: its keys, and what is there or what it is for. */
  const connection = (id: 'slack' | 'linear' | 'sentry' | 'notion' | 'jira', done: string) => {
    const one = app(id)
    return {
      id,
      group: 'connections' as const,
      title: one.title,
      blurb: one.blurb,
      need: 'optional' as const,
      done: one.done,
      summary: one.done ? done : one.locked ? one.locked : one.blurb,
      locked: one.done ? null : one.locked,
      // A connected Slack app made without a scope a press needs: stopped, in words, with the fix.
      failed: (id === 'slack' && one.done && one.slack?.missing?.said) || null,
      keys: keysOf(one.held),
    }
  }
  const github = app('github')

  const rows: BoardRow[] = [
    {
      id: 'node',
      group: 'needed',
      title: 'Node',
      blurb: 'Where your agents run',
      need: 'needed',
      done: linked !== null && linked > 0,
      summary:
        linked === null
          ? 'Cannot tell whether a node is linked'
          : linked === 0
            ? 'No node linked yet: nothing runs here'
            : linked === 1
              ? '1 node linked'
              : `${linked} nodes linked`,
      // Nothing on the desk can make it tell, so it is never offered as next.
      locked: linked === null ? 'This server can’t tell whether a node is linked' : null,
      failed: linked === 0 && node?.why && NODE_STOPPED.test(node.why) ? node.why : null,
      keys: [],
    },
    {
      id: 'models',
      group: 'needed',
      title: 'Models',
      blurb: 'How your agents think',
      need: 'needed',
      done: kept.length > 0,
      summary: kept.length > 0 ? kept.map((one) => one.title).join(' · ') : 'How your agents think',
      locked:
        facts.models === null
          ? 'This server has no node to run agents on. Install one with the server install, then come back.'
          : null,
      failed: null,
      keys: [],
    },
    {
      id: 'github',
      group: 'connections',
      title: 'GitHub',
      blurb: 'Read and push your code',
      need: 'recommended',
      done: facts.github !== null,
      summary:
        facts.github === null
          ? 'Read and push your code'
          : [
              `GitHub App ${facts.github.slug ?? facts.github.id}`,
              installedSaid(facts.installed),
              github.done ? 'webhook ✓' : reachable ? 'no webhook' : null,
            ]
              .filter((one) => one !== null)
              .join(' · '),
      locked: null,
      // Made and installed nowhere: nothing can read your code until it is.
      failed:
        facts.github !== null &&
        facts.installed?.problem === null &&
        facts.installed.on.length === 0
          ? 'The GitHub App is installed on no repositories yet: install it on the ones Tade may read'
          : null,
      keys: keysOf(github.held),
    },
    projectRow(facts.project ?? null),
    {
      id: 'address',
      group: 'connections',
      title: 'Address',
      blurb: 'A name your phone and apps can reach',
      need: 'optional',
      done: named,
      summary: tunnel
        ? `Tunnel for ${tunnel} made · one command left`
        : named
          ? host
          : isQuickTunnel(facts.origin)
            ? `${host} · changes when the tunnel restarts`
            : 'This machine only',
      locked: null,
      failed: null,
      keys: [],
    },
    connection('slack', 'Mentions and DMs come in'),
    connection('linear', 'Issues handed to Tade come in'),
    connection('sentry', 'Issues become tasks'),
    connection('notion', 'Agents read what is shared'),
    connection('jira', 'Issues assigned to Tade come in'),
    ...signIns.map(signInRow),
    {
      id: 'errors',
      group: 'extras',
      title: 'Error reports',
      blurb: 'This server’s own crashes go to your Sentry',
      need: 'optional',
      done: extras.dsn || extras.token,
      summary:
        [
          extras.dsn ? 'Crashes go to your Sentry' : null,
          extras.token ? 'agents read issues' : null,
        ]
          .filter((one) => one !== null)
          .join(' · ') || 'This server’s own crashes go to your Sentry',
      locked: null,
      failed: null,
      keys: [
        { name: 'sentry.dsn', title: 'Sentry DSN', set: extras.dsn },
        { name: 'sentry.token', title: 'Auth token', set: extras.token },
      ],
    },
    {
      id: 'jev',
      group: 'extras',
      title: 'Second opinions',
      blurb: 'Jev reads each change and flags what to look at',
      need: 'optional',
      done: extras.jev,
      summary: extras.jev
        ? 'Jev reads each change · key set'
        : 'Jev reads each change and flags what to look at',
      locked: null,
      failed: null,
      keys: [{ name: 'jev.key', title: 'TypeSafe API key', set: extras.jev }],
    },
  ]
  const wanted = (one: BoardRow) => one.need !== 'optional'
  return {
    rows,
    // The one amber press: a needed or recommended row left, never an optional one.
    next: rows.find((one) => wanted(one) && !one.done && one.locked === null)?.id ?? null,
    toDo: rows.filter(
      (one) => (wanted(one) && !one.done && one.locked === null) || one.failed !== null,
    ).length,
    working: rows.filter((one) => one.done).length,
    ready: (rows[1]?.done ?? false) && linked !== 0,
    owner: { done: facts.passkey, says: ownerSays(facts) },
    node: { linked, run: node?.run ?? null },
    models: { node: facts.models !== null, kept, orchestrator: facts.orchestrator ?? null },
    github: facts.github,
    address: {
      origin: facts.origin,
      host,
      named,
      quick: isQuickTunnel(facts.origin),
      tunnel,
      run: tunnel ? moveToTunnel(tunnel) : null,
    },
    apps,
    extras,
    projects: projectsOf(facts.environments ?? []),
  }
}

function projectsOf(environments: readonly ProjectEnvironment[]): Wizard['projects'] {
  const list = environments.map((one) => ({
    ...one,
    set: one.state === 'ready',
    summary: projectSaid(one),
  }))
  return { list, set: list.filter((one) => one.set).length, of: list.length }
}

function appsOf(facts: SetupFacts, reachable: boolean): WizardApp[] {
  const at = (source: string) => (reachable ? `${facts.origin}/hooks/${source}` : null)
  const slack = facts.slack ?? { bot: false, app: false }
  const linear = facts.linear ?? { clientId: null, clientSecret: false, token: false }
  const jira = facts.jira ?? { site: false, email: false, account: false, token: false }
  return [
    {
      id: 'slack',
      title: 'Slack',
      blurb: 'Talk to Tade in Slack',
      // Heard by its webhook or by Socket Mode, and answered with the bot's token.
      done: slack.bot && (facts.hooks.slack || slack.app),
      // Socket Mode needs no public name, so Slack is never locked.
      locked: null,
      url: at('slack'),
      held: { 'hooks.slack': facts.hooks.slack, 'slack.bot': slack.bot, 'slack.app': slack.app },
      // The app made in one step from its manifest (`slackManifest`): every URL, scope and event
      // set — over HTTP at the server's name, or over Socket Mode where it has none.
      links: {
        apps: 'https://api.slack.com/apps',
        manifest: manifestLink(
          slackManifest({
            name: 'Tade',
            handle: 'tade',
            command: '/tade',
            ...(reachable
              ? { ingress: 'webhook' as const, origin: facts.origin }
              : { ingress: 'socket' as const }),
          }),
        ),
      },
      offered: null,
      slack: {
        urls: {
          events: at('slack'),
          interactive: reachable ? `${facts.origin}/hooks/slack/interactive` : null,
          commands: reachable ? `${facts.origin}/hooks/slack/commands` : null,
        },
        pressed: slack.pressed ?? false,
        // Made by Add to Slack, with the refresh token that lets Fix my app set it again.
        made: slack.made ?? false,
        canAdd: facts.origin.startsWith('https://'),
        missing: missingSaid(slack.missing),
        reactions: REACTION_STATES.map((state) => ({
          state,
          name:
            slack.reactions && state in slack.reactions
              ? (slack.reactions[state] ?? null)
              : REACTION_DEFAULTS[state],
          default: REACTION_DEFAULTS[state],
        })),
      },
    },
    {
      id: 'linear',
      title: 'Linear',
      blurb: 'Hand an issue to Tade',
      done:
        facts.hooks.linear && ((linear.clientId !== null && linear.clientSecret) || linear.token),
      locked: reachable ? null : NEEDS_NAME,
      url: at('linear'),
      held: {
        'hooks.linear': facts.hooks.linear,
        'linear.client_id': linear.clientId !== null,
        'linear.client_secret': linear.clientSecret,
        'linear.token': linear.token,
      },
      links: reachable
        ? {
            make: linearAgentMakeUrl({ name: 'Tade', home: facts.origin }),
            ...(linear.clientId !== null
              ? {
                  install: linearAgentInstallUrl({ clientId: linear.clientId, home: facts.origin }),
                }
              : {}),
          }
        : {},
      offered: null,
    },
    {
      id: 'github',
      title: 'GitHub webhooks',
      blurb: 'React at once, not every few minutes',
      // A secret with no public name for GitHub to deliver to hears nothing.
      done: reachable && facts.hooks.github,
      // Made with the App, so its lock is the App's: a name first, then the App made after it.
      locked: !reachable
        ? NEEDS_NAME
        : facts.hooks.github
          ? null
          : facts.github === null
            ? 'Comes with the GitHub App'
            : 'Make the GitHub App again: one made before the name has no webhook',
      url: at('github'),
      held: { 'hooks.github': reachable && facts.hooks.github },
      links: {},
      offered: null,
    },
    {
      id: 'sentry',
      title: 'Sentry',
      blurb: 'Issues become tasks',
      done: facts.hooks.sentry,
      locked: reachable ? null : NEEDS_NAME,
      url: at('sentry'),
      held: { 'hooks.sentry': facts.hooks.sentry },
      links: {
        integrations: 'https://sentry.io/settings/developer-settings/new-internal/',
      },
      offered: null,
    },
    {
      id: 'notion',
      title: 'Notion',
      blurb: 'Pages your agents can read',
      // Its token is what reads Notion; the webhook only makes an edit read sooner.
      done: facts.notion ?? false,
      // The half-hourly reconcile needs no public name, so Notion is never locked.
      locked: null,
      url: at('notion'),
      held: { 'notion.token': facts.notion ?? false, 'hooks.notion': facts.hooks.notion },
      links: { integrations: 'https://www.notion.so/my-integrations' },
      offered: facts.hooks.notion ? null : (facts.offered?.notion ?? null),
    },
    {
      id: 'jira',
      title: 'Jira',
      blurb: 'Assign an issue to Tade',
      // Heard by its webhook, and answered as the account.
      done: facts.hooks.jira && jira.site && jira.email && jira.account && jira.token,
      locked: reachable ? null : NEEDS_NAME,
      url: at('jira'),
      held: {
        'hooks.jira': facts.hooks.jira,
        'jira.site': jira.site,
        'jira.email': jira.email,
        'jira.account': jira.account,
        'jira.token': jira.token,
      },
      links: { tokens: 'https://id.atlassian.com/manage-profile/security/api-tokens' },
      offered: null,
    },
  ]
}

/** The name an origin is served at: the server's origin is a URL by the time it serves. */
const hostOf = (origin: string): string => new URL(origin).host

/**
 * The config paths the server reads only as it starts, by what a person calls
 * them: the one left is where its own error reports go, which the reporter is
 * made with (`server-setup-simple.md` §3). Every other key the desk keeps is
 * used without one:
 *
 * - a webhook's secret is read at every delivery (`HookDoor`, the owner's
 *   Tade's doorbell, which takes the config as Setup writes it);
 * - an extension's key is asked of the config at every call (`ctx.secret`);
 * - Slack, Linear and Jira are made again in place (`integrations-live.ts`).
 *
 * `test/wizard.test.ts` holds each of those to applying without a restart.
 */
export const APPLIES_ON_RESTART: ReadonlyArray<{ title: string; paths: readonly string[] }> = [
  { title: 'Error reports', paths: ['telemetry.dsn'] },
]

/** What changed between the config the server started with and the config now, that only a restart applies. Pure. */
export function restartPending(atStart: unknown, now: unknown): string[] {
  return APPLIES_ON_RESTART.filter((one) =>
    one.paths.some((path) => textAt(atStart, path) !== textAt(now, path)),
  ).map((one) => one.title)
}

/** The value at a dotted path of a parsed config, as text; empty where there is none. */
function textAt(config: unknown, path: string): string {
  let at: unknown = config
  for (const part of path.split('.')) {
    if (at === null || typeof at !== 'object') return ''
    at = (at as Record<string, unknown>)[part]
  }
  return at === undefined || at === null ? '' : String(at).trim()
}
