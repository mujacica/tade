import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import type { Shell } from '@tade/checks-core'
import {
  type Arming,
  afterGates,
  type Config,
  devServerPorts,
  expandHome,
  GATE_READS,
  machineLabel,
  nobodyHere,
  orchestratorSettings,
  perCompany,
  type Queued,
  type QueueState,
  queueStateOf,
  type Schedule,
  TADE,
  type TadeEvent,
  THIS_MAC_IS_LOOPBACK,
} from '@tade/core'
import { addressPath } from '@tade/core/addresses'
import type { FrozenTade } from '@tade/extensions-core'
import type { ToolAnswer } from '@tade/harnesses-core'
import type { AttachmentFile } from '@tade/protocol/attachments'
import type { Outcome as LinkOutcome } from '@tade/protocol/frames'
import type { PostedNotice } from '@tade/protocol/notices'
import type { PageCap } from '@tade/protocol/place'
import type { PushAsk } from '@tade/protocol/push-tokens'
import {
  AGENT,
  type AgentIn,
  type AgentOut,
  type AnswerIn,
  activityOf,
  agentOf,
  answeredBefore,
  answerHere,
  apiKeysOut,
  BUDGET,
  backgroundEndedOut,
  backgroundOut,
  CONFIRM_MS,
  type Confirmed,
  type ConnectWhere,
  chatBefore,
  chatRows,
  cleanText,
  connectWhere,
  type Device,
  DevicesUnread,
  documentShares,
  factsOf,
  findHere,
  footOut,
  hidePathsIn,
  inTime,
  JOB_PART,
  type JobRead,
  jobOut,
  type LinkedDoor,
  linkedSurface,
  localNameAtOnce,
  localNameHere,
  modelTokensOut,
  PARTS_EVERY_MS,
  PARTS_OF,
  type PairingAsk,
  Parts,
  type PlaceReadAsk,
  type Places,
  type Projector,
  placeHere,
  postedOf,
  projectionKey,
  projector,
  projectRev,
  pusher,
  type Reach,
  reachOf,
  reachOfKey,
  readDevices,
  type SignInStanding,
  SKILLS_MS,
  type Snapshot,
  type SnapshotInput,
  Streams,
  type Surface,
  saidHere,
  shareBase,
  sharesAnswer,
  signInPress,
  surfaceOf,
  type TaskFacts,
  type TaskIn,
  Tickets,
  type Told,
  tailnetFor,
  taskRev,
  threadSkillsHere,
  turnsAway,
  type WebActing,
  type WebActivity,
  type WebAnswers,
  type WebAsking,
  type WebDocuments,
  type WebEarlier,
  type WebFinding,
  type WebGateLooks,
  type WebHooks,
  type WebPreviews,
  type WebReading,
  type WebRestarting,
  type WebSentPicture,
  type WebServer,
  type WebWorkFinding,
  webServer,
  withCalls,
  writingOut,
} from '@tade/web'
import { readHere, type WebAttachmentReads, type WebPageReads } from '@tade/web/reads'
import type { ChecksPage } from '@tade/web/trees'
import type { CardsActing } from '@tade/web/verbs-cards'
import { keptHere, lastUpdates } from '@tade/workbench/programs'
import { awayCollections, chatLines, saidFilesAt } from '../away.ts'
import { ACTIVITY_TYPES, activityBefore, activityIn, type Moments } from '../away-activity.ts'
import { threadCommandsFor } from '../commands.ts'
import type { Frame } from '../frame.ts'
import { approvalInFront, type ScheduleView } from '../model.ts'
import { ASKING_FIRST, AWAY_CONTROLS, awayPanel, BEHIND_THE_PANEL } from '../panels/away/state.ts'
import type { AwayView } from '../panels/away/view.ts'
import { onSection } from '../panels/settings/page.ts'
import type { PanelInputs } from '../panels.ts'
import { scheduleViews } from '../queue.ts'
import type { PlaceOffer, ServerSource } from '../servers.ts'
import { apiKeyRows } from '../spend.ts'
import type { Entry, InThread } from '../transcript.ts'
import { shortModel } from '../view/text.ts'
import type { GlanceBeside } from './away-glance.ts'
import { AwayLink, LAPTOP_USER, type LinkAsking } from './away-link.ts'
import { TalkLines } from './away-talk-lines.ts'
import { cardReads } from './card-reads.ts'
import { sendRefused } from './comments.ts'
import { commitReads } from './commit-reads.ts'
import { type Actions, notify, type Subject, type Submits, type Wiring, why } from './context.ts'
import { BASE64_READS, documentReads, downloadPart } from './document-reads.ts'
import { hooksFor } from './doorbell.ts'
import { fileReads } from './file-reads.ts'
import { FoundKept } from './found-loud.ts'
import { gateLooksHalf } from './gate-looks.ts'
import { groupReads } from './group-reads.ts'
import { hereOf } from './here.ts'
import { hunkReads } from './hunk-reads.ts'
import { jobOpenedIn } from './job-open.ts'
import { documentComments, pageReads } from './page-reads.ts'
import { peeker } from './peek-said.ts'
import { hereName } from './places.ts'
import { startAlone } from './queue.ts'
import type { RecordDoor } from './record-door.ts'
import { listsShown } from './rows.ts'
import { settingReads } from './setting-reads.ts'
import { standingOf, startSizesOf } from './standing-said.ts'
import { treeReads } from './tree-reads.ts'
import { usageReads } from './usage-reads.ts'
import type { ThreadSaidFile } from './web-asking.ts'
import { armingFor, type Paired, seenFrom, talkSkills, webAsking } from './web-asking.ts'
import { awayThereFrom } from './web-away-there.ts'
import { type AwayHeld, nothingYet, partsFrom, talkFor, upSinceOf } from './web-beat.ts'
import { Calls } from './web-calls.ts'
import { CheckRecords } from './web-checks.ts'
import { connectingFor } from './web-connect.ts'
import type { AwayDeps } from './web-deps.ts'
import { documentsFor, documentsHeld, documentsListed } from './web-documents.ts'
import { pagesBack } from './web-earlier.ts'
import { keptFiles, pictureSaid, threadFileSaid, threadPictureSaid } from './web-files.ts'
import { type Finding, findingFor } from './web-finding.ts'
import { builtFrom, turnTo } from './web-follow.ts'
import { halvesFor } from './web-halves.ts'
import { knownHere, Lanes } from './web-lanes.ts'
import { projectSeen } from './web-lifecycle.ts'
import {
  carryConnect,
  carryLink,
  carryLocalLink,
  isConnect,
  isLink,
  isLocalLink,
} from './web-link.ts'
import { openedFor } from './web-opened.ts'
import {
  awayView,
  codeShownOn,
  deviceViews,
  keepCode,
  localOf,
  mintPairing,
  type PanelFacts,
  remoteOf,
} from './web-panel.ts'
import { placeOfferFor, READ_HERE_MOST, READ_HERE_MS, relayedId } from './web-place.ts'
import { plainWired } from './web-plain.ts'
import { usageNow } from './web-plain-usage.ts'
import { pressDoorsFor } from './web-presses.ts'
import { PublicHealth } from './web-public.ts'
import { pushFor, type WebPush } from './web-push.ts'
import { restartingFrom } from './web-restart.ts'
import { saidFor } from './web-said.ts'
import { sentPictures } from './web-sent-pictures.ts'
import { letGoOfRevoked, revokeEvery, revokeOne, type Sessions } from './web-sessions.ts'
import { Shells } from './web-shells.ts'
import { OrchestratorSignIn } from './web-sign-in.ts'
import { webSkills } from './web-skills.ts'
import { thumbOf } from './web-thumbs.ts'
import { todoReads, todosOut } from './web-todos.ts'
import { heard, toldTo } from './web-told.ts'
import { type TreesWired, treesWired } from './web-trees-half.ts'
import { workFor } from './web-work.ts'

/**
 * How many pages of the orchestrator's record one ask for earlier lines may
 * read (`earlierHalf`): enough for a page of them, and then the page asks again.
 */
const EARLIER_ROUNDS = 4

/** Who the app that started this Tade is, where a paired device has its id. */
const PARENT_DEVICE = 'this-computer'

/** How many tool ids `tade/1` remembers having said before it forgets those the transcript let go. */
const TOOLS_SEEN_MOST = 1_024

export type { AwayDeps }

/** How often a public listener that did not come up is tried again: a stat each time. */
const PUBLIC_AGAIN_MS = 15_000

// The window's end of the away view: the server's lifetime, the pairing panel,
// and the beat that moves the projection on.
//
// **The server lives in this process, behind the lock holder, and dies with it.** Four reasons, and
// the one that decides it: half the state only exists here. Pending approvals live in the
// supervisor, lane liveness is the driver's answer, and `Live` already computes the rest on a beat
// — a second process would either take `tade.lock` (refused) or write behind it (corrupt), and
// would double every `git` and `ps` call to give two answers to one question. The cost is stated
// rather than papered over: **the away view answers only while this window is open**, and a phone
// that taps the bookmark with Tade closed gets the browser's own connection error
// (`AWAY_IS_WHILE_OPEN`).
//
// **Nothing here is reachable by the orchestrator but on the person's words.** Every key it reads
// is `asked` with its own sentence (`reach.ts`'s `ASKED`), so a page an agent wrote cannot turn the
// listener on, move it to the network, change its port or add a trusted host: only a line the
// person said naming that setting can. Pairing, granting and revoking are not settings at all: they are a
// keypress at this machine, which is the one authorisation nothing remote can obtain.
//
// **Idle costs nothing.** With `enabled: false` there is no server and `beat` returns on its first
// line. With it on and nobody connected, `beat` builds **no projection**: `streams.projected()` is
// empty, so there is nothing to project for.
// `test/away.test.ts` asserts that as a count of calls rather than as a sentence.

/** How often this machine's own projection is built while its listener is off and nothing beats it. */
const OWN_EVERY_MS = 500

/** What a slash list says that took too long to read, as the page's own route says it (`skills.ts`). */
const SKILLS_SLOW = {
  skills: [],
  commands: [],
  why: 'the machine took too long to look for them',
}

/**
 * What this machine's own projection is built for when it is told another
 * machine of the person's: everything, as every device is sent — never a
 * device in the list, so no page's projector is it.
 */
const OWN: Reach = { device: 'every machine' }

/** Where a project's work past its tasks is read, for a server's `look` (`standingDoors`). */
export interface StandingDoors {
  /** The projects this Tade has: no other is answered. */
  projects(): readonly string[]
  queued(): readonly Queued[]
  /** How each piece of queued work stands now, by the queue's own rule, by its task. */
  queueStates(): ReadonlyMap<string, QueueState>
  schedules(): readonly (Schedule & { paused: boolean; turned?: { times: number } })[]
  /** The same schedules as the away view draws them: their words for when, and their next runs. */
  views(): readonly ScheduleView[]
  /** The project's own checkout's checks page, as `GET /api/tree/checks` reads it. */
  checks(project: string): Promise<ChecksPage>
  /** The queue's own lines, as its desk folds whether a whole queue is paused (`wholeQueue`). */
  queueEvents(): readonly TadeEvent[]
}

export class Away implements Subject {
  private readonly wire: Wiring
  private readonly deps: AwayDeps
  private server: WebServer | null = null
  private readonly streams = new Streams({ tell: (told) => void this.log(told) })
  /** The epoch this machine's own projection is told under while no listener has one (`own`). */
  private readonly offEpoch = randomUUID()
  private readonly tickets = new Tickets()
  private readonly push: WebPush
  /** What the automations found, for the push beat (`found-loud.ts`). */
  private readonly found = new FoundKept()
  /** One projector per device, made on demand and dropped when it is revoked. */
  private readonly projectors = new Map<string, Projector>()
  /** The revision each projector last saw a *beat*, so a read can catch it up. */
  private beatAt = 0
  private readonly caughtUp = new Map<string, number>()
  private devices: readonly Device[] = []
  /** What was last sent of the newest lines between beats, and when the next are due. */
  private readonly parts = new Parts()
  private partsDue: ReturnType<typeof setTimeout> | null = null
  /** The device waiting to be let in, and how to answer it. */
  private asking: {
    ask: PairingAsk
    at: number
    answer: (said: Confirmed) => void
  } | null = null
  private problem: string | null = null
  /**
   * `tade/1` at this machine's Away (`away-link.ts`), while the listener is
   * up: the protocol's own server, and the codes it is waiting on the person
   * for. Null with the listener down, and on a Tade Server's held Tade, whose
   * server speaks the protocol at its own address.
   */
  private link: AwayLink | null = null
  /** A device asking for a `tade/1` code, waiting on the person here: one at a time, as pairing. */
  private linking: LinkAsking | null = null
  /**
   * Whether the newest turn line `tade/1` was told says a turn is in flight
   * (`turnLine`), null before it was read; and the lines, one after another.
   */
  private turnTold: boolean | null = null
  private turnTail: Promise<unknown> = Promise.resolve()
  /**
   * The orchestrator's settled replies already said back over `tade/1`
   * (`repliesSaid`), by the transcript's own entries — or there before it opened.
   */
  private repliesSeen = new WeakSet<object>()
  /**
   * The orchestrator's tool calls already said over `tade/1`, by their ids: an
   * entry is made again as it is opened or settles, so it is not the key.
   */
  private toolsSeen = new Set<string>()
  /** Each company orchestrator's `tade/1` lines while the protocol is open here (`away-talk-lines.ts`). */
  private readonly talkLines = new Map<string, TalkLines>()
  /**
   * When the machine came up, or null where it could not be read.
   *
   * Read once rather than per beat: it does not change while Tade is open, and
   * it is what lets a page say *the machine was asleep for 2h 11m* rather than
   * leaving a hole where an agent's missing hour was. `null` is `unknown` and
   * is never drawn as nought.
   */
  private readonly upSince: number | null = upSinceOf()
  private held: AwayHeld | null = null
  /** When the collections held were built: what lets them go with no listener's beat. */
  private heldAt = 0
  /** Agents' screens, read only while a device granted them is looking. */
  private readonly lanes: Lanes
  /** The terminals open on a page, while the listener is up. */
  private shells: Shells | null = null
  /** The conversation's large calls, being cleaned off this thread (`web-calls.ts`). */
  private readonly calls = new Calls((err) => this.wire.note(err))
  /** The orchestrator's own sign-in, driven from the person's own phone. */
  private readonly signIn: OrchestratorSignIn
  /** What ran in each tree, read only while a beat is built for somebody (`web-checks.ts`). */
  private readonly records = new CheckRecords({ now: () => this.wire.now() })
  /** One line in the journal, said in the strip if it would not go in (`web-told.ts`). */
  private readonly log: (told: Told) => Promise<void>
  /** What the listener was last brought up for (`builtFrom`), null for down, and the turn doing it. */
  private wanted: string | null = null
  private turning: Promise<void> = Promise.resolve()
  /**
   * This machine's `.local` name as last read: the host name's first label
   * until `localNameHere` has answered, which on a Mac is Bonjour's own name.
   */
  private localName: string | null = localNameAtOnce()
  /**
   * This machine's tailnet name while `tailscale serve` puts the away view on
   * it (`tailnet.ts`), and why not where it does not: asked each time the
   * listener opens or a setting is followed, as the `.local` name is.
   */
  private tailnet: { name: string | null; why: string | null } = { name: null, why: null }
  /** The devices the strip's chip last drew: one more or fewer since is a frame owed. */
  private readers = 0
  /** The certificate and the version, while a public listener is up (`web-public.ts`). */
  private readonly health: PublicHealth
  /** One reload door for the verb and the compatibility restart route. */
  private readonly restarting: WebRestarting

