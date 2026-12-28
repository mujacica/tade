import { type ChildProcess, spawn } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import type { Context } from '@earendil-works/chord/context'
import {
  type BinaryReader,
  type DirReader,
  type ExecutionEnv,
  ExecutionError,
  type FileChange,
  FileError,
  type FileInfo,
  type FileWatcher,
  type Result,
  type ShellExecOptions,
  type ShellExecResult,
  type TextLineReader,
  type WatchTarget,
} from '@earendil-works/pi-durable/env'

// An `ExecutionEnv` for a Tade Server's boxes (gVisor, Firecracker, or none): the Harness runs on
// the node, outside the box, and only what its tools do — commands, files, watching — runs inside,
// through the node.
//
// **How.** Into the box go Pi Durable's own `NodeExecutionEnv` (its `env/` files, plain JavaScript)
// and a small server for it (`box-serve.mjs`), written with `Sandbox.write`; the node starts the
// server through `Sandbox.program` and holds its standard input and output, so whatever the box
// is — a runsc container, a microVM reached over vsock, a folder on this machine — an environment
// is the same Pi Durable code on the other end of a pipe. That is why it passes
// `registerEnvConformance` the same way on each, and why it needs nothing a provider may lack:
// no folder shown live (`capabilities.share`, which Firecracker cannot), no socket into the box.
//
// **No model credential enters a box.** The model is asked from the node, by the Harness, with
// whatever sign-in it holds there; nothing about it is handed to the box. And because a box is
// made by others and its spec may name one anyway — a placeholder for a harness that used to run
// inside, or a subscription's token — the server takes every variable named like a model
// credential (`MODEL_CREDENTIAL`) out of its own environment before it runs anything, and a
// command is never handed one here: a variable with such a name, or a value shaped like a key
// (`LOOKS_LIKE_A_KEY`), is dropped from what `exec` is asked to add.
//
// **Supervision is the node's.** The process that serves the box ending — the box stopped, the
// node let it go — fails every call still waiting, in Pi Durable's own words (a `FileError` or an
// `ExecutionError`, never a throw), and the next call opens it again.

/** A box as installing needs it: a `Sandbox` of `@tade/sandboxes-core` is one. */
export interface BoxReach {
  readonly info: { readonly id: string; readonly workdir: string; readonly user: { home: string } }
  write(path: string, bytes: Uint8Array | string, mode?: number): Promise<void>
  /** The line a process here is started with to run `argv` in the box (`Sandbox.program`). */
  program(argv: readonly string[]): {
    command: string
    args: string[]
    env: Record<string, string>
    cwd: string
  }
}

/**
 * How a process on the node starts a box's environment server: the box's name and workdir, and the
 * line `Sandbox.program` said. Held in memory by whoever holds the Harness and never written down,
 * as `BoxProgram.env` may carry the box's own secrets.
 */
export interface BoxLine {
  id: string
  workdir: string
  command: string
  args: string[]
  env: Record<string, string>
  cwd: string
  /** Whose files they are, where not the box's own: edits of one file take turns by it. */
  files?: string
}

/**
 * The names a model's credential is handed under: every provider pi-ai reads a key from
 * (`OPENAI_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `HF_TOKEN`, …), Claude Code's `CLAUDE_CODE_OAUTH_TOKEN`,
 * and the cloud credentials Bedrock and Vertex sign with.
 */
export const MODEL_CREDENTIAL =
  /(_API_KEY|_AUTH_TOKEN|_OAUTH_TOKEN|_ACCESS_TOKEN|_SESSION_TOKEN|_SECRET_ACCESS_KEY|^HF_TOKEN|^GOOGLE_APPLICATION_CREDENTIALS)$/i

/** The shapes of the keys Tade knows to hold, as `checkSpec` refuses them in a box's spec. */
const LOOKS_LIKE_A_KEY =
  /(sk-ant-(api|admin|oat)\d\d-|sk-or-v1-[0-9a-f]{16}|sk-(proj|svcacct)-[A-Za-z0-9_-]{20}|gh[pousr]_[A-Za-z0-9]{30}|github_pat_[A-Za-z0-9_]{30})/

/** How long the server in a box has to say it is ready. */
const START_MS = 20_000
/** What a reader or a watcher is asked last. */
const ENDS: ReadonlySet<string> = new Set(['close', 'stop'])
/** Where in the box's home its files go. */
const IN_HOME = '.tade-durable'

export const SERVE = fileURLToPath(new URL('./box-serve.mjs', import.meta.url))
/** Pi Durable's `env/` folder, whose files the server runs in the box. */
export const ENV_DIR = dirname(
  createRequire(import.meta.url).resolve('@earendil-works/pi-durable/env/node'),
)

