import type { Challenge, Proof } from '@tade/protocol/frames'
import { provedFor, provedOnServer, targetOf, verbFor } from '@tade/web'
import type { Desk } from './desk.ts'

// The person's passkey for one act on the server (design §8.4): the away
// view's `proof`, carried over `tade/1`.
//
// A verb that asks for the passkey on the very press (`Verb.proof`, `always`
// or `public`) runs only with an answer to a challenge set for **exactly that
// act**: this device, this verb on this target with these words, what its
// screen showed and its key (`@tade/web`'s `provedFor`, the away view's own
// rule). The challenge is the desk's (`Desk.challengeFor`), checked by the
// desk's own verifier against the owner's passkeys, taken once.
//
// **Every such verb asks here, `public` ones included.** A server is reached
// over its public name behind a tunnel (§10.6), and its listener cannot tell
// the tunnel from this machine, so it asks as the away view does on its public
// listener: always. A `fresh` one asks too (`provedOnServer`): a device's
// session is its key's, with no passkey use behind it to be minutes old.
//
// **A device that holds no passkey** — local Tade, a node: a device key,
// never a passkey — asks for the challenge, puts the page it names in front of
// the person (`/prove#c=<ceremony>`, the desk's), and sends the act with the
// ceremony alone. The act is held until the person presses their passkey on
// that page for what it shows — the verb, the target and the words the
// challenge was set for — or the challenge runs out. So local Tade's keys are
// still the server's verbs, and the press is still a person's, for that act.
//
// What that does not stop, said: an agent on the laptop can read local Tade's
// device key (`DEVICE_KEY_HERE`) and ask for a challenge, and so put a page in
// front of the person. What stands is the page saying exactly what the passkey
// is for, and the press being theirs; the act it asks for is the one shown.

/** How long a held act waits for its press, at most: the challenge's own life is shorter. */
const WAIT_MS = 5 * 60_000

/** What a device that sent no proof is told. */
export const NEEDS_THE_PASSKEY =
  'that one asks for your passkey on the very press: ask for its challenge (prove), then send it with the press'

interface Held {
  device: string
  user: string
  act: string
  /** What the page shows the person: the verb, its target, and what the press is for. */
  shown: { verb: string; target: string; payload: string; device: string }
  options: Record<string, unknown>
  until: number
  /** The first answer's verdict, once somebody — the device, or the page — gave one. */
  result: Promise<string | null> | null
  settled: Promise<string | null>
  settle: (why: string | null) => void
  timer: NodeJS.Timeout | null
}

export interface ProvingOptions {
  /** The desk, once it is up: whose passkeys an answer is checked against. */
  desk: () => Desk | null
  /** The server's owner: in personal mode, the one person with a passkey here. */
  owner: () => string
  clock?: () => number
  /** Told of each press, for the journal: never the words it was for. */
  noted?: (what: { proved: boolean; verb: string; device: string; why?: string }) => void
}

/** The ceremonies set for acts, each good once, for one act. */
export class Proving {
  private readonly opts: ProvingOptions
  private readonly clock: () => number
  private readonly held = new Map<string, Held>()

  constructor(opts: ProvingOptions) {
    this.opts = opts
    this.clock = opts.clock ?? Date.now
  }

  /** A ceremony for exactly this act, or why not. */
  challenge(
    asker: { user: string; device: string },
    name: string,
    body: unknown,
  ): Challenge | string {
    this.forgetSpent()
    const verb = verbFor(name)
    if (verb === null) return `there is no verb ${name}`
    if (!provedOnServer(verb)) return 'that one asks for no passkey: send it as it is'
    const read = verb.read(body)
    if (!read.ok) return 'malformed'
    if (asker.user !== this.opts.owner())
      return 'only the owner’s passkey proves an act on this server yet'
    const desk = this.opts.desk()
    if (desk === null) return 'the desk is not up yet, so no passkey can be asked for'
    const act = provedFor(asker.device, read.asked)
    const set = desk.challengeFor(act)
    if (set === null) return 'the owner has made no passkey yet: make one with the setup link first'
    let settle: (why: string | null) => void = () => {}
    const settled = new Promise<string | null>((resolve) => {
      settle = resolve
    })
    const until = this.clock() + WAIT_MS
    this.held.set(set.ceremony, {
      device: asker.device,
      user: asker.user,
      act,
      shown: {
        verb: read.asked.verb,
        target: targetOf(read.asked),
        payload: read.asked.payload,
        device: asker.device,
      },
      options: set.options,
      until,
      result: null,
      settled,
      settle,
      timer: null,
    })
    return {
      ceremony: set.ceremony,
      options: set.options,
      at: `${desk.origin}/prove#c=${set.ceremony}`,
      until: new Date(until).toISOString(),
    }
  }

