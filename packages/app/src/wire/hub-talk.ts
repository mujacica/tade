import { randomBytes } from 'node:crypto'
import { copyFile, mkdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { byOf, orchestratorAttachments, printable } from '@tade/core'
import { type Answer, LinkError, type Remote, type RemoteLink } from '@tade/remotes-core'
import { ABOVE_MOST, FILE_BYTES, FILES_BOUND, HubWordsReply, KEY, WORDS_MOST } from '@tade/web'
import { oneAtATime } from '@tade/workbench/one-at-a-time'
import type { RemoteTalk } from '../machines.ts'
import { withTranscript } from '../model.ts'
import { problem, tadeDid, youSaid } from '../transcript.ts'
import { clockOf, notify, type Thinker, type Wiring, why } from './context.ts'
import { HubOutbox, type Outgoing } from './hub-files.ts'

// The near half of one machine owning the conversation (`machine.orchestrator`):
// this machine runs no orchestrator and keeps no copy of what is said, so what
// answers here is a stand-in for the hub's (`thinker`) that keeps the person's
// words, and what Tade here tells the orchestrator, until the hub has them.
//
// **Kept, sent, gone.** A message is on this disk before it is said to be
// (`HubOutbox`), goes to the hub's door in the order it was said, one at a
// time and under one key, and is taken out of here only once the hub says it
// has it — written down there too. Cut off half way, it is sent again under the
// same key, which the hub answers without saying it twice.
//
// **The hub away is said, plainly and once**: since when, that what is typed is
// kept here and goes in order once it is back, and that agents here work on.
// Nothing here waits on it, and no key press does.
//
// What is drawn is the hub's own lines, off the link this window follows
// anyway (`hub-transcript.ts`); escape stops its turn (`remote-talk.ts`).

/** The door the words go to, and the one their files go to first. */
const DOOR = '/api/hub/words'
const FILES = '/api/ask/file'

/** How often the hub is told again that this machine's conversation is its. */
const STAND_AGAIN_MS = 60_000

/** One try, a file's longer. */
const TRY_MS = 20_000
const FILE_MS = 120_000

/** How long after the hub would not take one it is asked again. */
const AGAIN_MS = 10_000
/** The same where the Tade there has no door for it. */
const OLDER_MS = 60_000

/** How long the hub's link may be gone before that is said: a link that blinks is not news. */
export const AWAY_SAID_MS = 4_000

export type HubReach = (name: string) => { link: RemoteLink; remote: Remote; live: boolean } | null

export interface HubTalkDeps {
  reach(name: string): ReturnType<HubReach>
  /** The hub that owns this machine's conversation now, or null. */
  hub(): string | null
  /** Its conversation, as its projection carries it, and as of now only where its link is up. */
  talk(hub: string): RemoteTalk | null
  /** Its turn stopped, as escape does. */
  stop(hub: string): Promise<void>
  /** How this machine's work stands, in a few lines, for an orchestrator that cannot see it. */
  standing(): string
}

/** A message taken back, to be said to this machine's own orchestrator. */
export interface TakenBack {
  what: 'said' | 'told'
  text: string
  files: string[]
}

export class HubTalk {
  private readonly wire: Wiring
  private readonly deps: HubTalkDeps
  private readonly outbox: HubOutbox
  /** Held: what was said here is given to the hub, and nothing is sent until that is settled. */
  private paused = false
  private pumping = false
  private again = false
  private notBefore = 0
  private troubled = ''
  /** Since when the hub has not been reached, and whether that was said. */
  private away: { since: number; said: boolean } | null = null
  /** What each hub was last told of who owns this machine's conversation, by the link it was told over. */
  private stood = ''
  private standing = false
  /** How many waited while the hub was away, said once they have gone. */
  private waited = 0
  /** What the hub's orchestrator was last told of this machine's work: not told twice running. */
  private told = ''

  constructor(wire: Wiring, deps: HubTalkDeps) {
    this.wire = wire
    this.deps = deps
    this.outbox = new HubOutbox(wire.opts.home)
  }

  /** What an earlier Tade here left to send: drawn, and sent as the hub is reached. */
  async open(): Promise<void> {
    try {
      await this.outbox.open()
    } catch (err) {
      this.say(`What waits here for the hub could not be read back: ${why(err)}`, true)
      return
    }
    for (const one of this.outbox.waiting()) if (one.what === 'said') this.drawn(one)
    this.pump()
  }

  /** What stands in for the orchestrator here: the same calls, answered by keeping and sending. */
  thinker(): Thinker {
    return {
      ask: async (text) => {
        await this.put('told', text, '', [], false)
        return ''
      },
      tell: (text) => this.put('told', text, this.aboutHere(), [], false),
      hand: async ({ said, above, files, device, typed }) => {
        const from = device === null ? 'you' : byOf({ how: 'remote', device })
        const key = this.mark(said, from, newKey())
        await this.put('said', said, this.aboveFor(above), files, typed, key)
      },
      // Never a turn of this machine's: what a device says is handed on as well (`hand`).
      askFrom: async () => {
        throw new Error('words said here are handed to the hub')
      },
      interrupt: async () => {
        const hub = this.deps.hub()
        if (hub !== null) await this.deps.stop(hub)
      },
      offers: {
        harness: this.deps.hub() ?? 'the hub',
        interrupt: { shown: true, support: 'live', note: null },
        levels: [],
      },
      onEvent: () => () => {},
      busy: () => {
        const hub = this.deps.hub()
        if (hub === null || this.deps.reach(hub)?.live !== true) return false
        return this.deps.talk(hub)?.busy === true
      },
      unarmed: () => 'is the hub’s, which a narrowed device of this machine cannot be answered by',
    }
  }

  /** How many messages wait here to be sent. */
  get waiting(): number {
    return this.outbox.waiting().length
  }

  /** The beat, and whenever the hub's link moved: what is due, sent. Never throws, never waits. */
  beat(): void {
    const hub = this.deps.hub()
    if (hub !== null) this.look(hub)
    this.stand(hub)
    if (this.outbox.waiting().length > 0) this.pump()
  }

  /** Send nothing until `release`: what is said meanwhile waits here. */
  hold(): void {
    this.paused = true
  }

  release(): void {
    this.paused = false
    this.pump()
  }

  /**
   * What certainly never reached the hub, taken out of here: for this machine's
   * own orchestrator, once it answers here again. What may have arrived stays,
   * and is sent under its key, so the hub says whether it has it. The order is
   * kept: nothing said after one that stays is taken back.
   */
  async takeBack(): Promise<TakenBack[]> {
    await this.outbox.open()
    const out: TakenBack[] = []
    const all = this.outbox.waiting()
    const last = all.findLastIndex((one) => one.tried)
    for (const one of all.slice(last + 1)) {
      const files: string[] = []
      const dir = orchestratorAttachments(this.wire.opts.home)
      for (const file of one.files) {
        await mkdir(dir, { recursive: true, mode: 0o700 })
        const to = join(dir, `${one.key}-${file.name}`)
        await copyFile(file.path, to)
        files.push(to)
      }
      out.push({ what: one.what, text: one.text, files })
      await this.outbox.gone(one.key)
      this.unmark(one.key)
    }
    return out
  }

  // ── Keeping ───────────────────────────────────────────────────────────────

  /** In the order it was asked for, whatever each takes: a file to copy is no reason to be overtaken. */
  private put(
    what: 'said' | 'told',
    text: string,
    above: string,
    files: readonly string[],
    typed: boolean,
    key = newKey(),
  ): Promise<void> {
    return oneAtATime(this, 'put', () => this.putNow(what, text, above, files, typed, key))
  }

  private async putNow(
    what: 'said' | 'told',
    text: string,
    above: string,
    files: readonly string[],
    typed: boolean,
    key: string,
  ): Promise<void> {
    const hub = this.deps.hub()
    if (hub === null) throw new Error('the hub does not own this machine’s conversation')
    if (text.length > WORDS_MOST) {
      throw new Error(
        `that is ${text.length} characters, and one message to ${hub} carries ${WORDS_MOST}: say it shorter, or attach it as a file`,
      )
    }
    const going: string[] = []
    for (const path of files) {
      const left = await this.cannotGo(path, going.length)
      if (left === null) going.push(path)
      else this.say(`${left}, so the message goes to ${hub} without it.`, true)
    }
    await this.outbox.put(
      { key, hub, at: this.wire.now(), what, text, above: above.slice(0, ABOVE_MOST), typed },
      going,
    )
    this.pump()
    this.sayWaiting(hub)
  }

  /** Why a file cannot go with a message, or null. */
  private async cannotGo(path: string, with_: number): Promise<string | null> {
    const name = path.split('/').at(-1) ?? path
    if (with_ >= FILES_BOUND)
      return `${name} is more than the ${FILES_BOUND} files one message carries`
    try {
      const found = await stat(path)
      if (!found.isFile()) return `${name} is not a file`
      if (found.size === 0) return `${name} is empty`
      if (found.size > FILE_BYTES) {
        return `${name} is ${Math.ceil(found.size / 1_048_576)} MB, and a file that goes to another machine is ${FILE_BYTES / 1_048_576} MB at most`
      }
      return null
    } catch (err) {
      return `${name} could not be read (${why(err)})`
    }
  }

  /**
   * The line just drawn, marked with the key its message goes under, so the
   * hub's line for it takes its place. A phone's line has a key already.
   */
  private mark(text: string, from: string, key: string): string {
    const transcript = this.wire.state.transcript
    const at = transcript.entries.findLastIndex(
      (entry) =>
        entry.kind === 'you' &&
        entry.there === undefined &&
        entry.from === from &&
        entry.text === text &&
        (from === 'you' ? entry.key === undefined : true),
    )
    const line = transcript.entries[at]
    if (line?.kind !== 'you') return key
    const used =
      line.key !== undefined &&
      KEY.test(line.key) &&
      !this.outbox.waiting().some((one) => one.key === line.key)
        ? line.key
        : key
    const entries = [...transcript.entries]
    entries[at] = { ...line, key: used, waits: true }
    this.wire.put(withTranscript(this.wire.state, { ...transcript, entries }))
    this.wire.draw()
    return used
  }

  /** The line of a message taken back: this machine's own again, and not waiting. */
  private unmark(key: string): void {
    const transcript = this.wire.state.transcript
    const entries = transcript.entries.map((entry) => {
      if (entry.kind !== 'you' || entry.key !== key) return entry
      const { key: _key, waits: _waits, ...plain } = entry
      return plain
    })
    this.wire.put(withTranscript(this.wire.state, { ...transcript, entries }))
  }

  /** One an earlier Tade here kept, drawn again: it has not been said yet. */
  private drawn(one: Outgoing): void {
    const before = this.wire.state.transcript
    if (before.entries.some((entry) => entry.kind === 'you' && entry.key === one.key)) return
    const transcript = youSaid(
      before,
      one.text,
      one.at,
      one.files.map((file) => file.path),
    )
    const entries = [...transcript.entries]
    const last = entries.at(-1)
    if (last?.kind !== 'you') return
    entries[entries.length - 1] = { ...last, key: one.key, waits: true }
    this.wire.put(withTranscript(this.wire.state, { ...transcript, entries }))
    this.wire.draw()
  }

  private aboveFor(above: string): string {
    return [above, this.aboutHere()].filter(Boolean).join('\n\n')
  }

  /** How the work here stands, where it moved since the hub was last told. */
  private aboutHere(): string {
    const now = this.deps.standing().trim()
    if (now === '' || now === this.told) return ''
    this.told = now
    return `How the work on that machine stands now:\n${now}`
  }

  // ── Sending ───────────────────────────────────────────────────────────────

  private pump(): void {
    if (this.pumping) {
      this.again = true
      return
    }
    this.pumping = true
    void this.sending()
      .catch((err: unknown) =>
        this.trouble(`What waits for the hub could not be sent: ${why(err)}`),
      )
      .finally(() => {
        this.pumping = false
        if (!this.again) return
        this.again = false
        this.pump()
      })
  }

  private async sending(): Promise<void> {
    await this.outbox.open()
    for (;;) {
      const [first] = this.outbox.waiting()
      if (!first || this.paused || this.wire.now() < this.notBefore) return
      const held = this.deps.reach(first.hub)
      if (held === null) {
        this.trouble(
          `${this.outbox.waiting().length} messages wait here for ${first.hub}, which this machine is not linked to any more: link it again (tade remote add) and they go.`,
        )
        return
      }
      if (!held.live) return
      if (!(await this.send(first, held.link))) return
    }
  }

  /** One message, to the hub: whether the next may go. */
  private async send(one: Outgoing, link: RemoteLink): Promise<boolean> {
    let answer: Answer
    try {
      const files = await this.sendFiles(one, link)
      if (files === null) return false
      await this.outbox.tried(one.key)
      answer = await link.request(
        one.hub,
        DOOR,
        {
          kind: 'words',
          key: one.key,
          what: one.what,
          text: one.text,
          above: one.above,
          ago: Math.max(0, Math.round(this.wire.now() - one.at)),
          ...(one.typed ? { typed: true } : {}),
          files,
        },
        { within: TRY_MS, again: true },
      )
    } catch (err) {
      // The link's own news; it is sent again, under the same key, as it is back.
      if (!(err instanceof LinkError)) throw err
      this.notBefore = this.wire.now() + 1_000
      return false
    }
    if (answer.status === 200) {
      const read = HubWordsReply.safeParse(answer.body)
      if (!read.success) {
        this.later(one, 'it answered with something that is not an answer', AGAIN_MS)
        return false
      }
      if (read.data.taken) {
        await this.outbox.gone(one.key)
        this.troubled = ''
        this.sayGone(one.hub)
        return true
      }
      const said = printable(read.data.said)
      if (read.data.again) {
        this.later(one, said, AGAIN_MS)
        return false
      }
      await this.refused(one, said)
      return true
    }
    if (answer.status === 404) {
      this.later(one, 'its Tade is too old to own the conversation: update Tade there', OLDER_MS)
      return false
    }
    if (answer.status === 400 || answer.status === 413) {
      await this.refused(one, `it would not read it (${answer.status})`)
      return true
    }
    this.later(one, `it answered ${answer.status}`, AGAIN_MS)
    return false
  }

  /** Its files, handed over first: their ids there, or null where one has not gone yet. */
  private async sendFiles(one: Outgoing, link: RemoteLink): Promise<string[] | null> {
    const ids: string[] = []
    for (const file of one.files) {
      const data = (await readFile(file.path)).toString('base64')
      // An id is the file's own content, so one sent again is one file.
      const answer = await link.request(
        one.hub,
        FILES,
        { name: file.name.slice(-200), data },
        { within: FILE_MS, again: true },
      )
      const id = (answer.body as { id?: unknown } | null)?.id
      if (answer.status === 200 && typeof id === 'string') {
        ids.push(id)
        continue
      }
      this.later(one, `it would not take ${file.name} (${answer.status})`, AGAIN_MS)
      return null
    }
    return ids
  }

  private later(one: Outgoing, said: string, ms: number): void {
    this.notBefore = this.wire.now() + ms
    this.trouble(
      `${one.hub} has not taken what is said here: ${said}. ${this.count()} kept here and goes to it, in order, as soon as it does.`,
    )
  }

  /** The hub will never take it: said with its words, so nothing is lost without a word. */
  private async refused(one: Outgoing, said: string): Promise<void> {
    await this.outbox.gone(one.key)
    this.say(
      `${one.hub} will not take this, and it was not said there (${said}): ${one.text}`,
      true,
    )
  }

  // ── Who owns it, told ─────────────────────────────────────────────────────

  /** The hub is told, over each link, whether this machine's conversation is its. */
  private stand(hub: string | null): void {
    const said = this.stood.split('\n')[0] ?? ''
    const name = hub ?? (said === '' ? null : said)
    if (name === null || this.standing || this.paused) return
    const held = this.deps.reach(name)
    if (held?.live !== true) return
    // Over each link, and each minute: it is kept there under what this machine
    // is called there, which its first link may rename.
    const epoch = held.link.held(name)?.projection?.fresh.epoch ?? ''
    const word = `${name}\n${epoch}\n${Math.floor(this.wire.now() / STAND_AGAIN_MS)}`
    if (this.stood === word) return
    this.standing = true
    void held.link
      .request(name, DOOR, { kind: 'standing', on: hub !== null }, { within: TRY_MS, again: true })
      .then((answer) => {
        if (answer.status === 200) this.stood = hub === null ? '' : word
      })
      .catch((err: unknown) => {
        // Told again on the next beat, over the link as it is then.
        if (!(err instanceof LinkError)) this.trouble(`${name} could not be told: ${why(err)}`)
      })
      .finally(() => {
        this.standing = false
      })
  }

  // ── What is said here ─────────────────────────────────────────────────────

  /** Whether the hub is reached, said as that changes. */
  private look(hub: string): void {
    const now = this.wire.now()
    const live = this.deps.reach(hub)?.live === true
    if (live) {
      const was = this.away
      this.away = null
      if (was?.said === true) {
        this.waited = this.outbox.waiting().length
        this.say(
          this.waited === 0
            ? `${hub} is back.`
            : `${hub} is back: ${this.waited === 1 ? 'the message that waited here goes' : `the ${this.waited} messages that waited here go`} to it now, in order.`,
        )
        notify(this.wire, null)
        this.wire.draw()
        this.pump()
      }
      return
    }
    this.away ??= { since: now, said: false }
    if (this.away.said || now - this.away.since < AWAY_SAID_MS) return
    this.away.said = true
    this.say(
      `${hub} cannot be reached since ${clockOf(this.away.since)}, and the conversation is there. What you type here is kept on this machine and goes to it, in order, once it is back. Agents here keep working.`,
      true,
    )
    this.sayWaiting(hub)
  }

  private sayWaiting(hub: string): void {
    if (this.away?.said !== true) return
    notify(
      this.wire,
      `${hub} cannot be reached since ${clockOf(this.away.since)}: ${this.count()} kept here for it`,
    )
    this.wire.draw()
  }

  private sayGone(hub: string): void {
    if (this.waited === 0 || this.outbox.waiting().length > 0) return
    const went = this.waited
    this.waited = 0
    notify(
      this.wire,
      went === 1
        ? `what waited here went to ${hub}`
        : `all ${went} that waited here went to ${hub}`,
    )
    this.wire.draw()
  }

  private count(): string {
    const n = this.outbox.waiting().length
    return n === 0 ? 'What you type is' : n === 1 ? '1 message is' : `${n} messages are`
  }

  private say(text: string, trouble = false): void {
    const now = this.wire.now()
    const transcript = this.wire.state.transcript
    this.wire.put(
      withTranscript(
        this.wire.state,
        trouble ? problem(transcript, text, now) : tadeDid(transcript, text, now),
      ),
    )
    this.wire.draw()
  }

  /** Said once for as long as it stays the same. */
  private trouble(text: string): void {
    if (this.troubled === text) return
    this.troubled = text
    this.say(text, true)
  }
}

function newKey(): string {
  return randomBytes(12).toString('base64url')
}
