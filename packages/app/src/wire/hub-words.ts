import { type Arm, printable } from '@tade/core'
import type { Device, HubWordsAnswer, HubWordsAsk, HubWordsBody } from '@tade/web'
import { withTranscript } from '../model.ts'
import { deviceSaid, problem, tadeDid } from '../transcript.ts'
import { clockOf, type Wiring, why } from './context.ts'
import { HubInbox, type Incoming } from './hub-files.ts'
import { seenName } from './machines-seen.ts'
import type { Handed } from './orchestrator.ts'
import { keptFiles } from './web-files.ts'

// The hub's half of one machine owning the conversation (`machine.orchestrator`):
// what is said on another of the person's machines, taken here (`@tade/web`'s
// `hub-words.ts`), written down before it is said to be, and given to this
// machine's orchestrator in the order it was taken, each a turn of its own.
//
// **Taken once, said once.** A key that was taken is answered as taken and not
// said again, however often it comes. What had not begun when Tade closed is
// said as the orchestrator comes up. What had begun may have been cut off half
// way, so the orchestrator is asked to look at what of it is done and finish
// it — the words are in its conversation already, and are not said again as
// the person's.
//
// **What is told is not what is said.** A proposal or a finding of the other
// machine's is under Tade's own heading and never a `said` line; what waits of
// those from one machine goes in one turn, as news of one machine's does.
//
// What is said here is said on that machine's link, so it is drawn with that
// device's mark and read there as the person's own; its answer is the hub's
// lines, which that machine follows anyway (`hub-transcript.ts`).

/** The most things told that go in one turn. */
const TOLD_AT_ONCE = 20

/** How long after a turn that could not be begun it is tried again. */
const AGAIN_MS = 15_000

export interface HubWordsDeps {
  /** The conversation, through the one subject that holds it. */
  orchestrator: {
    readonly started: boolean
    handed(words: Handed): Promise<void>
    theirSaid(text: string, at?: number): void
    heldBack(text: string, device: string, sent?: { key?: string }): Promise<string | null>
  }
  /** That machine's conversation is this one's: none of its lines are turns of its own (`FleetConversation.notJoined`). */
  owned(machine: string): void
}

export class HubWords {
  private readonly wire: Wiring
  private readonly deps: HubWordsDeps
  private readonly inbox: HubInbox
  /** Whether each machine that links here says its conversation is this one's. */
  private readonly standing = new Map<string, boolean>()
  private pumping: Promise<void> | null = null
  /** A message came, or the orchestrator did, while one was being given. */
  private again = false
  private notBefore = 0
  /** Taken, and still being looked at: what waits behind it waits for that. */
  private readonly looking = new Set<string>()
  private troubled = ''
  /** Nothing more is begun: Tade here is closing. */
  private stopped = false
  /** Ends the wait for a turn of an orchestrator that is not the one here any more. */
  private cut: ((err: Error) => void) | null = null

  constructor(wire: Wiring, deps: HubWordsDeps) {
    this.wire = wire
    this.deps = deps
    this.inbox = new HubInbox(wire.opts.home, () => wire.now())
  }

  /** What an earlier Tade here took and had not finished with: drawn, where it was not said yet. */
  async open(): Promise<void> {
    try {
      await this.inbox.open()
    } catch (err) {
      this.trouble(`what was said here from other machines could not be read back: ${why(err)}`)
      return
    }
    for (const one of this.inbox.waiting()) {
      this.standing.set(one.machine, true)
      if (one.what === 'line' && !one.begun) await this.drawn(one)
    }
    this.pump()
  }

  /** Whether that machine's conversation is this one's: this orchestrator is the only one it has. */
  owns(machine: string): boolean {
    return this.standing.get(seenName(machine)) === true
  }

