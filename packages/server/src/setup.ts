import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import {
  findSecret,
  GITHUB_APP,
  GITHUB_APP_IN,
  HOOK_SECRETS,
  HOOK_SOURCES,
  type HookSource,
  loadConfig,
  writeSetting,
} from '@tade/core'
import type { Proposal } from '@tade/core/blueprint-store'
import type { EventInput } from '@tade/core/event-input'
import { JIRA_ACCOUNT } from '@tade/core/jira-account'
import { LINEAR_AGENT } from '@tade/core/linear-agent'
import { NOTION_CONNECTION } from '@tade/core/notion-connection'
import { SLACK_TOKENS } from '@tade/core/slack-tokens'
import type { Forge } from '@tade/forges-core'
import { linearAgentInstallUrl, linearAgentMakeUrl } from '@tade/integrations-linear'
import { bodyOf, send } from '@tade/protocol/serve'
import { changeOf, heldIn } from '@tade/workbench/config-changes'
import { canonicalText, type Environments } from './environments.ts'
import { type AppMade, GithubMakings } from './github-making.ts'
import { keysPath, keyVariable, readNodeKeys, writeNodeKey } from './node-keys.ts'
import { restartSelf } from './restart.ts'
import type { SignIns } from './sign-in.ts'
import { isQuickTunnel, keepTunnel, makeTunnel, readTunnel, TunnelRefused } from './tunnel.ts'
import { type Restart, restartHow, SERVER_UNIT_NAME, unitHere } from './unit.ts'
import { isLoopback, moveToTunnel, restartPending, wizardOf } from './wizard.ts'

export { moveToTunnel }

// The wizard (design §10.2, steps 1–7, and the webhooks of §8.6 as step 8):
// what is left to set up on a server once it is installed, said as steps on
// the desk, each done from there.
//
// **A step is a fold over the home, never a flag kept**: the owner's passkey
// is in `users/<owner>/passkeys.jsonl`, the mode in `server.json`, the
// address is the origin the server serves, the GitHub App, the Sentry and Jev
// keys are in `config.yaml`, and the model keys in the local node's
// `keys.env` — so `setupSteps` reads what is there, and a step done by hand
// in a file is done here too. Every step but the first may be left for later,
// and the desk shows what is unfinished.
//
// **Everything here is the owner's, and asks for their passkey**: a signed-in
// desk session, and for every write a passkey assertion set for exactly that
// act (`setup <step>`), as revoking a device is. A key is written through the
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
// which the node keeps. Which vendor's is chosen on the desk (`SIGN_INS`).
// A token made with `claude setup-token` elsewhere may still be pasted,
// and is never tried from here: a subscription is only ever used through its
// vendor's own program. Team mode (phase 6) is not built.
//
// **A webhook is the person's to make, in the service that sends it**, so the
// step says exactly what to make there — the URL, what to tick — and keeps
// every source's secret in one write. GitHub's is made with the App (step 4),
// so it is said rather than asked. Where the server has no public name no
// service can reach it, and the step says the watches look on their own
// clocks instead: polling is the fallback, never switched off by a webhook.

export const SETUP_STEPS = [
  'owner',
  'mode',
  'address',
  'github',
  'models',
  'sentry',
  'jev',
  'hooks',
] as const
export type SetupStepId = (typeof SETUP_STEPS)[number]

export interface SetupStep {
  id: SetupStepId
  title: string
  done: boolean
  /** What is there now, or what is missing, in words. */
  says: string
}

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
 * The subscriptions the desk signs the owner in to, by the harness whose
 * vendor's own program does it on the node, and the name the node keeps each
 * under (`subscriptionSecret` in `@tade/egress`, which a node test holds
 * these to): Claude's is the `subscription` a pasted token is kept as too.
 */
export const SIGN_INS = {
  'claude-code': { title: 'Claude', kept: 'subscription' },
  codex: { title: 'ChatGPT (Codex)', kept: 'subscription.openai' },
} as const
export type SignInHarness = keyof typeof SIGN_INS

