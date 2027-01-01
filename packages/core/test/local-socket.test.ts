import { spawn } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  connectLocal,
  isLocalSocket,
  type LocalOn,
  listenLocal,
  socketFits,
} from '../src/local-socket.ts'

// Two processes on one machine, as this one has them, and as Windows does.
// On Windows both are real pipes. Elsewhere the Windows way is held too, its
// door and secrets real and a Unix socket standing where the pipe would be.

const here = process.platform === 'win32'
const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

/** The Windows way, on whatever this runs on. */
function windows(dir: string, over: LocalOn = {}): LocalOn {
  return {
    platform: 'win32',
    ...(here ? {} : { address: () => join(dir, 'pipe') }),
    ...over,
  }
}

/** A listener that says back what it hears, each line after `heard `. */
async function echo(path: string, on: LocalOn) {
  const heard: string[] = []
  const server = createServer()
  await listenLocal(
    server,
    path,
    (socket) => {
      closing.push(() => socket.destroy())
      socket.on('error', () => {})
      socket.setEncoding('utf8')
      socket.on('data', (chunk: string) => {
        heard.push(chunk)
        socket.write(`heard ${chunk}`)
      })
    },
    on,
  )
  closing.push(() => server.close())
  return { server, heard }
}

const SOURCE = new URL('../src/local-socket.ts', import.meta.url).href

/** Another process, dialling the path and saying `hello`: what it was answered, and how it ended. */
function another(path: string, platform: NodeJS.Platform) {
  const script = `
    import { connectLocal } from ${JSON.stringify(SOURCE)}
    const socket = await connectLocal(process.argv[1], { platform: process.argv[2] })
    socket.setEncoding('utf8')
    socket.on('data', (said) => { process.stdout.write(said); socket.end() })
    socket.write('hello\\n')`
  const child = spawn(
    process.execPath,
    ['--input-type=module', '-e', script, '--', path, platform],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  )
  return new Promise<{ code: number | null; out: string; err: string }>((resolve, reject) => {
    let out = ''
    let err = ''
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk: Buffer) => {
      err += chunk.toString('utf8')
    })
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, out, err }))
  })
}

/** Everything a connection is sent until it is over. */
function untilOver(socket: Socket): Promise<string> {
  return new Promise((resolve) => {
    let said = ''
    socket.on('data', (chunk: Buffer) => {
      said += chunk.toString('utf8')
    })
    socket.on('error', () => {})
    socket.on('close', () => resolve(said))
  })
}

const doorAt = (path: string) =>
  JSON.parse(readFileSync(path, 'utf8')) as { pipe: string; secret: string; answer: string }

describe('two processes on one machine', () => {
  it('talk, as this machine has it', async () => {
    const path = join(tmp('tade-local-'), 's')
    const { heard } = await echo(path, {})
    expect(isLocalSocket(lstatSync(path))).toBe(true)
    const said = await another(path, process.platform)
    expect(said).toEqual({ code: 0, out: 'heard hello\n', err: said.err })
    expect(heard).toEqual(['hello\n'])
  }, 60_000)

  it('talk, as Windows has it', async () => {
    const dir = tmp('tade-local-')
    const path = join(dir, 's')
    const { heard } = await echo(path, windows(dir))
    expect(isLocalSocket(lstatSync(path), { platform: 'win32' })).toBe(true)
    const said = await another(path, 'win32')
    expect(said).toEqual({ code: 0, out: 'heard hello\n', err: said.err })
    expect(heard).toEqual(['hello\n'])
  }, 60_000)

  it('is refused where nobody listens', async () => {
    const path = join(tmp('tade-local-'), 's')
    await expect(connectLocal(path)).rejects.toThrow()
    await expect(connectLocal(path, { platform: 'win32' })).rejects.toThrow('ENOENT')
  })
})

describe('a pipe on Windows', () => {
  it('refuses who does not say the secret, telling them nothing', async () => {
    const dir = tmp('tade-local-')
    const path = join(dir, 's')
    const { heard } = await echo(path, windows(dir))
    const { pipe, secret } = doorAt(path)
    for (const said of ['hello\n', `${'0'.repeat(secret.length)}\n`, `${secret}x\n`, '\n']) {
      const socket = connect(pipe)
      const over = untilOver(socket)
      socket.write(said)
      expect(await over, said).toBe('')
    }
    const endless = connect(pipe)
    const over = untilOver(endless)
    endless.write('x'.repeat(4096))
    expect(await over).toBe('')
    expect(heard).toEqual([])
  })

  it('hangs up on who says nothing', async () => {
    const dir = tmp('tade-local-')
    const path = join(dir, 's')
    await echo(path, windows(dir, { within: 20 }))
    expect(await untilOver(connect(doorAt(path).pipe))).toBe('')
  })

  it('hands on what came with the secret, and nothing of the secret', async () => {
    const dir = tmp('tade-local-')
    const path = join(dir, 's')
    const { heard } = await echo(path, windows(dir))
    const { pipe, secret } = doorAt(path)
    const socket = connect(pipe)
    closing.push(() => socket.destroy())
    socket.on('error', () => {})
    socket.write(`${secret}\nfirst\n`)
    await vi.waitFor(() => expect(heard.join('')).toBe('first\n'))
  })

  it('is not talked to where somebody else listens at its name', async () => {
    const dir = tmp('tade-local-')
    const path = join(dir, 's')
    const pipe = here ? `\\\\.\\pipe\\tade-test-${process.pid}` : join(dir, 'pipe')
    const other: Server = createServer((socket) => {
      socket.on('error', () => {})
      socket.write(`${'f'.repeat(64)}\n`)
    })
    await new Promise<void>((resolve) => other.listen(pipe, resolve))
    closing.push(() => other.close())
    writeFileSync(path, JSON.stringify({ pipe, secret: 'a'.repeat(64), answer: 'b'.repeat(64) }))
    await expect(connectLocal(path, { platform: 'win32' })).rejects.toThrow('did not prove')
  })

  it('has a new name and new secrets at every listen', async () => {
    const dir = tmp('tade-local-')
    const path = join(dir, 's')
    const first = await echo(path, windows(dir))
    const was = doorAt(path)
    await new Promise<void>((resolve) => first.server.close(() => resolve()))
    rmSync(join(dir, 'pipe'), { force: true })
    await echo(path, windows(dir))
    const now = doorAt(path)
    expect(now.secret).not.toBe(was.secret)
    expect(now.answer).not.toBe(was.answer)
    if (here) expect(now.pipe).not.toBe(was.pipe)
  })

  it('takes a path of any length, which a socket does not', () => {
    const long = `/home/${'x'.repeat(200)}/s`
    expect(socketFits(long, { platform: 'win32' })).toBe(true)
    expect(socketFits(long, { platform: 'darwin' })).toBe(false)
    expect(socketFits('/tmp/s', { platform: 'darwin' })).toBe(true)
  })

  it.runIf(here)('is not opened from a folder other accounts may read', async () => {
    const dir = process.env.SystemRoot ?? 'C:\\Windows'
    const path = join(dir, 'tade-test-s')
    await expect(listenLocal(createServer(), path, () => {})).rejects.toThrow('profile')
    expect(existsSync(path)).toBe(false)
  })
})
