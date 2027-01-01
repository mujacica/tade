import type { JobShown } from '@tade/core'
import type { ListSection } from '@tade/extensions-core'
import type { SkillsHere } from '@tade/harnesses-core'
import type {
  FootIn,
  Host,
  InboxIn,
  PlaceSource,
  TalkListed,
  WebAccounts,
  WebProjects,
  WebSharing,
} from '@tade/web'
import type { RepliedNow } from '@tade/web/noticed'
import type { WebThreadReads } from '@tade/web/reads'
import type { ThreadActing } from '@tade/web/verbs-threads'
import type { OpenedJob } from '@tade/workbench/jobs'
import type { AskedLine, InThread } from '../transcript.ts'
import type { Waking } from './doorbell.ts'
import type { SaidReading } from './said.ts'
import type { Settings } from './settings.ts'
import type { Talking, TalkWith, ThreadSaidFile } from './web-asking.ts'
import type { AwayHeld, FactoryHeld } from './web-beat.ts'
import type { Lifecycle } from './web-lifecycle.ts'
import type { PlainFace } from './web-plain.ts'
import type { PressDoors } from './web-presses.ts'

// What the away subject (`web.ts`) needs of the rest of the window, in a file
// of its own so the list can be read without the subject: each one a method or
// two of another subject, never the subject itself, and the argument for each
// beside it.

