import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { BACKGROUND_CONTEXT, type Context } from '@earendil-works/chord/context'
import {
  AgentDoc,
  defineExtension,
  hook,
  LiveDoc,
  type RegistryReader,
  ToolTask,
} from '@earendil-works/pi-durable'
import type { ExecutionEnv } from '@earendil-works/pi-durable/env'
import {
  DEFAULT_IMAGE_LIMITS,
  type ImageLimits,
  type ImageProcessor,
  imageLimits,
} from '@earendil-works/pi-durable/tools'
import { onStatusTrouble, type StatusTrouble } from '../vendor/pi-claude-code/claude-cli.ts'
import type { Said } from './said.ts'
import { healedCode } from './signals.ts'

// Remedies Tade applies in place to a harness fault, where the remedy changes nothing of the
// person's — and says so, in the result the agent reads and as `healed` on the fault it declares
// (`faultOf`), so it is counted and reported but never proposed as work.
//
// One here: a `read` of a picture that failed. The shared processor runs in a worker thread, and
// a worker that died or a processor that refused one picture fails every read after it; so the
// picture is prepared again on a processor of its own, on this thread, in memory — the file is
// read, never written. Whether the file is a picture is read off its bytes, never off the error's
// words: a read of a text file that failed is the agent's own (a path that is not there), and is
// left alone. One that cannot be prepared even so is declared `unsupported_image`, whatever the
// tool said, so the fault is the harness's and not mistaken for the agent's.
//
// The other remedy is a retry, and lives with Tade's own tools (`tools.ts`): a call made while the
// socket to the window is down waits for it to come back, once, before it fails.

/**
 * Claude Code's status check before a turn, declared as a harness fault whenever it did not
 * answer (`status_check`): healed where the turn went on regardless — a retry answered, or an
 * earlier good answer stood (`readyClaudeCommand`) — and unhealed where every attempt failed and
 * the turn went ahead on nothing. Each is declared, so Tade counts it and reports the kind once;
 * the words are said in the lane once per kind of trouble, never once per turn. Returns the way
 * to stop.
 */
export function statusFaults(say: (said: Said) => void): () => void {
  const told = new Set<string>()
  return onStatusTrouble((trouble: StatusTrouble) => {
    say({ type: 'harness_fault', kind: 'status_check', healed: trouble.healed })
    const which = `${trouble.healed}:${trouble.timedOut}`
    if (told.has(which)) return
    told.add(which)
    say({ type: 'problem', text: statusWords(trouble) })
  })
}

/** What a status check that did not answer is said as, once. */
export function statusWords(trouble: StatusTrouble): string {
  const what = trouble.timedOut
    ? "Claude Code's sign-in check (`claude auth status`) did not answer in time"
    : "Claude Code's sign-in check (`claude auth status`) failed by itself"
  return trouble.healed
    ? `${what}; the turn went on regardless, and Tade has been told.`
    : `${what} ${trouble.attempts} times running; the turn went ahead without it, and Tade has been told. ${trouble.detail}`
}

/** The largest picture prepared again: past this, reading it is the fault, and it is said. */
const MOST_BYTES = 64 * 1024 * 1024
/** How long preparing again is waited for. */
const HEAL_MS = 15_000

/** What healing a read needs, handed in so a test can give its own. */
export interface HealDeps {
  /** The folder a relative path is read from: the lane's. */
  cwd: string
  /** A processor of its own, not the shared one that may be what failed. */
  processor: () => Promise<ImageProcessor>
  /** The picture's type from its bytes, or undefined where it is not one (`pictureType`). */
  imageType?: (bytes: Uint8Array) => string | undefined
  /** What the agent's own files are read through, where it is held to its folders; null is this process. */
  files?: () => Promise<ExecutionEnv | null>
  /** The names of the tools installed, as the request offers them (`strayCall`); none where not given. */
  tools?: () => readonly string[]
}

