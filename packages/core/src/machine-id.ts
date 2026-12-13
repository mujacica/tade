import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

// Whether two of Tade's processes are on one machine, which a path says
// nothing of: a node reports this hash (`NodeReport.machine`), and its master
// compares it with its own before handing it a path of its own to read.

/**
 * Which machine this is, as a hash of its machine id: what tells the master
 * whether a path of its own is one this node can read. Null where the machine
 * has no id to read.
 */
export function machineOf(
  read: (path: string) => string = (path) => readFileSync(path, 'utf8'),
): string | null {
  for (const path of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
    try {
      const id = read(path).trim()
      if (id) return createHash('sha256').update(`tade-machine:${id}`).digest('hex')
    } catch (err) {
      // Not there is the one thing that means "try the next": anything else is said.
      if ((err as NodeJS.ErrnoException | null)?.code !== 'ENOENT') throw err
    }
  }
  return null
}

/**
 * Whether a node on `theirs` is on another machine than `ours`: only where
 * both are known and differ. Where either cannot say, a node is taken as the
 * master's own machine's, which is what a server with one node always was —
 * and a path it cannot read is said by its checkout, in words.
 */
export function elsewhereThan(ours: string | null, theirs: string | null | undefined): boolean {
  return ours !== null && typeof theirs === 'string' && theirs !== ours
}
