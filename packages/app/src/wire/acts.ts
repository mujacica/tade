import { randomBytes } from 'node:crypto'
import {
  type Arm,
  LINES_LOOKED_BACK,
  machineLabel,
  OutOfReach,
  type ProjectsOn,
  printable,
  REMOTE_ACT_REACH,
  type RemoteGrant,
  remoteNamedBy,
  startsWork,
} from '@tade/core'
import { type Answer, LinkError, RELINK_MS, type Remote, type RemoteLink } from '@tade/remotes-core'
import { type ActBody, type ActState, readOutboxAnswer } from '@tade/web'
import { nameTaken, notKnown, notStarted, startIn } from '../starting.ts'
import { type ActReceipts, boundOf, stable } from './act-receipts.ts'
import { actingFor } from './acting.ts'
import { clockOf, saidLately, type Wiring, why } from './context.ts'
import { seenName } from './machines-seen.ts'
import type { Asking } from './starting-there.ts'

// One orchestrator on every machine, acting on any of them: an act aimed at
// another machine runs **through that machine's own gate**, never this one's.
//
// The orchestrator's tools take a machine (`tade_remote_act`, the tools
// extension): the call is the same tool call it would make here, forwarded as
// the method and its parameters (`remote/act`) and run there by its own
// `ToolHost` under an owner's arm — so what the setting reach, the queue's
// rules and every refusal say there is what decides, as if its own
// orchestrator had made the call.
//
// **One act is one key, and a key is safe to ask with again.** Over a link that
// dropped, a Tade that was busy, or one that restarted, the same key is sent
// again until there is an answer or the act's time is up (`ACT_WAITS_MS`), and
// the far side answers what really happened: what came of it, that it is still
// going, or — where it closed half way — that it cannot tell. Done once, kept
// on disk there (`act-receipts.ts`). An act nobody got an answer to keeps its
// key here (`unresolved`), so the same thing asked for again — by a model that
// knows nothing of keys — is that act asked again and never a second one.
//
// **"Nothing was done" is said only where nothing can have been**: no
// connection was made, the machine never took it, or it answered no. Anything
// else is *may have been done*, said as that.
//
// **Two ways there**, because only one machine of a pair can dial:
// - a machine this window links to is asked at once (`/api/acts`), over the
//   owner link it holds;
// - a machine that links *here* — the Mac, seen from the hub — cannot be
//   called: the act waits in this machine's outbox, which that machine's
//   window asks for on its beat (`/api/acts/outbox`), runs through its own
//   gate, and answers in its next ask. The hub holds no credential for it.
//
// **Whose words count there.** A setting in the `asked` tier needs the
// person's own line naming it (`namedBy`), and the person typed theirs on
// *this* machine. So the act carries this machine's `said` lines — the
// person's own, read out of the journal here, never anything the model wrote
// — and the far side reads them beside its own (`quotedWords`), only for an
// act that came over an owner's link, and writes `by: orchestrator via
// <machine>` on what it changes. Words an agent wrote never become a `said`
// line anywhere, so they never travel as one.
//
// **What comes back through an outbox is not an owner's.** The machine that
// dials holds the SSH key to the hub; the hub holds nothing for it, and every
// agent on the hub runs as the same user as its Tade — so anything that
// controls the hub (an agent that read a hostile ticket included) can answer
// the outbox ask with any act and any "person's words" it likes. So an act
// taken from an outbox is read by the same schema as one sent to this
// machine's door (`readOutboxAnswer`), and the lines it quotes are not read.
// What it may do is `machine.hub_may`: `everything` unless a person here chose
// otherwise — an owner's arm, because the person's phone talks to the hub and
// a hub that can only tidy cannot start what they ask of it, and Settings says
// what that costs. Under `tidy`, a narrowed arm with the tidy tier only
// (`outboxArm`, judged by `allowMethod`): a terminal, an agent started, an
// approval answered or a setting changed here needs the person here, or their
// own device paired here.
//
// **Starting work, on the person's own press.** An act the person pressed on
// the hub's page, or asked for in words at its keyboard or on a device paired
// to it, carries who (`Act.person`), and an outbox act that does is given the
// start tier beside tidy (`outboxArm`): queued work already queued here started
// now, and an agent brought back to a task here with nothing said to it
// (`startsWork`). That word is the hub's, and whatever controls the hub could
// write it — which is why the tier is bounded to work this machine already
// holds: no words of the hub's reach an agent, no model or limit is chosen,
// parked work is not picked up (the queue's door, `tool-host.ts`), and nothing
// else a narrowed arm is refused opens. The hub's own initiative — a schedule,
// its orchestrator acting on work it owns unasked — carries no person and
// stays tidy.
//
// **A machine that is down is said, with since when** (`machine_seen`), and
// the act refused rather than queued for a machine that may never come back.

