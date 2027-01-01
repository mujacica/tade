import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import type { HookRung, NetworkAddress } from '@tade/core'
import type { WebAccounts } from './accounts.ts'
import type { WebActing } from './acting.ts'
import type { WebActivity } from './activity.ts'
import type { AgentMenuOut, WebMenus } from './agent-menu.ts'
import type { WebAnswers } from './answered.ts'
import type { WebAsking } from './asking.ts'
import type { WebAway } from './away-there.ts'
import type { WebConnecting } from './connected.ts'
import type { Device } from './devices.ts'
import type { WebDocuments } from './documents.ts'
import type { WebEarlier } from './earlier.ts'
import type { MachineRoots } from './fields.ts'
import type { WebFinding } from './finding.ts'
import type { WebGateLooks } from './gate-looks.ts'
import type { SaidPicture, WebSaidFile, WebSaidPicture } from './handed.ts'
import type { JobRead } from './job-out.ts'
import type { LinkedDoor } from './linked-door.ts'
import type { WebOpened } from './opened.ts'
import type { Streams } from './peers.ts'
import type { PlaceSource } from './places.ts'
import type { WebPlain } from './plain.ts'
import type { WebPreviews } from './previews.ts'
import type { WebProjects } from './projects.ts'
import type { WebPushing } from './pushing.ts'
import type { Reach } from './reach.ts'
import type { WebReading } from './reading.ts'
import type { WebThreadReads } from './reads.ts'
import type { WebRestarting } from './restarted.ts'
import type { WebSaid } from './said-find.ts'
import type { WebSentPicture } from './sent-picture.ts'
import type { PeopleThere } from './share-act.ts'
import type { WebSharing } from './shared.ts'
import type { ShellMode, ShellRow, WebShellActing, WebShells } from './shells.ts'
import type { WebSigningIn } from './signing-in.ts'
import type { WebSkills } from './skills.ts'
import type { Listener, Origin, Surface } from './surface.ts'
import type { TalkListed } from './talks.ts'
import type { Tickets } from './tickets.ts'
import type { TodosOut } from './todos.ts'
import type { WebTrees } from './trees.ts'
import type { WebWorkFinding } from './work-find.ts'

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
        | 'panel_opened'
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
   * The top-level folders whose leading-slash words are machine paths. Read
   * once when the server is made unless a test injects its own set.
   */
  roots?: MachineRoots
  /**
   * Whether the machine's paths are shown, under this home folder (spelt `~`),
   * rather than taken out: a local Tade's own listener, whose every device is
   * the person's own (`shownUnder`). Absent — a Tade Server's held Tade, a
   * test — they are taken out as before. Keys are taken out either way.
   */
  pathsShown?: string
  /**
   * The projection for one device.
   *
   * A factory and not one reading, because some of what is sent is about one
   * device — its own row, what it said to Tade, what it was last sent. The
   * window implements this and keeps a projector per device.
   */
  readingFor: (reach: Reach) => WebReading
  /** The orchestrators there are to choose between, now (`talks.ts`); absent where there is ever one. */
  talks?: () => readonly TalkListed[]
  /**
   * A Tade Server's own door (`linked-door.ts`): its devices come in by their
   * tade/1 session, carried in a cookie that `/api/session` mints and only it.
   * Absent — a local Tade's listener — there is no such door and no such path.
   */
  linked?: LinkedDoor
  /**
   * Watch the page's own files, read them again once they settle and tell
   * open pages (`reloading.ts`). The window's own listener asks for it; a
   * test or the browser harness does not, so a file somebody else saves
   * mid-run reloads nothing under them. The window asks only from the
   * repository (`liveReloads`).
   */
  liveReload?: boolean
  /**
   * The folder the page's files are read from: `src/assets/` beside this
   * package (`assetsDir`) unless a test hands in a copy it can change, as the
   * test of a reload does to see the new files served.
   */
  assets?: string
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
   * The machine rail's places (`places.ts`): where a verb whose body names
   * another place is carried (`acted.ts`). Handed over beside
   * `acting` and only with it; absent, a verb naming another place is no
   * such place, and one naming none is this machine's as it always was.
   */
  places?: PlaceSource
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
   * A paired device saying its own page is in front of somebody, as a moment
   * in this machine's clock (`looking.ts`): only ever about what that device
   * is sent. Absent, the route is the `404` of a path nobody wired.
   */
  looking?: (device: string, at: number) => void
  /**
   * Tade started again from the person's own phone (`restarted.ts`). Absent,
   * the route is the `404` of a path nobody wired.
   */
  restarting?: WebRestarting
  /**
   * The orchestrator's own sign-in, driven from the person's own phone
   * (`signing-in.ts`). Absent, the route is the `404` of a path nobody wired.
   */
  orchestratorSignIn?: WebSigningIn
  /**
   * Settings › Accounts for this machine: a look, and the presses on its
   * sign-ins (`accounts.ts`). Absent, its one route,
   * `/api/accounts`, is the `404` of a path nobody wired.
   */
  accounts?: WebAccounts
  /**
   * Settings › Projects: each project's card and linking accounts to it
   * (`projects.ts`). Absent, `/api/projects` is the `404` of a path nobody wired.
   */
  projects?: WebProjects
  /**
   * One of the orchestrator's calls' whole answer, out of its record
   * (`answered.ts`). Absent, the answer route says the record could not be read.
   */
  answers?: WebAnswers
  /** A picture said in the conversation, by the id its row carries (`handed.ts`). Absent, there is none. */
  saidPicture?: WebSaidPicture
  /** A file said in a thread that is no picture, by the same route and only ever saved. Absent, there is none. */
  saidFile?: WebSaidFile
  /** A picture the person sent to an agent, by where it was said (`sent-picture.ts`). Absent, there is none. */
  sentPicture?: WebSentPicture
  /** What a gate is doing on a task, and its looks' pictures (`gate-looks.ts`). Absent, it says none. */
  gateLooks?: WebGateLooks
  /**
   * A picture made small for the row under its message, asked for with `?thumb=1` on either
   * picture route (the window's `web-thumbs.ts`). Null where it could not be; absent, the
   * picture is sent as it is.
   */
  thumb?: (picture: SaidPicture) => Promise<SaidPicture | null>
  /**
   * The conversation with Tade read further back than a page holds
   * (`earlier.ts`). Absent, it is paged through what the window holds.
   */
  earlier?: WebEarlier
  /**
   * One agent's moments read further back than the window holds, out of the
   * whole journal (`activity.ts`). Absent, what the window holds is all there is.
   */
  activity?: WebActivity
  /**
   * Finding something in the whole of it, and reading the record around what
   * was found (`finding.ts`). Absent, only what a page holds can be searched.
   */
  finding?: WebFinding
  /**
   * What agents said, found across every agent's conversation out of the index of what was said
   * (`said-find.ts`). Absent, Find searches the conversation with Tade alone.
   */
  said?: WebSaid
  /**
   * The sections the extensions keep down the window's side — dependencies, Sentry issues,
   * reviews — said as `tade/1`'s `lists` read says them (`GET /api/lists?project=`), out of the
   * same half. Absent, the page's side draws none.
   */
  lists?: (query: string) => Promise<string | null>
  /**
   * One background job opened (`job-out.ts`), cleaned, with a part of what it printed; null where
   * there is none of that id. Absent, none is read.
   */
  job?: (ask: { id: string; from?: number; before?: number }) => Promise<JobRead | null>
  /**
   * Everything asked for on this machine and how far it got (`todos.ts`), and `item` whole where a
   * page has one open. Absent, none is read.
   */
  todos?: (item: string | null) => Promise<TodosOut>
  /**
   * One agent's own words and work, read out of its record on a thread of its
   * own (`work.ts`). Absent, every answer says this Tade does not read them.
   */
  work?: WebWorkFinding
  /** The documents this machine's work produced (`documents.ts`). Absent, none can be read. */
  documents?: WebDocuments
  /** A file opened from a path a device was shown (`opened.ts`). Absent, or paths hidden, none is. */
  opened?: WebOpened
  /** The plain screens: settings, usage, notes and the like (`plain.ts`). Absent, none is read. */
  plain?: WebPlain
  /**
   * The Threads place (`GET /api/threads`): `tade/1`'s `places`, `threads` and
   * `thread` reads, answered for the page by the same half. Absent, the page is
   * told this Tade shows no threads (`NO_THREAD_READS`).
   */
  threads?: WebThreadReads
  /**
   * Which ports each agent's dev servers listen on, as the window last looked
   * (`previews.ts`): the only ports a preview is carried to. Absent — a Tade
   * Server's held Tade, a test — there is none, and every preview is the
   * `404` of an agent that listens on nothing.
   */
  previews?: WebPreviews
  /** This machine's terminals, read (`shells.ts`). Absent, there are none to show. */
  shells?: WebShells
  /** The one act on them. Absent, or with acting off, there is no such route. */
  shellActs?: WebShellActing
  /** What a project's work has come to (`trees.ts`). Absent, every answer says it is not read. */
  trees?: WebTrees
  /**
   * One agent's menu as the window's own row offers it, built when a device
   * opens it (`agent-menu.ts`). Absent, the route answers with no items and
   * says why.
   */
  menus?: WebMenus
  /** The skills a message may call by name (`skills.ts`). Absent, none is listed. */
  skills?: WebSkills
  /**
   * This machine's away view, for the page's own AWAY screen: a look, a code
   * written, a device signed out (`away-there.ts`). Absent, the route is the `404` of a path nobody wired.
   */
  awayThere?: WebAway
  /**
   * What connecting a source is (`connected.ts`): each source's page as it
   * stands, the forge's form, and keeping what the source hands back. Absent,
   * every connect route is the `404` of a path nobody wired.
   */
  connecting?: WebConnecting
  /**
   * Shares (`shared.ts`): the links this machine made, the person's look and
   * presses on them, and a reader's door to each. Absent, there is no reader's
   * route and `/api/shares` is the `404` of a path nobody wired.
   */
  sharing?: WebSharing
  /**
   * `tade/1` at this listener (`link-door.ts`): the protocol's own server,
   * embedded, which answers what the door lets through. Absent — a Tade
   * Server's held Tade, whose server speaks it at its own address — the
   * protocol's paths are the `404` of a path nobody built, and so is the socket.
   */
  link?: WebLink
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
  /**
   * Where the home network's listener binds (`surfaces.web.network`): every
   * interface unless a test says otherwise, because no test may bind the LAN.
   */
  networkAt?: readonly string[]
}

