import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  FLEET_WAIT_READS,
  type Fleet,
  type FleetEvent,
  type FleetMachine,
  MACHINE_ID,
  typeNow,
} from '@tade/core'
import { copyLines } from './copy-lines.ts'
import { copyKept } from './feeds.ts'
import { ifMissing } from './machine-file.ts'

// What a wait on another machine is settled by, read out of the copies of the
// others' journals kept under this home (`feeds.ts`): each machine's
// `task_*` and document lines, what it calls itself, what this machine calls
// it and what it calls this one, and when it was last heard — the `Fleet` the queue's rule reads
// (`@tade/core`'s `fleet-waits.ts`).
//
// **Asked on every look at the queue, so it costs a `stat` per copy**, and where
// one moved, only what it grew by is read (`copy-lines.ts`): a hub's copy of a
// busy laptop's journal moves every few seconds, and is hundreds of megabytes.

/** What a copy looked like the last time it was read: its journal's size and time, and its sync file's. */
type Stamp = string

interface Read {
  stamp: Stamp
  machine: FleetMachine
  /** The list the shared reader holds of it, and how many of its lines `lines` was made from. */
  of: readonly FleetEvent[]
  upTo: number
  /** `machine.lines`, as what is added to while `of` is the same list. */
  lines: FleetEvent[]
}

const READS: ReadonlySet<string> = new Set(FLEET_WAIT_READS)

export class FleetWaits {
  private readonly home: string
  private readonly kept = new Map<string, Read>()

  constructor(home: string) {
    this.home = home
  }

  /**
   * Every other machine whose journal is kept here, as a wait reads it. A copy
   * taken away meanwhile is left out — its waits hold, which is what evidence
   * nobody could read must do — and one there that cannot be read throws.
   */
  async read(self: string): Promise<Fleet> {
    const root = join(this.home, 'machines')
    const entries = await readdir(root, { withFileTypes: true }).catch(ifMissing([]))
    const machines: FleetMachine[] = []
    const here = new Set<string>()
    for (const entry of entries) {
      if (!entry.isDirectory() || !MACHINE_ID.test(entry.name)) continue
      here.add(entry.name)
      // A copy taken away while it is read is one this home does not hold;
      // anything else is thrown to whoever asked, who says it (`Live`).
      const one = await this.copy(entry.name).catch(ifMissing(null))
      if (one !== null) machines.push(one)
    }
    for (const id of this.kept.keys()) if (!here.has(id)) this.kept.delete(id)
    return { self, machines }
  }

  private async copy(id: string): Promise<FleetMachine | null> {
    const dir = join(this.home, 'machines', id)
    const stamp = (await Promise.all(['events.jsonl', 'sync.json', 'feed.json'].map(stampOf(dir))))
      .map((one) => one ?? '-')
      .join(' ')
    const was = this.kept.get(id)
    if (was?.stamp === stamp) return was.machine
    const { meta, sync } = await copyKept(this.home, id)
    if (meta === null) {
      this.kept.delete(id)
      return null
    }
    const held = await copyLines(this.home).one(meta)
    const of = held?.events ?? []
    // The same list as it grows, so the rules read what is new of it and no more.
    const same = was?.of === of ? was : null
    const lines = same?.lines ?? []
    for (let i = same?.upTo ?? 0; i < of.length; i++) {
      const one = of[i] as FleetEvent
      if (READS.has(typeNow(one.type))) lines.push(one)
    }
    // Heard: the last exchange with it, or the newest line of its own that
    // reached here — relayed through a third machine, a line is all there is.
    const heard = Math.max(held?.lastAt ?? 0, sync?.state.at ?? 0)
    const machine: FleetMachine = {
      name: meta.name,
      ...(sync?.called ? { called: sync.called } : {}),
      ...(typeof sync?.calls === 'string' && sync.calls !== '' ? { calls: sync.calls } : {}),
      heardAt: heard > 0 ? heard : null,
      lines,
    }
    this.kept.set(id, { stamp, machine, of, upTo: of.length, lines })
    return machine
  }
}

/** A file's size and modification time, or null where it is not there. */
function stampOf(dir: string) {
  return async (file: string): Promise<string | null> => {
    const seen = await stat(join(dir, file)).catch(ifMissing(null))
    return seen === null ? null : `${seen.size}:${seen.mtimeMs}`
  }
}