/** What kind of picture these bytes are, by their first bytes, or undefined for anything else. */
export function pictureType(bytes: Uint8Array): string | undefined {
  const starts = (...want: number[]) => want.every((byte, at) => bytes[at] === byte)
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png'
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'image/gif'
  if (
    starts(0x52, 0x49, 0x46, 0x46) &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
    return 'image/webp'
  if (starts(0x42, 0x4d)) return 'image/bmp'
  return undefined
}

/** A tool result, as far as healing reads and writes one. */
export interface HealedResult {
  output?: readonly unknown[]
  isError?: boolean
  diagnostics?: readonly { severity: 'info' | 'warn' | 'error'; message: string; code?: string }[]
  [key: string]: unknown
}

/**
 * A failed `read` of a picture, prepared again: the result with the picture in it and an `info`
 * saying it was healed, or the result marked `unsupported_image` where it could not be, or
 * undefined where there is nothing of the harness's to heal.
 */
export async function healRead(
  call: { name: string; arguments: unknown; parent?: unknown },
  result: HealedResult,
  limits: ImageLimits,
  deps: HealDeps,
  context: Context = BACKGROUND_CONTEXT,
): Promise<HealedResult | undefined> {
  if (call.parent !== undefined || call.name !== 'read' || result.isError !== true) return undefined
  // Only a read that ran and failed preparing what it read: never one Tade's gate blocked, one
  // that was stopped, or one whose arguments were refused — reading the file then would go round
  // whatever decided that. The path is the one the read itself was allowed to open.
  const codes = (result.diagnostics ?? []).map((one) => one.code)
  if (!codes.some((code) => code === 'unsupported_image' || code === 'tool_error')) return undefined
  const args = call.arguments as { path?: unknown } | null
  if (typeof args?.path !== 'string' || !args.path) return undefined
  const path = resolve(deps.cwd, args.path.replace(/^~(?=$|\/)/, homedir()))
  let bytes: Uint8Array
  const files = await deps.files?.()
  if (files) {
    const info = await files.fileInfo(path, context)
    if (!info.ok || info.value.size > MOST_BYTES) return undefined
    const read = await files.readBinaryFile(path, context)
    // Refused there, it is not to be read here instead.
    if (!read.ok) return undefined
    bytes = read.value
  } else
    try {
      if ((await stat(path)).size > MOST_BYTES) return undefined
      bytes = await readFile(path)
    } catch (err) {
      // Nothing there, or nothing it may read: the agent's own path, and the result it already has
      // says so. Anything else is not this hook's to swallow.
      if (isMissing(err)) return undefined
      throw err
    }
  const type = (deps.imageType ?? pictureType)(bytes)
  if (!type) return undefined
  const kept = (result.diagnostics ?? []).filter((one) => one.severity !== 'error')
  let failed = 'it could not be decoded'
  try {
    const processor = await deps.processor()
    const prepared = await within(processor.prepare(bytes, type, limits), HEAL_MS)
    if (prepared) {
      const image = { type: 'image', data: prepared.data, mimeType: prepared.mimeType }
      return {
        ...result,
        output: [image],
        isError: false,
        diagnostics: [
          ...kept,
          {
            severity: 'info',
            code: healedCode('image_unprepared'),
            message:
              'The picture could not be prepared for the model at first; Tade prepared it again, in memory, and it is shown here. The file was not changed.',
          },
        ],
      }
    }
  } catch (err) {
    // Prepared again and failed again: said below, with why, as the harness's fault it is.
    failed = err instanceof Error ? err.message : String(err)
  }
  const said = (result.diagnostics ?? []).some((one) => one.code === 'unsupported_image')
  return said
    ? undefined
    : {
        ...result,
        diagnostics: [
          ...(result.diagnostics ?? []),
          {
            severity: 'error',
            code: 'unsupported_image',
            message: `${args.path} is a picture (${type}) that could not be prepared for the model, even again (${failed}): Tade has been told.`,
          },
        ],
      }
}

/** A file that is not there, or that this process may not read. */
function isMissing(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code
  return code === 'ENOENT' || code === 'ENOTDIR' || code === 'EACCES' || code === 'EISDIR'
}

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  return Promise.race([
    work,
    new Promise<never>((_, fail) => {
      timer = setTimeout(() => fail(new Error(`not prepared within ${ms / 1000} s`)), ms)
      timer.unref()
    }),
  ]).finally(() => clearTimeout(timer))
}

