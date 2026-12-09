import type { EventInput } from '@tade/core/event-input'
import type { TadeEvent } from '@tade/core/events'
import type { Proof, Outcome as WireOutcome } from '@tade/protocol/frames'
import { NO_PROOFS } from '@tade/protocol/serve'
import {
  boundTo,
  type From,
  noFacts,
  type Outcome,
  type ParkCall,
  provedFor,
  Receipts,
  taskRev,
  verbFor,
  type WebActing,
} from '@tade/web'
import { NoTaskFile, ParkMovedOn, readTaskFile, setParked } from '@tade/workbench/tasks'

// Acts on the server (design §8.4): `act(verb, target, was, key)` is the away
// view's own vocabulary, read by its own closed table (`@tade/web`'s
// `verbFor`), bound to the device (`boundTo`) and kept once per key in its
// own receipts (`Receipts`, `web-acts.jsonl` in the server's home) — the
// pairing spike ran exactly this path unchanged (§2.3 #2).
//
// **Every verb is the user's own Tade's, while it holds the server**
// (`hold`, `@tade/cli`'s `server-tade.ts`): the away view's acting half over
// its agents, queue and checks, behind the receipts and the passkey here. With
// none holding it, what the server holds itself is what it does: it keeps task
// files, so `park` is real, refused by `was` when the task moved on since the
// screen showed it, and every other verb answers in a sentence rather than
// pretending.
// A verb that wants the passkey for the very press (`proof`) runs only with
// the person's press for exactly that act (`proving.ts`), asked after
// everything else that would refuse it and before the receipt, as the away
// view asks it (`carryOut`).

/** What a verb answers while no Tade of the asker's holds the server: only `park` is the server's own. */
export const NOT_ON_THE_SERVER_YET =
  'the server cannot do that yet: your Tade on it is not running, and until it is only park is done here'

/** A task's revision on the server: the away view's own rule, over what the server holds of it. */
export async function serverTaskRev(home: string, task: string): Promise<string | null> {
  const file = await readTaskFile(home, task)
  if (!file) return null
  return taskRev({ ...noFacts(), parked: file.parked === true })
}

class ServerActing {
  private readonly home: string
  private readonly append: (input: EventInput) => Promise<TadeEvent>
  private readonly user: string

  constructor(home: string, append: (input: EventInput) => Promise<TadeEvent>, user: string) {
    this.home = home
    this.append = append
    this.user = user
  }

  unlocked(): boolean {
    return true
  }

  async park(call: ParkCall, from: From): Promise<Outcome> {
    const rev = await serverTaskRev(this.home, call.task)
    if (rev === null)
      return { did: false, rev: 'gone', said: 'there is no such task on the server' }
    if (rev !== call.was)
      return { did: false, rev, said: 'the task moved on since your screen showed it' }
    try {
      const done = await setParked(this.home, call.task, call.parked, !call.parked)
      const after = taskRev({ ...noFacts(), parked: done.parked })
      await this.append({
        type: 'web_did',
        actor: this.user,
        for: this.user,
        task: call.task,
        detail: {
          verb: 'park',
          by: from.how === 'remote' ? `device ${from.device}` : 'you',
          parked: done.parked,
          rev: after,
          state: 'did',
        },
      })
      return { did: true, rev: after, said: call.parked ? 'parked' : 'picked back up' }
    } catch (cause) {
      if (cause instanceof ParkMovedOn)
        return {
          did: false,
          rev: taskRev({ ...noFacts(), parked: cause.parked }),
          said: cause.message,
        }
      if (cause instanceof NoTaskFile) return { did: false, rev: 'gone', said: cause.message }
      throw cause
    }
  }
}

/** Every verb the table has, each refused in words but `park`. */
function actingFor(acting: ServerActing): WebActing {
  return new Proxy(acting as unknown as WebActing, {
    get(target, name, receiver) {
      const own = Reflect.get(target, name, receiver)
      if (own !== undefined) return typeof own === 'function' ? own.bind(target) : own
      return async (): Promise<Outcome> => ({ did: false, rev: '', said: NOT_ON_THE_SERVER_YET })
    },
  })
}

