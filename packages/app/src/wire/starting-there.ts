import type { StartSaid } from '@tade/web'
import type { Machines } from '../machines.ts'
import {
  ANSWERED_MS,
  type Came,
  ENDED_MOST,
  ENDED_MS,
  notSeen,
  rowOf,
  type StartAsked,
  type StartEnded,
  stillAsked,
  withStarting,
} from '../starting.ts'

// What this window asked another machine to start, held until that machine
// says how it stands (`starting.ts`).

/** One start under way: how it went, told by whoever asked. */
export interface Asking {
  /** That machine said yes: its row says the rest. */
  yes(): void
  /**
   * It said no, or is not known to have heard: what is drawn is what that
   * machine last said. `came` is what came of it, for a page that drew a row
   * of work that machine has said nothing of.
   */
  no(came?: Came): void
}

export class StartingThere {
  private asked: StartAsked[] = []
  private ended: StartEnded[] = []
  /** Moves whenever what is asked does, so what was folded with it is folded again. */
  private revision = 0
  private folded: { of: Machines; revision: number; machines: Machines } | null = null
  private readonly deps: { now: () => number; draw: () => void }

  constructor(deps: { now: () => number; draw: () => void }) {
    this.deps = deps
  }

  /** A start asked of a machine, drawn from now. Asked again, it is the later asking's. */
  begin(machine: string, task: string, word: string, machines: Machines): Asking {
    const row = rowOf({ machine, task }, machines)
    const one: StartAsked = {
      machine,
      task,
      word,
      was: row === null ? null : { mark: row.mark, lane: row.lane },
      answered: null,
    }
    this.ended = this.ended.filter((each) => !same(each, one))
    this.keep([...this.asked.filter((each) => !same(each, one)), one])
    return {
      yes: () => {
        one.answered = this.deps.now()
        // With nothing else moving, the frame after it ran out is asked for here.
        setTimeout(() => this.deps.draw(), ANSWERED_MS).unref?.()
      },
      no: (came) => {
        if (!this.asked.includes(one)) return
        if (came !== undefined) this.end(one, came)
        this.keep(this.asked.filter((each) => each !== one))
      },
    }
  }

  /** The machines as they said they stand, with what was asked of them said; what they have answered, let go. */
  over(machines: Machines): Machines {
    if (this.asked.length === 0) return machines
    const now = this.deps.now()
    const left = this.asked.filter((one) => stillAsked(one, machines, now))
    if (left.length !== this.asked.length) {
      for (const one of this.asked) {
        if (left.includes(one) || rowOf(one, machines) !== null) continue
        this.end(one, notSeen(one.machine))
      }
      this.asked = left
      this.revision++
    }
    // Asked many times a frame: the same rows for the same two, until either moves.
    if (this.folded?.of !== machines || this.folded.revision !== this.revision) {
      this.folded = {
        of: machines,
        revision: this.revision,
        machines: withStarting(machines, this.asked),
      }
    }
    return this.folded.machines
  }

  /**
   * What is said of the starts asked of one machine, by task id: a word while
   * it is asked, what came of it where that left no row, or undefined for nothing.
   */
  on(machine: string, machines: Machines): Record<string, StartSaid> | undefined {
    this.over(machines)
    const now = this.deps.now()
    this.ended = this.ended.filter(
      (one) => now - one.at < ENDED_MS && rowOf(one, machines) === null,
    )
    const said: Record<string, StartSaid> = {}
    for (const one of this.ended) if (one.machine === machine) said[one.task] = one.came
    for (const one of this.asked)
      if (one.machine === machine) said[one.task] = { said: one.word, how: 'asked' }
    return Object.keys(said).length === 0 ? undefined : said
  }

  /** A start that left no row: said in its place, where its machine has said nothing of that work. */
  private end(one: StartAsked, came: Came): void {
    if (one.was !== null) return
    const ended = { machine: one.machine, task: one.task, came, at: this.deps.now() }
    this.ended = [...this.ended, ended].slice(-ENDED_MOST)
  }

  private keep(asked: StartAsked[]): void {
    this.asked = asked
    this.revision++
    this.deps.draw()
  }
}

function same(a: Omit<StartEnded, 'came' | 'at'>, b: StartAsked): boolean {
  return a.machine === b.machine && a.task === b.task
}
