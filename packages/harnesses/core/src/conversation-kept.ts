import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

// What was read of a conversation's record, kept in Tade's home so a start of
// Tade reads only what was appended since (`ConversationRecord`).
//
// A record is 650 to 770 MB after a month, and reading one whole — every line
// parsed, made canonical and hashed twice — took 12 to 15 s on a calm machine
// and 136 to 207 s for the two on a busy one, at every restart, before the
// orchestrator could share its conversation (4 December). What is kept is the
// place, length, id, digest and chain link of every entry — about 120 bytes
// each, 15 MB for 122,000 — and what says the record is still the one read:
// its size, its device and inode, its last bytes and a hash over the last MB.
//
// **It is only ever a claim to check, never trusted for itself**
// (`ConversationRecord.opening`): a record that is another file, shorter, or
// not what it was at its end or at entries picked across it is read whole,
// and so is one whose kept read another machine wrote or nobody can read.
// It is written whole and put in place at once, so two processes saving it
// leave one or the other, each a true account of a prefix of an append-only
// file.

/** What a kept read starts with, and the shape of it: another shape is read whole. */
const MAGIC = 'TADEREAD'
const VERSION = 1

/** One entry as it was read. */
export interface KeptEntry {
  offset: number
  length: number
  id: string
  /** `digestOf` its canonical line: base64 of 16 bytes. */
  digest: string
  /** The chain over the canonical lines up to and with it: 64 hex. */
  chain: string
  /** When it was written, where it is the first entry written then; '' otherwise. */
  at: string
}

/** What was read of one record, and what says it is still that record. */
export interface Kept {
  /** The record's path. */
  path: string
  /** The machine (`MACHINE_ID`) whose Tade read it. */
  machine: string
  dev: number
  ino: number
  /** How far it was read: the end of its last whole line. */
  size: number
  /** Its last bytes before `size`, as `tailOf` gives them (latin1). */
  tail: string
  /** sha256 of its last `CHECKED` bytes before `size`. */
  check: string
  /** The first line of a shape its format did not know, in words. */
  strange: string | null
  /** The files beside the record its entries name, each where the first to name it says. */
  named: [string, string | null][]
  entries: KeptEntry[]
}

/** How much of a record's end is hashed into `Kept.check`. */
export const CHECKED = 1024 * 1024

/** Where a home keeps what was read of the conversation records. */
export function conversationKeptDir(home: string): string {
  return join(home, 'conversation-read')
}

/** The file one record's read is kept in. */
export function keptPath(dir: string, record: string): string {
  return join(dir, `${createHash('sha256').update(record).digest('hex').slice(0, 32)}.read`)
}

/** A kept read, or null where there is none; one that is there and is not whole throws, saying why. */
export async function readKept(file: string): Promise<Kept | null> {
  const bytes = await readFile(file).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null
    throw err
  })
  if (bytes === null) return null
  return decode(bytes)
}

/** A read kept, put in place at once. */
export async function writeKept(file: string, kept: Kept): Promise<void> {
  await mkdir(join(file, '..'), { recursive: true })
  const writing = `${file}.${process.pid}.${++written}.writing`
  try {
    await writeFile(writing, encode(kept), { mode: 0o600 })
    await rename(writing, file)
  } catch (err) {
    // What could not be written is the error; a half-written file left behind is said after it.
    await rm(writing, { force: true }).catch((left: unknown) => {
      throw new Error(`${String(err)}, and ${writing} was left behind: ${String(left)}`)
    })
    throw err
  }
}

/** A kept read let go of: what it said is no longer so. */
export async function forgetKept(file: string): Promise<void> {
  await rm(file, { force: true })
}

let written = 0

function encode(kept: Kept): Buffer {
  const { entries, ...about } = kept
  const head = Buffer.from(JSON.stringify(about))
  let size = 8 + 4 + 4 + head.length + 4
  const ids = entries.map((one) => Buffer.from(one.id))
  const ats = entries.map((one) => Buffer.from(one.at))
  for (let n = 0; n < entries.length; n++) {
    size += 8 + 4 + 16 + 32 + 2 + (ids[n] as Buffer).length + 2 + (ats[n] as Buffer).length
  }
  const out = Buffer.alloc(size + 32)
  let at = out.write(MAGIC, 0, 'latin1')
  at = out.writeUInt32LE(VERSION, at)
  at = out.writeUInt32LE(head.length, at)
  at += head.copy(out, at)
  at = out.writeUInt32LE(entries.length, at)
  for (let n = 0; n < entries.length; n++) {
    const one = entries[n] as KeptEntry
    at = out.writeDoubleLE(one.offset, at)
    at = out.writeUInt32LE(one.length, at)
    at += Buffer.from(one.digest, 'base64').copy(out, at, 0, 16)
    at += out.write(one.chain, at, 32, 'hex')
    at = out.writeUInt16LE((ids[n] as Buffer).length, at)
    at += (ids[n] as Buffer).copy(out, at)
    at = out.writeUInt16LE((ats[n] as Buffer).length, at)
    at += (ats[n] as Buffer).copy(out, at)
  }
  createHash('sha256').update(out.subarray(0, at)).digest().copy(out, at)
  return out
}

function decode(bytes: Buffer): Kept {
  if (bytes.length < 52 || bytes.toString('latin1', 0, 8) !== MAGIC) {
    throw new Error('it is not a kept read')
  }
  const body = bytes.subarray(0, bytes.length - 32)
  if (!createHash('sha256').update(body).digest().equals(bytes.subarray(body.length))) {
    throw new Error('it is not whole')
  }
  let at = 8
  if (body.readUInt32LE(at) !== VERSION) throw new Error('it was kept by another version of Tade')
  at += 4
  const headLength = body.readUInt32LE(at)
  at += 4
  const about = JSON.parse(body.toString('utf8', at, at + headLength)) as Omit<Kept, 'entries'>
  at += headLength
  const count = body.readUInt32LE(at)
  at += 4
  const entries: KeptEntry[] = new Array(count)
  for (let n = 0; n < count; n++) {
    const offset = body.readDoubleLE(at)
    const length = body.readUInt32LE(at + 8)
    const digest = body.toString('base64', at + 12, at + 28)
    const chain = body.toString('hex', at + 28, at + 60)
    at += 60
    const idLength = body.readUInt16LE(at)
    const id = body.toString('utf8', at + 2, at + 2 + idLength)
    at += 2 + idLength
    const atLength = body.readUInt16LE(at)
    const when = body.toString('utf8', at + 2, at + 2 + atLength)
    at += 2 + atLength
    entries[n] = { offset, length, id, digest, chain, at: when }
  }
  if (at !== body.length) throw new Error('it is not whole')
  return { ...about, entries }
}