  constructor(wire: Wiring, deps: AwayDeps) {
    this.wire = wire
    this.deps = deps
    this.restarting = restartingFrom(wire, deps.reloadStops)
    this.log = toldTo(wire, (said) => deps.news(said))
    this.health = new PublicHealth({
      look: () => wire.opts.certificate ?? null,
      newer: async () => keptHere(await lastUpdates(wire.opts.home))?.tade.newer ?? null,
      news: (said) => deps.news(said),
      draw: () => wire.draw(),
      now: () => wire.now(),
    })
    this.signIn = new OrchestratorSignIn(wire, {
      ...(deps.restartOrchestrator && { restart: deps.restartOrchestrator }),
      known: () => this.lanes.keys(() => knownHere(this.wire, this.config())),
    })
    this.lanes = new Lanes({
      capture: (lane, lines) => wire.opts.client.capture(lane as never, lines, false),
      history: async (task, limit) => {
        const page = await wire.opts.client.agentHistory(task, { limit })
        return { turns: page.items, before: page.earlier }
      },
      // With the keys and places an ask is answered with (`agentIn`), so it finds them made.
      ready: (task, turns) =>
        turnsAway(
          turns,
          this.lanes.keys(() => knownHere(this.wire, this.config())),
          this.placesOf(task),
        ),
      trouble: (task, err) =>
        wire.note(
          new Error(
            `the away view could not read ${task}'s conversation: ${err instanceof Error ? err.message : String(err)}`,
          ),
        ),
      now: () => wire.now(),
    })
    // Out of the collections the beat already built: no look at the world.
    this.push = pushFor(
      wire,
      {
        writeKey: (...key) => deps.settings.writeKey(...key),
        // Behind a Tade Server the listener is the server's: only `push` is this home's.
        served: () => this.behindServer,
        // Asked for at the first send, never here: the push services', unless
        // a test handed in what it would have sent instead.
        pusher: (signing) => wire.opts.pusher?.(signing) ?? pusher({ signing }),
        // A device that posts its own — the Mac app — told down its open
        // `tade/1` socket: this machine's own link, or a Tade Server's held
        // Tade's (`postsThere`), whichever this view is served by.
        posts: {
          devices: () => this.postsTo?.devices() ?? this.link?.server.noticed() ?? [],
          post: (device, notice) =>
            this.postsTo?.post(device, postedOf(notice)) ??
            this.link?.server.notify(device, postedOf(notice)) ??
            0,
          clear: (device, threads) => {
            if (this.postsTo !== null) this.postsTo.clear?.(device, threads)
            else this.link?.server.clear(device, threads)
          },
        },
      },
      {
        tasks: () => this.collections().tasks,
        // The route the thread fold knows, null until it has read the journal,
        // and absent where there is no router (then the task's own thread).
        thread: (task) => this.deps.threads?.threadOfTask?.(task),
        // Loud ones only ever reach a phone (`findingLoud`); the rest stay in their thread.
        found: () =>
          this.found.of({ live: wire.live, schedules: () => wire.opts.client.schedules() }),
        // A reply in a thread that tells (design §7.1, D6), read off the threads' own fold.
        ...(this.deps.threads?.replied === undefined
          ? {}
          : { replied: () => this.deps.threads?.replied?.() ?? [] }),
        devices: () => this.pushedTo(),
        // What the Inbox holds for the person, cleaned with the keys known here: what the Lock Screen says.
        waiting: () => this.deps.inbox?.(this.known()).waiting ?? [],
        // One files come with opens them: its card, or the document itself (`addresses.ts`).
        address: (key) => {
          const one = this.deps.inbox?.(this.known()).waiting.find((each) => each.key === key)
          const { task, doc, about } = one ?? {}
          if (task && doc) return addressPath({ kind: 'document', task, name: doc })
          return about ? addressPath({ kind: 'inbox', key }) : null
        },
        machine: hereName,
        tell: (told) => void this.log(told),
      },
    )
    // This machine as a place on each linked Tade Server's rail (R2): what it
    // reports of itself, and the verbs a server relays down to it.
    wire.opts.linkedServers?.offer?.(this.placeOffer())
  }

  /**
   * This machine as a place on its linked servers' rails (`web-place.ts`):
   * its report out of its own whole projection, and a relayed verb run by its
   * own table over the acting half a Tade Server's held Tade is handed.
   */
  placeOffer(): PlaceOffer {
    return placeOfferFor({
      home: this.wire.opts.home,
      name: hereName,
      own: () => this.own(),
      ...(this.deps.labels ? { labels: this.deps.labels } : {}),
      acting: () => this.serverActing(),
      asking: (server, by) => this.relayedAsking(server, by),
      agent: (server, by, task, seen) => this.relayedLook(server, by, task, seen),
      // Read when asked, never kept: the half a paired phone's page reads work with.
      work: () => this.workHalf().work,
      // This machine's shares, kept on the server too, and the halves its reader's door reads with.
      ...(this.deps.sharing === undefined || this.wire.opts.client.scope !== null
        ? {}
        : {
            sharing: () =>
              this.deps.sharing === undefined
                ? null
                : {
                    sharing: this.deps.sharing,
                    documents: this.documentsHalf().documents,
                    trees: this.treesHalf().trees,
                  },
          }),
      log: this.log,
      epoch: this.offEpoch,
      now: () => this.wire.now(),
    })
  }

  /**
   * One agent, as a linked server's desk is shown it for the person (`view`):
   * the very answer a page of this machine's own gets (`agentOf`), and —
   * **asking is looking** — its lane watched under the relayed device, as a
   * paired phone's ask watches it, so a crafted name watches nothing.
   */
  private relayedLook(server: string, by: string, task: string, seen: string | null): AgentOut {
    const answer = agentOf(this.collections().tasks, task, this.agentIn(task), AGENT, seen)
    if (answer.here) this.lanes.watch(relayedId(server, by), task, this.wire.now())
    return answer
  }

  /**
   * The person's own devices on a Tade Server this machine is linked to, that
   * words were relayed down from (`tell`), by their id here (`relayedId`) and
   * the server they came through. Never written down: a turn under one holds
   * the keyboard's reach only while that server's link holds this machine
   * (`relayedPaired`), as a paired phone's does only while it is paired.
   */
  private readonly relayed = new Map<string, string>()

  /**
   * What words a server relayed are handed over by: the away view's own
   * talking half (`webAsking`), whatever this machine's own away listener is
   * set to — they never came through it, as a relayed act does not — over the
   * one device they came from. The server asked that person's passkey; this
   * machine trusts the link it made itself.
   */
  relayedAsking(server: string, by: string): WebAsking {
    const id = relayedId(server, by)
    this.relayed.set(id, server)
    const device: Device = {
      id,
      label: `via ${server}`,
      digest: '',
      host: '',
      csrf: '',
      until: Number.POSITIVE_INFINITY,
      pairedAt: 0,
      clear: false,
      from: server,
      revoked: null,
      owner: false,
      passkey: null,
    }
    const talk = this.deps.talk
    return webAsking({
      talking: () => true,
      devices: () => (this.relayedPaired(id) === null ? [] : [device]),
      seen: () => this.conversation(),
      ask: (said, arm, files, skill, material) => talk.askRemote(said, arm, files, skill, material),
      skills: () => talkSkills(talk),
      stop: () => talk.stopTurn(),
      said: (text, from, sent) => talk.remoteSaid(text, from, sent),
      theirs: (text) => talk.theirSaid(text),
      handed: (said, device, keys) => talk.handed?.(said, device, keys),
      heldBack: async (text, from, sent) => (await talk.heldBack?.(text, from, sent)) ?? null,
      now: () => this.wire.now(),
    })
  }

  /** A device words were relayed from, while the server they came through still holds this machine. */
  private relayedPaired(device: string): Paired | null {
    const server = this.relayed.get(device)
    if (server === undefined) return null
    const held = this.wire.opts.linkedServers?.held().find((one) => one.name === server)
    return held?.link === 'live' ? {} : null
  }

  /** The keys that rule knows of, worked out at most once a beat. */
  private known(): readonly string[] {
    return this.lanes.keys(() => knownHere(this.wire, this.config()))
  }

  /**
   * "Nobody is here", for a turn Tade starts — or null where somebody has been
   * lately (`nobodyHere`): a key in this window, or its opening where a person
   * opened it.
   */
  nobodyHere(): string | null {
    return nobodyHere({
      seen: this.wire.state.lastKeyAt,
      opened: this.wire.openedAt,
      keptBy: this.wire.opts.keptBy ?? null,
      holds: this.wire.opts.config.queue.holds,
      now: this.wire.now(),
    })
  }

  /**
   * The away view as the config says, with this machine's own `.local` name
   * for the home network's door (`surfaces.web.network`): the one last read
   * (`localNameHere`), which is read again each time the listener opens or a
   * setting is followed, so a renamed machine is followed — the listener is
   * built again (`builtFrom`), with a certificate for the new name.
   */
  private surface(): Surface {
    // Behind a Tade Server the surface is the server's address (`serveLinked`),
    // never this home's `surfaces.web`, which a server's held Tade leaves off.
    if (this.behindSurface !== null) return this.behindSurface
    return surfaceOf(this.config().surfaces.web, this.localName, this.tailnet.name)
  }

  /** The surface Away is served on behind a Tade Server (`serveLinked`); null on a laptop. */
  private behindSurface: Surface | null = null

  /**
   * The tailnet asked again (`tailnetFor`), serving the away view on it where
   * it can — only for a loopback bind that is on, which is the one a tailnet
   * name is put in front of (`surfaceOf`). Never throws; every command it runs
   * has a deadline.
   */
  private async askTailnet(): Promise<void> {
    const web = this.config().surfaces.web
    if (!web.enabled || web.bind !== 'loopback') {
      this.tailnet = { name: null, why: null }
      return
    }
    const found = await tailnetFor(web.port, true)
    this.tailnet =
      found.name === null ? { name: null, why: found.why } : { name: found.name, why: null }
  }

  /**
   * Acting may have been turned off: every agent's keyboard a device took is
   * given back, and each follow that held one ends `let go` — before the
   * listener is built again, rather than only refusing the next act.
   */
  actingChanged(): void {
    this.shells?.actingChanged()
  }

  /** The listener made to match the config as a setting changes (`Settings.use`, `web-follow.ts`). */
  follow(): void {
    if (this.behindServer) return
    this.actingChanged()
    this.followName()
    const want = builtFrom(this.surface())
    const was = this.wanted
    if (want === was) return
    this.wanted = want
    const failed = (what: string, err: unknown) => {
      this.problem = err instanceof Error ? err.message : String(err)
      this.deps.news(`the away view could not ${what}: ${this.problem}`)
    }
    // `stop` clears every code, so one outstanding is the frame's, for this listener, on screen.
    const shown = () => this.tickets.outstanding(this.wire.now()).length > 0
    const mint = () =>
      codeShownOn(this.wire.state.panel) === null || shown() ? undefined : this.mint()
    const away = { open: () => this.open(), stop: () => this.stop(), mint, failed }
    // One turn after another, never two listeners on a port.
    this.turning = this.turning.then(() => turnTo(was, want, away)).finally(() => this.wire.draw())
  }

  /**
   * This machine's `.local` name read again, off this thread, and the listener
   * followed once more where it changed: a setting changed after a rename in
   * Sharing builds it for the new name, as `open` would. Never throws.
   */
  private followName(): void {
    const was = { local: this.localName, tailnet: this.tailnet.name }
    void Promise.all([localNameHere(), this.askTailnet()]).then(([name]) => {
      this.localName = name
      if (name === was.local && this.tailnet.name === was.tailnet) return
      this.follow()
    })
  }

  /**
   * The doorbells for a Tade Server's own listener (design §8.6): this Tade's
   * secrets, which of its watches a delivery is for, and waking them
   * (`hooksFor`). The away view answers none itself: a delivery is a server's
   * (§16). Null where nothing here can wake a schedule.
   */
  serverHooks(): WebHooks | null {
    return this.deps.doorbell ? hooksFor(this.wire, () => this.config(), this.deps.doorbell) : null
  }

  /**
   * The verbs for a Tade Server's own listener (`tade/1`, design §8.4): the
   * acting half this away view would be handed, over the same doors and the
   * same rows, whatever this window's own away view is set to. A server's
   * devices are its user's, and the server has decided who may act before it
   * asks (`ServerActs`), so this window's `surfaces.web` — off on a server,
   * which listens through `tade/1` and not here — is not asked again.
   */
  private serverHalves(talking = false) {
    const withActing = (config: Config): Config => ({
      ...config,
      surfaces: {
        ...config.surfaces,
        web: {
          ...config.surfaces.web,
          enabled: true,
          acting: true,
          ...(talking ? { orchestrator: true } : {}),
        },
      },
    })
    const surface = surfaceOf(withActing(this.config()).surfaces.web, this.localName)
    const trees = this.treesHalf()
    const plain = this.plainHalf()
    return halvesFor(surface, {
      notifications: () => ({ half: this.push.half(), key: () => this.push.key() }),
      tade: this.wire.opts.client,
      home: this.wire.opts.home,
      config: () => withActing(this.config()),
      seen: (task) => this.factsOn(task),
      documents: () => documentsListed(this.wire.live ?? null),
      holdsFinish: (task) => this.wire.live?.holdsFinish(task) ?? false,
      refused: (task) => sendRefused(this.wire, task),
      projects: () => this.collections().projects,
      lifecycle: this.deps.lifecycle,
      finish: trees.finish,
      plain: plain.acting,
      presses: pressDoorsFor(this.wire, this.deps, trees.finish),
      ...(this.deps.threads === undefined ? {} : { threads: this.deps.threads.acting }),
      ...this.cardsActing(),
      ...(this.deps.always === undefined ? {} : { always: this.deps.always }),
      queue: () => ({
        items: this.wire.live?.queued ?? [],
        events: this.wire.live?.queueFacts().events ?? [],
      }),
      startAlone: (task, write) => startAlone(this.wire, task, write),
      talking: () => this.talking(),
      devices: () => this.mustKnow(),
      conversation: () => this.conversation(),
      talk: this.deps.talk,
      talkWith: this.deps.talkWith,
      now: () => this.wire.now(),
    })
  }

  serverActing(): WebActing {
    const { acting } = this.serverHalves()
    if (acting === undefined) throw new Error('the acting half was not handed over')
    return acting
  }

  /** The same server doors for words, used by the Inbox's `hand` verb. */
  serverAsking(): WebAsking {
    const { asking } = this.serverHalves(true)
    if (asking === undefined) throw new Error('the asking half was not handed over')
    return asking
  }

