import { spawn } from 'node:child_process'
import { openSync, readFileSync, writeSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { connect, type Socket } from 'node:net'
import { fileURLToPath } from 'node:url'
import { lastingNode, resolveCommand, stringEnv } from '@tade/core'
import { type HostPaths, HostToLane, type LaneToHost, wireLine } from './host-wire.ts'

// How a lane reaches its home's agent host: dial its socket, and start the host when nobody
// answers. Several lanes starting at once may each start one; the host's lock lets one stand and
// the others end at once (`host.ts`), and every lane dials again until the one that stood answers.

export const HOST_PATH = fileURLToPath(new URL('./host.ts', import.meta.url))
/** How often a host that is not up yet is dialled again. */
const DIAL_MS = 200
/** How long a host is waited for to come up before the lane says it could not reach one. */
const UP_MS = 60_000

/** Dial the host's socket once: the socket, or null where nobody is listening. */
export function dial(path: string): Promise<Socket | null> {
  return new Promise((resolve) => {
    const socket = connect(path)
    const fail = () => {
      socket.destroy()
      resolve(null)
    }
    socket.once('connect', () => {
      socket.removeListener('error', fail)
      resolve(socket)
    })
    socket.once('error', fail)
  })
}

/**
 * Start a host for this home, detached and in its own session, so it is nobody's child: closing
 * the window, the lane or the terminal that started it does not end it. Its environment is the
 * lane's, whose PATH finds `claude` and `node`; each agent's own comes in its `open`.
 *
 * **Nor does stopping `tade.service`.** A session is not a cgroup: whatever a unit starts stays in
 * the unit's cgroup, and its stop (`KillMode=mixed`, `core/src/service.ts`) kills everything left
 * in it — every agent on the box, at every restart (proved in `tade-vps-jammy`, systemd 249). So
 * under a service of the user's own manager the host starts in a scope of its own
 * (`systemd-run --user --scope`), which execs it in place: the same pid, the same log. Anywhere
 * else — a login shell, a Mac — it starts as it always has, and so it does where the scope could
 * not be made, said in its log, because an agent a restart would end beats no agent.
 */
export function startHost(
  paths: HostPaths,
  env: NodeJS.ProcessEnv = process.env,
  cgroup: () => string = ownCgroup,
): void {
  const log = openSync(paths.log, 'a', 0o600)
  const plain = [lastingNode(), HOST_PATH, paths.dir]
  const service = userServiceOf(cgroupOr(cgroup, log))
  const systemdRun = service ? resolveCommand('systemd-run', stringEnv(env)) : null
  const line = systemdRun ? [systemdRun, ...scopedHost(plain)] : plain
  const start = (argv: string[]) => {
    const [command = '', ...args] = argv
    const host = spawn(command, args, {
      cwd: paths.dir,
      env: withoutRun(env),
      stdio: ['ignore', log, log],
      detached: true,
    })
    host.unref()
    return host
  }
  const host = start(line)
  if (line === plain) return
  // A scope refused is `systemd-run` ending at once, before the host was ever run; its own words
  // are in the log above this.
  const refused = (why: string) => {
    clearTimeout(settled)
    writeSync(
      log,
      `${new Date().toISOString()} the host did not start in a scope of its own (${why}), so it starts plainly, and stopping ${service} will end every agent it holds\n`,
    )
    start(plain)
  }
  const settled = setTimeout(() => host.removeAllListeners('exit'), SCOPE_MS)
  settled.unref()
  host.once('error', (err) => refused(err.message))
  host.once('exit', (code) => {
    if (code !== 0) refused(`exit ${code}`)
    else clearTimeout(settled)
  })
}

/** A scope is made, or refused, in milliseconds; a host still running past this is in one. */
const SCOPE_MS = 5_000

function ownCgroup(): string {
  try {
    return readFileSync('/proc/self/cgroup', 'utf8')
  } catch (err) {
    // No such file is a machine with no cgroups to be in — a Mac. Anything else is a look that
    // failed, said by `cgroupOr`.
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw err
  }
}

/** The cgroup, or none where it could not be read — said in the host's log, never thrown at a lane. */
function cgroupOr(read: () => string, log: number): string {
  try {
    return read()
  } catch (err) {
    writeSync(
      log,
      `${new Date().toISOString()} could not read this process's cgroup, so the host starts plainly: ${(err as Error).message}\n`,
    )
    return ''
  }
}

/**
 * The unit this process runs in, when that is a service of the user's own service manager —
 * `tade.service` — and null otherwise: a login session is a `.scope`, and a system service has no
 * user manager under it to start a scope in. Read off the cgroup path, the v2 `0::/…` line or v1's
 * `name=systemd` one: `0::/user.slice/user-1000.slice/user@1000.service/app.slice/tade.service`.
 */
export function userServiceOf(cgroup: string): string | null {
  for (const line of cgroup.split('\n')) {
    const found = /^\d+:(?:name=systemd)?:(\/.*)$/.exec(line.trim())
    if (!found?.[1]) continue
    const parts = found[1].split('/').filter(Boolean)
    const unit = parts.at(-1) ?? ''
    const manager = parts.findIndex((part) => /^user@\d+\.service$/.test(part))
    if (manager >= 0 && manager < parts.length - 1 && unit.endsWith('.service')) return unit
  }
  return null
}

/**
 * `systemd-run`'s arguments for the host in a scope of its own, then the host's line. Named so
 * `systemctl --user status 'tade-agents-*'` finds it, and unique, because a name that is taken
 * refuses the start; `--collect` lets the scope go once the host and its keepers have.
 */
export function scopedHost(
  host: readonly string[],
  unique = `${process.pid}-${Date.now().toString(36)}`,
): string[] {
  return [
    '--user',
    '--scope',
    '--quiet',
    '--collect',
    `--unit=tade-agents-${unique}`,
    '--description=Tade’s agent host',
    ...host,
  ]
}

/** The host is the home's, not this run's: none of one run's keys go to it. */
function withoutRun(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(env)) {
    if (key.startsWith('TADE_RUN_') || key === 'TADE_TASK_ID' || key === 'TADE_EXTENSION_TOOLS')
      continue
    // A box is one agent's, told in its `open`: never the host's own (`boxed.ts`).
    if (key === 'TADE_DURABLE_BOX') continue
    if (key === 'CLAUDE_CONFIG_DIR') continue
    out[key] = value
  }
  return out
}

