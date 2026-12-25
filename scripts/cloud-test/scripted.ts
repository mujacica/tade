import type { CloudVm, Machine, MachineSpec, VmCapabilities } from './vm.ts'

// A cloud in memory, for the tests: it lends, lists and takes back machines
// with nothing reached, and can be told to fail where a real one has.

export interface ScriptedOptions {
  /** Refuse to make a machine, with this. */
  refuse?: string
  /** Make one that never comes up, so `create` runs out of time. */
  neverRunning?: boolean
  /** Refuse to take a machine back, with this, so it stays lent (and billed). */
  keep?: string
  /** Refuse to say what is lent, with this. */
  unlisted?: string
  /** Machines already lent, as an earlier run left them. */
  lent?: Machine[]
  now?: () => number
}

export class ScriptedVm implements CloudVm {
  readonly name = 'scripted'
  readonly capabilities: VmCapabilities = { serial: true, why: {} }
  /** What is lent now, by id. */
  readonly machines = new Map<string, Machine>()
  /** Every spec asked for, in order. */
  readonly asked: MachineSpec[] = []
  /** Every id given back, in order, twice where it was given back twice. */
  readonly destroyed: string[] = []
  private readonly opts: ScriptedOptions
  private next = 1

  constructor(opts: ScriptedOptions = {}) {
    this.opts = opts
    for (const one of opts.lent ?? []) this.machines.set(one.id, one)
  }

  async create(spec: MachineSpec, within: number): Promise<Machine> {
    this.asked.push(spec)
    if (this.opts.refuse) throw new Error(this.opts.refuse)
    const machine: Machine = {
      id: `m${this.next++}`,
      name: spec.name,
      address: `203.0.113.${this.next}`,
      made: (this.opts.now ?? Date.now)(),
    }
    this.machines.set(machine.id, machine)
    if (this.opts.neverRunning) {
      await this.destroy(machine)
      throw new Error(`${spec.name} was still starting after ${Math.round(within / 1000)} s`)
    }
    return machine
  }

  async destroy(machine: Machine): Promise<void> {
    if (this.opts.keep) throw new Error(this.opts.keep)
    this.destroyed.push(machine.id)
    this.machines.delete(machine.id)
  }

  async lent(): Promise<Machine[]> {
    if (this.opts.unlisted) throw new Error(this.opts.unlisted)
    return [...this.machines.values()]
  }

  async serial(machine: Machine): Promise<string> {
    return `console of ${machine.name}`
  }
}
