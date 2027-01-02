import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { forOrchestrator, type TadeEvent } from '@tade/core'
import { rename } from '@tade/core/rename'
import type { Telling } from '@tade/core/telling'
import { inTime } from '@tade/web'
import {
  type Notice,
  type NoticeFacts,
  type NoticeText,
  noticesSay,
  SETTLES,
  settling,
  standingOf,
} from '../notices.ts'
import { clockOf, type Thinker, type Wiring, why } from './context.ts'

// What Tade has to tell one orchestrator, kept here until it can be read.
//
// Everything told waits in this one list. The conversation asks for it when it is free
// (`Telling`), and only then is it held against the journal (`standingOf`) and made into one
// message. What was settled meanwhile is dropped, and written down as `orchestrator_untold`.
// What waits is kept in a file, so closing Tade or starting the orchestrator again loses none.

/** How long the journal may take to answer before what waits is told without it. */
const LOOK_MS = 5_000
/** A notice younger than this is judged on the lines the window holds: nothing older can settle it. */
const FRESH_MS = 10_000
/** How many of the lines that settle things are read back. An older one missed only tells it late. */
const LOOK_LINES = 4_000
/** How long after a try that failed what waits is tried again by the clock. */
const AGAIN_MS = 60_000
/** As much of a notice's words as the journal keeps of one that was dropped. */
const SAID_MOST = 300

export interface NoticesDeps {
  id: string
  /** Whether it may hear this at all (`Orchestrator.mayBeTold`), asked again as it is sent. */
  may(text: string): boolean
  /** The whole message round these words. `alone`: the person's own, so no news goes with them. */
  says(text: string, alone: boolean): string
  /** What `says` last made reached it, or did not. */
  sent(sent: boolean): void
}

export class Notices implements Telling {
  private readonly wire: Wiring
  private readonly deps: NoticesDeps
  private thinker: Thinker | null = null
  private waiting: Notice[] = []
  /** What `take` last answered with, until it is known to have been sent. */
  private sending: Notice[] = []
  /** The lines the last look at the journal read. */
  private read: readonly TadeEvent[] = []
  private triedAt = Number.NEGATIVE_INFINITY
  /** One after another where the thinker holds nothing itself. */
  private line: Promise<void> = Promise.resolve()
  private loaded: Promise<void> | null = null
  private writing: Promise<void> = Promise.resolve()
  private onDisk = false
  /** Why the last try failed, until one goes through. */
  private trouble: string | null = null

  constructor(wire: Wiring, deps: NoticesDeps) {
    this.wire = wire
    this.deps = deps
  }

  /**
   * Settles once it is sent, or held and written down: a try that failed is said, and the clock
   * tries again (`beat`). Throws where the thinker can hold nothing: it is the caller's again.
   */
  async tell(thinker: Thinker, text: NoticeText, facts: NoticeFacts = {}): Promise<void> {
    const one: Notice = { ...facts, text, at: facts.at ?? this.wire.now() }
    if (one.key) this.waiting = this.waiting.filter((each) => each.key !== one.key)
    this.waiting.push(one)
    // Going on fresh can keep it for minutes before it is even held there.
    if (thinker.tellWhenFree && thinker.busy?.()) void this.save()
    try {
      await this.send(thinker)
    } catch (err) {
      if (!thinker.tellWhenFree) {
        this.waiting = this.waiting.filter((each) => each !== one)
        void this.save()
        throw err
      }
      // Put back by `settled`, unless it broke before that. Kept here, it is told by itself.
      const there = (each: Notice) => each === one || (one.key && each.key === one.key)
      if (!this.waiting.some(there)) this.waiting.push(one)
      this.failed(err)
    }
    if (this.waiting.includes(one)) await this.save()
  }

  /** There is an orchestrator to tell, and what waited for one, here or in the file, goes to it; or none now. */
  attached(thinker: Thinker | null): void {
    this.thinker = thinker
    // One that can hold nothing leaves nothing behind.
    if (!thinker?.tellWhenFree) return
    void this.load().then(() => this.nudge())
  }

  /** On the beat: what waits is tried again, where a try failed and no turn will end to do it. */
  beat(): void {
    if (this.waiting.length === 0 || this.thinker?.busy?.()) return
    if (this.wire.now() - this.triedAt >= AGAIN_MS) this.nudge()
  }

  async ready(): Promise<void> {
    const now = this.wire.now()
    if (!this.waiting.some((one) => one.about?.length && now - one.at > FRESH_MS)) return
    try {
      const read = await inTime(
        this.wire.opts.client.eventsAway({ types: [...SETTLES], limit: LOOK_LINES }),
        LOOK_MS,
        null,
      )
      if (read === null) throw new Error('the journal took too long to read')
      this.read = read
    } catch (err) {
      // Told as it stands: a look that failed has found nothing out.
      this.wire.note(err)
    }
  }

