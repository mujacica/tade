import { type BoxRoute, PLACEHOLDER } from '@tade/egress'

// How each harness runs in a box (design §7.3, §12.2), by its name (R1): what
// it needs in its environment beyond its route's (`boxEnv`), the files it reads
// its configuration from, and the line that runs it on a lane of its own.
//
// **Nothing here is a key.** A key route's harness is handed a base URL and a
// placeholder, and the node's egress proxy attaches the key outside the box. A
// subscription box is handed its owner's own `claude setup-token` token, which
// the terms allow only into the unmodified vendor binary (§1.6): so only a
// harness that *is* that binary declares the `subscription` route.
//
// What is not here yet, and is said where it matters: Tade's own supervision
// of the agent inside the box — its hooks, its gate, the signals the workbench
// reads (`WorkerAdapter.supervise`). A harness's channel is a socket on the
// host today, and a box reaches only its egress socket. Until it is carried,
// an agent in a box is watched through its lane, and its spend is the proxy's.

export interface BoxedHarness {
  /** The routes it can take, and for each it cannot, why. */
  readonly routes: readonly BoxRoute['kind'][]
  readonly why: string
  /** Its environment beyond its route's. */
  env(route: BoxRoute): Record<string, string>
  /** Files it reads, by path under the box user's home; `base` is where the box's relay is. */
  files(route: BoxRoute, base: string): Record<string, string>
  /** The line that runs it: its opening instruction said once, at the end. */
  argv(launch: { prompt?: string; model?: string }): string[]
}

export const BOXED_HARNESSES: Readonly<Record<string, BoxedHarness>> = {
  'claude-code': {
    routes: ['anthropic', 'openrouter', 'subscription'],
    why: 'Claude Code reaches Claude models only: Anthropic, OpenRouter’s Anthropic API, or its owner’s subscription',
    env: () => ({
      // A box's user is root inside, which is the node's own unprivileged
      // user outside (rootless runsc cannot map another uid), and Claude Code
      // refuses to skip its own permission prompts as root unless told it is
      // in a sandbox. It is: this is the box.
      IS_SANDBOX: '1',
    }),
    files: () => ({}),
    argv: ({ prompt, model }) => [
      'claude',
      // Nobody answers a prompt inside a box, and the box is what contains it.
      '--permission-mode',
      'bypassPermissions',
      ...(model ? ['--model', model] : []),
      ...(prompt ? [prompt] : []),
    ],
  },
  pi: {
    routes: ['openrouter'],
    why: 'pi runs on keys only, through OpenRouter: a subscription is used only through its vendor’s own binary',
    env: () => ({
      // pi counts a provider as signed in by its variable; the proxy replaces it.
      OPENROUTER_API_KEY: PLACEHOLDER,
    }),
    // pi's own configuration of a provider's endpoint (`models.json`): its
    // built-in OpenRouter provider, moved to the proxy's OpenRouter route,
    // whose chat completions are at `/api/v1`.
    files: (_route, base) => ({
      '.pi/agent/models.json': `${JSON.stringify(
        {
          providers: { openrouter: { baseUrl: `${base}/openrouter/api/v1`, apiKey: PLACEHOLDER } },
        },
        null,
        2,
      )}\n`,
    }),
    argv: ({ prompt, model }) => [
      'pi',
      '--provider',
      'openrouter',
      ...(model ? ['--model', model] : []),
      ...(prompt ? [prompt] : []),
    ],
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
  if (!harness.routes.includes(route)) {
    throw new Error(`${name} cannot run on the ${route} route: ${harness.why}`)
  }
  return harness
}
