import { spawn } from 'node:child_process'
import type { NodeTerminal } from '@tade/protocol/client'
import type { Sandbox } from '@tade/sandboxes-core'

// A port on the loopback inside a box, reached from the node (`tade/1`'s
// `reach`, design §14.3 #9): what a preview of a box's dev server is carried
// over, one connection at a time.
//
// **Through `program`, which every provider has**, never a network into the
// box: a box's network is its loopback and its one way out (`SandboxSpec.egress`),
// and that is all a provider promises. So the node runs a small dialer in the
// box with the box's own Node — the one its relay runs with — which connects
// to the port inside and carries the connection over its standard input and
// output. Nothing listens anywhere new; a box made by gVisor, Firecracker or
// anything else that passes the sandbox suite is reached the same way. A box
// with no boundary (`none`) is reached the same way too, and its loopback is
// the machine's, as is everything its agent can already reach.
//
// The dialer says it connected with one byte (`CONNECTED`) before anything
// the port sends, since an HTTP server says nothing until it is asked: that
// is what tells "open" from "nothing listens" before the server is answered.
// It tries `127.0.0.1` and then `::1`, because a dev server told `localhost`
// listens on whichever the box's resolver gave it first.

/** The byte the dialer says first, once its connection is open. */
const CONNECTED = 6

/** How a dialer that could not connect ends, as against one whose connection closed. */
const REFUSED_CODE = 3

/**
 * The dialer, as plain JavaScript run with `node -e`: its only argument is the
 * port. The box's Node may be older than the type stripping this repository
 * runs on, so it is written without types, and it needs nothing but `node:net`.
 */
export const DIAL = `const net=require('node:net');const port=Number(process.argv[1]);const hosts=['127.0.0.1','::1'];let open=false;
function go(i){const s=net.connect(port,hosts[i]);
s.once('connect',()=>{open=true;process.stdout.write(Buffer.from([${CONNECTED}]));process.stdin.pipe(s);s.pipe(process.stdout,{end:false});});
s.on('error',(e)=>{if(open)return;if(i+1<hosts.length&&e.code!=='EACCES')return go(i+1);process.stderr.write(e.code==='ECONNREFUSED'?'nothing listens on port '+port+' in the box':String(e.message));process.exit(${REFUSED_CODE})});
s.on('close',()=>{if(open)process.stdout.write('',()=>process.exit(0))});}
process.stdin.on('error',()=>{});go(0);`

/** How long a reach may take to connect before it is said not to have. */
export const REACH_MS = 10_000

/** How much of what a dialer said on its way out is kept for the reason. */
const SAID_MOST = 300

/**
 * A port on the loopback inside `box`, carried both ways: `bytes` is handed
 * what it sends, `ended` why it closed. A string is why it was not opened —
 * nothing listens there, the box would not run the dialer, or it took past
 * `ms`. Closing the side ends the dialer, and with it the connection;
 * pausing it holds back what the port sends until it is resumed, and what is
 * written to it is `sent` once the dialer's pipe has taken it — later, where
 * the port reads slower than it is written to.
 */
export function reachIn(
  box: Sandbox,
  port: number,
  bytes: (data: Uint8Array) => void,
  ended: (why: string) => void,
  ms = REACH_MS,
): Promise<NodeTerminal | string> {
  if (!Number.isInteger(port) || port < 1 || port > 65_535)
    return Promise.resolve(`${port} is not a port`)
  const program = box.program(['node', '-e', DIAL, String(port)])
  return new Promise((resolve) => {
    const child = spawn(program.command, program.args, {
      env: program.env,
      cwd: program.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let connected = false
    let settled = false
    let said = ''
    // Whoever waits on what was written to go on: told when the dialer's pipe drains.
    const draining: (() => void)[] = []
    const settle = (answer: NodeTerminal | string) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(answer)
    }
    const side: NodeTerminal = {
      write: (data) => {
        if (!child.stdin.writableEnded && !child.stdin.destroyed) child.stdin.write(data)
      },
      resize: () => {},
      // Read no more of the dialer: its pipe fills, its writes wait, and so
      // does its read of the connection — the port's server is held back by TCP.
      pause: () => child.stdout.pause(),
      resume: () => child.stdout.resume(),
      // Its pipe full, the dialer reads no faster than the port does, so a
      // writer told to wait holds an upload back as far as the browser.
      sent: (done) => {
        if (!child.stdin.writableNeedDrain) return done()
        draining.push(done)
      },
      close: () => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
      },
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      settle(`nothing answered on port ${port} in ${box.info.id} within ${Math.round(ms / 1000)}s`)
    }, ms)
    child.stdin.on('error', () => {})
    child.stdin.on('drain', () => {
      for (const done of draining.splice(0)) done()
    })
    child.stderr.on('data', (chunk: Buffer) => {
      if (said.length < SAID_MOST) said += chunk.toString('utf8')
    })
    child.stdout.on('data', (chunk: Buffer) => {
      if (connected) return bytes(new Uint8Array(chunk))
      if (chunk[0] !== CONNECTED) {
        // Something other than the dialer answered: nothing it said is the port's.
        child.kill('SIGKILL')
        return settle(`the box ${box.info.id} did not run its dialer as it was written`)
      }
      connected = true
      settle(side)
      if (chunk.length > 1) bytes(new Uint8Array(chunk.subarray(1)))
    })
    child.on('error', (cause) =>
      settle(`the box ${box.info.id} could not run its dialer: ${cause.message}`),
    )
    child.on('close', (code, signal) => {
      if (connected) return ended('the connection closed')
      const why = said.trim().slice(0, SAID_MOST)
      settle(
        code === REFUSED_CODE && why
          ? why
          : `the box ${box.info.id} could not reach port ${port}: ${why || `its dialer ended (${signal ?? code})`}`,
      )
    })
  })
}
