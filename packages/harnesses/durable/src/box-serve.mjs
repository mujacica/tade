import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'

// What runs inside a box for a durable agent whose Harness runs outside it (`box-env.ts`): Pi
// Durable's own `NodeExecutionEnv`, served over this process's standard input and output, which the
// node holds (`Sandbox.program`). Every command the agent runs and every file it reads or writes
// is run or touched here, in the box; the model, its credentials and the conversation stay
// outside.
//
//   node box-serve.mjs <folder of Pi Durable's env/> <credential name pattern>
//
// **No model credential is in here.** Whatever the box was started with, every variable whose name
// is a credential's (`MODEL_CREDENTIAL`, handed in as the second argument) is taken out of this
// process's environment before anything runs, so no command the agent runs inherits one.
//
// One JSON message a line each way. In: `call` (a method of an environment or of something one
// opened, by `handle`) and `cancel`. Out: `ready`, `done`, `output` (a running command's chunk),
// `change` (a watcher's) and `fail` (a call this server could not make). Bytes travel as base64 and
// errors as their code, and both are made back into themselves at the far end.
//
// Plain JavaScript, written into the box with Pi Durable's files beside it, because the `node` a
// box finds may be the machine's own and older than the type stripping Tade runs on.

const [envDir, pattern] = process.argv.slice(2)
if (!envDir || !pattern) {
  process.stderr.write('usage: box-serve.mjs <env folder> <credential pattern>\n')
  process.exit(2)
}
const credential = new RegExp(pattern, 'i')
for (const name of Object.keys(process.env)) {
  if (credential.test(name)) delete process.env[name]
}

const { NodeExecutionEnv } = await import(pathToFileURL(`${envDir}/node.js`).href)
const { FileError, ExecutionError } = await import(pathToFileURL(`${envDir}/index.js`).href)

/** What an environment may be asked by name; anything else is refused. */
const METHODS = new Set([
  'absolutePath',
  'joinPath',
  'readTextFile',
  'openTextLineReader',
  'readTextLines',
  'readBinaryFile',
  'openBinaryReader',
  'writeFile',
  'appendFile',
  'truncateFile',
  'flushFile',
  'flushDir',
  'renameFile',
  'fileInfo',
  'listDir',
  'openDirReader',
  'canonicalPath',
  'exists',
  'createDir',
  'remove',
  'createTempDir',
  'createTempFile',
  'cleanup',
])
/** What something an environment opened may be asked. */
const HANDLE_METHODS = new Set(['readLine', 'info', 'read', 'scanLines', 'next', 'close', 'stop'])
/** The methods whose answer is something opened, kept here and named by a handle. */
const OPENS = new Set(['openTextLineReader', 'openBinaryReader', 'openDirReader'])

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

function encode(value) {
  if (value instanceof Uint8Array) return { $b: Buffer.from(value).toString('base64') }
  if (value instanceof Error) {
    return {
      $e: {
        kind: value instanceof ExecutionError ? 'execution' : 'file',
        code: typeof value.code === 'string' ? value.code : 'unknown',
        message: value.message,
        ...(typeof value.path === 'string' ? { path: value.path } : {}),
        ...(typeof value.spillPath === 'string' ? { spillPath: value.spillPath } : {}),
      },
    }
  }
  if (Array.isArray(value)) return value.map(encode)
  if (value && typeof value === 'object') {
    const out = {}
    for (const [key, one] of Object.entries(value)) out[key] = encode(one)
    return out
  }
  return value
}

/** A call's arguments: an argument left out at the far end arrives as null, and is left out again. */
function argsOf(message) {
  return decode(message.args).map((one) => (one === null ? undefined : one))
}

function decode(value) {
  if (Array.isArray(value)) return value.map(decode)
  if (value && typeof value === 'object') {
    if (typeof value.$b === 'string') return new Uint8Array(Buffer.from(value.$b, 'base64'))
    const out = {}
    for (const [key, one] of Object.entries(value)) out[key] = decode(one)
    return out
  }
  return value
}

