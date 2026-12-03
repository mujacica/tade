import type { IncomingMessage, ServerResponse } from 'node:http'
import type { HookRung, NetworkAddress } from '@tade/core'
import type { WebAccounts } from './accounts.ts'
import type { WebActing } from './acting.ts'
import type { WebMenus } from './agent-menu.ts'
import type { WebAnswersThere } from './answer-there.ts'
import type { WebAnswers } from './answered.ts'
import type { WebAsking } from './asking.ts'
import type { WebAttaching } from './attached.ts'
import type { WebAway } from './away-there.ts'
import type { WebCarrying } from './carried.ts'
import type { WebConnecting } from './connected.ts'
import type { WebDisk } from './disk.ts'
import type { WebDocument } from './document.ts'
import type { WebDocuments } from './documents.ts'
import type { DrawingDoor } from './drawn.ts'
import type { WebDuties } from './duties.ts'
import type { WebEarlier } from './earlier.ts'
import type { WebFinding } from './finding.ts'
import type { WebSaidPicture } from './handed.ts'
import type { WebHooks } from './hooked.ts'
import type { WebHubWords } from './hub-words.ts'
import type { WebInventoryTold } from './inventory-told.ts'
import type { WebMachine } from './machine.ts'
import type { WebOpening } from './opened.ts'
import type { Streams } from './peers.ts'
import type { WebPlain } from './plain.ts'
import type { WebPressThere } from './pressed-there.ts'
import type { Pieces, WebProjectionTold } from './projection-told.ts'
import type { WebPushing } from './pushing.ts'
import type { Reach } from './reach.ts'
import type { WebReading } from './reading.ts'
import type { WebRecords } from './records.ts'
import type { WebRepositories } from './repositories.ts'
import type { WebOrchestratorRestart, WebRestarting } from './restarted.ts'
import type { WebSeen } from './seen.ts'
import type { WebSentPicture } from './sent-picture.ts'
import type { WebActs } from './shared-acts.ts'
import type { WebConversation } from './shared-conversation.ts'
import type { WebFeeds } from './shared-feeds.ts'
import type { WebNotes } from './shared-notes.ts'
import type { WebShellActing, WebShells } from './shells.ts'
import type { WebSide } from './side.ts'
import type { WebSigningIn } from './signing-in.ts'
import type { WebSince } from './since.ts'
import type { Listener, Surface } from './surface.ts'
import type { WebTaking } from './taken.ts'
import type { Tickets } from './tickets.ts'
import type { WebToolRead } from './tool-read.ts'
import type { WebTrees } from './trees.ts'
import type { WebVoice } from './voice.ts'
import type { WebWatchSeen } from './watch-seen.ts'
import type { WindowDoor } from './windowed.ts'
import type { WebWorkFinding } from './work-find.ts'
import type { WebWorkThere } from './work-there.ts'

// What the window hands the away view, and what it hands back.
//
// **The contract, in its own file**, for the reason `input.ts` and
// `reading.ts` are: it is the thing a reader checks this subsystem against,
// and a listener and the shape of what it is given are different subjects.
// Twelve fields, five of them optional, and every one of them is something
// only the process holding `tade.lock` can answer — which is why the away view is
// handed them rather than going and looking.
//
// Nothing here does anything. `server.ts` is the listener.

/** How long a pairing request waits for somebody at the machine. */
export const CONFIRM_MS = 60_000

/** What the window is asked when a device wants in. */
export interface PairingAsk {
  /** The label the device suggested. Attacker-controlled: never in a path. */
  label: string
  /** The address it came from, as the socket gives it. */
  from: string
  /** The host it reached Tade on. */
  host: string
}

/**
 * What the person at the machine answered: let it in, or not. There is nothing
 * to choose beyond that — every paired device is the person's own.
 */
export type Confirmed = { let: true } | { let: false; why: 'refused' | 'nobody answered' }

/**
 * One line for the journal. The server never writes the file itself.
 *
 * `web_enabled` is in the list although nothing in this package writes one:
 * the window does, when the listener comes up and when it goes, and it goes
 * through the same `tell` so there is one path from this subsystem to the
 * journal rather than two.
 *
 * A `warning` says what went wrong in `message`, as every warning in the
 * journal does (`EventInput`).
 */
