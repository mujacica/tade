import { type FileHandle, open } from 'node:fs/promises'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import { fileURLToPath } from 'node:url'
import { vi } from 'vitest'

const require = createRequire(import.meta.url)

// What a test reads from files, counted in bytes: whether work goes by what is
// new or by the whole file is a question about bytes, and the answer is the
// same on a machine that is busy and one that is idle.

export interface Reads {
  /** Bytes read since the last `from()`. */
  readonly bytes: number
  /** The most one read asked for since the last `from()`. */
  readonly longest: number
  /** Count from nought again. */
  from(): void
  stop(): void
}

/** Every read through a file handle, counted until `stop`. */
export async function countReads(): Promise<Reads> {
  const probe = await open(import.meta.filename, 'r')
  const proto = Object.getPrototypeOf(probe) as FileHandle
  await probe.close()
  const real = proto.read as (...args: unknown[]) => Promise<{ bytesRead: number }>
  let bytes = 0
  let longest = 0
  const spy = vi.spyOn(proto, 'read').mockImplementation(async function (
    this: FileHandle,
    ...args: unknown[]
  ) {
    const answer = await real.apply(this, args)
    bytes += answer.bytesRead
    longest = Math.max(longest, Number(args[2] ?? 0))
    return answer
  } as never)
  return {
    get bytes() {
      return bytes
    },
    get longest() {
      return longest
    },
    from() {
      bytes = 0
      longest = 0
    },
    stop: () => spy.mockRestore(),
  }
}

/** Every read in the process, by the file it was of. */
export interface EveryRead {
  /** Bytes read since the last `from()`, of every file. */
  readonly bytes: number
  /** Bytes read since the last `from()`, by the path each was read from. */
  byPath(): ReadonlyMap<string, number>
  /** Count from nought again. */
  from(): void
  stop(): void
}

type Fn = (...args: never[]) => unknown

/**
 * Every read this process makes, whatever it was made with, counted by path
 * until `stop`: `readFile` and `readFileSync`, `read` and `readSync` on a
 * descriptor — what a read stream is made of — and a file handle's `read` and
 * `readFile`. `countReads` counts only a file handle's `read`, which is all a
 * reader that goes by offset uses; this is for asking what *anything* read,
 * where a whole file read by `readFile` is the very thing being looked for.
 *
 * A builtin's named exports are patched by patching the module and syncing
 * them (`syncBuiltinESMExports`), which every module that calls them at the
 * time sees; a descriptor is known by the path it was opened with. What a
 * child process reads is not here — it is a program, and counted as one
 * (`programs.ts`).
 */
