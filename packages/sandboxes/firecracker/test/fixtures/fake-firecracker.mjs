#!/usr/bin/env node
// A Firecracker with no VM in it, for proving the provider where there is no
// KVM (Amir's rule: fakes, never the real thing, in tests). It serves the same
// API socket the real one does (`--api-sock`, relative to where it is
// started), keeps every call it is asked in `fake-calls.jsonl` beside it, and
// plays the guest by running the provider's own guest agent here, behind the
// hybrid-vsock handshake Firecracker uses (`CONNECT <port>` → `OK <n>`), and
// the guest init's egress: a Unix socket at `tade.egress` whose connections go
// to `<vsock socket>_<tade.egress_port>`, as Firecracker hands a guest's
// connection to the host. What it does not do is contain anything: the
// "guest's" paths are this machine's.
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as createHttp } from 'node:http'
import { connect, createServer } from 'node:net'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const AGENT = fileURLToPath(new URL('../../src/guest/agent.mjs', import.meta.url))
const args = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('Firecracker v1.99.0-fake')
  process.exit(0)
}
const api = args[args.indexOf('--api-sock') + 1]
const id = args[args.indexOf('--id') + 1]

let state = 'Not started'
let boot = null
let drive = null
let vsock = null
const agents = new Set()
const listening = []
const held = []
/**
 * How long a booted guest has nothing on its vsock port: a kernel booting and
 * an init not yet at its socat. Until then the real Firecracker closes a
 * `CONNECT` without a word, and so does this, so a client that took that for
 * an answer is caught here rather than on the first real VM.
 */
const BOOT_MS = 300
let listensFrom = Number.POSITIVE_INFINITY

const record = (call) => appendFileSync('fake-calls.jsonl', `${JSON.stringify({ id, ...call })}\n`)

function param(name) {
  for (const word of (boot?.boot_args ?? '').split(' ')) {
    if (word.startsWith(`tade.${name}=`)) return word.slice(name.length + 6)
  }
  return null
}

/** The guest's side of vsock: one agent per connection to its port, as the guest init's socat does. */
function serveVsock(path) {
  rmSync(path, { force: true })
  const server = createServer((socket) => {
    if (state === 'Paused') {
      held.push(socket)
      socket.pause()
      return
    }
    answerVsock(socket)
  })
  server.listen(path)
  listening.push(server)
}

function answerVsock(socket) {
  let line = Buffer.alloc(0)
  const onData = (chunk) => {
    line = Buffer.concat([line, chunk])
    const end = line.indexOf(10)
    if (end < 0) return
    socket.off('data', onData)
    const asked = line.subarray(0, end).toString('utf8')
    const rest = line.subarray(end + 1)
    if (asked !== `CONNECT ${param('agent') ?? '52'}` || Date.now() < listensFrom) {
      socket.destroy()
      return
    }
    socket.write('OK 1073741824\n')
    const agent = spawn(process.execPath, [AGENT], { stdio: ['pipe', 'pipe', 'inherit'] })
    agents.add(agent)
    agent.on('exit', () => {
      agents.delete(agent)
      socket.end()
    })
    agent.stdout.pipe(socket)
    agent.stdin.on('error', () => {})
    if (rest.length > 0) agent.stdin.write(rest)
    socket.pipe(agent.stdin)
    socket.on('error', () => agent.stdin.end())
  }
  socket.on('data', onData)
  socket.resume()
}

/** The guest init's way out: connections to its egress socket leave by vsock to the host. */
function serveEgress() {
  const at = param('egress')
  const port = param('egress_port')
  if (!at || !port || !vsock) return
  mkdirSync(dirname(at), { recursive: true })
  rmSync(at, { force: true })
  const server = createServer((inside) => {
    const out = connect(`${vsock}_${port}`)
    inside.pipe(out).pipe(inside)
    inside.on('error', () => out.destroy())
    out.on('error', () => inside.destroy())
  })
  server.listen(at)
  listening.push(server)
}

function started(running) {
  listensFrom = Date.now() + BOOT_MS
  serveVsock(vsock)
  serveEgress()
  state = running ? 'Running' : 'Paused'
}

const routes = {
  'GET /': () => [200, { id, state, vmm_version: '1.99.0-fake' }],
  'PUT /machine-config': () => (state === 'Not started' ? [204] : [400, 'already started']),
  'PUT /boot-source': (body) => {
    boot = body
    return [204]
  },
  'PUT /drives/rootfs': (body) => {
    if (!existsSync(body.path_on_host)) return [400, `no drive at ${body.path_on_host}`]
    drive = body.path_on_host
    return [204]
  },
  'PUT /vsock': (body) => {
    vsock = body.uds_path
    return [204]
  },
  'PUT /actions': (body) => {
    if (body.action_type !== 'InstanceStart') return [400, 'unknown action']
    if (!boot || !drive || !vsock) return [400, 'not configured']
    started(true)
    return [204]
  },
  'PATCH /vm': (body) => {
    if (state === 'Not started') return [400, 'not started']
    if (body.state === 'Paused') state = 'Paused'
    else if (body.state === 'Resumed') {
      state = 'Running'
      for (const socket of held.splice(0)) answerVsock(socket)
    } else return [400, 'unknown state']
    return [204]
  },
  'PUT /snapshot/create': (body) => {
    if (state !== 'Paused') return [400, 'the microVM must be paused to be snapshotted']
    writeFileSync(body.snapshot_path, JSON.stringify({ boot, drive, vsock }))
    writeFileSync(body.mem_file_path, 'memory of a fake')
    return [204]
  },
  'PUT /snapshot/load': (body) => {
    if (state !== 'Not started') return [400, 'already started']
    const saved = JSON.parse(readFileSync(body.snapshot_path, 'utf8'))
    readFileSync(body.mem_backend.backend_path)
    if (!existsSync(saved.drive)) return [400, `no drive at ${saved.drive}`]
    boot = saved.boot
    drive = saved.drive
    vsock = saved.vsock
    started(body.resume_vm === true)
    return [204]
  },
}

const http = createHttp((req, res) => {
  const chunks = []
  req.on('data', (chunk) => chunks.push(chunk))
  req.on('end', () => {
    const text = Buffer.concat(chunks).toString('utf8')
    const body = text ? JSON.parse(text) : null
    record({ method: req.method, path: req.url, body })
    const route = routes[`${req.method} ${req.url}`]
    const [status, answer] = route ? route(body) : [400, `no route ${req.method} ${req.url}`]
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(
      answer === undefined
        ? ''
        : JSON.stringify(typeof answer === 'string' ? { fault_message: answer } : answer),
    )
  })
})
rmSync(api, { force: true })
http.listen(api)

function end() {
  for (const agent of agents) agent.kill('SIGKILL')
  process.exit(0)
}
process.on('SIGTERM', end)
process.on('SIGINT', end)
