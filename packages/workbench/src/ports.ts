import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { devServerPorts, projectDir, TaskFile, taskDir } from '@tade/core'
import { parse as parseYaml, YAMLParseError } from 'yaml'
import { aloneOn, rewriteTaskFile } from './task-file-write.ts'

// A prepared worktree's stable dev-server port. The task file is the record:
// a lane asked again, a worktree put back, or a home restored reads the same
// number rather than deriving a new one from a path or a clock. Allocation is
// serialised per home, and every other task's file is read before a number is
// picked, so two tasks never hold the same assignment even while neither has
// a dev server listening yet.

/** The range dev-servers.ts draws as pages, kept clear of the OS's ephemeral ports. */
export const WORKTREE_PORT_FIRST = 20_000
export const WORKTREE_PORT_LAST = 32_767
const SPAN = WORKTREE_PORT_LAST - WORKTREE_PORT_FIRST + 1

/** The first candidate for a task; the allocator walks on from here until one is free. */
export function worktreePortCandidate(task: string, offset = 0): number {
  const hash = createHash('sha256').update(task).digest()
  const start = hash.readUInt32BE(0) % SPAN
  return WORKTREE_PORT_FIRST + ((start + offset) % SPAN)
}

/**
 * Pick a free port for a new worktree and keep the allocation lock until its
 * caller has written the port into the task file. Releasing it earlier would
 * let the next creator look before the reservation was visible and pick the
 * same number.
 */
export async function withWorktreePort<T>(
  home: string,
  task: string,
  work: (port: number) => Promise<T>,
): Promise<T> {
  return aloneOn(portLock(home), async () => {
    const path = taskFile(home, task)
    const existing = await readTask(path)
    const kept = keptPort(existing, path)
    if (kept === 'checkout') {
      throw new Error(`${task} is a shared checkout, which gets no worktree PORT`)
    }
    const port = typeof kept === 'number' ? kept : await allocate(home, task)
    return work(port)
  })
}

/**
 * The port a task's lanes get, allocating and recording one for a worktree
 * made before ports were kept. Null for a shared checkout or no readable task.
 */
export async function ensureWorktreePort(home: string, task: string): Promise<number | null> {
  return aloneOn(portLock(home), async () => {
    const path = taskFile(home, task)
    const existing = await readTask(path)
    const kept = keptPort(existing, path)
    if (kept === 'checkout' || kept === undefined) return null
    if (typeof kept === 'number') return kept
    // Re-read under the file's own write lock: another update may have landed
    // while the port was being allocated, and its fields must not be lost.
    return aloneOn(path, async () => {
      const current = await readTask(path)
      const already = keptPort(current, path)
      if (already === 'checkout' || already === undefined) return null
      if (typeof already === 'number') return already
      const port = await allocate(home, task)
      await rewriteTaskFile(path, { ...(current as Record<string, unknown>), port })
      return port
    })
  })
}

/** The environment every lane of a prepared worktree gets; nothing for a shared checkout. */
export async function worktreePortEnv(home: string, task: string): Promise<Record<string, string>> {
  const port = await ensureWorktreePort(home, task)
  return port === null ? {} : { PORT: String(port) }
}

function portLock(home: string): string {
  return `${home}#worktree-port`
}

function taskFile(home: string, task: string): string {
  return join(taskDir(home, task), 'task.yaml')
}

/** What a file says: absent, shared, an old worktree unassigned, or its kept port. */
function keptPort(file: unknown, path: string): number | 'checkout' | 'unassigned' | undefined {
  if (file === undefined) return undefined
  const parsed = TaskFile.safeParse(file)
  if (!parsed.success) {
    throw new Error(`${path} is not a readable task file: ${parsed.error.message}`)
  }
  if (parsed.data.workspace === 'checkout') return 'checkout'
  return parsed.data.port ?? 'unassigned'
}

async function allocate(home: string, task: string): Promise<number> {
  const taken = await assignedPorts(home, task)
  for (let offset = 0; offset < SPAN; offset++) {
    const candidate = worktreePortCandidate(task, offset)
    // A database or a hot-reload socket is no less occupied for not being a page.
    if (taken.has(candidate) || devServerPorts([candidate]).length === 0) continue
    if (await isFree(candidate)) return candidate
  }
  throw new Error(
    `no free worktree PORT for ${task} between ${WORKTREE_PORT_FIRST} and ${WORKTREE_PORT_LAST}`,
  )
}

/** Every port another task file holds, whether or not its dev server is up now. */
async function assignedPorts(home: string, except: string): Promise<Set<number>> {
  const taken = new Set<number>()
  for (const project of await folders(join(home, 'projects'))) {
    for (const folder of await folders(join(projectDir(home, project), 'tasks'))) {
      const path = join(projectDir(home, project), 'tasks', folder, 'task.yaml')
      const file = await readTask(path)
      if (file === undefined) continue
      const kept = keptPort(file, path)
      if (typeof kept !== 'number') continue
      const id = (file as { id?: unknown }).id
      if ((typeof id === 'string' ? id : `${project}/${folder}`) !== except) taken.add(kept)
    }
  }
  return taken
}

async function folders(path: string): Promise<string[]> {
  try {
    return (await readdir(path, { withFileTypes: true }))
      .filter((one) => one.isDirectory())
      .map((one) => one.name)
      .sort()
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
}

/** YAML at a path; absent is undefined, and a malformed file says where and why. */
async function readTask(path: string): Promise<unknown> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw err
  }
  try {
    return parseYaml(text)
  } catch (error) {
    if (error instanceof YAMLParseError) {
      throw new Error(`${path} is not readable YAML: ${error.message}`)
    }
    throw error
  }
}

/**
 * Bind both wildcards and every local address, then let each go. macOS lets a
 * wildcard and a specific address share a port, so either kind of probe alone
 * can miss a server; together they catch wildcard, loopback and interface binds.
 */
async function isFree(port: number): Promise<boolean> {
  const specific = new Set(['127.0.0.1', '::1'])
  for (const [name, rows] of Object.entries(networkInterfaces())) {
    for (const row of rows ?? []) {
      // A link-local IPv6 address needs its interface's name, not its numeric
      // scope id, in the host Node binds (macOS refuses the numeric form).
      const scoped = row.family === 'IPv6' && row.scopeid > 0
      specific.add(scoped ? `${row.address}%${name}` : row.address)
    }
  }
  // Different specific addresses can be probed together. Each answer comes
  // only after its socket closed, so the wildcard probes below meet no probe
  // of ours still holding the port (which Linux would read as a collision).
  const bound = await Promise.all(
    [...specific].map((host) => canBind(port, host, host.includes(':'))),
  )
  if (bound.some((free) => !free)) return false
  return (await canBind(port, '0.0.0.0', false)) && canBind(port, '::', true)
}

async function canBind(port: number, host: string, ipv6Only: boolean): Promise<boolean> {
  const server = createServer()
  return new Promise((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') {
        resolve(false)
        return
      }
      const code = error.code ?? ''
      const noStack =
        ipv6Only &&
        (['EAFNOSUPPORT', 'EPROTONOSUPPORT'].includes(code) ||
          (host === '::' && code === 'EADDRNOTAVAIL'))
      if (noStack) {
        resolve(true)
        return
      }
      // A failed look is not an occupied port: say what could not be asked.
      reject(new Error(`could not probe port ${port} on ${host}: ${error.message}`))
    })
    server.listen({ port, host, ipv6Only, reusePort: false, exclusive: true }, () =>
      server.close(() => resolve(true)),
    )
  })
}