export function countEveryRead(): EveryRead {
  const fs = require('node:fs') as typeof import('node:fs') & Record<string, Fn>
  const promises = fs.promises as unknown as Record<string, Fn>
  const paths = new Map<string, number>()
  const fds = new Map<number, string>()
  const handles = new WeakMap<object, string>()
  let bytes = 0
  const add = (path: string | undefined, n: number) => {
    if (!path || n <= 0) return
    bytes += n
    paths.set(path, (paths.get(path) ?? 0) + n)
  }
  const sizeOf = (data: unknown): number =>
    typeof data === 'string' ? Buffer.byteLength(data) : ((data as Buffer | null)?.length ?? 0)
  const pathOf = (target: unknown): string | undefined => {
    if (typeof target === 'number') return fds.get(target)
    if (typeof target === 'string') return target
    if (target instanceof URL) return fileURLToPath(target)
    if (Buffer.isBuffer(target)) return target.toString()
    if (target !== null && typeof target === 'object') return handles.get(target)
    return undefined
  }
  const undo: (() => void)[] = []
  const patch = (on: Record<string, Fn>, name: string, make: (real: Fn) => Fn) => {
    const real = on[name] as Fn
    const made = make(real)
    // What `promisify` reads off `read` (the names of what its callback gives) goes too.
    for (const key of Object.getOwnPropertySymbols(real))
      Object.defineProperty(made, key, Object.getOwnPropertyDescriptor(real, key) ?? {})
    on[name] = made
    undo.push(() => {
      on[name] = real
    })
  }
  const fsAny = fs as unknown as Record<string, Fn>
  patch(
    fsAny,
    'openSync',
    (real) =>
      function (this: unknown, ...args: never[]) {
        const fd = real.apply(this, args) as number
        const path = pathOf(args[0])
        if (path) fds.set(fd, path)
        return fd
      },
  )
  patch(
    fsAny,
    'open',
    (real) =>
      function (this: unknown, ...args: never[]) {
        const at = args.findLastIndex((one) => typeof one === 'function')
        const done = args[at] as unknown as (err: unknown, fd?: number) => void
        const path = pathOf(args[0])
        const rest = [...args] as unknown[]
        rest[at] = (err: unknown, fd?: number) => {
          if (!err && fd !== undefined && path) fds.set(fd, path)
          done(err, fd)
        }
        return real.apply(this, rest as never[])
      },
  )
  patch(
    fsAny,
    'readSync',
    (real) =>
      function (this: unknown, ...args: never[]) {
        const n = real.apply(this, args) as number
        add(pathOf(args[0]), n)
        return n
      },
  )
  patch(
    fsAny,
    'read',
    (real) =>
      function (this: unknown, ...args: never[]) {
        const at = args.findLastIndex((one) => typeof one === 'function')
        if (at < 0) return real.apply(this, args)
        const done = args[at] as unknown as (err: unknown, n?: number, ...more: unknown[]) => void
        const path = pathOf(args[0])
        const rest = [...args] as unknown[]
        rest[at] = (err: unknown, n?: number, ...more: unknown[]) => {
          if (!err) add(path, n ?? 0)
          done(err, n, ...more)
        }
        return real.apply(this, rest as never[])
      },
  )
  patch(
    fsAny,
    'readFileSync',
    (real) =>
      function (this: unknown, ...args: never[]) {
        const data = real.apply(this, args)
        add(pathOf(args[0]), sizeOf(data))
        return data
      },
  )
  patch(
    fsAny,
    'readFile',
    (real) =>
      function (this: unknown, ...args: never[]) {
        const at = args.findLastIndex((one) => typeof one === 'function')
        const done = args[at] as unknown as (err: unknown, data?: unknown) => void
        const path = pathOf(args[0])
        const rest = [...args] as unknown[]
        rest[at] = (err: unknown, data?: unknown) => {
          if (!err) add(path, sizeOf(data))
          done(err, data)
        }
        return real.apply(this, rest as never[])
      },
  )
  patch(
    promises,
    'open',
    (real) =>
      async function (this: unknown, ...args: never[]) {
        const handle = (await real.apply(this, args)) as object
        const path = pathOf(args[0])
        if (path) handles.set(handle, path)
        return handle
      },
  )
  patch(
    promises,
    'readFile',
    (real) =>
      async function (this: unknown, ...args: never[]) {
        const data = await real.apply(this, args)
        add(pathOf(args[0]), sizeOf(data))
        return data
      },
  )
  syncBuiltinESMExports()
  // A file handle's own methods are on its prototype, which every handle shares.
  const proto = HANDLE as unknown as Record<string, Fn>
  patch(
    proto,
    'read',
    (real) =>
      async function (this: object, ...args: never[]) {
        const answer = (await real.apply(this, args)) as { bytesRead: number }
        add(handles.get(this), answer.bytesRead)
        return answer
      },
  )
  patch(
    proto,
    'readFile',
    (real) =>
      async function (this: object, ...args: never[]) {
        const data = await real.apply(this, args)
        add(handles.get(this), sizeOf(data))
        return data
      },
  )
  return {
    get bytes() {
      return bytes
    },
    byPath: () => new Map(paths),
    from() {
      bytes = 0
      paths.clear()
    },
    stop() {
      for (const one of undo.reverse()) one()
      undo.length = 0
      syncBuiltinESMExports()
    },
  }
}

/** The prototype every `FileHandle` shares: not exported, so found on one. */
const HANDLE: object = await (async () => {
  const one = await open(import.meta.filename, 'r')
  await one.close()
  return Object.getPrototypeOf(one) as object
})()