/** What the wizard reads off the home. */
export interface SetupFacts {
  /** Whether the owner has a passkey held to the name the server serves now. */
  passkey: boolean
  /** The names the owner's passkeys are held to, where a line says. */
  passkeysAt?: readonly string[]
  mode: 'personal' | 'team'
  origin: string
  github: { id: string; slug: string | null } | null
  /** The routes a key is kept for on this machine's node; null where the server knows of no node here. */
  models: ModelRoute[] | null
  /** The owner's subscriptions the node keeps, by the harness that signs in to each (`SIGN_INS`). */
  subscriptions?: readonly SignInHarness[]
  sentry: { dsn: boolean; token: boolean }
  jev: boolean
  /** Which sources hold a secret their deliveries are checked against: written, or its variable. */
  hooks: Readonly<Record<HookSource, boolean>>
  /** Which of the Slack app's tokens the server holds, written or its variable (`SLACK_TOKENS`). */
  slack?: Readonly<{ bot: boolean; app: boolean }>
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

const NO_LINEAR: LinearHeld = { clientId: null, clientSecret: false, token: false }

/** What the server holds of the Jira account it comments as. */
export type JiraHeld = Record<keyof typeof JIRA_ACCOUNT, boolean>

const NO_JIRA: JiraHeld = { site: false, email: false, account: false, token: false }

/** One source's webhook, as the step tells the person to make it. */
export interface HookGuide {
  source: HookSource
  title: string
  /** Where its deliveries go; null where the server has no public name, and none can reach it. */
  url: string | null
  set: boolean
  /** What to make in that service, in order; empty where nothing is the person's to do. */
  how: string[]
  /** The desk's write for its secret (`WRITES`), or null where it is kept another way. */
  write: string | null
  /**
   * The other credentials kept in the same write, by their write (`WRITES`):
   * Slack's tokens, which the server speaks to Slack with. Empty for the rest.
   */
  tokens: Array<{ write: string; title: string; set: boolean }>
}

/** Each source's webhook, from where the server is and which secrets it holds. Pure. */
export function hookGuides(
  origin: string,
  hooks: Readonly<Record<HookSource, boolean>>,
  slack: Readonly<{ bot: boolean; app: boolean }> = { bot: false, app: false },
  linear: Readonly<LinearHeld> = NO_LINEAR,
  notion: { token: boolean; offered: string | null } = { token: false, offered: null },
  jira: Readonly<JiraHeld> = NO_JIRA,
): HookGuide[] {
  const named = !isLoopback(origin)
  const at = (source: HookSource) => (named ? `${origin}/hooks/${source}` : null)
  const where = (source: HookSource) => at(source) ?? `https://<name>/hooks/${source}`
  return [
    {
      source: 'sentry',
      title: 'Sentry',
      url: at('sentry'),
      set: hooks.sentry,
      how: [
        'In Sentry: Settings › Developer Settings › Custom Integrations › Create New Integration › Internal Integration.',
        `Webhook URL ${where('sentry')}; Alert Rule Action off; permissions Issue & Event: Read; under Webhooks tick issue and seer. Save.`,
        `Copy its Client Secret into the field below (or set $${HOOK_SECRETS.sentry.env} on the server).`,
      ],
      write: 'hooks.sentry',
      tokens: [],
    },
    {
      source: 'github',
      title: 'GitHub',
      url: at('github'),
      set: hooks.github,
      how: hooks.github
        ? []
        : [
            named
              ? 'Made with the GitHub App (step 4): its webhook and its secret come with it.'
              : 'Made with the GitHub App (step 4) once the server has a name: an App made before then has no webhook, so make it again.',
          ],
      write: null,
      tokens: [],
    },
    {
      source: 'slack',
      title: 'Slack',
      url: at('slack'),
      set: hooks.slack,
      how: [
        `In your Slack app (api.slack.com/apps): Event Subscriptions on, Request URL ${where('slack')} — Slack checks it there and the server answers — and subscribe to the bot events app_mention and message.channels.`,
        `Copy Basic Information › Signing Secret into the field below (or set $${HOOK_SECRETS.slack.env}).`,
        `So the server can answer there: OAuth & Permissions › Bot User OAuth Token (xoxb-…) into the field below (or set $${SLACK_TOKENS.bot.env[0]}).`,
        `To hear Slack with no public name: Socket Mode on, and an app-level token (xapp-…, connections:write) into the field below (or set $${SLACK_TOKENS.app.env[0]}). Either is used the next time the server starts.`,
      ],
      write: 'hooks.slack',
      tokens: [
        { write: 'slack.bot', title: 'Slack’s bot token', set: slack.bot },
        { write: 'slack.app', title: 'Slack’s app-level token', set: slack.app },
      ],
    },
    {
      source: 'linear',
      title: 'Linear',
      url: at('linear'),
      set: hooks.linear,
      how: [
        named
          ? `Make Tade’s agent app in Linear from its manifest — its webhook to ${where('linear')} for agent session events comes with it: ${linearAgentMakeUrl({ name: 'Tade', home: origin })}`
          : `Once the server has a name, make Tade’s agent app in Linear from its manifest here: Linear delivers only to a public address, so an app made before then hears nothing.`,
        `Copy the app’s webhook signing secret into the field below (or set $${HOOK_SECRETS.linear.env}). To have Tade’s Linear watch look at once too, tick the data change events Issues and Comments on the same webhook.`,
        `So the server can answer in Linear: the app’s client ID and client secret into the fields below (or set $${LINEAR_AGENT.clientId.env[0]} and $${LINEAR_AGENT.clientSecret.env[0]}) — or a token of the app’s as $${LINEAR_AGENT.token.env[0]}. They are used the next time the server starts.`,
        linear.clientId !== null
          ? `Then install it in your workspace as the app, once, as one of its admins: ${linearAgentInstallUrl({ clientId: linear.clientId, home: origin })}`
          : 'Then install it in your workspace as the app, once, as one of its admins: the link is here once its client ID is.',
      ],
      write: 'hooks.linear',
      tokens: [
        {
          write: 'linear.client_id',
          title: 'Linear app’s client ID',
          set: linear.clientId !== null,
        },
        {
          write: 'linear.client_secret',
          title: 'Linear app’s client secret',
          set: linear.clientSecret,
        },
        { write: 'linear.token', title: 'Linear app’s token (instead)', set: linear.token },
      ],
    },
    {
      source: 'notion',
      title: 'Notion',
      url: at('notion'),
      set: hooks.notion,
      how: [
        'In Notion: Settings › Connections › Develop or manage integrations › New integration, Internal, for your workspace; its capabilities Read content and Insert content (Insert only so a page can be saved when you ask).',
        `Copy its Internal Integration Secret into the field below (or set $${NOTION_CONNECTION.env[0]}), then share the pages and databases you want known with it: ⋯ › Connections. They are read in the next half hour, and every half hour after.`,
        named
          ? `So an edit is read at once: on the integration's Webhooks tab, create a subscription to ${where('notion')} with the page and data source events. Notion sends this server a verification token${notion.offered === null ? ', which appears here' : ''}.`
          : 'So an edit is read at once, once the server has a name: a webhook subscription on the integration’s Webhooks tab. Until then the half-hourly reconcile finds every edit.',
        ...(notion.offered !== null && !hooks.notion
          ? [
              `Notion sent this server the verification token ${notion.offered}: paste it into Notion's Verify box and into the field below (or set $${HOOK_SECRETS.notion.env}).`,
            ]
          : []),
      ],
      write: 'hooks.notion',
      tokens: [{ write: 'notion.token', title: 'Notion connection’s token', set: notion.token }],
    },
    {
      source: 'jira',
      title: 'Jira',
      url: at('jira'),
      set: hooks.jira,
      how: [
        'In Jira Cloud: an account for Tade (invite one, e.g. tade@your-domain), given the projects it may read and comment in — what it can see, Tade can. Signed in as it: id.atlassian.com › Security › API tokens › Create API token.',
        `Its site, email, account id (the end of its profile’s address, /jira/people/<id>) and API token into the fields below (or set $${JIRA_ACCOUNT.site.env[0]}, $${JIRA_ACCOUNT.email.env[0]}, $${JIRA_ACCOUNT.account.env[0]} and $${JIRA_ACCOUNT.token.env[0]}). They are used the next time the server starts.`,
        named
          ? `As a site admin: Jira settings › System › WebHooks › Create a WebHook to ${where('jira')}, with a secret, for the events Comment created and Issue updated (a JQL filter narrows it to Tade’s projects). The secret into the field below (or set $${HOOK_SECRETS.jira.env}).`
          : 'Once the server has a name, a site admin makes a webhook to it (Jira settings › System › WebHooks): Jira delivers only to a public address, so until then nothing said in Jira is heard.',
        'Then mention the account in a comment to ask it something, or assign an issue to it to give it the work; assign it away to take the work back.',
      ],
      write: 'hooks.jira',
      tokens: [
        { write: 'jira.site', title: 'Jira site', set: jira.site },
        { write: 'jira.email', title: 'Jira account’s email', set: jira.email },
        { write: 'jira.account', title: 'Jira account’s id', set: jira.account },
        { write: 'jira.token', title: 'Jira account’s API token', set: jira.token },
      ],
    },
  ]
}

/** Step 3 in words: where the server is reached, and what is left to give it a name that stays. */
function addressSays(origin: string, tunnel: string | null): string {
  if (tunnel !== null && origin !== `https://${tunnel}`)
    return `a Cloudflare tunnel is made for ${tunnel}: move the server to it as root, which puts cloudflared in place — ${moveToTunnel(tunnel)}`
  if (isQuickTunnel(origin))
    return `${origin}, a quick tunnel’s name, which changes when cloudflared starts again: make a Cloudflare tunnel for a name that stays`
  if (isLoopback(origin))
    return `${origin}, on this machine only: make a Cloudflare tunnel here, or install again with --origin https://<name> --caddy to give it a name`
  return tunnel !== null
    ? `${origin}, through a Cloudflare tunnel`
    : `${origin}, set by the install`
}

/** Step 1 in words: a passkey held to a name the server no longer serves is no way in. */
function ownerSays(facts: SetupFacts): string {
  if (facts.passkey) return 'your passkey is made'
  const at = facts.passkeysAt ?? []
  if (at.length === 0) return 'make your passkey with the setup link'
  return `your passkeys are held to ${at.join(', ')}, not ${new URL(facts.origin).hostname}: make one here with tade server owner-link, on the server`
}

/** The models step's words, and after them what the server's orchestrator runs on where that is known. */
function withOrchestrator(says: string, orchestrator: string | null): string {
  return orchestrator ? `${says}; ${orchestrator}` : says
}

/** The eight steps, from what is there. Pure. */
export function setupSteps(facts: SetupFacts): SetupStep[] {
  const models = facts.models
  // Claude's subscription is the `subscription` key, whether signed in to or pasted.
  const keyed = (models ?? []).filter((route) => route !== 'subscription')
  const subscribed = (Object.keys(SIGN_INS) as SignInHarness[]).filter(
    (one) =>
      facts.subscriptions?.includes(one) ||
      (SIGN_INS[one].kept === 'subscription' && models?.includes('subscription')),
  )
  return [
    {
      id: 'owner',
      title: '1. Owner',
      done: facts.passkey,
      says: ownerSays(facts),
    },
    {
      id: 'mode',
      title: '2. Mode',
      done: true,
      says:
        facts.mode === 'personal'
          ? 'personal: one owner, your subscriptions allowed. Team mode is not built yet'
          : 'team',
    },
    {
      id: 'address',
      title: '3. Address',
      done: !isLoopback(facts.origin) && !isQuickTunnel(facts.origin),
      says: addressSays(facts.origin, facts.tunnel ?? null),
    },
    {
      id: 'github',
      title: '4. GitHub',
      done: facts.github !== null,
      says:
        facts.github === null
          ? 'make a private GitHub App, then install it on your repositories'
          : `GitHub App ${facts.github.slug ?? facts.github.id}`,
    },
    {
      id: 'models',
      title: '5. Models',
      done: models !== null && models.length + subscribed.length > 0,
      says: withOrchestrator(
        models === null
          ? 'no node on this machine is known to the server (TADE_NODE_HOME): put keys in its keys.env'
          : models.length + subscribed.length === 0
            ? 'no model key or subscription yet: an Anthropic, OpenRouter or OpenAI key, or sign in to your Claude or ChatGPT subscription'
            : [
                keyed.length > 0 ? `keys for ${keyed.join(', ')}` : null,
                subscribed.length > 0
                  ? `subscriptions: ${subscribed.map((one) => SIGN_INS[one].title).join(', ')}`
                  : null,
              ]
                .filter((part) => part !== null)
                .join('; '),
        facts.orchestrator ?? null,
      ),
    },
    {
      id: 'sentry',
      title: '6. Sentry',
      done: facts.sentry.dsn,
      says: [
        facts.sentry.dsn
          ? 'its own trouble goes to your DSN'
          : 'no DSN: its own trouble goes nowhere',
        facts.sentry.token ? 'agents can read your issues' : 'no token for the Sentry tools',
      ].join('; '),
    },
    {
      id: 'jev',
      title: '7. Jev',
      done: facts.jev,
      says: facts.jev
        ? 'the TypeSafe key is set'
        : 'no TypeSafe key: every check takes the dearer step, and says so',
    },
    hooksStep(facts),
  ]
}

/**
 * Step 8: which sources ring at once and which only poll. Done once one rings:
 * a source nobody uses is no step left undone, and the polling goes on anyway.
 */
function hooksStep(facts: SetupFacts): SetupStep {
  const on = HOOK_SOURCES.filter((source) => facts.hooks[source])
  const named = !isLoopback(facts.origin)
  return {
    id: 'hooks',
    title: '8. Webhooks',
    done: named && on.length > 0,
    says: !named
      ? 'no public name, so no service can reach it: every watch looks on its own clock instead'
      : on.length === 0
        ? 'none yet, so nothing is heard at once: every watch looks on its own clock'
        : `${on.join(', ')} heard at once, and every watch still looks on its own clock for what a delivery missed`,
  }
}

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
  { step: SetupStepId; config: string; shape: RegExp; secret: boolean }
>
type ConfigWrite = keyof typeof WRITES

export interface SetupOptions {
  home: string
  origin: () => string
  /** This machine's node's home, where the server knows one: its keys go there. */
  nodeHome: string | null
  /** The GitHub forge that makes apps; none and the step says so. */
  forge?: () => Forge | null
  fetch?: typeof fetch
  clock?: () => number
  /** Written down, as the server's own lines. */
  append: (input: EventInput) => Promise<unknown>
  /** The owner's signed-in session, or null. */
  signedIn: (req: IncomingMessage) => string | null
  /** A challenge for the owner's passkey, set for exactly one act; null where there is no passkey. */
  challengeFor: (
    act: string,
    user?: string,
  ) => { ceremony: string; options: Record<string, unknown> } | null
  /** The owner's passkey used for exactly this act: null where it holds, or why not. */
  proveFor: (
    ceremony: string,
    assertion: unknown,
    act: string,
    user?: string,
  ) => Promise<string | null>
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
  /** The projects' environments: their states, their proposals, and the owner's Apply. None and nothing is said of them. */
  environments?: Pick<Environments, 'stateOf' | 'proposals' | 'apply' | 'dismiss'>
  /** The projects the owner's Tade has, by name; none while it is not running. */
  projects?: () => readonly string[]
  /**
   * An agent put to work out a project's environment and propose it, by the
   * owner's own Tade: the task it started. Thrown, in words, where none can be.
   */
  setupAgent?: (project: string) => Promise<string>
}

/** How this process is started again: the unit it runs in, as the user it runs as. */
function restartHere(): Restart {
  const unit = unitHere(() => readFileSync('/proc/self/cgroup', 'utf8'))
  // Asked only under the install's unit, whose user the install made, so it has a name to read.
  return restartHow(unit, unit === SERVER_UNIT_NAME ? userInfo().username : '')
}

export class Setup {
  private readonly opts: SetupOptions
  private readonly clock: () => number
  private readonly doFetch: typeof fetch
  /** The GitHub Apps being made, kept in the home so a reload, a repeat or a restart loses none. */
  private readonly makings: GithubMakings
  private readonly restart: Restart
  /** The config as the server started with it: what differs now waits on a restart (`restartPending`). */
  private readonly atStart: unknown
  private selfRestart: Promise<(() => Promise<void>) | null> | null = null