  /**
   * This machine's own agents' work, answered as its away view's own route
   * answers a paired phone (`readHere`), for a machine linked to it: what a
   * Tade Server's held Tade answers a laptop paging one of its agents, older
   * history and all. Paths elided as a relayed read's are (`hidePathsIn`).
   */
  readsHere(): (
    ask: PlaceReadAsk,
    by?: string,
  ) => Promise<{ body: string | null; refused: string | null }> {
    return async (ask, by) => {
      const gone = AbortSignal.timeout(READ_HERE_MS)
      const read = await readHere(
        ask,
        this.workHalf().work,
        gone,
        READ_HERE_MOST,
        documentReads(
          () => this.documentsHalf().documents,
          // The gallery's picture made small, as the page's own `/api/documents/small` is.
          (picture) => thumbOf(picture, (err) => this.thumbTrouble(err)),
        ),
        commitReads(() => this.treesHalf().trees),
        hunkReads({
          held: () => ({
            config: () => this.config(),
            live: () => this.wire.live ?? null,
            known: () => this.known(),
            places: (task) => this.placesOf(task),
          }),
          ...(this.boxes === null ? {} : { inBox: this.boxes }),
          baseOf: (task) => this.wire.live?.baseOf(task) ?? null,
        }),
        settingReads(
          () => this.deps.settings.reachable(),
          (device) => this.push.happeningsOf(device),
        ),
        by,
        this.deps.threads?.reads,
        this.attachmentReads(),
        this.cards() ?? undefined,
        fileReads(() => this.treesHalf().trees),
        // A group's own Settings page, beside the cards (`group-reads.ts`).
        this.cards() === null
          ? undefined
          : groupReads({
              rows: () => this.deps.settings.reachable(),
              config: () => this.config(),
              known: () => this.known(),
            }),
        // What a project's work has come to, as `/api/tree/:kind` answers the page (`tree-reads.ts`).
        treeReads(() => this.treesHalf().trees),
        // What the agents used over a window, as the Usage page's board folds it (`usage-reads.ts`).
        usageReads((window, by) => usageNow(this.wire, window, by)),
        // The rest a device reads of this machine, out of the halves the page's routes answer with.
        this.pageReads(gone),
        // One machine's to-do list only: a server's held Tade shares its journal between people.
        this.wire.opts.client.scope === null
          ? todoReads(this.wire, () => this.lanes.keys(() => knownHere(this.wire, this.config())))
          : undefined,
      )
      // A file's bytes are base64, which carries no path and must not be read for one.
      if (read.body === null || BASE64_READS.has(ask.name)) return read
      // The roots a project opens from are paths by what they are, read only where paths are shown.
      // So is the folder a job runs in, and its command: its half cleaned both as its page shows them.
      // And a linked Server's address is one it is reached by, copied as it is.
      if (ask.name === 'roots' || ask.name === 'job' || ask.name === 'link address') return read
      return { body: JSON.stringify(hidePathsIn(JSON.parse(read.body))), refused: null }
    }
  }

  /** The slash list, as the page's routes and `tade/1`'s `skills` read both ask it (`web-skills.ts`). */
  private skillsHalf(): ReturnType<typeof webSkills> {
    return webSkills({
      agent: (task) => this.wire.opts.client.agentSkills(task),
      talk: async (whose) => {
        if (whose === undefined) return talkSkills(this.deps.talk)
        const one = this.deps.talkWith?.(whose)
        return one ? talkSkills(one.talk) : { skills: [], why: 'it is not here any more' }
      },
      thread: this.deps.threads?.skills,
      threadCommands: (thread) => threadCommandsFor(thread, perCompany(this.wire.opts.config)),
      known: () => this.known(),
    })
  }

  /** What a gate is doing on a task: what the page's routes and `tade/1`'s two reads both ask. */
  private gateLooks(): WebGateLooks {
    return gateLooksHalf({
      home: this.wire.opts.home,
      here: (task) => this.wire.live?.factsOf(task) != null,
      known: () => this.known(),
      trouble: (task, err) =>
        this.wire.note(
          new Error(`the away view could not read the checks of ${task}: ${err.message}`),
        ),
    })
  }

  /** One background job opened, cleaned: what the page's route and `tade/1`'s `job` both answer with. */
  private async jobRead(
    { id, ...ask }: { id: string; from?: number; before?: number },
    most: number,
  ): Promise<JobRead | null> {
    const read = (await this.deps.jobOpened?.(id, ask, most)) ?? null
    return read === null ? null : jobOut(jobOpenedIn(read), this.known())
  }

  /** Which of `page-reads.ts`'s halves this window holds: each said to a device where it does. */
  pagesHeld(): Record<PageCap, boolean> {
    const here = this.wire.opts.client.scope === null
    return {
      plainPages: true,
      notes: true,
      skills: true,
      answers: this.wire.opts.callAnswer !== undefined,
      chatFind: this.wire.opts.record !== undefined,
      saidFind: this.deps.said !== undefined,
      lists: this.deps.lists !== undefined,
      // A Tade Server lists its person's devices itself (`ServerBackend.devicesSaid`).
      devices: here,
      // Paths, and so the places a project opens from, are shown only to a laptop's own devices.
      roots: here,
      docComments: true,
      jobOpen: here && this.deps.jobOpened !== undefined,
      // A share is kept by the laptop that made it, and only its own devices make one.
      documentShares: here && this.deps.sharing !== undefined,
      documentDownloads: true,
      // A Tade Server's own links go to its own address, which its device already has.
      linkAddress: here && this.deps.link !== undefined,
      gateLooks: true,
    }
  }

  /**
   * The rest of what a device reads of this machine over `tade/1` (`page-reads.ts`): the settings
   * groups and plain pages, notes, the slash list, a call's answer, the conversation found and
   * paged, what agents said, the extensions' sections, the devices, the shares, the roots and a
   * document's comments — each out of the very half this view's own route answers a page with.
   */
  private pageReads(gone: AbortSignal): WebPageReads {
    const plain = this.plainHalf().plain
    const skills = this.skillsHalf()
    const finding = this.findingHalf().finding
    const said = saidFor({
      reading: () => this.deps.said?.() ?? null,
      trouble: (err) => this.wire.note(err),
    })
    const sharing = this.wire.opts.client.scope === null ? this.deps.sharing : undefined
    const opened = this.wire.opts.client.scope === null ? this.openedHalf() : null
    return pageReads({
      plain: (page, wanted) => plain.read(page, wanted),
      notes: () => ({
        notes: this.wire.opts.client.recallAll(),
        projects: Object.keys(this.config().projects),
      }),
      skills: {
        // As the page's own routes ask the same half, with their deadline (`skills.ts`).
        talk: () => inTime(skills.talk(), SKILLS_MS, SKILLS_SLOW),
        agent: (task) =>
          // A task this machine does not have lists nothing, as a page that does not read it is told.
          this.wire.live?.factsOf(task) == null
            ? Promise.resolve({ skills: [], commands: [], why: null })
            : inTime(skills.agent(task), SKILLS_MS, SKILLS_SLOW),
        thread: (thread) => threadSkillsHere(thread, { skills }),
      },
      answer: (call) => answerHere({ call }, { answers: this.answers() }),
      ...(finding === undefined
        ? {}
        : {
            find: (query, signal) => findHere(query, finding, AbortSignal.any([gone, signal])),
            place: (query, signal) => placeHere(query, finding, AbortSignal.any([gone, signal])),
          }),
      said: (query, signal) => saidHere(query, said, AbortSignal.any([gone, signal])),
      lists: async () => listsShown((await this.deps.lists?.()) ?? []),
      devices: () => {
        const facts = this.panelFacts()
        return deviceViews(facts).map((one) => ({
          ...one,
          id: one.id,
          ...(one.readsOnly === undefined ? {} : { readsOnly: one.readsOnly }),
        }))
      },
      ...(sharing === undefined
        ? {}
        : { shares: () => sharesAnswer({}, '', sharing, shareBase(this.surface())) }),
      ...(sharing === undefined ? {} : { documentShare: (what) => documentShares(what, sharing) }),
      download: (asked) => downloadPart(this.documentsHalf().documents, asked),
      ...(opened === null || this.deps.link === undefined ? {} : { link: this.deps.link }),
      roots: () => opened?.roots() ?? null,
      comments: (task, name) => documentComments(this.wire.opts.client, task, name, sharing),
      gateLooks: this.gateLooks(),
      small: (picture) => thumbOf(picture, (err) => this.thumbTrouble(err)),
      ...(opened === null || this.deps.jobOpened === undefined
        ? {}
        : { job: (ask, most) => this.jobRead(ask, most) }),
    })
  }

  /**
   * Settings' card pages for a device (`card-reads.ts`): the accounts and the projects, out of the
   * very halves `/api/accounts` and `/api/projects` answer with. Null where the window holds neither.
   */
  private cards(): ReturnType<typeof cardReads> | null {
    const { accounts, projects } = this.deps
    if (accounts === undefined || projects === undefined) return null
    return cardReads({ accounts, projects, config: () => this.config(), known: () => this.known() })
  }

  /** The card presses for the acting half, where there are card pages. */
  private cardsActing(): { cards?: CardsActing } {
    const cards = this.cards()
    return cards === null ? {} : { cards: { accounts: cards.accounts, projects: cards.projects } }
  }

  /** A picture the processor could not make small, written down: the page draws only its name. */
  private thumbTrouble(err: unknown): void {
    const why = err instanceof Error ? err.message : String(err)
    void this.log({
      type: 'warning',
      detail: { message: `the away view could not make a picture small: ${why}` },
    })
  }

  /** An `attachment` read that failed, written down: the device is told only `unread`. */
  private attachmentTrouble(what: string, err: unknown): void {
    const why = err instanceof Error ? err.message : String(err)
    void this.log({
      type: 'warning',
      detail: { message: `the away view could not read ${what}: ${why}` },
    })
  }

  /**
   * A picture said with a message for `tade/1`'s `attachment` read: out of the very halves the
   * page's two picture routes answer with, made small off the window's thread (`web-thumbs.ts`).
   */
  private attachmentReads(): WebAttachmentReads {
    const sent = this.workHalf().sentPicture
    return {
      said: (id) => (this.talking() ? this.pictureIn(id) : Promise.resolve(null)),
      file: (id) => this.fileIn(id),
      sent: (task, wanted, signal) =>
        sent === undefined ? Promise.resolve(null) : sent(task, wanted, signal),
      small: (picture) => thumbOf(picture, (err) => this.thumbTrouble(err)),
      trouble: (what, err) => this.attachmentTrouble(what, err),
      base64: (bytes) => Buffer.from(bytes).toString('base64'),
    }
  }

  /**
   * What went with a person's words to an orchestrator, for its `said` line on `tade/1`
   * (`Message.files`): looked up in the conversation it was said to, as the page's rows are.
   */
  private saidFiles(event: TadeEvent): readonly AttachmentFile[] {
    if (event.type !== 'said' || typeof event.detail.text !== 'string') return []
    const at =
      typeof event.detail.typedAt === 'number' ? event.detail.typedAt : Date.parse(event.ts)
    const whose = typeof event.detail.with === 'string' ? event.detail.with : null
    const talk = whose === null || whose === TADE ? null : this.deps.talkWith?.(whose)
    const transcript = talk ? talk.transcript() : this.wire.state.transcript
    return saidFilesAt(transcript, event.detail.text, at)
  }

  /** The thread a line asked an orchestrator in, for `tade/1` (`Message.inThread`); null while talking is off. */
  private async askedIn(event: TadeEvent, id: string): Promise<InThread | null> {
    const { thread } = event.detail
    if (!this.talking() || typeof thread !== 'string') return null
    const said = (await this.deps.threads?.askedIn?.(id, thread, event.seq)) ?? null
    if (said === null) return null
    const known = this.known()
    const clean = (name: string | null) =>
      name === null ? null : cleanText(name, known).text.trim().slice(0, 300) || null
    return { ...said, channel: clean(said.channel), title: clean(said.title) }
  }

  /** Words a device said in a thread (`thread-reads.ts`): null once handed on, or why not. */
  private threadSaid(
    thread: string,
    text: string,
    key: string,
    device: string,
    files?: readonly ThreadSaidFile[],
    /** Whom a picker chose, by id: checked again as the words are taken. */
    to?: readonly string[],
  ): Promise<string | null> {
    const threads = this.deps.threads
    if (threads === undefined) return Promise.resolve('this machine shows no threads to a device')
    return threads.say(thread, text, key, device, files, to)
  }

  /**
   * Where a task's agent works in a box (`Workbench.inBox`): a Tade Server's
   * held Tade, whose agents all work on its nodes, says so once it is made
   * (`server-tade.ts`), and a file's diff is then read in the box. Null on a
   * laptop, whose agents work in its own checkouts.
   */
  private boxes: ((task: string) => Promise<Shell | null>) | null = null

  /** Its agents work in boxes on its nodes, each reached by this (`hunk-reads.ts`). */
  workInBoxes(inBox: (task: string) => Promise<Shell | null>): void {
    this.boxes = inBox
  }

  /**
   * This machine's Tade copied once as a device reads it over `tade/1`
   * (`AwayBackend.frozen`): what a gate serves an app it shoots. Null where
   * `tade/1` is not open here, which a gate says rather than shooting a fixture.
   */
  frozen(): Promise<FrozenTade> | null {
    return this.link?.backend.frozen(Object.keys(this.config().projects)) ?? null
  }

  /**
   * What a glance reads beside this machine's projection (`away-glance.ts`):
   * each task's last look at its checks — the ACTIONS tab's, never a look —,
   * the made-at moment and persona its wire rows do not carry, and each linked
   * Tade Server's newest glance, by its tile's id on the rail.
   */
  glanceBeside(): GlanceBeside {
    return {
      checks: (task) => this.wire.live?.seenActions(task) ?? null,
      queuedTasks: () => this.collections().tasks,
      elsewhere: () =>
        (this.wire.opts.linkedServers?.held() ?? []).flatMap((held) =>
          held.glance !== undefined && 'said' in held.glance
            ? [{ place: held.name, said: held.glance.said }]
            : [],
        ),
      // The strip's away chip (`facts`) and its orchestrator's model, read as the strip reads them.
      strip: () => {
        const { provider, model, thinking } = this.config().orchestrator
        return {
          away: this.awayNow(),
          model: model ? (provider ? `${provider}/${model}` : model) : null,
          thinking: thinking ?? null,
        }
      },
    }
  }

  /** A task's revision as this window's rows have it: what a device's `was` is compared against. */
  taskRevOf(task: string): string | null {
    const facts = this.factsOn(task)
    return facts === null ? null : taskRev(facts)
  }

  /**
   * What a project's queued work, schedules and checks are read out of, for a
   * Tade Server's own Tade to say where they stand (`look`): the very doors
   * the away view's `retell`, `timer`, `clock` and `check` compare against.
   */
  standingDoors(): StandingDoors {
    const { client } = this.wire.opts
    const trees = this.treesHalf().trees
    return {
      projects: () => Object.keys(this.config().projects),
      queued: () => this.wire.live?.queued ?? [],
      // One look at the facts for every piece, as the window's own rows read them.
      queueStates: () => {
        const live = this.wire.live
        if (!live) return new Map()
        const facts = live.queueFacts()
        return new Map(live.queued.map((item) => [item.task, queueStateOf(item, facts)]))
      },
      schedules: () => client.schedules(),
      views: () => scheduleViews(client.schedules(), this.wire.live ?? null, this.wire.now()),
      checks: (project) => trees.read('checks', { project, task: '' }),
      queueEvents: () => this.wire.live?.queueFacts().events ?? [],
    }
  }

