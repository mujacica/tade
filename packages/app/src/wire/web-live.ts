import {
  type ApnsSender,
  followedOf,
  LIVE_LOUD_PER_HOUR,
  LIVE_START_AGAIN_MS,
  type LiveItem,
  type LivePush,
  type LiveRow,
  type LiveSent,
  type LiveState,
  type LiveTask,
  liveFor,
  liveKey,
  sameState,
  summaryFor,
  summaryShows,
} from '@tade/web'

// The window's half of Tade Mobile's Live Activities (`@tade/web`'s
// `live-out.ts`): on each beat, what the summary and each followed agent say
// now against what each was last pushed, and the pushes that follow. Every
// decision is pure and in `live-out.ts`; what is here is what only the window
// holds — what was pushed, when, how many were loud this hour, and the sends.
//
// Its own file beside `web-push.ts`, which holds the tokens and hands this
// the ones that may be pushed to (`liveSendable`): a revoked device's are not
// among them, so it is pushed nothing with no network.
//
// **Nothing is caught up**, as `web-push.ts` says of notifications: the first
// beat records what every activity says and pushes nothing, an activity the
// phone has just started records what the app started it with, and a
// push-to-start goes only when the summary **begins** to have something
// waiting for the person — never because a window opened onto work already
// running or waiting.

/** How many failures in a row one activity gets before it is left alone until its token changes. */
export const LIVE_TRIES = 3

/** What the live half needs of the window. */
export interface LiveDeps {
  /** The APNs sender, or null where there is no key. */
  sender: () => ApnsSender | null
  /** What waits on the person for the device this push goes to, by the Inbox's own list. */
  badge: (device: string) => number
  /** Let one token go: the activity ended, or Apple says its token is gone. */
  unlive: (row: LiveRow) => Promise<void>
  /** One line for the journal. Never throws. */
  tell: (detail: Record<string, string | number | boolean>, warning?: string) => void
  now: () => number
}

/** One activity's place in what was pushed: its device and what it is (`liveKey`). */
const keyOf = (row: Pick<LiveRow, 'device' | 'what' | 'task'>) => `${row.device}\n${liveKey(row)}`

export class LiveBeat {
  private readonly deps: LiveDeps
  /** What each activity was last pushed, or what it said when it was first seen. */
  private readonly sent = new Map<string, LiveSent & { token: string }>()
  /** Failures in a row, by activity and token. */
  private readonly failed = new Map<string, { token: string; count: number }>()
  /** Loud pushes this hour, by device. */
  private readonly loud = new Map<string, number[]>()
  /** When a push-to-start last went to each device. */
  private readonly started = new Map<string, number>()
  /** What each device's last push-to-start said: the summary it shows until told otherwise. */
  private readonly startedWith = new Map<string, LiveState>()
  private readonly sending = new Set<string>()
  /** Whether something waited for the person last beat; null before the first. */
  private showed: boolean | null = null
  /**
   * Whether a beat with a sender has run since the window opened or pushes
   * came on: a token seen on the very first such beat was there before and
   * is caught up on nothing; one seen after it is an activity just started.
   */
  private beaten = false
  /**
   * The devices owed a push-to-start: something began to wait for the person
   * and they had none running. Kept until one is sent or none is wanted, so a
   * beat on which one could not go — the old activity still being ended —
   * does not lose it.
   */
  private readonly owed = new Set<string>()

  constructor(deps: LiveDeps) {
    this.deps = deps
  }

  /** Pushes off, or nothing to push to: start again from the next beat, as if just opened. */
  reset(): void {
    this.sent.clear()
    this.owed.clear()
    this.showed = null
  }

