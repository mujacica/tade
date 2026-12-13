// A machine somebody else's cloud lends for half an hour (design §10.3, §10.6):
// the port the install test makes its VM through.
//
// R1–R3 as anywhere in Tade: an interface, a registry by name, no vendor's
// words in a method, and what a provider cannot do declared with why. The
// test itself reaches into a machine over ssh, which every provider gives, so
// the port is only what a cloud must do: lend one, say where it is, take it
// back, and list what is still lent under our label — the last so a run that
// died before its `finally` is reaped by the next one rather than billed for
// a month.

/** What a machine is made from. */
export interface MachineSpec {
  /** Unique per run; also what a person sees in the cloud's console. */
  name: string
  /** cloud-init user-data, as a `#cloud-config` document. */
  userData: string
  /** The ssh public key the test signs in with, generated for this run alone. */
  sshKey: string
  /** The image, in the provider's words — an option a person passes through. */
  image: string
  /** The size, in the provider's words. */
  size: string
  /** Where, in the provider's words. */
  region: string
}

/** A machine as lent: where to reach it, and what to give back. */
export interface Machine {
  id: string
  name: string
  /** Its public IPv4 address. */
  address: string
  /** When it was made, ms. */
  made: number
}

export interface VmCapabilities {
  /** Whether `serial` reads the machine's console, where ssh never came up. */
  serial: boolean
  why: Partial<Record<'serial', string>>
}

/** Every machine this test makes carries this label, so a leftover can be found. */
export const LABEL = 'tade-cloud-test'

export interface CloudVm {
  readonly name: string
  readonly capabilities: VmCapabilities
  /**
   * Lend a machine and answer once it is running and has an address. Waits
   * at most `within` ms; a machine made and not running by then is given
   * back before this throws, so a refusal leaves nothing lent.
   */
  create(spec: MachineSpec, within: number): Promise<Machine>
  /** Give it back, and whatever was made for it (its key). Safe to call twice. */
  destroy(machine: Machine): Promise<void>
  /** Every machine still lent under `LABEL`. */
  lent(): Promise<Machine[]>
  /** The console's last lines, where `capabilities.serial`. */
  serial?(machine: Machine): Promise<string>
}

/** How a provider is made, by the environment it reads its credential from. */
export type VmFactory = (env: Readonly<Record<string, string | undefined>>) => CloudVm

/** How old a lent machine must be before a later run reaps it: past any run's whole life. */
export const LEFT_OVER_MS = 2 * 60 * 60 * 1000

/** The machines a later run should give back: ours, and older than any run lasts. */
export function leftOver(lent: readonly Machine[], now: number): Machine[] {
  return lent.filter((one) => now - one.made > LEFT_OVER_MS)
}
