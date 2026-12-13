import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { frame, readFrames } from './frames.mjs'

// The guest agent: what runs a box's processes and touches its files inside a
// Firecracker VM. The guest's init listens on a vsock port and starts this once
// per connection, the connection as its standard input and output (`socat
// VSOCK-LISTEN … EXEC:`), so one connection is one thing asked: a process run
// and streamed, a file read, a file written. It holds nothing between
// connections, and it knows nothing of keys: whatever environment a process
// is started with comes in its request, from the node's memory, and is
// written down nowhere here.
//
// A process on a terminal gets a pseudo-terminal in the guest from `script`,
// sized with `stty` before its program starts and resized by `stty -F` on the
// terminal `script` made, which the kernel answers with SIGWINCH as it would a
// window being dragged. Plain JavaScript, because the guest's Node is whatever
// the image has.

const out = process.stdout
let ended = false

function say(message) {
  out.write(frame(message))
}

function finish(message) {
  if (ended) return
  ended = true
  out.write(frame(message), () => process.exit(0))
}

/** A word for a POSIX shell, in single quotes. */
const quoted = (word) => `'${String(word).replace(/'/g, `'\\''`)}'`

/** The terminal a `script` started its program on, read out of /proc; null until it has one. */
function terminalOf(pid) {
  try {
    const children = readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim().split(/\s+/)
    if (!children[0]) return null
    const tty = readlinkSync(`/proc/${children[0]}/fd/0`)
    return tty.startsWith('/dev/pts/') ? tty : null
  } catch (cause) {
    // A child gone, or not started yet, has no terminal to say.
    if (cause.code === 'ENOENT' || cause.code === 'ESRCH') return null
    throw cause
  }
}

function run(ask) {
  const terminal = ask.terminal === true
  const argv = ask.argv
  const child = terminal
    ? spawn(
        'script',
        [
          '-qefc',
          `stty rows ${Number(ask.rows) || 24} cols ${Number(ask.cols) || 80} 2>/dev/null; exec ${argv.map(quoted).join(' ')}`,
          '/dev/null',
        ],
        { cwd: ask.cwd, env: ask.env, stdio: ['pipe', 'pipe', 'pipe'], detached: true },
      )
    : spawn(argv[0], argv.slice(1), {
        cwd: ask.cwd,
        env: ask.env,
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: true,
      })
  let gone = false
  const signal = (name) => {
    if (gone || child.pid === undefined) return
    try {
      process.kill(-child.pid, name)
    } catch (cause) {
      // Gone between the look and the signal is what was wanted.
      if (cause.code !== 'ESRCH') throw cause
    }
  }
  child.on('error', (cause) => {
    gone = true
    finish({ op: 'exit', code: 127, signal: null, error: cause.message })
  })
  child.stdout.on('data', (chunk) => say({ op: 'out', fd: 1, b64: chunk.toString('base64') }))
  child.stderr.on('data', (chunk) => say({ op: 'out', fd: 2, b64: chunk.toString('base64') }))
  child.stdin.on('error', () => {})
  child.on('close', (code, sig) => {
    gone = true
    finish({ op: 'exit', code, signal: sig })
  })
  later = (message) => {
    if (message.op === 'in') child.stdin.write(Buffer.from(message.b64, 'base64'))
    else if (message.op === 'eof') child.stdin.end()
    else if (message.op === 'kill') signal('SIGKILL')
    else if (message.op === 'resize' && terminal) {
      const tty = child.pid === undefined ? null : terminalOf(child.pid)
      if (tty)
        spawnSync('stty', ['-F', tty, 'rows', String(message.rows), 'cols', String(message.cols)])
    }
  }
  // The node's end gone: a terminal is hung up, as a window closing does;
  // anything else is ended, as the process that held it was.
  process.stdin.on('end', () => signal(terminal ? 'SIGHUP' : 'SIGKILL'))
  process.stdin.on('error', () => signal(terminal ? 'SIGHUP' : 'SIGKILL'))
}

function answerOne(ask) {
  if (ask.op === 'run') return run(ask)
  try {
    if (ask.op === 'read') {
      finish({ op: 'data', b64: readFileSync(ask.path).toString('base64') })
    } else if (ask.op === 'write') {
      mkdirSync(dirname(ask.path), { recursive: true })
      writeFileSync(ask.path, Buffer.from(ask.b64, 'base64'))
      if (typeof ask.mode === 'number') chmodSync(ask.path, ask.mode)
      finish({ op: 'ok' })
    } else {
      finish({ op: 'error', message: `the guest agent does not know "${ask.op}"` })
    }
  } catch (cause) {
    finish({ op: 'error', message: cause.message, code: cause.code ?? null })
  }
}

let asked = false
/** What frames after the first are for: a running process's input. */
let later = null
readFrames(process.stdin, (message) => {
  if (asked) return later?.(message)
  asked = true
  answerOne(message)
})
process.stdin.on('end', () => {
  if (!asked) process.exit(0)
})
