import type { WorkerCapabilities } from './port.ts'

// Words that begin with "/" are a command to most harnesses: Claude Code,
// Codex and Grok run "/name" typed into their terminal, pi runs an extension
// command or a prompt template by that name, and an ACP agent may advertise
// its own. On 2026-12-11 a queued task's prompt began "/zatvoreni (apps/web/…)
// never looks up…", naming the route it was about; Claude Code read it as a
// command, the agent never got its task, and nothing said so.
//
// So what Tade says to an agent is words unless it is meant as a command:
//
// - An opening instruction is always words. Nobody starts a task by running
//   one of the harness's commands, and the opening is said once.
// - A steer runs as a command only when its first word is one of the commands
//   the harness declares a person may send on purpose (`capabilities.commands`)
//   — `/compact` keeps working. Anything else beginning with "/" is words: an
//   orchestrator's, a review comment's or a person's sentence about a route is
//   never eaten by a command nobody meant.
//
// A leading "!" is a shell command to the same harnesses when it reaches their
// terminal: Claude Code (2.1.332) turns an empty prompt into its bash mode when
// what is inserted — typed or pasted, which is how its adapter steers a lane —
// begins with "!", and pi runs a submitted line beginning with "!" through bash
// (`interactive-mode.js`, 1.8.0), which is how the workbench's fallback types a
// steer. No harness declares one a steer may send, so it is always words.
//
// Words are kept words by putting their first word in backticks: the model
// reads "`/zatvoreni` never looks up…" exactly as it was meant, and no harness
// reads a message beginning with a backtick as a command.

/** The command a message runs in a harness that declares `commands`, or null where it is words. */
export function commandIn(text: string, commands: readonly string[] | null): string | null {
  if (commands === null) return null
  const name = /^\s*\/([^\s/]+)(?:\s|$)/.exec(text)?.[1]
  return name !== undefined && commands.includes(name) ? name : null
}

/** The same words with nothing at their start that a harness could read as a command, or as a shell command. */
export function asWords(text: string): string {
  const at = /^(\s*)([/!]\S*)([\s\S]*)$/.exec(text)
  if (!at) return text
  const [, lead = '', word = '', rest = ''] = at
  // A code span's fence is longer than any run of backticks inside it.
  const longest = Math.max(0, ...(word.match(/`+/g) ?? []).map((run) => run.length))
  const fence = '`'.repeat(longest + 1)
  const pad = word.endsWith('`') ? ' ' : ''
  return `${lead}${fence}${word}${pad}${fence}${rest}`
}

/** An opening instruction as the harness is to be told it: always words. */
export function openingWords(text: string, capabilities: Pick<WorkerCapabilities, 'commands'>) {
  return capabilities.commands === null ? text : asWords(text)
}

/**
 * Something said to a running agent as the harness is to be told it: one of
 * its declared commands as itself, everything else as words.
 */
export function steeredWords(text: string, capabilities: Pick<WorkerCapabilities, 'commands'>) {
  if (capabilities.commands === null) return text
  return commandIn(text, capabilities.commands) === null ? asWords(text) : text
}
