// A plain steer is read at the agent's next step, and a tool call still running is no step until
// it ends. On 29 December the orchestrator steered an agent twenty-four minutes into a
// `pnpm check` and was answered a bare `ok`; the agent read nothing, nobody was told, and the
// orchestrator found out only by reading the agent's lane. So what it waits behind is said: to
// whoever sent it, at once, and to the orchestrator once more if it is still unread minutes later.
// What to do about it stays the sender's: saying it again with `now` stops the call — Tade never
// does that by itself.
//
// Pure: the call, the times and the task in; the sentence out.

/** A call an agent is in, as the window watched it start. */
export interface WaitedBehind {
  /** The tool's name, as its harness said it. */
  tool: string
  /** What it was about: its command, its path. Short already. */
  about: string
  /** When it started, in ms. */
  since: number
}

/** A span as somebody says it in a sentence: `40 s`, `18 min`, `2 h 5 min`. */
export function waitedFor(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds} s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  return minutes % 60 === 0 ? `${hours} h` : `${hours} h ${minutes % 60} min`
}

/** The call in words: its command or path where it has one, its tool's name otherwise. */
function callSaid(behind: WaitedBehind): string {
  const about = behind.about.replace(/\s+/g, ' ').trim()
  if (!about || about === '{}') return behind.tool
  return about.length > 80 ? `${about.slice(0, 79)}…` : about
}

/**
 * What the answer to a plain steer says where its agent is in a call that has run a while:
 * how long, what, that it reads the words when the call ends, and that `now` would stop it.
 */
export function steerWaitsSaid(behind: WaitedBehind, at: number): string {
  return `Its agent is in a tool call running ${waitedFor(at - behind.since)} (${callSaid(behind)}); it reads this when that call ends. To stop the call and have it read now, send it again with now.`
}

/** What the orchestrator is told of a plain steer still unread a while after it was said. */
export function steerUnreadSaid(
  task: string,
  said: number,
  behind: WaitedBehind | null,
  now: number,
): string {
  const waited = waitedFor(now - said)
  const what = behind
    ? ` Its agent is still in a tool call running ${waitedFor(now - behind.since)} (${callSaid(behind)}), and reads it only when that ends.`
    : ''
  return `A message you sent ${task} ${waited} ago is still not read.${what} If it should not wait, say it again with tade_steer and now: true, which stops what it is doing and says it at once. Nothing is stopped unless you do.`
}
