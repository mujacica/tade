import { join } from 'node:path'
import type { BoxRoute } from '@tade/egress'
import type { LaunchSpec, WorkerSpec } from '@tade/harnesses-core'
import { DurableAdapter, runSocket } from '@tade/harnesses-durable'
import {
  BOXED_HARNESSES,
  type BoxedAt,
  type BoxedHarness,
  CLAUDE_SIGN_IN,
  type SignInWay,
} from '../../src/harnesses.ts'

// A vendor's own binary in a box, declared by the tests: a harness a test can make say and do
// what it needs to — a sign-in of its own (`signIns`), a subscription (`subscriptions`) — where
// Tade's own agent (`BOXED_HARNESSES.durable`) is a real model's.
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
    return {
      command,
      args: [...args, spec.prompt ?? ''],
      env: {
        ...this.extra(this.at.route),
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
    /** Its sign-ins, by the account's name. */
    signIns?: Readonly<Record<string, SignInWay>>
    subscriptions?: readonly string[]
  } = {},
): BoxedHarness {
  return {
    routes: ['anthropic', 'openrouter', 'subscription'],
    why: 'the vendor’s binary reaches its own vendor’s models only',
    subscriptions: opts.subscriptions ?? ['anthropic'],
    lent: ['anthropic', 'openrouter'],
    env: () => ({ IS_SANDBOX: '1' }),
    files: () => ({}),
    adapter: (at) =>
      new VendorAdapter(
        at,
        opts.program ?? ['sh', '-c', 'echo vendor; cat'],
        opts.env ?? (() => ({})),
      ),
    ...(opts.signIns ? { signIns: opts.signIns } : {}),
  }
}

/**
 * `claude setup-token`'s way, as Tade's own agent declares it (`CLAUDE_SIGN_IN`), running the
 * test's own fake in its place.
 */
export function setupToken(argv: readonly string[]): SignInWay {
  return { ...CLAUDE_SIGN_IN, argv }
}

/** Tade's own harnesses and the vendor's, as a node in these tests is given them. */
export function withVendor(vendor: BoxedHarness = vendorHarness()): Record<string, BoxedHarness> {
  return { ...BOXED_HARNESSES, [VENDOR]: vendor }
}