  /** A project's revision as this window's rows have it: what an `add`'s `was` is compared against. */
  projectRevOf(project: string): string | null {
    const facts = projectSeen(this.collections().projects, project)
    return facts === null ? null : projectRev(facts)
  }

  /**
   * Start listening, if a person turned it on: from `begin`, and from `follow`.
   *
   * A `web_enabled` line goes in the journal with what it came up as and what
   * it actually bound — the second half being what a config cannot say, and
   * the half somebody reading the journal a month later needs in order to
   * know whether anything was reachable at all.
   */
  async open(): Promise<void> {
    if (this.behindServer) return
    const [name] = await Promise.all([localNameHere(), this.askTailnet()])
    this.localName = name
    const surface = this.surface()
    this.wanted = builtFrom(surface)
    if (!surface.enabled || this.server !== null) return
    this.problem = null
    // `tade/1` at this listener: opened before it is built, so the first
    // request finds it, and over the devices already linked here.
    this.link = await this.openLink()
    // What was said before it opened is the record's, never said back again.
    this.repliesSeen = new WeakSet(this.wire.state.transcript.entries)
    this.toolsSeen = new Set(
      this.wire.state.transcript.entries.flatMap((entry) =>
        entry.kind === 'tool' ? [entry.id] : [],
      ),
    )
    // Where the turn stands now: one the journal left open is ended in words.
    this.turnLine(null)
    // And each company orchestrator's, from what it holds now: what was said before is the record's.
    for (const { id } of this.deps.talks?.() ?? []) if (id !== null) this.talkLinesOf(id)?.moved()
    const server = this.build(surface, {})
    this.server = server
    const bound = await server.listen()
    this.health.up(server.public === null ? null : surface.publicName)
    await this.log({
      type: 'web_enabled',
      detail: {
        enabled: true,
        bind: surface.bind,
        port: surface.port,
        bound: bound.join(' '),
        public: server.public === null ? '' : (surface.publicName ?? ''),
      },
    })
    if (bound.length === 0) {
      // Every address refused the bind. Named, never a quiet success: a URL in
      // somebody's hand that goes nowhere is worse than a surface that said it
      // could not come up. The per-address reason is already a `warning`.
      this.problem = `nothing could listen on port ${surface.port}`
      this.deps.news(`the away view could not listen on port ${surface.port}`)
    }
    await this.readList()
    await this.push.open()
  }

  /**
   * Away's server as this window holds it: the whole of what it answers, for
   * a listener of its own (`open`) or behind a Tade Server's address
   * (`serveLinked`), which hands it its door.
   */
  private build(surface: Surface, extra: { linked?: LinkedDoor }): WebServer {
    const trees = this.treesHalf()
    const plain = this.plainHalf()
    return webServer({
      home: this.wire.opts.home,
      surface,
      // **The person's own devices see this machine's paths** (`shownUnder`),
      // and open what they can read from them (`web-opened.ts`). A Tade
      // Server's held Tade (`scope`) is read by a team: there they stay hidden.
      ...(this.wire.opts.client.scope === null
        ? { pathsShown: homedir(), opened: this.openedHalf(), previews: this.previewsHalf() }
        : {}),
      readingFor: (reach) => this.readingFor(reach),
      talks: () => this.deps.talks?.() ?? [],
      confirm: (ask) => this.confirm(ask),
      // `tade/1`, only at this machine's own listener (`openLink`), never behind a server's.
      ...(this.link === null || extra.linked !== undefined ? {} : { link: this.link.web() }),
      ...halvesFor(surface, {
        notifications: () => ({ half: this.push.half(), key: () => this.push.key() }),
        tade: this.wire.opts.client,
        home: this.wire.opts.home,
        config: () => this.config(),
        seen: (task) => this.factsOn(task),
        documents: () => documentsListed(this.wire.live ?? null),
        refused: (task) => sendRefused(this.wire, task),
        projects: () => this.collections().projects,
        lifecycle: this.deps.lifecycle,
        finish: trees.finish,
        plain: plain.acting,
        presses: pressDoorsFor(this.wire, this.deps, trees.finish),
        ...(this.deps.threads === undefined
          ? {}
          : {
              threads: this.deps.threads.acting,
              threadSay: (...said) => this.threadSaid(...said),
            }),
        ...this.cardsActing(),
        ...(this.deps.always === undefined ? {} : { always: this.deps.always }),
        queue: () => ({
          items: this.wire.live?.queued ?? [],
          events: this.wire.live?.queueFacts().events ?? [],
        }),
        startAlone: (task, write) => startAlone(this.wire, task, write),
        talking: () => this.talking(),
        devices: () => this.mustKnow(),
        conversation: () => this.conversation(),
        talk: this.deps.talk,
        talkWith: this.deps.talkWith,
        now: () => this.wire.now(),
      }),
      // A verb naming another place is carried there (`acted.ts`), only with acting on.
      ...(surface.acting && this.deps.places ? { places: this.deps.places } : {}),
      answers: this.answers(),
      earlier: this.earlierHalf(),
      activity: this.activityHalf(),
      ...this.findingHalf(),
      said: saidFor({
        reading: () => this.deps.said?.() ?? null,
        trouble: (err) => this.wire.note(err),
      }),
      // The extensions' sections down the side, as a device's `lists` read says them.
      ...(this.deps.lists === undefined
        ? {}
        : {
            lists: async (query: string) => {
              const read = await this.pageReads(AbortSignal.timeout(READ_HERE_MS)).read(
                { name: 'lists', task: 'here', n: null, query },
                '',
                READ_HERE_MOST,
                AbortSignal.timeout(READ_HERE_MS),
              )
              return typeof read === 'string' ? read : null
            },
          }),
      gateLooks: this.gateLooks(),
      // Everything asked for here, for the to-do list: never on a server, whose users share a journal.
      ...(this.wire.opts.client.scope !== null
        ? {}
        : {
            job: (ask) => this.jobRead(ask, JOB_PART),
            todos: (item: string | null) =>
              todosOut(
                this.wire,
                this.lanes.keys(() => knownHere(this.wire, this.config())),
                item,
              ),
          }),
      ...this.workHalf(),
      ...this.documentsHalf(),
      // Shares: the person's own devices make and revoke them, and a reader's door opens one.
      ...(this.deps.sharing === undefined || this.wire.opts.client.scope !== null
        ? {}
        : { sharing: this.deps.sharing }),
      ...this.shellsHalf(),
      skills: this.skillsHalf(),
      trees: trees.trees,
      plain: plain.plain,
      // The Threads place, read by the page as a device reads it over `tade/1` (`thread-reads.ts`).
      ...(this.deps.threads === undefined ? {} : { threads: this.deps.threads.reads }),
      saidPicture: (id) => (this.talking() ? this.pictureIn(id) : Promise.resolve(null)),
      saidFile: (id) => this.fileIn(id),
      // A picture made small for the row under its message (`?thumb=1`), off the window's thread.
      thumb: (picture) => thumbOf(picture, (err) => this.thumbTrouble(err)),
      looking: (device, at) => this.push.looking(device, at),
      // Tade started again from the person's own phone, as the strip's reload.
      restarting: this.restarting,
      // `/login` from the person's own phone: its sign-in, run here and typed into from there.
      orchestratorSignIn: this.signIn,
      // Settings › Accounts, and an account's sign-in from away.
      ...(this.deps.accounts && { accounts: this.deps.accounts }),
      ...(this.deps.projects && { projects: this.deps.projects }),
      // The guided page that connects GitHub (`web-connect.ts`): this
      // machine's own door, and the callbacks it sends a browser to.
      connecting: connectingFor({
        config: () => this.config(),
        settings: this.deps.settings,
        now: () => this.wire.now(),
      }),
      // This machine's away view, for the page's own AWAY screen.
      awayThere: awayThereFrom({
        home: this.wire.opts.home,
        facts: () => this.panelFacts(),
        sessions: () => this.sessions(),
        tickets: this.tickets,
        log: (line) => this.log(line),
        // `tade server link`'s act, through the linked servers this window holds.
        ...(this.wire.opts.linkedServers?.link === undefined
          ? {}
          : {
              link: (url: string) =>
                (this.wire.opts.linkedServers as Required<ServerSource>).link(url, machineLabel()),
            }),
        // The panel's own Allow and Deny, for the one that is asking now.
        answerAsking: async (at, allow) => {
          const asking = this.asking ?? this.linking
          if (asking === null || asking.at !== at) {
            throw new Error('that device is not asking any more')
          }
          await this.decide(allow)
        },
      }),
      tickets: this.tickets,
      streams: this.streams,
      tell: heard(
        this.log,
        (said) => this.deps.news(said),
        () => this.reread(),
      ),
      now: () => this.wire.now(),
      ...extra,
    })
  }

  /**
   * Serve Away behind a Tade Server's own address (design: Away replaces the
   * desk at the server's `/`, 23 Dec): no listener of this window's, the
   * server's door (`linked-door.ts`) admitting its own devices by their tade/1
   * session, and `devices` — the server's, asked now — counted as this
   * view's for as long as each session holds. Built at once and kept; the
   * server says which door each request is (`awayListener`). With acting and the
   * orchestrator on, as every one of a person's own devices may.
   */
  serveLinked(opts: {
    door: LinkedDoor
    devices: () => readonly { id: string; label: string; until: number }[]
    origin: string
    passkeyHours: number
  }): (
    req: IncomingMessage,
    res: ServerResponse,
    listener: 'loopback' | 'public',
  ) => Promise<void> {
    // The one slot is the server's from here on: a listener of this window's
    // own that `surfaces.web` started is closed, and `open`/`follow` stand aside.
    this.behindServer = true
    const was = this.server
    this.server = null
    if (was !== null)
      void was.close().catch((err: unknown) => {
        this.deps.news(`the away view's own listener did not close: ${String(err)}`)
      })
    const host = new URL(opts.origin).host
    const surface = linkedSurface(host, opts.passkeyHours, this.config().surfaces.web.port)
    this.behindSurface = surface
    this.linkedDevices = () =>
      opts.devices().map((one) => ({ ...linkedDevice(one.id, one.label, host), until: one.until }))
    const server = this.build(surface, { linked: opts.door })
    this.server = server
    // What phones asked to be pushed, read once as a listener of its own reads it (`open`).
    void this.push.open().catch((err: unknown) => this.wire.note(err))
    return (req, res, listener) => server.handle(req, res, listener)
  }

  /** When the public listener was last tried again, and whether a try is under way. */
  private publicTried = 0
  private publicTrying = false

  /**
   * The public listener tried again, every `PUBLIC_AGAIN_MS`, while a public
   * name is set and it is not up: its directory is root's to make, and on a
   * box being set up it is made after the away view was turned on, which
   * otherwise needed a restart nobody was told about. A stat while it is not
   * there, nothing once it is up, and said in the news when it comes up.
   */
  private publicAgain(now: number): void {
    const server = this.server
    if (server === null || server.public !== null || server.publicTrouble === null) return
    if (this.publicTrying || now - this.publicTried < PUBLIC_AGAIN_MS) return
    this.publicTried = now
    this.publicTrying = true
    void server
      .listenPublicAgain()
      .then((up) => {
        if (!up || this.server !== server) return
        const name = this.surface().publicName
        this.health.up(name)
        this.deps.news(`the away view now answers Caddy for ${name ?? 'the public name'}`)
      })
      .catch((err: unknown) => {
        this.deps.news(`the away view could not try Caddy's socket again: ${String(err)}`)
      })
      .finally(() => {
        this.publicTrying = false
      })
  }

  /** Close every stream, then the listener; no code or question at the door outlives it. Safe twice. */
  async stop(): Promise<void> {
    const server = this.server
    this.server = null
    this.health.up(null)
    this.projectors.clear()
    this.caughtUp.clear()
    this.tickets.clear()
    this.asking?.answer({ let: false, why: 'nobody answered' })
    this.asking = null
    const link = this.link
    this.link = null
    this.linking = null
    if (link !== null) {
      for (const id of link.devices().map((one) => one.id)) this.forget(id)
      // A turn still open is ended in words, so no device draws one nobody says the end of.
      this.turnLine('this machine’s Away stopped', true)
      await this.turnTail
      this.turnTold = null
      for (const one of this.talkLines.values()) await one.close('this machine’s Away stopped')
      this.talkLines.clear()
      await link.close()
    }
    if (this.partsDue !== null) clearTimeout(this.partsDue)
    this.partsDue = null
    this.parts.clear()
    if (server === null) return
    await server.close()
    this.shells?.stop()
    this.shells = null
    await this.log({ type: 'web_enabled', detail: { enabled: false } })
  }

  /**
   * One beat, on `Live`'s existing refresh.
   *
   * **Nothing at all is built for nobody.** The beat marks what the last one
   * built as stale and then does two things: advances the projection for each
   * device with a stream open (`Streams.projected`), and lets the streams do
   * their own time-based work. With nobody connected both are empty loops —
   * so an enabled away view nobody is looking at costs one assignment every
   * two seconds, and in particular runs none of the four folds over the
   * journal that building a projection needs. `test/away.test.ts` asserts that
   * as a count of reads rather than as this sentence.
   *
   * The collections are built *on demand* instead (`collections`), because a
   * request is not idle — and memoised until the next beat, so four tabs of
   * one phone asking at once is one build.
   */
  /**
   * Every open page, and every one opened after — on this listener or the next
   * this window starts — is told a newer version of Tade is on disk than the
   * one running (`own-version.ts`), and which, so a page that put the bar away
   * for it keeps it away and is shown it again for the next.
   */
  restart(version: string): void {
    this.streams.restartAll(version)
  }

  beat(): void {
    // A glance's devices are nudged whether or not this machine's own page listens: a Tade
    // Server's held Tade may serve no page and still be glanced at (`nudgesThere`).
    if (this.server === null) {
      this.nudge()
      return
    }
    const now = this.wire.now()
    this.held = null
    this.beatAt = now
    for (const followed of this.streams.followed()) {
      const held = this.trusted().find((one) => one.id === followed.device)
      if (held === undefined) continue
      const reach = reachOfKey(held.id, followed.key)
      const delta = this.projectorFor(reach).beat(this.inputFor(reach), now)
      // Marked as caught up, so a request arriving between beats answers from
      // what this beat built rather than building a second projection for the
      // same input to be told nothing changed.
      this.caughtUp.set(followed.key, now)
      if (delta !== null) this.streams.push(followed.key, delta, now)
    }
    // Heartbeats, clients that stopped reading, sessions that ran out: all of
    // it on this beat and nowhere else, which is what "no unbounded timers"
    // means mechanically.
    this.streams.beat(now)
    // Agents' screens, for whoever is still looking: a comparison and a return
    // when nobody is (`web-lanes.ts`), and never a wait on the driver.
    this.lanes.beat(now)
    // A sign-in from away: whether it ended, and its screen while somebody looks.
    this.signIn.beat(now)
    // And the one thing `streams.beat` cannot know: a device revoked somewhere
    // other than this window — `tade web revoke`, `tade web off`. Fired and
    // not awaited, because the beat is synchronous and the window draws on
    // this thread; `web-sessions.ts` has the whole argument.
    void letGoOfRevoked(this.sessions())
    // And the notifications: nothing awaited — somebody else's latency.
    // Not while who is paired is not known: none is sent, and none is let go as
    // a signed-out device's.
    if (this.unread === null) this.push.beat()
    // And the public listener's certificate and version, on clocks of their own.
    this.health.beat()
    this.publicAgain(now)
    this.lapseLinking(now)
    this.nudge()
    if (
      this.asking !== null ||
      this.linking !== null ||
      this.streams.listening().length !== this.readers
    )
      this.wire.draw()
  }