/** What a command is allowed to add to its environment: nothing that is a credential, by name or by shape. */
export function withoutCredentials(
  env: Readonly<Record<string, string>> | undefined,
): Record<string, string> | undefined {
  if (!env) return env
  return Object.fromEntries(
    Object.entries(env).filter(
      ([name, value]) => !MODEL_CREDENTIAL.test(name) && !LOOKS_LIKE_A_KEY.test(value),
    ),
  )
}

type Kind = 'file' | 'execution'

interface Pending {
  kind: Kind
  resolve: (result: unknown) => void
  output?: ShellExecOptions['onOutput']
  context: Context
  /** The process it was asked of: another's ending is not this one's. */
  child: ChildProcess
}

interface Encoded {
  $b?: string
  $e?: { kind: Kind; code: string; message: string; path?: string; spillPath?: string }
  $h?: number
}

function decode(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(decode)
  if (value && typeof value === 'object') {
    const one = value as Encoded
    if (typeof one.$b === 'string') return new Uint8Array(Buffer.from(one.$b, 'base64'))
    if (one.$e) return errorOf(one.$e)
    const out: Record<string, unknown> = {}
    for (const [key, inner] of Object.entries(value)) out[key] = decode(inner)
    return out
  }
  return value
}

function encode(value: unknown): unknown {
  if (value instanceof Uint8Array) return { $b: Buffer.from(value).toString('base64') }
  if (Array.isArray(value)) return value.map(encode)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, inner] of Object.entries(value)) {
      if (typeof inner !== 'function') out[key] = encode(inner)
    }
    return out
  }
  return value
}

function errorOf(e: NonNullable<Encoded['$e']>): Error {
  if (e.kind === 'execution') {
    const made = new ExecutionError(e.code as ExecutionError['code'], e.message)
    if (e.spillPath) made.spillPath = e.spillPath
    return made
  }
  return new FileError(e.code as FileError['code'], e.message, e.path)
}

function failed(kind: Kind, message: string): Result<never, Error> {
  return {
    ok: false,
    error:
      kind === 'execution'
        ? new ExecutionError('unknown', message)
        : new FileError('unknown', message),
  }
}

/**
 * Pi Durable's environment and its server put in `box`, under its home, and the line that starts
 * the server there: what the node, which holds the box, does once per box. Safe again — the files
 * are written over — so a box made again, or one whose home was lost, is installed the same way.
 */
export async function installBoxEnv(box: BoxReach): Promise<BoxLine> {
  const dir = `${box.info.user.home}/${IN_HOME}`
  for (const name of readdirSync(ENV_DIR)) {
    if (!name.endsWith('.js')) continue
    await box.write(`${dir}/env/${name}`, readFileSync(join(ENV_DIR, name)), 0o644)
  }
  await box.write(`${dir}/env/package.json`, '{"type":"module"}\n', 0o644)
  await box.write(`${dir}/box-serve.mjs`, readFileSync(SERVE), 0o644)
  const line = box.program(['node', `${dir}/box-serve.mjs`, `${dir}/env`, MODEL_CREDENTIAL.source])
  return { id: box.info.id, workdir: box.info.workdir, ...line }
}

/**
 * The one process serving a box's environments, and the pipe to it. Opened on first use and again
 * after it ends; every `BoxExecutionEnv` of the box shares it, each as a view with its own folder.
 */
export class BoxEnvServer {
  readonly box: BoxLine
  private child: ChildProcess | null = null
  private starting: Promise<ChildProcess> | null = null
  private readonly pending = new Map<number, Pending>()
  private readonly watchers = new Map<number, (change: FileChange) => void>()
  /** Changes heard for a watcher before its caller had its handle: read in the same chunk as the answer. */
  private readonly early = new Map<number, FileChange[]>()
  private nextId = 1
  private nextView = 1
  private closed = false
  /** Readers and watchers open in it, which end with it. */
  private readonly open = new Set<number>()
  private readonly idleMs: number | null
  private idle: NodeJS.Timeout | null = null

  /** With `idleMs`, its process ends once nothing was asked of it for so long; the next call starts one. */
  constructor(box: BoxLine, opts: { idleMs?: number } = {}) {
    this.box = box
    this.idleMs = opts.idleMs ?? null
  }

  private rest(): void {
    if (this.idle) clearTimeout(this.idle)
    this.idle = null
    if (this.idleMs === null || this.pending.size > 0 || this.open.size > 0) return
    this.idle = setTimeout(() => {
      this.child?.stdin?.end()
      this.child = null
    }, this.idleMs)
    this.idle.unref()
  }

