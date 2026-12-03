import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { type FileHandle, mkdir, open, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { scrub } from '@tade/telemetry'

// Everything a check printed, kept whole beside the record of its run.
//
// The record itself keeps a tail, because it is one file read whole by whoever
// asks how a commit stands. What printed before the tail is often the half that
// says why, and running a suite again is not reading it. So each check that runs
// has a file of its own here, named on its run (`CheckRun.log`), written as it
// prints — a run still going is read the same way as one that ended.
//
// Scrubbed as the tail is, a line at a time, and `0600`. A file is kept for as
// long as a kept run names it (`records.ts` rotates those), and all of them
// together are held to `LOGS_MOST`, oldest first away: the run's own tail is
// still there once its file is gone.

/** The most one check's file may grow to. Past it the file says so and stops. */
export const LOG_MOST = 64 * 1024 * 1024

/** The most every file of one directory takes up, before the oldest go. */
export const LOGS_MOST = 512 * 1024 * 1024

/** How long a file no run names is left alone: a run going on has not been written down yet. */
const UNNAMED_MS = 24 * 3_600_000

/** A line with no end is written once it is this long, rather than held for ever. */
const LONGEST_LINE = 256 * 1024

/** A name, and so never a path: what a run may say its file is called. */
const NAMED = /^[a-z0-9]{6,12}-[a-z0-9]{8}\.log$/

export function isLogName(name: string): boolean {
  return NAMED.test(name)
}

export function logsDir(records: string): string {
  return join(records, 'logs')
}

/** Where one is, or null for a name that is not one. */
export function logPath(records: string, name: string): string | null {
  return isLogName(name) ? join(logsDir(records), name) : null
}

/** What every check of one run prints, going to a file each. */
export interface LogKeeper {
  /** The file's name for a check that has printed or will, made the first time it is asked. */
  name(check: string): string
  add(check: string, chunk: string): void
  /**
   * Every file written to its end and closed, then the old ones taken away. Never
   * throws: what could not be done is answered, for the run's own record to say.
   */
  end(keep: () => Promise<readonly string[]>): Promise<LogTrouble>
}

/** What could not be kept, and why: by check, and of the clearing away. */
export interface LogTrouble {
  unkept: ReadonlyMap<string, string>
  tidying: string | null
}

interface Open {
  name: string
  held: string
  size: number
  full: boolean
  /** Writes one after another, in the order they were printed. */
  going: Promise<void>
  handle: FileHandle | null
  /** Why it is not kept to its end, where it is not. */
  trouble: string | null
}

/**
 * Keeps what each check prints. Nothing here may fail a run: a disk with no room
 * is a log that is not there, and the run stands on its record.
 */
export function keepLogs(
  records: string,
  opts: { home?: string; now?: () => number; most?: number; all?: number } = {},
): LogKeeper {
  const now = opts.now ?? Date.now
  const most = opts.most ?? LOG_MOST
  const files = new Map<string, Open>()

  const of = (check: string): Open => {
    const had = files.get(check)
    if (had) return had
    const made: Open = {
      name: `${Math.max(0, now()).toString(36)}-${randomBytes(4).toString('hex')}.log`,
      held: '',
      size: 0,
      full: false,
      going: Promise.resolve(),
      handle: null,
      trouble: null,
    }
    files.set(check, made)
    return made
  }
  const write = (file: Open, text: string): void => {
    const clean = scrub(text, opts.home ?? '')
    const bytes = Buffer.from(clean)
    if (file.full) return
    let out = bytes
    if (file.size + bytes.length > most) {
      file.full = true
      const end = bytes.subarray(0, most - file.size).lastIndexOf(0x0a) + 1
      out = Buffer.concat([bytes.subarray(0, end), Buffer.from(fullSaid(most))])
    }
    file.size += out.length
    file.going = file.going
      .then(async () => {
        if (file.handle === null) {
          await mkdir(logsDir(records), { recursive: true, mode: 0o700 })
          file.handle = await open(join(logsDir(records), file.name), WRITTEN, 0o600)
        }
        await file.handle.appendFile(out)
      })
      .catch((err: unknown) => {
        file.full = true
        file.trouble ??= whyOf(err)
      })
  }

  return {
    name: (check) => of(check).name,
    add(check, chunk) {
      const file = of(check)
      const text = file.held + chunk
      const end = text.length > LONGEST_LINE ? text.length : text.lastIndexOf('\n') + 1
      file.held = text.slice(end)
      if (end > 0) write(file, text.slice(0, end))
    },
    async end(keep) {
      const unkept = new Map<string, string>()
      for (const [check, file] of files) {
        if (file.held !== '') write(file, file.held)
        await file.going
        try {
          await file.handle?.close()
        } catch (err) {
          file.trouble ??= whyOf(err)
        }
        if (file.trouble !== null) unkept.set(check, file.trouble)
      }
      try {
        await tidy(records, await keep(), now(), opts.all ?? LOGS_MOST)
        return { unkept, tidying: null }
      } catch (err) {
        // What the runs name could not be read, or the folder: nothing is taken away on a guess.
        return { unkept, tidying: whyOf(err) }
      }
    },
  }
}

const WRITTEN = constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW

const fullSaid = (most: number): string =>
  `\n[Tade stopped keeping this log at ${Math.round(most / 1024 / 1024)} MB. The run's own record keeps its end.]\n`

const whyOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** What to answer where there is none; every other trouble is thrown on. */
const orMissing =
  <T>(none: T) =>
  (err: unknown): T => {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return none
    throw err
  }

/** The files no kept run names, and past `all` the oldest of those one does. */
async function tidy(
  records: string,
  named: readonly string[],
  now: number,
  all: number,
): Promise<void> {
  const dir = logsDir(records)
  const keep = new Set(named)
  const there: { name: string; size: number; at: number }[] = []
  for (const name of await readdir(dir).catch(orMissing([]))) {
    if (!isLogName(name)) continue
    const at = await stat(join(dir, name)).catch(orMissing(null))
    if (at) there.push({ name, size: at.size, at: at.mtimeMs })
  }
  let total = 0
  for (const one of there.sort((a, b) => b.at - a.at)) {
    const unnamed = !keep.has(one.name)
    if (!unnamed) total += one.size
    if ((unnamed && now - one.at > UNNAMED_MS) || (!unnamed && total > all)) {
      await rm(join(dir, one.name), { force: true })
    }
  }
}
