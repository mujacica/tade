import {
  COMPACT_PAST_TOKENS,
  type Config,
  changedFrom,
  type Keeping as Due,
  type FreshLook,
  forOrchestrator,
  keepingDue,
  megabytes,
  saidChanged,
  TADE,
  type ToldPart,
} from '@tade/core'
import { inTime } from '@tade/web'
import { withTranscript } from '../model.ts'
import { problem, tadeDid } from '../transcript.ts'
import { type Thinker, type Wiring, why } from './context.ts'

// The orchestrator's conversation, kept in shape by Tade so nobody has to.
//
// Nobody else can: the person talks to it through Tade, and a slash command
// like `/compact` is not theirs to send. So three things are watched, and
// what is done about each is said in one line and written down:
//
// - **What it holds.** A harness that pins what a conversation was first told
//   (`capabilities.pins`) is compacted when that changed, which is the only
//   thing that makes it read its instructions and tools again.
// - **What it would be told now.** Settings move while it runs; when they
//   change what it would be told, it is started again on the same
//   conversation, under the same session id — it picks the conversation back
//   up and is never introduced again. Notes are not watched: they are said in
//   its conversation and never in what a start tells it (`notesToSay`).
// - **How full it is.** Past `orchestrator.compact_at`, or `COMPACT_PAST_TOKENS`
//   on a window so large that a share of it is never reached, it is compacted
//   before it fills, rather than when the harness's own limit forces it.
// - **How large its record is.** Past `FRESH_FROM_BYTES`, and a week after the
//   last, it goes on in a fresh conversation (`freshDue`): the one ending
//   writes what carries over, and nothing changes if that leaves anything out
//   it may never drop. Looked at every `FRESH_LOOK_MS`, which is one `stat`.
//
// **Never across a turn and never under somebody's fingers** (`keepingDue`):
// both are a turn of their own, and a question typed while one runs waits
// behind something nobody asked for.

/** How long a compaction may take before the window stops waiting for it. */
const COMPACT_MS = 10 * 60_000
/** After one failed, how long before the same thing is tried again: a broken harness is not hammered. */
const AGAIN_MS = 10 * 60_000
/** Starting it again costs a turn read whole, so settings changed one by one are taken a few at a time. */
const REFRESH_EVERY_MS = 5 * 60_000
/** How often its record's size is looked at: it grows by turns, and a week is the least between fresh starts. */
const FRESH_LOOK_MS = 10 * 60_000
/** After a fresh start failed, how long before it is tried again: every try is a turn spent on a summary. */
const FRESH_AGAIN_MS = 6 * 60 * 60_000

const thousands = (tokens: number) => `${Math.round(tokens / 1000)}k`

/** How much it held when it was compacted: tokens where its harness says them, and its share. */
function heldSaid(due: { percent: number | null; tokens: number | null }): string {
  const share = due.percent === null ? null : `${due.percent}% of its context`
  if (due.tokens === null) return share ?? 'its limit'
  return `${thousands(due.tokens)} tokens${share ? `, ${share}` : ''}`
}

export class Keeping {
  private readonly wire: Wiring
  /** Which orchestrator's conversation it keeps. */
  private readonly id: string
  private thinker: Thinker | null = null
  private off: (() => void) | null = null
  /** Something is being done to it right now. */
  private acting = false
  /** The config as last looked at, so a change is noticed once. */
  private config: Config | null = null
  /** The config moved: whether that changes what it is told is asked once it is free. */
  private moved = false
  /** That its harness cannot be asked was said: once for each start. */
  private said = false
  private failedAt = Number.NEGATIVE_INFINITY
  private refreshedAt = Number.NEGATIVE_INFINITY
  /** Why it was started again, for the line written when it is back. */
  private refreshing: readonly ToldPart[] | null = null
  /** Its record's size and its conversation's age, as last looked at (`freshLook`). */
  private look: FreshLook | null = null
  private lookedAt = Number.NEGATIVE_INFINITY
  private freshFailedAt = Number.NEGATIVE_INFINITY
  /** That its record could not be measured was said. */
  private lookSaid = false

