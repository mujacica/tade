import { randomBytes } from 'node:crypto'
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import type { EventInput } from '@tade/core/event-input'
import type { TadeEvent } from '@tade/core/events'
import { taskDir } from '@tade/core/home'

// Test-and-record (design §14.2, phase 7): what a task's agent's browser test
// made in its box — the video of it, its Playwright trace, its screenshots —
// taken out and kept with the task in the server's home, served behind the
// desk's sign-in, for its review to link.
//
// **Its agent runs the test; Tade keeps what it made.** The test is the
// project's, run by the agent in its box with its own tools, against its own
// dev server — the same box its previews are of. What Tade adds is the one
// thing a box cannot do: put a file somewhere a person can see it. Its box is
// destroyed with everything in it, and only its branch comes out; committing
// a video to the branch would put it in the review's diff for ever. So the
// files are carried out over `tade/1` (`take`, a piece at a time, held to the
// hash the node read) and kept in the task's own folder, which goes when the
// task does.
//
// **Linked, never uploaded.** GitHub takes no attachment through its API,
// and a recording of private work is not for a public CDN: the review links
// the task's page on the desk, where the recording plays for whoever may read
// the task. What is kept is told by `recording_kept`; nothing else holds a list.

/** A recording's id: what its folder is called. */
export const RECORDING_ID = /^r[a-z0-9]{11}$/

/** The most files one recording may keep. */
export const RECORDING_FILES = 20

/** The most a recording may come to, all its files together. */
export const RECORDING_MOST = 200 * 1024 ** 2

/** What a recording's files may be, by their extension, and what each is served as. */
export const RECORDED: Readonly<Record<string, string>> = {
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  // A Playwright trace: opened in its viewer, never in the page.
  '.zip': 'application/zip',
}

/** A recording, as its line says it was kept. */
export interface Recording {
  id: string
  task: string
  label: string | null
  files: { name: string; bytes: number }[]
  /** When it was kept, as the journal's time. */
  kept: string
}

/** Every recording the journal says was kept, by task, oldest first. */
export function recordingsOf(lines: readonly TadeEvent[]): Recording[] {
  const kept: Recording[] = []
  for (const line of lines) {
    if (line.type !== 'recording_kept' || !line.task) continue
    const d = line.detail
    if (typeof d.recording !== 'string' || !RECORDING_ID.test(d.recording)) continue
    if (!Array.isArray(d.files)) continue
    const files = d.files.flatMap((one: unknown) => {
      const f = one as { name?: unknown; bytes?: unknown }
      return typeof f.name === 'string' && typeof f.bytes === 'number'
        ? [{ name: f.name, bytes: f.bytes }]
        : []
    })
    kept.push({
      id: d.recording,
      task: line.task,
      label: typeof d.label === 'string' ? d.label : null,
      files,
      kept: line.ts,
    })
  }
  return kept
}

/** Where a task's recording's files are kept. */
export function recordingDir(home: string, task: string, id: string): string {
  return join(taskDir(home, task), 'recordings', id)
}

/**
 * The name a file is kept under: its own last part, refused where it is not
 * one a recording is made of, so nothing kept is ever served as a page.
 */
export function recordedName(path: string): string {
  const name = basename(path.trim())
  if (!name || name.startsWith('.') || !/^[A-Za-z0-9._-]{1,120}$/.test(name))
    throw new Error(`${path} is not a file a recording keeps: name it with letters, digits, . _ -`)
  if (!(extname(name).toLowerCase() in RECORDED))
    throw new Error(
      `${name} is not a recording: keep ${Object.keys(RECORDED).join(' ')} files — a test's video, screenshots or trace`,
    )
  return name
}

export interface RecordingsOptions {
  home: string
  /** A file out of a task's box, by its path inside its checkout (`Nodes.take`). */
  take(task: string, path: string): Promise<Buffer>
  append(input: EventInput): Promise<unknown>
  /** Every `recording_kept` line, in journal order. */
  lines(): Promise<TadeEvent[]>
}

export class Recordings {
  private readonly opts: RecordingsOptions

  constructor(opts: RecordingsOptions) {
    this.opts = opts
  }

  /** The recordings kept of one task, oldest first. */
  async of(task: string): Promise<Recording[]> {
    return recordingsOf(await this.opts.lines()).filter((one) => one.task === task)
  }

  /**
   * Files a task's agent made in its box, by their paths inside its checkout,
   * taken out and kept as one recording. Throws, in words its agent reads,
   * where a path is not a recording's file, two have one name, or the whole is
   * past `RECORDING_MOST` — and keeps nothing then.
   */
  async keep(ask: {
    task: string
    paths: readonly string[]
    label?: string
    for?: string | null
  }): Promise<Recording> {
    if (ask.paths.length === 0) throw new Error('name the files to keep: paths')
    if (ask.paths.length > RECORDING_FILES)
      throw new Error(`a recording keeps ${RECORDING_FILES} files at most, not ${ask.paths.length}`)
    const names = ask.paths.map(recordedName)
    const twice = names.find((name, at) => names.indexOf(name) !== at)
    if (twice)
      throw new Error(`two of those files are called ${twice}: keep them as two recordings`)
    const id = `r${randomBytes(8).toString('hex').slice(0, 11)}`
    const dir = recordingDir(this.opts.home, ask.task, id)
    // Written beside its place and moved there whole, so a half-kept one is never listed.
    const making = `${dir}.part`
    await mkdir(making, { recursive: true, mode: 0o700 })
    const files: { name: string; bytes: number }[] = []
    try {
      let total = 0
      for (const [at, path] of ask.paths.entries()) {
        const name = names[at] as string
        const bytes = await this.opts.take(ask.task, path)
        total += bytes.length
        if (total > RECORDING_MOST)
          throw new Error(
            `those files come to more than the ${RECORDING_MOST / 1024 ** 2} MiB a recording may keep`,
          )
        await writeFile(join(making, name), bytes, { mode: 0o600 })
        files.push({ name, bytes: bytes.length })
      }
      await rename(making, dir)
    } catch (cause) {
      // Nothing half-kept is left: what was taken goes, and the reason is the agent's to read.
      await rm(making, { recursive: true, force: true }).catch((left: Error) => {
        throw new Error(
          `${cause instanceof Error ? cause.message : String(cause)}; and what was taken of it is left at ${making}: ${left.message}`,
        )
      })
      throw cause
    }
    const label = ask.label?.trim().slice(0, 120) || null
    await this.opts.append({
      type: 'recording_kept',
      task: ask.task,
      actor: 'system',
      ...(ask.for ? { for: ask.for } : {}),
      detail: { recording: id, files, ...(label ? { label } : {}) },
    })
    return { id, task: ask.task, label, files, kept: new Date().toISOString() }
  }

  /**
   * Where one of a recording's files is, and what it is served as; null where
   * the journal kept no such file of that task's.
   */
  async file(
    task: string,
    id: string,
    name: string,
  ): Promise<{ path: string; type: string; bytes: number } | null> {
    if (!RECORDING_ID.test(id)) return null
    const one = (await this.of(task)).find((kept) => kept.id === id)
    if (!one?.files.some((file) => file.name === name)) return null
    const path = join(recordingDir(this.opts.home, task, id), name)
    // Gone from the disk is a recording not there to play; anything else is said.
    const seen = await stat(path).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return null
      throw err
    })
    if (!seen?.isFile()) return null
    return {
      path,
      type: RECORDED[extname(name).toLowerCase()] ?? 'application/octet-stream',
      bytes: seen.size,
    }
  }
}