export type Told = (
  | {
      type:
        | 'web_enabled'
        | 'web_paired'
        | 'web_denied'
        | 'web_revoked'
        | 'web_refused'
        | 'web_did'
        | 'web_asked'
        | 'web_subscribed'
        | 'web_pushed'
        | 'web_proved'
      detail: Record<string, string | number | boolean>
    }
  | { type: 'warning'; detail: { message: string } & Record<string, string | number | boolean> }
  // A delivery's line has a list in it (`woke`), which no other line here has.
  | { type: 'hook_rung'; detail: HookRung & Record<string, unknown> }
) & {
  /**
   * The task the line is about, where it is about one.
   *
   * On the event itself and not only in its detail, because that is the field
   * the journal's index and `historyFrom` read: an act a device took has to
   * show up on the task it changed, or "every act one takes is in the journal
   * under its id" is true of a search nobody would run.
   */
  task?: string
}

export interface ServerOptions {
  /** Where `web-devices.jsonl` lives. Tade's home, never a project. */
  home: string
  surface: Surface
  /**
   * The projection for one device.
   *
   * A factory and not one reading, because some of what is sent is about one
   * device — its own row, what it said to Tade, what it was last sent. The
   * window implements this and keeps a projector per device.
   */
  readingFor: (reach: Reach) => WebReading
  /**
   * Watch the page's own files and tell open pages when they change
   * (`reloading.ts`). The window's own listener asks for it; a test or the
   * browser harness does not, so a file somebody else saves mid-run reloads
   * nothing under them. Even asked, it is only ever on from the repository.
   */
  liveReload?: boolean
  /**
   * The window's drawing code, for a browser that draws the window itself
   * (`/draw`, `drawn.ts`). The window's listener hands one over; with none,
   * `/draw` is a `404` like any file that is not here.
   */
  drawing?: DrawingDoor
  /**
   * Ask the person at the machine. The one authorisation nothing remote can
   * obtain, and the reason a stolen ticket is worth nothing.
   */
  confirm: (ask: PairingAsk) => Promise<Confirmed>
  /**
   * What a paired device may *do*, where a person turned acting on.
   *
   * **Optional, and its absence is the guarantee.** With no `acting` handed
   * over there is no verb to reach: `routesFor` is asked about the surface
   * too, so with `surfaces.web.acting` off there is neither a route nor a
   * method — read-only enforced by absence, which is stronger than a flag a
   * bug could get past. A window that hands one over while the setting is off
   * still serves no acting route, and `acting.unlocked()` is read again at
   * every act so that turning the setting off takes effect now.
   */
  acting?: WebActing
  /**
   * A command an agent on another machine waits on, answered from this page
   * over the owner link this machine holds (`answer-there.ts`). Absent, the
   * route is the `404` of a path nobody wired.
   */
  answersThere?: WebAnswersThere
  /**
   * What a paired device may *say to Tade*, where a person turned talking on.
   *
   * **Optional, and its absence is the guarantee**, exactly as `acting` is: a
   * window that was not given this serves no asking route, so a crafted call
   * is the `404` of a path nobody built rather than a `403` naming a setting.
   * `asking.unlocked()` is read again at every turn, so turning the setting
   * off takes effect now.
   *
   * It is a **second** optional and not a field on `acting`, because the two
   * are different decisions with different settings: bounded verbs, and
   * free text to a model that holds tools.
   */
  asking?: WebAsking
  /**
   * What a paired device may *ask about being told*, where a person turned
   * notifications on.
   *
   * **Optional, and its absence is the guarantee**, exactly as `acting` and
   * `asking` are: a window that was not given this serves no
   * notification route, so a crafted call is the `404` of a path nobody built
   * rather than a `403` naming a setting. `pushing.unlocked()` is read again
   * at every call, and the window reads the setting again on every beat before
   * it sends anything — so turning it off stops delivery within a beat.
   */
  pushing?: WebPushing
  /**
   * The VAPID public key, where there is one.
   *
   * An accessor and not a value, because the key is generated the first time a
   * notification is needed: a listener that read it once at start-up would
   * answer *no key* for the whole of its life on a machine that had just
   * turned notifications on. The **public** half only — nothing in this
   * package ever holds the private one, which is the window's and is read out
   * of the config where every other key lives.
   */
  vapid?: () => string
  /**
   * Somebody is at another of their screens: an owner's link said when a key
   * was last pressed there, as a moment in this machine's clock
   * (`presence.ts`). Absent, the route is the `404` of a path nobody wired.
   */
  present?: (device: string, at: number) => void
  /**
   * Another machine of the person's said it is up, or that it is closing
   * (`seen.ts`): a machine link's word about itself, at a moment in this
   * machine's clock. Absent, the route is the `404` of a path nobody wired.
   */
  seen?: WebSeen
  /**
   * What one of this machine's watches has already found, for another machine
   * taking it back (`watch-seen.ts`). Absent, the route is the `404` of a path
   * nobody wired.
   */
  watchSeen?: WebWatchSeen
  /**
   * Whose each duty is, answered by the board this machine keeps as the hub
   * (`duties.ts`). Absent, the route is the `404` of a path nobody wired.
   */
  duties?: WebDuties
  /**
   * What another machine of the person's has, told here to be kept
   * (`inventory-told.ts`). Absent, the route is the `404` of a path nobody wired.
   */
  inventoryTold?: WebInventoryTold
  /**
   * Another machine's whole projection, told here in pieces for this
   * machine's page to draw (`projection-told.ts`): the pieces put back
   * together, and the window's half that keeps each revision. Absent, the
   * route is the `404` of a path nobody wired.
   */
  projectionTold?: { pieces: Pieces; take: WebProjectionTold }
  /**
   * A paired device saying its own page is in front of somebody, as a moment
   * in this machine's clock (`looking.ts`): only ever about what that device
   * is sent. Absent, the route is the `404` of a path nobody wired.
   */
  looking?: (device: string, at: number) => void
  /**
   * The window itself, for a phone that draws its own copy (`windowed.ts`):
   * where it looks and the one act it sends back. Absent — a heart with no
   * window to share — both routes are the `404` of a path nobody wired.
   */
  window?: WindowDoor
  /**
   * Another machine's Tade carrying its setup here, as an owner (`carried.ts`):
   * the config as written, the one write path, the files and the sign-ins.
   * Absent, the route is the `404` of a path nobody wired.
   */
  carrying?: WebCarrying
  /**
   * What to run here to be shown one task's agent, for an owner's window on
   * another machine (`attached.ts`). Absent, the route is the `404` of a path
   * nobody wired.
   */
  attaching?: WebAttaching
  /**
   * What the person missed while away, for an owner's window coming back
   * (`since.ts`). Absent, the route is the `404` of a path nobody wired.
   */
  since?: WebSince
  /**
   * The person's notes shared with an owner's window on another machine
   * (`shared-notes.ts`). Absent, the route is the `404` of a path nobody wired.
   */
  notes?: WebNotes
  /**
   * Every machine's journal kept on every other, shared with an owner's window
   * on another machine (`shared-feeds.ts`). Absent, the route is the `404` of
   * a path nobody wired.
   */
  feeds?: WebFeeds
  /**
   * One orchestrator conversation on every machine, exchanged with an owner's
   * window on another machine, and the turn lease this machine keeps as the
   * hub (`shared-conversation.ts`). Absent, the route is the `404` of a path
   * nobody wired.
   */
  conversation?: WebConversation
  /**
   * Another machine of the person's acting here through this machine's own
   * gate, and the outbox a machine that links here asks for what this one's
   * orchestrator wants done there (`shared-acts.ts`). Absent, both routes are
   * the `404` of a path nobody wired.
   */
  acts?: WebActs
  /**
   * What is said on another of the person's machines, handed to this one's
   * orchestrator because it owns the conversation (`hub-words.ts`). Absent, the
   * route is the `404` of a path nobody wired.
   */
  hubWords?: WebHubWords
  /**
   * A press on another machine's row, put in the outbox for that machine and
   * answered once it has run it (`pressed-there.ts`). Absent, the route is the
   * `404` of a path nobody wired.
   */
  pressThere?: WebPressThere
  /**
   * Where each project is checked out here and the branches its work is on,
   * for an owner's window on another machine to fetch (`repositories.ts`).
   * Absent, the route is the `404` of a path nobody wired.
   */
  repositories?: WebRepositories
  /**
   * One project as the window draws it, for an owner's window on another
   * machine to draw it from as its own (`side.ts`).
   */
  side?: WebSide
  /**
   * A file, a change or the branches in one of those projects, pressed on
   * another machine standing in it (`disk.ts`). Absent, the route is the `404`
   * of a path nobody wired.
   */
  disk?: WebDisk
  /**
   * What this machine is, one of its documents, and one of its tools that only
   * reads, for an owner's window on another machine (`machine.ts`,
   * `document.ts`, `tool-read.ts`). Each absent is the `404` of a path nobody wired.
   */
  machine?: WebMachine
  /**
   * Tade started again from the person's own phone (`restarted.ts`). Absent,
   * the route is the `404` of a path nobody wired.
   */
  restarting?: WebRestarting
  /**
   * The orchestrator alone started again on its sign-in now (`restarted.ts`).
   * Absent, the route is the `404` of a path nobody wired.
   */
  orchestratorRestart?: WebOrchestratorRestart
  /**
   * The orchestrator's own sign-in, driven from the person's own phone
   * (`signing-in.ts`). Absent, the route is the `404` of a path nobody wired.
   */
  orchestratorSignIn?: WebSigningIn
  /**
   * Settings › Accounts for this machine and every one it links to: a look,
   * and the presses on its sign-ins (`accounts.ts`). Absent, its one route,
   * `/api/accounts`, is the `404` of a path nobody wired.
   */
  accounts?: WebAccounts
  document?: WebDocument
  tool?: WebToolRead
  /**
   * One of the orchestrator's calls' whole answer, out of its record
   * (`answered.ts`). Absent, the answer route says the record could not be read.
   */
  answers?: WebAnswers
  /** A picture said in the conversation, by the id its row carries (`handed.ts`). Absent, there is none. */
  saidPicture?: WebSaidPicture
  /** A picture the person sent to an agent, by where it was said (`sent-picture.ts`). Absent, there is none. */
  sentPicture?: WebSentPicture
  /**
   * The conversation with Tade read further back than a page holds
   * (`earlier.ts`). Absent, it is paged through what the window holds.
   */
  earlier?: WebEarlier
  /**
   * Finding something in the whole of it, and reading the record around what
   * was found (`finding.ts`). Absent, only what a page holds can be searched.
   */
  finding?: WebFinding
  /**
   * One agent's own words and work, read out of its record on a thread of its
   * own (`work.ts`). Absent, every answer says this Tade does not read them.
   */
  work?: WebWorkFinding
  /** The documents this machine's work produced (`documents.ts`). Absent, none can be read. */
  documents?: WebDocuments
  /** The plain screens: settings, usage, notes and the like (`plain.ts`). Absent, none is read. */
  plain?: WebPlain
  /** This machine's terminals, read (`shells.ts`). Absent, there are none to show. */
  shells?: WebShells
  /** The one act on them. Absent, or with acting off, there is no such route. */
  shellActs?: WebShellActing
  /** This machine's own transcriber (`voice.ts`). Absent, nothing is heard here. */
  voice?: WebVoice
  /** What a project's work has come to (`trees.ts`). Absent, every answer says it is not read. */
  trees?: WebTrees
  /** The same of an agent on another machine (`work-there.ts`). Absent, no other machine is asked. */
  workThere?: WebWorkThere
  /**
   * One agent's menu as the window's own row offers it, built when a device
   * opens it (`agent-menu.ts`). Absent, the route answers with no items and
   * says why.
   */
  menus?: WebMenus
  /**
   * This machine's public name's records, looked at now, for an owner's window
   * on another machine whose Settings › Remotes is open on it (`records.ts`).
   * Absent, the route is the `404` of a path nobody wired.
   */
  records?: WebRecords
  /**
   * This machine's away view for a tab of an owner's AWAY VIEW panel on
   * another machine: a look, a code written, a device signed out
   * (`away-there.ts`). Absent, the route is the `404` of a path nobody wired.
   */
  awayThere?: WebAway
  /**
   * Work an owner's window on another machine hands this one, made queued
   * work here (`taken.ts`). Absent, the route is the `404` of a path nobody wired.
   */
  taking?: WebTaking
  /**
   * A project an owner's window on another machine is moving here, opened —
   * cloned first with this machine's own credentials where it is not checked
   * out here (`opened.ts`). Absent, the route is the `404` of a path nobody wired.
   */
  opening?: WebOpening
  /**
   * The doorbells, where this machine has a public name (`hooked.ts`): the
   * secret each source signs with, which schedules a delivery is for, and
   * waking them. Absent, every delivery is the `404` of a path nobody wired.
   */
  hooks?: WebHooks
  /**
   * What connecting a source is (`connected.ts`): each source's page as it
   * stands, the forge's form, and keeping what the source hands back. Absent,
   * every connect route is the `404` of a path nobody wired.
   */
  connecting?: WebConnecting
  /** The tickets the pairing panel minted. */
  tickets: Tickets
  /**
   * The live streams, if the window keeps its own.
   *
   * Handed in rather than only made here, because the window is what pushes a
   * delta onto them: it has the beat and it has the projectors. One is made if
   * nothing hands one over, so a test — or anything that only wants the
   * routes — gets a working stream with no ceremony, and `server.streams` is
   * how whoever did not make it reaches it.
   */
  streams?: Streams
  /** Where a line goes. Never throws, and never blocks an answer. */
  tell?: (told: Told) => void
  now?: () => number
  /** How long to wait for a keypress. Shorter in tests, and only there. */
  confirmMs?: number
  /**
   * Where the public listener's socket goes, where a public name is set:
   * `publicSocket()` unless a test says otherwise, because `/run/tade` is
   * root's to make and no test may need root.
   */
  publicSocket?: string
  /**
   * This machine's interfaces, asked at every request on a `lan` bind for the
   * `Host` allow-list: `os.networkInterfaces` unless a test says otherwise,
   * because no test may bind the LAN and no test may depend on the network of
   * whoever runs it.
   */
  interfaces?: () => Readonly<Record<string, readonly NetworkAddress[] | undefined>>
}

