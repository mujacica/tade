import { z } from 'zod'

// What each machine a server knows of is labelled with (`machines` →
// `machined`): the server itself, its nodes, and the asker's own linked local
// Tades — each with the labels worked out on it (its OS, architecture and
// tools, `@tade/core`'s `machine-labels.ts`) and any set by hand. What a
// laptop's orchestrator reads to know where work can go (`tade_servers`).
//
// **Asked, not streamed**, like a glance: a label moves when a tool is
// installed, which is seldom. **Only to a server whose welcome says
// `machines`**, so no frame reaches one that would read it as malformed —
// and only to such a server does a place's report carry its own `labels`.

/** A label, as every report carries one: `@tade/core`'s `LABEL`. */
export const MachineLabel = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,39}$/)

/** The most labels one machine says. */
export const MACHINE_LABELS_MOST = 32

/** The most machines one answer carries. */
export const MACHINES_MOST = 64

/** One machine, as its server last heard it. */
export const MachineSaid = z.strictObject({
  name: z.string().min(1).max(80),
  /** The server answering, a node of it, or a local Tade linked to it as a place. */
  kind: z.enum(['server', 'node', 'laptop']),
  labels: z.array(MachineLabel).max(MACHINE_LABELS_MOST),
  /** Whether it is linked now; a machine that is not is as it last said. */
  live: z.boolean(),
  /** When what it said was heard, as ISO; null for the server itself, which is now. */
  asOf: z.string().max(40).nullable(),
})
export type MachineSaid = z.infer<typeof MachineSaid>

/** Every machine the asker may see, and how many more there were. */
export const MachinesNow = z.strictObject({
  machines: z.array(MachineSaid).max(MACHINES_MOST),
  more: z.int().nonnegative(),
})
export type MachinesNow = z.infer<typeof MachinesNow>

/** Machines cut to what one answer carries, each label list to its cap, and what was cut counted. */
export function fitMachines(machines: readonly MachineSaid[]): MachinesNow {
  return {
    machines: machines.slice(0, MACHINES_MOST).map((one) => ({
      ...one,
      name: one.name.slice(0, 80),
      labels: one.labels
        .filter((label) => MachineLabel.safeParse(label).success)
        .slice(0, MACHINE_LABELS_MOST),
    })),
    more: Math.max(0, machines.length - MACHINES_MOST),
  }
}