/** What the away subject needs of the rest of the window. */
export interface AwayDeps {
  /**
   * This machine's own figures (`host-figures.ts`), never waited on; null
   * before its first look. Absent, the projection names no figures.
   */
  host?: () => Host | null
  /**
   * What this machine is labelled with (`Inventories.labels`), never waited
   * on; null before its first look. What a linked server is told of it in
   * its place's report. Absent, a report says no labels.
   */
  labels?: () => readonly string[] | null
  /** Whether the window owes a reload, from the same fold as its strip (`Updates.facts`). */
  reloadOwed?: () => boolean
  /**
   * Where a link copied on the page goes, where it is a linked Tade Server's
   * (`Links.at`): its address and this machine's id there. Null or absent, the
   * page hands out its own address.
   */
  link?: () => { base: string; m: string | null } | null
  /**
   * What the extensions keep in the window's foot (`Frame.statuses`): Jev's
   * reviews and their cost, the machine's resources. Cleaned in the projection
   * with the keys known here (`footOut`). Absent, a page's foot says none.
   */
  foot?: () => readonly FootIn[]
  /**
   * The sections the extensions keep down the window's side (`ListSection`): dependencies, Sentry
   * issues, reviews — what `tade/1`'s `lists` read and away's side draw. The window's own cache
   * where it polls them; asked of the host, which answers each from its own clock, where none does.
   * Absent, a device is shown none.
   */
  lists?: () => Promise<readonly ListSection[]>
  /**
   * The orchestrator's background jobs (`wire/jobs.ts`) as a list shows them
   * (`@tade/core`'s `jobsShown`): what runs, counted in a page's foot with a
   * Stop each and on a glance, then what ended lately. Cleaned in the
   * projection (`backgroundOut`, `backgroundEndedOut`). Absent, a page draws none.
   */
  background?: () => readonly JobShown[]
  /** One of them opened, with a part of what it printed, not cleaned of anything yet (`Jobs.opened`). */
  jobOpened?: (
    id: string,
    ask: { from?: number; before?: number },
    most: number,
  ) => Promise<OpenedJob | null>
  /**
   * The machine rail's places (`wire/places.ts`): what the snapshot draws as
   * tiles, and where a verb naming another place is carried. Absent, the
   * page is this machine's alone and a verb naming another place is no such place.
   */
  places?: PlaceSource
  /**
   * Another place on the rail as this machine's own projection is built from
   * (`away-there.ts`'s `placeCollections`): what a page that chose it draws,
   * by the very components. Null for a place this machine cannot project —
   * not one of its linked servers — which is never followed.
   */
  placeParts?: (place: string) => AwayHeld | null
  /**
   * What waits on the person and what was answered (`wire/decisions.ts`),
   * every word cleaned with the keys known here: the fold the page's Inbox is
   * grouped by. Absent, the page groups its own rows as an older Tade's does.
   */
  inbox?: (known: readonly string[]) => InboxIn
  /**
   * Shares (`web-shares.ts`): the links this machine made, and a reader's door
   * to each. Absent — a Tade Server's held Tade — the away view has neither.
   */
  sharing?: WebSharing
  /** What the approve/deny keys do when no device is waiting to be let in. */
  decided(allow: boolean): void | Promise<void>
  /** Said in the strip, where somebody who was not looking at the panel sees it. */
  news(said: string): void
  /**
   * What the away view is allowed to know of the conversation: five methods,
   * and the orchestrator subject happens to have all five.
   *
   * **Named one by one rather than taking that subject**, which is the same
   * decision `ActingDeps` makes about the workbench: a parameter typed as the
   * subject would put `say` — the one function that writes a `said` line —
   * one property access away from a route.
   *
   * The transcript is **not** here, because it is not the subject's to answer:
   * it is in `AppState`, which this subject already holds. A sixth method for
   * it would be a second way to read one value.
   */
  talk: Talking
  /** The orchestrators a page may choose between, where there are several (`talks.ts`). */
  talks?: () => TalkListed[] | undefined
  /** One of them's conversation, by its id; null where there is none such. */
  talkWith?: (id: string) => TalkWith | null
  /**
   * Read the page of the conversation before what the window holds, out of
   * the orchestrator's record (`Earlier.more`), for a page scrolled up past
   * what it holds. False is a record that could not be read. Absent, a page
   * reads only what the window holds.
   */
  earlier?: () => Promise<boolean>
  /** What the person is known to have said (`Earlier.said`), to tell their lines from Tade's. */
  theirs?: () => Promise<ReadonlySet<string>>
  /** What was said in threads its orchestrator may hear of (`Earlier.asked`). */
  asked?: () => Promise<readonly AskedLine[]>
  /**
   * What agents said, searched out of the index of what was said (`wire/said.ts`): Find's
   * "Search the conversations" on a page. Absent or null, it searches the conversation with
   * Tade alone.
   */
  said?: () => SaidReading | null
  /**
   * The factory floor, as the subject that folds the inbox already holds it.
   *
   * Handed in because the away view may start no work to answer a request, so everything it reads has to be a value the
   * window keeps — and the inbox and the request bodies are two reads that
   * belong to the subject which already does them. This file knows nothing
   * about either.
   */
  factory(): FactoryHeld
  /** Three methods of `Settings`, never the subject: the generated key, and the rows and the
   * one door a setting is written by, for a carry and the pages that connect a source. */
  settings: Pick<Settings, 'rows' | 'reachable' | 'write' | 'writeKey' | 'changed' | 'history'>
  /** What only a window has of the plain screens: updates, extensions, showing a chat (`web-plain.ts`). */
  plain?: PlainFace
  /** The agents and projects subjects, for stopping and closing from away (`web-lifecycle.ts`). */
  lifecycle: Lifecycle
  /** The window's clipboard, for the pairing link's `Copy` (`web-link.ts`). */
  copy(text: string): Promise<boolean>
  /**
   * How many terminals starting the window again would close (`Window.reloadStops`),
   * for a restart from the person's own phone (`web-restart.ts`): the face's,
   * because only a window starts again. Absent with no window at all (a bare
   * heart), where the phone is told this Tade cannot start itself again.
   */
  reloadStops?: () => number
  /**
   * Start the orchestrator again once any turn it is in is over, on what it is
   * signed in as now (`Orchestrator.moveAccount`), once `/login` from the
   * person's own phone is done (`web-sign-in.ts`).
   */
  restartOrchestrator?: () => void
  /**
   * Settings › Accounts for this machine, and an account's sign-in from away
   * (`accounts-here.ts`). Absent, both routes are
   * the `404` of a path nobody wired.
   */
  accounts?: WebAccounts
  /** Settings › Projects for this machine, and linking accounts to them (`projects-here.ts`). */
  projects?: WebProjects
  /**
   * The schedules subject, for a webhook delivery to make a watch look now
   * (`wire/doorbell.ts`): its one method that does, never the subject, for
   * `talk`'s reason — a route is one property access from whatever it holds.
   * Absent, every delivery is the `404` of a path nobody wired.
   */
  doorbell?: Waking
  /**
   * The presses a device was missing that are another subject's to carry
   * out (`web-presses.ts`): a schedule made (`Schedules.set`), proposed
   * work decided (`decideProposal`), and a question answered as DECISIONS does (`Decisions`), one method each. Absent, each is
   * `not_offered`.
   */
  presses?: Pick<
    PressDoors,
    | 'schedule'
    | 'decide'
    | 'question'
    | 'later'
    | 'seen'
    | 'dismiss'
    | 'hand'
    | 'leftovers'
    | 'quit'
  >
  /** An approval's Always allow pressed on a device (`Decisions.alwaysAs`); absent, `not_offered`. */
  always?: (call: { task: string; approval: string; was: string }, by: string) => Promise<string>
  /**
   * The threads for a paired device (`thread-reads.ts`): the `places`,
   * `threads` and `thread` reads, the thread verbs, and words said in a
   * thread. Absent, a device is told this machine keeps no threads it shows.
   */
  threads?: {
    reads: WebThreadReads
    acting: ThreadActing
    /** The thread a task's lines go to, or null while its route is unread. */
    threadOfTask?(task: string): string | null
    say(
      thread: string,
      text: string,
      key: string,
      device: string,
      /** What went with the words, by id and where each is kept here (`web-asking.ts`). */
      files?: readonly ThreadSaidFile[],
      /** Whom a picker chose, by id. */
      to?: readonly string[],
    ): Promise<string | null>
    /** The thread a line asked an orchestrator in (`Threads.askedIn`); null where it may not hear of it. */
    askedIn?(id: string, thread: string, seq: number): Promise<InThread | null>
    /** Whether a line of a thread names this handed file's id: only such a file is read as a picture. */
    namesFile?(id: string): boolean
    /** Each thread's newest reply, and whether it tells (`repliedNowOf`): what a push says `replied` of. */
    replied?(): readonly RepliedNow[]
    /** Whether the reads say threads' second shape (`threadModels`): models, sort keys, search, recent. */
    secondShape?: boolean
    /** The skills a line typed in a thread may call, whoever it goes to (`thread-skills.ts`). */
    skills?(thread: string): Promise<SkillsHere>
  }
}
