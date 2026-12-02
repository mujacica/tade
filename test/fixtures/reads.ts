import { type FileHandle, open } from 'node:fs/promises'
import { vi } from 'vitest'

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
