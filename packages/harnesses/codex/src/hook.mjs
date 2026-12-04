import { connect } from 'node:net'

// Every hook Tade gives a Codex agent: it tells Tade what happened and, for a
// tool call Tade holds, waits for the answer and says it back.
//
// Run by Codex as a process of its own for each hook, with the hook's JSON on
// standard input. Printing nothing and exiting 0 is "carry on", which is what
// every hook does unless Tade said otherwise — including an approval, because
// Codex refuses `permissionDecision: allow` from a PreToolUse hook and only
// ever takes a refusal from one.
//
// Plain JavaScript importing nothing of ours, because it runs several times
// per tool call of every agent, and a `.ts` entry makes Node load its type
// stripper first and Tade's modules after it — what Claude Code's hook cost
// before it became `hook.mjs` too (measured there on 4 Dec 2026: 69 ms and
// 102 ms of CPU a hook, against 29 and 29). So the common case — Tade is
// there to hear it — is all here, and only Tade being away loads the rest
// (`missed.ts`). The socket is asked as `ask.ts` asks it, one JSON line each
// way, written again here rather than imported; `test/hook.test.ts` holds the
// two to the same answers. The release turns the `.ts` names below into `.js`.
//
// What to do when Tade cannot be asked was decided at launch
// (`TADE_APPROVALS`), never at the moment it went away: under `policy` a tool
// call nobody can approve is refused, because an agent running unsupervised is
// worse than one that stalls; otherwise nothing was ever going to be held, and
// the agent carries on while the journal catches up from the rollout. A turn
// that ends meanwhile is left beside the socket for the window that comes back
// (`missed.ts`), since nothing else of ours is running to remember it.

const SOCKET = process.env.TADE_RUN_SOCKET
const GATED = process.env.TADE_APPROVALS === 'policy'
/** How long a held tool call waits for a person: as long as Codex lets the hook run. */
const HELD_MS = 24 * 60 * 60_000

const event = await readInput()
if (event && SOCKET) {
  const name = event.hook_event_name
  const held = name === 'PreToolUse' && GATED
  const { reply, reached } = await reach({ kind: 'hook', event }, held ? HELD_MS : 5_000)
  // An answer that came back with nothing to print is Tade saying carry on;
  // no answer at all is Tade not being there, which is the other thing
  // entirely. Told apart by whether there is a reply, never by what is in it.
  const answered = reply !== null && typeof reply === 'object'
  const output = answered ? reply.output : undefined
  if (output && typeof output === 'object') {
    process.stdout.write(JSON.stringify(output))
  } else if (held && !answered) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: 'Tade is not reachable, and approvals are on',
        },
      }),
    )
  }
  // After the answer, so a refusal is said whatever loading this does.
  if (!reached) {
    try {
      const { leave } = await import('./missed.ts')
      leave(SOCKET, event)
    } catch (err) {
      process.stderr.write(
        `tade: could not keep what this hook had to say while Tade was away: ${err?.message ?? err}\n`,
      )
    }
  }
}
process.exit(0)

/** Everything on standard input, as JSON; null when it is not an object (`ask.ts`'s `readInput`). */
async function readInput() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

/**
 * Tade's answer and whether the question reached it, as `ask.ts`'s `reach`:
 * only nobody listening, or a window saying it has nobody to hear it
 * (`unheard`), is never heard; a window that took it and said nothing, or
 * nothing readable, may have heard every word.
 */
function reach(request, wait) {
  return new Promise((resolve) => {
    let settled = false
    let reached = false
    let buffer = ''
    const done = (value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.destroy()
      resolve({ reply: value, reached })
    }
    const socket = connect(SOCKET)
    const timer = setTimeout(() => done(null), wait)
    socket.on('connect', () => {
      reached = true
      socket.write(`${JSON.stringify(request)}\n`)
    })
    socket.setEncoding('utf8')
    socket.on('data', (chunk) => {
      buffer += chunk
      const end = buffer.indexOf('\n')
      if (end < 0) return
      let reply
      try {
        reply = JSON.parse(buffer.slice(0, end))
      } catch {
        done(null)
        return
      }
      if (reply?.unheard === true) reached = false
      done(reached ? reply : null)
    })
    socket.on('error', () => done(null))
    socket.on('close', () => done(null))
  })
}
