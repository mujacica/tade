import { spawn } from 'node:child_process'
import { openSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { connect, type Socket } from 'node:net'
import { fileURLToPath } from 'node:url'
import { lastingNode } from '@tade/core'
import type { HostPaths, LaneToHost } from './host-wire.ts'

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
 */
export function startHost(paths: HostPaths, env: NodeJS.ProcessEnv = process.env): void {
  const log = openSync(paths.log, 'a', 0o600)
  const host = spawn(lastingNode(), [HOST_PATH, paths.dir], {
    cwd: paths.dir,
    env: withoutRun(env),
    stdio: ['ignore', log, log],
    detached: true,
  })
  host.unref()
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
