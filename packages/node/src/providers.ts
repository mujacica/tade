import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Declared } from '@tade/core/programs'
import type { SandboxProvider } from '@tade/sandboxes-core'
import { FirecrackerProvider } from '@tade/sandboxes-firecracker'
import { GvisorProvider } from '@tade/sandboxes-gvisor'
import { NoneProvider } from '@tade/sandboxes-none'

// Every sandbox provider a node can run boxes with, by name (R1): call sites
// name one and never `new` it. `none` contains nothing and says so; it is for
// a node somebody trusts and for tests.

export interface ProviderOpening {
  /** The node's folder for this provider's boxes. */
  root: string
  /** How long a box's start may take, where a provider's start can hang; the provider's own unless said. */
  startMs?: number
}

export const SANDBOX_PROVIDERS: Readonly<
  Record<string, (opts: ProviderOpening) => SandboxProvider>
> = {
  firecracker: (opts) =>
    new FirecrackerProvider({
      root: opts.root,
      ...(opts.startMs === undefined ? {} : { startMs: opts.startMs }),
    }),
  gvisor: (opts) => new GvisorProvider({ root: opts.root, startMs: opts.startMs }),
  none: (opts) => new NoneProvider({ root: opts.root }),
}

/**
 * The provider `tade node run` takes its boxes from unless `--provider` names
 * another. gVisor, on every machine: Firecracker replaces it on KVM nodes only
 * if its bench (`@tade/sandboxes-firecracker`'s `bench/`, `decide.ts`) brings
 * Tade's suite under 1.5× runc and passes the six tests that fail under
 * gVisor — and only once a Firecracker box can be shown folders live, which
 * its agents' supervision needs (`canRunAgents`).
 */
export const DEFAULT_PROVIDER = 'gvisor'

/**
 * Why a node can run no agent in this provider's boxes, or null where it can:
 * an agent's supervision — its harness's channel socket, the files it is
 * launched with, its checkout — reaches it through folders the node shows its
 * box live (`SandboxSpec.shared`), so a provider that cannot show one
 * (`capabilities.share`) can make boxes but not run agents in them.
 */
export function canRunAgents(provider: SandboxProvider): string | null {
  if (provider.capabilities.share === 'live') return null
  return `${provider.name} cannot run an agent: an agent's supervision needs folders shown to its box live, and ${provider.capabilities.why.share ?? 'it says it cannot show any'}`
}

/**
 * What every sandbox provider says it runs, in the shape the other ports'
 * declarations are folded in (`programsNeeded`, as `also`): so runsc is a row
 * on the Programs list a person reads, like tmux or gh, rather than a
 * declaration nothing folds in.
 *
 * In use where a node has been linked in `home` — its `master` folder is
 * there — and the provider is the one it runs with: the install script runs
 * `tade node run` with no `--provider`. A folder this user cannot read is a
 * node that is not theirs to set up, which reads the same as none. Each is
 * constructed only to read its declaration, in a `boxes` folder it does not
 * make.
 */
export function sandboxesDeclared(home: string): Declared[] {
  const linked = existsSync(join(home, 'master'))
  return Object.entries(SANDBOX_PROVIDERS).map(([id, make]) => ({
    what: `the ${id} sandbox`,
    inUse: linked && id === DEFAULT_PROVIDER,
    programs: make({ root: join(home, 'boxes') }).programs ?? [],
  }))
}

export function openProvider(name: string, opts: ProviderOpening): SandboxProvider {
  const make = SANDBOX_PROVIDERS[name]
  if (!make) {
    throw new Error(
      `there is no sandbox provider called ${name}: there is ${Object.keys(SANDBOX_PROVIDERS).join(', ')}`,
    )
  }
  return make(opts)
}
