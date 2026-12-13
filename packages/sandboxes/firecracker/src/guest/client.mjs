import { connect } from 'node:net'
import { frame, readFrames } from './frames.mjs'

// The node's end of one thing asked of a Firecracker box's guest agent: a
// process run, a file read or written. It is the line a box's `program` hands
// over (`BoxProgram`), so whoever holds a process here — `exec` collecting its
// output, a person's terminal, the sandbox driver's tmux client — holds this,
// and ending it ends what it ran in the box: the guest agent sees the
// connection go and ends the process.
//
// What it is asked comes in its environment (`TADE_BOX_PROCESS`), never on its
// command line, since that may carry the box's secrets; the variable is taken
// out before anything else runs. It reaches the guest through Firecracker's
// vsock socket on this machine (`TADE_BOX_UDS`, relative to the box's folder,
// where it is started, so a deep folder is not a socket path too long to
// open): `CONNECT <port>` and Firecracker's `OK` first, then frames.
//
// Its exit is the process's: its code, or 128 and the signal's number where it
// was killed. 125 is this end failing — the box not answering — said on
// standard error. Plain JavaScript: it runs under the node's own Node,
// whatever that strips.

const ask = JSON.parse(process.env.TADE_BOX_PROCESS ?? 'null')
delete process.env.TADE_BOX_PROCESS
const uds = process.env.TADE_BOX_UDS ?? 'v.sock'
const port = Number(process.env.TADE_BOX_PORT ?? '52')

const SIGNALS = { SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGKILL: 9, SIGTERM: 15, SIGPIPE: 13 }

function fail(message) {
  process.stderr.write(`the box did not answer: ${message}\n`)
  process.exit(125)
}

if (!ask || typeof ask.op !== 'string') fail('there is nothing to ask of it')

const socket = connect(uds)
socket.on('error', (cause) => fail(cause.message))

let greeted = false
let greeting = Buffer.alloc(0)
socket.once('connect', () => socket.write(`CONNECT ${port}\n`))

function onGreeted(rest) {
  greeted = true
  const tty = ask.op === 'run' && ask.terminal === true && process.stdin.isTTY
  if (tty) {
    ask.cols = process.stdout.columns || ask.cols || 80
    ask.rows = process.stdout.rows || ask.rows || 24
  }
  readFrames(socket, answered)
  if (rest.length > 0) socket.emit('data', rest)
  if (ask.op === 'write') {
    // What is written comes on standard input, which may be more than an environment holds.
    const chunks = []
    process.stdin.on('data', (chunk) => chunks.push(chunk))
    process.stdin.on('end', () =>
      socket.write(frame({ ...ask, b64: Buffer.concat(chunks).toString('base64') })),
    )
    return
  }
  socket.write(frame(ask))
  if (ask.op !== 'run') return
  if (tty) {
    process.stdin.setRawMode(true)
    process.stdout.on('resize', () =>
      socket.write(
        frame({ op: 'resize', cols: process.stdout.columns, rows: process.stdout.rows }),
      ),
    )
  }
  process.stdin.on('data', (chunk) =>
    socket.write(frame({ op: 'in', b64: chunk.toString('base64') })),
  )
  process.stdin.on('end', () => socket.write(frame({ op: 'eof' })))
  // Ended out here: what it ran in the box is ended too (the agent sees the connection go).
  for (const name of ['SIGTERM', 'SIGHUP', 'SIGINT']) {
    process.on(name, () => {
      socket.destroy()
      process.exit(128 + SIGNALS[name])
    })
  }
}

const onGreeting = (chunk) => {
  greeting = Buffer.concat([greeting, chunk])
  const end = greeting.indexOf(10)
  if (end < 0) return
  const line = greeting.subarray(0, end).toString('utf8')
  if (!line.startsWith('OK')) fail(`its vsock said "${line}"`)
  socket.off('data', onGreeting)
  onGreeted(greeting.subarray(end + 1))
}
socket.on('data', onGreeting)

/** Whether the agent said how it ended, after which the connection closing is expected. */
let done = false

function answered(message) {
  if (['exit', 'data', 'ok', 'error'].includes(message.op)) done = true
  if (message.op === 'out') {
    ;(message.fd === 2 ? process.stderr : process.stdout).write(Buffer.from(message.b64, 'base64'))
  } else if (message.op === 'exit') {
    if (message.error) process.stderr.write(`${message.error}\n`)
    const code = message.code ?? 128 + (SIGNALS[message.signal] ?? 9)
    process.stdout.write('', () => process.exit(code))
  } else if (message.op === 'data') {
    process.stdout.write(Buffer.from(message.b64, 'base64'), () => process.exit(0))
  } else if (message.op === 'ok') {
    process.exit(0)
  } else if (message.op === 'error') {
    process.stderr.write(`${message.message}\n`)
    process.exit(message.code === 'ENOENT' ? 2 : 1)
  }
}

// Closed before its `OK` is a guest with nothing listening yet — a kernel
// still booting, an init not yet at its socat — which Firecracker answers by
// closing the connection without a word. Said, never taken for a process
// that ran and ended well: that read every box as up the moment its
// Firecracker was, and every program in it as run, with nothing to show.
socket.on('close', () => {
  if (!greeted) fail('its vsock closed before the guest agent answered')
  if (!done) fail('the connection closed before it said how the process ended')
})