/** The away view, as the window holds it. */
export interface WebServer {
  /** Start listening. The addresses actually bound come back. */
  listen(): Promise<readonly string[]>
  /** Stop listening. Safe twice, and safe before `listen`. */
  close(): Promise<void>
  /**
   * The handler itself, for a test that would rather not bind anything — told
   * which listener it is answering for, because a request cannot say.
   */
  handle(req: IncomingMessage, res: ServerResponse, listener: Listener): Promise<void>
  /** What is bound, as `host:port`. Empty before `listen`. */
  readonly bound: readonly string[]
  /** The socket Caddy connects to, while the public listener is up; null otherwise. */
  readonly public: string | null
  /** Why there is no public listener where a public name is set: the warning's own words. */
  readonly publicTrouble: string | null
  /**
   * Try the public listener again, where it did not come up: its directory is
   * made by root, often after the away view was turned on. True once it is up;
   * false, with `publicTrouble` the newest reason, while it is not — said again
   * as a warning only where the reason changed.
   */
  listenPublicAgain(): Promise<boolean>
  /** The live streams, for the window's beat and for closing them. */
  readonly streams: Streams
  /**
   * The server lifetime every frame of every stream belongs to.
   *
   * Minted here because an epoch is *per server start*, and this is the thing
   * that starts. The window reads it for `lifetime.epoch`, so a snapshot's
   * freshness and a delta's `id` carry the same string — two sources for one
   * value would make every reconnection look like a restart, which is a whole
   * projection down a phone's connection every two seconds and no test would
   * notice, because resnapshotting is *correct*.
   */
  readonly epoch: string
}
