import { join } from 'node:path'
import type { BoxRoute } from '@tade/egress'
import type { LaunchSpec, WorkerSpec } from '@tade/harnesses-core'
import { DurableAdapter, runSocket } from '@tade/harnesses-durable'
import {
  BOXED_HARNESSES,
  type BoxedAt,
  type BoxedHarness,
  type SignInWay,
} from '../../src/harnesses.ts'

// A vendor's own binary in a box, declared by the tests: the shape a subscription is used through
// (`BoxedHarness.subscription`, `signIn`), which no harness Tade ships declares since Pi Durable
// became the only one — Tade's own agent runs beside its box on a key the node keeps
// (`BOXED_HARNESSES.durable`). The node's code for a vendor's subscription is still there, for
// when a durable agent reaches one, and these tests keep it covered.
//
// Its supervision is a real channel (the durable adapter's, at the socket a run is told), and what
// it runs is the test's `program`: a stand-in that speaks that channel as a harness does.

/** The vendor's binary's name, as a start names its harness. */
export const VENDOR = 'vendor'

/** The adapter of a vendor's binary: durable's supervision, launching `program` in its place. */
class VendorAdapter extends DurableAdapter {
  private readonly at: BoxedAt
  private readonly program: readonly string[]
  private readonly extra: (route: BoxRoute) => Readonly<Record<string, string>>

  constructor(
    at: BoxedAt,
    program: readonly string[],
    extra: (route: BoxRoute) => Readonly<Record<string, string>>,
  ) {
    super({
      runDir: join(at.folder, 'run'),
      socketDir: at.folder,
      approvals: at.approvals,
      env: {},
      onWarning: at.onWarning,
    })
    this.at = at
    this.program = program
    this.extra = extra
  }

  override launchSpec(spec: WorkerSpec): LaunchSpec {
    const [command = 'false', ...args] = this.program
    // A subscription's token is what the box hands the binary (`routeSecrets`): handed here, since
    // a lane is the node's own terminal now.
    const token: Record<string, string> =
      this.at.route.kind === 'subscription' && this.at.route.token
        ? { CLAUDE_CODE_OAUTH_TOKEN: this.at.route.token }
        : {}
    return {
      command,
      args: [...args, spec.prompt ?? ''],
      env: {
        ...this.extra(this.at.route),
        ...token,
        TADE_RUN_SOCKET: runSocket(this.at.folder, spec.run),
        TADE_RUN_ID: spec.run,
        TADE_TASK_ID: spec.task,
        TADE_APPROVALS: this.at.approvals,
      },
    }
  }
}

/** A vendor's binary as a boxed harness: on Anthropic's key routes and its subscription. */
export function vendorHarness(
  opts: {
    program?: readonly string[]
    /**
     * Beside its channel, what `program` is told at each launch, by its route: where its model
     * is. Its lane is a terminal of the node's, not of its box, so it is not the box's own.
     */
    env?: (route: BoxRoute) => Readonly<Record<string, string>>
    signIn?: SignInWay
    subscription?: string
  } = {},
): BoxedHarness {
  return {
    routes: ['anthropic', 'openrouter', 'subscription'],
    why: 'the vendor’s binary reaches its own vendor’s models only',
    subscription: opts.subscription ?? 'anthropic',
    lent: ['anthropic', 'openrouter'],
    env: () => ({ IS_SANDBOX: '1' }),
    files: () => ({}),
    adapter: (at) =>
      new VendorAdapter(
        at,
        opts.program ?? ['sh', '-c', 'echo vendor; cat'],
        opts.env ?? (() => ({})),
      ),
    ...(opts.signIn ? { signIn: opts.signIn } : {}),
  }
}

/**
 * `claude setup-token`'s way, as the node kept it for Claude Code: a link to claude.ai, the code
 * that page gives typed back, a token printed — the program it runs is the test's own fake.
 */
export function setupToken(argv: readonly string[]): SignInWay {
  return {
    vendor: 'anthropic',
    argv,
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
    refused: /OAuth error:?\s*(.+)/,
  }
}

/** Tade's own harnesses and the vendor's, as a node in these tests is given them. */
export function withVendor(vendor: BoxedHarness = vendorHarness()): Record<string, BoxedHarness> {
  return { ...BOXED_HARNESSES, [VENDOR]: vendor }
}