  /**
   * This machine's own projection, whole: what a Tade
   * Server's held Tade glances at (`glanceOf`). Built at most once a beat, by a
   * projector of its own, and only when asked — **whether or not this
   * machine's own page is on**. With the listener off there is no beat
   * here to build it on, so it is built at most once a second; its projector's
   * epoch is the cursor it is told under, and a listener starting or stopping
   * here is a new one, told whole.
   */
  own(): Snapshot | null {
    const held = this.projectorFor(OWN)
    const now = this.wire.now()
    const at = this.server === null ? now - (now % OWN_EVERY_MS) : this.beatAt
    if (this.caughtUp.get(OWN.device) !== at) {
      this.caughtUp.set(OWN.device, at)
      held.beat(this.inputFor(OWN), now)
    }
    return held.snapshot()
  }

  /**
   * Whether the Mac app on this machine posts its own notices now: a device whose
   * hello said `notices` holds a socket on this machine's own link (THREADS.md
   * §6.3). The window's OSC 777 steps aside while it does, so one wait is said once.
   */
  macPosts(): boolean {
    return (this.link?.server.noticed().length ?? 0) > 0
  }

  /**
   * The conversation just moved: what is new of it goes to the pages that asked
   * (`parts.ts`), gathered for `PARTS_EVERY_MS` so a reply of a thousand pieces
   * is five frames a second. **One timer, only while words arrive**: with
   * nobody asking this is one look at the streams.
   */
  talkMoved(id?: string): void {
    // A company orchestrator's conversation: its own lines over `tade/1`, and nothing of Tade's.
    if (id !== undefined) {
      this.talkLinesOf(id)?.moved()
      return
    }
    this.repliesSaid()
    this.turnLine(null)
    if (this.partsDue !== null || this.server === null) return
    if (!this.streams.partial) {
      this.parts.clear()
      return
    }
    this.partsDue = setTimeout(() => {
      this.partsDue = null
      if (this.server === null || !this.streams.partial) return
      const talk = this.talkNow()
      if (talk === null) return
      const lines = talk.lines.slice(-PARTS_OF)
      const rows = withCalls(chatRows(lines, talk.known, talk.devices), { ...talk, lines })
      this.streams.part(this.parts.of(rows, writingOut(talk).writing), this.wire.now())
    }, PARTS_EVERY_MS)
    this.partsDue.unref()
  }

  /**
   * The collections, built at most once per beat and only if somebody asked.
   *
   * `null` for the world before the first look is **not** an empty workspace:
   * `unknown` is first-class, and an empty one would reach a phone as *nothing
   * is running*. What it reaches the page as instead is a projection with no
   * rows and its own freshness, which the page draws as *nothing read yet*.
   */
  private collections(): AwayHeld {
    // With no listener there is no beat to let go of them (a Tade Server's
    // held Tade, whose away view is off), so they are held for the same while
    // `own` is: otherwise its first answer was the world for ever, and a task
    // queued and started since was "nothing here" to every act on it.
    if (this.server === null && this.held !== null) {
      const now = this.wire.now()
      if (now - this.heldAt >= OWN_EVERY_MS) this.held = null
    }
    const held = this.held
    if (held !== null) return held
    this.heldAt = this.wire.now()
    const live = this.wire.live
    const world = live?.world ?? null
    const made =
      live === null || world === null
        ? nothingYet()
        : awayCollections(
            partsFrom(this.wire, live, world, {
              upSince: this.upSince,
              records: this.records,
              factory: this.deps.factory(),
            }),
          )
    // **The conversation goes over the top**, because it is the window's and
    // not the world's: `null` from `nothingYet` would say *talking is not
    // turned on* until `Live` has looked once — the first second of a window.
    this.held = { ...made, talk: this.talkNow() }
    return this.held
  }

  /**
   * The devices again, after one was paired or signed out.
   *
   * Read **whether or not anything is listening**, because the list is the
   * mitigation: a window with the away view off still has to be able to show
   * every device there is and disconnect them, and a panel that said *no
   * device is paired* over a file holding three would be the one lie this
   * panel exists to prevent. It is a file read on a person's own act, not on
   * a beat.
   */
  async reread(): Promise<void> {
    const read = await this.readList()
    if (read !== null && read.skipped > 0) {
      this.problem = `${read.skipped} line(s) of the paired-device list could not be read`
    }
    this.wire.draw()
  }

  /** How many reads of the list were started, and which of them is the one kept. */
  private listAsked = 0
  private listKept = 0

  /**
   * The list, read and kept, unless a read that started later is already kept.
   * A beat reads it without being waited for, so its read can end after one
   * that started later, and would put back a device disconnected in between.
   * Null where the list could not be read: `unread`, and never an empty list.
   */
  private async readList(): Promise<Awaited<ReturnType<typeof readDevices>> | null> {
    this.listAsked += 1
    const mine = this.listAsked
    try {
      const read = await readDevices(this.wire.opts.home)
      if (mine > this.listKept) {
        this.listKept = mine
        this.devices = read.devices
        this.unread = null
      }
      return read
    } catch (err) {
      if (!(err instanceof DevicesUnread)) throw err
      if (mine > this.listKept) {
        this.listKept = mine
        if (this.unread === null) this.deps.news(err.message)
        this.unread = err
      }
      return null
    }
  }

  /**
   * Why the list could not be read, or null where the last read of it could.
   * Meanwhile `devices` is what the panel draws and nobody's authority: what
   * may be sent, armed or asked reads `trusted` or `mustKnow`.
   */
  private unread: DevicesUnread | null = null

  /** The devices somebody may act on: none while the list cannot be read. */
  private trusted(): readonly Device[] {
    return this.unread === null ? [...this.devices, ...this.linkedNow(), ...this.tadeOne()] : []
  }

  /** The same for a request, which is told why instead. */
  private mustKnow(): readonly Device[] {
    if (this.unread !== null) throw this.unread
    return [...this.devices, ...this.linkedNow(), ...this.tadeOne()]
  }

  /**
   * The devices linked over `tade/1` here (`away-link.ts`): devices of this
   * view's for as long as they are linked — their words arm as a paired
   * phone's, the panel lists them, and revoking one ends its sockets.
   */
  private tadeOne(): readonly Device[] {
    return this.link?.devices() ?? []
  }

  /**
   * A Tade Server's own devices with a session on its Away now
   * (`serveLinked`): each a device of this view's, for as long as its session
   * — so the beat projects for it, its words arm, and a revoke is gone from
   * the next read. None on a laptop.
   */
  private linkedNow(): readonly Device[] {
    return this.linkedDevices?.() ?? []
  }

  private linkedDevices: (() => readonly Device[]) | null = null

  /**
   * The devices notifications and Live Activities may go to: this view's own,
   * and — behind a Tade Server — every phone the person linked there and has
   * not revoked, with a session now or not (`pushesThere`), so a session
   * lapsing is never read as a phone signed out.
   */
  private pushedTo(): readonly Device[] {
    const own = this.trusted()
    if (this.unread !== null) return own
    const there = this.pushedThere().filter((one) => !own.some((mine) => mine.id === one.id))
    return [
      ...own,
      ...there.map((one) =>
        linkedDevice(one.id, one.label, this.behindSurface?.trustedHosts[0] ?? ''),
      ),
    ]
  }

  private pushedThere: () => readonly { id: string; label: string }[] = () => []

  /**
   * Where a Tade Server's held Tade posts its person's notices (`postsThere`):
   * the server's own sockets that said `notices`. Null on a laptop, which
   * posts down its own link.
   */
  private postsTo: {
    devices: () => readonly string[]
    post: (device: string, notice: PostedNotice) => number
    clear?: (device: string, threads: readonly string[]) => void
  } | null = null

  /**
   * A Tade Server's own sockets for its person's devices that post their own
   * notifications (`tade/1`'s `notices`), as `server-tade.ts` holds them: the
   * devices with one open now, and the door a notice goes down.
   */
  /**
   * A Tade Server's own sockets, told when what its person's glance shows has moved (`changed`):
   * this person's devices alone, down the server's sockets. Null on a laptop, which nudges down
   * its own link.
   */
  private nudgesTo: (() => number) | null = null

  /** Hand the server's nudge to this view's beat (`server-tade.ts`); the function handed back lets go. */
  nudgesThere(nudge: () => number): () => void {
    this.nudgesTo = nudge
    return () => {
      if (this.nudgesTo === nudge) this.nudgesTo = null
    }
  }

  /** The `(epoch, rev)` of this machine's whole projection when a device was last nudged. */
  private nudgedAt: string | null = null

  /**
   * Nudge the devices that read a glance (`changed`) when this machine's whole projection — what
   * a glance is made from (`glanceOf`) — moved since they were last nudged: a comparison of two
   * numbers on the beat, and a projection built only while somebody holds a socket that is nudged,
   * at most once a beat (`own`). The device glances again; nothing of what moved goes with it.
   */
  private nudge(): void {
    const link = this.link?.server ?? null
    const anyone = this.nudgesTo !== null || (link?.connected().length ?? 0) > 0
    if (!anyone) return
    const own = this.own()
    if (own === null) return
    const at = `${own.fresh.epoch}:${own.fresh.rev}`
    if (at === this.nudgedAt) return
    this.nudgedAt = at
    if (this.nudgesTo !== null) this.nudgesTo()
    else link?.changed()
  }

  postsThere(posts: {
    devices: () => readonly string[]
    post: (device: string, notice: PostedNotice) => number
    clear?: (device: string, threads: readonly string[]) => void
  }): () => void {
    this.postsTo = posts
    return () => {
      if (this.postsTo === posts) this.postsTo = null
    }
  }

  /**
   * A Tade Server's person's phones, asked now at every beat, for what they
   * are pushed (`server-tade.ts`), and the keeper the server hands their
   * `push` frames to: kept among this view's own subscriptions.
   */
  pushesThere(
    devices: () => readonly { id: string; label: string }[],
  ): (device: string, ask: PushAsk) => Promise<LinkOutcome | string> {
    this.pushedThere = devices
    return (device, ask) => this.push.asked(device, ask)
  }

  /** Every token a device would be pushed to now: none once it is revoked (tests and the server's suite). */
  pushTokens(device: string): string[] {
    return this.push.tokensFor(device)
  }

  /** Whether Away is served behind a Tade Server's address (`serveLinked`): no listener of its own. */
  private behindServer = false

  /**
   * A paired device's name, for a sentence about something it did (a start,
   * `whyStarting`): null where the list does not know it, never the id.
   */
  deviceName(id: string): string | null {
    const label = this.devices.find((one) => one.id === id)?.label.trim() ?? ''
    return label === '' ? null : label.slice(0, 120)
  }

  /**
   * The window's own approve/deny keys, pressed with no panel open.
   *
   * Letting a device in is the same act in the same vocabulary as approving a
   * tool call, so it is the same pair of keys rather than a second pair to
   * learn — and it takes precedence while a device is asking, because that
   * question has a sixty-second deadline in front of you and an approval does
   * not. **But its card is on no screen while the panel is shut**, so the key
   * opens the panel on it and answers nothing: a yes to a device nobody can
   * see is a device in your control room, and the card in front was the
   * agent's. With nothing asking, the keys go where they always went — but for
   * a yes to a card the window did not draw, which is refused with why (`unseen`).
   */
  async keyed(allow: boolean, unseen: string | null = null): Promise<void> {
    if (this.asking === null && this.linking === null) {
      if (unseen === null) await this.deps.decided(allow)
      else {
        notify(this.wire, unseen)
        this.wire.draw()
      }
      return
    }
    this.wire.put({ ...this.wire.state, panel: { ...awayPanel(), said: ASKING_FIRST } })
    this.wire.draw()
  }

  /**
   * A yes or a no from the panel, which answers only while the card is drawn
   * (`awayKey`). With nothing asking, the key is the window's own and asks the
   * window's own question — whether an agent's card is in front
   * (`approvalInFront`) — which says no while a panel covers the pane, so the
   * agent behind it is not answered and the panel says why.
   */
  async decide(allow: boolean): Promise<void> {
    if (this.asking === null && this.linking !== null) return this.decideLink(allow)
    const asking = this.asking
    if (asking === null) {
      const shown = this.wire.state.panel
      if (approvalInFront(this.wire.state)) await this.deps.decided(allow)
      else if (shown?.kind === 'away') {
        this.wire.put({ ...this.wire.state, panel: { ...shown, said: BEHIND_THE_PANEL } })
      } else notify(this.wire, BEHIND_THE_PANEL)
      return
    }
    this.asking = null
    // A yes is all of it: every paired device is the person's own.
    asking.answer(allow ? { let: true } : { let: false, why: 'refused' })
    await this.reread()
    this.wire.draw()
  }

  panel(): Frame['panel'] {
    // Settings › Intake says where the guided pages that connect a source
    // are, and only this subject knows whether its door is up to serve them.
    const shown = this.wire.state.panel
    if (shown?.kind === 'settings' && onSection(shown, 'intake')) {
      return { connect: this.connectHere() }
    }
    if (codeShownOn(this.wire.state.panel) === null) return {}
    const surface = this.surface()
    keepCode(this.tickets, surface, (this.server?.bound.length ?? 0) > 0, this.wire.now())
    return { away: this.view() }
  }

  /** The strip's chip (`Frame.remote`): what is listening, and how many devices are reading. */
  /**
   * Where this machine's away view answers a link handed out here
   * (`wire/links.ts`): the phone's https door where there is one, else this
   * laptop's own, as the panel draws them; null while nothing listens.
   */
  address(): string | null {
    const facts = this.panelFacts()
    return remoteOf(facts)?.url ?? localOf(facts)?.url ?? null
  }

  /** Where a program on this machine reaches it, or why it cannot. */
  whereHere(): { address: string | null; why: string | null } {
    const at = localOf(this.panelFacts())
    if (at !== null) return { address: at.loopback, why: null }
    return { address: null, why: this.problem ?? 'nothing is listening on this machine' }
  }

  /**
   * The app that started this Tade, let in as a device of this machine
   * (`AwayLink.letIn`); null where the person had taken it off. Called only by
   * `tade serve --parent`, for what it read off its own pipe.
   */
  async letInParent(key: string, label: string): Promise<string | null> {
    if (this.link === null) throw new Error(this.whereHere().why ?? 'no device can be linked here')
    const device = await this.link.letIn(key, label)
    return device?.id ?? null
  }

  /** The orchestrator's sign-in pressed by the app that started this Tade; null for no such press. */
  signInParent(press: unknown): SignInStanding | null {
    return signInPress(press, PARENT_DEVICE, this.signIn)
  }

  facts(): Partial<Frame> {
    const remote = this.awayNow()
    this.readers = remote.devices
    return { remote }
  }

