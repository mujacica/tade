// Where a box goes when a server has more than one node (design §11): pure —
// no I/O, no clock read, no async — over what each node last reported and the
// time the caller read, so the same reports always place the same way and a
// test needs no node at all.
//
//   1. hard filter  its provider's capabilities, labels, a heartbeat inside
//                   `FRESH_MS`, room for one more box, not draining
//   2. prefer       warm environment → fresh mirror → own hardware → least
//                   loaded → spread a project across nodes
//   3. hosted burst only where allowed, every own node is full, and the
//                   burst budget has money left in it
//   4. nothing fits it stays queued, with the reason — every node's, named
//
// **A node that cannot be placed on says why**, one sentence each, because
// "waiting for a node" with four linked is a riddle. **Hosted is never a
// preference**: a node whose provider bills by the minute is only ever used
// when no node on your own hardware could take the box, which keeps the
// promise that your own machines run your work and money is spent last.

/** How a node's provider is paid for (`SandboxProvider.capabilities.billing`). */
export type Billing = 'own-hardware' | 'provisioned' | 'active-cpu'

/** How strong a box's walls are, weakest first (`SandboxProvider.capabilities.boundary`). */
export const BOUNDARIES = ['none', 'namespaces', 'userspace-kernel', 'vm'] as const
export type Boundary = (typeof BOUNDARIES)[number]

/** A heartbeat older than this keeps a node out of placing (design §11: 30 s). */
export const FRESH_MS = 30_000

/** A heartbeat older than this makes a node lost, and its tasks are recovered elsewhere (design §11: 60 s). */
export const LOST_MS = 60_000

/** Room a box is reckoned to need where the work says none: one GiB of memory and two of disk. */
export const BOX_MEMORY = 1024 ** 3
export const BOX_DISK = 2 * 1024 ** 3

/** One node as its last report had it (`NodeReport` on the wire), and when that was heard. */
export interface NodeSeen {
  /** The device it is linked as: what a start is asked of. */
  device: string
  /** Its name, as people call it. */
  name: string
  /** When its last report arrived, by the caller's clock. */
  heard: number
  provider: { name: string; boundary: Boundary; billing: Billing }
  labels: readonly string[]
  /** Boxes it holds now, and the most it takes. */
  boxes: number
  maxBoxes: number
  /** Load average over a minute, and its CPUs: busy is `load / cpus`. */
  load: number
  cpus: number
  memoryFree: number
  diskFree: number
  /** Projects' environments it holds built, by their id (`Environments`). */
  environments: readonly string[]
  /** Repositories it holds a fresh mirror of, as their `from`. */
  mirrors: readonly string[]
  /** Projects of the boxes it holds, one per box: what "spread a project" counts. */
  projects: readonly string[]
  draining: boolean
}

/** What a box wants of the node it goes on. */
export interface Want {
  project: string
  /** Labels a node must carry, every one. */
  labels?: readonly string[]
  /** The weakest walls it may have; personal mode's `none` unless said. */
  boundary?: Boundary
  /** The environment it would be made from, where its project has one built. */
  environment?: string
  /** Its repository, as a start clones it. */
  repo?: string
  memoryBytes?: number
  /**
   * Whether a hosted node may take it, and how much the burst budget has left
   * this month: null where nothing can say, which is never money to spend.
   */
  burst?: { allowed: boolean; leftUsd: number | null }
}

export type Placed =
  | { device: string; name: string; hosted: boolean; why: string }
  | { device: null; why: string }

const hostedOf = (node: NodeSeen) => node.provider.billing !== 'own-hardware'

