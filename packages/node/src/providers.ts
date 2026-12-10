import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Declared, RequiredProgram } from '@tade/core/programs'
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

/**
 * A provider as the registry hands it out: the port, and the programs it runs
 * on the machine, declared as every port declares them
 * (`WorkspaceDriver.programs`) so the Programs list names them
 * (`sandboxesDeclared`). Said here rather than on the port because
 * `@tade/sandboxes-core` depends on nothing of Tade's to name the type with;
 * one that runs nothing says nothing.
 */
export type DeclaringProvider = SandboxProvider & {
  readonly programs?: readonly RequiredProgram[]
}

export const SANDBOX_PROVIDERS: Readonly<
  Record<string, (opts: ProviderOpening) => DeclaringProvider>
> = {
  gvisor: (opts) => new GvisorProvider({ root: opts.root }),
  none: (opts) => new NoneProvider({ root: opts.root }),
}

/** The provider `tade node run` takes its boxes from unless `--provider` names another. */
export const DEFAULT_PROVIDER = 'gvisor'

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
