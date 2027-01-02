import { readFileSync } from 'node:fs'
import type { Context } from '@earendil-works/chord/context'
import { defineExtension, defineTool, type ToolRegistration } from '@earendil-works/pi-durable'
import { isThreadAgent, toolSaid } from '@tade/core/pure'
import {
  ASK_TOOL,
  LEFTOVER_ITEMS,
  LEFTOVERS_TOOL,
  OFF_MAIN,
  SEARCH_SAID_TOOL,
  SEARCH_THREADS_TOOL,
  THREAD_REPLY_TOOL,
  TOOL_CALL_MS,
  WAIT_TOOL,
} from '@tade/harnesses-core/agent-tools'
import { healedCode } from './signals.ts'

// Tade's own tools, as tools of a durable agent.
//
// What every other harness reaches through a tool server — `tade_done`, `checks_run`, jev and the
// rest an extension lends — is a Pi Durable tool here, run in the lane and answered by the window
// over the run's own socket (`extension_call` up, `extension_result` down). The window runs the tool with the extension's settings and keys,
// so nothing of an extension's runs in the lane.

/** A tool Tade lends, as the extension declares it. */
export interface ToolSpec {
  name: string
  description: string
  parameters: Record<string, unknown>
  /** What a person calls it, where its lender says: an MCP server's own `title`. */
  title?: string
  /** The MCP server it is brokered from, where it is one. */
  server?: string
  /** An extension of the person's own declares it, so its words are theirs (`plain.ts`). */
  theirs?: boolean
}

/** How the lane reaches Tade for a tool, and says a task is finished. */
export interface TadeDoor {
  /** Whether the window is there to ask, now. */
  connected(): boolean
  /**
   * Wait up to `ms` for the window to be there again: true once it is. Absent, a call made while
   * it is not is refused at once.
   */
  reconnected?(ms: number): Promise<boolean>
  /** Ask the window to run a tool; resolves with what it answered, or a refusal. */
  call(
    name: string,
    input: Record<string, unknown>,
    cancel: AbortSignal | undefined,
  ): Promise<Answer>
  /** Say the task is finished. What that came to, where the window says so in time. */
  done(summary: string): undefined | Promise<string | null>
  /**
   * How many messages for the agent are not in its conversation yet (`inbox.ts`): a task is not
   * finished while it is owed words it has not read. Absent is none.
   */
  owed?(): Promise<number>
}

export interface Answer {
  ok: boolean
  text: string
  /** The link to the window went while the call was out: it may or may not have run. */
  unreachable?: boolean
}

/** How long `tade_done` waits to hear what it came to: a window that does not say is not waited on. */
export const DONE_MS = 10_000

/**
 * How long a call made while the window cannot be reached waits for it to come back. The link
 * dials again every two seconds, so a socket that dropped and is back is back well within this;
 * a window that is closed is not, and the call says so.
 */
export const RECONNECT_MS = 10_000

/** A result that declares the call failed because Tade could not be reached (`faultOf`). */
const unreachable = (said: string) => ({
  output: [] as { type: 'text'; text: string }[],
  isError: true,
  diagnostics: [{ severity: 'error' as const, code: 'tade_unreachable', message: said }],
})

export const DONE: ToolSpec = {
  name: 'tade_done',
  description:
    'Say that your task is finished: the work is done, and committed if you commit — on local main where you share the project’s checkout: a commit only in a side worktree or branch is not finished, and is refused here by name. Tade then starts whatever was waiting on it, once any check of your work has passed: if that finds something, you are told and carry on. Call it once, at the end, with leftovers for anything you found wrong and did not fix. If you need the person — a question, a decision, something you could not do — ask them instead, and do not call this. Where the person tells you to mark it done, call it then too: their word finishes it even while a check holds it. Its answer says whether it counts as finished, and where it is held, by what and who can clear it: pass that on as it is.',
  parameters: {
    type: 'object',
    properties: {
      summary: {
        type: 'string',
        description: 'One line saying what you did, for whoever looks at the task next.',
      },
      leftovers: LEFTOVER_ITEMS,
    },
    required: ['summary'],
    additionalProperties: false,
  },
}

