import { connect } from 'node:net'

// Every hook Tade gives a Claude Code agent: it tells Tade what happened and,
// for a tool call Tade holds, waits for the answer and says it back.
//
// Run by Claude Code as a process of its own for each hook, with the hook's
// JSON on standard input. Printing nothing and exiting 0 is "carry on", which
// is what every hook does unless Tade said otherwise.
//
// Plain JavaScript importing nothing of ours, because it runs about three
// times per tool call of every agent. A `.ts` entry makes Node load its type
// stripper first, and Tade's modules after it: measured on 4 Dec 2026, a hook
// cost 70 ms and 104 ms of CPU idle (190 ms under load), and this one costs
// what Node itself does. So the common case — Tade is there and it is not a
// permission prompt — is all here, and only the rare ones load the rest:
// Tade away (`missed.ts`) and Claude Code's own prompt (`prompt.ts`). The
// socket is asked as `ask.ts` asks it, one JSON line each way, written again
// here rather than imported; `test/hook.test.ts` holds the two to the same
// answers. The release turns the `.ts` names below into `.js` (`rewrite`).
//
// What to do when Tade cannot be asked was decided at launch
// (`TADE_APPROVALS`), never at the moment it went away: under `policy` a tool
// call nobody can approve is refused, because an agent running unsupervised is
// worse than one that stalls; otherwise nothing was ever going to be held, and
// the agent carries on while the journal catches up from the transcript. A turn
// that ends meanwhile is left beside the socket for the window that comes back
// (`missed.ts`), since nothing else of ours is running to remember it.

const SOCKET = process.env.TADE_RUN_SOCKET
const GATED = process.env.TADE_APPROVALS === 'policy'
/** How long a held tool call waits for a person: as long as Claude Code lets the hook run. */
const HELD_MS = 24 * 60 * 60_000

const event = await readInput()
if (event && SOCKET) {
  const name = event.hook_event_name
  if (name === 'PermissionRequest') {
    const { answerPromptHook } = await import('./prompt.ts')
    await answerPromptHook(event, SOCKET, GATED)
  } else {
    const held = name === 'PreToolUse' && GATED
    const { reply, reached } = await reach({ kind: 'hook', event }, held ? HELD_MS : 5_000)
    const output = reply && typeof reply === 'object' ? reply.output : undefined
    if (output && typeof output === 'object') {
      process.stdout.write(JSON.stringify(output))
    } else if (held) {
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