  constructor(wire: Wiring, id: string = TADE) {
    this.wire = wire
    this.id = id
  }

  /** It started — at first, or again: what it was told is written down, and watched from here. */
  attached(thinker: Thinker): void {
    this.off?.()
    this.thinker = thinker
    this.said = false
    this.failedAt = Number.NEGATIVE_INFINITY
    this.config = this.wire.opts.config
    this.moved = false
    // The moment a turn ends is the one most likely to have filled it, and
    // the one before anybody starts typing the next.
    this.off =
      thinker.onEvent?.((event) => {
        if (event.type === 'idle') void this.beat()
      }) ?? null
    const holding = thinker.told?.()
    if (!holding) return
    const refreshed = this.refreshing
    this.refreshing = null
    void this.wire.opts.client.log
      .append({
        type: 'orchestrator_told',
        task: null,
        detail: {
          ...holding.told,
          ...forOrchestrator(this.wire.opts.config, this.id),
          // Whether its conversation holds what this start said, or what it
          // was told before: the one thing the next start compares with.
          holds: holding.stale.length === 0,
          ...(refreshed ? { refreshed: [...refreshed] } : {}),
        },
      })
      .catch(() => {})
  }

  /** Look, and do what is due: on every beat of the window, and whenever a turn ends. */
  async beat(): Promise<void> {
    const thinker = this.thinker
    if (!thinker || this.acting) return
    if (this.wire.opts.config !== this.config) this.moved = true
    this.config = this.wire.opts.config
    await this.lookAtRecord(thinker)
    if (this.thinker !== thinker || this.acting) return
    const due = keepingDue({
      busy: thinker.busy?.() ?? false,
      typing: this.typing(),
      compacts: thinker.offers?.compact?.shown ?? false,
      holding: thinker.told?.() ?? null,
      percent: thinker.context?.() ?? null,
      tokens: thinker.contextTokens?.() ?? null,
      threshold: this.wire.opts.config.orchestrator.compact_at,
      fresh: this.wire.now() - this.freshFailedAt >= FRESH_AGAIN_MS ? this.look : null,
    })
    if (due?.act === 'fresh') return this.fresh(due.bytes)
    if (due && this.wire.now() - this.failedAt >= AGAIN_MS) return this.act(thinker, due)
    if (!this.moved || thinker.busy?.() || this.typing()) return
    if (this.wire.now() - this.refreshedAt < REFRESH_EVERY_MS) return
    return this.refresh(thinker)
  }

  /** Its record's size, looked at between turns and at most every `FRESH_LOOK_MS`. */
  private async lookAtRecord(thinker: Thinker): Promise<void> {
    const freshLook = this.wire.opts.freshLook
    if (!freshLook || !this.wire.opts.freshThinker) return
    if (thinker.busy?.() || this.wire.now() - this.lookedAt < FRESH_LOOK_MS) return
    this.lookedAt = this.wire.now()
    this.acting = true
    try {
      this.look = await freshLook(this.id)
    } catch (err) {
      // Not measured is neither small nor large: looked at again later, and
      // said once, since a record nobody can measure is never started fresh.
      this.look = null
      if (!this.lookSaid) {
        this.lookSaid = true
        this.say(`Tade could not measure the orchestrator's record: ${why(err)}`, true)
      }
    } finally {
      this.acting = false
    }
  }

  /** Its conversation goes on fresh (`freshThinker`): said before, since the summary is a turn somebody sees. */
  private async fresh(bytes: number): Promise<void> {
    const freshThinker = this.wire.opts.freshThinker
    if (!freshThinker) return
    this.acting = true
    try {
      this.say(
        `the orchestrator's record is ${megabytes(bytes)}, so it goes on in a fresh conversation: it writes what carries over first`,
      )
      this.say(await freshThinker(this.id))
      this.look = null
      this.lookedAt = Number.NEGATIVE_INFINITY
    } catch (err) {
      this.freshFailedAt = this.wire.now()
      this.say(`Tade could not start the orchestrator on a fresh conversation: ${why(err)}`, true)
    } finally {
      this.acting = false
    }
  }