export const DOCUMENT_READY: ToolSpec = {
  name: 'tade_document_ready',
  description:
    'Hand the person the document your task produces, when it is written or updated and something needs their decision before the work goes on — which option, whether the plan is right, what to do next. A Markdown document must open with ## Summary (after an optional title): three to six short plain lines on your findings, recommendation and the decision with its options. An HTML page needs no Summary: give it a <title>, and the Inbox shows that, your question and the way to open the page. Tade checks it and shows it in the Inbox at once; the orchestrator reads it too. Ask about it here and not with tade_ask, so it is asked once. Then stop and wait: their answer comes to you as a message. Pass wait: false only to say a draft is there to read while you carry on. When the work is finished and nothing needs deciding, call tade_done instead — that hands the document over too.',
  parameters: {
    type: 'object',
    properties: {
      ask: {
        type: 'string',
        description:
          'The one thing the person needs to decide, in a line: the question, with the options if there are some.',
      },
      wait: {
        type: 'boolean',
        description:
          'Whether you have stopped until they answer: leave it out when you need their decision, false only when you carry on regardless.',
      },
    },
    required: ['ask'],
    additionalProperties: false,
  },
}

/** The tools an extension lent this agent, from the file Tade wrote them to; none when unreadable. */
export function listed(path: string | undefined): ToolSpec[] {
  if (!path) return []
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (one): one is ToolSpec =>
        typeof one?.name === 'string' &&
        typeof one?.description === 'string' &&
        typeof one?.parameters === 'object' &&
        one.parameters !== null,
    )
  } catch {
    return []
  }
}

/**
 * What each lent tool is called where its lender says (`toolSaid`): a server's tool by its server
 * and its `title`, for the lane to draw a call by. Only those whose lender says more than the name.
 */
export function namedTools(specs: readonly ToolSpec[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const spec of specs) {
    if (typeof spec.title !== 'string' && typeof spec.server !== 'string') continue
    out[spec.name] = toolSaid(spec.name, {
      server: typeof spec.server === 'string' ? spec.server : null,
      title: typeof spec.title === 'string' ? spec.title : null,
    })
  }
  return out
}

/**
 * Every tool Tade gives a durable agent: what extensions lent it, and Tade's own — and to a thread
 * agent (`here/<topic>`, by its task) the search of the person's other threads, to any other the
 * reply to a thread that asked it something.
 */
export function tadeSpecs(lent: readonly ToolSpec[], task = ''): ToolSpec[] {
  const own = [
    DOCUMENT_READY,
    LEFTOVERS_TOOL as unknown as ToolSpec,
    ASK_TOOL as unknown as ToolSpec,
    WAIT_TOOL as unknown as ToolSpec,
    SEARCH_SAID_TOOL as unknown as ToolSpec,
    // A thread's own agent answers in it by speaking; a task's is asked there and answers by a tool.
    (isThreadAgent(task) ? SEARCH_THREADS_TOOL : THREAD_REPLY_TOOL) as unknown as ToolSpec,
    DONE,
  ]
  const names = new Set(own.map((one) => one.name))
  return [...lent.filter((one) => !names.has(one.name)), ...own]
}

const text = (said: string, isError = false) => ({
  output: [{ type: 'text' as const, text: said }],
  ...(isError ? { isError: true } : {}),
})

/**
 * A tool that fails throws: anything else reaches the model as an answer that looks like success.
 * So a refusal is an error result, which Pi Durable hands the model as one.
 */