  /**
   * `items` is what waits on the person, the Inbox's own order (`liveItemsOf`):
   * the summary says the first and the second only with `details` on.
   */
  beat(
    rows: readonly LiveRow[],
    tasks: readonly LiveTask[],
    details: boolean,
    items: readonly LiveItem[] = [],
  ): void {
    const sender = this.deps.sender()
    if (sender === null) {
      this.reset()
      this.beaten = false
      return
    }
    const opening = !this.beaten
    this.beaten = true
    if (rows.length === 0) {
      this.reset()
      return
    }
    const now = this.deps.now()
    const summary = summaryFor(tasks, items, details)
    const byTask = new Map(tasks.map((one) => [one.id, one]))
    const stateOf = (row: LiveRow): LiveState | null =>
      row.task === null
        ? summaryShows(summary)
          ? summary
          : null
        : followedOf(byTask.get(row.task), summary, details)
    const first = this.showed === null
    const shows = summaryShows(summary)
    if (this.showed === false && shows)
      for (const row of rows) if (row.what === 'start') this.owed.add(row.device)
    if (!shows) this.owed.clear()
    this.showed = shows
    const held = new Set<string>()
    for (const row of rows) {
      const key = keyOf(row)
      held.add(key)
      if (row.what === 'start') {
        if (!this.owed.has(row.device)) continue
        const summaryKey = keyOf({ device: row.device, what: 'activity', task: null })
        const running = rows.some((one) => keyOf(one) === summaryKey)
        // One running is shown already; one still being ended is waited for.
        if (running && !this.sending.has(summaryKey)) this.owed.delete(row.device)
        else if (!running && this.start(sender, row, summary, now)) this.owed.delete(row.device)
        continue
      }
      const state = stateOf(row)
      const was = this.sent.get(key)
      if (first || was === undefined || was.token !== row.token) {
        // Seen for the first time, or a new token. An activity for work already
        // over is ended at once. One the phone has just started is told this
        // machine's own state once, quietly: the app started it with what it
        // could count itself — its tasks, never a question that names none —
        // and that guess stood ("◆ 0") until something next moved.
        const startedWith = row.task === null ? this.startedWith.get(row.device) : undefined
        if (row.task === null) this.startedWith.delete(row.device)
        if (!first && state === null) this.send(sender, row, { event: 'end', state: summary }, now)
        else if (
          !opening &&
          state !== null &&
          (startedWith === undefined || !sameState(startedWith, state))
        )
          this.send(sender, row, { event: 'update', state, loud: false }, now)
        else this.sent.set(key, { state: state ?? summary, at: now, token: row.token })
        continue
      }
      const push = liveFor(was, state, now)
      if (push !== null) this.send(sender, row, this.budgeted(row.device, push, now), now)
    }
    // What is no longer held — ended, forgotten, revoked — is forgotten here too.
    for (const key of this.sent.keys()) if (!held.has(key)) this.sent.delete(key)
  }

  /** A loud update past the hour's budget goes quiet. */
  private budgeted(device: string, push: LivePush, now: number): LivePush {
    if (push.event !== 'update' || !push.loud) return push
    const recent = (this.loud.get(device) ?? []).filter((at) => now - at < 3_600_000)
    this.loud.set(device, recent)
    if (recent.length >= LIVE_LOUD_PER_HOUR) return { ...push, loud: false }
    recent.push(now)
    return push
  }

  /** The summary started on a phone that has none, at most once a `LIVE_START_AGAIN_MS`: whether it went. */
  private start(sender: ApnsSender, row: LiveRow, summary: LiveState, now: number): boolean {
    const at = this.started.get(row.device)
    if (at !== undefined && now - at < LIVE_START_AGAIN_MS) return false
    this.started.set(row.device, now)
    this.startedWith.set(row.device, summary)
    this.send(sender, row, { event: 'start', state: summary }, now)
    return true
  }

  /** One push, and what its answer means for the activity. Fired, never awaited by the beat. */
  private send(sender: ApnsSender, row: LiveRow, push: LivePush, now: number): void {
    const key = keyOf(row)
    if (this.sending.has(key)) return
    const failed = this.failed.get(key)
    if (failed !== undefined && failed.token === row.token && failed.count >= LIVE_TRIES) return
    this.sending.add(key)
    void sender
      .live(
        { service: 'apns', token: row.token, sandbox: row.sandbox },
        { ...push, badge: this.deps.badge(row.device) },
      )
      .then(async (answer) => {
        // What it was about is Tade's word and a status: never a task, never what it said.
        this.deps.tell({ device: row.device, live: push.event, status: answer.status })
        if (answer.kind === 'sent') {
          this.failed.delete(key)
          if (push.event === 'end') {
            this.sent.delete(key)
            await this.deps.unlive(row)
          } else if (push.event === 'update') {
            this.sent.set(key, { state: push.state, at: now, token: row.token })
          }
          return
        }
        if (answer.kind === 'gone') {
          this.sent.delete(key)
          await this.deps.unlive(row)
          return
        }
        this.failed.set(key, {
          token: row.token,
          count: failed !== undefined && failed.token === row.token ? failed.count + 1 : 1,
        })
        if (answer.kind === 'refused')
          this.deps.tell(
            { device: row.device, live: push.event },
            `a Live Activity push was refused: ${answer.why}`,
          )
      })
      .catch((error: unknown) => {
        this.deps.tell(
          { device: row.device, live: push.event },
          `a Live Activity push could not be sent: ${String(error).slice(0, 160)}`,
        )
      })
      .finally(() => this.sending.delete(key))
  }
}