/** The host's socket, dialled, starting the host where none answers; null past `UP_MS`. */
export async function reachHost(
  paths: HostPaths,
  opts: { start?: () => void; within?: number } = {},
): Promise<Socket | null> {
  const first = await dial(paths.socket)
  if (first) return first
  ;(opts.start ?? (() => startHost(paths)))()
  const until = Date.now() + (opts.within ?? UP_MS)
  while (Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, DIAL_MS))
    const socket = await dial(paths.socket)
    if (socket) return socket
  }
  return null
}

/**
 * What a host that stopped handing its agents on left for Tade (`paths.gaveUp`), taken so it is
 * said once; null where there is none. Never throws: one that cannot be read is said as that.
 */
export async function gaveUpSaid(paths: HostPaths): Promise<string | null> {
  try {
    const said = await readFile(paths.gaveUp, 'utf8')
    await rm(paths.gaveUp, { force: true })
    return said.trim() || null
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    return `the agent host left word that it gave up, and it could not be read: ${(err as Error).message}`
  }
}

/** One message to the host. */
export function tellHost(socket: Socket, message: LaneToHost): void {
  if (!socket.destroyed) socket.write(`${JSON.stringify(message)}\n`)
}

/** How long the host is given to answer `held`. */
const HELD_MS = 3_000

/**
 * The runs of the agents the host holds: none where no host answers — no host, no agent — and
 * null where one answered and did not say in time, which is a look that failed, not an empty one.
 */
export async function heldOnHost(paths: HostPaths, within = HELD_MS): Promise<string[] | null> {
  const socket = await dial(paths.socket)
  if (!socket) return []
  return new Promise<string[] | null>((resolve) => {
    let buffer = ''
    const done = (runs: string[] | null) => {
      clearTimeout(timer)
      socket.destroy()
      resolve(runs)
    }
    const timer = setTimeout(() => done(null), within)
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => {
      buffer += chunk
      let at = buffer.indexOf('\n')
      while (at >= 0) {
        const message = wireLine(HostToLane, buffer.slice(0, at))
        buffer = buffer.slice(at + 1)
        at = buffer.indexOf('\n')
        if (message?.type === 'holding') return done(message.runs)
      }
    })
    socket.once('close', () => done(null))
    socket.once('error', () => done(null))
    tellHost(socket, { type: 'held' })
  })
}

/**
 * End one agent the host holds, for Tade stopping it: said over its run's socket when that is
 * connected (`shutdown`), and here otherwise — an agent whose socket is down is still the host's,
 * and would work on with nobody to stop it. Nothing to do where no host answers: no host, no agent.
 */
export async function endOnHost(paths: HostPaths, launch: string): Promise<void> {
  const socket = await dial(paths.socket)
  if (!socket) return
  await new Promise<void>((resolve) => {
    socket.end(`${JSON.stringify({ type: 'end', launch } satisfies LaneToHost)}\n`, () => resolve())
  })
  socket.destroy()
}