/**
 * What this listener hands a `tade/1` request it let through its door
 * (`link-door.ts`): **a port, so this package never holds the protocol's
 * server** — the window does (`@tade/app`'s `away-link.ts`), over
 * `@tade/protocol`'s `LinkServer`, and this hands it requests it already held
 * to the `Host`, the origin and the trusted-origin rule.
 */
export interface WebLink {
  /** The socket's path: `@tade/protocol`'s `LINK_PATH`. */
  readonly socket: string
  /** Answer one of the protocol's POSTs, at the door the guard placed it at. */
  answer(req: IncomingMessage, res: ServerResponse, door: LinkAt): Promise<void>
  /** Take the socket, at the door the guard placed it at. */
  take(req: IncomingMessage, socket: Duplex, head: Buffer, door: LinkAt): void
  /**
   * Who a native client's `Authorization: Bearer` session is (`bearerIn`), at
   * the door this request came in at, or null: not one, run out, its device
   * revoked, or minted at another door. Asked at every request, so a revoke
   * is seen on the next one. `proved` is when its device key signed it in —
   * what the guard measures the login off this machine's door from.
   */
  sessionOf?(token: string, door: LinkAt): LinkSession | null
}

/** A native client's session, as the protocol's server holds it (`WebLink.sessionOf`). */
export interface LinkSession {
  /** Its device, as one of Away's own. */
  device: Device
  /** When the device's key signed the session in. */
  proved: number
  /** When it ends: never past its login. */
  until: number
}

