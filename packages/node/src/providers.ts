import type { SandboxProvider } from '@tade/sandboxes-core'
import { GvisorProvider } from '@tade/sandboxes-gvisor'
import { NoneProvider } from '@tade/sandboxes-none'

// Every sandbox provider a node can run boxes with, by name (R1): call sites
// name one and never `new` it. `none` contains nothing and says so; it is for
// a node somebody trusts and for tests.

export interface ProviderOpening {
  /** The node's folder for this provider's boxes. */
  root: string
}

export const SANDBOX_PROVIDERS: Readonly<
  Record<string, (opts: ProviderOpening) => SandboxProvider>
> = {
  gvisor: (opts) => new GvisorProvider({ root: opts.root }),
  none: (opts) => new NoneProvider({ root: opts.root }),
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