  /** The door's half (`WebHubWords`). */
  async take(body: HubWordsAsk, device: Device): Promise<HubWordsAnswer> {
    // A paired phone says its words at its own door, and is never a machine.
    if (device.owner !== true)
      return no('only another machine of yours hands its words over', false)
    const machine = seenName(device.label)
    if (body.kind === 'standing') {
      this.standing.set(machine, body.on)
      if (body.on) this.deps.owned(machine)
      return { taken: true, said: '', again: false }
    }
    if (!this.wire.opts.config.surfaces.web.orchestrator) {
      return no(
        'talking to Tade from another screen is off there (surfaces.web.orchestrator): Settings › Remotes turns it on',
        true,
      )
    }
    this.standing.set(machine, true)
    this.deps.owned(machine)
    const kept = keptFiles(this.wire.opts.home, () => this.wire.now())
    for (const id of body.files) {
      if ((await kept.path(id)) === null) return no('a file that came with it is not here', true)
    }
    const message = this.messageOf(body, device.id, machine)
    // The same one sent twice at once is looked at once, by the first.
    const first = !this.looking.has(message.key)
    this.looking.add(message.key)
    try {
      const taken = await this.inbox.take(message)
      if (taken === 'other') return no('that key was used for another message', false)
      if (taken === 'taken') {
        if (await this.forNeither(message)) await this.inbox.over([message.key])
        else if (message.what === 'line') await this.drawn(message)
      }
    } finally {
      if (first) this.looking.delete(message.key)
      this.pump()
    }
    return { taken: true, said: '', again: false }
  }

  /**
   * A bare yes while a command waits here and the orchestrator has spoken, held
   * back at this door as at every other (`either.ts`): the machine it was typed
   * on looked at its own commands and never at these.
   */
  private async forNeither(one: Omit<Incoming, 'begun'>): Promise<boolean> {
    if (one.what !== 'line' || !one.typed || one.files.length > 0) return false
    const both = await this.deps.orchestrator.heldBack(one.text, one.device, { key: one.key })
    return both !== null
  }

  private messageOf(body: HubWordsBody, device: string, machine: string): Omit<Incoming, 'begun'> {
    return {
      key: body.key,
      device,
      machine,
      at: this.wire.now() - body.ago,
      what: body.what,
      text: body.text,
      above: body.above,
      typed: body.typed === true,
      files: body.files,
    }
  }

  /** An orchestrator came up: what waits for it goes now. */
  up(): void {
    // A turn of the one before it ends in no word that could be waited for.
    this.cut?.(new Error('the orchestrator here was started again before it had answered'))
    this.notBefore = 0
    this.pump()
  }

  /** The beat: what could not be begun is tried again. */
  beat(): void {
    if (this.inbox.waiting().length > 0) this.pump()
  }

  closing(): void {
    this.stopped = true
  }

  /** Its line in the conversation, waiting for its turn, marked with the machine it was said on. */
  private async drawn(one: Omit<Incoming, 'begun'>): Promise<void> {
    const images = await this.pathsOf(one)
    const transcript = this.wire.state.transcript
    if (transcript.entries.some((entry) => entry.kind === 'you' && entry.key === one.key)) return
    this.wire.put(
      withTranscript(
        this.wire.state,
        deviceSaid(transcript, one.text, this.wire.now(), one.device, { key: one.key, images }),
      ),
    )
    this.wire.draw()
  }

  private async pathsOf(one: Pick<Incoming, 'files'>): Promise<string[]> {
    const kept = keptFiles(this.wire.opts.home, () => this.wire.now())
    const paths = await Promise.all(one.files.map((id) => kept.path(id)))
    return paths.flatMap((path) => path ?? [])
  }

  private pump(): void {
    if (this.pumping) {
      this.again = true
      return
    }
    this.pumping = this.giving()
      .catch((err: unknown) => this.trouble(`what was said from another machine: ${why(err)}`))
      .finally(() => {
        this.pumping = null
        if (!this.again) return
        this.again = false
        this.pump()
      })
  }