/**
 * How long an act may take to be answered, end to end: every try, a link
 * coming back, a Tade too busy to answer. The orchestrator's turn is open the
 * whole time, so past it what is known is said rather than waited on.
 */
export const ACT_WAITS_MS = 60_000

/** How long an act waits for a machine that links here to take it from the outbox, and answer. */
export const OUTBOX_WAITS_MS = ACT_WAITS_MS

/** How long one try may take: the far side answers what it knows well inside it. */
const TRY_MS = 20_000
/** How long between two tries of one act. */
const AGAIN_MS = 500

/** How long an act here is waited for before it is answered as still going. */
export const STILL_GOING_MS = 8_000
/** The same for one taken from a hub's outbox, where the next waits behind it. */
const OUTBOX_STILL_MS = 3_000

/** How often an act has the tasks here looked at again. */
const LOOK_EVERY_MS = 1_000

/** How long an act whose answer never came keeps its key, for asking again: well under what is kept there. */
const UNRESOLVED_KEPT_MS = 60 * 60_000

/**
 * Methods that only read, which are run again rather than remembered: a
 * status is of the moment it is asked, and keeping every one of them on disk
 * would be keeping the same tree over and over. A read not named here is
 * remembered, which is harmless.
 */
const READS: ReadonlySet<string> = new Set([
  'status/read',
  'queue/list',
  'documents/list',
  'worker/list',
  'worker/pending',
  'events/read',
  'config/settings',
  'watch/list',
  'intake/list',
  'chat/list',
])

/** The most of one act's request, under the 64 KB a body may be. */
const ACT_MOST = 60_000
/** The most of one line of the person's that travels, and of all of them. */
const LINE_MOST = 4_000
const LINES_MOST = 24_000

/** How much of one answer goes back through an outbox ask, which is one request of 64 KB at most. */
const ANSWER_MOST = 8_000
/** How many answers one outbox ask hands in. */
const ANSWERS_AT_ONCE = 6
/**
 * How many acts one beat takes from a hub's outbox: what one ask hands back in.
 * The rest wait there, unanswered, for the next beat.
 */
const ACTS_AT_ONCE = ANSWERS_AT_ONCE

/** How long an answered act is kept by its key, so one asked again is answered and not done again. */
const ANSWERS_KEPT_MS = 30 * 60_000

/**
 * What an act taken from a hub's outbox may reach here (ONE-AWAY-VIEW Q3b):
 * the tidy tier no device has — stop an agent, close one that is not running
 * and whose work is kept, park a task or take it back up, pause or resume
 * queued work and a schedule — in every project, judged method by method
 * (`REMOTE_METHODS`). Each of those only ever makes less happen here, because
 * whatever controls the hub writes what is in its outbox, and it must never be
 * able to make this machine run code (F1).
 *
 * So **not `steer`**: a steer is typed into an agent running here as a user
 * turn, and that agent has a shell, and a note is told to every agent here as
 * the person's own words (security audit S2, 26 Nov). The phone on the hub's
 * page keeps stop and park on this machine's agents; what it would say to one
 * it says at this machine's own door, or to Tade here. Not `answer` either,
 * because approving a command an agent here is waiting on is running it; and
 * nothing that starts an agent, opens a terminal or changes a setting.
 */
export const OUTBOX_GRANTS: readonly RemoteGrant[] = ['tidy']

/** The arm an act from `from`'s outbox runs under here. */
export function outboxArm(from: string, may: 'tidy' | 'everything' = 'tidy', person?: string): Arm {
  // The hub's orchestrator is this machine's too, and may do here what one of
  // its own could unless a person here chose tidy (`machine.hub_may`). Its words
  // are still not the person's here, so it names no setting.
  if (may === 'everything') return { how: 'owner', device: `machine ${from}` }
  const grants = person === undefined ? OUTBOX_GRANTS : PRESSED_GRANTS
  return { how: 'remote', device: `machine ${from}`, projects: null, may: [...grants] }
}

/**
 * Why an act from a hub's outbox was refused by the gate here, said to the
 * hub's orchestrator: what this machine lets it do, and the setting a person
 * here would change for more — never "this device", which it is not, and
 * never a way around it.
 */
