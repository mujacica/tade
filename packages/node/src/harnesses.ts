import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { type BoxRoute, PLACEHOLDER, subscriptionOf } from '@tade/egress'
import { ClaudeAdapter } from '@tade/harnesses-claude'
import { CodexAdapter, toml } from '@tade/harnesses-codex'
import type { RunId, WorkerAdapter } from '@tade/harnesses-core'
import { DurableAdapter } from '@tade/harnesses-durable'
import { PiAdapter } from '@tade/harnesses-pi'

// How each harness runs in a box (design §7.3, §12.2), by its name (R1): what
// it needs in its environment beyond its route's (`boxEnv`), the files it reads
// its configuration from, and **its own adapter** — the same `WorkerAdapter`
// that runs it on the host, which says the line that launches it and supervises
// it: its hooks, its gate, the signals the workbench reads, and what it spent.
//
// **Nothing here is a key.** A key route's harness is handed a base URL and a
// placeholder, and the node's egress proxy attaches the key outside the box. A
// subscription is used only through the unmodified vendor binary (§1.6), so
// only a harness that *is* that binary declares the `subscription` route, and
// names its vendor (`subscription`): the box is handed its owner's long-lived
// token where the vendor has one (`claude setup-token`), and otherwise the
// vendor's route, whose current access token the node attaches outside it.
//
// **Supervision is carried into the box by a folder** (`at.folder`), the node's,
// which the box sees at the same path (`SandboxSpec.shared`): the adapter
// writes the files its harness is launched with there and listens on its
// channel's socket there, and the harness inside writes its own record there
// — Claude Code its config folder and transcripts, Codex its home and threads,
// pi its agent folder — so
// the adapter on the node reads what it would read on the host, at the path
// it would read it. Nothing the adapter writes is anywhere else, and nothing
// of the node's environment reaches the harness (`env: {}`): a box's
// environment is its spec's.

/** Where a harness's adapter runs for a box, and what it may reach of it. */
export interface BoxedAt {
  /** The node's folder for this box's harness, which the box sees at the same path. */
  folder: string
  route: BoxRoute
  /** Whether its tool calls are gated (`TADE_APPROVALS`). */
  approvals: 'bypass' | 'policy'
  /** Words typed into the agent's lane: how anything is said to a harness that listens nowhere else. */
  type(run: RunId, text: string): Promise<void>
  onWarning(message: string): void
  /** For tests: the program the harness runs, in place of its own. */
  bin?: string
}

export interface BoxedHarness {
  /** The routes it can take, and for each it cannot, why. */
  readonly routes: readonly BoxRoute['kind'][]
  readonly why: string
  /** Its environment beyond its route's. */
  env(route: BoxRoute): Record<string, string>
  /** Files it reads, by path under its folder (`BoxedAt.folder`); `base` is where the box's relay is. */
  files(route: BoxRoute, base: string): Record<string, string>
  /** Its own adapter, everything it writes under `at.folder`. */
  adapter(at: BoxedAt): WorkerAdapter
  /**
   * The key routes this harness may be lent when it runs outside any box — a
   * server's orchestrator (`NodeAgent.lend`) — in the order a node picks among
   * those it holds a key for: only routes the harness is pointed at by its
   * environment alone (`routeEnv`), since nothing of the node's is written
   * where it runs. Never a subscription, whose token its vendor's binary would
   * have to be handed. None, and the node lends it nothing.
   */
  readonly lent?: readonly ('anthropic' | 'openrouter' | 'openai')[]
  /**
   * How its owner signs in to a subscription inside a box (design §10.2 step
   * 5), where the harness's vendor has a program of its own for that; none
   * for a harness that runs on keys only.
   */
  readonly signIn?: SignInWay
  /**
   * The vendor whose subscription this harness *is* the binary of
   * (`SUBSCRIPTIONS`): what a box on the `subscription` route is signed in
   * to, and whose credential the node keeps for its person. None for a
   * harness that runs on keys only.
   */
  readonly subscription?: string
  /**
   * Whether it runs on the node, beside its box rather than in it: its lane on
   * a tmux of the node's, and only what its tools do inside the box, through
   * the box's environment (`@tade/harnesses-durable`'s `boxed.ts`). Its model
   * is reached through the box's way out, so no model credential is ever in
   * the box. Declared, never read off its name.
   */
  readonly outside?: boolean
}