  /** Something is on the orchestrator's line: whoever is writing it is not interrupted. */
  private typing(): boolean {
    const state = this.wire.state
    return (state.dictation ?? state.orchestratorDraft).trim() !== ''
  }

  private async act(thinker: Thinker, due: Exclude<Due, { act: 'fresh' }>): Promise<void> {
    if (due.act === 'say') {
      if (this.said) return
      this.said = true
      const offers = thinker.offers
      const cannot = `${offers?.harness ?? 'its harness'} ${offers?.compact?.note ?? 'cannot be asked to compact'}`
      this.say(
        due.why === 'told'
          ? `Tade could not bring the orchestrator up to date with what it is told now: ${cannot}`
          : `The orchestrator's context is past ${this.wire.opts.config.orchestrator.compact_at}% or ${thousands(COMPACT_PAST_TOKENS)} tokens and Tade cannot compact it: ${cannot}`,
        true,
      )
      return
    }
    const compact = thinker.compact
    if (!compact) return
    this.acting = true
    const told = thinker.told?.()?.told
    try {
      const done = compact.call(thinker).then(() => 'done' as const)
      if ((await inTime(done, COMPACT_MS, 'late' as const)) === 'late') {
        throw new Error(`it had not finished after ${COMPACT_MS / 60_000} minutes`)
      }
      this.say(
        due.why === 'context'
          ? `compacted the orchestrator at ${heldSaid(due)}`
          : `refreshed the orchestrator: ${saidChanged(due.changed, due.known)}`,
      )
      await this.wire.opts.client.log
        .append({
          type: 'orchestrator_compacted',
          task: null,
          detail: {
            ...told,
            ...forOrchestrator(this.wire.opts.config, this.id),
            why: due.why,
            ...(due.why === 'context'
              ? {
                  percent: due.percent,
                  tokens: due.tokens,
                  at: this.wire.opts.config.orchestrator.compact_at,
                }
              : { changed: [...due.changed], known: due.known }),
            after: thinker.context?.() ?? null,
          },
        })
        .catch(() => {})
    } catch (err) {
      this.failedAt = this.wire.now()
      this.say(`Tade could not compact the orchestrator: ${why(err)}`, true)
    } finally {
      this.acting = false
    }
  }

  /**
   * Start it again on the same conversation when what it would be told now is
   * not what it was told: the settings it is given at launch moved.
   */
  private async refresh(thinker: Thinker): Promise<void> {
    const toldNow = this.wire.opts.toldNow
    const restart = this.wire.opts.restartThinker
    const holding = thinker.told?.()
    if (!toldNow || !restart || !holding) {
      this.moved = false
      return
    }
    this.acting = true
    try {
      const now = await toldNow(this.id)
      // Tools load when Tade starts and never between, so only what was said
      // and set can have moved.
      const changed = changedFrom(holding.told, now).filter((part) => part !== 'tools')
      if (changed.length === 0) {
        this.moved = false
        return
      }
      // Looked again: somebody may have started typing while it was worked out.
      if (this.thinker !== thinker || thinker.busy?.() || this.typing()) return
      this.moved = false
      this.refreshedAt = this.wire.now()
      this.refreshing = changed
      this.say(`refreshed the orchestrator: ${saidChanged(changed)}`)
      await restart(this.id)
    } catch (err) {
      this.refreshing = null
      this.say(`Tade could not refresh the orchestrator: ${why(err)}`, true)
    } finally {
      this.acting = false
    }
  }

  /** One line in the conversation: Tade's, or trouble. */
  private say(text: string, trouble = false): void {
    const at = this.wire.now()
    const transcript = this.wire.state.transcript
    this.wire.put(
      withTranscript(
        this.wire.state,
        trouble ? problem(transcript, text, at) : tadeDid(transcript, text, at),
      ),
    )
    this.wire.draw()
  }
}