export function tidyOnly(method: string, from: string): string {
  const here = machineLabel()
  return `\`${method}\` is more than ${from}'s orchestrator may do on ${here}: machine.hub_may is tidy there, which stops, parks and pauses work, and starts what is already queued when the person asks for it. Nothing was done. For ${from}'s orchestrator to do on ${here} whatever one there could, a person at ${here} sets machine.hub_may to everything — which lets whatever gets hold of ${from} run commands on ${here}; otherwise it is asked at ${here} itself. Say that to the person rather than trying another way.`
}

/** What an outbox act the person pressed or typed there may reach here: tidy, and starting what is here. */
export const PRESSED_GRANTS: readonly RemoteGrant[] = ['tidy', 'start']

/**
 * Who an act says asked for it, as it travels: the keyboard of the machine it
 * came from, or a device paired there. Anything else is no person at all.
 */
export const PERSON = /^(you|device [0-9a-f]{16})$/

/** The person an act carries: only for a call of the start tier, which is the only one that reads it. */
function personFor(
  method: string,
  params: Record<string, unknown>,
  person: string | undefined,
): { person?: string } {
  return person !== undefined && PERSON.test(person) && startsWork(method, params) ? { person } : {}
}

/** Which door an act came in by: asked at this machine's own (an owner's), or taken from a hub's outbox. */
export type ActDoor = 'asked' | 'outbox'

/** One act, as it travels. */
export interface Act {
  key: string
  method: string
  params: Record<string, unknown>
  /** The person's own lines on the machine it came from, newest last. */
  quoted: string[]
  /** What that machine calls itself. */
  from: string
  /**
   * Who pressed or asked for it there, for a call of the start tier alone
   * (`startsWork`): `you` at its keyboard or `device <id>`. The sending
   * machine's word, read here only to give an outbox act the start tier.
   */
  person?: string
}

export interface ActAnswer {
  key: string
  ok: boolean
  text: string
  /** Where the act stands, where that is not `ok`'s to say; absent from an older Tade. */
  state?: ActState
}

/** An act nobody can say the end of: it may have been done there. */
class Unresolved extends Error {}

/** An act nothing can have come of: never sent, never taken, or answered no. */
class NotDone extends Error {}

export type ActsReach = (name: string) => { link: RemoteLink; remote: Remote; live: boolean } | null

export interface MachineActsDeps {
  /** Said in the strip, once per trouble. */
  say: (said: string) => void
  /** What was done here for other machines, kept across restarts; absent, only as long as this is open. */
  receipts?: ActReceipts
  /** Whether that machine's conversation is this one's, so this orchestrator is its own (`hub-words.ts`). */
  owns?: (machine: string) => boolean
  /**
   * Every one of the person's machines, this one included, and the projects on
   * its list as it last told this one: a project on one machine alone names it
   * (`remoteNamedBy`). Absent, only a machine's own name does.
   */
  homes?: () => readonly ProjectsOn[]
  /** The hub — owning this machine's conversation or keeping one with it — and what it may do here, or null. */
  ownedBy?: () => { hub: string; may: 'tidy' | 'everything' } | null
  /** How each of the person's other machines last stood (`machines-seen.ts`). */
  seen: () => readonly {
    machine: string
    way: 'to' | 'from'
    state: string
    at: number
    since: number | null
  }[]
}

/** One of this machine's own tool methods run through its own gate, under an arm (`ToolHost.act`). */
export type ActRunner = (
  method: string,
  params: Record<string, unknown>,
  arm: Arm,
) => Promise<unknown>

export class MachineActs {
  private readonly wire: Wiring
  private readonly deps: MachineActsDeps
  /** Acts waiting for a machine that links here, by its name. */
  private readonly outbox = new Map<string, Act[]>()
  /** Who is waiting on each act's answer, by its key. */
  private readonly waiting = new Map<string, (answer: ActAnswer) => void>()
  /** Each act in an outbox, by key: one pressed again while it waits waits on the same answer. */
  private readonly inBox = new Map<string, Promise<ActAnswer>>()
  /** Acts a machine that links here was handed: what it has may have been done. */
  private readonly handed = new Set<string>()
  /** Answers that came after nobody was waiting any more, by key, for who asks again. */
  private readonly late = new Map<string, { answer: ActAnswer; at: number }>()
  /** The key of each act whose answer never came, by what it asked for and of whom. */
  private readonly unresolved = new Map<string, { key: string; at: number }>()
  /** Told the name of a machine that links here whenever an act goes in its outbox (`wakes`). */
  private woke: ((name: string) => void) | null = null
  /** Acts done here, by key, so one sent again is answered again and not done again. */
  private readonly answered = new Map<string, { answer: ActAnswer; bound: string; at: number }>()
  private readonly running = new Map<string, Promise<ActAnswer>>()
  /** When the tasks here were last looked at because of an act. */
  private lookedAt = 0
  /** This machine's own gate, once its orchestrator's tools are up: until then an act is refused, said. */
  private runner: ActRunner | null = null
  private reach: ActsReach | null = null
  /** Work asked to start on a machine linked to, drawn as starting meanwhile (`starting.ts`). */
  private starting: ((machine: string, task: string, word: string) => Asking) | null = null

