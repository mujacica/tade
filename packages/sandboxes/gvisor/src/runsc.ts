import { accessSync, constants, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { isMissing } from '@tade/sandboxes-core'

// What the gVisor provider decides before it runs anything: which platform,
// whether boxes can have limits of their own, and the OCI spec a box runs
// from. Pure, or reading only `/proc`, `/sys` and `/dev`, so each answer is a
// function of what it was handed and is tested without gVisor.

export type Platform = 'kvm' | 'systrap'

/**
 * KVM where this user can open `/dev/kvm` for reading and writing, systrap
 * everywhere else (server p0 gVisor spike, decision 2: on ipax KVM took Tade's
 * suite from 1.97× runc to 1.71×, `tsc` from 2.62× to 1.25×).
 *
 * *Can open*, not *exists*: on ipax `/dev/kvm` is `root:kvm 0660`, and runsc
 * run by a user outside group `kvm` fails at start with "permission denied".
 * Asked of the device, never assumed from it being there.
 */
export function platformFor(said: 'auto' | Platform, kvm: () => boolean): Platform {
  if (said !== 'auto') return said
  return kvm() ? 'kvm' : 'systrap'
}

export function kvmUsable(): boolean {
  try {
    accessSync('/dev/kvm', constants.R_OK | constants.W_OK)
    return true
  } catch (cause) {
    if (isMissing(cause, true)) return false
    throw cause
  }
}

/**
 * Whether the node may put each box in a cgroup of its own, and where.
 *
 * Rootless runsc configures no cgroup at all — it ignores the spec's
 * `cgroupsPath` and `resources` without a word (measured on ipax, release
 * 20261130.0) — so the node does it: it makes the box's cgroup under its own,
 * writes the limits, and starts runsc from inside it, so the sentry and gofer
 * runsc forks are charged there.
 *
 * That needs the node's own cgroup delegated to it (`tade-node.service` with
 * `Delegate=yes`, design §10.6 as the gVisor spike corrected it), with cpu,
 * memory and pids, and holding no process but the node: cgroup v2 keeps
 * processes out of a cgroup whose controllers are handed down, so the node
 * moves itself into a leaf (`node`) first. A cgroup shared with anything else
 * — a shell, a terminal multiplexer — cannot be split under it, and the answer
 * is no limits, with that reason.
 */
export type CgroupAnswer = { ok: true; base: string } | { ok: false; why: string }

const NEEDED = ['cpu', 'memory', 'pids'] as const

export function cgroupFor(read: {
  /** `/proc/self/cgroup`. */
  self: string
  /** The controllers file of the node's cgroup, or null where it cannot be read. */
  controllers: (dir: string) => string | null
  /** Whether the node can write that cgroup's `cgroup.subtree_control`. */
  writable: (dir: string) => boolean
  /** The pids in that cgroup and in its `node` leaf, where there is one. */
  procs: (dir: string) => number[]
  pid: number
}): CgroupAnswer {
  const line = read.self.split('\n').find((l) => l.startsWith('0::'))
  if (!line) return { ok: false, why: 'this machine has no cgroup v2 hierarchy' }
  const path = line.slice(3).trim()
  // Already in our own leaf, from an earlier provider in this process.
  const own = path.endsWith('/node') ? path.slice(0, -'/node'.length) : path
  const dir = join('/sys/fs/cgroup', own)
  const controllers = read.controllers(dir)
  if (controllers === null) return { ok: false, why: `${dir} cannot be read` }
  const have = new Set(controllers.trim().split(/\s+/))
  const missing = NEEDED.filter((one) => !have.has(one))
  if (missing.length > 0) {
    return {
      ok: false,
      why: `the node’s cgroup is not handed ${missing.join(', ')}; run it as tade-node.service with Delegate=yes`,
    }
  }
  if (!read.writable(dir)) {
    return {
      ok: false,
      why: 'the node’s cgroup is not delegated to it; run it as tade-node.service with Delegate=yes',
    }
  }
  const others = read.procs(dir).filter((pid) => pid !== read.pid)
  if (others.length > 0) {
    return {
      ok: false,
      why: `the node shares its cgroup with ${others.length} other process${others.length === 1 ? '' : 'es'}, so it cannot be split; run it as tade-node.service with Delegate=yes`,
    }
  }
  return { ok: true, base: dir }
}

/** `cgroupFor` asked of this process and this machine. */
export function cgroupHere(): CgroupAnswer {
  const text = (path: string) => {
    try {
      return readFileSync(path, 'utf8')
    } catch (cause) {
      if (isMissing(cause)) return null
      throw cause
    }
  }
  return cgroupFor({
    self: text('/proc/self/cgroup') ?? '',
    controllers: (dir) => text(join(dir, 'cgroup.controllers')),
    writable: (dir) => {
      try {
        accessSync(join(dir, 'cgroup.subtree_control'), constants.W_OK)
        accessSync(join(dir, 'cgroup.procs'), constants.W_OK)
        return true
      } catch (cause) {
        if (isMissing(cause, true)) return false
        throw cause
      }
    },
    procs: (dir) => (text(join(dir, 'cgroup.procs')) ?? '').split('\n').filter(Boolean).map(Number),
    pid: process.pid,
  })
}

/** A box's limits as cgroup v2 files. */
export function cgroupFiles(limits: {
  cpus?: number
  memoryBytes?: number
  pids?: number
}): Record<string, string> {
  const files: Record<string, string> = {}
  const period = 100_000
  if (limits.cpus !== undefined) files['cpu.max'] = `${Math.round(limits.cpus * period)} ${period}`
  if (limits.memoryBytes !== undefined) {
    files['memory.max'] = String(Math.floor(limits.memoryBytes))
    // Past its memory a box is ended, never pushed into the machine's swap.
    files['memory.swap.max'] = '0'
  }
  if (limits.pids !== undefined) files['pids.max'] = String(Math.floor(limits.pids))
  return files
}

export interface Bind {
  source: string
  /** Where it is inside; the same path unless said. */
  destination?: string
  /** Read-only unless said. */
  writable?: boolean
}

/**
 * Where the folder holding the box's way out is bound, inside it. The folder
 * and not the socket: runsc makes a socket-typed mount point for a socket,
 * which systemd's `RestrictSUIDSGID=yes` refuses ("function not implemented"),
 * and tade.service runs with it — every box with a way out died before it
 * started there. A folder's mount point is a folder, already in the image.
 * The folder must hold the box's socket and nothing else (`create` refuses
 * one that does not), or a box would reach another's way out.
 */
export const EGRESS_DIR_INSIDE = '/run/tade/egress'

/** The box's socket, inside it: the same name in the bound folder. */
export function egressInside(socket: string): string {
  return `${EGRESS_DIR_INSIDE}/${basename(socket)}`
}
/** Where the work goes inside a box. */
export const WORKDIR = '/work'

/**
 * The OCI spec a box runs from: its image as the root (never written — the
 * overlay above it is the box's own), the machine's programs read-only, its
 * egress socket as the one way out, and nothing else of the machine's.
 */
export function ociSpec(box: {
  id: string
  image: string
  binds: readonly Bind[]
  egress: string | null
  env: Readonly<Record<string, string>>
}): Record<string, unknown> {
  const bind = (one: Bind) => ({
    destination: one.destination ?? one.source,
    type: 'bind',
    source: one.source,
    options: ['rbind', one.writable ? 'rw' : 'ro'],
  })
  return {
    ociVersion: '1.0.0',
    process: {
      terminal: false,
      // Root inside is the node's own unprivileged user outside: rootless
      // runsc maps that one id and no other, so a second user in the box would
      // own nothing it could write (measured: chown and the egress socket both
      // refused to uid 1000). The spike's rootless run, which carried Tade's
      // suite, ran the same way.
      user: { uid: 0, gid: 0 },
      // The box's first process does nothing; the work is run beside it.
      args: ['/bin/sleep', 'infinity'],
      env: Object.entries(box.env).map(([k, v]) => `${k}=${v}`),
      cwd: '/',
    },
    root: { path: box.image, readonly: false },
    hostname: box.id,
    mounts: [
      { destination: '/proc', type: 'proc', source: 'proc' },
      { destination: '/dev', type: 'tmpfs', source: 'tmpfs' },
      { destination: '/sys', type: 'sysfs', source: 'sysfs', options: ['ro'] },
      ...box.binds.map(bind),
      ...(box.egress
        ? [bind({ source: dirname(box.egress), destination: EGRESS_DIR_INSIDE, writable: true })]
        : []),
    ],
    linux: {
      namespaces: [
        { type: 'pid' },
        { type: 'ipc' },
        { type: 'uts' },
        { type: 'mount' },
        { type: 'network' },
      ],
    },
  }
}

/**
 * The flags every runsc call shares, and those that make a box what it is.
 *
 * - `--network=none`: no interface but loopback. The box's one way out is the
 *   egress socket, so a client that ignores `HTTPS_PROXY` has no route at all
 *   (the egress spike's finding, made true under gVisor). Never `host`.
 * - `--host-uds=open`: a socket bound in from the host may be connected to;
 *   none may be made.
 * - `--overlay2=root:dir=<box>`: the root's upper layer a file in the box's
 *   own folder. The spike decided `root:self`, which puts that file beside
 *   the image's root — one folder every box shares; `dir=` is the same medium
 *   (a host file) kept with the box.
 * - `--ignore-cgroups`: said, because it is so: rootless runsc configures none,
 *   and the node puts the box in one itself (`cgroupFor`).
 */
export function runscFlags(opts: { state: string; platform: Platform }): string[] {
  return ['--rootless', `--root=${opts.state}`, `--platform=${opts.platform}`]
}

export function runFlags(opts: { boxDir: string }): string[] {
  return [
    '--network=none',
    '--host-uds=open',
    '--ignore-cgroups',
    `--overlay2=root:dir=${opts.boxDir}`,
  ]
}

/** What `runsc list --format=json` says of one container. */
export interface Listed {
  id: string
  status: string
}

export function parseList(text: string): Listed[] {
  // Not JSON is runsc saying something this cannot read, which is a look that
  // failed and is thrown with what it said — never read as "no boxes".
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error(`runsc list said something that is not JSON: ${text.trim().slice(0, 200)}`)
  }
  if (parsed === null) return []
  if (!Array.isArray(parsed)) throw new Error('runsc list did not answer with a list')
  return parsed.flatMap((one) =>
    one && typeof one.id === 'string' && typeof one.status === 'string'
      ? [{ id: one.id, status: one.status }]
      : [],
  )
}

export function stateOf(status: string): 'running' | 'paused' | 'stopped' {
  if (status === 'running') return 'running'
  if (status === 'paused') return 'paused'
  return 'stopped'
}
