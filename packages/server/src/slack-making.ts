import { randomBytes } from 'node:crypto'
import { chmodSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { findSecret, loadConfig } from '@tade/core'
import { HOOK_SECRETS } from '@tade/core/hooks'
import { SLACK_TOKENS } from '@tade/core/slack-tokens'
import { SlackApi, slackManifest } from '@tade/integrations-slack'

// Slack in one press (`server-setup-simple.md` §2.1): the server makes its own
// Slack app from its manifest with the person's App Configuration Token — the
// one paste, once per workspace — then sends the browser to Slack's Allow, and
// keeps what comes back itself: the signing secret and client secret from
// `apps.manifest.create`, the bot token from `oauth.v2.access`, and whoever
// pressed Allow linked as themselves (`authed_user`).
//
// **Kept in the server's home, `0600`, like `github-making.ts`**: the word
// (`state`) minted for this desk session lives ten minutes, is spent once, and
// says whose it is, so the return links the person who started it and nobody
// else. The configuration token's refresh token is kept as a key
// (`slack_config_refresh`), because it can only change Tade's own app: with it
// the server updates its app itself when its address changes.
//
// **Unproven until made against real Slack** (Amir's rule: tests use the fake):
// whether Slack checks the events URL during `apps.manifest.create`, before the
// server holds the signing secret it hands back. The door answers 404 until it
// does, so where Slack checks, the first press is refused in Slack's words and
// the second finds the URL answering.

/** How long a press may take, from Make the app to Slack sending the browser back after Allow. */
export const SLACK_MAKING_MS = 10 * 60_000

/** The file in the server's home the makings are kept in. */
export const SLACK_MAKING_FILE = 'slack-making.json'

/** The scopes the person is asked to Allow: the bot's own, from the manifest. */
const SLACK_AUTHORIZE = 'https://slack.com/oauth/v2/authorize'

/** What the server keeps of an app it made, before Allow: never a token. */
interface Making {
  until: number
  /** The desk user who pressed it: who Allow links. */
  user: string
  /** Slack's app, once `apps.manifest.create` made it. */
  app?: string
  client?: string
  /** Whether the return was spent: answered once, and the same again for a reload. */
  done?: SlackAllowed
}

/** What making the app answers the desk with: where to send the browser for Allow. */
export interface SlackMade {
  app: string
  allow: string
}

/** What the return after Allow came to. */
export interface SlackAllowed {
  team: string
  workspace: string
  /** `slack:<team>:<user>`, linked to whoever pressed Make the app; null where Slack named nobody. */
  linked: string | null
  /**
   * The live check (`server-setup-simple.md` §2.2): the bot token answered
   * (`auth.test`), and Tade said hello in the DM of whoever allowed it; each
   * null where it was not proved, with why in `unproved`. A check nobody ran is
   * never a check that passed.
   */
  proved: { token: boolean; dm: boolean; unproved: string | null }
}

/** What the maker keeps through the one write path, by what it is. */
export interface SlackKeeping {
  /** Keep a credential at a config path (`setup.ts`'s `keep`), written down without its value. */
  keep(path: string, value: string): Promise<void>
  /** Link a person on the server to an identity on a platform (`people.yaml`). */
  link(user: string, identity: string): Promise<unknown>
}

export interface SlackMakingOptions {
  home: string
  origin: () => string
  clock: () => number
  fetch?: typeof fetch
  /** Slack's Web API, where a test hands the fake's. */
  api?: string
  keeping: SlackKeeping
}

/** The config paths what Slack hands back is kept at, out of the tables every reader reads them by. */
export const SLACK_KEPT = {
  signing: `extensions.intake.${HOOK_SECRETS.slack.key}`,
  bot: `extensions.intake.${SLACK_TOKENS.bot.key}`,
  clientId: `extensions.intake.${SLACK_TOKENS.clientId.key}`,
  appId: `extensions.intake.${SLACK_TOKENS.appId.key}`,
  clientSecret: `extensions.intake.${SLACK_TOKENS.clientSecret.key}`,
  refresh: `extensions.intake.${SLACK_TOKENS.refresh.key}`,
} as const

/** A refusal said in a person's words, for under the press. */
export class SlackMakingRefused extends Error {}

export class SlackMakings {
  private readonly opts: SlackMakingOptions
  private readonly path: string
  private readonly api: SlackApi

  constructor(opts: SlackMakingOptions) {
    this.opts = opts
    this.path = join(opts.home, SLACK_MAKING_FILE)
    this.api = new SlackApi({
      ...(opts.api ? { url: opts.api } : {}),
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
    })
  }

  /**
   * Make Tade's own Slack app with the person's App Configuration Token: its
   * manifest (`slackManifest`, Socket Mode off, every URL on this origin and
   * `redirect_urls` back here), its secrets kept, and where Allow is.
   */
  async make(user: string, token: string, refresh: string | null): Promise<SlackMade> {
    const origin = this.opts.origin()
    if (!origin.startsWith('https://'))
      throw new SlackMakingRefused(
        'Slack sends its events to a public https address: give this server a name first (Address)',
      )
    if (!/^xoxe\.xox[ap]-\S{10,}$/.test(token))
      throw new SlackMakingRefused(
        'that is not an App Configuration Token: it starts xoxe.xoxp-, under Your App Configuration Tokens on api.slack.com/apps',
      )
    const manifest = slackManifest({
      name: 'Tade',
      handle: 'tade',
      command: '/tade',
      ingress: 'webhook',
      origin,
    })
    let made: Record<string, unknown>
    try {
      made = await this.api.call('apps.manifest.create', token, { manifest })
    } catch (cause) {
      throw new SlackMakingRefused(slackSaid(cause))
    }
    const app = String(made.app_id ?? '')
    const credentials = (made.credentials ?? {}) as Record<string, unknown>
    const signing = String(credentials.signing_secret ?? '')
    const client = String(credentials.client_id ?? '')
    const secret = String(credentials.client_secret ?? '')
    if (!app || !signing || !client || !secret)
      throw new SlackMakingRefused('Slack made the app but did not hand back its credentials')
    // The secrets first, so the door checks Slack's deliveries from here on.
    await this.opts.keeping.keep(SLACK_KEPT.signing, signing)
    await this.opts.keeping.keep(SLACK_KEPT.clientId, client)
    await this.opts.keeping.keep(SLACK_KEPT.appId, app)
    await this.opts.keeping.keep(SLACK_KEPT.clientSecret, secret)
    if (refresh) await this.opts.keeping.keep(SLACK_KEPT.refresh, refresh)
    const state = randomBytes(18).toString('base64url')
    const kept = this.read()
    kept[state] = { until: this.opts.clock() + SLACK_MAKING_MS, user, app, client }
    this.write(kept)
    const scopes = (
      ((manifest.oauth_config as Record<string, unknown>).scopes as { bot: string[] }).bot ?? []
    ).join(',')
    const allow = `${SLACK_AUTHORIZE}?${new URLSearchParams({
      client_id: client,
      scope: scopes,
      redirect_uri: `${origin}/hooks/slack/oauth`,
      state,
    })}`
    return { app, allow }
  }

  /**
   * Slack's return after Allow, with its `code` under `state`: exchanged once
   * (`oauth.v2.access`), the bot token kept, and whoever allowed it linked to
   * the desk person who pressed Make the app. A repeat is answered the same.
   */
  async allowed(state: string, code: string): Promise<SlackAllowed> {
    const kept = this.read()
    const making = kept[state]
    if (!making || making.until < this.opts.clock())
      throw new SlackMakingRefused(
        'this server sent Slack no such word, or it was more than ten minutes ago: press Add to Slack again',
      )
    if (making.done) return making.done
    const client = making.client ?? ''
    const secret = await this.secretFrom()
    if (!client || !secret)
      throw new SlackMakingRefused('the app’s client secret is not kept: press Add to Slack again')
    let got: Record<string, unknown>
    try {
      got = await this.api.call('oauth.v2.access', '', {
        client_id: client,
        client_secret: secret,
        code,
        redirect_uri: `${this.opts.origin()}/hooks/slack/oauth`,
      })
    } catch (cause) {
      throw new SlackMakingRefused(slackSaid(cause))
    }
    const bot = String(got.access_token ?? '')
    if (!bot.startsWith('xoxb-')) throw new SlackMakingRefused('Slack handed back no bot token')
    const team = (got.team ?? {}) as Record<string, unknown>
    const authed = (got.authed_user ?? {}) as Record<string, unknown>
    await this.opts.keeping.keep(SLACK_KEPT.bot, bot)
    const teamId = String(team.id ?? '')
    const person = typeof authed.id === 'string' && authed.id !== '' ? authed.id : null
    // The desk session proves one end and Slack's OAuth the other: linked as themselves.
    const linked = person && teamId ? `slack:${teamId}:${person}` : null
    if (linked) await this.opts.keeping.link(making.user, linked)
    const done = {
      team: teamId,
      workspace: String(team.name ?? ''),
      linked,
      proved: await this.check(bot, person),
    }
    const now = this.read()
    now[state] = { ...making, done }
    this.write(now)
    return done
  }

  /**
   * Tade's own app set to the manifest of this server as it is now — its
   * address moved, or a release added an event or a scope — with the refresh
   * token kept at Add to Slack: rotated for a configuration token
   * (`tooling.tokens.rotate`), the new refresh token kept, then
   * `apps.manifest.update`. Throws in words where there is nothing to do it with.
   */
  async update(): Promise<{ app: string }> {
    const origin = this.opts.origin()
    const intake = await this.intake()
    const app = intake.app
    const refresh = intake.refresh
    if (!app || !refresh)
      throw new SlackMakingRefused(
        'this server did not make its Slack app, or keeps no refresh token for it: press Add to Slack once',
      )
    let rotated: Record<string, unknown>
    try {
      rotated = await this.api.call('tooling.tokens.rotate', '', { refresh_token: refresh })
    } catch (cause) {
      throw new SlackMakingRefused(slackSaid(cause))
    }
    const token = String(rotated.token ?? '')
    const next = String(rotated.refresh_token ?? '')
    if (next) await this.opts.keeping.keep(SLACK_KEPT.refresh, next)
    const manifest = slackManifest({
      name: 'Tade',
      handle: 'tade',
      command: '/tade',
      ingress: 'webhook',
      origin,
    })
    try {
      await this.api.call('apps.manifest.update', token, { app_id: app, manifest })
    } catch (cause) {
      throw new SlackMakingRefused(slackSaid(cause))
    }
    return { app }
  }

  /** Tade's own app and its refresh token, as the config has them now. */
  private async intake(): Promise<{ app: string; refresh: string }> {
    const loaded = await loadConfig(join(this.opts.home, 'config.yaml'))
    const settings = loaded.ok ? loaded.config.extensions.intake : undefined
    const read = (one: { key: string; env: readonly string[] }) =>
      findSecret({ settings, key: one.key, env: process.env, variables: one.env })?.value.trim() ??
      ''
    return { app: read(SLACK_TOKENS.appId), refresh: read(SLACK_TOKENS.refresh) }
  }

  /**
   * The live check: the bot token asked who it is, and a hello said in the DM
   * of whoever allowed it — that the token works and Tade can speak there.
   * That events and buttons come back is proved by the first message and the
   * first press, which the row says once they do (`pressed`).
   */
  private async check(bot: string, person: string | null): Promise<SlackAllowed['proved']> {
    try {
      await this.api.call('auth.test', bot)
    } catch (cause) {
      return {
        token: false,
        dm: false,
        unproved: `the bot token was not taken: ${slackSaid(cause)}`,
      }
    }
    if (person === null)
      return { token: true, dm: false, unproved: 'Slack named nobody who allowed it' }
    try {
      const opened = await this.api.call('conversations.open', bot, { users: person })
      const channel = String((opened.channel as { id?: unknown } | undefined)?.id ?? '')
      await this.api.call('chat.postMessage', bot, {
        channel,
        text: 'Tade is connected. Mention me in a channel or write to me here.',
      })
      return { token: true, dm: true, unproved: null }
    } catch (cause) {
      return {
        token: true,
        dm: false,
        unproved: `Tade could not say hello in your DM: ${slackSaid(cause)}`,
      }
    }
  }

  /** The client secret as the config has it now, read where it was kept. */
  private async secretFrom(): Promise<string> {
    const loaded = await loadConfig(join(this.opts.home, 'config.yaml'))
    return (
      findSecret({
        settings: loaded.ok ? loaded.config.extensions.intake : undefined,
        key: SLACK_TOKENS.clientSecret.key,
        env: process.env,
        variables: SLACK_TOKENS.clientSecret.env,
      })?.value.trim() ?? ''
    )
  }

  private read(): Record<string, Making> {
    let text: string
    try {
      text = readFileSync(this.path, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {}
      throw err
    }
    const read = JSON.parse(text) as Record<string, Making>
    const now = this.opts.clock()
    return Object.fromEntries(Object.entries(read).filter(([, one]) => one.until >= now))
  }

  private write(kept: Record<string, Making>): void {
    const order = Object.keys(kept)
    while (order.length > 8) delete kept[order.shift() as string]
    const temp = `${this.path}.${process.pid}.tmp`
    writeFileSync(temp, `${JSON.stringify(kept, null, 2)}\n`, { mode: 0o600 })
    chmodSync(temp, 0o600)
    renameSync(temp, this.path)
  }
}

/** Slack's refusal in a person's words, its own word kept for Details. */
function slackSaid(cause: unknown): string {
  const word = cause instanceof Error ? cause.message : String(cause)
  if (/invalid_auth|token_expired|not_authed/.test(word))
    return `Slack did not take that token: make a new App Configuration Token (they last 12 hours) — ${word}`
  if (/invalid_manifest/.test(word)) return `Slack refused the app’s manifest — ${word}`
  if (/invalid_code|code_already_used/.test(word))
    return `Slack’s Allow ran out or was used already: press Add to Slack again — ${word}`
  return word
}