  constructor(wire: Wiring, deps: MachineActsDeps) {
    this.wire = wire
    this.deps = deps
  }

  /** This machine's own gate (`ToolHost.act`), once the orchestrator's tools are up. */
  useRunner(runner: ActRunner | null): void {
    this.runner = runner
  }

  /** Who wakes a machine that links here when an act goes in its outbox: the away view's stream. */
  wakes(woke: (name: string) => void): void {
    this.woke = woke
  }

  /** How the window reaches its remotes. Never set under `tade serve`, which dials nobody. */
  withReach(reach: ActsReach): void {
    this.reach = reach
  }

  /** How this window draws work another machine was asked to start. Never set under `tade serve`. */
  withStarting(starting: (machine: string, task: string, word: string) => Asking): void {
    this.starting = starting
  }

  // ── Sending ───────────────────────────────────────────────────────────────

  /**
   * One of the orchestrator's tool calls, aimed at another machine: refused
   * unless a line of the person's names it, and while it is down; otherwise
   * run there, and its answer handed back — a refusal there thrown here.
   */
  async act(req: {
    machine: string
    asked: string
    key: string
    method: string
    params: Record<string, unknown>
    /** The person whose turn asked for it, where it is theirs (`personOf` in `@tade/orchestrator`). */
    person?: string
  }): Promise<unknown> {
    const machine = req.machine.trim()
    // Its own work, like this machine's: it need not be named to be acted on.
    const own = this.deps.owns?.(machine) === true
    if (!own && req.asked.trim() === '') {
      throw new Error(
        `Something is done on another machine only when they ask for it there: pass what they said, word for word, in \`asked\`.`,
      )
    }
    const said = await saidLately(this.wire, LINES_LOOKED_BACK)
    if (!own && !remoteNamedBy(machine, said, this.deps.homes?.() ?? [])) {
      throw new Error(
        `Nothing they have said names ${machine}, or a project that is on ${machine} alone, so I will not: ${REMOTE_ACT_REACH.because}.`,
      )
    }
    return this.send(
      machine,
      {
        // A key of its own, never the call's: a call's id may be one another
        // conversation used, and a key used twice is answered with the first.
        key: randomBytes(12).toString('base64url'),
        method: req.method,
        params: req.params,
        quoted: quotedFor(said, req.params),
        from: machineLabel(),
        ...personFor(req.method, req.params, req.person),
      },
      { pressed: false },
    )
  }

  /**
   * One of that machine's tool calls, asked for by a press in this window —
   * a person's own hand here, so there are no words to check it against and
   * none are carried: what the far side needs a person's words for (a setting
   * in its `asked` tier) it refuses, and says so. Otherwise as `act`: refused
   * while it is down, run there through its own gate, its answer as text.
   */
  async pressed(req: {
    machine: string
    key: string
    method: string
    params: Record<string, unknown>
    /** The paired device that pressed it, on this machine's page; absent for this window's own press. */
    device?: string
  }): Promise<string> {
    const answer = await this.send(
      req.machine.trim(),
      {
        key: req.key,
        method: req.method,
        params: req.params,
        quoted: [],
        from: machineLabel(),
        // A press here is the person's own hand: the keyboard's, or their device's.
        ...personFor(req.method, req.params, req.device ? `device ${req.device}` : 'you'),
      },
      { pressed: true },
    )
    return typeof answer === 'string' ? answer : JSON.stringify(answer)
  }

