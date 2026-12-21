import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { devServerPorts, projectDir, TaskFile, taskDir, WorktreePort } from '@tade/core'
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
    const existing = await readTask(taskFile(home, task))
    const kept = keptPort(existing)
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
    const kept = keptPort(existing)
    if (kept === 'checkout' || kept === undefined) return null
    if (typeof kept === 'number') return kept
    // Re-read under the file's own write lock: another update may have landed
    // while the port was being allocated, and its fields must not be lost.
    return aloneOn(path, async () => {
      const current = await readTask(path)
      const already = keptPort(current)
      if (already === 'checkout' || already === undefined) return null
      if (typeof already === 'number') return already
      if (!TaskFile.safeParse(current).success) return null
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

/** What a file says: unreadable, shared, an old worktree unassigned, or its kept port. */
function keptPort(file: unknown): number | 'checkout' | 'unassigned' | undefined {
  const parsed = TaskFile.safeParse(file)
  if (!parsed.success) return undefined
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
      const file = await readTask(join(projectDir(home, project), 'tasks', folder, 'task.yaml'))
      if (!file || typeof file !== 'object' || Array.isArray(file)) continue
      const id = 'id' in file && typeof file.id === 'string' ? file.id : `${project}/${folder}`
      if (id === except) continue
      const port = WorktreePort.safeParse('port' in file ? file.port : undefined)
      if (port.success) taken.add(port.data)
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

/** YAML at a path; absent or malformed is null, but a failed read is not hidden. */
async function readTask(path: string): Promise<unknown> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
  try {
    return parseYaml(text)
  } catch (error) {
    // A malformed task file is no readable task; an unexpected failure is not hidden.
    if (error instanceof YAMLParseError) return null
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
  for (const rows of Object.values(networkInterfaces())) {
    for (const row of rows ?? []) specific.add(row.address)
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
  return new Promise((resolve) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      // No IPv6 stack means no IPv6 listener to collide with; every other
      // failure keeps the number unassigned rather than guessed free.
      const noStack = ['EAFNOSUPPORT', 'EADDRNOTAVAIL', 'EPROTONOSUPPORT'].includes(
        error.code ?? '',
      )
      resolve(ipv6Only && noStack)
    })
    server.listen({ port, host, ipv6Only, reusePort: false, exclusive: true }, () =>
      server.close(() => resolve(true)),
    )
  })
}