  take(): string | null {
    const now = this.wire.now()
    const lines = this.lines()
    const holds: { one: Notice; text: string; settled: string[] }[] = []
    for (const one of this.waiting) {
      const text = typeof one.text === 'string' ? one.text : one.text()
      const { gone, settled } = standingOf(one, lines)
      if (text === null) this.dropped(one, ['nothing on it was left to decide'])
      else if (gone) this.dropped(one, settled)
      else if (!this.deps.may(text)) this.dropped(one, ['it may no longer hear of it'])
      else holds.push({ one, text, settled })
    }
    // What the person answered goes first, in a message with nothing of Tade's.
    const theirs = holds.filter(({ one }) => one.theirs)
    const going = theirs.length > 0 ? theirs : holds
    this.sending = going.map(({ one }) => one)
    this.waiting = holds.filter((each) => !going.includes(each)).map(({ one }) => one)
    if (going.length === 0) return null
    const text =
      theirs.length > 0
        ? theirs.map((each) => each.text).join('\n\n')
        : noticesSay(
            going.map(({ one, text, settled }) => ({ at: one.at, text, settled })),
            now,
            clockOf,
          )
    return this.deps.says(text, theirs.length > 0)
  }

  settled(sent: boolean): void {
    const went = this.sending.length > 0
    if (!sent) this.waiting = [...this.sending, ...this.waiting]
    this.sending = []
    if (went) this.deps.sent(sent)
    if (went && sent) this.trouble = null
    void this.save()
    // Kept out of a message of the person's own: it follows in the next.
    if (sent && this.waiting.length > 0) this.nudge()
  }

  /** The lines that settle things, as far as they are known without waiting: for news too. */
  lines(): TadeEvent[] {
    const live = this.wire.live
    return [
      ...this.read,
      ...settling(live?.queueFacts?.().events ?? []),
      ...settling(live?.events ?? []),
    ]
  }

  /** Written down, since nothing else will ever say that it was not told. */
  dropped(one: Pick<Notice, 'text' | 'at' | 'about' | 'key'>, why: readonly string[]): void {
    const { client, config } = this.wire.opts
    void (async () => {
      await client.log.append({
        type: 'orchestrator_untold',
        task: null,
        detail: {
          why: why.join('; '),
          about: (one.about ?? []).map((subject) =>
            Object.values(subject).join(' ').slice(0, SAID_MOST),
          ),
          said: typeof one.text === 'string' ? one.text.slice(0, SAID_MOST) : (one.key ?? ''),
          waited_ms: this.wire.now() - one.at,
          ...forOrchestrator(config, this.deps.id),
        },
      })
    })().catch((err: unknown) => this.wire.note(err))
  }

  private nudge(): void {
    const thinker = this.thinker
    if (!thinker || this.waiting.length === 0) return
    void this.send(thinker).catch((err: unknown) => this.failed(err))
  }

  /** Said once, not on every beat it goes on failing. */
  private failed(err: unknown): void {
    const said = why(err)
    if (said !== this.trouble)
      this.wire.note(
        `Could not tell the orchestrator what waits for it (${said}), so it is kept and tried again every minute.`,
      )
    this.trouble = said
  }

  private send(thinker: Thinker): Promise<void> {
    this.triedAt = this.wire.now()
    if (thinker.tellWhenFree) return thinker.tellWhenFree(this)
    const going = this.line.then(async () => {
      await this.ready()
      const text = this.take()
      try {
        if (text !== null) await (thinker.tell ? thinker.tell(text) : thinker.ask(text))
      } catch (err) {
        this.settled(false)
        throw err
      }
      this.settled(true)
    })
    // Its failure is whoever told it's to hear; the next in line goes either way.
    this.line = Promise.allSettled([going]).then(() => {})
    return going
  }

  private get file(): string {
    return join(
      this.wire.opts.home,
      'orchestrator',
      `to-tell-${encodeURIComponent(this.deps.id)}.json`,
    )
  }

  /** What an earlier window still had to tell, ahead of what came since. */
  private load(): Promise<void> {
    this.loaded ??= (async () => {
      try {
        const kept: unknown = JSON.parse(await readFile(this.file, 'utf8'))
        this.onDisk = true
        const notices = (Array.isArray(kept) ? kept : []).filter(
          (one): one is Notice => typeof one?.text === 'string' && typeof one?.at === 'number',
        )
        this.waiting = [...notices, ...this.waiting]
      } catch (err) {
        // None kept is the usual case; one that cannot be read is said.
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') this.wire.note(err)
      }
    })()
    return this.loaded
  }

  /** What waits, written whole. Words made as they are sent are made again, so never kept. */
  private save(): Promise<void> {
    this.writing = this.writing.then(async () => {
      const keeps = () =>
        [...this.sending, ...this.waiting].filter((one) => typeof one.text === 'string')
      if (keeps().length === 0 && !this.onDisk) return
      try {
        await this.load()
        const kept = keeps()
        if (kept.length === 0) {
          await rm(this.file, { force: true })
          this.onDisk = false
          return
        }
        await mkdir(dirname(this.file), { recursive: true, mode: 0o700 })
        await writeFile(`${this.file}.tmp`, JSON.stringify(kept), { mode: 0o600 })
        await rename(`${this.file}.tmp`, this.file)
        this.onDisk = true
      } catch (err) {
        this.wire.note(err)
      }
    })
    return this.writing
  }
}