/** The context Pi Durable's environment reads: whether it was cancelled, and nothing else. */
function contextOf(signal) {
  return {
    abortSignal: signal,
    telemetry: undefined,
    value: () => undefined,
    toString: () => 'tade box',
  }
}

/** One environment per view the Harness holds, each with its own folder and its own commands. */
const views = new Map()
/** What environments opened, by handle. */
const handles = new Map()
/** Each running call's cancelling, by its id. */
const running = new Map()
let nextHandle = 1

function viewOf(view, cwd) {
  let env = views.get(view)
  if (!env) {
    env = new NodeExecutionEnv({ cwd })
    views.set(view, env)
  }
  env.cwd = cwd
  return env
}

async function watch(message, env, context) {
  const handle = nextHandle++
  // Changes the watcher reports before its answer is sent wait for it: the far end knows the
  // handle only from the answer.
  let answered = false
  const early = []
  const result = await env.watch(
    argsOf(message)[0],
    (change) => {
      if (answered) send({ t: 'change', handle, change: encode(change) })
      else early.push(change)
    },
    context,
  )
  if (result.ok) handles.set(handle, result.value)
  send({
    t: 'done',
    id: message.id,
    result: result.ok
      ? { ok: true, value: { $h: handle, mode: result.value.mode } }
      : encode(result),
  })
  answered = true
  for (const change of early) send({ t: 'change', handle, change: encode(change) })
}

async function call(message) {
  const controller = new AbortController()
  if (message.aborted) controller.abort()
  running.set(message.id, controller)
  const context = contextOf(controller.signal)
  try {
    if (message.target === 'env') {
      const env = viewOf(message.view, message.cwd)
      if (message.method === 'watch') return await watch(message, env, context)
      if (message.method === 'exec') {
        const [command, options = {}] = argsOf(message)
        const { output, ...rest } = options
        const result = await env.exec(
          command,
          output
            ? {
                ...rest,
                onOutput: (text, _context, info) =>
                  send({
                    t: 'output',
                    id: message.id,
                    text,
                    stream: info.stream,
                    ...(info.skipped ? { skipped: info.skipped } : {}),
                  }),
              }
            : rest,
          context,
        )
        return send({ t: 'done', id: message.id, result: encode(result) })
      }
      if (!METHODS.has(message.method)) throw new Error(`there is no ${message.method} to ask`)
      const result = await env[message.method](...argsOf(message), context)
      // A view cleaned up is done with: the next call on it opens one afresh.
      if (message.method === 'cleanup') views.delete(message.view)
      if (OPENS.has(message.method) && result.ok) {
        const handle = nextHandle++
        handles.set(handle, result.value)
        return send({ t: 'done', id: message.id, result: { ok: true, value: { $h: handle } } })
      }
      return send({ t: 'done', id: message.id, result: encode(result) })
    }
    const target = handles.get(message.target)
    if (!target || !HANDLE_METHODS.has(message.method)) {
      const gone = new FileError('invalid', 'it was closed, or this box never opened it')
      return send({ t: 'done', id: message.id, result: encode({ ok: false, error: gone }) })
    }
    const result = await target[message.method](...argsOf(message), context)
    if (message.method === 'close' || message.method === 'stop') handles.delete(message.target)
    return send({ t: 'done', id: message.id, result: encode(result) })
  } catch (err) {
    // Said to the far end, which answers its caller with it as a failed result.
    return send({ t: 'fail', id: message.id, message: String(err?.message ?? err) })
  } finally {
    running.delete(message.id)
  }
}

async function ending() {
  for (const env of views.values()) await env.cleanup(contextOf(undefined))
  process.exit(0)
}

const lines = createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY })
lines.on('line', (line) => {
  if (!line.trim()) return
  let message
  try {
    message = JSON.parse(line)
  } catch (err) {
    send({ t: 'fail', id: null, message: `not a message: ${err.message}` })
    return
  }
  if (message.t === 'cancel') running.get(message.id)?.abort()
  else if (message.t === 'call') void call(message)
})
// The node let go of this box's environment: whatever its agents still run here is stopped.
lines.on('close', () => void ending())

send({ t: 'ready', pid: process.pid })
