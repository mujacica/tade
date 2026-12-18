import type { EventInput } from '@tade/core/event-input'
import { LOST_MS, lostOf, type NodeSeen } from '@tade/core/router'
import type { NodeReport } from '@tade/protocol/node'

// What a server knows of its nodes between their reports (design §11): each
// one's last report and when it was heard, which the router places by
// (`seen`), and which of them have gone quiet long enough to be lost.
//
// **A reading, like a lane's screen**: the last report is kept and nothing
// else, and a node that reports again is what it says now. What is told and
// kept — that a node was lost, came back, was drained — is the journal's
// (`node_lost`, `node_back`, `node_drained`), each written after it happened.
//
// **Lost is by silence, never by a socket**: a link that drops redials in a
// second (`RELINK_MS`), so a node is lost only after `LOST_MS` with no report,
// and found again by its next one.

/** One node as the fleet holds it: its last report, read for the router, and when it was heard. */
export interface Member {
  device: string
  name: string
  heard: number
  report: NodeReport
  /** Lost since `lostAt`, and not heard from since. */
  lostAt: number | null
}

export interface FleetOptions {
  append: (input: EventInput) => Promise<unknown>
  clock: () => number
}

/** What the router reads of a member (`NodeSeen`). */
export function seenOf(member: Member): NodeSeen {
  const { report } = member
  return {
    device: member.device,
    name: member.name,
    heard: member.heard,
    provider: report.provider,
    labels: report.labels,
    boxes: report.boxes.length,
    maxBoxes: report.maxBoxes,
    load: report.load,
    cpus: report.cpus,
    memoryFree: report.memoryFree,
    diskFree: report.diskFree,
    environments: report.environments,
    mirrors: report.mirrors,
    projects: report.boxes.map((box) => box.task.split('/')[0] ?? ''),
    draining: report.draining,
  }
}

export class Fleet {
  private readonly members = new Map<string, Member>()
  private readonly opts: FleetOptions
  private readonly backs = new Set<(member: Member, lostFor: number) => void>()

  constructor(opts: FleetOptions) {
    this.opts = opts
  }

  /**
   * A node's report, heard now: kept as its last. One that was lost is back,
   * and that is written down and told (`onBack`), so whatever was recovered
   * from it elsewhere can be put right on it. A drain that changed is written
   * as `by`'s where a person asked for it (`Nodes.drain`), and as the node's
   * own where its report is the first to say so.
   */
  async heard(device: string, name: string, report: NodeReport, by?: string): Promise<void> {
    const now = this.opts.clock()
    const was = this.members.get(device)
    const member: Member = { device, name, heard: now, report, lostAt: null }
    this.members.set(device, member)
    if (was?.lostAt != null) {
      const lostFor = now - was.lostAt
      await this.opts.append({
        type: 'node_back',
        actor: `node:${name}`,
        detail: { node: name, lostMs: lostFor, boxes: report.boxes.length },
      })
      for (const one of [...this.backs]) one(member, lostFor)
    }
    if (was && was.report.draining !== report.draining)
      await this.opts.append({
        type: 'node_drained',
        actor: by ?? `node:${name}`,
        detail: { node: name, draining: report.draining },
      })
  }

  /** Told of every node that comes back after it was lost. Returns the way to stop. */
  onBack(listener: (member: Member, lostFor: number) => void): () => void {
    this.backs.add(listener)
    return () => this.backs.delete(listener)
  }

  /** A member by its device; null where none ever reported. */
  of(device: string): Member | null {
    return this.members.get(device) ?? null
  }

  /** A member by its name, as people call it; null where none is called so. */
  named(name: string): Member | null {
    return [...this.members.values()].find((member) => member.name === name) ?? null
  }

  /** Every node as the router reads it, lost ones too: the router's own filter keeps them out. */
  seen(): NodeSeen[] {
    return [...this.members.values()].map(seenOf)
  }

  /** Every member, as `tade server nodes` lists them. */
  all(): Member[] {
    return [...this.members.values()]
  }

  /**
   * The nodes silent for `LOST_MS` that were not lost before, marked lost now
   * and `node_lost` written for each, naming the tasks whose boxes it held:
   * what the caller recovers elsewhere.
   */
  async sweep(): Promise<Member[]> {
    const now = this.opts.clock()
    const silent = new Set(lostOf(this.seen(), now).map((seen) => seen.device))
    const newly: Member[] = []
    for (const member of this.members.values()) {
      if (!silent.has(member.device) || member.lostAt !== null) continue
      member.lostAt = now
      newly.push(member)
      await this.opts.append({
        type: 'node_lost',
        actor: 'system',
        detail: {
          node: member.name,
          silentMs: now - member.heard,
          tasks: member.report.boxes.map((box) => box.task),
        },
      })
    }
    return newly
  }
}

export { LOST_MS }
