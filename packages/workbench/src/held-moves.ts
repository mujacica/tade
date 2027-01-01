import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { type HeadMove, movesAsOne, taskDir } from '@tade/core'
import { rename } from '@tade/core/rename'
import { z } from 'zod'
import { aloneOn } from './task-file-write.ts'

// That a task's checkout moved while its agent was not at work, kept until the
// agent is next told something.
//
// A push used to be steered into every agent in the checkout. One that was
// idle, or had finished, was woken by it: a whole turn, some 200,000 tokens
// read, to say it had nothing to do — a dozen of them after every push, each
// then put to the orchestrator as having ended its turn unfinished.
//
// **Never dropped, and sent once.** What is held is taken by whoever sends it,
// in memory and at once, so two sends never both carry it. The file goes only
// when it was sent; one that could not be is held again, joined to whatever
// moved meanwhile. A Tade that died in between says it twice rather than never.
//
// In the task's own folder, so it outlives Tade closing and goes with the task.

const Held = z.object({
  branch: z.string(),
  was: z.string(),
  now: z.string(),
  files: z.array(z.string()),
})

export function heldMovePath(home: string, task: string): string {
  return join(taskDir(home, task), 'moved.json')
}

/** A send failure and the failure to hold its move again, in the order they happened. */
export function heldMoveError(caught: unknown, also: unknown): AggregateError {
  return new AggregateError(
    [caught, also],
    `${String(caught)}; and the checkout move could not be held again: ${String(also)}`,
  )
}

export class HeldMoves {
  private readonly home: string
  /** By task, as read once from its file; null for nothing held. */
  private readonly held = new Map<string, HeadMove | null>()

  constructor(home: string) {
    this.home = home
  }

  /** Hold a move for a task, as one with what is held already. `save` writes it down. */
  async add(task: string, move: HeadMove): Promise<void> {
    await this.load(task)
    const before = this.held.get(task)
    this.held.set(task, before ? movesAsOne(before, move) : move)
  }

  /** What is held, now the caller's to send: then `save`, or `giveBack` where it could not be. */
  async take(task: string): Promise<HeadMove | null> {
    await this.load(task)
    const move = this.held.get(task) ?? null
    this.held.set(task, null)
    return move
  }

  /** What was taken and not sent, held again before whatever moved since. */
  async giveBack(task: string, move: HeadMove): Promise<void> {
    const since = this.held.get(task)
    this.held.set(task, since ? movesAsOne(move, since) : move)
    await this.save(task)
  }

  /** The file as what is held now. A task whose folder is gone keeps nothing. */
  async save(task: string): Promise<void> {
    const path = heldMovePath(this.home, task)
    await aloneOn(path, async () => {
      const move = this.held.get(task)
      if (!move) return rm(path, { force: true })
      const aside = `${path}.tmp`
      try {
        await writeFile(aside, `${JSON.stringify(move)}\n`)
        await rename(aside, path)
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
        this.held.set(task, null)
      }
    })
  }

  private async load(task: string): Promise<void> {
    if (this.held.has(task)) return
    const move = await readHeld(heldMovePath(this.home, task))
    // Another caller may have read it, and held more, while this one read.
    if (!this.held.has(task)) this.held.set(task, move)
  }
}

/** A file that is not there, or not a held move, holds nothing. */
async function readHeld(path: string): Promise<HeadMove | null> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
  try {
    return Held.parse(JSON.parse(text))
  } catch (err) {
    // Not one this Tade wrote: nothing in it can be said, and the next move writes over it.
    if (err instanceof SyntaxError || err instanceof z.ZodError) return null
    throw err
  }
}