  /**
   * Whether `proof` is the person's press for exactly this act: null where it
   * is, or why not. With an answer it is checked now; without one, the act
   * waits for the press on the page, or for the challenge to run out.
   */
  async prove(
    asker: { user: string; device: string },
    act: string,
    proof: Proof | undefined,
  ): Promise<string | null> {
    if (proof === undefined) return NEEDS_THE_PASSKEY
    const held = this.held.get(proof.ceremony)
    if (!held || this.clock() >= held.until)
      return 'no challenge was set for that press, or it ran out: ask for another'
    // Not taken: somebody else's device naming it must not spend the owner's press.
    if (held.device !== asker.device) return 'that challenge was set for another device'
    if (held.act !== act) {
      this.spend(proof.ceremony, held, 'that challenge was set for another act')
      return 'that challenge was set for another act'
    }
    if (proof.assertion !== undefined) this.answer(held, proof.ceremony, proof.assertion)
    else if (held.result === null && held.timer === null) {
      held.timer = setTimeout(
        () => this.spend(proof.ceremony, held, 'nobody pressed the passkey for that in time'),
        Math.max(0, held.until - this.clock()),
      )
      held.timer.unref()
    }
    const why = await held.settled
    this.forget(proof.ceremony, held)
    return why
  }

  /** What the page shows the person before they press, by the ceremony its link carries; null where it is gone. */
  look(
    ceremony: unknown,
  ): (Held['shown'] & { options: Record<string, unknown>; until: string }) | null {
    const held = typeof ceremony === 'string' ? this.held.get(ceremony) : undefined
    if (!held || held.result !== null || this.clock() >= held.until) return null
    return { ...held.shown, options: held.options, until: new Date(held.until).toISOString() }
  }

  /**
   * The person's press on the page, for the act waiting on it: null where it
   * held, or why not. One press a ceremony; a second is refused.
   */
  async pressed(ceremony: unknown, assertion: unknown): Promise<string | null> {
    const held = typeof ceremony === 'string' ? this.held.get(ceremony) : undefined
    if (!held || this.clock() >= held.until) return 'no such challenge is waiting'
    if (held.result !== null) return 'that challenge was answered already'
    return this.answer(held, ceremony as string, assertion)
  }

  /** The first answer to a ceremony, checked once by the desk; every later one hears its verdict. */
  private answer(held: Held, ceremony: string, assertion: unknown): Promise<string | null> {
    if (held.result === null) {
      const desk = this.opts.desk()
      held.result = (
        desk ? desk.proveFor(ceremony, assertion, held.act) : Promise.resolve('the desk is not up')
      ).catch((cause: unknown) => (cause instanceof Error ? cause.message : String(cause)))
      void held.result.then((why) => {
        this.opts.noted?.({
          proved: why === null,
          verb: held.shown.verb,
          device: held.device,
          ...(why === null ? {} : { why }),
        })
        held.settle(why)
      })
    }
    return held.result
  }

  private spend(ceremony: string, held: Held, why: string): void {
    held.settle(why)
    this.forget(ceremony, held)
  }

  private forget(ceremony: string, held: Held): void {
    if (held.timer) clearTimeout(held.timer)
    if (this.held.get(ceremony) === held) this.held.delete(ceremony)
  }

  /** Ceremonies nobody came back for, past their time. */
  private forgetSpent(): void {
    const now = this.clock()
    for (const [ceremony, held] of this.held)
      if (now >= held.until && held.timer === null) this.spend(ceremony, held, 'it ran out')
  }
}