  /**
   * An act, sent to the machine it is for, and its answer handed back — a
   * refusal there thrown here. The same thing asked for again after an answer
   * that never came is that act, by its key.
   */
  private async send(machine: string, fresh: Act, how: { pressed: boolean }): Promise<unknown> {
    const what = `${machine}\0${fresh.method}\0${stable(fresh.params)}`
    const now = this.wire.now()
    for (const [key, one] of this.unresolved)
      if (now - one.at > UNRESOLVED_KEPT_MS) this.unresolved.delete(key)
    const act = { ...fresh, key: this.unresolved.get(what)?.key ?? fresh.key }
    const size = Buffer.byteLength(JSON.stringify(act))
    if (size > ACT_MOST) {
      throw new Error(
        `that is ${Math.ceil(size / 1000)} KB, and one act to ${machine} carries ${ACT_MOST / 1000} KB, so nothing was sent: say it shorter`,
      )
    }
    const start = this.reach?.(machine) ? startIn(act.method, act.params, how.pressed) : null
    const asking = start === null ? undefined : this.starting?.(machine, start.task, start.word)
    let answer: ActAnswer
    try {
      this.refuseDown(machine)
      answer = await this.carried(machine, act)
    } catch (err) {
      asking?.no(err instanceof NotDone ? notStarted(err.message) : notKnown(machine))
      if (err instanceof Unresolved) this.unresolved.set(what, { key: act.key, at: now })
      throw err
    }
    this.unresolved.delete(what)
    if (!answer.ok) {
      if (answer.state === 'unsure') asking?.no(notKnown(machine))
      else asking?.no(nameTaken(answer.text) ? undefined : notStarted(printable(answer.text)))
      throw new Error(`${machine}: ${answer.text}`)
    }
    asking?.yes()
    return answer.text
  }

  /** By whichever way there is: its own door, or the outbox it asks. */
  private async carried(machine: string, act: Act): Promise<ActAnswer> {
    const held = this.reach?.(machine)
    if (held) return this.asked(machine, act)
    if (this.linksHere(machine)) return this.queued(seenName(machine), act)
    throw new NotDone(`${machine} is not a machine this one links to, or one that links here`)
  }

  /**
   * An act asked of a machine this one links to, again with its key until it
   * says what came of it or `ACT_WAITS_MS` is up.
   */
  private async asked(machine: string, act: Act): Promise<ActAnswer> {
    const until = Date.now() + ACT_WAITS_MS
    const seconds = ACT_WAITS_MS / 1000
    // Whether any try may have reached it, and that it said it has it.
    let sent = false
    let going = false
    let last = ''
    for (let tries = 0; ; tries++) {
      if (tries > 0) await pause(Math.min(AGAIN_MS * tries, 3_000))
      const left = until - Date.now()
      if (left <= 0) break
      const held = this.reach?.(machine)
      if (!held) throw this.unknown(machine, sent, 'it is not linked from here any more', seconds)
      let came: Answer
      try {
        came = await held.link.request(machine, '/api/acts', act, {
          within: Math.min(left, TRY_MS),
          again: true,
        })
      } catch (err) {
        if (!(err instanceof LinkError)) throw err
        sent ||= err.sent
        last = printable(err.message)
        // Nothing can have arrived and it is not on its way back: said now, not waited on.
        if (!err.sent && !sent && this.reach?.(machine)?.live !== true) {
          throw new NotDone(`${last}, so nothing was done there: ask again once it is back`)
        }
        continue
      }
      sent = true
      const said = (came.body as { said?: unknown } | null)?.said
      const words = typeof said === 'string' ? `: ${printable(said)}` : ''
      if (came.status === 200) {
        const answer = came.body as ActAnswer
        if (answer.state !== 'going' && answer.state !== 'starting') return answer
        going = answer.state === 'going'
        last = printable(answer.text)
        continue
      }
      if (came.status === 404) {
        throw new NotDone(
          `${machine} runs a Tade that cannot be acted on from here: upgrade Tade there`,
        )
      }
      // Its own trouble: asked again, since what it did before that is not known.
      if (came.status >= 500 || came.status === 429) {
        last = `it answered ${came.status}${words}`
        continue
      }
      throw new NotDone(`${machine} would not take it (${came.status})${words}`)
    }
    if (going) {
      throw new Unresolved(
        `${machine} has it and is still doing it after ${seconds}s. Ask for exactly the same again to hear what came of it: it is one act, and is not done twice.`,
      )
    }
    throw this.unknown(machine, sent, last, seconds)
  }

  /** Why there is no answer: nothing was done, only where nothing can have been. */
  private unknown(machine: string, sent: boolean, last: string, seconds: number): Error {
    const why = last === '' ? '' : ` (${last})`
    if (!sent) {
      return new NotDone(
        `${machine} could not be reached within ${seconds}s${why}, so nothing was done there: ask again once it is back`,
      )
    }
    return new Unresolved(
      `${machine} was asked, and did not say what came of it within ${seconds}s${why}: it may have been done there. Ask for exactly the same again to hear what came of it: it is one act, and is not done twice.`,
    )
  }

  /**
   * Throws with its state and since when, for a machine that is down — not for
   * one whose link dropped a moment ago, which is most likely on its way back.
   */
  private refuseDown(machine: string): void {
    if (this.reach?.(machine)?.live === true) return
    const name = seenName(machine)
    const seen = this.deps
      .seen()
      .filter((one) => one.machine === machine || one.machine === name)
      .sort((a, b) => b.at - a.at)[0]
    if (!seen || seen.state === 'up') return
    const at = seen.since ?? seen.at
    if (seen.state === 'lost' && this.wire.now() - at < RELINK_MS) return
    throw new NotDone(
      `${machine} is ${seen.state} since ${clockOf(at)}, so nothing was done there: ask again once it is back`,
    )
  }

