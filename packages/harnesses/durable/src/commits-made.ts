import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { open, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { carriesTrailer, readAttribution, recordAttribution, runProgram } from '@tade/core'
import { linesFrom } from '@tade/core/file-lines'

// Which commits a durable agent's commands made, written down as its task's
// where nothing in them may say so (`noAttributionFor`, `attribution.ts`).
//
// **Git says it, and only about this agent.** Its commands run with
// `GIT_TRACE_REFS` naming a file of its own, so every git they start appends
// each ref it moves, from what to what and why, in the reflog's words. In a
// checkout several agents share, the reflog alone cannot say which of them
// committed: this can, because nobody else's git writes to this file. And the
// agent host reads it, so it holds with no window open.
//
// **A replayed commit stays whose it was.** A cherry-pick or a rebase copies a
// trailer into the new commit; here the new one is recorded as the task the
// commit it was made from is recorded as, and as nobody's where that is
// nobody's. What no line explains (plumbing, a git too old for this trace) is
// nobody's too.

/** Read on while a command runs, so a commit is known before the command that made it ends. */
const LOOK_MS = 1_000
/** Past this the trace is started over, once nothing is running that may be writing to it. */
const TRACE_MOST = 4 * 1024 * 1024
const GIT_MS = 15_000

/** One commit git said it made, and the commit it replays where it is a replay. */
export interface Made {
  sha: string
  how: 'commit' | 'merge' | 'replay'
  from: string | null
}

const MOVED = /\b([A-Z_]*HEAD) ([0-9a-f]{40,64}) -> ([0-9a-f]{40,64}) \([^)]*\) "(.*)$/
const READ = /read_raw_ref: (?:CHERRY_PICK|REBASE)_HEAD: ([0-9a-f]{40,64}) /
const ZERO = /^0+$/
const REPLAYS =
  /^cherry-pick\b|^commit \(cherry-pick\)|\((?:pick|reword|edit|squash|fixup|continue)\): /

/** Reads a ref trace a line at a time. Keeps which commit is being replayed between lines. */
export class TraceReader {
  private replaying: string | null = null

  line(text: string): Made | null {
    const read = READ.exec(text)
    if (read?.[1]) {
      if (!ZERO.test(read[1])) this.replaying = read[1]
      return null
    }
    const moved = MOVED.exec(text)
    if (!moved) return null
    const [, ref = '', old = '', sha = '', why = ''] = moved
    if (ref === 'CHERRY_PICK_HEAD' || ref === 'REBASE_HEAD') {
      if (!ZERO.test(sha)) this.replaying = sha
      return null
    }
    if (ref !== 'HEAD' || sha === old || ZERO.test(sha)) return null
    if (REPLAYS.test(why)) {
      const from = this.replaying
      this.replaying = null
      return { sha, how: 'replay', from }
    }
    if (/^commit \(amend\)/.test(why)) return { sha, how: 'commit', from: old }
    if (/^(?:commit|revert)\b/.test(why)) return { sha, how: 'commit', from: null }
    if (/: Merge made by /.test(why)) return { sha, how: 'merge', from: null }
    return null
  }
}

export interface CommitsMadeOptions {
  /** Tade's home, where the record is. */
  home: string
  task: string
  /** The folder the agent works in: only commits its repository has are recorded. */
  cwd: string
  /** Where the trace goes: a folder that outlives every command. */
  dir: string
  /** Told once of each commit made with one of Tade's own trailers in it. */
  onTrailer: (shas: readonly string[]) => void
  onTrouble: (err: Error) => void
}

/**
 * Where a task's commands trace their refs. The task's own, and the same after a restart: a command
 * the last host let go of still writes to it, and reading it again from the start writes nothing
 * down twice. In Tade's home, so an agent kept from that has this one file open (`folder-block.ts`).
 */
export function traceOf(dir: string, task: string): string {
  const name = createHash('sha256').update(task).digest('hex').slice(0, 16)
  return join(dir, `refs-${name}.trace`)
}

export class CommitsMade {
  private readonly opts: CommitsMadeOptions
  private readonly path: string
  private reader = new TraceReader()
  private offset = 0
  private running = 0
  private looking: Promise<void> = Promise.resolve()
  /** Commits made with a trailer that no command's result has said yet. */
  private readonly carrying: string[] = []

  constructor(opts: CommitsMadeOptions) {
    this.opts = opts
    mkdirSync(opts.dir, { recursive: true, mode: 0o700 })
    this.path = traceOf(opts.dir, opts.task)
  }

