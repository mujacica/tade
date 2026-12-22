import { readdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { projectDir, TaskFile, taskDir } from '@tade/core'
import { parse as parseYaml, YAMLParseError } from 'yaml'
import { aloneOn, rewriteTaskFile } from './task-file-write.ts'

// A prepared worktree's stable dev-server port. The task file is the record:
// a lane asked again, a worktree put back, or a home restored reads the same
// number rather than deriving a new one from a path or a clock. Allocation is
// serialised per home, and every other task's file is read before a number is
// picked, so two tasks never hold the same assignment even while neither has
// a dev server listening yet.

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
 * made before ports were kept. Null for a shared checkout or no task file.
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
  // The OS answers what is free now. Its answer is checked against assignments
  // whose servers are not up, since those are invisible to the OS's probe.
  for (let attempt = 0; attempt < 100; attempt++) {
    let candidate: number
    try {
      candidate = await freeWorktreePort()
    } catch (error) {
      throw new Error(
        `could not pick a worktree PORT for ${task}: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    if (!taken.has(candidate)) return candidate
  }
  throw new Error(
    `could not pick a worktree PORT for ${task} beside ${taken.size} other assignments`,
  )
}

/** Ask the OS for a port nobody is listening on, then release it for the task's server. */
export async function freeWorktreePort(): Promise<number> {
  const server = createServer()
  return new Promise((resolve, reject) => {
    server.once('error', (error) => {
      reject(new Error(`the OS could not provide a free port: ${error.message}`))
    })
    server.listen({ port: 0, reusePort: false, exclusive: true }, () => {
      const address = server.address()
      if (address === null || typeof address === 'string') {
        server.close(() => reject(new Error('the OS provided no TCP port')))
        return
      }
      server.close((error) => {
        if (error) reject(new Error(`the port probe could not close: ${error.message}`))
        else resolve(address.port)
      })
    })
  })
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