async function finish(door: TadeDoor, input: Record<string, unknown>, cancel?: AbortSignal) {
  // Words sent to it that it has not read yet may change what finished means: read them first.
  const owed = (await door.owed?.()) ?? 0
  if (owed > 0) {
    const what = owed === 1 ? 'a message' : `${owed} messages`
    return text(
      `Nothing is finished yet: Tade sent you ${what} you have not read. It arrives in your conversation next; read it, do what it asks, then call ${DONE.name} again.`,
      true,
    )
  }
  // Work in a shared checkout is finished on local main, not in a worktree its agent made. A look
  // that failed, or a window too old to take one, holds nothing up and is said.
  const off = await door.call(OFF_MAIN, {}, cancel)
  if (off.ok && off.text !== '') {
    return text(
      `Nothing is finished yet: ${off.text}. Rebase your work onto that branch, then in the project's own checkout run \`git merge --ff-only <your commit>\`; if the branch moved, rebase and try again, never force. Then call ${DONE.name} again. If a commit is not meant to go there, ask with ${ASK_TOOL.name}.`,
      true,
    )
  }
  const unlooked = off.ok
    ? ''
    : ` Tade could not check that your commits are on local main, so check that yourself: ${off.text}`
  // What it left goes first, to the door `tade_leftovers` goes to: a report that is refused is
  // said while nothing is finished yet.
  let left = ''
  if (Array.isArray(input.leftovers) && input.leftovers.length > 0) {
    const items = { items: input.leftovers, finishing: true }
    const answer = await door.call(LEFTOVERS_TOOL.name, items, cancel)
    if (!answer.ok) {
      return text(`Nothing is finished yet: what you left was not taken. ${answer.text}`, true)
    }
    left = ` ${answer.text}`
  }
  // A check may hold it: whoever called is told so, by what, and who can clear it. Until
  // 1 Jan 2027 it read "finished" whatever came of it, which two agents then told the person.
  const came = await door.done(String(input.summary ?? '').trim())
  return text(
    `${came ?? 'Tade has it: this task is finished, once any check of your work has passed. If one finds something, you are told here.'}${left}${unlooked}`,
  )
}

/** One of Tade's tools, as a Pi Durable tool that asks the window. */
export function tadeTool(spec: ToolSpec, door: TadeDoor): ToolRegistration {
  return defineTool({
    name: spec.name,
    description: spec.description,
    parameters: spec.parameters,
    // Asked again after a crash it would run twice: a check run, a review opened.
    replay: 'unsafe',
    async execute(args: unknown, _api: unknown, context: Context) {
      const input = (typeof args === 'object' && args !== null ? args : {}) as Record<
        string,
        unknown
      >
      // Nothing was sent, so waiting for the link and sending then runs it once: the remedy for
      // a socket that dropped, applied in place and said. A window that is closed stays closed.
      let waited = false
      if (!door.connected()) {
        waited = (await door.reconnected?.(RECONNECT_MS)) === true
        if (!waited) return unreachable(`Tade is not open, so ${spec.name} cannot run right now`)
      }
      const healed = waited
        ? [
            {
              severity: 'info' as const,
              code: healedCode('tade_unreachable'),
              message: 'Tade could not be reached at first; the call waited for it and ran once.',
            },
          ]
        : []
      if (spec.name === DONE.name) {
        const done = await finish(door, input, context.abortSignal)
        return { ...done, diagnostics: healed }
      }
      const answer = await door.call(spec.name, input, context.abortSignal)
      // Cut off while it was out: it may have run, so it is never sent again — said as Tade's fault.
      if (answer.unreachable) return unreachable(answer.text)
      return { ...text(answer.text, !answer.ok), diagnostics: healed }
    },
  }) as ToolRegistration
}

/**
 * Tade's tools as one extension, installed beside Pi Durable's coding tools. `asking` makes
 * `tade_ask` a call that waits for its answer (`ask.ts`); without it, it is answered at once.
 */
export function tadeExtension(
  specs: readonly ToolSpec[],
  door: TadeDoor,
  asking?: (spec: ToolSpec, door: TadeDoor) => ToolRegistration,
) {
  return defineExtension({
    name: 'tade',
    tools: specs.map((spec) =>
      asking && spec.name === ASK_TOOL.name ? asking(spec, door) : tadeTool(spec, door),
    ),
  })
}

/** How long a call waits on the window before it gives up: the same as every other harness's. */
export const CALL_MS = TOOL_CALL_MS
