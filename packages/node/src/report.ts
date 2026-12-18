import { access, rm, statfs, writeFile } from 'node:fs/promises'
import { availableParallelism, freemem, loadavg, totalmem } from 'node:os'
import { join } from 'node:path'
import { runProgram } from '@tade/core'
import { machineOf } from '@tade/core/machine-id'
import { memoryFreeOf } from '@tade/core/machine-memory'
import type { NodeReport } from '@tade/protocol/node'

// What a node tells its master every `REPORT_MS` (design §11): its provider
// and what it can do, its labels, how full and busy it is, the environments
// and mirrors it holds warm, its version, and whether it is draining — what
// the master's router places boxes by and what says it is alive.
//
// **Draining is the node's own word, kept in its home** (`DRAIN_FILE`), so a
// node drained for an upgrade and started again on the new version stays
// drained until somebody says otherwise: an upgrade is drain, wait for its
// agents to finish, restart, undrain — and its boxes, and the agents their
// agent hosts hold, outlive the restart either way.

/** How often a node reports (design §11: every 10 s). */
export const REPORT_MS = 10_000

/** The boxes a node takes unless told otherwise (design §10.6: at most 4 sandboxes at once). */
export const MAX_BOXES = 4

/** Where a node keeps that it is draining: present is draining. */
export const DRAIN_FILE = 'draining'

/** Whether the node in `home` is draining. */
export async function drainingIn(home: string): Promise<boolean> {
  return access(join(home, DRAIN_FILE)).then(
    () => true,
    (err: NodeJS.ErrnoException) => {
      // Only its absence is not draining; a look that failed is said by the report's caller.
      if (err.code === 'ENOENT') return false
      throw err
    },
  )
}

/** The node in `home` drained, or not: written down, so a restart keeps it. */
export async function setDraining(home: string, draining: boolean): Promise<void> {
  if (draining)
    await writeFile(join(home, DRAIN_FILE), `${new Date().toISOString()}\n`, { mode: 0o600 })
  else await rm(join(home, DRAIN_FILE), { force: true })
}

/** What the node knows of itself that is not the machine's: its provider, boxes, environments, labels. */
export interface ReportFacts {
  provider: NodeReport['provider']
  labels: readonly string[]
  maxBoxes: number
  boxes: NodeReport['boxes']
  environments: readonly string[]
  mirrors: readonly string[]
  version: string
  draining: boolean
}

/** The report, with the machine's figures read now. */
export async function reportOf(home: string, facts: ReportFacts): Promise<NodeReport> {
  // A failed look throws, and the report is not sent and is said (`sendReport`):
  // a disk taken for empty would keep every box off a node that has room.
  const fs = await statfs(home)
  const disk = fs.bavail * fs.bsize
  // On a Mac `freemem` is near none on purpose, and the router would refuse
  // every box for "too little memory free": `vm_stat` says what is in use.
  const vmStat =
    process.platform === 'darwin'
      ? await runProgram('vm_stat', [], { timeoutMs: 2_000 }).then((read) =>
          read.code === 0 ? read.stdout : null,
        )
      : null
  return {
    provider: facts.provider,
    labels: [...facts.labels],
    maxBoxes: facts.maxBoxes,
    boxes: facts.boxes,
    load: Math.round((loadavg()[0] ?? 0) * 100) / 100,
    cpus: availableParallelism(),
    memoryFree: memoryFreeOf(process.platform, totalmem(), freemem(), vmStat),
    diskFree: disk,
    environments: [...facts.environments].slice(0, 200),
    mirrors: [...facts.mirrors].slice(0, 200),
    machine: machineOf(),
    version: facts.version.slice(0, 40),
    draining: facts.draining,
  }
}