/**
 * A call to a tool its request never offered, whose name looks like no tool that is — `python3`
 * for `bash` — is the model's slip, which Pi Durable rightly refuses `tool_unavailable`; counted
 * as a harness fault it is noise in the proposals. So it is said to the model as `tool_unoffered`,
 * which no harness fault reads (`faultOf`), with the tools it does have. A name that looks like a
 * misspelt offered tool (`looksLikeOffered`) stays a fault: three of the first four were that, and
 * each was fixed in `piToolName`. Whether the request offered it is Pi Durable's own record (the
 * call's `unoffered` slot), never read off the words; a tool that is offered and did not resolve
 * is the harness's and is left alone. Undefined where there is nothing to change.
 */
export function strayCall(
  call: { name: string; parent?: unknown },
  result: HealedResult,
  unoffered: boolean,
  tools: readonly string[],
): HealedResult | undefined {
  if (call.parent !== undefined || !unoffered || result.isError !== true) return undefined
  const list = result.diagnostics ?? []
  if (!list.some((one) => one.severity === 'error' && one.code === 'tool_unavailable'))
    return undefined
  if (looksLikeOffered(call.name, tools)) return undefined
  const use = tools.includes('bash')
    ? ` To run a program such as ${call.name}, call bash with the command.`
    : ''
  const some = tools.slice(0, LISTED).join(', ') + (tools.length > LISTED ? ', …' : '')
  const message = `Tool ${call.name} was never offered to you, so nothing ran.${use} Your tools include: ${some}.`
  return {
    ...result,
    diagnostics: list.map((one) =>
      one.severity === 'error' && one.code === 'tool_unavailable'
        ? { severity: 'error' as const, code: 'tool_unoffered', message }
        : one,
    ),
  }
}

/** Tools a stray call's message names. */
const LISTED = 12

/** The names of the tools a registry holds that a model may call, each once, in install order. */
export function toolNames(registry: RegistryReader): string[] {
  const names = registry
    .snapshot()
    .tools()
    .filter(({ tool }) => tool.callers === undefined || tool.callers.includes('model'))
    .map(({ tool }) => tool.name)
  return [...new Set(names)]
}

/**
 * Whether a name the request never offered looks like one it did: a brokered prefix (`mcp_…`),
 * an offered name inside it or it inside one, the same letters in another case, or a name a
 * letter or two from one. Such a slip is the harness's to resolve (`piToolName`), so it is counted.
 */
export function looksLikeOffered(name: string, tools: readonly string[]): boolean {
  const said = name.toLowerCase()
  if (said.startsWith('mcp_')) return true
  return tools.some((tool) => {
    const one = tool.toLowerCase()
    if (one.length >= 4 && said.length >= 4 && (said.includes(one) || one.includes(said)))
      return true
    return said === one || (Math.min(said.length, one.length) >= 4 && distance(said, one) <= 2)
  })
}

/** Levenshtein distance between two short names. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, at) => at)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      next.push(Math.min((row[j] ?? 0) + 1, (next[j - 1] ?? 0) + 1, (row[j - 1] ?? 0) + cost))
    }
    row = next
  }
  return row[b.length] ?? 0
}

/** The remedies as one Pi Durable extension, installed after the coding tools. */
export function healingExtension(deps: HealDeps) {
  return defineExtension({
    name: 'tade-heal',
    hooks: [
      hook(ToolTask, {
        async afterTool(call, result, api, context: Context) {
          if (result.isError === true && call.parent === undefined) {
            const live = await api.snapshot(LiveDoc, api.conversationId, context)
            const slot = live?.tools?.find((one) => one.callId === call.id)
            const stray = strayCall(
              call,
              result as HealedResult,
              slot?.unoffered === true,
              deps.tools?.() ?? [],
            )
            if (stray) return stray as never
          }
          if (call.name !== 'read' || result.isError !== true) return undefined
          const ref = (await api.snapshot(AgentDoc, api.conversationId, context))?.model
          const model = ref ? api.models.getModel(ref.provider, ref.modelId) : undefined
          const limits = model ? imageLimits(model) : DEFAULT_IMAGE_LIMITS
          return (await healRead(call, result as HealedResult, limits, deps, context)) as never
        },
      }),
    ],
  })
}
