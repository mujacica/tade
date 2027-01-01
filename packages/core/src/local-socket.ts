import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { Stats } from 'node:fs'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { connect, type Server, type Socket } from 'node:net'
import { dirname } from 'node:path'
import { ownersAlone } from './private.ts'
import { rename } from './rename.ts'

// How two of Tade's processes on one machine talk: one listens at a path, the other
// dials the same path.
//
// On macOS and Linux that is a Unix socket, which its file's mode and its folder's keep
// to one person. Windows has named pipes instead, which are in no folder: every account
// can list them and, by default, open one to read. So there the path holds a small private
// file, the door: the pipe's name and two secrets, all new at every listen. Who dials says
// the first secret in its first line and is told nothing before it. Who listens answers
// with the second, because a pipe's name is free again once its process has died, and
// another account could be listening on it by then. So whoever can read the file can
// talk, as with a socket, and nobody passes the path around differently.

/** A socket path longer than this fails to bind; macOS's limit is 104 bytes with its ending. */
const PATH_MOST = 100
const LINE_MOST = 256
/** How long the first line of either end may take. */
const WITHIN_MS = 10_000

/** The machine this is on: this one, unless a test says another. */
export interface LocalOn {
  platform?: NodeJS.Platform
  /** What a listener binds on Windows. */
  address?: () => string
  within?: number
}

/** What the file at the path holds on Windows. */
interface Door {
  pipe: string
  /** Said by who dials, first. */
  secret: string
  /** Said back by who listens. */
  answer: string
}

/** The one place a pipe is named. Never guessable, so nobody can be listening on it first. */
const pipeAddress = (): string => `\\\\.\\pipe\\tade-${randomBytes(16).toString('hex')}`

const keyed = (on: LocalOn): boolean => (on.platform ?? process.platform) === 'win32'

/** Whether a path is short enough to listen at. A door is a file, so on Windows every one is. */
export const socketFits = (path: string, on: LocalOn = {}): boolean =>
  keyed(on) || Buffer.byteLength(path) <= PATH_MOST

/** Whether what is at a listener's path is one: a socket, and on Windows a door. */
export const isLocalSocket = (at: Stats, on: LocalOn = {}): boolean =>
  keyed(on) ? at.isFile() : at.isSocket()

/**
 * Listen at `path`, in place of whatever was left there, and hand over each connection
 * that may talk. Closing the server and removing the path is the caller's, on every system.
 */
export async function listenLocal(
  server: Server,
  path: string,
  onSocket: (socket: Socket) => void,
  on: LocalOn = {},
): Promise<void> {
  await rm(path, { force: true })
  if (!keyed(on)) {
    server.on('connection', onSocket)
    await listening(server, path)
    return
  }
  const folder = dirname(path)
  if ((on.platform ?? process.platform) === process.platform && !ownersAlone(folder)) {
    throw new Error(
      `${folder} is outside your Windows profile, where other accounts on this PC may read what Tade's processes prove themselves with: put TADE_HOME, and TADE_RUNTIME_DIR where it is set, inside your profile folder`,
    )
  }
  const door: Door = {
    pipe: (on.address ?? pipeAddress)(),
    secret: randomBytes(32).toString('hex'),
    answer: randomBytes(32).toString('hex'),
  }
  server.on('connection', (socket) => {
    firstLine(socket, on.within ?? WITHIN_MS, (said) => {
      if (said === null || !same(said, door.secret)) {
        socket.destroy()
        return
      }
      socket.write(`${door.answer}\n`)
      onSocket(socket)
    })
  })
  await listening(server, door.pipe)
  // Last, and whole: who finds the door finds somebody behind it.
  const beside = `${path}.${process.pid}.tmp`
  try {
    await writeFile(beside, JSON.stringify(door), { mode: 0o600 })
    await rename(beside, path)
  } catch (err) {
    server.close()
    await rm(beside, { force: true }).catch((also: unknown) => {
      throw new AggregateError(
        [err, also],
        `${String(err)}; and ${beside} could not be taken away: ${String(also)}`,
      )
    })
    throw err
  }
}

/** Dial who listens at `path`; rejects where nobody does, or where it is not who wrote the door. */
export async function connectLocal(path: string, on: LocalOn = {}): Promise<Socket> {
  if (!keyed(on)) return connected(connect(path))
  const door = JSON.parse(await readFile(path, 'utf8')) as Door
  const socket = await connected(connect(door.pipe))
  return new Promise((resolve, reject) => {
    firstLine(socket, on.within ?? WITHIN_MS, (said) => {
      if (said !== null && same(said, door.answer)) return resolve(socket)
      socket.destroy()
      reject(new Error(`who listens for ${path} did not prove it is Tade`))
    })
    socket.write(`${door.secret}\n`)
  })
}

function connected(socket: Socket): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const fail = (err: Error) => {
      socket.destroy()
      reject(err)
    }
    socket.once('error', fail)
    socket.once('connect', () => {
      socket.removeListener('error', fail)
      resolve(socket)
    })
  })
}

function listening(server: Server, address: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(address, () => {
      server.removeListener('error', reject)
      resolve()
    })
  })
}

function same(said: string, secret: string): boolean {
  const [a, b] = [Buffer.from(said), Buffer.from(secret)]
  return a.byteLength === b.byteLength && timingSafeEqual(a, b)
}

/**
 * The first line of a connection, or null where it ended, took too long or ran on. What
 * came after it is put back. Read on `readable` rather than `data`, so the stream is as
 * nobody had touched it: the next `data` listener starts it flowing.
 */
function firstLine(socket: Socket, within: number, then: (line: string | null) => void): void {
  let had = Buffer.alloc(0)
  const done = (line: string | null) => {
    clearTimeout(timer)
    socket.off('readable', look)
    socket.off('error', gone)
    socket.off('close', gone)
    // Destroyed next, and an error on the way out has nobody else to hear it.
    if (line === null) socket.on('error', gone)
    then(line)
  }
  let ended = false
  const gone = () => {
    if (ended) return
    ended = true
    done(null)
  }
  const look = () => {
    for (let chunk = socket.read() as Buffer | null; chunk; chunk = socket.read()) {
      had = Buffer.concat([had, chunk])
      const end = had.indexOf(0x0a)
      if (end > LINE_MOST || (end < 0 && had.byteLength > LINE_MOST)) return gone()
      if (end < 0) continue
      const rest = had.subarray(end + 1)
      if (rest.byteLength > 0) socket.unshift(rest)
      ended = true
      return done(had.subarray(0, end).toString('utf8'))
    }
  }
  const timer = setTimeout(gone, within)
  socket.on('readable', look)
  socket.on('error', gone)
  socket.on('close', gone)
}
