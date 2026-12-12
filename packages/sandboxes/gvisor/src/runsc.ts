import { accessSync, constants, existsSync, readFileSync } from 'node:fs'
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
 * Whether each box can have a scope of its own, and its limits on it.
 *
 * Rootless runsc configures no cgroup at all — it ignores the spec's
 * `cgroupsPath` and `resources` without a word (measured on ipax, release
 * 20261130.0) — so the node does it: each box is started in a scope of the
 * user's own service manager (`systemd-run --user --scope`, `scopedRun`), its
 * limits that scope's properties, so the sentry and gofer runsc forks are
 * charged there.
 *
 * **A scope of its own, never a cgroup under the node's.** A box is the work
 * and outlives the node (`NodeAgent.close`), and a unit's processes, its
 * delegated cgroups' included, are ended when it is restarted: with boxes
 * under `tade-node.service`, `systemctl restart` ended every one of them
 * (`KillMode=mixed`), and with `KillMode=process` the unit could not start
 * again at all, because a cgroup whose controllers are handed down to boxes
 * cannot take its new main process (EBUSY; both tried on systemd 259). The
 * lanes' tmux is kept out of a service's way for the same reason
 * (`drivers/tmux/src/scope.ts`).
 *
 * That needs a user manager to ask and cpu, memory and pids handed to it; where
 * either is missing the answer is no limits, with that reason.
 */
export type ScopeAnswer = { ok: true } | { ok: false; why: string }

const NEEDED = ['cpu', 'memory', 'pids'] as const

export function scopesFor(read: {
  /** Whether the user's service manager can be asked: its private socket is there. */
  manager: boolean
  /** The controllers of the user manager's own cgroup, or null where it cannot be read. */
  controllers: string | null
}): ScopeAnswer {
  if (!read.manager) {
    return {
      ok: false,
      why: 'there is no systemd user manager here to give each box a scope of its own; run the node as tade-node.service',
    }
  }
  if (read.controllers === null)
    return { ok: false, why: 'the user manager’s cgroup cannot be read' }
  const have = new Set(read.controllers.trim().split(/\s+/))
  const missing = NEEDED.filter((one) => !have.has(one))
  if (missing.length > 0) {
    return {
      ok: false,
      why: `this machine’s user manager is not handed ${missing.join(', ')}, so a box’s scope could not hold its limits`,
    }
  }
  return { ok: true }
}

