import {
  type AttentionSettings,
  attentionFor,
  type Config,
  findSecret,
  IN_CONFIG,
  type Workspace,
} from '@tade/core'
import type { Waiting } from '@tade/core/pure'
import type { Outcome as LinkOutcome } from '@tade/protocol/frames'
import { ACTIVITIES_MOST, type PushAsk } from '@tade/protocol/push-tokens'
import type { From, Reach } from '@tade/web'
import {
  type ApnsKey,
  type ApnsSender,
  apnsKeyFrom,
  apnsPusher,
  appendPush,
  type Change,
  changesBetween,
  type Device,
  type DeviceTo,
  endpointAllowed,
  type Forgetting,
  type FoundNow,
  foundBetween,
  generateVapid,
  HAPPENINGS,
  type LiveItem,
  type LiveRow,
  type LiveTask,
  liveItemsOf,
  liveSendable,
  liveTaskOf,
  type Notice,
  type Noticed,
  NotThere,
  noticeable,
  noticeFor,
  type Outcome,
  oneEach,
  type Push,
  type PushCall,
  type Pusher,
  type PushTo,
  pusher,
  type RepliedNow,
  reachOf,
  readPushes,
  repliedBetween,
  repliedWas,
  repliesIn,
  rootOf,
  type Signing,
  sendable,
  signingFrom,
  type TaskIn,
  type TaskNow,
  type TaskWas,
  type TokenCall,
  type TokenRow,
  type WebPushing,
  waitingBetween,
  wasOf,
} from '@tade/web'
import { type Lines, type LinesTree, LiveLines } from './live-lines.ts'
import { LiveBeat } from './web-live.ts'

// The window's half of notifications: the signing key, the subscriptions, and
// the one thing on the beat that decides whether a phone buzzes.
//
// **Its own file because `web.ts` is the listener's lifetime** and this is a
// different subject — and because that file is at the size a file is allowed
// to be. What is here is everything only the process holding `tade.lock` can
// do: read the key out of the config, generate one, append to
// `web-pushes.jsonl`, and compare one beat's tasks against the last one's.
// Every decision is pure and is in `@tade/web` (`noticed.ts`, `endpoint.ts`,
// `pushes.ts`); every byte that leaves the machine goes through `Pusher`.
//
// ## Nothing happens while nothing is subscribed
//
// `beat` returns on its first line with notifications off, and on its second
// with nothing subscribed — so the ordinary case, which is every machine that
// never turned this on, costs one boolean and one array length every two
// seconds. The folds that build the projection are not reached and nor is the
// clock.
//
// ## Alerts are not caught up, and that is the design
//
// The transitions are between **this beat and the last one**, held in memory,
// which means a window that has just opened sends no visible alert for what
// was already true: there is no previous beat to differ from. `PUSH_IS_WHILE_OPEN`
// is the sentence and this is where it is true. A laptop that was shut overnight
// does not wake up and send six notifications about last night — what happened
// is on the page when the phone next asks, and the phone asking is free. A
// native token's icon is different: its last sent count is unknown after a
// start, so the current count goes once, silently, including nought.
//
// ## What is bounded, and why each bound is where it is
//
// - **One notification per beat per device.** `noticeFor` coalesces, so four
//   things at once is one buzz.
// - **The keys already sent** are a `Set` per device, trimmed to `KEPT_KEYS`
//   oldest-first. Unbounded it would be a task id per transition for as long
//   as the window is open; trimmed, the worst it does is send one notification
//   twice after a thousand transitions, which is the safe direction.
// - **The hour's sends** are a list of moments per device, filtered on every
//   read, so the budget cannot be a leak either.
// - **Alert retries are paced by transitions.** A `later` is dropped and its
//   key is *not* marked, so the next transition on that task notifies. `TRIES`
//   bounds how many times one device's alert send may fail before it is left
//   alone until it subscribes again. Badge-only updates carry no alert: a new
//   count goes at once, while a failed count backs off and is never given up.
// - **A `410` is acted on once**: the row is written `gone at the push
//   service` and the fold stops handing it over, so a dead endpoint is not
//   posted to on the next beat.

/** How many sent keys are remembered per device. */
const KEPT_KEYS = 200

/**
 * How many failures in a row one device gets before it is left alone.
 *
 * Small on purpose. Each failure is a POST to somebody else's service, and the
 * thing that clears the count is a send that worked — so a service having a
 * bad ten minutes costs three requests, not one every two seconds. Left alone
 * means *until the phone subscribes again*, which is what a page does when
 * somebody opens it.
 */
export const TRIES = 3

/** The first wait after a failed badge send; each failure doubles it, up to the cap. */
export const BADGE_RETRY_FIRST_MS = 15_000
/** The longest badge retry wait. The cap paces retries; it never stops them. */
export const BADGE_RETRY_MAX_MS = 5 * 60_000

function badgeRetryAfter(failures: number): number {
  return Math.min(BADGE_RETRY_MAX_MS, BADGE_RETRY_FIRST_MS * 2 ** (failures - 1))
}

/** The variable the APNs key is read from first: the environment always wins (`findSecret`). */
export const APNS_KEY_ENV = 'TADE_APNS_KEY'

/** What is said once where a phone's app is registered and this machine holds no APNs key. */
export const NO_APNS_KEY =
  'a phone’s app is registered for notifications and Live Activities, but this machine has no APNs key, so nothing reaches it while the app is closed'

/** Whether a row and a subscription are the same one: the endpoint and both keys. */
export function sameSubscription(row: PushCall, call: PushCall): boolean {
  return row.endpoint === call.endpoint && row.p256dh === call.p256dh && row.auth === call.auth
}