/** The person's passkey for exactly this act (`Proving.prove`): null where it holds, or why not. */
export type Prove = (
  asker: { user: string; device: string },
  act: string,
  proof: Proof | undefined,
) => Promise<string | null>

export interface Acted {
  outcome: WireOutcome | null
  again: boolean
  refused: string | null
}

/** The acts of one server: read, bound, kept once per key, and run. */
export class ServerActs {
  private readonly home: string
  private readonly append: (input: EventInput) => Promise<TadeEvent>
  private readonly receipts: Receipts
  private readonly clock: () => number

  private constructor(
    home: string,
    append: (input: EventInput) => Promise<TadeEvent>,
    receipts: Receipts,
    clock: () => number,
  ) {
    this.home = home
    this.append = append
    this.receipts = receipts
    this.clock = clock
  }

  static async open(opts: {
    home: string
    epoch: string
    append: (input: EventInput) => Promise<TadeEvent>
    tell: (said: string) => void
    clock?: () => number
    prove?: Prove
  }): Promise<ServerActs> {
    const receipts = new Receipts({ home: opts.home, epoch: opts.epoch, tell: opts.tell })
    await receipts.open()
    const acts = new ServerActs(opts.home, opts.append, receipts, opts.clock ?? Date.now)
    if (opts.prove) acts.prove = opts.prove
    return acts
  }

  private prove: Prove | null = null

  /** Each user's own Tade's verbs, while it holds the server (`hold`). */
  private readonly held = new Map<string, WebActing>()

  /**
   * A user's Tade is up: their acts are its verbs from now on, until the way
   * back is called (it closed). Design §4.5: buttons and keys are verbs, not
   * messages, and never reach the orchestrator.
   */
  hold(user: string, acting: WebActing): () => void {
    this.held.set(user, acting)
    return () => {
      if (this.held.get(user) === acting) this.held.delete(user)
    }
  }

  async act(
    asker: { user: string; device: string },
    name: string,
    body: unknown,
    proof?: Proof,
  ): Promise<Acted> {
    const verb = verbFor(name)
    if (verb === null) return { outcome: null, again: false, refused: `there is no verb ${name}` }
    const read = verb.read(body)
    if (!read.ok) return { outcome: null, again: false, refused: 'malformed' }
    const asked = read.asked
    if (verb.proof !== undefined) {
      const refused =
        this.prove === null
          ? NO_PROOFS
          : await this.prove(asker, provedFor(asker.device, asked), proof)
      if (refused !== null) return { outcome: null, again: false, refused }
    }
    const bound = boundTo(asker.device, asked)
    const claimed = await this.receipts.claim({
      key: asked.key,
      bound,
      device: asker.device,
      verb: asked.verb,
      task: asked.task,
      now: this.clock(),
    })
    if (claimed.kind === 'again') return { outcome: claimed.outcome, again: true, refused: null }
    if (claimed.kind === 'running')
      return { outcome: await claimed.outcome, again: true, refused: null }
    if (claimed.kind === 'reused')
      return { outcome: null, again: false, refused: 'that key was used for a different act' }
    if (claimed.kind === 'unsure')
      return {
        outcome: null,
        again: false,
        refused:
          'that act began before the server stopped, and nothing says how it ended; look before asking again',
      }
    // The user's own Tade, where one holds the server: every verb, run by the
    // window's own acting half over its agents, queue and checks. Until one
    // does, what the server itself holds (`park`), and the rest said in words.
    const acting =
      this.held.get(asker.user) ?? actingFor(new ServerActing(this.home, this.append, asker.user))
    const outcome = await this.receipts.while(asked.key, () =>
      asked.run(acting, { how: 'remote', device: asker.device }),
    )
    await this.receipts.came(asked.key, bound, outcome, this.clock())
    return { outcome, again: false, refused: null }
  }
}