  /**
   * Whether this machine can be reached away, and how many pages read it now:
   * the strip's chip (`Frame.remote`) and a glance's (`Glance.foot`). Behind a
   * Tade Server the server's door is the listener, so it is on while it serves.
   */
  private awayNow(): { on: boolean; devices: number } {
    const on = this.server !== null && (this.behindServer || this.server.bound.length > 0)
    return { on, devices: on ? this.streams.listening().length : 0 }
  }

  inputs(): PanelInputs {
    return {
      devices: this.devices.filter((one) => one.revoked === null).length,
      asking: this.asking !== null,
      bindings: this.config().surfaces.window.keys,
    }
  }

  /**
   * The one way the panel is opened: a command somebody types.
   *
   * A command rather than a fifth button in the footer, which is four controls
   * every window has: this is the one page whose whole subject is off by
   * default, and a grey button for a feature nobody turned on costs every
   * window a column to say nothing. `/` lists it and `ctrl+k` finds it, which
   * is how the window already offers a thing you ask for rather than press.
   */
  actions(): Actions {
    return {
      '/away': async () => {
        this.wire.put({ ...this.wire.state, panel: awayPanel() })
        if (this.server !== null) this.mint()
        this.wire.draw()
        // Awaited, so the first frame of the panel already has the devices on
        // it: a list that arrives one frame later is a list that reads, for a
        // moment, as nobody being paired.
        await this.reread()
      },
    }
  }

  submits(): Submits {
    return {
      away: (_panel, choice) => this.carry(choice ?? ''),
    }
  }

  /** What the panel's own controls do, there or on the Away page of Settings. It stays open. */
  async carry(control: string): Promise<void> {
    if (isConnect(control)) {
      // Pressed on Settings › Intake, which draws no `problem` of this
      // panel's: what went wrong is said in the conversation instead.
      try {
        await carryConnect(this.wire, control, this.connectHere(), this.deps)
      } catch (err) {
        notify(this.wire, err instanceof Error ? err.message : String(err))
      }
      this.wire.draw()
      return
    }
    this.problem = null
    try {
      if (control === AWAY_CONTROLS.code) this.mint()
      else if (control === AWAY_CONTROLS.allow) await this.decide(true)
      else if (control === AWAY_CONTROLS.deny) await this.decide(false)
      else if (control === AWAY_CONTROLS.all) {
        for (const one of this.tadeOne()) await this.revokeLinked(one.id)
        await revokeEvery(this.sessions(), this.tickets)
      } else if (isLocalLink(control)) {
        await carryLocalLink(this.wire, control, localOf(this.panelFacts())?.url, this.deps)
      } else if (isLink(control)) await carryLink(this.wire, control, this.tickets, this.deps)
      else if (control.startsWith(AWAY_CONTROLS.revoke)) {
        const id = control.slice(AWAY_CONTROLS.revoke.length)
        if (this.tadeOne().some((one) => one.id === id)) await this.revokeLinked(id)
        else await revokeOne(this.sessions(), id)
      }
    } catch (err) {
      // Said on the panel where the button was pressed, and never swallowed:
      // pressing Disconnect everything and watching nothing happen is the
      // failure this catch exists to make visible.
      this.problem = err instanceof Error ? err.message : String(err)
    }
    this.wire.draw()
  }

  /** What ending a session needs of this subject, in one place for all three. */
  private sessions(): Sessions {
    return {
      home: this.wire.opts.home,
      now: () => this.wire.now(),
      listening: () => this.streams.listening(),
      // A Tade Server's own devices with a session are devices too (`linkedNow`):
      // a stream of theirs ends when its session does, never for not being in this file.
      read: async () => {
        const read = (await this.readList())?.devices ?? null
        return read === null ? null : [...read, ...this.linkedNow(), ...this.tadeOne()]
      },
      unread: () => this.unread !== null,
      endStreams: () => this.streams.endQuietly(),
      letGo: (device, why) => {
        this.forget(device)
        void this.log({ type: 'web_revoked', detail: { device, why } })
      },
      news: (said) => this.deps.news(said),
      reread: () => this.reread(),
    }
  }

  /**
   * A device that is no longer one: its streams closed, and nothing of it kept.
   *
   * All three together, because two out of three is a projection and a
   * revision held for a device that cannot ask again — small, and the kind of
   * leak that is only ever found by reading this function.
   */
  private forget(id: string): void {
    this.streams.revoke(id, 'signed out')
    // Its own projection, and each place's it followed (`projectionKey`).
    for (const held of [this.projectors, this.caughtUp])
      for (const key of [...held.keys()])
        if (key === id || key.startsWith(`${id}@`)) held.delete(key)
    this.lanes.forget(id)
  }

  /** A fresh ticket for the address a phone would reach this on. */
  private mint(): void {
    if (this.server === null) return
    mintPairing(this.tickets, this.surface(), this.wire.now())
  }

  /**
   * Where the guided pages that connect a source answer now: this machine's
   * own door while it is up (`connectWhere`), and why not where it is not —
   * off, a `lan` bind, or a port another program held.
   */
  private connectHere(): ConnectWhere {
    const up = this.server !== null && this.server.bound.length > 0
    return connectWhere(this.surface(), up)
  }

  /** What the panel draws, out of what this subject holds at this moment. */
  private view(): AwayView {
    return awayView(this.panelFacts())
  }

  /** What this subject holds at this moment: what the panel and another machine read (`web-machine.ts`). */
  private panelFacts(): PanelFacts {
    const now = this.wire.now()
    const ticket = this.tickets.outstanding(now)[0] ?? null
    return {
      surface: this.surface(),
      bound: this.server?.bound ?? [],
      listening: this.server !== null && this.server.bound.length > 0,
      publicAt: this.server?.public ?? null,
      publicTrouble: this.server?.publicTrouble ?? null,
      network:
        this.server?.network != null && this.server.networkCa !== null
          ? { at: this.server.network, ca: this.server.networkCa.page }
          : null,
      tailnet: this.tailnet,
      health: this.health.lines(),
      ticket,
      asking: this.asking ?? this.linkingAsk(),
      devices: [...this.devices, ...this.tadeOne()],
      live: new Set([...this.streams.listening(), ...(this.link?.connected() ?? [])]),
      streams: this.streams.count,
      problem: this.unread?.message ?? this.problem,
      now,
    }
  }

  /**
   * Ask the person at the machine.
   *
   * The panel is opened rather than a line being printed somewhere, because
   * this is a question with a deadline and an answer that cannot be given
   * later. The promise is resolved by `decide`, or by the server's own
   * sixty-second deadline — which is an *answer* (nobody was there) and not a
   * failure, and which is why nothing here has a timer of its own.
   */
  private confirm(ask: PairingAsk): Promise<Confirmed> {
    return new Promise<Confirmed>((answer) => {
      this.asking = { ask, at: this.wire.now(), answer }
      this.wire.put({ ...this.wire.state, panel: awayPanel() })
      this.deps.news(`a device wants to pair: ${ask.label || 'unnamed'} from ${ask.from}`)
      this.wire.draw()
    })
  }

  /**
   * The orchestrator's turn, as `tade/1` says it on the person's conversation
   * (`TURN_TYPE`): a line as a turn begins and as it ends, written only while
   * the protocol is open here and only where it changed, so a device draws it
   * thinking and its `interrupt` names the line it began with. A turn the
   * journal left open — Tade closed mid-turn — is ended in words when it is
   * next read; `closing` ends one still open as the protocol stops.
   */
  private turnLine(why: string | null, closing = false): void {
    if (this.link === null && !closing) return
    const client = this.wire.opts.client
    const conversation = `orchestrator:${LAPTOP_USER}`
    this.turnTail = this.turnTail
      .then(async () => {
        const line = (busy: boolean, ended: string | null) =>
          client.log.append({
            type: 'orchestrator_turn',
            actor: conversation,
            task: null,
            detail: { conversation, busy, ...(ended === null ? {} : { why: ended }) },
          })
        if (this.turnTold === null) {
          const [newest] = await client.events({ types: ['orchestrator_turn'], limit: 1 })
          // A turn the journal left open is nobody's now: ended, so no stop names it.
          if (newest?.detail.busy === true) await line(false, 'Tade closed during the turn')
          this.turnTold = false
        }
        const busy = closing ? false : this.deps.talk.busy()
        if (busy === this.turnTold) return
        await line(busy, busy ? null : why)
        this.turnTold = busy
      })
      .catch((err: unknown) =>
        this.deps.news(
          `that the orchestrator's turn moved was not written down for tade/1: ${err instanceof Error ? err.message : String(err)}`,
        ),
      )
  }

  /**
   * A company orchestrator's `tade/1` lines, made as the protocol opens — or, for one the config
   * added since, the first time it moves — from what its conversation holds then.
   */
  private talkLinesOf(id: string): TalkLines | null {
    const link = this.link
    const talk = this.deps.talkWith?.(id) ?? null
    if (link === null || talk === null) return null
    const held = this.talkLines.get(id)
    if (held) return held
    const client = this.wire.opts.client
    const made = new TalkLines(id, LAPTOP_USER, {
      transcript: () => talk.transcript(),
      busy: () => talk.talk.busy(),
      append: (input) => client.log.append(input),
      turns: () => client.events({ types: ['orchestrator_turn'], limit: 200 }),
      backend: link.backend,
      known: () => this.lanes.keys(() => knownHere(this.wire, this.config())),
      places: { work: null, tade: this.wire.opts.home, home: homedir() },
      news: (words) => this.deps.news(words),
    })
    this.talkLines.set(id, made)
    return made
  }

  /**
   * The orchestrator's replies that settled since, said back into the person's
   * `tade/1` conversation (`AwayBackend.reply`), and the tools it reached for
   * that settled (`AwayBackend.tool`): each once, in the transcript's order, and
   * only while the protocol is open here — on the turn lines' own queue, so
   * each is written before the end of the turn that said it. A call read back
   * out of the record (`read`) was the record's before, and is not said again.
   */
  private repliesSaid(): void {
    const link = this.link
    if (link === null) return
    type Fresh = Extract<Entry, { kind: 'said' }> | Extract<Entry, { kind: 'tool' }>
    const fresh = this.wire.state.transcript.entries.filter((entry): entry is Fresh => {
      if (entry.kind === 'said')
        return entry.by === 'orchestrator' && !entry.streaming && !this.repliesSeen.has(entry)
      return (
        entry.kind === 'tool' &&
        entry.state !== 'running' &&
        entry.read !== true &&
        entry.yours !== true &&
        !this.toolsSeen.has(entry.id)
      )
    })
    if (fresh.length === 0) return
    for (const entry of fresh) {
      if (entry.kind === 'said') this.repliesSeen.add(entry)
      else this.toolsSeen.add(entry.id)
    }
    // Bounded as the transcript is: ids older than any line it still holds go.
    if (this.toolsSeen.size > TOOLS_SEEN_MOST) {
      const held = new Set(
        this.wire.state.transcript.entries.flatMap((one) => (one.kind === 'tool' ? [one.id] : [])),
      )
      for (const id of this.toolsSeen) if (!held.has(id)) this.toolsSeen.delete(id)
    }
    const known = this.lanes.keys(() => knownHere(this.wire, this.config()))
    const places = { work: null, tade: this.wire.opts.home, home: homedir() }
    this.turnTail = this.turnTail
      .then(async () => {
        for (const entry of fresh) {
          if (entry.kind === 'said') await link.backend.reply(entry.text, known)
          else await link.backend.tool(entry, known, places)
        }
      })
      .catch((err: unknown) =>
        this.deps.news(
          `the orchestrator's reply was not written down for tade/1: ${err instanceof Error ? err.message : String(err)}`,
        ),
      )
  }

  /**
   * `tade/1` at this machine's listener (`away-link.ts`), over this window's
   * journal, Away's own carries and its projection. Null on a Tade Server's
   * held Tade, whose server speaks the protocol at its own address, and where
   * the devices linked here could not be read — said, and no listener is
   * refused for it: Away serves its pages as before.
   */
  private async openLink(): Promise<AwayLink | null> {
    if (this.wire.opts.client.scope !== null) return null
    const client = this.wire.opts.client
    try {
      return await AwayLink.open({
        home: this.wire.opts.home,
        // A login off this machine's door, signed by a phone's enclave key, lasts what a passkey's would.
        passkeyMs: () => this.surface().passkeyMs,
        epoch: () => client.machine.epoch.id,
        journal: {
          read: (filter) => client.events(filter),
          subscribe: (fn, filter) => client.subscribe(fn, filter),
        },
        append: (input) => client.log.append(input),
        server: () => this.server,
        own: () => this.own(),
        // The companies' orchestrators a device may say into, as the page lists them.
        talks: () => this.deps.talks?.(),
        beside: this.glanceBeside(),
        // Where a project stands, and what its checkout holds, by the readers a
        // Tade Server's own Tade answers with, over this window's own doors.
        look: (project) =>
          standingOf(this.standingDoors(), project, () =>
            startSizesOf(
              project,
              this.own()?.tasks ?? [],
              this.wire.live?.queueFacts().events ?? [],
              this.wire.opts.home,
              this.config(),
            ),
          ),
        peek: peeker({
          projects: () => Object.keys(this.config().projects),
          here: (ask) => {
            const live = this.wire.live
            const root = this.config().projects[ask.project]?.root
            if (!live) return null
            return hereOf(
              {
                panes: this.wire.state.panes,
                focused: ask.task,
                project: ask.project,
                expanded: ask.open ?? [],
              },
              live,
              root ? expandHome(root) : null,
              { files: ask.open !== null },
            )
          },
          notes: (project) => this.wire.live?.notes(project) ?? [],
          // A laptop's agents work in its own checkouts and worktrees, read here.
          boxes: false,
          inBox: async () => null,
          baseOf: (task) => this.wire.live?.baseOf(task) ?? null,
          links: (task) => this.wire.live?.factsOf(task)?.links ?? [],
          now: () => this.wire.now(),
        }),
        // Where a phone's app is pushed, among this view's own subscriptions.
        push: (device, ask) => this.push.asked(device, ask),
        // The documents its agents wrote, as its Away's own route answers a paired phone.
        read: this.readsHere(),
        // What went with a person's words, named on their `said` line, while talking from away is on.
        files: (event) => (this.talking() ? this.saidFiles(event) : []),
        // The thread a question was asked in, its names cleaned as the page's are, on the same terms.
        ...(this.deps.threads?.askedIn === undefined
          ? {}
          : { inThread: (event: TadeEvent, id: string) => this.askedIn(event, id) }),
        // A device's own files, kept as its away view keeps a page's (`/api/ask/file`).
        hands: true,
        // Settings' Accounts, Projects and Groups, where the window holds them (`card-reads.ts`).
        cards: this.deps.accounts !== undefined && this.deps.projects !== undefined,
        // Which of the rest a device reads, where this window holds the half (`page-reads.ts`).
        pages: this.pagesHeld(),
        // Words a device said in a thread, taken as its Threads place takes the person's.
        ...(this.deps.threads === undefined
          ? {}
          : {
              threadSay: (
                thread: string,
                text: string,
                key: string,
                device: string,
                to?: readonly string[],
              ) => this.threadSaid(thread, text, key, device, undefined, to),
              threadModels: this.deps.threads.secondShape === true,
            }),
        asked: (code, ask) => this.askLink(code, ask),
        // Its terminals, read when a device asks: the listener's own `Shells`, built with it.
        shells: {
          follow: (id, since, cursor, signal, device) =>
            this.shells?.follow(id, since, cursor, signal, device) ??
            Promise.resolve({ why: 'off' as const }),
          older: (id, since, before) =>
            this.shells?.older(id, since, before) ??
            Promise.resolve({ why: 'off' as const, from: before, lines: [] }),
          lane: (lane, mode, bytes, ended) =>
            this.shells?.lane(lane, mode, bytes, ended) ??
            Promise.resolve('this machine’s Away is not listening'),
        },
        noted: (what) => {
          if (what.type === 'refused') return
          // A lane's own bytes at this machine's door, opened, taken or typed in: the line a Tade
          // Server writes for its own, counting keys and never saying them.
          if (what.type === 'terminal') {
            void this.log({
              type: 'web_did',
              ...(what.lane.endsWith('/agent')
                ? { task: what.lane.slice(0, -'/agent'.length) }
                : {}),
              detail: {
                device: what.device,
                tool: `shell ${what.act}`,
                about: what.lane,
                ...(what.keys === undefined ? {} : { keys: what.keys }),
                state: what.act === 'open' ? 'opened' : what.act === 'take' ? 'taken' : 'typed',
                why: 'done',
              },
            })
            return
          }
          void this.log({
            type: what.type === 'linked' ? 'web_paired' : 'web_revoked',
            detail: {
              device: what.device ?? '',
              ...(what.type === 'linked' ? { code: 'tade/1' } : { why: what.why ?? 'revoked' }),
            },
          })
        },
        clock: () => this.wire.now(),
      })
    } catch (err) {
      this.deps.news(
        `tade/1 is off on this machine's Away: its devices could not be read — ${String(err)}`,
      )
      return null
    }
  }

