import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { userInfo } from 'node:os'
import { isAbsolute, join } from 'node:path'
import {
  appsKept,
  findSecret,
  GITHUB_APP,
  GITHUB_APP_IN,
  HOOK_SECRETS,
  HOOK_SOURCES,
  type HookSource,
  type KeptApp,
  loadConfig,
  writeSetting,
} from '@tade/core'
import type { Proposal } from '@tade/core/blueprint-store'
import type { EventInput } from '@tade/core/event-input'
import { expandHome } from '@tade/core/home'
import { JIRA_ACCOUNT } from '@tade/core/jira-account'
import { LINEAR_AGENT } from '@tade/core/linear-agent'
import { NOTION_CONNECTION } from '@tade/core/notion-connection'
import { isInside } from '@tade/core/paths'
import { REACTION_STATES, reactionKey, slackReactions } from '@tade/core/slack-reactions'
import { SLACK_TOKENS } from '@tade/core/slack-tokens'
import type { Forge } from '@tade/forges-core'
import { SlackApi } from '@tade/integrations-slack'
import { BOT_SCOPES } from '@tade/integrations-slack/manifest'
import { SIGN_IN_ACCOUNTS } from '@tade/protocol/node'
import { bodyOf, send } from '@tade/protocol/serve'
import { changeOf, heldIn } from '@tade/workbench/config-changes'
import { canonicalText, type Environments } from './environments.ts'
import { type AppMade, GithubMakings } from './github-making.ts'
import { connectJira, JiraRefused } from './jira-connecting.ts'
import { type Checked, type CheckOptions, checkLinear, checkNotion } from './live-check.ts'
import { connectMcpSignIn, mcpSignIns } from './mcp-oauth.ts'
import { giveModelDefaults } from './model-defaults.ts'
import { keysPath, keyVariable, readNodeKeys, writeNodeKey } from './node-keys.ts'
import { OpenRouterMakings, OpenRouterRefused } from './openrouter-making.ts'
import { type OpenProject, ProjectFetches, ProjectRefused } from './project-fetch.ts'
import { restartSelf } from './restart.ts'
import { makeSentryIntegration, SentryRefused } from './sentry-making.ts'
import type { SignIns } from './sign-in.ts'
import { SlackMakingRefused, SlackMakings } from './slack-making.ts'
import { keepTunnel, makeTunnel, readTunnel, TunnelRefused } from './tunnel.ts'
import { type Run, TunnelLogin } from './tunnel-login.ts'
import { type Restart, restartHow, SERVER_UNIT_NAME, unitHere } from './unit.ts'
import { isLoopback, moveToTunnel, restartPending, wizardOf } from './wizard.ts'

export { moveToTunnel }

// Setup (design §10.2, and the webhooks of §8.6): what is left to set up on a
// server once it is installed, drawn as the one board on the desk
// (`wizard.ts`), each row done from there.
//
// **A row is a fold over the home, never a flag kept**: the owner's passkey
// is in `users/<owner>/passkeys.jsonl`, the mode in `server.json`, the
// address is the origin the server serves, the GitHub App, the Sentry and Jev
// keys are in `config.yaml`, and the model keys in the local node's
// `keys.env` — so `facts` reads what is there, and a row done by hand
// in a file is done here too. Every row may be left for later, and the desk
// shows what is unfinished.
//
// **Everything here is the owner's or an admin's**: a signed-in desk session —
// a passkey login, which lasts `passkey_hours` — and their role, asked at every
// write; no step asks for the passkey again (the two doors). A key is written through the
// one write path (`writeSetting`), checked by loading the config again — put
// back where it would not load — and written down as `config_changed` with
// only whether it is set, never its value. A model key is tried once against
// its provider before it is kept (§10.2 step 5: "one test call per route").
//
// **The address is split where root is** (`tunnel.ts`): the desk makes a
// named Cloudflare tunnel with the owner's token, which never belongs on a
// command line, and keeps the token cloudflared runs it with; putting
// cloudflared in place and moving the server to its name is the install's
// (`--tunnel`, or `--caddy` for a name Caddy serves), and the step says that
// command. A quick tunnel's name is never done: it changes when cloudflared
// starts again.
//
// **A subscription is signed in to inside a box on this machine's node**
// (`sign-in.ts`): the vendor's own program, unmodified, prints a link the
// owner opens on their device, and the code that page gives is typed back
// into it; the node keeps the token, which never reaches the server or the
// desk — or, for a device sign-in (`codex login --device-auth`), prints a
// code the owner enters on that page and writes its sign-in once they have,
// which the node keeps. Which account is chosen on the desk (`SIGN_INS`): the
// ones the node's agents can run on, named for the account, Claude or ChatGPT.
// A token made with `claude setup-token` elsewhere may still be pasted,
// and is never tried from here: a subscription is only ever used through its
// vendor's own program.
//
// **A webhook is the person's to make, in the service that sends it**, so the
// step says exactly what to make there — the URL, what to tick — and keeps
// every source's secret in one write. GitHub's is made with the App (step 4),
// so it is said rather than asked. Where the server has no public name no
// service can reach it, and the step says the watches look on their own
// clocks instead: polling is the fallback, never switched off by a webhook.

/** The groups a desk write belongs to: each posts to `/v1/setup/<group>` (`WRITES`). */
type WriteGroup = 'sentry' | 'jev' | 'hooks'

/** The model routes a key may be kept for, and how one is tried. */
export const MODEL_ROUTES = {
  anthropic: {
    title: 'Anthropic API key',
    shape: /^sk-ant-api\d\d-[A-Za-z0-9_-]{20,}$/,
    tried: { url: 'https://api.anthropic.com/v1/models', header: 'x-api-key' },
  },
  openrouter: {
    title: 'OpenRouter key',
    shape: /^sk-or-v1-[A-Za-z0-9]{20,}$/,
    tried: { url: 'https://openrouter.ai/api/v1/key', header: 'authorization' },
  },
  // Codex's key route (`@tade/egress`'s `openai`, credential `openai`). OpenAI's
  // keys are `sk-proj-…`, `sk-svcacct-…` or an older bare `sk-…`, so the
  // shape refuses the two other vendors' `sk-` prefixes rather than keep one here.
  openai: {
    title: 'OpenAI API key',
    shape: /^sk-(?!ant-|or-)[A-Za-z0-9_-]{20,}$/,
    tried: { url: 'https://api.openai.com/v1/models', header: 'authorization' },
  },
  subscription: {
    title: 'Claude subscription token (claude setup-token, on your own machine)',
    shape: /^sk-ant-oat\d\d-[A-Za-z0-9_-]{20,}$/,
    tried: null,
  },
} as const
export type ModelRoute = keyof typeof MODEL_ROUTES

/**
 * The subscriptions the desk signs the owner in to, by the account's name —
 * exactly those a boxed agent can run on (`SIGN_IN_ACCOUNTS`, which a node
 * test holds to its harnesses' `signIns`) — and the name the node keeps each
 * under: Claude's is the `subscription` a pasted token is kept as too.
 */
export const SIGN_INS = SIGN_IN_ACCOUNTS
export type SignInAccount = keyof typeof SIGN_INS

/** Each account as an older server's desk named it, by the harness that signed in to it then. */
const SIGN_INS_WAS: Readonly<Record<string, SignInAccount>> = {
  'claude-code': 'claude',
  codex: 'chatgpt',
}

