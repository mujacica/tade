import { Hetzner } from './hetzner.ts'
import { ScriptedVm } from './scripted.ts'
import type { VmFactory } from './vm.ts'

/** Every cloud the install test can borrow a machine from, by name (R1). */
export const VM_PROVIDERS: Readonly<Record<string, VmFactory>> = {
  hetzner: (env) => new Hetzner({ token: env.HCLOUD_TOKEN }),
  scripted: () => new ScriptedVm(),
}

/** What each provider is made with, by default, in its own words. */
export const VM_DEFAULTS: Readonly<
  Record<string, { image: string; size: string; region: string }>
> = {
  // Two dedicated-ish vCPUs and 4 GB: the smallest Tade's install and one box
  // fit in, at a few cents for the half hour.
  hetzner: { image: 'ubuntu-24.04', size: 'cx22', region: 'fsn1' },
  scripted: { image: 'any', size: 'any', region: 'any' },
}
