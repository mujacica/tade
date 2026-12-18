import { join } from 'node:path'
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
// beside its box and whose tools run in it (`outside`). Claude Code, Codex and pi
// ran inside boxes once, on their vendors' subscriptions; they are gone, and
// until a durable agent can reach a subscription from beside its box, a boxed
// agent runs on a key the node keeps. The sign-in a box ran for one of them
// (`SignInWay`) is kept for that, and no harness declares one today.
//
// **Nothing here is a key.** A key route's harness is handed a base URL and a
// placeholder, and the node's egress proxy attaches the key outside the box.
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

export const BOXED_HARNESSES: Readonly<Record<string, BoxedHarness>> = {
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