  /** What a command is started with, over its own environment. */
  get env(): Record<string, string> {
    return { GIT_TRACE_REFS: this.path }
  }

  /**
   * Run a command, reading on while it runs and once more when it ends, however
   * it ends. `said` is told of the commits it made that carry a trailer.
   */
  async during<T>(command: () => Promise<T>, said: (shas: readonly string[]) => void): Promise<T> {
    this.running += 1
    const timer = setInterval(() => void this.look(), LOOK_MS)
    timer.unref()
    try {
      return await command()
    } finally {
      clearInterval(timer)
      await this.look()
      this.running -= 1
      const carrying = this.carrying.splice(0)
      if (carrying.length > 0) said(carrying)
      if (this.running === 0 && this.offset > TRACE_MOST) {
        await rm(this.path, { force: true })
        this.offset = 0
      }
    }
  }

  /** The agent is closed. Its trace goes too, unless its commands were left running. */
  async close(lettingGo: boolean): Promise<void> {
    await this.look()
    if (!lettingGo) await rm(this.path, { force: true })
  }

  /** Read on, and write down what is new. One at a time; trouble is said and never a command's. */
  look(): Promise<void> {
    this.looking = this.looking.then(() => this.read().catch(this.opts.onTrouble))
    return this.looking
  }

  private async read(): Promise<void> {
    if (!existsSync(this.path)) return
    const made: Made[] = []
    const handle = await open(this.path, 'r')
    try {
      const { size } = await handle.stat()
      if (size < this.offset) this.offset = 0
      if (size === this.offset) return
      this.offset = await linesFrom(handle, this.offset, size, (text) => {
        const one = this.reader.line(text)
        if (one) made.push(one)
      })
    } finally {
      await handle.close()
    }
    if (made.length === 0) return
    // A suite's own throwaway repositories are traced too: only what this repository has counts.
    const words = await this.wordsOf(made.map((one) => one.sha))
    const mine = made.filter((one) => words.has(one.sha))
    if (mine.length === 0) return
    const { commits: known } = await readAttribution(this.opts.home)
    const whose = new Map(known)
    const lines: { kind: 'commit'; sha: string; task: string }[] = []
    for (const one of mine) {
      // Made from another commit, an amend included, it is whose that one was, or nobody's.
      const task =
        one.how === 'replay' || one.from !== null ? one.from && whose.get(one.from) : this.opts.task
      if (!task) continue
      whose.set(one.sha, task)
      lines.push({ kind: 'commit', sha: one.sha, task })
    }
    await recordAttribution(this.opts.home, lines)
    const carrying = [
      ...new Set(
        mine
          .filter(
            (one) =>
              one.how === 'commit' &&
              !known.has(one.sha) &&
              carriesTrailer(words.get(one.sha) ?? ''),
          )
          .map((one) => one.sha),
      ),
    ]
    if (carrying.length === 0) return
    this.carrying.push(...carrying)
    this.opts.onTrailer(carrying)
  }

  /** The message of each of these commits this repository has. */
  private async wordsOf(shas: readonly string[]): Promise<Map<string, string>> {
    const wanted = new Set(shas)
    const out = new Map<string, string>()
    const ran = await runProgram(
      'git',
      [
        ...['-C', this.opts.cwd, 'log', '--no-walk=unsorted', '--ignore-missing'],
        ...['--format=%H%x00%B%x01', '--stdin'],
      ],
      { timeoutMs: GIT_MS, input: `${[...wanted].join('\n')}\n` },
    )
    if (ran.code !== 0) throw new Error(`git could not read the commits made: ${ran.stderr.trim()}`)
    for (const one of ran.stdout.split('\u0001')) {
      const [sha = '', words = ''] = one.trimStart().split('\0')
      // Asked only about commits it lacks, git answers about HEAD instead.
      if (wanted.has(sha)) out.set(sha, words)
    }
    return out
  }
}

/** What the agent reads in its command's result where a commit it made carries one. */
export function trailerSaid(shas: readonly string[]): string {
  const which = shas.map((sha) => sha.slice(0, 9)).join(', ')
  return `${shas.length === 1 ? 'Commit' : 'Commits'} ${which} ${shas.length === 1 ? 'carries' : 'carry'} a line saying a tool made it — a \`Tade-\` trailer, an AI as co-author, a “Generated with” line — and this project keeps Tade’s name out of its commits, and any AI’s or agent’s. If you have not pushed ${shas.length === 1 ? 'it' : 'them'}, reword ${shas.length === 1 ? 'it' : 'them'} without that line; if you have, say so and leave ${shas.length === 1 ? 'it' : 'them'}.`
}