  /** A new view onto the box, working in `cwd`: what the Harness asks for, per conversation. */
  env(cwd: string = this.box.workdir): BoxExecutionEnv {
    return new BoxExecutionEnv(this, this.nextView++, cwd)
  }

  /** The server stopped, and with it every command it still ran in the box. Safe twice. */
  async close(): Promise<void> {
    this.closed = true
    if (this.idle) clearTimeout(this.idle)
    let child = this.child
    if (!child && this.starting) {
      try {
        child = await this.starting
      } catch (err) {
        // One that never started has nothing to stop; its caller was told why when it failed.
        if (err instanceof Error) return
        throw err
      }
    }
    if (!child || child.exitCode !== null || child.signalCode !== null) return
    await new Promise<void>((resolve) => {
      child.once('close', () => resolve())
      // Its standard input closing is how it is told: it stops what it runs, then ends.
      child.stdin?.end()
      setTimeout(() => child.kill('SIGKILL'), 5_000).unref()
    })
  }

  private async start(): Promise<ChildProcess> {
    const line = this.box
    // Its environment handed over as one, never on a line (`BoxProgram.env`).
    const child = spawn(line.command, line.args, {
      env: line.env,
      cwd: line.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let said = ''
    // A pipe to a server that has gone is said by its `close`, below, which fails what waits on it.
    child.stdin?.on('error', (err) => {
      said = `${said}\n${err.message}`.slice(-2_000)
    })
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      said = (said + chunk).slice(-2_000)
    })
    const lines = createInterface({ input: child.stdout as NodeJS.ReadableStream })
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        reject(new Error(`${this.box.id}'s environment did not start in ${START_MS} ms`))
      }, START_MS)
      child.once('error', (err) => {
        clearTimeout(timer)
        reject(new Error(`${this.box.id}'s environment could not start: ${err.message}`))
      })
      child.once('exit', (code) => {
        clearTimeout(timer)
        reject(
          new Error(
            `${this.box.id}'s environment ended as it started (${code}): ${said.trim() || 'it said nothing'}`,
          ),
        )
      })
      lines.once('line', (first) => {
        clearTimeout(timer)
        if (first.includes('"ready"')) resolve()
        else reject(new Error(`${this.box.id}'s environment said ${first.slice(0, 200)}`))
      })
    })
    child.removeAllListeners('exit')
    lines.on('line', (text) => this.heard(text))
    child.once('close', (code) => {
      const current = this.child === child
      if (current) this.child = null
      const why = `${this.box.id}'s environment ended (${code ?? 'killed'})${said.trim() ? `: ${said.trim().split('\n').pop()}` : ''}`
      for (const [id, waiting] of this.pending) {
        if (waiting.child !== child) continue
        this.pending.delete(id)
        waiting.resolve(failed(waiting.kind, why))
      }
      if (!current) return
      this.open.clear()
      this.watchers.clear()
      this.early.clear()
    })
    return child
  }

  private async process(): Promise<ChildProcess> {
    if (this.closed) throw new Error(`${this.box.id}'s environment was closed`)
    if (this.child) return this.child
    this.starting ??= this.start().finally(() => {
      this.starting = null
    })
    this.child = await this.starting
    return this.child
  }

  private heard(text: string): void {
    let message: {
      t: string
      id?: number | null
      result?: unknown
      message?: string
      text?: string
      stream?: 'stdout' | 'stderr'
      skipped?: { bytes: number; newlines: number; endsWithNewline: boolean }
      handle?: number
      change?: unknown
    }
    try {
      message = JSON.parse(text)
    } catch (err) {
      // A line that is not a message fails nothing waiting: said where the box's trouble goes.
      process.emitWarning(
        `${this.box.id}'s environment said something unreadable: ${(err as Error).message}`,
      )
      return
    }
    if (message.t === 'change') {
      const handle = message.handle as number
      const change = decode(message.change) as FileChange
      const watcher = this.watchers.get(handle)
      if (watcher) watcher(change)
      else this.early.set(handle, [...(this.early.get(handle) ?? []), change])
      return
    }
    const waiting = this.pending.get(message.id as number)
    if (!waiting) return
    if (message.t === 'output') {
      waiting.output?.(message.text ?? '', waiting.context, {
        stream: message.stream ?? 'stdout',
        ...(message.skipped ? { skipped: message.skipped } : {}),
      })
      return
    }
    this.pending.delete(message.id as number)
    if (message.t === 'fail')
      waiting.resolve(failed(waiting.kind, message.message ?? 'it failed and did not say why'))
    else waiting.resolve(decode(message.result))
  }

  /** One call into the box, answered as Pi Durable's environment answers: a result, never a throw. */
  async call(
    request: {
      target: 'env' | number
      method: string
      args: unknown[]
      view?: number
      cwd?: string
    },
    context: Context,
    extra: { kind?: Kind; output?: ShellExecOptions['onOutput'] } = {},
  ): Promise<unknown> {
    const kind = extra.kind ?? 'file'
    let child: ChildProcess
    try {
      child = await this.process()
    } catch (err) {
      return failed(kind, (err as Error).message)
    }
    const id = this.nextId++
    const signal = context.abortSignal
    return new Promise((resolve) => {
      const onAbort = () => child.stdin?.write(`${JSON.stringify({ t: 'cancel', id })}\n`)
      this.pending.set(id, {
        kind,
        context,
        child,
        ...(extra.output ? { output: extra.output } : {}),
        resolve: (result) => {
          signal?.removeEventListener('abort', onAbort)
          const opened = (result as { value?: Encoded } | undefined)?.value?.$h
          if (typeof opened === 'number') this.open.add(opened)
          if (typeof request.target === 'number' && ENDS.has(request.method))
            this.open.delete(request.target)
          this.rest()
          resolve(result)
        },
      })
      this.rest()
      child.stdin?.write(
        `${JSON.stringify({ t: 'call', id, ...request, args: encode(request.args), aborted: signal?.aborted === true })}\n`,
      )
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }

  /** A watcher's changes, from the moment its handle is known. */
  watching(handle: number, onChange: (change: FileChange) => void): void {
    this.watchers.set(handle, onChange)
    const early = this.early.get(handle) ?? []
    this.early.delete(handle)
    for (const change of early) onChange(change)
  }

  unwatch(handle: number): void {
    this.watchers.delete(handle)
    this.early.delete(handle)
  }
}

/** Something the box's environment opened — a reader, a watcher — asked through its handle. */
class Opened {
  private readonly server: BoxEnvServer
  private readonly handle: number

  constructor(server: BoxEnvServer, handle: number) {
    this.server = server
    this.handle = handle
  }

  ask(method: string, args: unknown[], context: Context): Promise<unknown> {
    return this.server.call({ target: this.handle, method, args }, context)
  }

  readLine(context: Context) {
    return this.ask('readLine', [], context)
  }
  info(context: Context) {
    return this.ask('info', [], context)
  }
  read(offset: number, length: number, context: Context) {
    return this.ask('read', [offset, length], context)
  }
  scanLines(options: { startLine: number; endLine?: number }, context: Context) {
    return this.ask('scanLines', [options], context)
  }
  next(maxEntries: number, context: Context) {
    return this.ask('next', [maxEntries], context)
  }
  async close(context: Context): Promise<void> {
    await this.ask('close', [], context)
  }
}

/** An environment in a box, working in `cwd`, which the Harness may move as a shell's `cd` would. */
export class BoxExecutionEnv implements ExecutionEnv {
  /** Each box is its own file namespace. */
  readonly id: string
  cwd: string
  private readonly server: BoxEnvServer
  private readonly view: number

  constructor(server: BoxEnvServer, view: number, cwd: string) {
    this.server = server
    this.view = view
    this.cwd = cwd
    this.id = server.box.files ?? `tade-box:${server.box.id}`
  }

  private ask<T>(method: string, args: unknown[], context: Context, kind?: Kind): Promise<T> {
    return this.server.call(
      { target: 'env', method, args, view: this.view, cwd: this.cwd },
      context,
      kind ? { kind } : {},
    ) as Promise<T>
  }

  private async opened<T>(method: string, args: unknown[], context: Context) {
    const result = (await this.ask(method, args, context)) as Result<{ $h: number }, FileError>
    if (!result.ok) return result
    return { ok: true, value: new Opened(this.server, result.value.$h) as unknown as T } as const
  }

  async watch(
    targets: readonly WatchTarget[],
    onChange: (change: FileChange) => void,
    context: Context,
  ): Promise<Result<FileWatcher, FileError>> {
    const result = await this.ask<Result<{ $h: number; mode: FileWatcher['mode'] }, FileError>>(
      'watch',
      [targets],
      context,
    )
    if (!result.ok) return result
    const { $h: handle, mode } = result.value
    let stopped = false
    this.server.watching(handle, (change) => {
      if (!stopped) onChange(change)
    })
    const server = this.server
    return {
      ok: true,
      value: {
        mode,
        async stop(stopContext: Context) {
          if (stopped) return
          stopped = true
          server.unwatch(handle)
          await server.call({ target: handle, method: 'stop', args: [] }, stopContext)
        },
      },
    }
  }

  absolutePath(path: string, context: Context): Promise<Result<string, FileError>> {
    return this.ask('absolutePath', [path], context)
  }
  joinPath(parts: string[], context: Context): Promise<Result<string, FileError>> {
    return this.ask('joinPath', [parts], context)
  }

  exec(
    command: string | readonly string[],
    options: ShellExecOptions | undefined,
    context: Context,
  ): Promise<Result<ShellExecResult, ExecutionError>> {
    const { onOutput, env, ...rest } = options ?? {}
    const sent = {
      ...rest,
      ...(env ? { env: withoutCredentials(env) } : {}),
      ...(onOutput ? { output: true } : {}),
    }
    return this.server.call(
      { target: 'env', method: 'exec', args: [command, sent], view: this.view, cwd: this.cwd },
      context,
      { kind: 'execution', ...(onOutput ? { output: onOutput } : {}) },
    ) as Promise<Result<ShellExecResult, ExecutionError>>
  }

  openTextLineReader(path: string, context: Context): Promise<Result<TextLineReader, FileError>> {
    return this.opened<TextLineReader>('openTextLineReader', [path], context)
  }
  readTextFile(path: string, context: Context): Promise<Result<string, FileError>> {
    return this.ask('readTextFile', [path], context)
  }
  readTextLines(
    path: string,
    options: { maxLines?: number } | undefined,
    context: Context,
  ): Promise<Result<string[], FileError>> {
    return this.ask('readTextLines', [path, options], context)
  }
  readBinaryFile(path: string, context: Context): Promise<Result<Uint8Array, FileError>> {
    return this.ask('readBinaryFile', [path], context)
  }
  openBinaryReader(
    path: string,
    options: { noFollow?: boolean } | undefined,
    context: Context,
  ): Promise<Result<BinaryReader, FileError>> {
    return this.opened<BinaryReader>('openBinaryReader', [path, options], context)
  }
  writeFile(
    path: string,
    content: string | Uint8Array,
    context: Context,
  ): Promise<Result<void, FileError>> {
    return this.ask('writeFile', [path, content], context)
  }
  appendFile(
    path: string,
    content: string | Uint8Array,
    context: Context,
  ): Promise<Result<void, FileError>> {
    return this.ask('appendFile', [path, content], context)
  }
  truncateFile(path: string, size: number, context: Context): Promise<Result<void, FileError>> {
    return this.ask('truncateFile', [path, size], context)
  }
  flushFile(path: string, context: Context): Promise<Result<void, FileError>> {
    return this.ask('flushFile', [path], context)
  }
  flushDir(path: string, context: Context): Promise<Result<void, FileError>> {
    return this.ask('flushDir', [path], context)
  }
  renameFile(from: string, to: string, context: Context): Promise<Result<void, FileError>> {
    return this.ask('renameFile', [from, to], context)
  }
  fileInfo(path: string, context: Context): Promise<Result<FileInfo, FileError>> {
    return this.ask('fileInfo', [path], context)
  }
  listDir(path: string, context: Context): Promise<Result<FileInfo[], FileError>> {
    return this.ask('listDir', [path], context)
  }
  openDirReader(path: string, context: Context): Promise<Result<DirReader, FileError>> {
    return this.opened<DirReader>('openDirReader', [path], context)
  }
  canonicalPath(path: string, context: Context): Promise<Result<string, FileError>> {
    return this.ask('canonicalPath', [path], context)
  }
  exists(path: string, context: Context): Promise<Result<boolean, FileError>> {
    return this.ask('exists', [path], context)
  }
  createDir(
    path: string,
    options: { recursive?: boolean } | undefined,
    context: Context,
  ): Promise<Result<void, FileError>> {
    return this.ask('createDir', [path, options], context)
  }
  remove(
    path: string,
    options: { recursive?: boolean; force?: boolean } | undefined,
    context: Context,
  ): Promise<Result<void, FileError>> {
    return this.ask('remove', [path, options], context)
  }
  createTempDir(prefix: string | undefined, context: Context): Promise<Result<string, FileError>> {
    return this.ask('createTempDir', [prefix], context)
  }
  createTempFile(
    options: { prefix?: string; suffix?: string } | undefined,
    context: Context,
  ): Promise<Result<string, FileError>> {
    return this.ask('createTempFile', [options], context)
  }
  /** Every command this view still runs in the box, stopped. */
  async cleanup(context: Context): Promise<void> {
    await this.ask('cleanup', [], context)
  }
}