/**
 * A subscription signed in to by the vendor's own program, run unmodified in
 * a box of its own (`NodeAgent.signIn`): it prints a link the person opens on
 * their own device, and what it signs in to is kept by the node — never the
 * server, the desk or the box after it ends. Two shapes, as the vendors' own
 * programs are:
 *
 * - **a printed token** (`claude setup-token`): the page gives the person a
 *   code, which is typed back into the program, and it prints a token;
 * - **a device sign-in** (`codex login --device-auth`): it prints a one-time
 *   code for the person to enter on the page, is given nothing back, and
 *   writes its sign-in into its home (`SignInHome`) once they have.
 */
export type SignInWay = SignInCommon &
  (
    | {
        /** What the token it prints looks like. */
        token: RegExp
        userCode?: undefined
        home?: undefined
      }
    | {
        token?: undefined
        /** What the one-time code it prints for the person to enter on the vendor's page looks like. */
        userCode: RegExp
        home: SignInHome
      }
  )

interface SignInCommon {
  /** The vendor it signs in to: whose subscription what it signs in to is kept as (`subscriptionSecret`). */
  vendor: string
  /** The program, as run in the box. */
  argv: readonly string[]
  /** Its environment beyond the box's way out. */
  env: Readonly<Record<string, string>>
  /** The vendor's hosts it reaches, as `host:443`: the box's tunnels, and nothing else. */
  hosts: readonly string[]
  /** Where the link a person is handed may point: one of these, or a name under one. */
  linkHosts: readonly string[]
  /**
   * What it shows when its vendor refused the code, read in its screen's
   * words (`screenOf`): its first group, where it has one, is why. A program
   * that waits on a refusal rather than ending is said at once, not when the
   * token's wait runs out.
   */
  refused?: RegExp
}

/**
 * Where a program that prints no token keeps what it signed in to: a folder
 * the node makes for it and shows its box, read once the program has finished
 * and gone with the box. What is in its `credential` file is what the node
 * keeps, as one line, and only where the vendor's credential port can read it
 * (`REFRESHABLE`).
 */
export interface SignInHome {
  /** The variable the program reads its home from. */
  variable: string
  /** Files it is given there, by path: what makes it keep its sign-in in a file, where it has a choice. */
  files: Readonly<Record<string, string>>
  /** The file it writes its sign-in to, by path in its home. */
  credential: string
}

/** Claude Code's config folder for a box: its sign-in state, settings, transcripts. */
export const claudeConfig = (folder: string) => join(folder, 'claude')

/** pi's agent folder for a box (`PI_CODING_AGENT_DIR`): its model catalog and sessions. */
export const piAgentDir = (folder: string) => join(folder, 'pi')

/** Codex's home for a box (`CODEX_HOME`): its config, its sign-in and its threads. */
export const codexHome = (folder: string) => join(folder, 'codex')

/** The model provider a boxed Codex is told to use, by its name in `config.toml`. */
const CODEX_PROVIDER = 'tade'

/**
 * Where a boxed Codex's provider is, at the proxy: the OpenAI route on a key,
 * and on its owner's ChatGPT subscription the vendor's route
 * (`SUBSCRIPTIONS.openai`), whose current access token the node attaches.
 */
function codexBase(route: BoxRoute, base: string): string {
  if (route.kind !== 'subscription') return `${base}/openai/v1`
  const held = subscriptionOf(route.vendor)
  if (held.held !== 'proxy')
    throw new Error(`Codex cannot run on a subscription to ${route.vendor}: ${CODEX_WHY}`)
  return `${base}/${held.route}`
}

const CODEX_WHY =
  'Codex runs on an OpenAI key, through the proxy’s OpenAI route, or its owner’s ChatGPT subscription'