  constructor(opts: SetupOptions) {
    this.opts = opts
    this.restart = opts.restart ?? restartHere()
    this.atStart = heldIn(join(opts.home, 'config.yaml'))
    this.clock = opts.clock ?? Date.now
    this.doFetch = opts.fetch ?? globalThis.fetch.bind(globalThis)
    this.makings = new GithubMakings(opts.home, this.clock)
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
    return {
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
      models:
        nodeKeys === null
          ? null
          : (Object.keys(MODEL_ROUTES) as ModelRoute[]).filter((route) =>
              nodeKeys.has(keyVariable(route)),
            ),
      subscriptions:
        nodeKeys === null
          ? []
          : (Object.keys(SIGN_INS) as SignInHarness[]).filter((one) =>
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
      slack: { bot: token(SLACK_TOKENS.bot), app: token(SLACK_TOKENS.app) },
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

  /** The wizard's routes. True where it answered. */
  async route(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    const path = url.pathname
    if (!path.startsWith('/v1/setup')) return false
    const user = this.opts.signedIn(req)
    if (user === null) return deny(res, 401, 'not signed in')
    const method = req.method ?? 'GET'
    if (method === 'GET' && path === '/v1/setup') {
      const facts = await this.facts()
      const forge = this.opts.forge?.() ?? null
      send(res, 200, {
        // The guided Setup the desk walks (`wizard.ts`), and what waits on a restart.
        wizard: wizardOf(facts),
        mode: facts.mode,
        restart: {
          pending: restartPending(this.atStart, heldIn(this.configPath)),
          can: (await this.restarter()) !== null,
          ...this.restart,
        },
        githubInstall:
          facts.github?.slug && forge !== null
            ? forge.appInstallUrl(facts.github.slug, randomBytes(12).toString('base64url'))
            : null,
        steps: setupSteps(facts),
        routes: routesSaid(),
        signIns: (Object.keys(SIGN_INS) as SignInHarness[]).map((harness) => ({
          harness,
          title: SIGN_INS[harness].title,
        })),
        hooks: hookGuides(
          facts.origin,
          facts.hooks,
          facts.slack,
          facts.linear,
          { token: facts.notion ?? false, offered: facts.offered?.notion ?? null },
          facts.jira,
        ),
        // Every blueprint waiting for the owner's Apply, as a card draws it.
        blueprints: await this.proposalsNow(),
      })
      return true
    }
    if (method !== 'POST') return false
    const body = await bodyOf(req)
    const role = this.opts.roleOf ? this.opts.roleOf(user) : 'owner'
    if (role === null) return deny(res, 403, 'you do not use this server now')
    // Setting the server up is an owner's or an admin's; a member keeps only
    // their own key and their own seat, and a viewer nothing (design §7.1).
    const own =
      /^\/v1\/setup\/models(\/challenge|\/sign-in(\/code|\/state)?)?$/.test(path) &&
      (path !== '/v1/setup/models' || body?.mine === true)
    if (role !== 'owner' && role !== 'admin' && !(role === 'member' && own))
      return deny(
        res,
        403,
        role === 'member'
          ? 'a member keeps only their own key and their own seat: the server’s setup is an admin’s'
          : 'a viewer reads, and sets nothing up',
      )

    const challenge =
      /^\/v1\/setup\/(address|github|models|sentry|jev|hooks|restart|environments)\/challenge$/.exec(
        path,
      )
    if (challenge) {
      // The signed-in person's own passkey: a member proves their own key or seat.
      const asked = this.opts.challengeFor(`setup ${challenge[1]}`, user)
      if (asked === null) return deny(res, 409, 'you have no passkey yet')
      send(res, 200, asked)
      return true
    }
    const proved = async (step: SetupStepId | 'restart' | 'environments'): Promise<boolean> => {
      const ceremony = body?.ceremony
      if (typeof ceremony !== 'string') return false
      return (await this.opts.proveFor(ceremony, body?.assertion, `setup ${step}`, user)) === null
    }

    if (path === '/v1/setup/environments/setup') {
      // An agent started is spend, so it is the owner's press too; it only
      // ever proposes, and the Apply is another press (design §14.2).
      const start = this.opts.setupAgent
      if (!start) return deny(res, 404, 'this server starts no agents from Setup')
      if (!(await proved('environments'))) return deny(res, 403, 'not approved')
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
      // A blueprint applied or set aside is the owner's own act, with their
      // passkey for exactly it: never the orchestrator's, never an agent's,
      // which may only propose one (design §14.2). Applied only where what the
      // card was drawn against still stands (`was`).
      const environments = this.opts.environments
      if (!environments) return deny(res, 404, 'this server keeps no environments')
      if (!(await proved('environments'))) return deny(res, 403, 'not approved')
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

    if (path === '/v1/setup/restart') {
      // The owner's own act, with their passkey for exactly it: the server
      // asks the unit it runs in to start it again (`restart.ts`), and says
      // the command instead where nothing here would.
      if (!(await proved('restart'))) return deny(res, 403, 'not approved')
      const restart = await this.restarter()
      if (restart === null)
        return deny(
          res,
          409,
          [this.restart.says, this.restart.run].filter((one) => one !== null).join(' '),
        )
      try {
        await restart()
      } catch (err) {
        return deny(res, 502, err instanceof Error ? err.message : String(err))
      }
      send(res, 202, { restarting: true })
      return true
    }

    if (path === '/v1/setup/github/form') {
      if (!(await proved('github'))) return deny(res, 403, 'not approved')
      const forge = this.opts.forge?.() ?? null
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
      const forge = this.opts.forge?.() ?? null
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

    if (path === '/v1/setup/address/tunnel') {
      if (!(await proved('address'))) return deny(res, 403, 'not approved')
      const serves = this.opts.serves
      if (!serves) return deny(res, 409, 'this server has no listener for a tunnel to deliver to')
      const name = typeof body?.name === 'string' ? body.name.trim().toLowerCase() : ''
      const token = typeof body?.token === 'string' ? body.token.trim() : ''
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
          // The owner's act, approved as it begins; the code finishes it, by the handle minted here.
          if (!(await proved('models'))) return deny(res, 403, 'not approved')
          // Which vendor's binary signs in, by its harness: Claude Code's unless
          // said. The node refuses one with no sign-in of its own, in its words.
          const harness = body?.harness ?? 'claude-code'
          if (typeof harness !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(harness))
            return deny(res, 400, 'malformed')
          if (!(harness in SIGN_INS))
            return deny(res, 400, `there is no sign-in for ${harness} on the desk`)
          send(res, 200, await signIns.begin(user, harness, person))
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
        send(res, 200, { kept: true })
        return true
      } catch (err) {
        // The node's words, or the vendor's program's, its token taken out (`tailOf`).
        return deny(res, 422, err instanceof Error ? err.message : String(err))
      }
    }

    if (path === '/v1/setup/models') {
      if (!(await proved('models'))) return deny(res, 403, 'not approved')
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
      const before = readNodeKeys(keysPath(nodeHome)).has(keyVariable(name)) ? 'set' : ''
      writeNodeKey(keysPath(nodeHome), name, value)
      await this.noted(`node.${name}`, before, 'set', user)
      send(res, 200, { kept: true, tried: one.tried !== null })
      return true
    }

    const step = /^\/v1\/setup\/(sentry|jev|hooks)$/.exec(path)?.[1] as
      | 'sentry'
      | 'jev'
      | 'hooks'
      | undefined
    if (step) {
      if (!(await proved(step))) return deny(res, 403, 'not approved')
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
      // The extensions read their keys as the server's Tade opens, so a key
      // kept here is used from the next start, and the answer says how to get one.
      send(res, 200, {
        kept: writes.map(([name]) => name),
        applies: 'the next time the server starts',
        restart: this.restart,
      })
      return true
    }
    return false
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