/** Why `node` cannot take `want` at `now`; null where it can. */
export function unfit(node: NodeSeen, want: Want, now: number): string | null {
  const age = now - node.heard
  if (age >= FRESH_MS) return `${node.name} has not reported for ${Math.round(age / 1000)}s`
  if (node.draining) return `${node.name} is draining`
  const weakest = BOUNDARIES.indexOf(want.boundary ?? 'none')
  if (BOUNDARIES.indexOf(node.provider.boundary) < weakest)
    return `${node.name}'s boxes are walled by ${node.provider.boundary}, and this wants ${want.boundary}`
  const missing = (want.labels ?? []).filter((label) => !node.labels.includes(label))
  if (missing.length > 0) return `${node.name} is not labelled ${missing.join(', ')}`
  if (node.boxes >= node.maxBoxes)
    return `${node.name} is full (${node.boxes} of ${node.maxBoxes} boxes)`
  if (node.memoryFree < (want.memoryBytes ?? BOX_MEMORY))
    return `${node.name} has too little memory free`
  if (node.diskFree < BOX_DISK) return `${node.name} has too little disk free`
  return null
}

/** How busy a node is, 0 idle: the fuller of its boxes and its CPUs. */
export function busyOf(node: NodeSeen): number {
  const boxes = node.maxBoxes > 0 ? node.boxes / node.maxBoxes : 1
  const cpu = node.cpus > 0 ? node.load / node.cpus : 1
  return Math.max(boxes, cpu)
}

/** Earlier is better: each step of design §11's preference, in its order, then the name so a tie is the same tie every time. */
function rank(node: NodeSeen, want: Want): (number | string)[] {
  const warm = want.environment !== undefined && node.environments.includes(want.environment)
  const mirror = want.repo !== undefined && node.mirrors.includes(want.repo)
  const same = node.projects.filter((project) => project === want.project).length
  return [
    warm ? 0 : 1,
    mirror ? 0 : 1,
    hostedOf(node) ? 1 : 0,
    // Least loaded, to a tenth, so a node a hair busier is not passed over for a project's spread.
    Math.round(busyOf(node) * 10),
    same,
    node.name,
  ]
}

function compare(a: (number | string)[], b: (number | string)[]): number {
  for (let i = 0; i < a.length; i++) {
    const x = a[i] as number | string
    const y = b[i] as number | string
    if (x !== y) return x < y ? -1 : 1
  }
  return 0
}

function because(node: NodeSeen, want: Want): string {
  if (want.environment !== undefined && node.environments.includes(want.environment))
    return `${node.name} holds its environment built`
  if (want.repo !== undefined && node.mirrors.includes(want.repo))
    return `${node.name} holds a fresh mirror of its repository`
  return `${node.name} is the least busy that fits`
}

/** Where a box goes: design §11's rule over `nodes` as last reported, at `now`. */
export function place(want: Want, nodes: readonly NodeSeen[], now: number): Placed {
  if (nodes.length === 0) return { device: null, why: 'no node is linked' }
  const refusals: string[] = []
  const own: NodeSeen[] = []
  const hosted: NodeSeen[] = []
  for (const node of nodes) {
    const no = unfit(node, want, now)
    if (no) refusals.push(no)
    else (hostedOf(node) ? hosted : own).push(node)
  }
  const best = (among: NodeSeen[]) =>
    [...among].sort((a, b) => compare(rank(a, want), rank(b, want)))[0] as NodeSeen
  if (own.length > 0) {
    const node = best(own)
    return { device: node.device, name: node.name, hosted: false, why: because(node, want) }
  }
  if (hosted.length > 0) {
    const burst = want.burst
    if (!burst?.allowed)
      refusals.push(
        `hosted nodes (${hosted.map((n) => n.name).join(', ')}) are not allowed: nodes.burst.allowed`,
      )
    else if (burst.leftUsd === null || burst.leftUsd <= 0)
      refusals.push(
        burst.leftUsd === null
          ? 'the burst budget cannot say what is left of it, so no hosted node is used'
          : 'the burst budget for this month is spent',
      )
    else {
      const node = best(hosted)
      return {
        device: node.device,
        name: node.name,
        hosted: true,
        why: `every node on your own hardware is full or unfit, so it bursts to ${node.name}`,
      }
    }
  }
  return { device: null, why: `no node can take it: ${refusals.join('; ')}` }
}

/** The nodes whose heartbeat is `LOST_MS` old or older at `now`: their boxes are recovered elsewhere. */
export function lostOf(nodes: readonly NodeSeen[], now: number): NodeSeen[] {
  return nodes.filter((node) => now - node.heard >= LOST_MS)
}