/** What the push half needs of the rest of the window. Accessors, every one. */
export interface Pushes {
  /**
   * Where Tade's home is.
   *
   * An accessor like everything else here, and not because it moves: nothing
   * in this object is read before something asks it to, which is what lets the
   * away subject build this half in its constructor and cost nothing.
   */
  home: () => string
  /** The window's own config, read **at the beat**: a setting turned off counts. */
  config: () => Config
  /** The limits, out of the person's own two settings (`attentionFor`). */
  attention: () => AttentionSettings
  /** The tasks as the projection has them this beat. */
  tasks: () => readonly TaskNow[]
  /**
   * What the automations have found, newest last, each with whether it is
   * loud (`findingLoud`): a quiet one is read and never sent. None where not given.
   */
  found?: () => readonly FoundNow[]
  /**
   * Each thread's newest reply, whether it tells and whether somebody is
   * looking at it (`repliedBetween`): none where not given.
   */
  replied?: () => readonly RepliedNow[]
  /** The same tasks as a Live Activity reads them (`liveTaskOf`): none where not given. */
  liveTasks?: () => readonly LiveTask[]
  /**
   * How many lines each of the tasks a device follows with a Live Activity
   * has added and removed, as far as it has been counted (`LiveLines`): asked
   * each beat with those tasks alone. None where not given.
   */
  liveLines?: (followed: ReadonlySet<string>) => ReadonlyMap<string, Lines>
  /**
   * What waits on the person, as the summary Live Activity and a notification
   * say it (`liveItemsOf`): the Inbox's own items, in its order. Every paired
   * device reads this same Inbox (`reach.ts`). None where not given.
   */
  liveItems?: () => readonly LiveItem[]
  /** The address of an item files come with, by its key (a card, a document), or null. */
  address?: (key: string) => string | null
  /**
   * Whether this Away is served behind a Tade Server's address, where the
   * server's own devices are pushed to whatever this home's `surfaces.web`
   * says of a listener — a held Tade leaves that off.
   */
  served?: () => boolean
  /** The paired devices as they are **now**, so a phone signed out counts. */
  devices: () => readonly { id: string; revoked: string | null }[]
  /**
   * This device's reading, or null for one that is no longer paired. Every
   * paired device is the person's own and is told about every project.
   */
  reach: (device: string) => Reach | null
  /**
   * The page a notification to this device opens (`rootOf` its host), or
   * null where it is no longer paired — then the message is the three fields
   * alone.
   */
  opens?: (device: string) => string | null
  /** When somebody last typed in the window, or null where nothing says. */
  lastInputAt: () => number | null
  /** Write one setting, through the one door that writes one. */
  writeKey: (key: string, value: string, was: string) => Promise<void>
  /** One line for the journal. Never throws, never blocks a beat. */
  tell: (
    told:
      | { type: 'web_subscribed' | 'web_pushed'; detail: Record<string, string | number | boolean> }
      | {
          type: 'warning'
          detail: { message: string } & Record<string, string | number | boolean>
        },
  ) => void
  now: () => number
  /** The local hour, so the same inputs give the same answer. */
  localHour?: () => number
  /** What sends one. The real one unless a test hands over a scripted one. */
  pusher?: (signing: Signing) => Pusher
  /** What sends one to a native app's token. The real one unless a test hands over another. */
  apns?: (key: ApnsKey) => ApnsSender
  /**
   * The devices with a socket open now that post their own notifications —
   * the Mac app (`tade/1`'s `notices`) — and the door one goes down: how many
   * sockets took it, nought for none. Only ever the person's own devices with
   * a live session: a revoke ends a device's sockets (`LinkServer.revoke`).
   * Absent where nothing speaks `tade/1`.
   */
  posts?: {
    devices: () => readonly string[]
    post: (device: string, notice: Notice) => number
    /** Take away the notification of these threads' replies, read on another device. */
    clear?: (device: string, threads: readonly string[]) => void
  }
}

/** What one device's notifications have cost and come to so far. */
interface Standing {
  sentAt: number[]
  keys: string[]
  failures: number
  /** The threads the notification on it now is of, where that is replies alone: cleared once all are read. */
  replies: string[] | null
}

interface BadgeRetry {
  count: number
  failures: number
  nextAt: number
  /** The failure already written for this run, so its repeats stay quiet. */
  said: string
}

/** The last count a token was sent; null means this start has not sent it one yet. */
interface BadgeStanding {
  token: string
  sandbox: boolean
  count: number | null
  retry: BadgeRetry | null
}

/**
 * The window's notifications: the `WebPushing` half, and the beat.
 *
 * One object and not two, because the two halves share the one thing worth
 * holding: the subscriptions, read once and kept, so a beat does not read a
 * file and a subscribe does not make the next beat read one.
 */
export class WebPush {
  private readonly deps: Pushes
  private pushes: readonly Push[] = []
  /** The Live Activity tokens, read with the subscriptions (`pushes.ts`'s `live` lines). */
  private lives: readonly LiveRow[] = []
  /** Which transitions each device chose to be told about (`happenings`); absent is every one. */
  private wants = new Map<string, readonly string[]>()
  private readonly live: LiveBeat
  private signing: Signing | null = null
  /** Whether a key has been looked for yet, so a missing one is asked once. */
  private looked = false
  /** Whether a key is being generated, so two beats do not generate two. */
  private generating: Promise<void> | null = null
  private was: Map<string, TaskWas> | null = null
  /** The findings the last beat saw, by key: what a loud one is new against (`foundBetween`). */
  private foundWas: Set<string> | null = null
  /** Each thread's newest reply the last beat saw: what a new one is new against (`repliedBetween`). */
  private repliedWas: Map<string, number> | null = null
  /** The Inbox items waiting on the person the last beat saw: what a new one is new against (`waitingBetween`). */
  private itemsWas: Set<string> | null = null
  private readonly standing = new Map<string, Standing>()
  private sender: Pusher | null = null
  /** The APNs sender, and what its key was made of, so a changed key is a new sender. */
  private apnsSender: { made: string; key: ApnsKey; sender: ApnsSender } | null = null
  /** The last APNs key that would not read, so it is said once and not every beat. */
  private apnsSaid = ''
  /** Whether a phone's tokens with no APNs key to push them has been said, so it is said once. */
  private keylessSaid = false
  /** Whether all four parts of an APNs key are set, read or not: a set one that will not read says so itself. */
  private apnsSet = false
  private sendingTo = new Set<string>()
  /** Native alerts and badge-only alerts, one ordered queue per phone. */
  private readonly nativeQueue = new Map<string, Promise<void>>()
  /** Each token's last sent count and its paced failure, held for this start. */
  private readonly badges = new Map<string, BadgeStanding>()
  /** Background refreshes in flight, kept apart from the alert failure budget. */
  private readonly wakingTo = new Set<string>()
  /**
   * Devices whose row is being written off, so two beats write one line.
   *
   * `forgetOne` appends and then re-reads, and a beat arriving inside that
   * would see the same orphan again. Two identical `forgot` lines are harmless
   * — the fold reads the later one and gets the same answer — but a file that
   * grows a line every two seconds for as long as a signed-out phone's row
   * sits there is not.
   */
  private readonly forgetting = new Set<string>()
  /**
   * When each device last said its page was in front of somebody
   * (`@tade/web`'s `looking.ts`): held, never written down, and read only when
   * deciding about that one device — so it quiets what that phone is sent and
   * nothing any other device is.
   */
  private readonly lookedAt = new Map<string, number>()

  constructor(deps: Pushes) {
    this.deps = deps
    this.live = new LiveBeat({
      sender: () => (this.apnsNow() === null ? null : (this.apnsSender?.sender ?? null)),
      badge: () => this.badgeCount(),
      unlive: (row) => this.unlive(row.device, row.what, row.task),
      tell: (detail, warning) =>
        this.deps.tell(
          warning === undefined
            ? { type: 'web_pushed', detail }
            : { type: 'warning', detail: { message: warning, ...detail } },
        ),
      now: () => this.deps.now(),
    })
  }

  /** The tasks as a Live Activity reads them, the followed ones with their lines counted. */
  private liveTasks(lives: readonly LiveRow[]): readonly LiveTask[] {
    const tasks = this.deps.liveTasks?.() ?? []
    const followed = new Set(lives.flatMap((one) => (one.task === null ? [] : [one.task])))
    const lines = this.deps.liveLines?.(followed)
    if (!lines || lines.size === 0) return tasks
    return tasks.map((one) => {
      const counted = lines.get(one.id)
      return counted === undefined ? one : { ...one, ...counted }
    })
  }

  /** A device's own page is in front of somebody, at `at` in this clock. */
  looking(device: string, at: number): void {
    this.lookedAt.set(device, Math.max(this.lookedAt.get(device) ?? at, at))
  }