  /** Everything that waits, a turn at a time, for as long as there is an orchestrator to give it to. */
  private async giving(): Promise<void> {
    for (;;) {
      const [first, ...rest] = this.inbox.waiting()
      if (!first || this.looking.has(first.key) || this.stopped || !this.deps.orchestrator.started)
        return
      if (this.wire.now() < this.notBefore) return
      const batch = [first]
      if (first.what === 'told' && !first.begun) {
        for (const one of rest) {
          if (one.what !== 'told' || one.machine !== first.machine || one.begun) break
          if (batch.length >= TOLD_AT_ONCE) break
          batch.push(one)
        }
      }
      try {
        await this.give(batch)
      } catch (err) {
        // Not said, or its answer was cut off: it stays, and is tried again in a
        // while, or as an orchestrator comes up.
        this.notBefore = this.wire.now() + AGAIN_MS
        this.trouble(`what came from ${first.machine} waits for the orchestrator: ${why(err)}`)
        return
      }
      this.troubled = ''
    }
  }

  private async give(batch: readonly Incoming[]): Promise<void> {
    const [first] = batch
    if (!first) return
    const keys = batch.map((one) => one.key)
    const again = first.begun
    const arm: Arm =
      first.what === 'line' && first.typed
        ? { how: 'owner', device: first.device, theirs: true, typed: true }
        : { how: 'owner', device: first.device }
    const words = batch.map((one) => one.text).join('\n\n')
    // Written down as theirs before its turn, so a setting it names is named by
    // the time a tool asks; once, as its turn begins and never as it is asked after.
    if (!again && first.what === 'line' && first.typed) {
      this.deps.orchestrator.theirSaid(first.text, first.at)
    }
    if (again) {
      this.say(
        `The orchestrator was stopped while ${first.machine} was being answered, so it is asked to look at what is done and finish it.`,
      )
    } else if (first.what === 'told') {
      const line = words.trim().split('\n')[0] ?? ''
      this.say(
        `${first.machine} told the orchestrator: ${line.length > 160 ? `${line.slice(0, 159)}…` : line}`,
      )
    }
    const ended = new Promise<never>((_, reject) => {
      this.cut = reject
    })
    const turn = this.deps.orchestrator.handed({
      text: again ? this.asked(first, words) : words,
      line: first.what === 'line' && !again ? first.text : null,
      key: first.key,
      arm,
      theirs: first.what === 'line' && !again,
      above: [this.where(first), ...batch.map((one) => one.above)].filter(Boolean).join('\n\n'),
      files: await this.pathsOf(first),
      began: () => this.inbox.begun(keys),
    })
    try {
      await Promise.race([turn, ended])
    } finally {
      this.cut = null
    }
    await this.inbox.over(keys)
  }

  /** Where it was said, and what that machine is to this orchestrator: Tade's own words, above theirs. */
  private where(one: Incoming): string {
    const name = printable(one.machine)
    const at = `${clockOf(one.at)} here`
    return one.what === 'line'
      ? `They said this on ${name} (${at}), another machine of theirs. ${name} has no orchestrator of its own: you are its orchestrator too, and its projects are yours to act on. Your own tools act on this machine; to act on ${name}, call tade_remote_act with machine "${name}" and the tool you would use here.`
      : `Tade on ${name} (${at}), another machine of theirs, tells you this. ${name} has no orchestrator of its own: you are its orchestrator too. The work named here is on ${name}: act on it with tade_remote_act, machine "${name}", and the tool you would use here.`
  }

  private asked(one: Incoming, words: string): string {
    return [
      one.what === 'line'
        ? `You were stopped (Tade here closed, or you were started again) while you were answering what they said on ${one.machine}, below, so your answer may be missing or half done. Look first at what of it is already done, and do none of that twice; then finish it and answer them.`
        : `You were stopped (Tade here closed, or you were started again) while you were on what ${one.machine} told you, below. Look first at what you already decided, and decide none of it twice; then finish it.`,
      '',
      words,
    ].join('\n')
  }

  private say(text: string): void {
    this.wire.put(
      withTranscript(this.wire.state, tadeDid(this.wire.state.transcript, text, this.wire.now())),
    )
    this.wire.draw()
  }

  /** Said once for as long as it stays the same. */
  private trouble(text: string): void {
    if (this.troubled === text) return
    this.troubled = text
    this.wire.put(
      withTranscript(this.wire.state, problem(this.wire.state.transcript, text, this.wire.now())),
    )
    this.wire.draw()
  }
}

function no(said: string, again: boolean): HubWordsAnswer {
  return { taken: false, said, again }
}