export const BOXED_HARNESSES: Readonly<Record<string, BoxedHarness>> = {
  'claude-code': {
    routes: ['anthropic', 'openrouter', 'subscription'],
    why: 'Claude Code reaches Claude models only: Anthropic, OpenRouter’s Anthropic API, or its owner’s subscription',
    subscription: 'anthropic',
    // `ANTHROPIC_BASE_URL` and a key or bearer: all Claude Code needs to be pointed at a route.
    lent: ['anthropic', 'openrouter'],
    env: () => ({
      // A box's user is root inside, which is the node's own unprivileged
      // user outside (rootless runsc cannot map another uid), and Claude Code
      // refuses to skip its own permission prompts as root unless told it is
      // in a sandbox. It is: this is the box.
      IS_SANDBOX: '1',
    }),
    files: () => ({}),
    adapter: (at) => {
      // Its account folder, made: the adapter marks its first run done and
      // the box's folder trusted in it before it starts (`trustFolder`), and
      // where there is no folder to write that in, Claude Code stops at its
      // first screen — the theme — with nobody there to choose one.
      const configDir = claudeConfig(at.folder)
      mkdirSync(configDir, { recursive: true, mode: 0o700 })
      return new ClaudeAdapter({
        runDir: join(at.folder, 'run'),
        socketDir: at.folder,
        configDir,
        bin: at.bin ?? 'claude',
        approvals: at.approvals,
        env: {},
        type: at.type,
        onWarning: at.onWarning,
        // On a key route its key is the proxy's placeholder, printed by a
        // helper: the launch line drops a key handed in the environment, and
        // Claude Code asks a person before using one given that way. On a
        // subscription its token is in the box's environment, which is how
        // the unmodified binary takes it.
        ...(at.route.kind === 'subscription'
          ? {}
          : {
              account: {
                name: 'box',
                dir: configDir,
                kind: 'api-key' as const,
                key: `printf %s ${PLACEHOLDER}`,
              },
            }),
      })
    },
    // `claude setup-token`: the year-long token its terms allow into the
    // unmodified binary (§1.6), made by that binary. It prints a link to
    // claude.ai, takes the code the page there shows, and exchanges it with
    // Anthropic's console; the hosts are every name Anthropic has served
    // those from, and a link anywhere else is never handed to a person.
    signIn: {
      vendor: 'anthropic',
      argv: ['claude', 'setup-token'],
      env: { IS_SANDBOX: '1' },
      hosts: [
        'claude.ai:443',
        'claude.com:443',
        'console.anthropic.com:443',
        'platform.claude.com:443',
        'api.anthropic.com:443',
      ],
      linkHosts: ['claude.ai', 'claude.com', 'anthropic.com'],
      token: /sk-ant-oat\d\d-[A-Za-z0-9_-]{20,}/,
      // "✘ OAuth error: That code wasn't accepted. …", then "Press Enter to retry" (2.1.337).
      refused: /OAuth error:?\s*(.+)/,
    },
  },
  pi: {
    routes: ['openrouter'],
    why: 'pi runs on keys only, through OpenRouter: a subscription is used only through its vendor’s own binary',
    env: () => ({
      // pi counts a provider as signed in by its variable; the proxy replaces it.
      OPENROUTER_API_KEY: PLACEHOLDER,
    }),
    // pi's own configuration of a provider's endpoint (`models.json`), in its
    // agent folder: its built-in OpenRouter provider, moved to the proxy's
    // OpenRouter route, whose chat completions are at `/api/v1`.
    files: (_route, base) => ({
      'pi/models.json': `${JSON.stringify(
        {
          providers: { openrouter: { baseUrl: `${base}/openrouter/api/v1`, apiKey: PLACEHOLDER } },
        },
        null,
        2,
      )}\n`,
    }),
    adapter: (at) =>
      new PiAdapter({
        runDir: join(at.folder, 'run'),
        socketDir: at.folder,
        approvals: at.approvals,
        ...(at.bin ? { bin: at.bin } : {}),
        // Its agent folder is the box's, under the shared folder, so its
        // sessions are where the adapter reads them and nothing of the node's
        // own pi is: the only variable it is given beyond the box's.
        env: { PI_CODING_AGENT_DIR: piAgentDir(at.folder) },
        sessionsRoot: join(piAgentDir(at.folder), 'sessions'),
        args: ['--provider', 'openrouter'],
        onWarning: at.onWarning,
      }),
  },
  // Tade's own agent: its Pi Durable Harness on the node, held by an agent
  // host of the box's own, and its tools in the box (`outside`). On a key the
  // node keeps, through the box's way out as the server's orchestrator is lent
  // one — never a subscription, whose token only its vendor's binary may hold.
  durable: {
    routes: ['anthropic', 'openrouter', 'openai'],
    why: 'Tade’s own agent runs on a key the node keeps, through its box’s way out: a subscription is used only through its vendor’s own binary',
    outside: true,
    env: () => ({}),
    files: () => ({}),
    adapter: (at) =>
      new DurableAdapter({
        runDir: join(at.folder, 'run'),
        socketDir: at.folder,
        approvals: at.approvals,
        // Nothing of the node's: the lane hands its agent only what the node says.
        env: {},
        onWarning: at.onWarning,
      }),
  },
  codex: {
    routes: ['openai', 'subscription'],
    why: CODEX_WHY,
    subscription: 'openai',
    env: () => ({}),
    // Codex's own configuration of where its model is (`config.toml`), in its
    // home: a provider of its own at the proxy (`codexBase`), speaking the
    // Responses API, whose key is read from `OPENAI_API_KEY` — the placeholder,
    // which the proxy strips and replaces with a key or with the owner's
    // current ChatGPT access token. A provider of its own rather than its
    // built-in `openai`, which wants a sign-in in its home before it starts —
    // and a box never holds one — and nothing it checks for itself, updates,
    // has a route.
    files: (route, base) => ({
      'codex/config.toml': [
        `model_provider = ${toml(CODEX_PROVIDER)}`,
        'check_for_update_on_startup = false',
        '',
        `[model_providers.${CODEX_PROVIDER}]`,
        `name = ${toml('Tade')}`,
        `base_url = ${toml(codexBase(route, base))}`,
        `env_key = ${toml('OPENAI_API_KEY')}`,
        `wire_api = ${toml('responses')}`,
        '',
      ].join('\n'),
    }),
    adapter: (at) => {
      const home = codexHome(at.folder)
      mkdirSync(home, { recursive: true, mode: 0o700 })
      return new CodexAdapter({
        runDir: join(at.folder, 'run'),
        socketDir: at.folder,
        bin: at.bin ?? 'codex',
        approvals: at.approvals,
        env: {},
        type: at.type,
        onWarning: at.onWarning,
        // Its home is the box's, under the shared folder, so its threads are
        // where the adapter reads them. Its key is the proxy's placeholder,
        // printed by a helper: the launch line drops a key handed in the
        // environment (`INHERITED_KEYS`) and reads an account's own.
        account: {
          name: 'box',
          dir: home,
          kind: 'api-key' as const,
          key: `printf %s ${PLACEHOLDER}`,
        },
      })
    },
    // `codex login --device-auth`, which Codex itself says to use on a machine
    // with no browser: a link to OpenAI and a one-time code the person enters
    // there, then its ChatGPT sign-in written to `auth.json` in its home —
    // refreshable, so kept by the node and never by a box (`REFRESHABLE`).
    // Told to keep it in that file rather than a keyring the box has none of.
    signIn: {
      vendor: 'openai',
      argv: ['codex', 'login', '--device-auth'],
      env: {},
      hosts: ['auth.openai.com:443'],
      linkHosts: ['openai.com'],
      userCode: /\b[A-Z0-9]{4,}-[A-Z0-9]{4,}\b/,
      home: {
        variable: 'CODEX_HOME',
        files: { 'config.toml': 'cli_auth_credentials_store = "file"\n' },
        credential: 'auth.json',
      },
    },
  },
}

/** A harness by name, refused with why where it cannot take this route. */
export function boxedHarness(
  name: string,
  route: BoxRoute['kind'],
  registry: Readonly<Record<string, BoxedHarness>> = BOXED_HARNESSES,
): BoxedHarness {
  const harness = registry[name]
  if (!harness) {
    throw new Error(
      `there is no harness called ${name} to run in a box: there is ${Object.keys(registry).join(', ')}`,
    )
  }
  if (!harness.routes.includes(route) || (route === 'subscription' && !harness.subscription)) {
    throw new Error(`${name} cannot run on the ${route} route: ${harness.why}`)
  }
  return harness
}
