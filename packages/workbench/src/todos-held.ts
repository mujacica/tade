import type { TadeEvent } from '@tade/core/events'
import { TODO_READS, type Todo } from '@tade/core/todos'
import type { TodosAway, TodosJob } from './journal-away.ts'

// The to-dos last folded, until a line they are folded from is written: the
// side, the rail, the panel, a page and a device each ask every few seconds,
// and each ask read every line of them again. Handed to several, so what comes
// back is only ever read.

const READS: ReadonlySet<string> = new Set(TODO_READS)

export class TodosHeld {
  private readonly fold: (job: TodosJob) => Promise<TodosAway>
  /** By which gates they were folded past: the window's, and nobody's. */
  private readonly kept = new Map<string, { said: Promise<TodosAway>; until: number | null }>()

  constructor(fold: (job: TodosJob) => Promise<TodosAway>) {
    this.fold = fold
  }

  /** A line written: what was folded before one of theirs is not the answer after it. */
  heard(event: Pick<TadeEvent, 'type'>): void {
    if (READS.has(event.type)) this.kept.clear()
  }

  async read(gated: TodosJob['gated'], now: number): Promise<readonly Todo[]> {
    const key = JSON.stringify(gated)
    const was = this.kept.get(key)
    // A gate's hold that has lapsed since lets go of a finish with no line to say so.
    if (was && (was.until === null || now < was.until)) return (await was.said).items
    const one = { said: this.fold({ gated, now }), until: null as number | null }
    this.kept.set(key, one)
    try {
      const said = await one.said
      one.until = said.until
      return said.items
    } catch (err) {
      if (this.kept.get(key) === one) this.kept.delete(key)
      throw err
    }
  }
}
