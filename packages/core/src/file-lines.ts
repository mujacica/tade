import type { FileHandle } from 'node:fs/promises'

// Reading the lines a file grew since it was last read, for everything that
// keeps its place in one: a journal and the copies of others' (`@tade/workbench`
// `feeds.ts`, `copy-lines.ts`), a harness's record of a conversation
// (`@tade/harnesses-core` `conversation-file.ts`). Those files are hundreds of
// megabytes and the window reads them, so nothing here reads one whole.

/** How much one read takes: the window draws between one and the next. */
export const READ_CHUNK = 256 * 1024

/** How many bytes at the end of what was read say whether it is still the same file. */
const TAIL = 256

/**
 * Each whole line of an open file from `from` up to `size`, with where it
 * starts and how long it is in bytes, blank ones too. Answers where the last
 * whole line ended: a line still being written is read the next time.
 */
export async function linesFrom(
  handle: FileHandle,
  from: number,
  size: number,
  line: (text: string, offset: number, length: number) => void,
): Promise<number> {
  let at = from
  let start = from
  const chunk = Buffer.alloc(Math.max(0, Math.min(READ_CHUNK, size - from)))
  // The pieces of a line longer than one read, joined once it has ended: joined
  // as each came, a long line was copied again for every piece of it.
  let parts: Buffer[] = []
  while (at < size) {
    const { bytesRead } = await handle.read(chunk, 0, Math.min(chunk.length, size - at), at)
    if (bytesRead === 0) break
    const read = chunk.subarray(0, bytesRead)
    at += bytesRead
    const newline = read.lastIndexOf(10)
    if (newline < 0) {
      parts.push(Buffer.from(read))
      continue
    }
    const bytes = parts.length > 0 ? Buffer.concat([...parts, read]) : read
    const whole = bytes.length - (read.length - newline) + 1
    let begins = 0
    for (let end = bytes.indexOf(10); end >= 0; end = bytes.indexOf(10, begins)) {
      // Split on the newline byte, so a read that ended inside a character is whole again here.
      line(bytes.toString('utf8', begins, end), start + begins, end - begins)
      begins = end + 1
    }
    parts = whole < bytes.length ? [Buffer.from(bytes.subarray(whole))] : []
    start += whole
  }
  return start
}

/**
 * The last bytes before `size`, kept beside a place in a file: where they are
 * not what they were, the file was rewritten under it and that place means
 * nothing any more.
 */
export async function tailOf(handle: FileHandle, size: number): Promise<string> {
  const from = Math.max(0, size - TAIL)
  const buffer = Buffer.alloc(size - from)
  await handle.read(buffer, 0, buffer.length, from)
  return buffer.toString('latin1')
}