/** Where a `tade/1` request came in, as the door decided it (`linkDoor`). */
export interface LinkAt {
  /** The origin a device names in its proof here (`sessionProof`), as `URL.origin` writes it. */
  at: string
  /** The origin as the guard worked it out: what every act's re-check is asked against. */
  origin: Origin
}

/** What one `tade/1` act or message came to, as the protocol says it (`acted`, `said`). */
export interface LinkCarried {
  /** What came of it; `did: false` is an answer, such as a `was` the world moved past. */
  outcome: { did: boolean; rev: string; said: string } | null
  /** Answered out of the record: this key was carried before. */
  again: boolean
  /** Why it was not carried, in Tade's words. */
  refused: string | null
  /** The link a `share` made, this once; on no other act's answer. */
  made?: { id: string; link: string }
  /** The linked Tade Server's people, on a `share`'s `people` press alone. */
  there?: PeopleThere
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
  /** The home network's `name:port`, while its listener is up; null otherwise. */
  readonly network: string | null
  /**
   * The certificate authority a phone installs to trust it, while it is up:
   * its fingerprint as a phone draws it, and the plain-http page that serves it.
   */
  readonly networkCa: { fingerprint: string; page: string } | null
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
  /**
   * A `tade/1` device's verb, carried exactly as a page's (`carryOut`): the
   * same table, re-checks, receipts and journal line, as the device the list
   * has now. Refused in words where acting is not on.
   */
  linkAct(device: Device, verb: string, body: unknown, door: LinkAt): Promise<LinkCarried>
  /**
   * A `tade/1` device's words to Tade, carried as a page's are (`carryAsk`):
   * to a company's orchestrator where `to` names one (`talks.ts`), Tade's otherwise.
   */
  linkAsk(
    device: Device,
    words: { text: string; key: string; to?: string; files?: readonly string[] },
    door: LinkAt,
  ): Promise<LinkCarried>
  /**
   * A `tade/1` device's file, handed over whole (`hands`): kept as a page's `/api/ask/file` keeps one
   * (`WebAsking.keep`), under the same lock and setting. Its id, or why not, in words.
   */
  linkHand(
    device: Device,
    file: { name: string; bytes: Uint8Array },
  ): Promise<{ id: string } | { refused: string }>
  /**
   * A `tade/1` device's words in a thread with the files it handed over (`hands`), carried as a page's
   * `/api/ask/thread` is (`carryAsk`'s `thread`): each file looked up by its id first, as a page's.
   */
  linkThread(
    device: Device,
    words: {
      thread: string
      text: string
      key: string
      files: readonly string[]
      to?: readonly string[]
    },
    door: LinkAt,
  ): Promise<LinkCarried>
  /** A `tade/1` device's stop for the turn in flight, carried as a page's is (`carryAsk`'s `stop`); of `to`'s where it names one. */
  linkStop(device: Device, door: LinkAt, to?: string): Promise<LinkCarried>
  /**
   * One agent's menu for a `tade/1` device (`menu` read, `menus`): the very answer the page's
   * `GET /api/agent/:project/:task/menu` gives (`menuHere`) — the device's reach, and acting as it
   * stands now — so a phone and the page are cut to the same items with the same reasons.
   */
  linkMenu(device: Device, task: string): Promise<AgentMenuOut>
  /**
   * A `tade/1` device's act on a terminal (`shell` verb): `carryShell`, as a
   * page's `/api/shell/act` — the same setting, origin, receipts and `web_did`
   * line with a count of keys, never what was typed. `here` is the door's own
   * word that it is this machine's (`thisMachine`), never the device's.
   */
  linkShell(device: Device, body: unknown, door: LinkAt): Promise<LinkCarried>
  /**
   * A `tade/1` device's share of a document, made, changed or taken back (`share` verb): `carryShare`, the
   * page's own `/api/shares` press, its link opening where the page's would.
   */
  linkShare(device: Device, body: unknown, door: LinkAt): Promise<LinkCarried>
  /** The terminals as a `tade/1` device's `shells` read lists them: the page's `/api/shells`, and how it is shown them. */
  linkShells(device: Device, door: LinkAt): ShellsOut
}

/** What the `shells` read and `/api/shells` answer. */
export interface ShellsOut {
  shells: readonly ShellRow[]
  why: 'off' | null
  acts: boolean
  /** Whether this machine opens a new project terminal for the device. */
  opens: boolean
  mode: ShellMode
}
