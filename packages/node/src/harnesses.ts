import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Declared, RequiredProgram } from '@tade/core/programs'
import type { BoxRoute } from '@tade/egress'
import type { RunId, WorkerAdapter } from '@tade/harnesses-core'
import { DurableAdapter } from '@tade/harnesses-durable'

// How each harness runs in a box (design §7.3, §12.2), by its name (R1): what
// it needs in its environment beyond its route's (`boxEnv`), the files it reads
// its configuration from, and **its own adapter** — the same `WorkerAdapter`
// that runs it on the host, which says the line that launches it and supervises
// it: its gate, the signals the workbench reads, and what it spent.
//
// There is one: Tade's own agent, Pi Durable, whose Harness runs on the node
// beside its box and whose tools run in it (`outside`). It runs on a key the
// node keeps or on its person's Claude or ChatGPT subscription, signed in to on
// the node with the vendor's own program in a box of its own (`SignInWay`).
//
// **Nothing here is a key.** A harness is handed a base URL and a placeholder,
// and the node's egress proxy attaches the key — or the subscription's token,
// which the node keeps and never hands a box — outside the box.
//
// **Supervision is the node's folder** (`at.folder`): the adapter writes the
// files its harness is launched with there and listens on its channel's socket
// there, and its agent host keeps its store there. Nothing of the node's
// environment reaches the harness (`env: {}`): a box's environment is its spec's.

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
   * How its person signs in to each subscription it can run on (design §10.2
   * step 5), by the account's name — `claude`, `chatgpt` — as the desk offers
   * it: the vendor's own program, run in a box of its own. None for a harness
   * that runs on keys only.
   */
  readonly signIns?: Readonly<Record<string, SignInWay>>
  /**
   * The vendors whose subscriptions it can run on (`SUBSCRIPTIONS`), in the
   * order a box on the `subscription` route takes the first its person holds:
   * whose credential the node keeps for its person and attaches outside the
   * box. None for a harness that runs on keys only.
   */
  readonly subscriptions?: readonly string[]
  /**
   * Whether it runs on the node, beside its box rather than in it: its agent in
   * an agent host of the node's, and only what its tools do inside the box, through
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
  /** That program, declared as every program Tade runs is: the install script puts it in place. */
  program: RequiredProgram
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

/**
 * `claude setup-token`: the year-long token of a Claude Pro or Max plan, made by
 * Anthropic's own program. It prints a link to claude.ai, takes the code the
 * page there shows, and exchanges it with Anthropic's console; the hosts are
 * every name Anthropic has served those from, and a link anywhere else is
 * never handed to a person. The node keeps the token and the proxy attaches it
 * (`SUBSCRIPTIONS.anthropic`): no box ever holds it.
 */
export const CLAUDE_SIGN_IN: SignInWay = {
  vendor: 'anthropic',
  argv: ['claude', 'setup-token'],
  program: {
    command: 'claude',
    title: 'Claude Code',
    why: 'signing a person in to their Claude plan (`claude setup-token`)',
    versionArgs: ['--version'],
    optional: true,
    install: { npm: '@anthropic-ai/claude-code' },
  },
  // A box's user is root inside, and Claude Code refuses to run as root unless told it is in a sandbox. It is.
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
}

/**
 * `codex login --device-auth`, which Codex itself says to use on a machine with
 * no browser: a link to OpenAI and a one-time code the person enters there,
 * then its ChatGPT sign-in written to `auth.json` in its home — refreshable,
 * so kept by the node and never by a box (`REFRESHABLE`). Told to keep it in
 * that file rather than a keyring the box has none of.
 */
export const CHATGPT_SIGN_IN: SignInWay = {
  vendor: 'openai',
  argv: ['codex', 'login', '--device-auth'],
  program: {
    command: 'codex',
    title: 'Codex',
    why: 'signing a person in to their ChatGPT plan (`codex login --device-auth`)',
    versionArgs: ['--version'],
    optional: true,
    install: { npm: '@openai/codex' },
  },
  env: {},
  hosts: ['auth.openai.com:443'],
  linkHosts: ['openai.com'],
  userCode: /\b[A-Z0-9]{4,}-[A-Z0-9]{4,}\b/,
  home: {
    variable: 'CODEX_HOME',
    files: { 'config.toml': 'cli_auth_credentials_store = "file"\n' },
    credential: 'auth.json',
  },
}

export const BOXED_HARNESSES: Readonly<Record<string, BoxedHarness>> = {
  // Tade's own agent: its Pi Durable Harness on the node, held by an agent
  // host of the box's own, and its tools in the box (`outside`). Its model is
  // reached through the box's way out, where the proxy attaches a key the node
  // keeps or its person's subscription — Claude's token, or ChatGPT's access
  // token the node refreshed — so no model credential is in the box.
  durable: {
    routes: ['anthropic', 'openrouter', 'openai', 'subscription'],
    why: 'Tade’s own agent runs on an Anthropic, OpenRouter or OpenAI key the node keeps, or its person’s Claude or ChatGPT subscription',
    subscriptions: ['anthropic', 'openai'],
    signIns: { claude: CLAUDE_SIGN_IN, chatgpt: CHATGPT_SIGN_IN },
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
  if (
    !harness.routes.includes(route) ||
    (route === 'subscription' && !harness.subscriptions?.length)
  ) {
    throw new Error(`${name} cannot run on the ${route} route: ${harness.why}`)
  }
  return harness
}

/**
 * The accounts a person may sign in to on this node, by name, and how each is
 * signed in to: every one some harness here can run on (`signIns`). What the
 * desk offers is read from here, so it offers only what a box can use.
 */
export function signInsOf(
  registry: Readonly<Record<string, BoxedHarness>> = BOXED_HARNESSES,
): Record<string, SignInWay> {
  const out: Record<string, SignInWay> = {}
  for (const harness of Object.values(registry))
    for (const [account, way] of Object.entries(harness.signIns ?? {})) out[account] ??= way
  return out
}

/** How `account` is signed in to, refused in words where no harness here can run on it. */
export function signInWayOf(
  account: string,
  registry: Readonly<Record<string, BoxedHarness>> = BOXED_HARNESSES,
): SignInWay {
  const all = signInsOf(registry)
  const way = all[account]
  if (!way)
    throw new Error(
      `there is no ${account} sign-in here: no agent on this node runs on it, and one can be signed in to ${Object.keys(all).join(' or ') || 'nothing'}`,
    )
  return way
}

/**
 * The programs the node signs a person in with, in the shape the ports'
 * declarations are folded in (`programsNeeded`, as `also`): so `claude` and
 * `codex` are rows on the Programs list a person reads where a node is, which
 * the install script puts in place. In use where a node has been linked in
 * `home` — its `master` folder is there — as `sandboxesDeclared` reads it.
 */
export function signInsDeclared(
  home: string,
  registry: Readonly<Record<string, BoxedHarness>> = BOXED_HARNESSES,
): Declared[] {
  const linked = existsSync(join(home, 'master'))
  return Object.entries(signInsOf(registry)).map(([account, way]) => ({
    what: `the ${account} sign-in`,
    inUse: linked,
    programs: [way.program],
  }))
}