  private linksHere(machine: string): boolean {
    const name = seenName(machine)
    return this.deps.seen().some((one) => one.way === 'from' && one.machine === name)
  }

  /**
   * Into the outbox for a machine that links here, answered when it asks. Not
   * taken within `OUTBOX_WAITS_MS`, nothing was done; taken and not answered,
   * it may have been, and its answer is kept for who asks again.
   */
  private queued(name: string, act: Act): Promise<ActAnswer> {
    const was = this.inBox.get(act.key)
    if (was) return was
    const late = this.late.get(act.key)
    if (late) {
      this.late.delete(act.key)
      return Promise.resolve(late.answer)
    }
    const box = this.outbox.get(name) ?? []
    if (!box.some((one) => one.key === act.key)) box.push(act)
    this.outbox.set(name, box)
    const waits = new Promise<ActAnswer>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(act.key)
        const left = (this.outbox.get(name) ?? []).filter((one) => one.key !== act.key)
        this.outbox.set(name, left)
        const seconds = OUTBOX_WAITS_MS / 1000
        reject(
          this.handed.has(act.key)
            ? this.unknown(name, true, '', seconds)
            : new Error(
                `${name} did not take it within ${seconds}s: its window may be closed or not linked here, and nothing was done there`,
              ),
        )
      }, OUTBOX_WAITS_MS)
      timer.unref?.()
      this.waiting.set(act.key, (answer) => {
        clearTimeout(timer)
        this.handed.delete(act.key)
        resolve(answer)
      })
    })
    this.inBox.set(act.key, waits)
    const gone = () => this.inBox.delete(act.key)
    waits.then(gone, gone)
    this.woke?.(name)
    return waits
  }

  // ── The far side ──────────────────────────────────────────────────────────

  /**
   * An act from another machine of the person's, run here through this
   * machine's own gate. Asked at this machine's own door — an owner's link —
   * it runs under an owner's arm with the words it carried read beside this
   * machine's own; taken from a hub's outbox, under `outboxArm` with none of
   * them. Done once per key and door; asked again, answered again.
   */
  async take(act: Act, door: ActDoor = 'asked'): Promise<ActAnswer> {
    const now = this.wire.now()
    for (const [key, one] of this.answered)
      if (now - one.at > ANSWERS_KEPT_MS) this.answered.delete(key)
    // By door as well as key, so an outbox can never be handed what an owner's act was answered.
    const kept = `${door}:${act.key}`
    let going = this.running.get(kept)
    if (going === undefined) {
      going = this.done(act, door, kept).finally(() => this.running.delete(kept))
      this.running.set(kept, going)
    }
    // Answered in time to be heard, whatever it is doing: who asked asks again.
    const still: ActAnswer = {
      key: act.key,
      ok: false,
      state: 'going',
      text: 'it is still being done here: ask again with the same key to hear what came of it',
    }
    return soonOr(going, door === 'outbox' ? OUTBOX_STILL_MS : STILL_GOING_MS, still)
  }

  /** An act run here once, or what came of it when it was. */
  private async done(act: Act, door: ActDoor, kept: string): Promise<ActAnswer> {
    const no = (text: string, state?: ActState): ActAnswer => ({
      key: act.key,
      ok: false,
      text,
      ...(state ? { state } : {}),
    })
    const bound = boundOf(act.method, act.params)
    const used = 'that key was used here for something else, so this was not done'
    const was = this.answered.get(kept)
    if (was) return was.bound === bound ? was.answer : no(used)
    const reads = READS.has(act.method)
    const receipts = reads ? undefined : this.deps.receipts
    try {
      const before = await receipts?.find(kept)
      if (before) {
        if (before.bound !== bound) return no(used)
        if (before.came) return { key: act.key, ...before.came }
        return no(
          'Tade here was closed while it was being done, so whether it was finished cannot be told, and it is not done again: look at where things stand here',
          'unsure',
        )
      }
      // Not refused and not written down: asked again in a moment, it is done.
      if (!this.runner) {
        return no(
          'the orchestrator here is still starting, so nothing it can do is open yet',
          'starting',
        )
      }
      await receipts?.asked(kept, bound)
    } catch (err) {
      return no(`it could not be written down here first (${why(err)}), so nothing was done`)
    }
    const runner = this.runner
    const from = seenName(act.from)
    const may = this.allowed(act.from)
    const arm: Arm =
      door === 'outbox'
        ? outboxArm(from, may, personFor(act.method, act.params, act.person).person)
        : { how: 'owner', device: `machine ${from}`, theirs: true, typed: true }
    const quoted = door === 'outbox' ? [] : act.quoted
    const answer = await actingFor(quoted, from, async (): Promise<ActAnswer> => {
      try {
        const result = await runner(act.method, act.params, arm)
        const text =
          typeof result === 'string' ? result : JSON.stringify(result ?? { ok: true }, null, 2)
        return { key: act.key, ok: true, text }
      } catch (err) {
        if (door === 'outbox' && may === 'tidy' && err instanceof OutOfReach) {
          return no(tidyOnly(act.method, from))
        }
        return no(err instanceof Error ? err.message : String(err))
      }
    })
    if (reads) return answer
    this.answered.set(kept, { answer, bound, at: this.wire.now() })
    await receipts?.came(kept, { ok: answer.ok, text: answer.text }).catch((err: unknown) => {
      this.deps.say(`what came of an act for ${from} could not be written down: ${why(err)}`)
    })
    this.look()
    return answer
  }

  /** What the machine whose outbox an act came from may do here: more than tidy only for the hub, as `machine.hub_may` says. */
  private allowed(from: string): 'tidy' | 'everything' {
    const owned = this.deps.ownedBy?.() ?? null
    return owned !== null && owned.hub === from ? owned.may : 'tidy'
  }

  /**
   * What an act changed is looked at now, so whoever asked sees it in the next
   * frame rather than at the next look — once a second at most, since the
   * window looks by itself every two.
   */
  private look(): void {
    const now = this.wire.now()
    if (now - this.lookedAt < LOOK_EVERY_MS) return
    this.lookedAt = now
    void this.wire.live?.refresh().catch((err: unknown) => {
      this.deps.say(`the tasks here could not be looked at again: ${why(err)}`)
    })
  }

  /** The outbox door: a machine that links here hands in its answers and takes what waits for it. */
  outboxFor(label: string, answers: readonly ActAnswer[]): Act[] {
    const now = this.wire.now()
    for (const [key, one] of this.late) if (now - one.at > UNRESOLVED_KEPT_MS) this.late.delete(key)
    for (const answer of answers) {
      const waiting = this.waiting.get(answer.key)
      this.waiting.delete(answer.key)
      if (waiting) waiting(answer)
      // Nobody waits any more: kept for the same thing asked again — only for
      // an act this machine handed out, which is the only kind it may answer.
      else if (this.handed.delete(answer.key)) this.late.set(answer.key, { answer, at: now })
    }
    const name = seenName(label)
    const answeredKeys = new Set(answers.map((one) => one.key))
    const box = (this.outbox.get(name) ?? []).filter((one) => !answeredKeys.has(one.key))
    this.outbox.set(name, box)
    for (const act of box) this.handed.add(act.key)
    return box
  }

  // ── The near side of an outbox ────────────────────────────────────────────

  /** Answers to hand in on the next ask, by the machine they are for. */
  private readonly owed = new Map<string, ActAnswer[]>()
  private asking = new Set<string>()
  /** Hubs whose last outbox answer was not one, so the strip says it once rather than every beat. */
  private readonly malformed = new Set<string>()
  /** Each hub's last `outbox` frame, so one frame is one ask; and hubs woken while being asked. */
  private readonly woken = new Map<string, number>()
  private readonly again = new Set<string>()

  /**
   * A hub's link as last held: an `outbox` frame on its stream (`outboxAt`)
   * is asked for at once rather than on the next beat — and asked again after
   * an ask already under way, which may have gone before the act was put in.
   */
  heard(held: { remote: string; outboxAt: number | null }): void {
    const at = held.outboxAt
    if (at === null || this.woken.get(held.remote) === at) return
    this.woken.set(held.remote, at)
    if (this.asking.has(held.remote)) this.again.add(held.remote)
    else this.beat([held.remote])
  }

  /** The beat: ask each machine this window links to for acts waiting here, and run them. Never throws. */
  beat(names: readonly string[]): void {
    const reach = this.reach
    if (!reach) return
    for (const name of names) {
      const held = reach(name)
      if (!held?.live || this.asking.has(name)) continue
      this.asking.add(name)
      void this.ask(name, held.link).finally(() => {
        this.asking.delete(name)
        if (this.again.delete(name)) this.beat([name])
      })
    }
  }

  /**
   * One round: hand in what is owed, take at most `ACTS_AT_ONCE` of what waits,
   * and hand their answers in at once rather than at the next beat, so whoever
   * waits there hears now. Those last asks only hand in: what they bring waits
   * for the next beat, so a hub that always has one more act — a hostile one
   * can — gets one round a beat and never a loop.
   */
  private async ask(name: string, link: RemoteLink): Promise<void> {
    const acts = await this.handIn(name, link)
    if (acts === null) return
    for (const act of acts.slice(0, ACTS_AT_ONCE)) {
      // Handed in already, and not heard of there yet: its answer is owed, not it done.
      if (this.owed.get(name)?.some((one) => one.key === act.key)) continue
      const { state, ...done } = await this.take({ ...act, from: name }, 'outbox')
      // Still going, or not open yet: it waits in the hub's outbox, and is asked about again.
      if (state === 'going' || state === 'starting') continue
      this.owed.set(name, [...(this.owed.get(name) ?? []), done])
    }
    // Each ask that is answered hands in at least one and adds none, so this ends.
    while ((this.owed.get(name) ?? []).length > 0) {
      if ((await this.handIn(name, link)) === null) return
    }
  }

  /** One outbox ask: answers owed handed in, and the acts it hands back, or `null` where there are none to read. */
  private async handIn(name: string, link: RemoteLink): Promise<ActBody[] | null> {
    // A request is 64 KB at most: a few answers at a time, a long one cut, saying where.
    const owed = this.owed.get(name) ?? []
    const answers = owed.slice(0, ANSWERS_AT_ONCE).map((one) =>
      one.text.length <= ANSWER_MOST
        ? one
        : {
            ...one,
            text: `${one.text.slice(0, ANSWER_MOST)}\n… (${one.text.length - ANSWER_MOST} more characters there)`,
          },
    )
    let answer: Answer
    try {
      answer = await link.request(name, '/api/acts/outbox', { answers })
    } catch (err) {
      // A link that went is the link's own news; the answers wait for the next ask.
      if (!(err instanceof LinkError))
        this.deps.say(`${name}'s outbox could not be asked: ${why(err)}`)
      return null
    }
    // An older Tade there has no outbox: nothing waits in one.
    if (answer.status !== 200) return null
    this.owed.set(name, owed.slice(answers.length))
    const acts = readOutboxAnswer(answer.body)
    if (acts === null) {
      if (!this.malformed.has(name)) {
        this.malformed.add(name)
        this.deps.say(
          `${name}'s outbox answered with something that is not a list of acts, so nothing in it was done here`,
        )
      }
      return null
    }
    this.malformed.delete(name)
    return acts
  }
}