  /**
   * A device asking for a `tade/1` code: the person at this machine is asked,
   * on the same card a pairing asks on, and it lapses as a pairing does. One
   * at a time: a second while one waits is refused, and asks again.
   */
  private askLink(
    code: string,
    ask: { label: string; kind: string; from: string; host: string; here: boolean },
  ): void {
    const link = this.link
    if (link === null) return
    if (this.asking !== null || this.linking !== null) {
      void link.approve(code, false).catch((err: unknown) => this.wire.note(err))
      return
    }
    const pending = link.pending(code)
    this.linking = {
      code,
      label: ask.label,
      kind: ask.kind,
      from: ask.from,
      host: ask.host,
      here: ask.here,
      fingerprint: pending?.fingerprint ?? '',
      at: this.wire.now(),
    }
    this.wire.put({ ...this.wire.state, panel: awayPanel() })
    this.deps.news(`a device wants to link over tade/1: ${ask.label || 'unnamed'} from ${ask.from}`)
    this.wire.draw()
  }

  /** The waiting `tade/1` code, as the panel's asking card draws one. */
  private linkingAsk(): { ask: PairingAsk; at: number; answer: (said: Confirmed) => void } | null {
    const linking = this.linking
    if (linking === null) return null
    return {
      ask: { label: linking.label, from: linking.from, host: linking.host },
      at: linking.at,
      answer: () => {},
    }
  }

  /** The person's yes or no for the waiting `tade/1` code. */
  private async decideLink(allow: boolean): Promise<void> {
    const linking = this.linking
    const link = this.link
    this.linking = null
    if (linking === null || link === null) return
    try {
      const device = await link.approve(linking.code, allow)
      // Only a `local` device that asked at this machine's own door (`here`):
      // the Mac app on this Mac, never a device on the wifi.
      if (device !== null && device.kind === 'local' && linking.here) await this.keepThisMac()
    } catch (err) {
      this.problem = err instanceof Error ? err.message : String(err)
    }
    this.wire.draw()
  }

  /**
   * The Mac app on this machine let in at the window: its loopback door kept
   * for it past the away view being turned off (`surfaces.web.this_mac`,
   * THREADS.md §6.3). The person's own act, at the machine, through the one
   * door a setting is written by — so it is a `config_changed` line like any
   * other, said as the window's. It opens nothing wider: `surfaceOf` reads it
   * as loopback alone.
   */
  private async keepThisMac(): Promise<void> {
    if (this.config().surfaces.web.this_mac) return
    await this.deps.settings.writeKey('surfaces.web.this_mac', true, 'false')
    this.deps.news(`the Mac app may reach this machine on 127.0.0.1 alone: ${THIS_MAC_IS_LOOPBACK}`)
  }

  /** A code nobody answered in a pairing's minute: refused, as a pairing nobody answered is. */
  private lapseLinking(now: number): void {
    const linking = this.linking
    if (linking === null || now - linking.at < CONFIRM_MS) return
    this.linking = null
    void this.link?.approve(linking.code, false).catch((err: unknown) => this.wire.note(err))
  }

  /** One `tade/1` device revoked at the machine: told, its sockets ended, nothing of it kept. */
  private async revokeLinked(id: string): Promise<void> {
    await this.link?.revoke(id)
    this.forget(id)
  }

  /**
   * The reading for one device, caught up on demand.
   *
   * A device with a stream open is beaten by `beat`; one that only ever asks
   * `/api/snapshot` is not, so a request catches its projector up if the beat
   * has moved since it last did. **A request is not idle**, which is why doing
   * it here costs nothing in the case the budget was about.
   */
  private readingFor(reach: Reach): WebReading {
    const held = this.projectorFor(reach)
    return {
      snapshot: () => {
        this.catchUp(reach, held)
        return held.snapshot()
      },
      get rev() {
        return held.rev
      },
      agent: (task, seen = null) => {
        // The collections are the ones this beat built, memoised, never a look.
        const answer = agentOf(this.collections().tasks, task, this.agentIn(task), AGENT, seen)
        // **Asking is looking**: a device asking about a task that is here
        // makes the window read its screen, and a crafted name for a task
        // that is not costs nothing.
        if (answer.here) {
          this.lanes.watch(reach.device, task, this.wire.now())
        }
        return answer
      },
      // Its moments alone, for its Timeline: no lane is watched for these.
      activity: (task, held = null) =>
        activityOf(this.collections().tasks, task, held ?? this.newestMoments(task)),
      // **The conversation as it is now**, not as of the beat: what a look back
      // just read out of the record (`earlier`) is in it.
      chat: (before) => chatBefore(this.talkNow(reach.talk), before),
      // What was answered past what the snapshot carries, out of the same fold, as it is now.
      answered: (mine, after) => {
        const inbox = this.deps.inbox?.(this.known())
        return inbox === undefined
          ? { rows: [], more: false }
          : answeredBefore(inbox, mine, after, BUDGET)
      },
    }
  }

  /**
   * One of the orchestrator's calls' whole answer, read out of its own record
   * when a page opens it (`@tade/web`'s `answered.ts`). Never held: a page asks
   * once a press. A record that could not be read is said here, at the
   * machine, and to the page as `unread`, never as a call that answered nothing.
   */
  private answers(): WebAnswers {
    const read = async (what: string, asking: Promise<ToolAnswer | null>): Promise<AnswerIn> => {
      try {
        const found = await asking
        return found === null ? null : { result: found.result }
      } catch (err) {
        this.wire.note(
          new Error(
            `the away view could not read ${what}: ${err instanceof Error ? err.message : String(err)}`,
          ),
        )
        return 'unread'
      }
    }
    return {
      talk: (call) =>
        read(
          "what the orchestrator's call answered",
          this.wire.opts.callAnswer?.(call) ?? Promise.resolve(null),
        ),
      known: () => this.lanes.keys(() => knownHere(this.wire, this.config())),
    }
  }

  /**
   * The conversation with Tade read further back than a page holds
   * (`@tade/web`'s `earlier.ts`): through the window's own scrollback
   * (`Earlier`), so what is read is the window's as well.
   */
  private earlierHalf(): WebEarlier {
    return {
      talk: async (before, want, whose) => {
        const one = whose === undefined ? null : (this.deps.talkWith?.(whose) ?? null)
        const more = one === null ? this.deps.earlier : () => one.earlier()
        if (more === undefined) return true
        for (let round = 0; round < EARLIER_ROUNDS; round += 1) {
          const transcript = one?.transcript() ?? this.wire.state.transcript
          if (transcript.earlier === null) return true
          const held = chatLines(transcript).filter((line) => line.id < before).length
          if (held >= want) return true
          if (!(await more())) return false
        }
        return true
      },
      ready: () => this.calls.ready(),
      ...this.pagesBack(),
    }
  }

  /**
   * One agent's moments further back than `Live`'s newest lines, out of the
   * whole journal (`@tade/web`'s `activity.ts`): the index answers by task and
   * number, so a page is one indexed read. A journal that could not be read is
   * said here, at the machine, and to the page as `could not read`.
   */
  private activityHalf(): WebActivity {
    return {
      before: async (task, before, most) => {
        try {
          const events = await this.wire.opts.client.log.read({
            task,
            types: ACTIVITY_TYPES,
            before: Number(before),
            limit: most,
          })
          // A finish its gate held is told where it was let go of, as the newest are.
          const gates = await this.wire.opts.client.log.read({ task, types: [...GATE_READS] })
          const live = this.wire.live
          const finishes = (live ? live.afterGates(gates) : afterGates(gates, this.wire.now()))
            .events
          return activityBefore(events, task, most, {
            before: Number(before),
            finishes: finishes.filter((one) => one.type === 'task_done'),
          })
        } catch (err) {
          const why = err instanceof Error ? err.message : String(err)
          this.wire.note(new Error(`the away view could not read ${task}'s moments: ${why}`))
          return null
        }
      },
    }
  }

  /** One agent's newest moments, out of the journal lines the window holds. */
  private newestMoments(task: string): Moments {
    return activityIn(this.wire.live?.events ?? [], task, AGENT.activity)
  }

  /** What is further back than is held, where only the newest of it is (`earlierHeld`). */
  private pagesBack(): Pick<WebEarlier, 'page'> {
    const { record: door, earlierHeld } = this.wire.opts
    if (door === undefined || earlierHeld !== 'newest') return {}
    // Each conversation's own, since what one remembers is places in its record.
    const pages = new Map<string, ReturnType<typeof pagesBack>>()
    return {
      page: (before, signal, whose = '') => {
        const page = pages.get(whose) ?? pagesBack(this.onRecord(door, whose || undefined))
        pages.set(whose, page)
        return page(before, signal)
      },
    }
  }

  /** What reading the record for a device needs of this window, searching it or going back in it. */
  private onRecord(door: RecordDoor, whose?: string): Finding {
    const one = whose === undefined ? null : (this.deps.talkWith?.(whose) ?? null)
    return {
      door,
      ...(whose === undefined ? {} : { id: whose }),
      on: () => this.talking(),
      transcript: () => one?.transcript() ?? this.wire.state.transcript,
      reads: this.wire.opts.history !== undefined,
      theirs: (one ? () => one.theirs() : this.deps.theirs) ?? (async () => new Set()),
      asked: (one ? () => one.asked() : this.deps.asked) ?? (async () => []),
      known: () => this.lanes.keys(() => knownHere(this.wire, this.config())),
      places: { work: null, tade: this.wire.opts.home, home: homedir() },
      trouble: (err) => this.wire.note(err),
    }
  }

  /** Finding something in the whole of the conversation, where its record can be searched. */
  private findingHalf(): { finding?: WebFinding } {
    const door = this.wire.opts.record
    if (door === undefined) return {}
    const of = (whose?: string) => findingFor(this.onRecord(door, whose))
    return {
      finding: {
        find: (ask, signal) => of(ask.whose).find(ask, signal),
        place: (ask, signal) => of(ask.whose).place(ask, signal),
      },
    }
  }

  /** The documents this machine's work produced, as a page reads them. */
  private documentsHalf(): { documents?: WebDocuments } {
    return {
      documents: documentsFor({
        home: this.wire.opts.home,
        events: () => this.wire.live?.queueFacts().events ?? null,
        known: () => this.lanes.keys(() => knownHere(this.wire, this.config())),
        config: () => this.config(),
        places: (task) => this.placesOf(task),
        now: () => this.wire.now(),
        trouble: (task, err) =>
          this.wire.note(
            new Error(`the away view could not read a document of ${task}: ${err.message}`),
          ),
      }),
    }
  }

  /** Files opened from a path a device was shown: inside an open project, or its documents. */
  private openedHalf() {
    return openedFor({
      home: homedir(),
      tade: this.wire.opts.home,
      places: () => {
        const config = this.config()
        const roots = Object.values(config.projects).map((one) => expandHome(one.root))
        const worktrees = (this.wire.live?.world?.projects ?? []).flatMap((project) =>
          project.tasks.flatMap((task) => (task.worktree ? [task.worktree] : [])),
        )
        return [...new Set([...roots, ...worktrees])]
      },
      projects: () => Object.keys(this.config().projects),
      documents: () => {
        const events = this.wire.live?.queueFacts().events ?? null
        return events === null ? null : documentsHeld(events)
      },
      known: () => this.lanes.keys(() => knownHere(this.wire, this.config())),
      trouble: (err) => this.wire.note(err),
    })
  }

  /** What a project's work has come to, read and finished from a page. */
  private treesHalf(): TreesWired {
    return treesWired(this.wire, {
      config: () => this.config(),
      known: () => this.lanes.keys(() => knownHere(this.wire, this.config())),
      places: (task) => this.placesOf(task),
    })
  }

  /** This machine's terminals, and the one act on them (`web-shells.ts`). */
  /**
   * Which ports each agent's dev servers listen on, out of the world the
   * window last looked at (`previews.ts`): the very ports its row offers an
   * Open preview for, and no other. Asked at each request, never kept.
   */
  private previewsHalf(): WebPreviews {
    return {
      portsOf: (task) => {
        for (const project of this.wire.live?.world?.projects ?? []) {
          const found = project.tasks.find((one) => one.id === task)
          if (found !== undefined)
            return devServerPorts(
              found.lanes.flatMap((lane) => lane.ports ?? []),
              found.port,
            )
        }
        return []
      },
    }
  }

  private shellsHalf(): { shells: Shells; shellActs: Shells } {
    const { client } = this.wire.opts
    const shells = new Shells({
      client,
      projects: () => new Set(Object.keys(this.config().projects)),
      worktreeOf: (task) => this.wire.live?.worktreeOf(task) ?? null,
      nameOf: (task) =>
        this.wire.state.panes.find((pane) => pane.task === task)?.name ??
        task.split('/').at(-1) ??
        task,
      acting: () => this.surface().acting,
      known: () => this.known(),
      moved: () => {
        void this.wire.live
          ?.refresh()
          .catch((err: unknown) => this.wire.note(err instanceof Error ? err : new Error(why(err))))
      },
      trouble: (err) => this.wire.note(err),
      now: () => this.wire.now(),
    })
    this.shells = shells
    return { shells, shellActs: shells }
  }

