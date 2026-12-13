import { type ChildProcess, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Reach } from './run.ts'
import type { Machine } from './vm.ts'

// The way into a lent machine: the system's own ssh, as root, with a key made
// for this run alone in a folder only this user can read, and a known-hosts
// file of its own — so nothing of the person's ssh setup is read or written,
// and the key is gone when the run is.

export interface RunKey {
  dir: string
  privateKey: string
  publicKey: string
  remove(): void
}

/** A fresh ed25519 key for one run. */
export async function runKey(): Promise<RunKey> {
  const dir = mkdtempSync(join(tmpdir(), 'tade-cloud-test-'))
  const privateKey = join(dir, 'id_ed25519')
  const made = await finished(
    spawn('ssh-keygen', [
      '-q',
      '-t',
      'ed25519',
      '-N',
      '',
      '-C',
      'tade-cloud-test',
      '-f',
      privateKey,
    ]),
    30_000,
  )
  if (made.code !== 0) throw new Error(`ssh-keygen failed: ${made.out}`)
  return {
    dir,
    privateKey,
    publicKey: readFileSync(`${privateKey}.pub`, 'utf8').trim(),
    remove: () => rmSync(dir, { recursive: true, force: true }),
  }
}

function finished(child: ChildProcess, within: number): Promise<{ code: number; out: string }> {
  return new Promise((resolve, reject) => {
    const out: Buffer[] = []
    child.stdout?.on('data', (chunk: Buffer) => out.push(chunk))
    child.stderr?.on('data', (chunk: Buffer) => out.push(chunk))
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error(`${child.spawnargs[0]} did not finish within ${within / 1000} s`))
    }, within)
    child.on('error', (cause) => {
      clearTimeout(timer)
      reject(cause)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code: code ?? -1, out: Buffer.concat(out).toString('utf8') })
    })
  })
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => resolve(port))
    })
  })
}

function answers(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(port, '127.0.0.1')
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    // Refused is the answer here — not open yet — and the caller waits again.
    socket.once('error', () => resolve(false))
  })
}

export function sshReach(machine: Machine, key: RunKey): Reach {
  const options = [
    '-i',
    key.privateKey,
    '-o',
    'BatchMode=yes',
    '-o',
    'IdentitiesOnly=yes',
    '-o',
    'StrictHostKeyChecking=accept-new',
    '-o',
    `UserKnownHostsFile=${join(key.dir, 'known_hosts')}`,
    '-o',
    'ConnectTimeout=10',
  ]
  const at = `root@${machine.address}`
  const forwards: ChildProcess[] = []
  return {
    run: (command, within) => finished(spawn('ssh', [...options, at, command]), within),
    upload: async (local, remote, within) => {
      const copied = await finished(
        spawn('scp', [...options, '-q', local, `${at}:${remote}`]),
        within,
      )
      if (copied.code !== 0) throw new Error(`scp failed: ${copied.out}`)
    },
    forward: async (port) => {
      const here = await freePort()
      const child = spawn('ssh', [...options, '-N', '-L', `${here}:127.0.0.1:${port}`, at], {
        stdio: 'ignore',
      })
      forwards.push(child)
      const until = Date.now() + 20_000
      while (!(await answers(here))) {
        if (Date.now() >= until || child.exitCode !== null) {
          child.kill()
          throw new Error(`the forward to the machine's port ${port} did not open`)
        }
        await new Promise((done) => setTimeout(done, 250))
      }
      return {
        url: `http://127.0.0.1:${here}`,
        close: async () => {
          child.kill()
        },
      }
    },
    close: async () => {
      for (const child of forwards) child.kill()
    },
  }
}
