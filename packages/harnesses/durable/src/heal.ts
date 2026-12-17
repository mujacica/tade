import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import type { Context } from '@earendil-works/chord/context'
import { AgentDoc, defineExtension, hook, ToolTask } from '@earendil-works/pi-durable'
import {
  DEFAULT_IMAGE_LIMITS,
  type ImageLimits,
  type ImageProcessor,
  imageLimits,
} from '@earendil-works/pi-durable/tools'
import type { Said } from '@tade/harnesses-acp/client'
import { onStatusTrouble, type StatusTrouble } from '../vendor/pi-claude-code/claude-cli.ts'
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

/** The remedies as one Pi Durable extension, installed after the coding tools. */
export function healingExtension(deps: HealDeps) {
  return defineExtension({
    name: 'tade-heal',
    hooks: [
      hook(ToolTask, {
        async afterTool(call, result, api, context: Context) {
          if (call.name !== 'read' || result.isError !== true) return undefined
          const ref = (await api.snapshot(AgentDoc, api.conversationId, context))?.model
          const model = ref ? api.models.getModel(ref.provider, ref.modelId) : undefined
          const limits = model ? imageLimits(model) : DEFAULT_IMAGE_LIMITS
          return (await healRead(call, result as HealedResult, limits, deps)) as never
        },
      }),
    ],
  })
}