/** The user's runtime folder, where its manager listens. */
export function runtimeDir(): string {
  return process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid?.() ?? 0}`
}

/**
 * The user manager's own cgroup, under `/sys/fs/cgroup`: read off this
 * process's cgroup where it runs under that manager, and its default place,
 * `user.slice/user-<uid>.slice`, everywhere else.
 *
 * Off the process and never assumed, because the install moves the manager:
 * a Tade Server's `user@.service` is in `tade.slice/tade-server.slice`
 * (`Slice=` in its drop-in), and on ipax the default path did not exist, so
 * every box was started with no scope, in the node's cgroup, and ended by
 * every restart of the node.
 */
export function managerCgroupOf(cgroup: string, uid: number): string {
  const manager = `user@${uid}.service`
  for (const line of cgroup.split('\n')) {
    const found = /^\d+:(?:name=systemd)?:(\/.*)$/.exec(line.trim())
    if (!found?.[1]) continue
    const parts = found[1].split('/').filter(Boolean)
    const at = parts.indexOf(manager)
    if (at >= 0) return `/${parts.slice(0, at + 1).join('/')}`
  }
  return `/user.slice/user-${uid}.slice/${manager}`
}

/** `scopesFor` asked of this process and this machine. */
export function scopesHere(): ScopeAnswer {
  const uid = process.getuid?.()
  if (uid === undefined) return { ok: false, why: 'this machine has no users to give scopes to' }
  const read = (path: string): string | null => {
    try {
      return readFileSync(path, 'utf8')
    } catch (cause) {
      if (!isMissing(cause, true)) throw cause
      return null
    }
  }
  const manager = managerCgroupOf(read('/proc/self/cgroup') ?? '', uid)
  return scopesFor({
    manager: existsSync(join(runtimeDir(), 'systemd', 'private')),
    controllers: read(`/sys/fs/cgroup${manager}/cgroup.controllers`),
  })
}

/** A box's scope: named after it, so `systemctl --user status 'tade-box-*'` finds it. */
export function scopeOf(id: string): string {
  return `tade-box-${id.replace(/[^A-Za-z0-9:_.-]+/g, '-')}.scope`
}

/** A box's limits as its scope's properties. */
export function scopeProperties(limits: {
  cpus?: number
  memoryBytes?: number
  pids?: number
}): string[] {
  const props: string[] = []
  if (limits.cpus !== undefined) props.push(`CPUQuota=${Math.round(limits.cpus * 100)}%`)
  if (limits.memoryBytes !== undefined) {
    props.push(`MemoryMax=${Math.floor(limits.memoryBytes)}`)
    // Past its memory a box is ended, never pushed into the machine's swap.
    props.push('MemorySwapMax=0')
  }
  if (limits.pids !== undefined) props.push(`TasksMax=${Math.floor(limits.pids)}`)
  return props
}

/**
 * The line that starts a box in its own scope: `systemd-run`, then runsc's.
 * In `tade-boxes.slice`, so every box is found under one name, and
 * `--collect` lets the scope go once the box has, however it ended.
 */
export function scopedRun(
  id: string,
  limits: Parameters<typeof scopeProperties>[0],
  argv: readonly string[],
): string[] {
  return [
    'systemd-run',
    '--user',
    '--scope',
    '--quiet',
    '--collect',
    '--slice=tade-boxes',
    `--unit=${scopeOf(id)}`,
    `--description=Tade's box ${id}`,
    ...scopeProperties(limits).flatMap((one) => ['-p', one]),
    '--',
    ...argv,
  ]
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
      // The box's first process does nothing but reap; the work is run beside
      // it. Whatever the work leaves behind is the first process's once its
      // parent ends, and a `sleep` there never waited on one: every orphan
      // that ended stayed a zombie, holding its pid, for the box's life. sh
      // waiting on a child waits on any (`wait3`), so it takes them as they
      // end, and the loop brings its sleep back if the work kills it.
      args: ['/bin/sh', '-c', 'while :; do sleep infinity & wait; done'],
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
 * - `--debug-log=<box>/runsc/`: runsc's own log, a file per command (`run`,
 *   `gofer`, `boot`), kept in the box's folder and gone with it. Without it a
 *   box that dies starting says only "the sandbox exited before the container
 *   started (see the sandbox logs)", and there are none: the reason — a gofer
 *   that could not open what it was to mount — is written nowhere else
 *   (`whyFromLogs`). Info level, never `--debug`: that is the reason and a few
 *   lines a start, where `--debug` is every RPC.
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
    `--debug-log=${logsOf(opts.boxDir)}/`,
  ]
}

/** The folder a box's runsc logs go in. */
export function logsOf(boxDir: string): string {
  return join(boxDir, 'runsc')
}

/** Which runsc command wrote a log, from the name runsc gave it: `runsc.log.<time>.<command>.txt`. */
export function commandOf(file: string): string | null {
  return /^runsc\.log\.[^.]+\.\d+\.([a-z-]+)\.txt$/.exec(file)?.[1] ?? null
}

/**
 * The lines of a box's runsc logs that say why it did not start. runsc's own
 * error names only the first call that found the sandbox gone — very often
 * `containerManager.SetNetworkArgs … connection reset by peer`, whatever
 * killed it — so the cause is the gofer's or the sentry's (`boot`) fatal error,
 * said first, then a call `run` saw fail. `run`'s own fatal error is what
 * runsc already printed, and is left out. Each line once, as runsc wrote it
 * less its prefix, and at most `most` of them.
 */
export function whyFromLogs(
  logs: readonly { command: string; text: string }[],
  most = 6,
): string[] {
  const order = (command: string) => (command === 'gofer' ? 0 : command === 'boot' ? 1 : 2)
  const said: string[] = []
  for (const log of [...logs].sort((a, b) => order(a.command) - order(b.command))) {
    for (const line of log.text.split('\n')) {
      const fatal = /\] FATAL ERROR: (.+)$/.exec(line)?.[1]
      const call = /\] urpc: (RPC call for method .+ failed: .+)$/.exec(line)?.[1]
      const why = log.command === 'run' ? call : (fatal ?? call)
      if (!why) continue
      const one = `${log.command}: ${why.trim().slice(0, 400)}`
      if (!said.includes(one)) said.push(one)
    }
  }
  return said.slice(0, most)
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