/** What the wizard reads off the home. */
export interface SetupFacts {
  /** Whether the owner has a passkey held to the name the server serves now. */
  passkey: boolean
  /** The names the owner's passkeys are held to, where a line says. */
  passkeysAt?: readonly string[]
  mode: 'personal' | 'team'
  origin: string
  github: { id: string; slug: string | null } | null
  /**
   * Where the GitHub App is installed, as GitHub says it: each account and
   * which of its repositories (`all` or how many); `problem` where GitHub
   * could not be asked. Absent where nobody asked, null where there is no App.
   */
  installed?: {
    on: ReadonlyArray<{ account: string; repositories: 'all' | number }>
    problem: string | null
  } | null
  /** The routes a key is kept for on this machine's node; null where the server knows of no node here. */
  models: ModelRoute[] | null
  /** The owner's subscriptions the node keeps, by account (`SIGN_INS`). */
  subscriptions?: readonly SignInAccount[]
  sentry: { dsn: boolean; token: boolean }
  jev: boolean
  /** Which sources hold a secret their deliveries are checked against: written, or its variable. */
  hooks: Readonly<Record<HookSource, boolean>>
  /**
   * Which of the Slack app's tokens the server holds, written or its variable
   * (`SLACK_TOKENS`); whether a button press ever came through its
   * Interactivity URL (`pressed`, a `hook_rung` of `block_actions`); and the
   * reaction each state is marked with (`SLACK_REACTION_SETTINGS`, null off).
   */
  slack?: Readonly<{
    bot: boolean
    app: boolean
    pressed?: boolean
    reactions?: Readonly<Record<string, string | null>>
    /** Whether this server made its own app (Add to Slack) and keeps the refresh token that fixes it. */
    made?: boolean
    /**
     * The scopes the manifest asks for that the bot token was not granted
     * (an app made before they were added); null where Slack could not be
     * asked, which is not the same as none missing.
     */
    missing?: readonly string[] | null
  }>
  /**
   * Which of the Linear agent app's credentials the server holds, written or
   * its variable (`LINEAR_AGENT`): its client ID itself, which is a name and
   * makes the link that installs it.
   */
  linear?: Readonly<LinearHeld>
  /** Whether the server holds the Notion internal connection's token, written or its variable (`NOTION_CONNECTION`). */
  notion?: boolean
  /** Which of the Jira account's four the server holds, written or its variable (`JIRA_ACCOUNT`). */
  jira?: Readonly<JiraHeld>
  /**
   * What a source delivered to the door before it held a secret (Notion's
   * verification token), to be shown in its guide; none where nothing came.
   */
  offered?: Readonly<Partial<Record<HookSource, string>>>
  /** The name a named Cloudflare tunnel was made for on the desk; none where none was. */
  tunnel?: string | null
  /**
   * What the server's orchestrator runs on, or why it has nothing to run on,
   * in words (`Lending.said`); none before it was ever started.
   */
  orchestrator?: string | null
  /**
   * Each project's environment as the server has it (`Environments.stateOf`):
   * a project is set up only once its tests ran green in a build (design §14.3).
   */
  environments?: readonly ProjectEnvironment[]
  /**
   * The projects there are, by name; the repository on its way and why the last
   * one failed, where either is so; and whether the owner's Tade is running to
   * open one (`can`). None where nobody asked.
   */
  project?: Readonly<{
    open: readonly string[]
    fetching: string | null
    failed: string | null
    can: boolean
  }>
  /** Whether a node is linked to run agents on, and why not; none where nobody asked (`NodeFacts`). */
  node?: NodeFacts
}

/** One project's environment, as Setup says it. */
export interface ProjectEnvironment {
  project: string
  state: 'none' | 'proposed' | 'unbuilt' | 'building' | 'failed' | 'ready'
  /** Where its last build stopped, where it failed. */
  where?: string
  /** Proposals waiting for a person. */
  proposals: number
}

/**
 * The nodes the server runs agents on, as Setup's first step reads them:
 * nothing runs here until one is linked (`Nodes.nowhere`).
 */
export interface NodeFacts {
  /** How many nodes are linked now. */
  linked: number
  /** Why this machine's node is not connected, in the server's words (`localNode`); null while one is linked. */
  why: string | null
  /** The line that links this machine's node, where the server knows its home; null where it does not. */
  run: string | null
}

/** The line that links the node in `nodeHome` to the server in `home`, run on the server. */
export const linkNodeLine = (home: string, nodeHome: string) =>
  `tade node link --local ${home} --home ${nodeHome}`

/** What the server holds of its Linear agent app. */
export interface LinearHeld {
  clientId: string | null
  clientSecret: boolean
  token: boolean
}

/** What the server holds of the Jira account it comments as. */
export type JiraHeld = Record<keyof typeof JIRA_ACCOUNT, boolean>