  /** Read what is subscribed. Called once, when the listener comes up. */
  async open(): Promise<void> {
    const read = await readPushes(this.deps.home())
    this.pushes = read.pushes
    this.lives = read.lives
    this.wants = new Map(read.wants.map((one) => [one.device, one.wants]))
    if (read.skipped > 0) {
      this.deps.tell({
        type: 'warning',
        detail: {
          message: `${read.skipped} line(s) of the notification list could not be read`,
        },
      })
    }
  }

  /**
   * The VAPID public key, or empty where there is none yet.
   *
   * **Read every time rather than kept, and the reason is the revocation
   * lever**: clearing the key in Settings mints a new one, so a page that
   * asked yesterday has to be able to be told about today's. The read is one
   * `findSecret` over an object the window already holds.
   */
  key(): string {
    // **The setting first**, so turning notifications off stops the page being
    // offered a key within a beat. The route table was built when the listener
    // came up and cannot be unbuilt, so without this a phone would go on being
    // shown a control whose only possible outcome is a refusal — and a control
    // nothing could carry out is a control nobody can explain.
    if (!this.on()) return ''
    const signing = this.signingNow()
    return signing === null ? '' : signing.publicKey
  }

  /** The half the listener is handed, where a person turned notifications on. */
  half(): WebPushing {
    return {
      // Read at the call, never cached: a person who turned notifications off
      // a second ago meant it.
      unlocked: () => this.on(),
      subscribe: (call, from) => this.subscribe(call, from),
      register: (call, from) => this.register(call, from),
      forget: (from) => this.forget(from),
    }
  }

  /**
   * One beat: what changed, whether it is worth a notification, and the sends.
   *
   * **Nothing at all while nothing is subscribed**, which is the ordinary
   * case: two reads and a return. Nothing here awaits — the sends are started
   * and the beat goes on, because the window draws on this thread and a push
   * service is somebody else's latency.
   */
  beat(): void {
    // The devices that post their own, down the socket they hold open now —
    // a session there is a device paired and not revoked, which the protocol
    // asks at every hello and ends at a revoke — decided exactly as a push to
    // them would be: no key, no push service between.
    // Whose they are is the door's to say (`posts.devices`): a laptop's own
    // link, or a Tade Server's sockets for this person alone.
    const posting = this.posts() ? [...(this.deps.posts?.devices() ?? [])] : []
    if (!this.on()) {
      // Turned off: no push, no Live Activity — and with nobody posting, the
      // last beat's facts go too, so turning it back on starts from *now*
      // rather than notifying about an hour nobody was told about. Posting
      // alone (`this_mac`, no shell to push to) touches no subscription.
      this.live.reset()
      this.postAll(posting)
      return
    }
    const devices = this.deps.devices()
    const live = sendable([...this.pushes], devices)
    const lives = liveSendable([...this.lives], devices)
    this.forgetOrphans([...new Set([...live.orphaned, ...lives.orphaned])])
    this.sayKeyless(live.pushes.some((one) => one.service !== 'web') || lives.lives.length > 0)
    // The Live Activities first: a phone may follow agents with no
    // notifications, and nothing below returns before them.
    // With nothing to push to, the live half still counts the beat (no folds
    // read), so an activity the phone starts next is one started, not caught up.
    if (lives.lives.length === 0) this.live.beat([], [], false)
    else
      this.live.beat(
        lives.lives,
        this.liveTasks(lives.lives),
        this.deps.config().surfaces.web.push_details,
        this.deps.liveItems?.() ?? [],
      )
    if (live.pushes.length === 0 && posting.length === 0) {
      this.was = null
      this.foundWas = null
      this.repliedWas = null
      this.itemsWas = null
      return
    }
    // A key is needed before a browser can be sent anything, and generating
    // one is a config write: started once, awaited by nobody, and the beat
    // that follows it is the one that sends. A native app's token needs the
    // team's APNs key instead, which is pasted rather than minted — and with
    // none, those rows are passed over and nothing fails.
    const signed = this.signingNow() !== null
    if (!signed && live.pushes.some((one) => one.service === 'web')) this.mint()
    const apns = live.pushes.some((one) => one.service !== 'web') && this.apnsNow() !== null
    const reachable = live.pushes.filter((one) => (one.service === 'web' ? signed : apns))
    if (reachable.length === 0 && posting.length === 0) return
    const { changes, answered, read } = this.changesNow()
    this.clearRead(reachable, posting, read)
    for (const push of reachable) {
      // A silent refresh is not an alert: it is not spent against the
      // presence, quiet-hours or hourly limits, and it needs no Live Activity.
      if (answered && push.service !== 'web') void this.wakeOne(push)
      if (push.service === 'web') void this.tellOne(push, changes)
      else this.nativeOne(push, changes)
    }
    if (changes.length > 0) for (const device of posting) this.postOne(device, changes)
  }

  /**
   * One device that posts its own notifications, told down its open socket
   * (`tade/1`'s `notice`): the same decision a push to it would be, by the
   * same limits — presence, quiet hours, the hourly budget and each thing
   * once — kept per device beside its push's. Nothing awaited: the frame is
   * written to the socket and that is the send. A device whose socket closed
   * between the list and the send took nothing, so nothing is marked told.
   */
  private postOne(device: string, changes: readonly Change[]): void {
    const posts = this.deps.posts
    if (posts === undefined) return
    const standing = this.standingOf(device)
    const decided = this.decide(device, changes, standing)
    if (!decided.send) return
    if (posts.post(device, decided.notice) === 0) return
    this.marked(standing, decided.keys)
    this.deps.tell({
      type: 'web_pushed',
      detail: {
        device,
        about: decided.keys.map((key) => key.split('\n')[1] ?? '').join(' '),
        changes: decided.keys.length,
        via: 'socket',
      },
    })
  }

  /** A beat that only posts: the changes since the last, to every device that posts its own. */
  private postAll(posting: readonly string[]): void {
    if (posting.length === 0) {
      this.was = null
      this.foundWas = null
      this.repliedWas = null
      this.itemsWas = null
      return
    }
    const { changes, read } = this.changesNow()
    this.clearRead([], posting, read)
    if (changes.length === 0) return
    for (const device of posting) this.postOne(device, changes)
  }

  /**
   * What changed since the last beat: the tasks' transitions, the loud
   * findings that are new (`foundBetween`), and whether an Inbox item stopped
   * waiting. A finding that only tells raises its thread's count and is never
   * here. The first beat has nothing to differ from, so it learns what is
   * there and says nothing: silence, deliberately.
   */
  private changesNow(): { changes: Change[]; answered: boolean; read: ReadonlySet<string> } {
    const tasks = this.deps.tasks()
    const found = this.deps.found?.() ?? []
    const before = this.was
    const foundBefore = this.foundWas
    const replied = this.deps.replied?.() ?? []
    const repliedBefore = this.repliedWas
    const items = this.deps.liveItems?.() ?? []
    const itemsBefore = this.itemsWas
    const keys = new Set(items.map((one) => one.key))
    // Usually an answer; withdrawal or Later also needs the phone to draw
    // what waits now rather than leave the old card on its Lock Screen.
    const answered =
      before !== null && itemsBefore !== null && [...itemsBefore].some((key) => !keys.has(key))
    this.was = new Map(tasks.map((task) => [task.id, wasOf(task)]))
    this.foundWas = new Set(found.map((one) => one.key))
    this.repliedWas = repliedWas(replied)
    this.itemsWas = keys
    const read = new Set(replied.filter((one) => one.read).map((one) => one.thread))
    if (before === null) return { changes: [], answered: false, read }
    // Every Inbox item that began to wait on the person is news of its own
    // kind — a `tade_ask` question names no task, so no task's transition
    // ever told it — and an item on a task is that task's one notice.
    return {
      changes: oneEach([
        ...changesBetween(before, tasks),
        ...waitingBetween(itemsBefore, items),
        ...foundBetween(foundBefore, found),
        ...repliedBetween(repliedBefore, replied),
      ]),
      answered,
      read,
    }
  }

