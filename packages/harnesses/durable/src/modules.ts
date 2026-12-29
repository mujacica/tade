import { pathToFileURL } from 'node:url'
import type { Context } from '@earendil-works/chord/context'
import {
  defineExtension,
  defineTool,
  hook,
  type ToolRegistration,
  ToolTask,
} from '@earendil-works/pi-durable'

// pi extension modules, run on Pi Durable: what `WorkerExtras.extensions` hands a harness that
// loads native modules (`capabilities.nativeExtensions`).
//
// The modules Tade hands an agent or the orchestrator are written against pi's extension API —
// `export default function (pi) { pi.registerTool(…); pi.on('tool_call', …) }` — which is what
// `tools-extension.ts`, the orchestrator's own tools and every tool a person wrote for it are. So
// rather than a second way of being given tools, the durable harness takes the same modules and
// answers the part of pi's API they use, in Pi Durable's terms:
//
// - `registerTool` is a Pi Durable tool (`defineTool`): the same name, description and JSON
//   Schema, its `execute` called as pi calls it, and a throw an error result, as pi has it.
// - `on('tool_call')` is a `beforeTool` hook over **every** tool the conversation has, Pi
//   Durable's own coding tools included — which is what lets the orchestrator's gate on a turn
//   from away (`tools-gate.ts`) refuse `bash` on this harness as it does on pi.
// - `setModel` moves the conversation (`setModel` in the options): the model a tool chose.
//
// Anything else a module asks of pi is not here, and is said once rather than quietly ignored:
// its part of the module does nothing.

/** What a module was handed back for a model it found, as pi's model registry finds one. */
export interface FoundModel {
  provider: string
  id: string
}

export interface ModuleOptions {
  /** The folder its tools work in. */
  cwd: string
  /** Move the conversation to a model, from its next request. */
  setModel?: (model: FoundModel) => Promise<void>
  /** Something a module asked for that this harness does not have, or a module that threw. */
  warn: (message: string) => void
}

/** A part of a tool's answer, as pi's tools give one: words, or a picture. */
interface PiPart {
  type: string
  text?: string
  data?: string
  mimeType?: string
}

interface PiTool {
  name: string
  label?: string
  description: string
  parameters: Record<string, unknown>
  execute(
    toolCallId: string,
    params: Record<string, unknown>,
    signal: AbortSignal | undefined,
    onUpdate: unknown,
    ctx: unknown,
  ): Promise<{ content?: PiPart[] } | undefined>
}

type ToolCallHook = (event: {
  toolName?: unknown
  input?: unknown
}) => Promise<{ block?: boolean; reason?: string } | undefined>

/** What one module registered with the pi API it was handed. */
export interface Registered {
  tools: PiTool[]
  gates: ToolCallHook[]
}

/** The pi API a module is handed: the part Tade's modules use, and a word about the rest. */
export function piApi(into: Registered, opts: ModuleOptions, module: string): unknown {
  const said = new Set<string>()
  const known: Record<string, unknown> = {
    registerTool(tool: PiTool) {
      into.tools.push(tool)
    },
    on(event: string, handler: ToolCallHook) {
      if (event === 'tool_call') into.gates.push(handler)
      else missing(`on('${event}')`)
    },
    async setModel(model: unknown) {
      const found = model as Partial<FoundModel> | null
      if (!opts.setModel || typeof found?.provider !== 'string' || typeof found.id !== 'string') {
        return false
      }
      await opts.setModel({ provider: found.provider, id: found.id })
      return true
    },
  }
  function missing(what: string): void {
    if (said.has(what)) return
    said.add(what)
    opts.warn(
      `${module} asked pi for ${what}, which the durable harness does not have, so that part of it does nothing`,
    )
  }
  return new Proxy(known, {
    get(target, name) {
      if (typeof name !== 'string') return undefined
      if (name in target) return target[name]
      // Asked whether pi has it (`typeof pi.x === 'function'`) is an answer, not a use.
      return (..._args: unknown[]) => missing(name)
    },
  })
}

/** Every module loaded, in order; one that will not load or throws is said and skipped. */
export async function loadModules(
  paths: readonly string[],
  opts: ModuleOptions,
): Promise<Registered> {
  const into: Registered = { tools: [], gates: [] }
  for (const path of paths) {
    try {
      const module = (await import(pathToFileURL(path).href)) as { default?: unknown }
      if (typeof module.default !== 'function') {
        opts.warn(`${path} has no default export a pi extension would have, so it did not load`)
        continue
      }
      await (module.default as (pi: unknown) => unknown)(piApi(into, opts, path))
    } catch (err) {
      opts.warn(`${path} did not load: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return into
}

const text = (said: string, isError = false) => ({
  output: [{ type: 'text' as const, text: said }],
  ...(isError ? { isError: true } : {}),
})

/** One tool a module registered, as a Pi Durable tool: called as pi calls it. */
export function durableTool(tool: PiTool, opts: ModuleOptions): ToolRegistration {
  return defineTool({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
    // Asked again after a crash it would run twice: a task started, a setting written.
    replay: 'unsafe',
    async execute(args: unknown, api: { callId: string }, context: Context) {
      const params = (typeof args === 'object' && args !== null ? args : {}) as Record<
        string,
        unknown
      >
      // A throw is the failure, as on pi: Pi Durable hands it to the model as an error result.
      const result = await tool.execute(api.callId, params, context.abortSignal, undefined, {
        cwd: opts.cwd,
        // `tade_orchestrator_model` finds a model this way before it moves to it.
        modelRegistry: { find: (provider: string, id: string) => ({ provider, id }) },
      })
      const parts = result?.content ?? []
      const said = parts
        .filter((part) => part.type === 'text' && typeof part.text === 'string')
        .map((part) => part.text)
        .join('\n')
      const pictures = parts.flatMap(({ type, data, mimeType }) =>
        type === 'image' && data && mimeType ? [{ type: 'image' as const, data, mimeType }] : [],
      )
      if (pictures.length === 0) return text(said)
      return { output: [...(said ? text(said).output : []), ...pictures] }
    },
  } as never) as ToolRegistration
}

/**
 * What the modules registered, as one Pi Durable extension: their tools, and their `tool_call`
 * hooks as one gate before every tool. A hook that throws blocks, as Pi Durable has a throw.
 */
export function modulesExtension(registered: Registered, opts: ModuleOptions) {
  return defineExtension({
    name: 'tade-modules',
    tools: registered.tools.map((tool) => durableTool(tool, opts)),
    hooks:
      registered.gates.length === 0
        ? []
        : [
            hook(ToolTask, {
              async beforeTool(call) {
                for (const gate of registered.gates) {
                  const said = await gate({ toolName: call.name, input: call.arguments })
                  if (said?.block) {
                    return { block: said.reason || `${call.name} is not allowed here` }
                  }
                }
                return undefined
              },
            }),
          ],
  })
}
