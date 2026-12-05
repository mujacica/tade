import { readFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { answerPrompt, type PromptAnswer, type ToolEffect } from '../../../core/src/policy.ts'
import { reach } from './ask.ts'
import { leaveAnswer } from './missed.ts'

// Claude Code's own yes/no, answered by rule.
//
// Launched to bypass its permissions, Claude Code still stops on a few things
// — a write into `.git` or `.claude`, a command it rates dangerous — and waits
// for somebody to press y in a lane nobody may be looking at. Its
// `PermissionRequest` hook is asked first, so Tade answers there by the rule
// in core (`answerPrompt`): the window when it can be asked, the hook itself
// when it cannot, and the same answer either way.
//
// Loaded by Claude Code's own processes, like `ask.ts`: Node's built-ins, the
// two files beside it that use nothing else, and the one file of core's that imports nothing else (its test holds it), by
// path — a workspace import would not resolve there.

/** Claude Code's tools by what they do. Anything unknown is judged as unknown. */
export function effectOfTool(tool: string): ToolEffect {
  switch (tool) {
    case 'Read':
    case 'Glob':
    case 'Grep':
    case 'LS':
    case 'NotebookRead':
      return 'read'
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return 'write'
    case 'Bash':
      return 'exec'
    default:
      return 'other'
  }
}

/** Where the lane tells its hooks the task works, set at launch. */
export const WORKSPACE_ENV = 'TADE_CLAUDE_WORKSPACE'

/**
 * Where an agent may change things without asking: its workspace, then its
 * repository's git folder. A worktree's `.git` is a file naming a folder under
 * the repository's own, which is where its hooks are; read from the files
 * rather than asked of git, so nothing is spawned to answer.
 */
export async function rootsOf(workspace: string): Promise<string[]> {
  const roots = [workspace]
  const dotGit = resolve(workspace, '.git')
  const pointer = await readFile(dotGit, 'utf8').catch(absent)
  const named = pointer ? /^gitdir:\s*(.+)$/m.exec(pointer)?.[1]?.trim() : undefined
  if (!named) return roots
  const gitDir = isAbsolute(named) ? named : resolve(workspace, named)
  const common = await readFile(resolve(gitDir, 'commondir'), 'utf8').catch(absent)
  roots.push(common ? resolve(gitDir, common.trim()) : gitDir)
  return roots
}

/**
 * The harness's own scratch and temporary folders, which count as the agent's:
 * `$TMPDIR` — this process's and the lane's, which a window and its agent may
 * not share — and Claude Code's scratchpads under `/tmp/claude-*`. Each also
 * as macOS spells it under `/private`, since a path is judged as written.
 */
export function scratchPlaces(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string[] {
  const places = new Set(['/tmp/claude-*', '/private/tmp/claude-*'])
  for (const one of [tmpdir(), env.TMPDIR]) {
    const dir = one?.replace(/\/+$/, '')
    if (!dir || !isAbsolute(dir)) continue
    places.add(dir)
    if (dir.startsWith('/private/')) places.add(dir.slice('/private'.length))
    else if (/^\/(var|tmp)\//.test(dir)) places.add(`/private${dir}`)
  }
  return [...places]
}

/**
 * Whether a `PermissionRequest` is a prompt Claude Code is putting to a person,
 * rather than its earlier look that only lets a hook refuse a call it may then
 * run unasked under bypass. 2.1.326 hands the prompt it builds its
 * suggestions (`permission_suggestions`, a list) and that look none — both
 * places it builds one (`hooksMayRefuse`) leave them unset — and a call it
 * runs unasked sends no PermissionRequest at all (`live-lane.test.ts`). Only
 * the prompt is answered: refusing the look refused work that had always run.
 */
export function isPrompt(event: Readonly<Record<string, unknown>>): boolean {
  return (
    event.hook_event_name === 'PermissionRequest' && Array.isArray(event.permission_suggestions)
  )
}

/**
 * The agent's own places in Tade's home: its project's folder there — the
 * batch tree the full checks run in, its tasks' files, their documents
 * (`projectDir` in core, laid out the same). Read from `TADE_HOME` as a launch
 * hands it down, so the window and a hook answering alone say the same; none
 * for a task whose project is not a folder name.
 */
export function ownPlacesIn(
  task: string | null | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string[] {
  const project = task?.split('/')[0] ?? ''
  if (project === '' || project === '.' || project === '..' || /[\\\0]/.test(project)) return []
  return [join(env.TADE_HOME || join(homedir(), '.tade'), 'projects', project)]
}

/**
 * Tade's answer for the tool a prompt asks about, in `workspace`, asked from
 * `cwd` — where the agent stands, which a relative path is read against — for
 * `task`, whose project's folder in Tade's home is its own too: a hook's own
 * task (`TADE_TASK_ID`) unless said.
 */
export async function answerFor(
  tool: string,
  input: unknown,
  workspace: string,
  cwd: string | null = null,
  task: string | null = process.env.TADE_TASK_ID ?? null,
): Promise<PromptAnswer> {
  return answerPrompt({
    tool,
    input,
    effect: effectOfTool(tool),
    roots: [...(await rootsOf(workspace)), ...ownPlacesIn(task)],
    scratch: scratchPlaces(),
    cwd,
    home: homedir(),
  })
}

/**
 * The hook's answer as Claude Code reads it (2.1.326's `PermissionRequest`
 * output): allow, or deny with a message the agent reads in place of the
 * tool's result — so it finds another way, or asks, rather than retrying.
 */
export function promptOutput(answer: PromptAnswer): Record<string, unknown> {
  return {
    hookSpecificOutput: {
      hookEventName: 'PermissionRequest',
      decision: answer.allow
        ? { behavior: 'allow' }
        : { behavior: 'deny', message: refusalMessage(answer) },
    },
  }
}

/**
 * What the hook (`hook.mjs`) does with a `PermissionRequest`, which it hands
 * here rather than carrying what answering one needs on every tool call.
 *
 * Nothing but a prompt for a person is answered (`isPrompt`), and the window
 * is not even asked about Claude Code's earlier look: printing nothing is what
 * it always was. A prompt is never left up for a person outside `policy`:
 * where Tade cannot be asked — or took it and said nothing — this answers by
 * the same rule as the window, keeping what it answered for the window that
 * comes back, as a turn is kept. Under `policy` it is left to the person as it
 * was, since nothing may widen what that mode holds.
 */
export async function answerPromptHook(
  event: Record<string, unknown>,
  socket: string,
  gated: boolean,
): Promise<void> {
  if (!isPrompt(event)) return
  const { reply, reached } = await reach({ kind: 'hook', event }, 5_000)
  const output =
    reply && typeof reply === 'object' ? (reply as { output?: unknown }).output : undefined
  if (output && typeof output === 'object') {
    process.stdout.write(JSON.stringify(output))
    return
  }
  if (gated) return
  const cwd = typeof event.cwd === 'string' ? event.cwd : null
  const workspace =
    process.env[WORKSPACE_ENV] || process.env.CLAUDE_PROJECT_DIR || cwd || process.cwd()
  const tool = typeof event.tool_name === 'string' ? event.tool_name : ''
  const input = event.tool_input ?? {}
  const answer = await answerFor(tool, input, workspace, cwd)
  // Kept for the window that comes back, which journals it (`missed.ts`);
  // one that took it and said nothing heard it, and is not told it twice.
  if (!reached) {
    leaveAnswer(socket, {
      tool,
      input,
      answered: { allowed: answer.allow, rule: answer.rule, reason: answer.reason },
    })
  }
  process.stderr.write(
    `tade: answered a permission prompt by rule with Tade away: ${answer.allow ? 'allowed' : 'refused'} (${answer.rule})\n`,
  )
  process.stdout.write(JSON.stringify(promptOutput(answer)))
}

/** What an agent reads when its own permission prompt was refused by rule. */
export function refusalMessage(answer: PromptAnswer): string {
  return `Tade answered this permission prompt by rule and refused it, because ${answer.reason}. Nobody was asked. Do it another way inside your own workspace, or say in your reply what you need and why, so the person can do it.`
}

/**
 * A file that is not there, or a `.git` that is a folder rather than a
 * worktree's pointer: no pointer to follow. Anything else is a look that
 * failed, and is thrown rather than taken for nothing there.
 */
function absent(err: unknown): null {
  const code = (err as NodeJS.ErrnoException).code
  if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR') return null
  throw err
}