  /**
   * Take a notification of replies away from each device once every thread it is of was read, on
   * any of them: down the socket of one that posts its own, and by a silent push to a native app.
   * A browser may be sent nothing that draws nothing, so there it is its open page's to do.
   */
  private clearRead(
    pushes: readonly Push[],
    posting: readonly string[],
    read: ReadonlySet<string>,
  ): void {
    const gone = (device: string): string[] | null => {
      const { replies } = this.standingOf(device)
      return replies?.every((thread) => read.has(thread)) ? replies : null
    }
    for (const device of posting) {
      const threads = gone(device)
      if (threads === null) continue
      this.deps.posts?.clear?.(device, threads)
      this.standingOf(device).replies = null
    }
    for (const push of pushes) {
      const threads = gone(push.device)
      // One refresh at a time: with one still out, the next beat clears it.
      if (threads === null || push.service === 'web' || this.wakingTo.has(push.device)) continue
      this.standingOf(push.device).replies = null
      // A push service keeps what it is handed, so it is told a thread only where details are on.
      void this.wakeOne(push, this.deps.config().surfaces.web.push_details ? threads : [])
    }
  }

  /** Whether one device is told about these changes, by every limit a notification has. */
  private decide(device: string, changes: readonly Change[], standing: Standing): Noticed {
    const now = this.deps.now()
    return noticeFor([...changes], {
      now,
      settings: this.deps.attention(),
      sentInLastHour: this.inLastHour(standing, now),
      // A keypress at a screen of theirs quiets every device; this device's
      // own page in front of somebody quiets this one alone.
      lastInputAt: newest(this.deps.lastInputAt(), this.lookedAt.get(device) ?? null),
      localHour: this.deps.localHour?.() ?? new Date(now).getHours(),
      // The setting alone: every paired device reads what work is called.
      details: this.deps.config().surfaces.web.push_details,
      already: new Set(standing.keys),
      // What this device chose to be told about, where it chose.
      ...this.wantsFor(device),
    })
  }

  /** This device's choice as `noticeFor` reads it: nothing where it never chose. */
  private wantsFor(device: string): { wants?: ReadonlySet<string> } {
    const chose = this.wants.get(device)
    return chose === undefined ? {} : { wants: new Set(chose) }
  }

  /**
   * Which transitions this device is told about, for the `settings` read:
   * its own choice, or every one where it never chose.
   */
  happeningsOf(device: string): readonly string[] {
    return this.wants.get(device) ?? HAPPENINGS
  }