  /** The plain screens, read and pressed from a page (`web-plain.ts`). */
  private plainHalf(): ReturnType<typeof plainWired> {
    return plainWired(this.wire, {
      settings: this.deps.settings,
      known: () => this.lanes.keys(() => knownHere(this.wire, this.config())),
      factory: () => this.collections(),
      face: () => ({ ...(this.deps.plain ?? {}), reload: this.restarting }),
      agent: (req) => this.deps.lifecycle.agents().startAsked(req),
      openAt: (req) => this.deps.lifecycle.projects().openAt(req),
      projectRev: (name) => {
        const facts = projectSeen(this.collections().projects, name)
        return facts === null ? null : projectRev(facts)
      },
      closes: (name) =>
        this.collections()
          .projects.find((one) => one.name === name)
          ?.can.some((can) => can.verb === 'close') ?? false,
    })
  }

  /** Agents' own words and work, where their records can be read. */
  private workHalf(): { work?: WebWorkFinding; sentPicture?: WebSentPicture } {
    const door = this.wire.opts.work
    if (door === undefined) return {}
    const source = (task: string) => this.wire.opts.client.agentWork(task)
    return {
      sentPicture: sentPictures({
        door,
        source,
        trouble: (task, err) =>
          this.wire.note(
            new Error(`the away view could not read a picture sent to ${task}: ${err.message}`),
          ),
      }),
      work: workFor({
        door,
        source,
        known: () => this.lanes.keys(() => knownHere(this.wire, this.config())),
        places: (task) => this.placesOf(task),
        trouble: (task, err) =>
          this.wire.note(new Error(`the away view could not read ${task}'s work: ${err.message}`)),
        // A boxed agent's record is on its node, which a Tade Server's held Tade asks.
        boxed: async (task, ask) => {
          const client = this.wire.opts.client
          const read = await client.boxedWork?.(task, {
            record: ask.record,
            before: ask.before,
            after: ask.after,
            limit: ask.limit,
          })
          if (read === null || read === undefined) return null
          const source = await client.boxedWorkSource(task)
          if (source === null)
            throw new Error(`${task}'s boxed agent ended while its work was being read`)
          return { read, source }
        },
      }),
    }
  }

  /**
   * Where a path in one agent's call briefs is shortened to: where its task
   * works (`.`), Tade's home and the home directory — the rule an approval's
   * command and Tade's own conversation already go by.
   */
  private placesOf(task: string): Places {
    const worked = this.wire.live?.world?.projects
      .flatMap((project) => project.tasks)
      .find((one) => one.id === task)?.worktree
    return { work: worked ?? null, tade: this.wire.opts.home, home: homedir() }
  }

  /**
   * What the window holds of one agent: its activity out of the journal it
   * already has, and the lane as last read on a beat. Never a read now.
   */
  private agentIn(task: string): AgentIn {
    const keys = () => knownHere(this.wire, this.config())
    return {
      ...this.newestMoments(task),
      lane: this.lanes.heldFor(task) ?? { kind: 'none', why: 'not read yet' },
      conversation: this.lanes.talkFor(task),
      places: this.placesOf(task),
      known: this.lanes.keys(keys),
    }
  }

  private catchUp(reach: Reach, held: Projector): void {
    const key = projectionKey(reach)
    if (this.caughtUp.get(key) === this.beatAt) return
    this.caughtUp.set(key, this.beatAt)
    const delta = held.beat(this.inputFor(reach), this.wire.now())
    if (delta !== null) this.streams.push(key, delta, this.wire.now())
  }

  private projectorFor(reach: Reach): Projector {
    const key = projectionKey(reach)
    const held = this.projectors.get(key)
    if (held !== undefined) return held
    const made = projector(this.inputFor(reach), this.wire.now())
    this.projectors.set(key, made)
    return made
  }

  /**
   * The task rows as the beat built them, for what waits on the person here
   * (`wire/decisions.ts`): the rows the page's Inbox draws, so DECISIONS, this
   * machine's tile and the page are folded from one set of facts.
   */
  taskRows(): readonly TaskIn[] {
    return this.collections().tasks
  }

  /**
   * What the projection last said about one task, as the facts a verb checks.
   *
   * Out of the collections the beat already built and **not** a fresh status
   * look: the row the device tapped was built from these, so this is the
   * comparison being exact rather than approximate. A removal's pooled turn
   * is the one exception below: it rebuilds from the same held world before
   * hiding, because the shown collections no longer have its row. What this
   * is not is a lock — the collections move on a beat, and what makes each
   * act atomic at the moment of the write is its door (`web-acting.ts`).
   */
  private factsOn(task: string): TaskFacts | null {
    const live = this.wire.live
    const world = live?.world ?? null
    // A removal already hidden waits in `Agents`' pool. Its turn re-reads the
    // revision here, so the row must come from the same world *before* hiding,
    // not from the memoised shown collections (which no longer have it). Build
    // that one projection afresh: no status look, and no stale pre-hide row.
    const tasks =
      live !== null && world !== null && live.removing?.(task) === true
        ? awayCollections(
            partsFrom(
              this.wire,
              live,
              world,
              {
                upSince: this.upSince,
                records: this.records,
                factory: this.deps.factory(),
              },
              new Set(),
            ),
          ).tasks
        : this.collections().tasks
    const row = tasks.find((one) => one.id === task)
    return row === undefined ? null : factsOf(row)
  }

  /** The collections, with this device's reach and the server's own lifetime. */
  private inputFor(reach: Reach): SnapshotInput {
    if (reach.talk !== undefined) return this.talkInput(reach, reach.talk)
    if (reach.place !== undefined) return this.placeInput(reach, reach.place)
    const parts = this.collections()
    const apiKeys = this.wire.live?.apiKeySpend() ?? []
    const spent = this.wire.live?.spendToday() ?? null
    return {
      ...parts,
      reloadOwed: this.deps.reloadOwed?.() ?? false,
      // Where a link copied on a page goes, where that is a linked Tade Server's.
      ...linkOf(this.deps.link?.() ?? null),
      // **Raised here and nowhere else**, because whether this device may send a message is a fact
      // about *this* device and the collections are built once for everybody. `mine` arrives
      // `false` from `talkIn`, so a wiring change that forgot this line leaves every phone reading
      // the conversation and unable to send one — a capability that stopped working rather than one
      // that was handed out.
      talk: parts.talk === null ? null : { ...parts.talk, mine: this.mayAsk(reach.device) },
      ...this.talksIn(),
      // This machine's own figures: its processors, memory and disk, and Tade's share of them.
      host: this.deps.host?.() ?? null,
      // The very same today fold the terminal foot draws, rather than a second
      // sum over the project rows this projection budgets.
      spendToday: spent?.total ?? null,
      // The same fold by model: the tokens of each, for the orchestrator's usage.
      models: spent === null ? null : modelTokensOut(spent.byModel, this.known()),
      // What the extensions keep in the window's foot, cleaned of every key known here.
      ...(this.deps.foot ? { foot: footOut(this.deps.foot(), this.known()) } : {}),
      // What the orchestrator left running, cleaned of every key known here (`backgroundOut`).
      ...(this.deps.background
        ? (() => {
            const jobs = this.deps.background().map((one) => ({
              ...one,
              at: one.at,
              ...(one.last === '' ? {} : { last: one.last }),
            }))
            return {
              background: backgroundOut(jobs, this.known()),
              backgroundEnded: backgroundEndedOut(jobs, this.known()),
            }
          })()
        : {}),
      // API-key spend beside the foot's plans, cleaned of every key known here.
      ...(apiKeys.length > 0 ? { apiKeys: apiKeysOut(apiKeyRows(apiKeys), this.known()) } : {}),
      // The machine rail: this machine, then each Tade Server it is linked to.
      ...(this.deps.places ? { places: this.deps.places.places() } : {}),
      // What waits on the person: the one fold DECISIONS and the tiles read.
      ...(this.deps.inbox ? { inbox: this.deps.inbox(this.known()) } : {}),
      reach,
      lifetime: {
        // The **server's** epoch, so a snapshot's freshness and a delta's `id`
        // are one string. Two sources for one value would make every
        // reconnection look like a restart, and nothing would go red because
        // resnapshotting is correct. With no server — this machine's own
        // projection, told another machine while its page is off — one of
        // this window's own, which no page here ever reads.
        epoch: this.server?.epoch ?? this.offEpoch,
        rev: this.projectors.get(projectionKey(reach))?.rev ?? 0,
        openedAt: this.wire.openedAt,
      },
    }
  }

  /** The orchestrators to choose between, where there are several and talking is on. */
  private talksIn(): Pick<SnapshotInput, 'talks'> {
    const talks = this.talking() ? this.deps.talks?.() : undefined
    return talks === undefined ? {} : { talks }
  }

  /** One orchestrator's conversation and nothing else, for a page that chose it. */
  private talkInput(reach: Reach, id: string): SnapshotInput {
    const talk = this.talkNow(id)
    return {
      ...nothingYet(),
      talk: talk === null ? null : { ...talk, mine: this.mayAsk(reach.device) },
      host: null,
      spendToday: null,
      reach,
      lifetime: {
        epoch: this.server?.epoch ?? this.offEpoch,
        rev: this.projectors.get(projectionKey(reach))?.rev ?? 0,
        openedAt: this.wire.openedAt,
      },
    }
  }

  /** A file said with words in a thread that is no picture, by its id: to be saved. */
  private async fileIn(id: string): ReturnType<typeof threadFileSaid> {
    const named = this.deps.threads?.namesFile
    if (!this.talking() || named === undefined) return null
    return threadFileSaid(keptFiles(this.wire.opts.home), id, named)
  }

  /** A picture said in any of the conversations, or with words in a thread (`threadPictureSaid`). */
  private async pictureIn(id: string): ReturnType<typeof pictureSaid> {
    const named = this.deps.threads?.namesFile
    if (named !== undefined && /^[0-9a-f]{24}$/.test(id))
      return threadPictureSaid(keptFiles(this.wire.opts.home), id, named)
    const own = await pictureSaid(this.wire.state.transcript, id)
    if (own !== null) return own
    for (const { id: whose } of this.deps.talks?.() ?? []) {
      const talk = whose === null ? null : this.deps.talkWith?.(whose)
      const found = talk ? await pictureSaid(talk.transcript(), id) : null
      if (found !== null) return found
    }
    return null
  }

  /**
   * Another place's projection input (`away-there.ts`): its collections as
   * folded from what it said, the rail beside them as this machine draws it,
   * its own projector's revision, and this listener's epoch, since the page
   * follows it through this listener. A place nothing here can project is
   * drawn as nothing heard yet, never as this machine.
   */
  private placeInput(reach: Reach, place: string): SnapshotInput {
    const parts = this.deps.placeParts?.(place) ?? nothingYet()
    const key = projectionKey(reach)
    return {
      ...parts,
      talk:
        parts.talk === null
          ? null
          : { ...parts.talk, mine: parts.talk.mine && this.mayAsk(reach.device) },
      host: null,
      spendToday: null,
      ...(this.deps.places ? { places: this.deps.places.places() } : {}),
      reach,
      lifetime: {
        epoch: this.server?.epoch ?? this.offEpoch,
        rev: this.projectors.get(key)?.rev ?? 0,
        openedAt: this.wire.openedAt,
      },
    }
  }

  /**
   * Whether one device may send a message: still paired, and not paired in
   * the clear (`Device.clear`), which reads and never acts.
   *
   * A **drawing hint** and not permission — `admitAsk` re-asks the setting
   * and the origin at the turn, and `webAsking` builds the arm from the device
   * record again. What it is for is the rule `TaskRow.can` already follows: a
   * control nothing could carry out is a control nobody can explain, so the
   * page leaves the composer out rather than drawing one that answers `403`.
   */
  private mayAsk(device: string): boolean {
    const held = this.paired(device)
    return held !== undefined && !held.clear
  }

  /** The conversation as the projection takes it, or null where talking is off. */
  private talkNow(id?: string): ReturnType<typeof talkFor> {
    const one = id === undefined ? null : (this.deps.talkWith?.(id) ?? null)
    if (id !== undefined && one === null) return null
    // The keys a call is cleaned of: the same ones a screen is, worked out at
    // most once a beat and only where some line is a tool's.
    const talk = talkFor(
      one?.transcript() ?? this.wire.state.transcript,
      one?.talk ?? this.deps.talk,
      this.talking(),
      () => this.lanes.keys(() => knownHere(this.wire, this.config())),
      { tade: this.wire.opts.home, home: homedir() },
    )
    if (talk === null) return null
    const { provider, model } = orchestratorSettings(this.config(), id ?? TADE)
    return {
      ...talk,
      model: model ? shortModel(provider ? `${provider}/${model}` : model) : null,
      devices: new Map([
        ...this.devices.map((one) => [one.id, one.label] as const),
        ...[...this.relayed].map(([id, server]) => [id, `via ${server}`] as const),
      ]),
      later: (calls) => this.calls.take(calls),
    }
  }

  private talking(): boolean {
    return this.surface().talking
  }

  /** The conversation as it stands: the one fact a message assumes, and whose. */
  private conversation(): { busy: boolean; whose: string } {
    return { busy: this.deps.talk.busy(), whose: this.deps.talk.whose() }
  }

  /**
   * What the `ToolHost` asks at every call: the arm, re-checked against the
   * device list now, and this device's own projection.
   *
   * Built here rather than in `app.ts` because every one of its three answers
   * is this subject's: the lease is the conversation's and the device list is
   * this one's, and a window that handed them over separately would be two
   * places deciding what a turn from away may reach.
   */
  arming(): Arming {
    const snapshot = (one: Device) => this.readingFor(reachOf(one)).snapshot()
    return armingFor({
      arm: (id) => this.deps.talk.arm(id),
      paired: (device) =>
        this.paired(device) ?? this.linkedThere(device) ?? this.relayedPaired(device),
      seen: (arm) => seenFrom(arm, (id) => this.paired(id), snapshot),
      log: (event) => this.wire.opts.client.log.append(event),
      note: (said) => this.deps.news(said),
    })
  }

  /**
   * Devices the person linked somewhere other than this view's own list — a
   * Tade Server's (`tade/1`, `@tade/server`), which this Tade runs inside —
   * asked **now** at every call, as the list here is: a device revoked there
   * is narrowed to nothing on the next call of the turn it is in. Only ever
   * the person's own (their user's, never a node), so only ever a phone's
   * reach (`Paired` with no `owner`). Null until something says otherwise.
   */
  private linkedThere: (device: string) => Paired | null = () => null

  /** Where else the person's own devices are listed, asked at every call. */
  linkedElsewhere(lookup: (device: string) => Paired | null): void {
    this.linkedThere = lookup
  }

  /** One device as the list has it **now**, or undefined for one that is gone. */
  private paired(device: string): Device | undefined {
    return this.trusted().find((one) => one.id === device && one.revoked === null)
  }

  private config(): Config {
    return this.wire.opts.config
  }
}

/** A device the person linked on a Tade Server, as one of this view's (`serveLinked`, `pushedTo`). */
function linkedDevice(id: string, label: string, host: string): Device {
  return {
    id,
    label,
    digest: '',
    host,
    csrf: '',
    until: Number.POSITIVE_INFINITY,
    pairedAt: 0,
    clear: false,
    from: 'linked',
    revoked: null,
    owner: false,
    passkey: null,
  }
}

/** A link's place on the snapshot: there only where a Server is linked. */
const linkOf = (at: { base: string; m: string | null } | null) => (at === null ? {} : { link: at })