/** What a write from the desk may set, per step: a config path or a node key, and its shape. */
const WRITES = {
  'sentry.dsn': {
    step: 'sentry',
    config: 'telemetry.dsn',
    shape: /^https:\/\/[^\s@]+@[^\s/]+\/\d+$/,
    secret: false,
  },
  'sentry.token': {
    step: 'sentry',
    config: 'extensions.sentry.token',
    shape: /^\S{20,}$/,
    secret: true,
  },
  'sentry.org': {
    step: 'sentry',
    config: 'extensions.sentry.org',
    shape: /^[a-z0-9][a-z0-9_-]{0,63}$/,
    secret: false,
  },
  'jev.key': { step: 'jev', config: 'extensions.jev.key', shape: /^\S{16,}$/, secret: true },
  'hooks.sentry': {
    step: 'hooks',
    config: `extensions.sentry.${HOOK_SECRETS.sentry.key}`,
    shape: /^[0-9a-f]{32,128}$/,
    secret: true,
  },
  'hooks.slack': {
    step: 'hooks',
    config: `extensions.intake.${HOOK_SECRETS.slack.key}`,
    shape: /^[0-9a-f]{16,128}$/,
    secret: true,
  },
  'hooks.linear': {
    step: 'hooks',
    config: `extensions.intake.${HOOK_SECRETS.linear.key}`,
    shape: /^\S{16,256}$/,
    secret: true,
  },
  // The reaction for each state a request is marked with (`SLACK_REACTION_SETTINGS`):
  // a name with or without colons, a custom one too; `none` turns it off.
  ...(Object.fromEntries(
    REACTION_STATES.map((state) => [
      `slack.reactions.${state}`,
      {
        step: 'hooks',
        config: `extensions.intake.${reactionKey(state)}`,
        shape: /^(:?[A-Za-z0-9_+'-]{1,99}(::skin-tone-[2-6])?:?|none)$/,
        secret: false,
      },
    ]),
  ) as Record<
    `slack.reactions.${(typeof REACTION_STATES)[number]}`,
    { step: 'hooks'; config: string; shape: RegExp; secret: false }
  >),
  // What the server's Slack speaks and listens with (`integration-keys.ts`),
  // kept beside the signing secret its deliveries are checked with.
  'slack.bot': {
    step: 'hooks',
    config: `extensions.intake.${SLACK_TOKENS.bot.key}`,
    shape: /^xoxb-[A-Za-z0-9-]{10,256}$/,
    secret: true,
  },
  'slack.app': {
    step: 'hooks',
    config: `extensions.intake.${SLACK_TOKENS.app.key}`,
    shape: /^xapp-[A-Za-z0-9-]{10,256}$/,
    secret: true,
  },
  'hooks.notion': {
    step: 'hooks',
    config: `extensions.notion.${HOOK_SECRETS.notion.key}`,
    shape: /^secret_[A-Za-z0-9]{20,200}$/,
    secret: true,
  },
  // What the knowledge layer reads Notion with (`NOTION_CONNECTION`), kept
  // beside the token its webhook deliveries are checked with.
  'notion.token': {
    step: 'hooks',
    config: `extensions.${NOTION_CONNECTION.extension}.${NOTION_CONNECTION.key}`,
    shape: /^(ntn_|secret_)[A-Za-z0-9]{20,200}$/,
    secret: true,
  },
  // What the server's Linear agent answers with (`integration-keys.ts`), kept
  // beside the signing secret its deliveries are checked with.
  'linear.client_id': {
    step: 'hooks',
    config: `extensions.intake.${LINEAR_AGENT.clientId.key}`,
    shape: /^[A-Za-z0-9]{16,128}$/,
    secret: false,
  },
  'linear.client_secret': {
    step: 'hooks',
    config: `extensions.intake.${LINEAR_AGENT.clientSecret.key}`,
    shape: /^\S{16,256}$/,
    secret: true,
  },
  // An app's OAuth token, never a personal API key (`lin_api_…`), which Linear takes without `Bearer`.
  'linear.token': {
    step: 'hooks',
    config: `extensions.intake.${LINEAR_AGENT.token.key}`,
    shape: /^lin_oauth_[A-Za-z0-9]{16,256}$/,
    secret: true,
  },
  // The Jira account the server comments as (`JIRA_ACCOUNT`), kept beside the
  // secret its webhook's deliveries are checked with.
  'hooks.jira': {
    step: 'hooks',
    config: `extensions.intake.${HOOK_SECRETS.jira.key}`,
    shape: /^\S{8,256}$/,
    secret: true,
  },
  'jira.site': {
    step: 'hooks',
    config: `extensions.intake.${JIRA_ACCOUNT.site.key}`,
    shape: /^https:\/\/[a-z0-9][a-z0-9.-]{0,251}[a-z0-9]\/?$/,
    secret: false,
  },
  'jira.email': {
    step: 'hooks',
    config: `extensions.intake.${JIRA_ACCOUNT.email.key}`,
    shape: /^[^\s@]{1,128}@[^\s@]{1,253}$/,
    secret: false,
  },
  'jira.account': {
    step: 'hooks',
    config: `extensions.intake.${JIRA_ACCOUNT.account.key}`,
    shape: /^[A-Za-z0-9:_-]{6,128}$/,
    secret: false,
  },
  'jira.token': {
    step: 'hooks',
    config: `extensions.intake.${JIRA_ACCOUNT.token.key}`,
    shape: /^\S{16,512}$/,
    secret: true,
  },
} as const satisfies Record<
  string,
  { step: WriteGroup; config: string; shape: RegExp; secret: boolean }
>
type ConfigWrite = keyof typeof WRITES

export interface SetupOptions {
  home: string
  origin: () => string
  /** This machine's node's home, where the server knows one: its keys go there. */
  nodeHome: string | null
  /**
   * The GitHub forge that makes apps, handed the App kept now (`appsKept`) so
   * it can read where that App is installed; none and the row says so.
   */
  forge?: (apps: readonly KeptApp[]) => Forge | null
  fetch?: typeof fetch
  clock?: () => number
  /** Written down, as the server's own lines. */
  append: (input: EventInput) => Promise<unknown>
  /** The owner's signed-in session, or null. */
  signedIn: (req: IncomingMessage) => string | null
  /** Whether the owner has a passkey held to the name the server serves now. */
  passkey: () => boolean
  /** The names the owner's passkeys are held to, where a line says. */
  passkeysAt?: () => readonly string[]
  mode: () => 'personal' | 'team'
  /**
   * What the signed-in user is on this server (`people.yaml`), or null for
   * somebody who is not using it now. Where none is given, whoever is signed
   * in is the owner, as on a personal server. An owner or an admin sets the
   * server up; a member keeps only their own key and seat (design §7.1, §7.3);
   * a viewer nothing.
   */
  roleOf?: (user: string) => 'owner' | 'admin' | 'member' | 'viewer' | null
  /**
   * Link a person on the server to their account on a platform (`Team.link`):
   * whoever pressed Add to Slack, to whoever Slack says allowed it. None and
   * nobody is linked by it, and the first message there asks the owner instead.
   */
  link?: (user: string, identity: string, actor: string) => Promise<unknown>
  /** Slack's Web API, where a test hands the fake's (`slack-making.ts`). */
  slackApi?: string
  /** OpenRouter's address, where a test hands a fake's (`openrouter-making.ts`). */
  openrouterUrl?: string
  /** Where the live checks ask Linear and Notion, where a test points them at fakes (`live-check.ts`). */
  checks?: Omit<CheckOptions, 'fetch'>
  /** Sentry's address, where a test hands a fake's or the server uses a self-hosted Sentry (`sentry-making.ts`). */
  sentryUrl?: string
  /** What runs cloudflared for the Cloudflare sign-in, where a test hands its own (`tunnel-login.ts`). */
  cloudflared?: Run
  /** What signs the owner in to a subscription inside a box on this machine's node; none and the step says so. */
  signIns?: SignIns | null
  /** What the server's orchestrator runs on, or why nothing (`Lending.said`); unsaid unless given. */
  orchestrator?: () => string | null
  /**
   * How many nodes are linked now, and why this machine's is not where none
   * is (`localNode`); the node step cannot tell unless given.
   */
  nodes?: () => Promise<{ linked: number; why: string | null }>
  /** Where a tunnel delivers to: the server's own listener, `http://127.0.0.1:7480`. */
  serves?: string
  /** How the owner starts the server again for a kept key to be read; read off this process unless given. */
  restart?: Restart
  /**
   * What starts this server again from the desk (`restart.ts`), or null where
   * nothing here would; asked of this process's own unit unless given.
   */
  restartSelf?: () => Promise<(() => Promise<void>) | null>
  /**
   * A secret a source delivered to the door before it held one (Notion's
   * verification token, `HookDoor`'s `offered`), shown in that source's guide
   * to the signed-in owner alone; null where none came, or it is stale.
   */
  offered?: (source: HookSource) => string | null
  /**
   * Whether a press on one of Slack's buttons ever came through the door
   * (its Interactivity URL): the Slack card says so, or says it never has.
   */
  slackPressed?: () => Promise<boolean>
  /** The projects' environments: their states, their proposals, and the owner's Apply. None and nothing is said of them. */
  environments?: Pick<Environments, 'stateOf' | 'proposals' | 'apply' | 'dismiss'>
  /** The projects the owner's Tade has, by name; none while it is not running. */
  projects?: () => readonly string[]
  /**
   * An agent put to work out a project's environment and propose it, by the
   * owner's own Tade: the task it started. Thrown, in words, where none can be.
   */
  setupAgent?: (project: string) => Promise<string>
  /** What opens a project on this server, by the owner's own Tade; null while it is not running. */
  projectOpener?: () => OpenProject | null
}

/** How this process is started again: the unit it runs in, as the user it runs as. */
function restartHere(): Restart {
  const unit = unitHere(() => readFileSync('/proc/self/cgroup', 'utf8'))
  // Asked only under the install's unit, whose user the install made, so it has a name to read.
  return restartHow(unit, unit === SERVER_UNIT_NAME ? userInfo().username : '')
}

/** How long after the last change a quiet restart waits, so a row kept field by field is one restart. */
const RESTART_SETTLE_MS = 3_000

export class Setup {
  private readonly opts: SetupOptions
  private readonly clock: () => number
  private readonly doFetch: typeof fetch
  /** The GitHub Apps being made, kept in the home so a reload, a repeat or a restart loses none. */
  private readonly makings: GithubMakings
  /** Signing in to Cloudflare with `cloudflared tunnel login`, for a tunnel with nothing pasted. */
  private readonly tunnelLogin: TunnelLogin
  /** Tade's own Slack apps being made, kept in the home as GitHub's are. */
  private readonly slack: SlackMakings
  /** OpenRouter keys being made by its OAuth (PKCE), kept the same way. */
  private readonly openrouter: OpenRouterMakings
  /** Repositories fetched from GitHub and opened as projects (`project-fetch.ts`). */
  private readonly fetches: ProjectFetches
  private readonly restart: Restart
  /** The config as the server started with it: what differs now waits on a restart (`restartPending`). */
  private readonly atStart: unknown
  private selfRestart: Promise<(() => Promise<void>) | null> | null = null
  /** What Slack last said the bot token was granted, kept a minute (`slackMissing`). */
  private scopesAsked: { bot: string; at: number; missing: readonly string[] | null } | null = null
  /** Whose press a Slack write is, while it runs: what `config_changed` names. */
  private slackUser: string | null = null
  /** Whose press an OpenRouter connection is, while it finishes. */
  private openrouterUser: string | null = null
  /** The quiet restart a kept error-report address waits on, until the last change settles. */
  private restartSoon: ReturnType<typeof setTimeout> | null = null
  /**
   * Which start of the server this is, new every time it starts: the desk
   * knows a restart it asked for happened by seeing another (`restartSeen`,
   * `setup-flow.js`), never by the answer of a process the restart stops.
   */
  private readonly boot = randomBytes(9).toString('base64url')

  constructor(opts: SetupOptions) {
    this.opts = opts
    this.restart = opts.restart ?? restartHere()
    this.atStart = heldIn(join(opts.home, 'config.yaml'))
    this.clock = opts.clock ?? Date.now
    this.doFetch = opts.fetch ?? globalThis.fetch.bind(globalThis)
    this.makings = new GithubMakings(opts.home, this.clock)
    this.tunnelLogin = new TunnelLogin({
      home: opts.home,
      ...(opts.cloudflared ? { run: opts.cloudflared } : {}),
    })
    this.openrouter = new OpenRouterMakings({
      home: opts.home,
      origin: () => this.opts.origin(),
      clock: this.clock,
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
      ...(opts.openrouterUrl ? { url: opts.openrouterUrl } : {}),
      keep: (key) => this.keepModelKey('openrouter', key, this.openrouterUser ?? 'desk'),
    })
    this.fetches = new ProjectFetches({
      home: opts.home,
      forge: () => this.forgeNow(),
      projects: async () => {
        const loaded = await loadConfig(this.configPath)
        // Read as none, a name in use would be taken as free.
        if (!loaded.ok) throw new Error('the server’s config could not be read')
        return loaded.config.projects
      },
      opener: () => this.opts.projectOpener?.() ?? null,
      clock: this.clock,
    })
    this.slack = new SlackMakings({
      home: opts.home,
      origin: () => this.opts.origin(),
      clock: this.clock,
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
      ...(opts.slackApi ? { api: opts.slackApi } : {}),
      // Kept through the one write path, by whoever's session pressed it (`slackUser`).
      keeping: {
        keep: (path, value) => this.keep(path, value, true, this.slackUser ?? 'desk'),
        link: async (user, identity) => this.opts.link?.(user, identity, user),
      },
    })
  }

  private get configPath(): string {
    return join(this.opts.home, 'config.yaml')
  }

  /** What starts this server again from the desk, asked once: null where nothing here would. */
  private restarter(): Promise<(() => Promise<void>) | null> {
    this.selfRestart ??=
      this.opts.restartSelf?.() ??
      restartSelf(
        unitHere(() => readFileSync('/proc/self/cgroup', 'utf8')),
        SERVER_UNIT_NAME,
      )
    return this.selfRestart
  }

  /** What is there now. */
  async facts(): Promise<SetupFacts> {
    const loaded = await loadConfig(this.configPath)
    const extensions = loaded.ok ? loaded.config.extensions : {}
    const app = extensions[GITHUB_APP_IN] ?? {}
    const sentry = extensions.sentry ?? {}
    const jev = extensions.jev ?? {}
    // Read as the door reads them (`secretOf`): the variable winning, then the config.
    const held = (source: HookSource) =>
      findSecret({
        settings: extensions[HOOK_SECRETS[source].extension],
        key: HOOK_SECRETS[source].key,
        env: process.env,
        variables: [HOOK_SECRETS[source].env],
      }) !== null
    const token = (one: (typeof SLACK_TOKENS)[keyof typeof SLACK_TOKENS]) =>
      findSecret({
        settings: extensions.intake,
        key: one.key,
        env: process.env,
        variables: one.env,
      }) !== null
    const set = (value: unknown) => typeof value === 'string' && value.trim() !== ''
    // An intake key's value, the variable winning: Linear's agent app and Jira's account.
    const intake = (one: { key: string; env: readonly string[] }) =>
      findSecret({
        settings: extensions.intake,
        key: one.key,
        env: process.env,
        variables: one.env,
      })?.value.trim() || null
    const nodeKeys = this.opts.nodeHome === null ? null : readNodeKeys(keysPath(this.opts.nodeHome))
    const fetches = await this.fetches.now()
    const last = fetches[0]
    return {
      project: {
        open: loaded.ok ? Object.keys(loaded.config.projects) : [],
        fetching: fetches.find((one) => one.state === 'fetching')?.repo ?? null,
        failed:
          last?.state === 'failed'
            ? `${last.repo} could not be fetched. ${last.why ?? ''}`.trim()
            : null,
        can: (this.opts.projectOpener?.() ?? null) !== null,
      },
      passkey: this.opts.passkey(),
      passkeysAt: this.opts.passkeysAt?.() ?? [],
      mode: this.opts.mode(),
      origin: this.opts.origin(),
      github:
        set(app[GITHUB_APP.id.key]) && set(app[GITHUB_APP.key.key])
          ? {
              id: String(app[GITHUB_APP.id.key]),
              slug: set(app[GITHUB_APP.slug.key]) ? String(app[GITHUB_APP.slug.key]) : null,
            }
          : null,
      ...(set(app[GITHUB_APP.id.key]) && set(app[GITHUB_APP.key.key])
        ? { installed: await this.installedNow() }
        : {}),
      models:
        nodeKeys === null
          ? null
          : (Object.keys(MODEL_ROUTES) as ModelRoute[]).filter((route) =>
              nodeKeys.has(keyVariable(route)),
            ),
      subscriptions:
        nodeKeys === null
          ? []
          : (Object.keys(SIGN_INS) as SignInAccount[]).filter((one) =>
              nodeKeys.has(keyVariable(SIGN_INS[one].kept)),
            ),
      sentry: {
        dsn: loaded.ok && loaded.config.telemetry.dsn.trim() !== '',
        token: set(sentry.token),
      },
      jev: set(jev.key),
      hooks: Object.fromEntries(HOOK_SOURCES.map((source) => [source, held(source)])) as Record<
        HookSource,
        boolean
      >,
      slack: {
        bot: token(SLACK_TOKENS.bot),
        app: token(SLACK_TOKENS.app),
        pressed: (await this.opts.slackPressed?.()) ?? false,
        reactions: slackReactions(extensions.intake ?? {}).reactions,
        made: token(SLACK_TOKENS.refresh) && intake(SLACK_TOKENS.appId) !== null,
        missing: await this.slackMissing(
          findSecret({
            settings: extensions.intake,
            key: SLACK_TOKENS.bot.key,
            env: process.env,
            variables: SLACK_TOKENS.bot.env,
          })?.value ?? null,
        ),
      },
      linear: {
        clientId: intake(LINEAR_AGENT.clientId),
        clientSecret: intake(LINEAR_AGENT.clientSecret) !== null,
        token: intake(LINEAR_AGENT.token) !== null,
      },
      jira: {
        site: intake(JIRA_ACCOUNT.site) !== null,
        email: intake(JIRA_ACCOUNT.email) !== null,
        account: intake(JIRA_ACCOUNT.account) !== null,
        token: intake(JIRA_ACCOUNT.token) !== null,
      },
      notion:
        findSecret({
          settings: extensions[NOTION_CONNECTION.extension],
          key: NOTION_CONNECTION.key,
          env: process.env,
          variables: [...NOTION_CONNECTION.env],
        }) !== null,
      offered: Object.fromEntries(
        HOOK_SOURCES.flatMap((source) => {
          const token = this.opts.offered?.(source) ?? null
          return token === null ? [] : [[source, token]]
        }),
      ),
      tunnel: readTunnel(this.opts.home)?.name ?? null,
      orchestrator: this.opts.orchestrator?.() ?? null,
      environments: await this.environmentsNow(),
      ...(this.opts.nodes
        ? {
            node: {
              ...(await this.opts.nodes()),
              run:
                this.opts.nodeHome === null
                  ? null
                  : linkNodeLine(this.opts.home, this.opts.nodeHome),
            },
          }
        : {}),
    }
  }

  /** Each project's environment as Setup says it; a project that cannot be looked at says it failed, and why. */
  private async environmentsNow(): Promise<ProjectEnvironment[]> {
    const environments = this.opts.environments
    if (!environments) return []
    const out: ProjectEnvironment[] = []
    for (const project of this.opts.projects?.() ?? []) {
      try {
        const now = await environments.stateOf(project)
        out.push({
          project,
          state: now.state,
          proposals: 'proposals' in now ? now.proposals : 0,
          ...(now.state === 'failed' ? { where: now.where } : {}),
        })
      } catch (cause) {
        out.push({
          project,
          state: 'failed',
          where: `looking at it (${cause instanceof Error ? cause.message : String(cause)})`,
          proposals: 0,
        })
      }
    }
    return out
  }

  /** Each project's open proposals, with the applied blueprint each is drawn against and the `was` its Apply sends. */
  private async proposalsNow(): Promise<
    Array<{ project: string; applied: string | null; was: string; open: Proposal[] }>
  > {
    const environments = this.opts.environments
    if (!environments) return []
    const out = []
    for (const project of this.opts.projects?.() ?? []) {
      const { applied, was, open } = await environments.proposals(project)
      // Written the same way on both sides, so a card's diff is what changed and not how it was spelled.
      if (open.length > 0)
        out.push({
          project,
          applied: canonicalText(applied),
          was,
          open: open.map((one) => ({ ...one, text: canonicalText(one.text) ?? one.text })),
        })
    }
    return out
  }

  /** Whether a user may set the server up — its wizard, and a blueprint's Apply or Dismiss: the owner's or an admin's, as the POST below decides it. */
  private mayApply(user: string): boolean {
    const role = this.opts.roleOf ? this.opts.roleOf(user) : 'owner'
    return role === 'owner' || role === 'admin'
  }

  /** The wizard's routes. True where it answered. */
  async route(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    const path = url.pathname
    if (!path.startsWith('/v1/setup')) return false
    const user = this.opts.signedIn(req)
    if (user === null) return deny(res, 401, 'not signed in')
    const method = req.method ?? 'GET'
    if (method === 'GET' && path === '/v1/setup') {
      const facts = await this.facts()
      const forge = await this.forgeNow()
      send(res, 200, {
        // The guided Setup the desk walks (`wizard.ts`), and what waits on a restart: only to a
        // role that sets the server up, so a member's Inbox never offers a Setup that is not theirs.
        // Its Connections hold a row for each tool server that signs in through a
        // browser, as this user has it: a sign-in is theirs alone (`mcp-oauth.ts`).
        wizard: this.mayApply(user)
          ? wizardOf(
              facts,
              await mcpSignIns({ home: this.opts.home, configPath: this.configPath, user }),
            )
          : null,
        mode: facts.mode,
        boot: this.boot,
        // What only a restart applies (the error-report address), and whether the
        // server does it by itself: the Error reports row says it, never a bar.
        restart: {
          pending: restartPending(this.atStart, heldIn(this.configPath)),
          can: (await this.restarter()) !== null,
          ...this.restart,
        },
        githubInstall:
          facts.github?.slug && forge !== null
            ? forge.appInstallUrl(facts.github.slug, randomBytes(12).toString('base64url'))
            : null,
        routes: routesSaid(),
        signIns: (Object.keys(SIGN_INS) as SignInAccount[]).map((account) => ({
          account,
          title: SIGN_INS[account].title,
        })),
        // Every blueprint waiting for an Apply, drawn in the Inbox: only to a
        // role that may apply one (below), so nobody is shown a press that is theirs not to make.
        blueprints: this.mayApply(user) ? await this.proposalsNow() : [],
      })
      return true
    }
    if (method !== 'POST') return false
    const body = await bodyOf(req)
    const role = this.opts.roleOf ? this.opts.roleOf(user) : 'owner'
    if (role === null) return deny(res, 403, 'you do not use this server now')
    // Setting the server up is an owner's or an admin's; a member keeps only
    // their own key and their own seat, and a viewer nothing (design §7.1).
    // A browser sign-in with an MCP server is neither: the grant it keeps is
    // the person's own, under their own `users/<id>/`, so any signed-in user
    // may begin one (`mcp-oauth.ts`).
    const own =
      (/^\/v1\/setup\/models(\/sign-in(\/code|\/state)?)?$/.test(path) &&
        (path !== '/v1/setup/models' || body?.mine === true)) ||
      /^\/v1\/setup\/mcp\/[^/]+\/connect$/.test(path)
    if (role !== 'owner' && role !== 'admin' && !(role === 'member' && own))
      return deny(
        res,
        403,
        role === 'member'
          ? 'a member keeps only their own key and their own seat: the server’s setup is an admin’s'
          : 'a viewer reads, and sets nothing up',
      )

    const mcpConnect = /^\/v1\/setup\/mcp\/([^/]+)\/connect$/.exec(path)
    if (mcpConnect) {
      // The press that opens the browser: the flow is begun for the signed-in
      // user, and the address answered is the one their browser is sent to.
      // The callback comes back to `routeMcpCallback` (`mcp-oauth.ts`), which
      // finishes it as the user the state names.
      try {
        const url = await connectMcpSignIn({
          home: this.opts.home,
          configPath: this.configPath,
          origin: this.opts.origin(),
          user,
          server: decodeURIComponent(mcpConnect[1] ?? ''),
          fetch: this.doFetch,
          now: this.clock,
        })
        send(res, 200, { url })
      } catch (err) {
        return deny(res, 409, err instanceof Error ? err.message : String(err))
      }
      return true
    }

    if (path.startsWith('/v1/setup/project/')) return this.projectRoute(path, body, user, res)

    if (path === '/v1/setup/environments/setup') {
      // An agent started is spend, so it is the owner's press too; it only
      // ever proposes, and the Apply is another press (design §14.2).
      const start = this.opts.setupAgent
      if (!start) return deny(res, 404, 'this server starts no agents from Setup')
      const project = body?.project
      if (typeof project !== 'string' || !(this.opts.projects?.() ?? []).includes(project))
        return deny(res, 400, 'say which of the server’s projects')
      try {
        send(res, 200, { task: await start(project) })
      } catch (err) {
        return deny(res, 409, err instanceof Error ? err.message : String(err))
      }
      return true
    }

    if (path === '/v1/setup/environments/apply' || path === '/v1/setup/environments/dismiss') {
      // A blueprint applied or set aside is the owner's own act, from their
      // signed-in desk: never the orchestrator's, never an agent's,
      // which may only propose one (design §14.2). Applied only where what the
      // card was drawn against still stands (`was`).
      const environments = this.opts.environments
      if (!environments) return deny(res, 404, 'this server keeps no environments')
      const project = body?.project
      const id = body?.id
      if (typeof project !== 'string' || typeof id !== 'string')
        return deny(res, 400, 'say which project and which proposal')
      try {
        if (path.endsWith('/apply')) {
          const was = body?.was
          if (typeof was !== 'string') return deny(res, 400, 'say what the card was drawn against')
          await environments.apply(project, id, was, user, 'desk')
          send(res, 200, { applied: id })
        } else {
          await environments.dismiss(project, id, user)
          send(res, 200, { dismissed: id })
        }
      } catch (err) {
        return deny(res, 409, err instanceof Error ? err.message : String(err))
      }
      return true
    }

    if (path === '/v1/setup/github/form') {
      const forge = await this.forgeNow()
      if (forge === null || !forge.capabilities.apps)
        return deny(res, 409, 'no forge here can make a GitHub App')
      const state = randomBytes(18).toString('base64url')
      this.makings.mint(state)
      const home = this.opts.origin()
      const publicName = !isLoopback(home)
      const form = forge.appForm({
        home,
        hook: publicName ? `${home}/hooks/github` : null,
        made: `${home}/setup/github/made`,
        installed: `${home}/setup/github/installed`,
        signedIn: `${home}/link/github/back`,
        state,
        name: `Tade (${new URL(home).hostname.split('.')[0] ?? 'server'})`,
        // A server's App writes (design §8.3): its reviews go out as its bot,
        // where nobody is signed in, and a person's sign-in never reaches it.
        writes: true,
        ...(typeof body?.organisation === 'string' && /^[A-Za-z0-9-]{1,39}$/.test(body.organisation)
          ? { organisation: body.organisation }
          : {}),
      })
      send(res, 200, { url: form.url, fields: form.fields, asks: form.asks })
      return true
    }
    if (path === '/v1/setup/openrouter/start') {
      // Connect OpenRouter with no paste: its own sign-in page, PKCE, and back here.
      if (this.opts.nodeHome === null)
        return deny(res, 409, 'the server knows of no node on this machine to keep a key for')
      send(res, 201, this.openrouter.start())
      return true
    }
    if (path === '/v1/setup/openrouter/finish') {
      const state = typeof body?.state === 'string' ? body.state : ''
      const code = typeof body?.code === 'string' ? body.code : ''
      if (state === '' || code === '')
        return deny(res, 400, 'OpenRouter sent nothing back to finish with: press Connect again')
      this.openrouterUser = user
      try {
        send(res, 201, await this.openrouter.finish(state, code))
        return true
      } catch (cause) {
        if (cause instanceof OpenRouterRefused) return deny(res, 422, cause.message)
        throw cause
      } finally {
        this.openrouterUser = null
      }
    }

    if (path === '/v1/setup/slack/fix') {
      // Fix my app: Tade's own Slack app set to this server's manifest now — its
      // address, its events, Socket Mode off — with the refresh token it kept.
      this.slackUser = user
      try {
        send(res, 200, await this.slack.update())
        return true
      } catch (cause) {
        if (cause instanceof SlackMakingRefused) return deny(res, 422, cause.message)
        throw cause
      } finally {
        this.slackUser = null
      }
    }

    if (path === '/v1/setup/slack/make' || path === '/v1/setup/slack/allowed') {
      // Add to Slack (`slack-making.ts`): the one paste, then Slack's Allow, and
      // its return — each the owner's or an admin's press from the signed-in desk.
      this.slackUser = user
      try {
        if (path === '/v1/setup/slack/make') {
          const token = typeof body?.token === 'string' ? body.token.trim() : ''
          const refresh = typeof body?.refresh === 'string' ? body.refresh.trim() : ''
          send(res, 201, await this.slack.make(user, token, refresh === '' ? null : refresh))
          return true
        }
        const state = typeof body?.state === 'string' ? body.state : ''
        const code = typeof body?.code === 'string' ? body.code : ''
        if (state === '' || code === '')
          return deny(res, 400, 'Slack sent nothing back to finish with: press Add to Slack again')
        send(res, 201, await this.slack.allowed(state, code))
        return true
      } catch (cause) {
        if (cause instanceof SlackMakingRefused) return deny(res, 422, cause.message)
        throw cause
      } finally {
        this.slackUser = null
      }
    }

    if (path === '/v1/setup/github/made') {
      // GitHub's return: its code, exchanged once under the word this server
      // sent, and that exchange's answer again for every repeat of the same
      // return (`github-making.ts`). The word outlives a failure and a restart.
      const state = body?.state
      const code = body?.code
      if (typeof code !== 'string' || code === '')
        return deny(res, 400, 'GitHub sent no code back, so there is nothing to exchange')
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(code)) return deny(res, 400, 'malformed')
      if (typeof state !== 'string' || state === '')
        return deny(res, 404, 'GitHub sent no word back with its code: make the app again')
      const forge = await this.forgeNow()
      if (forge === null) return deny(res, 409, 'no forge here can make a GitHub App')
      const answer = await this.makings.finish(state, code, (once) =>
        this.appMade(forge, once, user),
      )
      if (answer.ok) {
        send(res, 201, answer.made)
        return true
      }
      if (answer.status !== 404) return deny(res, answer.status, answer.why)
      // A word this server does not have: where an App is kept already, that
      // is said, so a stray return is never read as the App being lost.
      const kept = (await this.facts()).github
      return deny(
        res,
        404,
        kept === null
          ? `${answer.why}: make the app again`
          : `${answer.why} — GitHub App ${kept.slug ?? kept.id} is kept already, so nothing more is needed`,
      )
    }

    if (path === '/v1/setup/notion/verified') {
      // The verification token Notion delivered, kept at the owner's press — never by its arriving,
      // because anybody may post to the door (`offeredSecrets`). The same token goes in Notion's Verify box.
      const offered = this.opts.offered?.('notion') ?? null
      if (offered === null)
        return deny(
          res,
          409,
          'Notion has sent no verification token in the last hour: press Verify on its Webhooks tab first',
        )
      await this.keep(WRITES['hooks.notion'].config, offered, true, user)
      send(res, 200, { kept: ['hooks.notion'], applies: 'now' })
      return true
    }

    if (path === '/v1/setup/jira/connect') {
      // The site and email typed, the token pasted: the id read, the webhook registered where it may be.
      let got: Awaited<ReturnType<typeof connectJira>>
      try {
        got = await connectJira(
          {
            origin: () => this.opts.origin(),
            ...(this.opts.fetch ? { fetch: this.opts.fetch } : {}),
          },
          {
            site: typeof body?.site === 'string' ? body.site : '',
            email: typeof body?.email === 'string' ? body.email : '',
            token: typeof body?.token === 'string' ? body.token : '',
          },
        )
      } catch (err) {
        if (err instanceof JiraRefused) return deny(res, 422, err.message)
        throw err
      }
      await this.keep(WRITES['jira.site'].config, got.site, false, user)
      await this.keep(WRITES['jira.email'].config, got.email, false, user)
      await this.keep(WRITES['jira.account'].config, got.account, false, user)
      await this.keep(WRITES['jira.token'].config, got.token, true, user)
      if (got.registered) await this.keep(WRITES['hooks.jira'].config, got.secret, true, user)
      send(res, 201, { account: got.account, name: got.name, registered: got.registered })
      return true
    }

    if (path === '/v1/setup/sentry/make') {
      // One organisation token, used once: the server makes its own integration and keeps what it hands back.
      const org = typeof body?.org === 'string' ? body.org.trim().toLowerCase() : ''
      const token = typeof body?.token === 'string' ? body.token.trim() : ''
      let made: Awaited<ReturnType<typeof makeSentryIntegration>>
      try {
        made = await makeSentryIntegration(
          {
            origin: () => this.opts.origin(),
            ...(this.opts.fetch ? { fetch: this.opts.fetch } : {}),
            ...(this.opts.sentryUrl ? { url: this.opts.sentryUrl } : {}),
          },
          org,
          token,
        )
      } catch (err) {
        if (err instanceof SentryRefused) return deny(res, 422, err.message)
        throw err
      }
      await this.keep(WRITES['hooks.sentry'].config, made.clientSecret, true, user)
      await this.keep(WRITES['sentry.token'].config, made.token, true, user)
      await this.keep(WRITES['sentry.org'].config, made.org, false, user)
      send(res, 201, { slug: made.slug, org: made.org })
      return true
    }

    if (path === '/v1/setup/address/login') {
      // Sign in to Cloudflare on its own page: cloudflared prints the link, the person picks the zone.
      send(res, 201, await this.tunnelLogin.start())
      return true
    }
    if (path === '/v1/setup/address/login/state') {
      send(res, 200, this.tunnelLogin.state() ?? { open: null, state: 'none', why: null })
      return true
    }

    if (path === '/v1/setup/address/tunnel') {
      const serves = this.opts.serves
      if (!serves) return deny(res, 409, 'this server has no listener for a tunnel to deliver to')
      const name = typeof body?.name === 'string' ? body.name.trim().toLowerCase() : ''
      // Signed in to Cloudflare (`tunnel-login.ts`): the token its certificate carries, nothing pasted.
      let token = typeof body?.token === 'string' ? body.token.trim() : ''
      if (body?.login === true)
        try {
          token = this.tunnelLogin.token()
        } catch (err) {
          if (err instanceof TunnelRefused) return deny(res, 422, err.message)
          throw err
        }
      let made: Awaited<ReturnType<typeof makeTunnel>>
      try {
        made = await makeTunnel({ token, name, service: serves, fetch: this.doFetch })
      } catch (err) {
        if (err instanceof TunnelRefused) return deny(res, 422, err.message)
        throw err
      }
      const before = readTunnel(this.opts.home)?.name ?? ''
      keepTunnel(this.opts.home, made)
      await this.noted('tunnel', before, made.name, user)
      send(res, 201, { name: made.name, run: moveToTunnel(made.name) })
      return true
    }

    if (
      path === '/v1/setup/models/sign-in' ||
      path === '/v1/setup/models/sign-in/code' ||
      path === '/v1/setup/models/sign-in/state'
    ) {
      const signIns = this.opts.signIns ?? null
      const nodeHome = this.opts.nodeHome
      if (signIns === null || nodeHome === null)
        return deny(res, 409, 'the server knows of no node on this machine to sign in from')
      // Whose seat: the owner's is the server's own (`subscription`), which a
      // team's work never runs on but the owner's; anybody else's is theirs
      // alone (`subscription:<id>`), used only for work they asked for (§7.3).
      // A personal server has one user, so only its owner signs in.
      const person = role === 'owner' ? null : user
      if (this.opts.mode() === 'personal' && person !== null)
        return deny(res, 403, 'a personal server signs in its owner alone')
      try {
        if (path === '/v1/setup/models/sign-in') {
          // The owner's act; the code finishes it, by the handle minted here.
          // Which account, by its name: Claude unless said. A desk loaded
          // before the names changed says the harness that once signed in to it.
          const said = body?.account ?? body?.harness ?? 'claude'
          if (typeof said !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(said))
            return deny(res, 400, 'malformed')
          const account = SIGN_INS_WAS[said] ?? said
          if (!(account in SIGN_INS))
            return deny(res, 400, `there is no sign-in for ${account} on the desk`)
          send(res, 200, await signIns.begin(user, account, person))
          return true
        }
        const handle = typeof body?.handle === 'string' ? body.handle : ''
        if (path === '/v1/setup/models/sign-in/state') {
          // Where the sign-in this owner is finishing is, read by the desk each second.
          send(res, 200, await signIns.state(user, handle))
          return true
        }
        // None for a device sign-in, whose code the owner entered on the vendor's page.
        const code = typeof body?.code === 'string' ? body.code.trim() : ''
        const before = readNodeKeys(keysPath(nodeHome))
        // The name the node kept it under says whose and which vendor's it is.
        const { kept } = await signIns.code(user, handle, code === '' ? undefined : code)
        await this.noted(`node.${kept}`, before.has(keyVariable(kept)) ? 'set' : '', 'set', user)
        await this.defaults(user)
        send(res, 200, { kept: true })
        return true
      } catch (err) {
        // The node's words, or the vendor's program's, its token taken out (`tailOf`).
        return deny(res, 422, err instanceof Error ? err.message : String(err))
      }
    }

    if (path === '/v1/setup/models') {
      const nodeHome = this.opts.nodeHome
      if (nodeHome === null)
        return deny(res, 409, 'the server knows of no node on this machine to keep a key for')
      const route = body?.route
      if (typeof route !== 'string' || !(route in MODEL_ROUTES))
        return deny(res, 400, 'no such route')
      const one = MODEL_ROUTES[route as ModelRoute]
      // A person's own key (BYOK) or seat, kept as `<route>:<id>` and used
      // before the team's for work they asked for (`keyFor`); a team's own
      // key unsuffixed. Only on a team's server, and never the owner's, whose
      // key is the server's own. A team keeps no subscription of its own: a
      // subscription is one person's.
      const mine = body?.mine === true
      if (mine && this.opts.mode() !== 'team')
        return deny(res, 409, 'a personal server keeps its owner’s keys alone: leave out mine')
      if (mine && role === 'owner')
        return deny(res, 409, 'the owner’s key is the server’s own: leave out mine')
      if (!mine && route === 'subscription' && this.opts.mode() === 'team')
        return deny(
          res,
          409,
          'a team’s server keeps no subscription of its own: a subscription is one person’s, kept as theirs with mine',
        )
      const name = mine ? `${route}:${user}` : route
      const value = typeof body?.value === 'string' ? body.value.trim() : ''
      if (value === '') {
        writeNodeKey(keysPath(nodeHome), name, undefined)
        await this.noted(`node.${name}`, 'set', '', user)
        send(res, 200, { kept: false })
        return true
      }
      if (!one.shape.test(value)) return deny(res, 400, `that is not the shape of an ${one.title}`)
      if (one.tried !== null) {
        const why = await this.tried(one.tried, value)
        if (why !== null) return deny(res, 422, why)
      }
      const before = this.keepNodeKey(nodeHome, name, value)
      await this.noted(`node.${name}`, before, 'set', user)
      if (!mine && (route === 'anthropic' || route === 'subscription')) await this.defaults(user)
      send(res, 200, { kept: true, tried: one.tried !== null })
      return true
    }

    const step = /^\/v1\/setup\/(sentry|jev|hooks)$/.exec(path)?.[1] as
      | 'sentry'
      | 'jev'
      | 'hooks'
      | undefined
    if (step) {
      const values = body?.values
      if (values === null || typeof values !== 'object') return deny(res, 400, 'malformed')
      const writes = Object.entries(values as Record<string, unknown>)
      for (const [name, value] of writes) {
        const write = WRITES[name as ConfigWrite]
        if (!write || write.step !== step)
          return deny(res, 400, `${name} is not set from this step`)
        if (typeof value !== 'string') return deny(res, 400, 'malformed')
        if (value.trim() !== '' && !write.shape.test(value.trim()))
          return deny(res, 400, `that is not the shape of ${name}`)
      }
      for (const [name, value] of writes) {
        const write = WRITES[name as ConfigWrite]
        const trimmed = (value as string).trim()
        await this.keep(write.config, trimmed === '' ? undefined : trimmed, write.secret, user)
      }
      // Used at once: a webhook's secret at its next delivery, an extension's
      // key at its next call, an integration made again in place. Only where
      // its error reports go waits on a start, and the server starts again by
      // itself where it can (`settleRestart`), so nobody presses anything.
      const waits = restartPending(this.atStart, heldIn(this.configPath))
      const again = waits.length > 0 ? await this.settleRestart() : false
      // Linear's or Notion's keys kept: asked something at once, and the answer said under the press.
      const checked = await this.liveCheck(writes.map(([name]) => name))
      send(res, 200, {
        ...(checked ? { checked } : {}),
        kept: writes.map(([name]) => name),
        applies:
          waits.length === 0
            ? 'now'
            : again
              ? 'after a quiet restart, by itself'
              : 'the next time the server starts',
        ...(waits.length > 0 && !again ? { restart: this.restart } : {}),
      })
      return true
    }
    return false
  }

  /** A model key written on this machine's node; answers whether one was there before, for its line. */
  private keepNodeKey(nodeHome: string, name: string, value: string): string {
    const before = readNodeKeys(keysPath(nodeHome)).has(keyVariable(name)) ? 'set' : ''
    writeNodeKey(keysPath(nodeHome), name, value)
    return before
  }

  /**
   * The project step's presses, for whoever sets the server up (`route` has
   * turned everybody else away): the App's repositories searched, one of them
   * fetched, how the fetches stand, a folder of the server's opened, and an
   * empty project made. Each opens through the owner's Tade.
   */
  private async projectRoute(
    path: string,
    body: Record<string, unknown> | null,
    user: string,
    res: ServerResponse,
  ): Promise<boolean> {
    const words = (key: string, most: number) => {
      const said = body?.[key]
      return typeof said === 'string' && said.length <= most ? said.trim() : ''
    }
    try {
      switch (path) {
        case '/v1/setup/project/state':
          send(res, 200, { fetches: await this.fetches.now() })
          return true
        case '/v1/setup/project/repositories':
          if (body?.again === true) this.fetches.again()
          send(res, 200, await this.fetches.repositories(words('find', 200)))
          return true
        case '/v1/setup/project/fetch':
          send(
            res,
            202,
            await this.fetches.fetch(words('repo', 300), words('name', 80) || null, user),
          )
          return true
        case '/v1/setup/project/empty':
          send(res, 201, { said: await this.fetches.empty(words('name', 80), user) })
          return true
        case '/v1/setup/project/folder': {
          const at = expandHome(words('path', 1_000))
          if (!isAbsolute(at))
            return deny(res, 400, 'Write the whole path of the folder, from the first slash.')
          const open = this.opts.projectOpener?.() ?? null
          if (open === null) return deny(res, 409, 'Your Tade on this server is not running yet.')
          if (!existsSync(at)) return deny(res, 404, `There is nothing at ${at} on this server.`)
          // The server's own home holds its keys: no project is made of it, nor of what holds it.
          const [real, home, kept] = [at, this.opts.home, join(this.opts.home, 'repos')].map(
            (one) => (existsSync(one) ? realpathSync(one) : one),
          ) as [string, string, string]
          if (isInside(home, real) || (isInside(real, home) && !isInside(real, kept)))
            return deny(res, 409, 'That folder holds the server’s own files. Choose another.')
          // Said as a question rather than done: a folder with no git is given one only on a press.
          if (!existsSync(join(at, '.git')) && body?.init !== true) {
            send(res, 409, {
              why: 'That folder has no git yet, and your agents need it to work there.',
              init: true,
            })
            return true
          }
          send(res, 201, {
            said: await open({ path: at, create: body?.init === true, by: `desk ${user}` }),
          })
          return true
        }
        default:
          return deny(res, 404, 'there is nothing here')
      }
    } catch (cause) {
      send(res, 409, {
        why: cause instanceof Error ? cause.message : String(cause),
        ...(cause instanceof ProjectRefused && cause.taken ? { taken: true } : {}),
      })
      return true
    }
  }

  /** The forge, handed the App the config keeps now. */
  private async forgeNow(): Promise<Forge | null> {
    if (!this.opts.forge) return null
    const loaded = await loadConfig(this.configPath)
    return this.opts.forge(loaded.ok ? appsKept(loaded.config.extensions, process.env) : [])
  }

  /**
   * Where the GitHub App is installed, as GitHub says it, asked with a
   * deadline and held a minute; null where there is no App or nobody could
   * ask, and why in `problem`.
   */
  private async installedNow(): Promise<SetupFacts['installed']> {
    const now = this.clock()
    if (this.installedAsked && now - this.installedAsked.at < 60_000)
      return this.installedAsked.installed
    const forge = await this.forgeNow()
    let installed: SetupFacts['installed']
    if (forge === null || !forge.capabilities.apps) installed = null
    else
      try {
        const asked = forge.appInstallations().then((all) => ({
          on: all.map((one) => ({ account: one.account, repositories: one.repositories })),
          problem: null,
        }))
        const late = new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error('GitHub did not answer within 8 seconds')),
            8_000,
          ).unref?.(),
        )
        installed = await Promise.race([asked, late])
      } catch (cause) {
        installed = { on: [], problem: cause instanceof Error ? cause.message : String(cause) }
      }
    this.installedAsked = { at: now, installed }
    return installed
  }

  /** What GitHub last said of the App's installations, kept a minute (`installedNow`). */
  private installedAsked: { at: number; installed: SetupFacts['installed'] } | null = null

  /**
   * The live check for what a write kept (`live-check.ts`): Linear's app where
   * its keys were kept, Notion's integration where its token was. Read back
   * from the config as the integration reads it, the environment winning.
   * Null where the write kept nothing a check is for.
   */
  private async liveCheck(names: readonly string[]): Promise<Checked | null> {
    const loaded = await loadConfig(this.configPath)
    const extensions = loaded.ok ? loaded.config.extensions : {}
    const read = (one: { key: string; env: readonly string[] }, extension = 'intake') =>
      findSecret({
        settings: extensions[extension],
        key: one.key,
        env: process.env,
        variables: [...one.env],
      })?.value.trim() || null
    const checks = {
      ...(this.opts.fetch ? { fetch: this.opts.fetch } : {}),
      ...(this.opts.checks ?? {}),
    }
    if (names.some((one) => one.startsWith('linear.'))) {
      const token = read(LINEAR_AGENT.token)
      const clientId = read(LINEAR_AGENT.clientId)
      const clientSecret = read(LINEAR_AGENT.clientSecret)
      if (token) return checkLinear({ token }, checks)
      if (clientId && clientSecret) return checkLinear({ clientId, clientSecret }, checks)
      return {
        ok: false,
        said: 'Linear is not checked until its client ID and client secret are both kept.',
      }
    }
    if (names.includes('notion.token')) {
      const token = read(
        { key: NOTION_CONNECTION.key, env: [...NOTION_CONNECTION.env] },
        NOTION_CONNECTION.extension,
      )
      return token ? checkNotion(token, checks) : null
    }
    return null
  }

  /**
   * The scopes the manifest asks for that the bot token lacks, asked of Slack
   * (`x-oauth-scopes`) when Setup is read, so the card says an app must be
   * made again before a press is refused for it. Asked once a minute at most;
   * null where there is no token or Slack could not be asked.
   */
  private async slackMissing(bot: string | null): Promise<readonly string[] | null> {
    if (!bot) return null
    const now = this.clock()
    if (this.scopesAsked && this.scopesAsked.bot === bot && now - this.scopesAsked.at < 60_000)
      return this.scopesAsked.missing
    let missing: readonly string[] | null
    try {
      const granted = new Set(
        await new SlackApi({
          ...(this.opts.slackApi ? { url: this.opts.slackApi } : {}),
          ...(this.opts.fetch ? { fetch: this.opts.fetch } : {}),
        }).scopes(bot),
      )
      missing = BOT_SCOPES.filter((one) => !granted.has(one))
    } catch (cause) {
      // Slack not reachable, or the token refused: "could not tell", never nothing missing — and written down once a minute at most.
      missing = null
      await this.opts.append({
        type: 'warning',
        detail: {
          message: `Slack could not be asked which scopes its app has, so the card cannot say whether it lacks any: ${cause instanceof Error ? cause.message : String(cause)}`,
        },
      })
    }
    this.scopesAsked = { bot, at: now, missing }
    return missing
  }

  /**
   * The first way to Anthropic's models kept on a fresh server gives it the
   * model defaults (`model-defaults.ts`): Opus for code, plans and research,
   * Sonnet for talking to Tade and answers. Never over a route somebody wrote.
   */
  private async defaults(user: string): Promise<void> {
    await giveModelDefaults(this.configPath, (path, now) =>
      this.opts
        .append({
          type: 'config_changed',
          actor: user,
          detail: { path, was: '', now, by: 'desk' },
        })
        .then(() => {}),
    )
  }

  /** A model key that came back from a sign-in (OpenRouter's), tried and kept as a pasted one is. */
  private async keepModelKey(route: ModelRoute, value: string, user: string): Promise<void> {
    const nodeHome = this.opts.nodeHome
    if (nodeHome === null)
      throw new OpenRouterRefused('the server knows of no node on this machine to keep a key for')
    const one = MODEL_ROUTES[route]
    if (one.tried !== null) {
      const why = await this.tried(one.tried, value)
      if (why !== null) throw new OpenRouterRefused(why)
    }
    const before = this.keepNodeKey(nodeHome, route, value)
    await this.noted(`node.${route}`, before, 'set', user)
  }

  /**
   * Start the server again by itself a few seconds after the last change that
   * waits on one, so several kept in a row are one restart. True where it will;
   * false where nothing here would (`restartSelf`), and the answer says the command.
   */
  private async settleRestart(): Promise<boolean> {
    const restart = await this.restarter()
    if (restart === null) return false
    if (this.restartSoon) clearTimeout(this.restartSoon)
    this.restartSoon = setTimeout(() => {
      this.restartSoon = null
      void restart().catch((cause: unknown) =>
        this.opts.append({
          type: 'warning',
          detail: {
            message: `The server could not start itself again for its error reports: ${cause instanceof Error ? cause.message : String(cause)}`,
          },
        }),
      )
    }, RESTART_SETTLE_MS)
    this.restartSoon.unref?.()
    return true
  }

  /** One write through the one write path, checked, and written down without a credential's value. */
  private async keep(key: string, value: string | undefined, secret: boolean, user: string) {
    const path = this.configPath
    let text: string | null = null
    try {
      text = readFileSync(path, 'utf8')
    } catch (err) {
      // No file yet: this write starts one. Anything else is said by throwing.
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
    const before = heldIn(path)
    const change = changeOf(before, key, value, 'desk', secret)
    // Nothing to change is nothing written down: no `config_changed` for it.
    if (change === null) return
    writeSetting(path, key, value)
    const loaded = await loadConfig(path)
    if (!loaded.ok) {
      const { writeFileSync } = await import('node:fs')
      if (text !== null) writeFileSync(path, text)
      throw new Error(loaded.issues[0]?.message ?? 'the config would not load with that')
    }
    await this.opts.append({ type: 'config_changed', actor: user, detail: { ...change } })
  }

  private async noted(path: string, was: string, now: string, user: string) {
    await this.opts.append({
      type: 'config_changed',
      actor: user,
      detail: { path, was, now, by: 'desk' },
    })
  }

  /** One call to the provider with the key: null where it was taken, or why not. Never the key in the words. */
  private async tried(tried: { url: string; header: string }, key: string): Promise<string | null> {
    const headers: Record<string, string> =
      tried.header === 'authorization'
        ? { authorization: `Bearer ${key}` }
        : { [tried.header]: key, 'anthropic-version': '2023-06-01' }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15_000)
    try {
      const answer = await this.doFetch(tried.url, { headers, signal: controller.signal })
      // Read to the end, so the connection is let go of; what it says is not needed.
      await answer.text()
      if (answer.ok) return null
      return answer.status === 401 || answer.status === 403
        ? `${new URL(tried.url).host} did not take that key (${answer.status})`
        : `${new URL(tried.url).host} answered ${answer.status}, so the key was not kept`
    } catch (err) {
      return `${new URL(tried.url).host} could not be reached to try the key: ${
        controller.signal.aborted
          ? 'no answer within 15 seconds'
          : err instanceof Error
            ? err.message
            : String(err)
      }`
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * Exchange GitHub's code for the App and keep it. Throws the sentence the
   * page says: GitHub's own where it refused, and plainly where the App was
   * made but could not be written down, since its code is then spent.
   */
  private async appMade(forge: Forge, code: string, user: string): Promise<AppMade> {
    let made: Awaited<ReturnType<Forge['appMade']>>
    try {
      made = await forge.appMade(code)
    } catch (err) {
      throw new Error(
        err instanceof Error && 'trouble' in err
          ? `GitHub did not make it: ${err.message}`
          : 'GitHub did not say what it made, so nothing was kept',
      )
    }
    // The id first out and last in: an id is what makes an App be seen at
    // all, so a write that stops halfway leaves no old id beside a new key.
    const at = (key: string) => `extensions.${GITHUB_APP_IN}.${key}`
    try {
      await this.keep(at(GITHUB_APP.id.key), undefined, false, user)
      await this.keep(at(GITHUB_APP.key.key), made.key, true, user)
      await this.keep(at(GITHUB_APP.slug.key), made.slug, false, user)
      await this.keep(at(HOOK_SECRETS.github.key), made.hookSecret ?? undefined, true, user)
      // Its OAuth client, which Connect GitHub signs people in with (`link-github.ts`).
      if (made.clientId) await this.keep(at(GITHUB_APP.clientId.key), made.clientId, false, user)
      if (made.clientSecret)
        await this.keep(at(GITHUB_APP.clientSecret.key), made.clientSecret, true, user)
      await this.keep(at(GITHUB_APP.id.key), made.id, false, user)
    } catch (err) {
      throw new Error(
        `GitHub made ${made.name}, but this server could not keep it (${
          err instanceof Error ? err.message : String(err)
        }): delete it on GitHub and make the app again`,
      )
    }
    return {
      name: made.name,
      install: forge.appInstallUrl(made.slug, randomBytes(12).toString('base64url')),
    }
  }
}

/** The routes a key may be kept for, as the desk offers them. */
function routesSaid(): Array<{ route: ModelRoute; title: string; tried: boolean }> {
  return (Object.keys(MODEL_ROUTES) as ModelRoute[]).map((route) => ({
    route,
    title: MODEL_ROUTES[route].title,
    tried: MODEL_ROUTES[route].tried !== null,
  }))
}

function deny(res: ServerResponse, status: number, why: string): true {
  send(res, status, { why })
  return true
}