  /**
   * A notice a phone is sent with the Inbox item it names, where it names one
   * task (`opens`, which is only with `push_details` on) and that task waits
   * on the person: its words and its answers, never a generic sentence.
   */
  private withItem(notice: Notice): Notice & { item?: LiveItem } {
    const items = this.deps.liveItems?.() ?? []
    // The one item the notice is about, by its key: a question nobody's task put has no address.
    if (notice.about !== undefined) {
      const item = items.find((one) => one.key === notice.about)
      return item === undefined ? notice : { ...notice, item }
    }
    if (notice.opens === undefined) return notice
    const task = notice.opens
      .replace(/^\/t\//, '')
      .split('/')
      .map(decodeURIComponent)
      .join('/')
    const item = items.find((one) => one.task === task)
    return item === undefined ? notice : { ...notice, item }
  }

  /** How many Inbox items wait on the person: the number every paired device's icon carries. */
  private badgeCount(): number {
    return (this.deps.liveItems?.() ?? []).length
  }

  /** A browser's notice about an item files come with opens that card, never its conversation. */
  private addressed(notice: Notice): Notice {
    const at = notice.about === undefined ? null : (this.deps.address?.(notice.about) ?? null)
    return at === null ? notice : { ...notice, opens: at }
  }

  /** A send that went: counted against the hour, and its keys never sent again. */
  private marked(standing: Standing, keys: readonly string[]): void {
    standing.failures = 0
    standing.sentAt.push(this.deps.now())
    standing.keys.push(...keys)
    // One tag: this notification took the place of the last, whatever that one was of.
    standing.replies = repliesIn(keys)
    if (standing.keys.length > KEPT_KEYS) {
      standing.keys = standing.keys.slice(standing.keys.length - KEPT_KEYS)
    }
  }

  /**
   * One native phone's alert and badge update, serialized with its neighbours.
   * An earlier request must never land after a later count: APNs collapse ids
   * do not order requests that are already in flight.
   */
  private nativeOne(push: TokenRow, changes: readonly Change[]): void {
    if (!this.currentNative(push)) return
    const device = push.device
    // Unknown until an alert or a badge send succeeds. The alert below gets
    // first chance to carry the count; badgeOne supplies it otherwise.
    this.badgeStanding(push)
    const before = this.nativeQueue.get(device) ?? Promise.resolve()
    const next = before
      .then(() => this.nativeBeat(push, changes))
      .catch((error: unknown) => {
        this.deps.tell({
          type: 'warning',
          detail: {
            message: `a native push could not be sent: ${String(error).slice(0, 160)}`,
            device,
          },
        })
      })
    this.nativeQueue.set(device, next)
    void next.then(() => {
      if (this.nativeQueue.get(device) === next) this.nativeQueue.delete(device)
    })
  }

  /** The alert first, then the count if that alert did not carry it. */
  private async nativeBeat(push: TokenRow, changes: readonly Change[]): Promise<void> {
    if (!this.on() || !this.currentNative(push)) return
    await this.tellOne(push, changes)
    await this.badgeOne(push)
  }

  /** Whether this is still the phone's paired, live token, rather than a queued old one. */
  private currentNative(push: TokenRow): boolean {
    if (this.deps.reach(push.device) === null) return false
    const held = this.pushes.find((one) => one.device === push.device)
    return (
      held !== undefined &&
      held.forgotten === null &&
      held.service === push.service &&
      'token' in held &&
      held.token === push.token &&
      held.sandbox === push.sandbox
    )
  }

  /** The token's state, made unknown when this start first sees that token. */
  private badgeStanding(push: TokenRow): BadgeStanding {
    const held = this.badges.get(push.device)
    if (held !== undefined && held.token === push.token && held.sandbox === push.sandbox) {
      return held
    }
    const made: BadgeStanding = {
      token: push.token,
      sandbox: push.sandbox,
      count: null,
      retry: null,
    }
    this.badges.set(push.device, made)
    return made
  }

  /** Record a count only while the token that carried it is still the current one. */
  private markBadge(push: TokenRow, count: number): void {
    if (!this.currentNative(push)) return
    const held = this.badgeStanding(push)
    held.count = count
    held.retry = null
  }

  /**
   * Everything one device is told about, or nothing with a reason.
   *
   * The reason is kept out of the journal where it is one of the four ordinary
   * ones — at the keyboard, quiet hours, the budget, already sent — because a
   * line per beat per device for *nothing happened* is a journal of the clock.
   * What is written down is a send, and a failure.
   */
  private async tellOne(push: Push, changes: readonly Change[]): Promise<void> {
    const device = push.device
    // **One send at a time per device.** A beat that arrives while the last
    // one is still in flight would otherwise send the same notification twice
    // — the keys are not marked until the answer comes back.
    if (this.sendingTo.has(device)) return
    const standing = this.standingOf(device)
    if (standing.failures >= TRIES) return
    const reach = this.deps.reach(device)
    // A device that could not be read is a device that is no longer paired,
    // and `sendable` will say so on the next beat. Nothing is sent to one in
    // the meantime.
    if (reach === null) return
    if (changes.length === 0) return
    const decided = this.decide(device, changes, standing)
    if (!decided.send) return
    this.sendingTo.add(device)
    try {
      await this.send(push, decided.notice, decided.keys, standing)
    } finally {
      this.sendingTo.delete(device)
    }
  }

  /**
   * A silent refresh for a phone whose Inbox item stopped waiting. This is
   * independent of the alert sender's failure count: a broken alert must not
   * leave the phone's widgets and activities stale as well.
   */
  private async wakeOne(push: Push, read?: readonly string[]): Promise<void> {
    if (push.service === 'web' || this.wakingTo.has(push.device)) return
    if (this.deps.reach(push.device) === null) return
    this.wakingTo.add(push.device)
    try {
      const to: DeviceTo = { service: push.service, token: push.token, sandbox: push.sandbox }
      const answer = await this.apnsSenderNow().background(to, this.badgeCount(), read)
      if (answer.kind === 'sent') {
        this.deps.tell({
          type: 'web_pushed',
          detail: { device: push.device, background: true, status: answer.status },
        })
        return
      }
      if (answer.kind === 'gone') {
        await this.forgetOne(push.device, 'gone at the push service')
        this.deps.tell({
          type: 'web_pushed',
          detail: { device: push.device, background: true, status: answer.status, why: answer.why },
        })
        return
      }
      this.deps.tell(
        answer.kind === 'refused'
          ? {
              type: 'warning',
              detail: {
                message: `a background refresh was refused: ${answer.why}`,
                device: push.device,
              },
            }
          : {
              type: 'web_pushed',
              detail: {
                device: push.device,
                background: true,
                status: answer.status,
                why: answer.why,
              },
            },
      )
    } catch (error) {
      this.deps.tell({
        type: 'warning',
        detail: {
          message: `a background refresh could not be sent: ${String(error).slice(0, 160)}`,
          device: push.device,
        },
      })
    } finally {
      this.wakingTo.delete(push.device)
    }
  }

  /**
   * A badge-only alert for a count no visible alert carried. It is independent
   * of presence, quiet hours, the hourly budget and the alert failure budget.
   * A token's first count is unknown, so it goes once even when it is nought.
   * A failed count backs off; a changed count never waits for the old one.
   */
  private async badgeOne(push: TokenRow): Promise<void> {
    if (!this.on() || !this.currentNative(push)) return
    const count = this.badgeCount()
    const held = this.badgeStanding(push)
    if (held.count === count) {
      held.retry = null
      return
    }
    const retry = held.retry
    if (retry !== null) {
      if (retry.count !== count) {
        // A new count is never held behind the old count's backoff.
        held.retry = null
      } else if (this.deps.now() < retry.nextAt) {
        return
      }
    }
    try {
      const to: DeviceTo = { service: push.service, token: push.token, sandbox: push.sandbox }
      const answer = await this.apnsSenderNow().badge(to, count)
      if (answer.kind === 'sent') {
        this.markBadge(push, count)
        this.deps.tell({
          type: 'web_pushed',
          detail: { device: push.device, badge: count, status: answer.status },
        })
        return
      }
      if (answer.kind === 'gone') {
        await this.forgetOne(push.device, 'gone at the push service')
        this.deps.tell({
          type: 'web_pushed',
          detail: { device: push.device, badge: count, status: answer.status, why: answer.why },
        })
        return
      }
      const signature = `${answer.kind}:${answer.status}:${answer.why}`
      if (!this.badgeFailed(push, held, count, signature)) return
      this.deps.tell(
        answer.kind === 'refused'
          ? {
              type: 'warning',
              detail: {
                message: `a badge update was refused: ${answer.why}`,
                device: push.device,
                badge: count,
              },
            }
          : {
              type: 'web_pushed',
              detail: {
                device: push.device,
                badge: count,
                status: answer.status,
                why: answer.why,
              },
            },
      )
    } catch (error) {
      const message = String(error).slice(0, 160)
      if (!this.badgeFailed(push, held, count, `threw:${message}`)) return
      this.deps.tell({
        type: 'warning',
        detail: {
          message: `a badge update could not be sent: ${message}`,
          device: push.device,
          badge: count,
        },
      })
    }
  }

  /** Pace one failed count and say only the first failure of an identical run. */
  private badgeFailed(
    push: TokenRow,
    held: BadgeStanding,
    count: number,
    signature: string,
  ): boolean {
    if (!this.currentNative(push) || this.badges.get(push.device) !== held) return false
    const previous = held.retry
    const same = previous?.count === count && previous.said === signature
    const failures = previous?.count === count ? previous.failures + 1 : 1
    held.retry = {
      count,
      failures,
      nextAt: this.deps.now() + badgeRetryAfter(failures),
      said: signature,
    }
    return !same
  }

  /** One notification, and what its answer means for the subscription. */
  private async send(
    push: Push,
    notice: Notice,
    keys: readonly string[],
    standing: Standing,
  ): Promise<void> {
    let answer: Awaited<ReturnType<Pusher['send']>>
    try {
      if (push.service === 'web') {
        const to: PushTo = {
          endpoint: push.endpoint,
          p256dh: push.p256dh,
          auth: push.auth,
          opens: this.deps.opens?.(push.device) ?? null,
        }
        answer = await this.senderNow().send(to, this.addressed(notice))
      } else {
        const to: DeviceTo = { service: push.service, token: push.token, sandbox: push.sandbox }
        const withBadge = { ...this.withItem(notice), badge: this.badgeCount() }
        answer = await this.apnsSenderNow().send(to, withBadge)
        if (answer.kind === 'sent') this.markBadge(push, withBadge.badge)
      }
    } catch (error) {
      // A sender that threw is a failure like any other and never a reason a
      // beat throws: the window draws on this thread.
      standing.failures++
      this.deps.tell({
        type: 'warning',
        detail: {
          message: `a notification could not be sent: ${String(error).slice(0, 160)}`,
          device: push.device,
        },
      })
      return
    }
    if (answer.kind === 'sent') {
      // **Marked only once it is sent.** Marking before would make a service
      // that was down the thing that silenced a transition for ever.
      this.marked(standing, keys)
      this.deps.tell({
        type: 'web_pushed',
        detail: {
          device: push.device,
          // What it was about, as Tade's own words and a count. Never the
          // body, never a task.
          about: keys.map((key) => key.split('\n')[1] ?? '').join(' '),
          changes: keys.length,
          status: answer.status,
        },
      })
      return
    }
    if (answer.kind === 'gone') {
      await this.forgetOne(push.device, 'gone at the push service')
      this.deps.tell({
        type: 'web_pushed',
        detail: { device: push.device, status: answer.status, why: answer.why },
      })
      return
    }
    standing.failures++
    this.deps.tell(
      answer.kind === 'refused'
        ? {
            type: 'warning',
            detail: { message: `a notification was refused: ${answer.why}`, device: push.device },
          }
        : {
            type: 'web_pushed',
            detail: { device: push.device, status: answer.status, why: answer.why },
          },
    )
  }

  /** What this device may be told now: a row written under its own id. */
  private async subscribe(call: PushCall, from: From): Promise<Outcome> {
    const device = deviceOf(from)
    if (!this.paired(device)) throw new NotThere('that device is no longer paired')
    const checked = endpointAllowed(call.endpoint)
    // Checked here as well as at the parse and at the send, because this is
    // the moment the row is written and the setting could have moved.
    if (!checked.ok) throw new NotThere(`that endpoint ${checked.why}`)
    // **The same subscription again is a visit, not a change.** The page sends
    // what its browser holds every time it is opened (`push.js`'s `resend`),
    // so a row is written only where the endpoint or a key moved — a browser
    // that renewed one without saying so, which iOS does. A visit still says
    // the phone is alive, so a device left alone after `TRIES` failures is
    // tried again; what it was already told stays told.
    const held = this.pushes.find((one) => one.device === device && one.forgotten === null)
    if (held !== undefined && held.service === 'web' && sameSubscription(held, call)) {
      const standing = this.standing.get(device)
      if (standing !== undefined) standing.failures = 0
      return { did: false, rev: '', said: `is told through ${checked.host}, as it was` }
    }
    await appendPush(this.deps.home(), {
      kind: 'subscribed',
      device,
      at: new Date(this.deps.now()).toISOString(),
      endpoint: call.endpoint,
      p256dh: call.p256dh,
      auth: call.auth,
    })
    await this.reread()
    // A fresh subscription clears whatever the last one's failures were: a
    // phone that asked again is a phone whose endpoint may well be new.
    this.standing.delete(device)
    return { did: true, rev: '', said: `will be told through ${checked.host}` }
  }

  /**
   * A native app's device token, written under the device that asked — the
   * same row, binding and lifetime as a browser's subscription, and the one
   * that replaces it: a device is told one way.
   */
  private async register(call: TokenCall, from: From): Promise<Outcome> {
    const device = deviceOf(from)
    if (!this.paired(device)) throw new NotThere('that device is no longer paired')
    const said = `APNs${call.sandbox ? ' (sandbox)' : ''}`
    const held = this.pushes.find((one) => one.device === device && one.forgotten === null)
    // The app sends its token every launch: the same one again is a visit.
    if (
      held !== undefined &&
      held.service === call.service &&
      held.token === call.token &&
      held.sandbox === call.sandbox
    ) {
      const standing = this.standing.get(device)
      if (standing !== undefined) standing.failures = 0
      return { did: false, rev: '', said: `is told through ${said}, as it was` }
    }
    await appendPush(this.deps.home(), {
      kind: 'registered',
      device,
      at: new Date(this.deps.now()).toISOString(),
      service: call.service,
      token: call.token,
      sandbox: call.sandbox,
    })
    await this.reread()
    this.standing.delete(device)
    return { did: true, rev: '', said: `will be told through ${said}` }
  }

  /**
   * Where a phone's app asks to be pushed, over `tade/1` (`push-tokens.ts`):
   * written under `device`, the one whose session asked, and nobody else —
   * or why not, in words. The same rows, binding and lifetime as Away's own
   * `register`, so a device revoked anywhere is pushed nothing.
   */
  async asked(device: string, ask: PushAsk): Promise<LinkOutcome | string> {
    if (!this.on()) return 'notifications are off on this machine (surfaces.web.push)'
    const from: From = { how: 'remote', device }
    try {
      if (ask.kind === 'register') return await this.register(ask, from)
      if (ask.kind === 'forget') return await this.forget(from)
      if (!this.paired(device)) return 'that device is no longer paired'
      if (ask.kind === 'happenings') return await this.chose(device, ask.wants)
      const what = ask.kind === 'start' ? 'start' : 'activity'
      const task = ask.kind === 'start' ? null : ask.task
      if (ask.kind === 'ended') {
        const had = this.lives.some(
          (one) => one.device === device && one.what === 'activity' && one.task === task,
        )
        if (had) await this.unlive(device, 'activity', task)
        return { did: had, rev: '', said: had ? 'that activity is let go' : 'no such activity' }
      }
      const held = this.lives.find(
        (one) => one.device === device && one.what === what && one.task === task,
      )
      // The app says its tokens each launch: the same one again is a visit.
      if (held !== undefined && held.token === ask.token && held.sandbox === ask.sandbox)
        return { did: false, rev: '', said: 'is pushed as it was' }
      if (
        held === undefined &&
        what === 'activity' &&
        new Set(
          this.lives
            .filter((one) => one.device === device && one.what === 'activity')
            .map((one) => one.task),
        ).size >= ACTIVITIES_MOST
      )
        return `a phone follows at most ${ACTIVITIES_MOST} activities at once`
      await appendPush(this.deps.home(), {
        kind: 'live',
        device,
        at: new Date(this.deps.now()).toISOString(),
        what,
        task,
        token: ask.token,
        sandbox: ask.sandbox,
      })
      await this.reread()
      return {
        did: true,
        rev: '',
        said:
          what === 'start' ? 'may be shown what works and waits' : 'its activity will be pushed',
      }
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  }

  /**
   * Which transitions this device is told about, its own choice and nobody
   * else's: written under the device whose session asked. The same choice
   * again is a visit.
   */
  private async chose(device: string, wants: readonly string[]): Promise<LinkOutcome> {
    const ordered = HAPPENINGS.filter((what) => wants.includes(what))
    const held = this.happeningsOf(device)
    if (held.length === ordered.length && held.every((what, at) => what === ordered[at]))
      return { did: false, rev: '', said: 'is told about the same as it was' }
    await appendPush(this.deps.home(), {
      kind: 'happenings',
      device,
      at: new Date(this.deps.now()).toISOString(),
      wants: ordered,
    })
    await this.reread()
    return {
      did: true,
      rev: '',
      said:
        ordered.length === 0 ? 'will be told about nothing' : `will be told: ${ordered.join(', ')}`,
    }
  }

  /** Every token this device would be pushed to now: none for one revoked, signed out or forgotten. */
  tokensFor(device: string): string[] {
    const devices = this.deps.devices()
    const alerts: string[] = []
    for (const one of sendable([...this.pushes], devices).pushes)
      if (one.device === device && one.service !== 'web') alerts.push(one.token)
    const lives = liveSendable([...this.lives], devices).lives.filter(
      (one) => one.device === device,
    )
    return [...alerts, ...lives.map((one) => one.token)]
  }

  /** One Live Activity token let go, and the kept list brought up to date. */
  private async unlive(
    device: string,
    what: 'start' | 'activity',
    task: string | null,
  ): Promise<void> {
    await appendPush(this.deps.home(), {
      kind: 'unlive',
      device,
      at: new Date(this.deps.now()).toISOString(),
      what,
      task,
    })
    await this.reread()
  }

  /** This device's own subscription, forgotten. There is no other it could name. */
  private async forget(from: From): Promise<Outcome> {
    const device = deviceOf(from)
    const had =
      this.pushes.some((one) => one.device === device && one.forgotten === null) ||
      this.lives.some((one) => one.device === device)
    if (!had) return { did: false, rev: '', said: 'was not being told' }
    await this.forgetOne(device, 'taken back on the device')
    return { did: true, rev: '', said: 'will not be told' }
  }

  /** One row written `forgot`, and the kept list brought up to date. */
  private async forgetOne(device: string, why: Forgetting): Promise<void> {
    await appendPush(this.deps.home(), {
      kind: 'forgot',
      device,
      at: new Date(this.deps.now()).toISOString(),
      why,
    })
    this.standing.delete(device)
    this.badges.delete(device)
    await this.reread()
    this.deps.tell({ type: 'web_subscribed', detail: { device, tool: 'forget', state: why } })
  }

  /**
   * A subscription whose device is gone, written down rather than left.
   *
   * The one case where the two files disagree, and it is answered rather than
   * worked around at every read: signing a phone out already stops its
   * notifications (`sendable` refuses the row), and this is the row being told
   * so, so that the next reader does not have to work out what it means.
   */
  private forgetOrphans(devices: readonly string[]): void {
    for (const device of devices) {
      if (this.forgetting.has(device)) continue
      this.forgetting.add(device)
      void this.forgetOne(device, 'signed out')
        .catch(() => {
          // A row that could not be written is a row that stays and is refused
          // again next beat: tidy, and never a beat that threw.
        })
        .finally(() => this.forgetting.delete(device))
    }
  }

  /** The subscriptions again, after one was written. */
  private async reread(): Promise<void> {
    const read = await readPushes(this.deps.home())
    this.pushes = read.pushes
    this.lives = read.lives
    this.wants = new Map(read.wants.map((one) => [one.device, one.wants]))
  }

  /** Whether notifications are on, out of the config the window holds now. */
  private on(): boolean {
    const web = this.deps.config().surfaces.web
    // Behind a Tade Server the listener is the server's, so only the push
    // switch is this home's to say.
    if (this.deps.served?.() === true) return web.push
    // The same three keys `surfaceOf` reads, and in the same order: a
    // notification is delivered to a service worker, and there is no worker
    // without the shell.
    return web.enabled && web.install && web.push
  }

  /**
   * Whether a device that posts its own is told anything: `push`, read off the
   * config the window holds now, with something listening for it — the away
   * view, or the Mac app's loopback alone (`this_mac`). Not `install`: a
   * notice goes down a socket the device opened, to no worker of a shell.
   */
  private posts(): boolean {
    const web = this.deps.config().surfaces.web
    if (this.deps.served?.() === true) return web.push
    return (web.enabled || web.this_mac) && web.push
  }

  private paired(device: string): boolean {
    return this.deps.devices().some((one) => one.id === device && one.revoked === null)
  }

  /**
   * The key, out of the environment first and the config under it.
   *
   * `findSecret` and not a read of the field, which is the one rule every key
   * in Tade goes through: the environment always wins, and no surface may
   * disagree with another about which of the two is live. A key that is not a
   * valid scalar for P-256 is **not** a key — somebody pasted something — and
   * it is said once rather than throwing on every beat.
   */
  private signingNow(): Signing | null {
    const found = findSecret({
      settings: this.deps.config().surfaces.web as unknown as Record<string, unknown>,
      key: 'push_key',
      env: process.env,
      variables: ['TADE_PUSH_KEY'],
    })
    if (found === null) {
      this.signing = null
      return null
    }
    if (this.signing?.privateKey === found.value) return this.signing
    try {
      this.signing = signingFrom(found.value)
      // The sender holds the key, so a key that changed is a new sender: a
      // kept one would go on signing with the key somebody just rotated away.
      this.sender = null
    } catch {
      this.signing = null
      if (!this.looked) {
        this.looked = true
        this.deps.tell({
          type: 'warning',
          detail: {
            message: `the notification signing key in ${found.from} is not a usable key — clear surfaces.web.push_key and a new one will be generated`,
          },
        })
      }
    }
    return this.signing
  }

  /**
   * Generate a key, once, and write it where every other key lives.
   *
   * Through `writeKey`, which is the one door a setting is written by: written,
   * read back, handed to everywhere a config is held, and recorded as
   * `config_changed` as `set` rather than the key itself.
   *
   * Started and not awaited, with a guard so two beats do not mint two keys —
   * which would be the worse failure, because the second would make every
   * subscription the first signed unusable.
   */
  private mint(): void {
    if (this.generating !== null) return
    // A key that is set and unreadable is not a key to replace behind
    // somebody's back: they pasted something, they have been told, and
    // clearing it is theirs.
    if (
      findSecret({
        settings: this.deps.config().surfaces.web as unknown as Record<string, unknown>,
        key: 'push_key',
        env: process.env,
        variables: ['TADE_PUSH_KEY'],
      }) !== null
    ) {
      return
    }
    this.generating = (async () => {
      try {
        const made = generateVapid()
        // Only ever minted where there is none, so it was not set.
        await this.deps.writeKey('surfaces.web.push_key', made.privateKey, 'not set')
        this.deps.tell({
          type: 'warning',
          detail: {
            message: `a notification signing key was generated and written to ${IN_CONFIG}; clearing it mints a new one and every device has to allow notifications again`,
          },
        })
      } catch (error) {
        this.deps.tell({
          type: 'warning',
          detail: {
            message: `a notification signing key could not be written: ${String(error).slice(0, 160)}`,
          },
        })
      } finally {
        this.generating = null
      }
    })()
  }

  private senderNow(): Pusher {
    const signing = this.signingNow()
    if (signing === null) throw new Error('there is no notification signing key')
    this.sender ??= (this.deps.pusher ?? ((one) => pusher({ signing: one })))(signing)
    return this.sender
  }

  /**
   * The team's APNs key, out of the environment first and the config under
   * it, or null where any of its four parts is unset — which is the ordinary
   * case and is silence. A key that is set and will not read is said once,
   * in Tade's words: `apnsKeyFrom`'s sentences never quote the key.
   */
  private apnsNow(): ApnsKey | null {
    const web = this.deps.config().surfaces.web
    const found = findSecret({
      settings: web as unknown as Record<string, unknown>,
      key: 'apns_key',
      env: process.env,
      variables: [APNS_KEY_ENV],
    })
    if (
      found === null ||
      web.apns_key_id === '' ||
      web.apns_team_id === '' ||
      web.apns_topic === ''
    ) {
      this.apnsSender = null
      this.apnsSet = false
      return null
    }
    this.apnsSet = true
    const made = [found.value, web.apns_key_id, web.apns_team_id, web.apns_topic].join('\n')
    if (this.apnsSender?.made === made) return this.apnsSender.key
    try {
      const key = apnsKeyFrom({
        keyId: web.apns_key_id,
        teamId: web.apns_team_id,
        topic: web.apns_topic,
        p8: found.value,
      })
      // The sender holds the key and its token, so a changed key is a new sender.
      const sender = (this.deps.apns ?? ((one) => apnsPusher({ key: one })))(key)
      this.apnsSender = { made, key, sender }
      return key
    } catch (error) {
      this.apnsSender = null
      if (this.apnsSaid !== made) {
        this.apnsSaid = made
        this.deps.tell({
          type: 'warning',
          detail: {
            message: `the APNs key in ${found.from} cannot be used: ${error instanceof Error ? error.message : 'it does not read'}`,
          },
        })
      }
      return null
    }
  }

  /**
   * A phone's app gave its tokens and there is no APNs key to push them with:
   * said once, in words somebody can act on, because otherwise nothing at all
   * reaches the phone while its app is closed — no alert, no Live Activity —
   * and nothing says why. Said again only after a key came and went.
   */
  private sayKeyless(tokens: boolean): void {
    if (!tokens) return
    if (this.apnsNow() !== null || this.apnsSet) {
      this.keylessSaid = false
      return
    }
    if (this.keylessSaid) return
    this.keylessSaid = true
    this.deps.tell({
      type: 'warning',
      detail: {
        message: `${NO_APNS_KEY} — set surfaces.web.apns_key (or $${APNS_KEY_ENV}), apns_key_id, apns_team_id and apns_topic`,
      },
    })
  }

  private apnsSenderNow(): ApnsSender {
    if (this.apnsNow() === null || this.apnsSender === null) {
      throw new Error('there is no APNs key')
    }
    return this.apnsSender.sender
  }

  private standingOf(device: string): Standing {
    const held = this.standing.get(device)
    if (held !== undefined) return held
    const made: Standing = { sentAt: [], keys: [], failures: 0, replies: null }
    this.standing.set(device, made)
    return made
  }

  /** How many went out in the last hour, filtered as it is read. */
  private inLastHour(standing: Standing, now: number): number {
    standing.sentAt = standing.sentAt.filter((at) => now - at < 3_600_000)
    return standing.sentAt.length
  }
}

/**
 * The device one call came from.
 *
 * A turn at the keyboard has no device and cannot reach these — there is no
 * control at the machine that subscribes a phone — so `you` is an empty id,
 * which `paired` then refuses. Said rather than asserted, because a throw here
 * would be a request answered `500`.
 */
function deviceOf(from: From): string {
  return from.how === 'remote' ? from.device : ''
}

/** What `pushFor` needs of the window beyond what `Wiring` already answers. */
export interface Pushed {
  /**
   * The projected tasks this beat, out of the collections the window already
   * built.
   *
   * Projected rows rather than the five facts a transition is made of, so the
   * seam that narrows one (`noticeable`) is in `@tade/web` beside the decision
   * it feeds — and nothing in the window has to remember which five.
   */
  tasks: () => readonly TaskIn[]
  /**
   * The thread a task's lines go to, null while the route is unread, or absent
   * where there is no router (then the task's own thread).
   */
  thread?: (task: string) => string | null | undefined
  /** What the automations found, each with whether it is loud (`foundNowOf`): none where not given. */
  found?: () => readonly FoundNow[]
  /** Each thread's newest reply, and whether it tells (`repliedNowOf`): none where not given. */
  replied?: () => readonly RepliedNow[]
  /** The paired devices as they are now, so a phone signed out counts. */
  devices: () => readonly Device[]
  /** What waits on the person, already cleaned, and this machine's name: absent where not held. */
  waiting?: () => readonly Waiting[]
  machine?: () => string
  /** The address of an item files come with, by its key (a card, a document), or null. */
  address?: (key: string) => string | null
  /** One line for the journal, through the window's own writer. */
  tell: (told: Parameters<Pushes['tell']>[0]) => void
}

/**
 * The push half, with everything it reads of the window named once.
 *
 * Here rather than in `web.ts`'s constructor for the reason `web-beat.ts` and
 * `web-halves.ts` are their own files: that one is the listener's lifetime and
 * the pairing panel, and *which of the window's values a notification is made
 * of* is a different subject — which reads as a list of accessors here instead
 * of against a nine-hundred-line class.
 *
 * Three things are read straight off `Wiring`, because they are the window's
 * and not this subject's: where Tade's home is, the config as it stands
 * **now**, and when somebody last typed. The rest is `Pushed`.
 */
export function pushFor(
  wire: {
    opts: { home: string; config: Config }
    state: { lastKeyAt: number | null }
    now: () => number
    /** The world as last looked at: where each task's tree is and what status read of it. */
    live?: { readonly world: Workspace | null } | null
  },
  deps: Pick<Pushes, 'writeKey' | 'pusher' | 'apns' | 'served' | 'posts'>,
  away: Pushed,
): WebPush {
  const config = (): Config => wire.opts.config
  const lines = new LiveLines((err) =>
    away.tell({
      type: 'warning',
      detail: {
        message: `a followed agent's lines could not be counted: ${String(err).slice(0, 160)}`,
      },
    }),
  )
  return new WebPush({
    home: () => wire.opts.home,
    config,
    // The two personal keys, through the one overlay: quiet hours and an
    // hourly budget are facts about the person, and a second reading of them
    // with its own fallbacks is the drift `attention.ts` is kept in one piece
    // to prevent.
    attention: () => attentionFor('push', config().surfaces.web.attention),
    tasks: () => away.tasks().map((task) => noticeable(task, away.thread?.(task.id))),
    ...(away.found ? { found: away.found } : {}),
    ...(away.replied ? { replied: away.replied } : {}),
    ...(away.address ? { address: away.address } : {}),
    liveTasks: () => away.tasks().map(liveTaskOf),
    // Counted only for what is followed, and only once its tree moved (`live-lines.ts`).
    liveLines: (followed) => {
      const trees = new Map<string, LinesTree>()
      for (const project of wire.live?.world?.projects ?? [])
        for (const task of project.tasks)
          if (followed.has(task.id) && task.git && task.worktree)
            trees.set(task.id, { root: task.worktree, head: task.git.head, xy: task.git.xy })
      return lines.beat(trees)
    },
    // Read each beat by notifications too, so nothing is folded while nothing
    // waits, and only the tasks something waits on are read for their revision.
    liveItems: () => {
      const waiting = (away.waiting?.() ?? []).filter((one) => one.owner === 'person')
      if (waiting.length === 0) return []
      const on = new Set(waiting.flatMap((one) => (one.task === null ? [] : [one.task])))
      return liveItemsOf(
        waiting,
        on.size === 0
          ? []
          : away
              .tasks()
              .filter((one) => on.has(one.id))
              .map(liveTaskOf),
        away.machine?.() ?? 'this machine',
      )
    },
    ...(deps.served ? { served: deps.served } : {}),
    devices: away.devices,
    // **Read off the device list at the moment of the send**, so a device
    // revoked a second ago is sent nothing.
    reach: (device) => {
      const held = away.devices().find((one) => one.id === device && one.revoked === null)
      return held === undefined ? null : reachOf(held)
    },
    opens: (device) => {
      const held = away.devices().find((one) => one.id === device && one.revoked === null)
      return held === undefined ? null : rootOf(held.host)
    },
    // A key here: somebody at the keyboard.
    lastInputAt: () => wire.state.lastKeyAt,
    writeKey: deps.writeKey,
    ...(deps.pusher ? { pusher: deps.pusher } : {}),
    ...(deps.apns ? { apns: deps.apns } : {}),
    ...(deps.posts ? { posts: deps.posts } : {}),
    tell: away.tell,
    now: () => wire.now(),
  })
}

/** The later of two moments, where either may be unknown. */
function newest(a: number | null, b: number | null): number | null {
  return a === null ? b : b === null ? a : Math.max(a, b)
}
