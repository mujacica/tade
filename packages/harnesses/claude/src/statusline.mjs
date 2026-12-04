import { spawnSync } from 'node:child_process'
import { connect } from 'node:net'

// Claude Code's status line, which it runs after every reply with everything
// it knows about the session on standard input: the model, what the session
// has cost, how full the context is, how much of a plan's limits are used.
// Nothing else says those, so this hands them to Tade and then draws the line.
//
// A person's own status line keeps working: when they had one, it is run with
// the same input and what it prints is what is shown.
//
// Plain JavaScript importing nothing of ours, as `hook.mjs` is and for the
// same reason: it runs on every redraw, often once a tool call, and a `.ts`
// entry makes Node load its type stripper and `ask.ts` before it can start.
// The socket is asked as `ask.ts` asks it, one JSON line each way; nothing is
// done with the answer, so only the asking is written again here.

const SOCKET = process.env.TADE_RUN_SOCKET

const input = await readInput()
if (input && SOCKET) await tell({ kind: 'status', status: input }, 1_000)

const theirs = process.env.TADE_CLAUDE_STATUSLINE
if (theirs && input) {
  const drawn = spawnSync('/bin/sh', ['-c', theirs], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    timeout: 5_000,
  })
  process.stdout.write(drawn.stdout ?? '')
} else if (input) {
  const model = input.model?.display_name
  const used = input.context_window?.used_percentage
  const parts = [
    typeof model === 'string' ? model : null,
    typeof used === 'number' ? `${Math.round(used)}% of context` : null,
  ].filter(Boolean)
  process.stdout.write(`tade${parts.length > 0 ? ` · ${parts.join(' · ')}` : ''}`)
}
process.exit(0)

/**
 * Everything on standard input, as JSON; null when it is not an object
 * (`ask.ts`'s `readInput`). Claude Code always hands over JSON, so input that
 * is not is said on standard error, where its debug log keeps it, and the line
 * is left blank rather than drawn from nothing.
 */
async function readInput() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed : null
  } catch (err) {
    process.stderr.write(
      `tade: the status line was handed something that is not JSON: ${err?.message ?? err}\n`,
    )
    return null
  }
}

/**
 * Says `request` to the run's socket and waits, at most `wait`, for its line
 * back or for nobody to be there (`ask.ts`'s `ask`, whose answer the status
 * line never read).
 */
function tell(request, wait) {
  return new Promise((resolve) => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.destroy()
      resolve()
    }
    const socket = connect(SOCKET)
    const timer = setTimeout(done, wait)
    socket.on('connect', () => socket.write(`${JSON.stringify(request)}\n`))
    socket.setEncoding('utf8')
    let buffer = ''
    socket.on('data', (chunk) => {
      buffer += chunk
      if (buffer.includes('\n')) done()
    })
    socket.on('error', done)
    socket.on('close', done)
  })
}