/**
 * The person's own lines that go with an act, newest last: what the act itself
 * quotes first — a line of theirs passed as `said` or `asked` — and then the
 * newest, as far as one request carries. A line too long to carry whole goes as
 * the part that is quoted, word for word: still theirs, and never a summary.
 */
export function quotedFor(said: readonly string[], params: unknown): string[] {
  const quotes = wordsIn(params)
    .map(plain)
    .filter((one) => one !== '')
  const named = (line: string) => quotes.some((quote) => plain(line).includes(quote))
  const out = new Map<number, string>()
  let room = LINES_MOST
  const take = (line: string, at: number) => {
    if (out.has(at)) return
    const cut = line.length <= LINE_MOST ? line : partOf(line, quotes)
    const size = Buffer.byteLength(cut)
    if (size > room) return
    room -= size
    out.set(at, cut)
  }
  for (const [at, line] of said.entries()) if (named(line)) take(line, at)
  for (const [at, line] of said.entries()) take(line, at)
  // `said` is newest first, as it is read; what travels is newest last.
  return [...out].sort(([one], [other]) => other - one).map(([, line]) => line)
}

/** The stretch of a long line that holds what is quoted of it, or its start. */
function partOf(line: string, quotes: readonly string[]): string {
  // Read with case aside and spacing kept, so the places are the line's own.
  const lower = line.toLowerCase()
  const at = quotes.map((quote) => lower.indexOf(quote)).find((found) => found >= 0) ?? 0
  const from = Math.max(0, Math.min(at, line.length - LINE_MOST))
  return line.slice(from, from + LINE_MOST)
}

const plain = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim()

/** Every `said` and `asked` in a call's parameters, however deep. */
function wordsIn(value: unknown): string[] {
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value).flatMap(([name, field]) =>
    typeof field === 'string'
      ? name === 'said' || name === 'asked'
        ? [field]
        : []
      : wordsIn(field),
  )
}

/** `going`'s answer, or `late` where it takes longer than `ms`. */
function soonOr<T>(going: Promise<T>, ms: number, late: T): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(late), ms)
    going.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
