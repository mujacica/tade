import { randomUUID } from 'node:crypto'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { networkInterfaces } from 'node:os'
import type { Duplex } from 'node:stream'
import { AWAY_REQUEST_SAID, addressPath, isPage, publicSocket, routesOf } from '@tade/core'
import { accountsHere } from './accounts.ts'
import { carryOut, type Did } from './acted.ts'
import { activityHere, activityWanted } from './activity.ts'
import { deskAt } from './addresses.ts'
import { type AgentMenuOut, type MenuStanding, menuHere } from './agent-menu.ts'
import { answerHere } from './answering.ts'
import { carryAsk } from './asked.ts'
import { chatRev, FILE_BYTES } from './asking.ts'
import { assetsDir, readAssets } from './assets.ts'
import { awayThereHere } from './away-there.ts'
import type { NetworkTls } from './certificates.ts'
import { connectTicketHolds } from './connect-tickets.ts'
import { ConnectStates, carryConnect } from './connected.ts'
import {
  appendDevice,
  type Device,
  DevicesUnread,
  LIST_UNREAD,
  listing,
  readDevices,
} from './devices.ts'
import { DocumentOrigins } from './document-origin.ts'
import { runningAround, runningHtml } from './document-run.ts'
import {
  DOCUMENT_HTML,
  DOCUMENT_WHYS,
  type DocumentScripts,
  type DocumentsKind,
  type DocumentWhy,
  documentsWanted,
  FILM_NAME,
  noDocument,
  noDocuments,
  noFiles,
  noPicture,
  noTile,
  noVersions,
  rangeOf,
} from './documents.ts'
import { chatHere } from './earlier.ts'
import { bodyOf, type Refusal, refuse, refuseUnread } from './errors.ts'
import { usePathRoots, withShown } from './fields.ts'
import { filesFor } from './files.ts'
import { findHere, placeHere } from './finding.ts'
import {
  gateLooksHere,
  gateLookWanted,
  gatePicture,
  gatePictureWanted,
  gatePieceIn,
  LOOK_PICTURE_MOST,
  noGateLooks,
} from './gate-looks.ts'
import {
  type Asking,
  allowed,
  type Guarding,
  hostOf,
  PAIR_TRIES,
  PAIR_WINDOW_MS,
  REFUSAL_WINDOW_MS,
  REFUSALS_BEFORE_SAYING,
  type Verdict,
  Window,
} from './guard.ts'
import { carryFile, fileHere, pictureHere, type SaidPicture } from './handed.ts'
import { framedHeaders, framedHtml, headersFor } from './headers.ts'
import { keepingOf } from './installable.ts'
import { jobAsked } from './job-out.ts'
import { LINK_PATHS, linkDoor } from './link-door.ts'
import {
  linkedAsAway,
  linkedCookie,
  linkedCookieCleared,
  linkedStanding,
  linkedTokenIn,
} from './linked-door.ts'
import { listenAll, listenPublic, NETWORK_AT } from './listeners.ts'
import { carryLooking } from './looking.ts'
import { machineRoots } from './machine-roots.ts'
import { caUrlOf } from './network-listener.ts'
import { NETWORK_TLS_DIR, networkTls } from './network-tls.ts'
import { noOpened, openedWanted } from './opened.ts'
import { carryPairing } from './paired.ts'
import { PanelOpens } from './panel-opens.ts'
import { wantsParts } from './parts.ts'
import { Passkeys } from './passkeyed.ts'
import { passkeyStanding } from './passkeys.ts'
import { type Sink, Streams } from './peers.ts'
import { HERE, PLACE_ID } from './places.ts'
import { isPlain, plainNone, plainWanted } from './plain.ts'
import { PROXIED, PreviewOrigins, previewBack, previewDoor } from './preview-origins.ts'
import { navigates, type PreviewAt, previewAt, previewRouteFor, refuseUpgrade } from './previews.ts'
import { projectsHere } from './projects.ts'
import { carryPush } from './pushed.ts'
import { projectionKey, type Reach } from './reach.ts'
import { NO_THREAD_READS, threadsWanted } from './reads.ts'
import { Receipts } from './receipts.ts'
import { followAssets, isServerCode, SETTLE_MS, serverDir, watchFolder } from './reloading.ts'
import { askingOf, goneSignal, header, pathOf, queryOf, readBody, wentAway } from './request.ts'
import { restartHere } from './restarted.ts'
import { type Route, routeFor, routesFor } from './routes.ts'
import { saidHere } from './said-find.ts'
import { sentPictureHere, sentPictureWanted } from './sent-picture.ts'
import {
  CONFIRM_MS,
  type Confirmed,
  type LinkAt,
  type LinkCarried,
  type PairingAsk,
  type ServerOptions,
  type Told,
  type WebServer,
} from './serving.ts'
import {
  bearerIn,
  clearCookie,
  mayBeSession,
  renamed,
  renewal,
  renewedCookie,
  sessionOf,
} from './sessions.ts'
import { carryShare, Made } from './share-act.ts'
import { carryShared, shareBase, sharesHere } from './shared.ts'
import { followShell } from './shell-follow.ts'
import { carryShell, SHELL_WHYS, shellBefore, shellCursor, shellNamed } from './shells.ts'
import { signInHere } from './signing-in.ts'
import { SKILLS_THERE, skillsHere, threadSkillsHere } from './skills.ts'
import { cursorOf, sseFrame } from './stream.ts'
import {
  type Listener,
  loopbackHost,
  type Origin,
  reachOf,
  sameHost,
  thisMachine,
} from './surface.ts'
import { talkAsked } from './talks.ts'
import { placeThere, type There } from './there.ts'
import { isTreeKind, NOTHING, treeWanted } from './trees.ts'
import { wholeOnly } from './whole.ts'
import { noPiece, noWork, workCursor, workTextWanted, workWanted } from './work.ts'
import { noFound, workFindWanted } from './work-find.ts'
import { followWork } from './work-follow.ts'

// The away view's own HTTP server: `node:http`, one handler, the table in
// `routes.ts`, and nothing else listening.
//
// **This is not the `ToolHost`, and the two must never become one.** The
// `ToolHost` is a Unix socket in `@tade/orchestrator`, hosted by the window for
// its own child agents, undiscoverable, dead when the window closes. This is a
// listener a person turns on — TCP, and Caddy's socket where a public name is
// set (`listeners.ts`) — serving a projection built to be read from off the
// machine. They have different authority, different vocabularies and
// different threat models, and the one thing they share is the process they run
// in. `test/separation.test.ts` asserts this package reaches neither the
// orchestrator nor its socket.
//
// **Nothing here starts anything.** `listen` is called by whoever holds the
// home lock — the window — and only where its own setting says so
// (`surfaces.web.enabled`): until something calls it there is no socket.
//
// **Every answer goes through `answer`**, which writes the security headers
// before anything else — a refusal included, because a refusal is a response a
// browser renders too. There is no `res.end` anywhere else in the file.
//
// **No request handler does any work.** No `git`, no `ps`, no process spawn, no
// file read beyond the device list: every read answers from what the window
// already holds, through `WebReading`. The window draws on this thread.
//
// **What the window hands it, and what it hands back, is `serving.ts`**: its own
// file, because a reader checks this subsystem against it, and a listener and
// the shape of what it is given are different subjects.

// Re-exported, so everything that already said `from './server.ts'` still
// does: a file split for size may not be a rename of everybody's imports.
export {
  CONFIRM_MS,
  type Confirmed,
  type PairingAsk,
  type ServerOptions,
  type Told,
  type WebServer,
}

/** The routes whose answer stays open, for which a session that is gone is a `204`. */
const STREAMS = new Set(['stream', 'agent work stream', 'shell stream'])

/** The task two segments of a path name. Looked up in what the window holds, never a path. */
const taskIn = (params: Record<string, string>): string =>
  `${params.project ?? ''}/${params.task ?? ''}`

/** Said for the terminals of another machine on the rail: only its own away view shows them. */
const SHELLS_THERE = 'Another machine’s terminals are shown by its own away view.'

/**
 * The headers of a file to be saved: never drawn by the browser from here, whatever its name says
 * it is (`attachment`, and no type but bytes).
 */
function savedAs(name: string, bytes: number): Record<string, string> {
  const plain = name.replace(/[^\w. -]/g, '_')
  const whole = encodeURIComponent(name).replace(
    /['()*]/g,
    (one) => `%${one.charCodeAt(0).toString(16).toUpperCase()}`,
  )
  return {
    ...headersFor('api', 'application/octet-stream'),
    'content-length': String(bytes),
    'content-disposition': `attachment; filename="${plain}"; filename*=UTF-8''${whole}`,
  }
}

/** The routes of an agent's work that another place answers itself (`PlaceSource.read`). */
const WORK_ROUTES = new Set(['agent work', 'agent work text', 'agent work find', 'agent looks'])

export function webServer(opts: ServerOptions): WebServer {
  const now = opts.now ?? (() => Date.now())
  const confirmMs = opts.confirmMs ?? CONFIRM_MS
  const tell = (told: Told): void => {
    try {
      opts.tell?.(told)
    } catch {
      // A reporter that throws is not a reason a request fails. The same rule
      // telemetry already has: a reporter never throws or blocks.
    }
  }

  const warn = (message: string, where: string) =>
    tell({ type: 'warning', detail: { message, where } })

  usePathRoots(
    withShown(
      opts.roots ??
        machineRoots((error) =>
          warn(`could not read the machine's top-level folders: ${String(error)}`, 'machine-roots'),
        ),
      opts.pathsShown ?? null,
    ),
  )
  const epoch = randomUUID()
  const panels = new PanelOpens()
  const streams = opts.streams ?? new Streams()
  streams.use(epoch)
  // **The table is a fact about the config, read once.** Turning `acting` on
  // is a restart (there is no route until there is), and turning it off is
  // read at every act (`acting.unlocked()`). Asymmetric in the direction that
  // takes authority away.
  const table = routesFor(opts.surface, {
    sharing: opts.sharing !== undefined,
    linked: opts.linked !== undefined,
  })
  // Receipts exist whether or not anything can act, so that a window whose
  // setting was turned off still *reads* what the last one did — a repeat of a
  // key from before is then an answer out of the record rather than a `404`
  // that tells a phone nothing about what became of its request.
  const receipts = new Receipts({
    home: opts.home,
    epoch,
    tell: (said) => tell({ type: 'warning', detail: { message: said } }),
  })
  // Read once, and **before the first act rather than on the first act**: a
  // repeat that arrived while the file was still being read would find an
  // empty store and be treated as fresh, which is the duplicate the store
  // exists to stop. `listen` awaits it too, so a window that is up has already
  // read what the last one did.
  let read: Promise<void> | null = null
  /** The links made over `tade/1` lately, for a repeat of the key that made each. */
  const linksMade = new Made()
  const readReceipts = (): Promise<void> => {
    read ??= receipts.open()
    return read
  }
  // The files, read on demand and kept: `files.ts` owns both of them and the
  // one decision they share, which is what `/sw.js` answers with.
  const folder = opts.assets ?? assetsDir()
  const files = filesFor({ serving: opts.surface.installing, reading: () => readAssets(folder) })
  let unwatch: () => void = () => {}
  const servers: Server[] = []
  const bound: string[] = []
  const boundHosts: string[] = []
  let publicAt: string | null = null
  let publicTrouble: string | null = null
  let networkAt: string | null = null
  let networkCa: { fingerprint: string; page: string } | null = null
  let stopping = false
  let lastSkipped = 0
  let lastUnread = false

  // Two windows, two different questions. The pairing one is per address and
  // is a rate limit; the refusal one is per address and decides when a stream
  // of refusals is worth one line in the journal.
  const pairing = new Window(PAIR_TRIES, PAIR_WINDOW_MS)
  const refusals = new Window(REFUSALS_BEFORE_SAYING, REFUSAL_WINDOW_MS)
  const passkeys = new Passkeys({ home: opts.home, surface: opts.surface, now, tell })
  // The one-time words a connect press mints, in this window's memory alone.
  const states = new ConnectStates()
  // The home network's certificate, once `listen` has made or read it: a preview there is served with it.
  let heldTls: NetworkTls | null = null
  // Each preview's own origin (`preview-origins.ts`): nothing of a dev server's is served here.
  const previewOrigins = new PreviewOrigins({
    home: opts.home,
    surface: opts.surface,
    now,
    ports: (task) => opts.previews?.portsOf(task) ?? [],
    unlocked: () => opts.acting?.unlocked() === true,
    tls: () => heldTls,
    warn,
  })
  // Where a document whose own scripts run is read from: an address of its own, with no login.
  const documentOrigins = new DocumentOrigins({ now, tls: () => heldTls, warn })
  // **No WebSocket is the away view's own** but `tade/1`'s, where the window
  // hands one over (`link-door.ts`): a preview's is carried at its own origin,
  // so any other upgrade here is the `404` of a path nobody built.
  const upgrading = (req: IncomingMessage, socket: Duplex, head: Buffer, listener: Listener) => {
    socket.on('error', () => socket.destroy())
    const link = opts.link
    if (stopping || link === undefined || pathOf(req.url ?? '/') !== link.socket) {
      return refuseUpgrade(socket, 404, 'Not found.')
    }
    const asking = askingOf(req, listener)
    const door = linkDoor(asking, doorGuarding(listener), true)
    if (!door.ok) {
      said(asking, null, door.why)
      return refuseUpgrade(socket, door.refusal.status, door.refusal.said)
    }
    link.take(req, socket, head, { at: door.at, origin: door.origin })
  }

  /**
   * What the guard's door layers are asked against for a request with no
   * session of the away view's own (`link-door.ts`): the addresses bound and
   * this machine's own, as `admit` reads them, and nothing about a cookie.
   */
  function doorGuarding(listener: Listener): Guarding {
    const interfaces =
      opts.surface.bind === 'lan' || listener === 'public'
        ? (opts.interfaces ?? networkInterfaces)()
        : {}
    return {
      surface: opts.surface,
      bound: opts.surface.bind === 'lan' ? [...boundHosts, ...routesOf(interfaces)] : boundHosts,
      own: Object.values(interfaces).flatMap((each) => (each ?? []).map((one) => one.address)),
      session: null,
      now: now(),
    }
  }

  async function handle(req: IncomingMessage, res: Res, listener: Listener): Promise<void> {
    const request = randomUUID()
    try {
      await route(req, res, request, listener)
    } catch (error) {
      // Nobody is left to answer, and nothing here went wrong.
      if (wentAway(error, req)) {
        res.destroy()
        return
      }
      // The detail goes in a `warning` where a person at the machine can read
      // it. The browser gets a sentence and an id, and no stack trace ever.
      tell({
        type: 'warning',
        detail: {
          message: `${AWAY_REQUEST_SAID}${String(error).slice(0, 200)}`,
          request,
        },
      })
      if (!res.headersSent) answer(res, refuse('broke', { request }))
      else res.end()
    }
  }

  /**
   * What the guard says of one request to one route, with what it was asked
   * with: the device list where a session is needed, the addresses, the
   * session.
   */
  async function admit(
    asking: Asking,
    route: Route,
    listener: Listener,
    authorization: string | null = null,
  ): Promise<{
    verdict: Verdict
    guarding: Guarding
    devices: { devices: readonly Device[]; skipped: number }
    linkedToken: string | null
    linkedNow: ReturnType<typeof linkedAsAway>
  }> {
    // **The device list is read only where a session is needed.** A public
    // route has no session to look up, so the shell and the two files it pulls
    // cost no disk read at all — which matters because they are the one thing
    // anybody who can reach the port may ask for, repeatedly, with no
    // credential.
    const host = asking.host === null ? null : hostOf(asking.host)
    // A connect page or press is read it too: off this machine's door it is
    // a paired device's, under its session. **Nor
    // where no session was offered** (`mayBeSession`): the file only grows,
    // and a request with no cookie — or junk in one — is anybody's, as often
    // as they like; every such request is `no_session` whatever the file says.
    // A Tade Server's own device, by its tade/1 session in its cookie
    // (`linked-door.ts`): asked of the server's sessions at every request, so a
    // revoke or a lapse is seen on the next one.
    // **A native client's `Authorization: Bearer`** (`bearerIn`): the `tade/1`
    // session its device key minted, at the door this request came in at
    // (`linkDoor`), and never a cookie — a request that carries the header is
    // read for no cookie at all, so the two can never be mixed in one.
    const bearer = asking.bearer === true
    const linkedToken = opts.linked === undefined || bearer ? null : linkedTokenIn(asking.cookie)
    const linkedHeld = linkedToken === null ? null : (opts.linked?.sessionOf(linkedToken) ?? null)
    const linkedNow = bearer
      ? bearerNow(asking, listener, authorization)
      : linkedToken === null || linkedHeld === null
        ? null
        : linkedAsAway(linkedToken, linkedHeld, asking.host ?? '', now())
    const needed =
      !bearer &&
      linkedNow === null &&
      !(
        route.public === true ||
        route.shares === true ||
        route.connects === 'back' ||
        !mayBeSession(asking.cookie)
      )
    let devices = NO_DEVICES
    let unread = false
    if (needed) {
      try {
        devices = await readDevices(opts.home)
      } catch (error) {
        if (!(error instanceof DevicesUnread)) throw error
        unread = true
      }
      saidUnread(unread)
    }
    saidSkipped(devices.skipped)
    // Asked only where it can matter — a `lan` bind, or a listener anybody can
    // reach (`ownDoor`) — so the loopback listener asks the machine nothing.
    const interfaces =
      opts.surface.bind === 'lan' || listener === 'public'
        ? (opts.interfaces ?? networkInterfaces)()
        : {}
    const guarding: Guarding = {
      surface: opts.surface,
      // **A wildcard answers on every address this machine has**, so on a
      // `lan` bind those are what a phone names — `0.0.0.0` and `::` never
      // are — by `routesOf`, the rule a pairing code's address is picked by
      // (`pairingUrl`). Asked of the interfaces at this request and never at
      // start: the address a phone was given moves with the wifi, and a list
      // read once is a 403 the morning after. Only ever a host the guard
      // allows: on a `lan` bind every listener is public, so none of them is
      // ever this machine, and a session minted on one only reads.
      bound: opts.surface.bind === 'lan' ? [...boundHosts, ...routesOf(interfaces)] : boundHosts,
      // **Every address this machine has, at this request** (`ownDoor`): a
      // browser here at the `.local` name or its own address connects from one
      // of them, and is this machine's own door — the terminal — as loopback is.
      own: Object.values(interfaces).flatMap((each) => (each ?? []).map((one) => one.address)),
      session:
        host === null
          ? null
          : bearer
            ? (linkedNow?.session ?? null)
            : (sessionOf(asking.cookie, devices.devices, asking.host ?? '', now()) ??
              linkedNow?.session ??
              null),
      now: now(),
      // What a press on this machine's own door carries in place of a session
      // (`connect-tickets.ts`): read for a press alone, and only where a token
      // in a ticket's shape was offered.
      ticketed:
        route.connects === 'press' && (await connectTicketHolds(opts.home, asking.token, now())),
      // A reader's route alone: the live share its token opens, asked now (`shared.ts`).
      ...(route.shares === true ? { share: await shareOf(asking.share ?? null) } : {}),
    }

    // **A list that could not be read lets nothing through**, and says which it
    // is: `no_session` would be a claim about a file nobody read. What the guard
    // refused for any other reason it still refuses for that one.
    const guarded = allowed(asking, route, guarding)
    const verdict: Verdict =
      unread && (guarded.ok || guarded.refusal.error === 'no_session')
        ? { ok: false, refusal: refuseUnread(), why: LIST_UNREAD }
        : guarded
    return { verdict, guarding, devices, linkedToken, linkedNow }
  }

  /**
   * A native client's session as the guard reads one (`WebLink.sessionOf`),
   * or null: no `tade/1` here, a header that is not a session, a door the
   * protocol would not take this request at, or a session it does not hold
   * at that door. **Proved when its device key signed it** — the login off
   * this machine's door, which `proven` measures against `passkey_hours` —
   * and no CSRF value, which a header nothing attaches by itself needs none of.
   */
  function bearerNow(
    asking: Asking,
    listener: Listener,
    authorization: string | null,
  ): ReturnType<typeof linkedAsAway> {
    const token = bearerIn(authorization)
    const link = opts.link
    if (token === null || link?.sessionOf === undefined) return null
    const door = linkDoor(asking, doorGuarding(listener), false)
    if (!door.ok) return null
    const held = link.sessionOf(token, { at: door.at, origin: door.origin })
    if (held === null || held.until <= now()) return null
    const host = asking.host ?? ''
    return {
      session: { device: held.device.id, host, csrf: '', proved: held.proved, clear: false },
      device: { ...held.device, host, until: held.until },
    }
  }

  /** The live share a reader's token opens, with shares on now; null for none. */
  async function shareOf(token: string | null): Promise<{ id: string; comments: boolean } | null> {
    const sharing = opts.sharing
    if (sharing === undefined || !sharing.standing().enabled) return null
    await sharing.store.open()
    const share = sharing.store.byToken(token)
    return share === null ? null : { id: share.id, comments: share.comments }
  }

  async function route(
    req: IncomingMessage,
    res: Res,
    request: string,
    listener: Listener,
  ): Promise<void> {
    if (stopping) return answer(res, refuse('closing'))

    const asking = askingOf(req, listener)
    // A path with a query on it is routed by its path: no route reads a query
    // parameter at all, which is the rule that keeps a ticket out of one.
    const path = pathOf(req.url ?? '/')
    if (path === null) return answer(res, refuse('malformed'))

    // **`tade/1`'s own POSTs** (`link-door.ts`), where the window hands the
    // protocol over: held to the door's layers here, then answered by the
    // protocol's own server, whose answer is its own. Only a POST: the
    // protocol has no GET, and a GET at one of its paths is nobody's route.
    const link = opts.link
    if (link !== undefined && req.method === 'POST' && LINK_PATHS.has(path)) {
      const door = linkDoor(asking, doorGuarding(listener), false)
      if (!door.ok) {
        said(asking, null, door.why)
        return answer(res, door.refusal)
      }
      return link.answer(req, res, { at: door.at, origin: door.origin })
    }

    const found = previewRouteFor(path, table) ?? routeFor(req.method ?? 'GET', path, table)
    if (found === null) {
      // **One answer for four different things**, deliberately: a path nothing
      // was ever built at, a path that exists under another method, a
      // capability that is turned off, and a file that is not there. All
      // `404`. A `405` would say "that path exists"; a `403 locked` with the
      // name of a setting would say "there is a diff route and it is called
      // this" — both to whoever is probing, who is the only one asking. The
      // person who needs to know reads what is on in their own snapshot,
      // which they already have.
      return answer(res, refuse('no_such'))
    }

    const { verdict, guarding, devices, linkedToken, linkedNow } = await admit(
      asking,
      found.route,
      listener,
      header(req, 'authorization'),
    )
    if (!verdict.ok) {
      said(asking, found.route, verdict.why)
      // **A verb or a message refused at the door is written down too.** Everything else
      // refused here is a port scanner or a stale tab, and a line per refusal
      // would make the journal a request log; a *verb* is different — a device
      // that asked to change something and was not allowed to is exactly what
      // a person reading back needs to see, and it is the case the audit
      // matters most in. The device id where there was a session, and nothing
      // invented where there was not.
      // A **verb or a message**, and each under its own type: an act and a
      // paragraph to a model are different things to read back, and the
      // question somebody has about a phone is which of the two it asked for.
      const asked =
        found.route.verb ?? found.route.says ?? (found.route.shells ? 'shell' : undefined)
      if (asked !== undefined) {
        tell({
          type: found.route.says === undefined ? 'web_did' : 'web_asked',
          detail: {
            device: guarding.session?.device ?? '',
            tool: asked,
            state: 'refused',
            why: verdict.refusal.error,
          },
        })
      }
      // **The one place a refusal is not a refusal body.** A non-200 answer
      // kills an `EventSource` permanently, and `204 No Content` is the one
      // status that tells a browser to *stop reconnecting* — so a page whose
      // session went while the tab was closed gets one `204` and shows the
      // pairing screen, instead of reopening a `401` every two seconds for as
      // long as the phone is awake. Every other route answers `401` normally.
      if (STREAMS.has(found.route.name) && verdict.refusal.error === 'no_session') {
        res.writeHead(204, headersFor('api', 'application/json; charset=utf-8'))
        res.end()
        return
      }
      // **A preview opened where it cannot be** — no session, no login yet,
      // a link followed from elsewhere — is led to its agent on the Desk,
      // which asks for whatever is missing and has the press that opens it.
      // Made out of the path alone, like an address.
      const at = found.route.previews === true ? previewAt(req.url ?? '/') : null
      if (at !== null && navigates(req)) {
        res.writeHead(302, {
          ...headersFor('api', 'text/plain; charset=utf-8'),
          location: deskAt(addressPath({ kind: 'task', task: at.task })),
        })
        res.end()
        return
      }
      return answer(res, verdict.refusal)
    }

    // A connect page, a press, or a source sending the browser back: no session
    // on this machine's door, and a paired device's anywhere else, whose
    // page then carries its token for the presses.
    if (found.route.connects !== undefined) {
      const csrf = verdict.device === '' ? null : (guarding.session?.csrf ?? null)
      return carryConnect(
        found.route,
        req,
        res,
        { ...connectAt(asking.host ?? ''), csrf },
        (body, status) => json(res, body, status),
        (refusal) => answer(res, refusal),
      )
    }
    // **The one public answer that is made rather than read**: the file in the
    // folder with a line of JSON in front of it. `asset` would answer it a
    // `404`, which is deliberate — `/assets/sw.js` is not a thing to register.
    if (found.route.name === 'worker') {
      if (!(await files.worker(req, res))) answer(res, refuse('no_such'))
      return
    }
    // **An address** (`addresses.ts`): led to the Desk's own place for it,
    // made out of the path alone. The Desk there is behind the doors it is
    // always behind, so this answer opens nothing by itself.
    if (found.route.leads === true) {
      res.writeHead(302, {
        ...headersFor('api', 'text/plain; charset=utf-8'),
        location: deskAt(path),
      })
      res.end()
      return
    }
    if (found.route.public === true && !found.route.mutates) {
      if (!(await files.asset(req, res, path, found.route.hears))) {
        answer(res, refuse('no_such'))
      }
      return
    }
    if (found.route.name === 'pair') {
      return carryPairing(req, res, {
        asking,
        origin: verdict.origin,
        request,
        tickets: opts.tickets,
        confirm: opts.confirm,
        confirmMs,
        home: opts.home,
        surface: opts.surface,
        pairing,
        now,
        tell,
        said: (why) => said(asking, found.route, why),
        answer: (refusal) => answer(res, refusal),
        json: (body, status) => json(res, body, status),
      })
    }

    // **A reader**, past its door: the one share it opens, and nothing else (`shared.ts`).
    if (found.route.shares === true) return readShared(req, res, found.route, verdict.share)

    // The server's own login: minted here from a fresh proof, or ended.
    if (found.route.name === 'linked session' || found.route.name === 'linked end')
      return linkedDoor(found.route.name, req, res, verdict.origin, linkedToken)

    const linkedDevice = linkedNow?.device.id === verdict.device ? linkedNow.device : undefined
    const device = linkedDevice ?? devices.devices.find((one) => one.id === verdict.device)
    if (device === undefined) return answer(res, refuse('no_session'))

    // The sliding expiry, written down. Bounded to once a day by `renewal`, so this is a file
    // append on one request out of thousands and not one per request — which is what the bound is
    // for. Awaited before the answer so a phone that comes back after thirty days of daily use is
    // never signed out by a write that had not landed yet. One moment for all of it, so the
    // cookie's `Max-Age` is the line's term to the second rather than a second short of it.
    const used = now()
    // A server's device renews by minting again inside its login, never here.
    const until = linkedDevice === undefined ? renewal(device, used) : null
    if (until !== null) {
      await appendDevice(opts.home, {
        kind: 'renewed',
        device: device.id,
        at: new Date(used).toISOString(),
        until: new Date(until).toISOString(),
      })
      // A stream opened days ago holds the expiry it was opened with, and the
      // beat ends it when that passes. A phone that is being used every
      // morning renews on an ordinary request, so its open streams are told
      // here — otherwise the one device that never signs out is the one whose
      // stream gets closed as expired.
      streams.renewed(device.id, until)
    }
    // And the cookie with it, or the browser drops it thirty days after pairing
    // whatever the device list says (`renewedCookie`). Otherwise a session from
    // before `__Host-`, used over `https`, moves under it here.
    const moved =
      linkedDevice !== undefined
        ? null
        : until === null
          ? renamed(asking.cookie, verdict.origin, device.until - used)
          : renewedCookie(asking.cookie, verdict.origin, opts.surface, until - used)
    if (moved !== null) res.setHeader('set-cookie', moved)

    if (found.route.previews === true) {
      return preview(req, res, asking, found.route, verdict.origin, device)
    }

    const at: At = { req, origin: verdict.origin, request }
    // What a door that reads its own body comes to: its answer, or its refusal.
    const carried = (said: { body: object } | { refusal: Refusal }) =>
      'refusal' in said ? answer(res, said.refusal) : json(res, said.body)
    // An agent of another place on the rail: its work read there, by the same
    // route's query, and answered with the JSON its route answers.
    if (WORK_ROUTES.has(found.route.name)) {
      const place = placeAsked(req.url ?? '/')
      if (place === null) return answer(res, refuse('no_such'))
      if (place !== HERE) return jsonText(res, await readThere(place, found, req))
    }
    switch (found.route.name) {
      case 'snapshot': {
        const reach = reachAsked(req.url ?? '/', device)
        if (reach === null) return answer(res, refuse('no_such'))
        return json(res, opts.readingFor(reach).snapshot())
      }
      case 'stream':
        return stream(req, res, device)
      case 'agent': {
        const task = taskIn(found.params)
        const query = queryOf(req.url ?? '/')
        const reach = reachAsked(req.url ?? '/', device)
        if (reach === null) return answer(res, refuse('no_such'))
        const wanted = activityWanted(query)
        if (wanted.kind === 'malformed') return answer(res, refuse('malformed'))
        if (wanted.kind === 'activity') {
          // This machine's journal says nothing of another place's agent: what it said is all there is.
          const { activity: _, ...placed } = opts
          const held = reach.place === undefined ? opts : placed
          return json(res, await activityHere(task, wanted.before, reach, held))
        }
        // The conversation this page already holds, so an unmoved one is not sent again.
        const seen = query.get('seen')
        return json(res, opts.readingFor(reach).agent(task, seen))
      }
      case 'agent work': {
        const wanted = workWanted(queryOf(req.url ?? '/'))
        if (wanted === null) return answer(res, refuse('malformed'))
        const read = opts.work?.page(taskIn(found.params), wanted, goneSignal(res))
        return jsonText(res, await (read ?? JSON.stringify(noWork('off'))))
      }
      case 'agent work text': {
        const wanted = workTextWanted(found.params.n ?? '', queryOf(req.url ?? '/'))
        if (wanted === null) return answer(res, refuse('malformed'))
        const read = opts.work?.piece(taskIn(found.params), wanted, goneSignal(res))
        return jsonText(res, await (read ?? JSON.stringify(noPiece('off'))))
      }
      case 'agent work find': {
        const wanted = workFindWanted(queryOf(req.url ?? '/'))
        if (wanted === null) return answer(res, refuse('malformed'))
        const read = opts.work?.find(taskIn(found.params), wanted, goneSignal(res))
        return jsonText(res, await (read ?? JSON.stringify(noFound('off'))))
      }
      case 'agent work picture': {
        // Kept on the machine that was sent it: never this one's under another's name.
        if (placeAsked(req.url ?? '/') !== HERE) return answer(res, refuse('no_such'))
        const wanted = sentPictureWanted(found.params.id ?? '', queryOf(req.url ?? '/'))
        const task = taskIn(found.params)
        const picture = await sentPictureHere(task, wanted, opts.sentPicture, goneSignal(res))
        return pictured(res, await smallIf(req, picture))
      }
      case 'agent looks': {
        const at = gateLookWanted(queryOf(req.url ?? '/'))
        if (at === undefined) return answer(res, refuse('malformed'))
        return json(res, await gateLooksHere(taskIn(found.params), at, opts.gateLooks))
      }
      case 'agent look picture': {
        const query = queryOf(req.url ?? '/')
        const wanted = gatePictureWanted(found.params.at ?? '', query)
        const place = placeAsked(req.url ?? '/')
        if (wanted === null || place === null) return answer(res, refuse('no_such'))
        const task = taskIn(found.params)
        if (place !== HERE) {
          const size = query.get('thumb') === '1' ? 'thumb' : 'whole'
          return pictured(res, await lookPictureThere(place, task, wanted, size))
        }
        const picture = (await opts.gateLooks?.picture(task, wanted.at, wanted.file)) ?? null
        return pictured(res, await smallIf(req, gatePicture(picture)))
      }
      case 'agent work stream':
        return workStream(req, res, device, taskIn(found.params))
      case 'documents':
        return documents('list', req, res)
      case 'document piece':
        return documents('piece', req, res)
      case 'document picture':
        return documents('picture', req, res)
      case 'document page':
        return documentPage(req, res, asking)
      case 'document scripts':
        return documentScripts(req, res, asking)
      case 'document files':
        return documents('files', req, res)
      case 'document tile':
        return documents('tile', req, res)
      case 'document small':
        return documentSmall(req, res)
      case 'document file':
        return documentFile(req, res)
      case 'document film':
        return documentFilm(req, res)
      case 'document captions':
        return documentCaptions(req, res)
      case 'document versions':
        return documents('versions', req, res)
      case 'open roots':
        return json(res, opened() === null ? { roots: [] } : (opened()?.roots() ?? { roots: [] }))
      case 'open piece': {
        const wanted = openedWanted('piece', queryOf(req.url ?? '/'))
        if (wanted === null) return answer(res, refuse('malformed'))
        const half = opened()
        return json(res, half === null ? noOpened(wanted.path, 'off') : await half.piece(wanted))
      }
      case 'open picture': {
        const wanted = openedWanted('picture', queryOf(req.url ?? '/'))
        if (wanted === null) return answer(res, refuse('malformed'))
        return pictured(res, (await opened()?.picture(wanted)) ?? null)
      }
      case 'open page': {
        const wanted = openedWanted('page', queryOf(req.url ?? '/'))
        if (wanted === null) return answer(res, refuse('malformed'))
        return framed(res, (await opened()?.page(wanted)) ?? null)
      }
      case 'tree':
        return treeOf(req, res, found.params)
      case 'plain':
        return plainPage(req, res, found.params, device.id)
      case 'shells':
        // The page also looks up an agent's own Screen by id; its Terminals list and count
        // filter agent rows on the device. A `tade/1` read gets the same rows (`linkShells`).
        // Another place's are never read here, and this machine's never listed under its name.
        if (placeAsked(req.url ?? '/') !== HERE)
          return json(res, { shells: [], why: SHELLS_THERE, acts: false, opens: false })
        return json(res, shellsOut(device, thisMachine(at.origin)))
      case 'shell stream':
        return shellStream(req, res, device)
      case 'shell raw':
        return shellRaw(req, res, device, at)
      case 'shell lines':
        return shellLines(req, res)
      case 'chat': {
        const reach = reachAsked(req.url ?? '/', device)
        if (reach === null) return answer(res, refuse('no_such'))
        return json(res, await chatHere(queryOf(req.url ?? '/').get('before'), reach, opts))
      }
      case 'answered page': {
        const query = queryOf(req.url ?? '/')
        const after = query.get('after') ?? ''
        const reach = reachAsked(req.url ?? '/', device)
        if (reach === null) return answer(res, refuse('no_such'))
        const reading = opts.readingFor(reach)
        // A key is only ever compared; one that is too long to be one is the beginning.
        return json(
          res,
          reading.answered?.(query.get('kind') === 'mine', after.length > 400 ? '' : after) ?? {
            rows: [],
            more: false,
          },
        )
      }
      case 'chat find': {
        const reach = reachAsked(req.url ?? '/', device)
        if (reach === null) return answer(res, refuse('no_such'))
        const query = queryOf(req.url ?? '/')
        if (reach.place !== undefined) return json(res, await thereOf(reach.place).find(query))
        return json(res, await findHere(query, opts.finding, goneSignal(res), reach.talk))
      }
      case 'chat page': {
        const reach = reachAsked(req.url ?? '/', device)
        if (reach === null) return answer(res, refuse('no_such'))
        const query = queryOf(req.url ?? '/')
        if (reach.place !== undefined) return json(res, await thereOf(reach.place).page(query))
        return json(res, await placeHere(query, opts.finding, goneSignal(res), reach.talk))
      }
      case 'said find':
        return json(res, await saidHere(queryOf(req.url ?? '/'), opts.said, goneSignal(res)))
      case 'lists': {
        // The same answer a device's `lists` read gets; a query it would not take is malformed.
        if (opts.lists === undefined) return json(res, { sections: [], why: 'off' })
        const body = await opts.lists(queryOf(req.url ?? '/').toString())
        return body === null ? answer(res, refuse('malformed')) : jsonText(res, body)
      }
      case 'job': {
        const wanted = jobAsked(queryOf(req.url ?? '/'))
        if (wanted === null) return answer(res, refuse('malformed'))
        const job = (await opts.job?.(wanted)) ?? null
        return job === null ? answer(res, refuse('no_such')) : json(res, job)
      }
      case 'todos':
        return json(
          res,
          (await opts.todos?.(
            queryOf(req.url ?? '/')
              .get('item')
              ?.slice(0, 300) || null,
          )) ?? {
            todos: [],
            parts: [],
            left: 0,
            why: 'off',
          },
        )
      case 'threads': {
        const wanted = threadsWanted(queryOf(req.url ?? '/'))
        if (wanted === null) return answer(res, refuse('malformed'))
        if (opts.threads === undefined) return json(res, { why: NO_THREAD_READS })
        const body = await opts.threads.read(wanted.name, wanted.query)
        return body === null ? answer(res, refuse('malformed')) : jsonText(res, body)
      }
      case 'agent menu': {
        const place = placeAsked(req.url ?? '/')
        if (place === null) return answer(res, refuse('no_such'))
        if (place !== HERE)
          return json(res, await thereOf(place).menu(taskIn(found.params), menuStanding()))
        return json(res, await menuHere(found.params, reachOf(device), menuStanding(), opts))
      }
      case 'agent skills':
      case 'talk skills': {
        const reach = reachAsked(req.url ?? '/', device)
        if (reach === null) return answer(res, refuse('no_such'))
        if (reach.place !== undefined) return json(res, SKILLS_THERE)
        const task = found.route.name === 'agent skills' ? taskIn(found.params) : null
        return json(res, await skillsHere(task, task === null ? reach : reachOf(device), opts))
      }
      case 'thread skills': {
        const reach = reachAsked(req.url ?? '/', device)
        if (reach === null) return answer(res, refuse('no_such'))
        if (reach.place !== undefined) return json(res, SKILLS_THERE)
        return json(res, await threadSkillsHere(queryOf(req.url ?? '/').get('thread'), opts))
      }
      case 'talk answer': {
        const place = placeAsked(req.url ?? '/')
        if (place === null) return answer(res, refuse('no_such'))
        if (place !== HERE) return json(res, await thereOf(place).answer(found.params.call ?? ''))
        return json(res, await answerHere(found.params, opts))
      }
      case 'talk file': {
        if (placeAsked(req.url ?? '/') !== HERE) return answer(res, refuse('no_such'))
        const id = found.params.id ?? ''
        const picture = await pictureHere(id, opts.saidPicture)
        const file = picture === null ? await fileHere(id, opts.saidFile) : null
        if (file === null) return pictured(res, await smallIf(req, picture))
        // An HTML one asked for as a page is drawn walled off, as a document is, rather than saved.
        if (queryOf(req.url ?? '/').get('page') === '1' && isPage(file.name))
          return framed(res, file.bytes.length > DOCUMENT_HTML ? null : file.bytes.toString('utf8'))
        res.writeHead(200, savedAs(file.name, file.bytes.length))
        return void res.end(file.bytes)
      }
      case 'devices':
        return json(
          res,
          listing(
            device,
            devices.devices,
            // **Asked per request rather than built with the listener**,
            // because the key is generated the first time it is needed: a
            // page that asked before that happened and cached *no key* would
            // never draw the control again. Never allowed to throw a request
            // over — the safe answer is that nothing is offered.
            // With the version of the shell served now, so a page loaded from an
            // older one — a home-screen app's copy across a reload of Tade —
            // knows it is behind (`install.js`'s `servedVersion`).
            { ...keepingOf(opts.surface, asked(opts.vapid, '')), version: await files.version() },
            // A server's own device is logged in by the server's passkey, and
            // holds until its session — its login — ends.
            linkedDevice !== undefined
              ? linkedStanding(linkedDevice.until, opts.surface)
              : passkeyStanding(device, verdict.origin, opts.surface, now()),
            linkedDevice !== undefined,
          ),
        )
      case 'sign out':
        // A server's own device signs out of this page alone: its session ends
        // and its cookie goes, and its link — the server's to revoke — stays.
        if (linkedDevice !== undefined)
          return linkedDoor('linked end', req, res, verdict.origin, linkedToken)
        return signOut(res, verdict.origin, device, found.params.id ?? '')
      case 'looking':
        return carried(await carryLooking(req, device, now(), opts.looking))
      case 'restart':
        return carried(await restartHere(req, device, opts.restarting))
      case 'orchestrator sign-in':
        return carried(await signInHere(req, device, opts.orchestratorSignIn))
      case 'accounts':
        return carried(await accountsHere(req, device, opts.accounts))
      case 'projects':
        return carried(await projectsHere(req, device, opts.projects))
      case 'away':
        return carried(await awayThereHere(req, device.id, opts.awayThere))
      case 'shares':
        return carried(
          await sharesHere(
            req,
            device.id,
            opts.sharing,
            // A linked Tade Server keeps the share where it does: the link opens there.
            opts.sharing?.at?.() ?? shareBase(opts.surface),
          ),
        )
      case 'passkey challenge':
      case 'passkey answer': {
        const said = await passkeys.carry(found.route.name, at, device, asking.origin ?? '')
        return 'refusal' in said ? answer(res, said.refusal) : json(res, said.body)
      }
      default:
        if (found.route.shells === true) return shellAct(res, device, at)
        if (found.route.verb !== undefined)
          return act(res, found.route, device, at, asking.bearer === true)
        if (found.route.says !== undefined) return say(res, found.route.says, device, at)
        if (found.route.notifies !== undefined) {
          return notify(res, found.route.notifies, device, at)
        }
        return answer(res, refuse('no_such'))
    }
  }

  /** A reader's route, for the share the guard found live: what it opens, and nothing else. */
  async function readShared(
    req: IncomingMessage,
    res: Res,
    route: Route,
    id: string | undefined,
  ): Promise<void> {
    const sharing = opts.sharing
    const share = id === undefined ? null : (sharing?.store.byId(id) ?? null)
    if (sharing === undefined || share === null) return answer(res, refuse('no_such'))
    const said = await carryShared(route.name, {
      share,
      store: sharing.store,
      documents: opts.documents,
      trees: opts.trees,
      query: queryOf(req.url ?? '/'),
      req,
      commented: (one) =>
        tell({
          type: 'web_did',
          task: one.what.task,
          detail: { device: '', tool: 'shared comment', state: 'kept', share: one.id },
        }),
    })
    return 'refusal' in said ? answer(res, said.refusal) : json(res, said.body)
  }

  /**
   * Where an admitted preview goes, or why nowhere: a port that agent's lanes
   * listen on a page from, as the window last looked, and no other.
   */
  function previewTo(url: string): { at: PreviewAt } | { refusal: string } {
    const at = previewAt(url)
    if (at === null) return { refusal: 'that is not an agent and a port' }
    const ports = opts.previews?.portsOf(at.task) ?? []
    if (!ports.includes(at.port)) {
      return { refusal: `${at.task} does not listen on port ${at.port} for a page` }
    }
    return { at }
  }

  /**
   * A preview opened at the away view's address for it: sent on to that
   * preview's own origin with a one-time grant (`preview-origins.ts`), or told
   * why not. Nothing of the dev server's is ever served here.
   */
  async function preview(
    req: IncomingMessage,
    res: Res,
    asking: Asking,
    route: Route,
    origin: Origin,
    device: Device,
  ): Promise<void> {
    // A page is opened by a navigation: nothing posts to, or fetches from, this address.
    if ((req.method ?? 'GET') !== 'GET') return answer(res, refuse('no_such'))
    if (opts.acting?.unlocked() !== true) return answer(res, refuse('locked'))
    const to = previewTo(req.url ?? '/')
    if ('refusal' in to) {
      said(asking, route, to.refusal)
      return answer(res, refuse('no_such'))
    }
    const door = previewDoor(asking, {
      surface: opts.surface,
      interfaces: (opts.interfaces ?? networkInterfaces)(),
      networkAt: opts.networkAt ?? NETWORK_AT,
      local: req.socket.localAddress,
    })
    const away = `${origin.scheme}://${asking.host ?? ''}`
    const entered =
      'refusal' in door
        ? door
        : await previewOrigins.enter({
            task: to.at.task,
            port: to.at.port,
            rest: to.at.rest,
            device: device.id,
            from: origin,
            door,
            back: previewBack(away, to.at.task, to.at.port),
          })
    if (typeof entered !== 'string') {
      said(asking, route, entered.refusal)
      res.writeHead(403, headersFor('api', 'text/plain; charset=utf-8'))
      res.end(entered.refusal)
      return
    }
    res.writeHead(302, { ...headersFor('api', 'text/plain; charset=utf-8'), location: entered })
    res.end()
  }

  /**
   * The live stream: one answer that stays open.
   *
   * What happens here and nowhere else:
   *
   * - **The total cap is a `503` before anything is written**, because a
   *   stream that was opened and then told it cannot be is a stream the
   *   browser will reconnect to for ever. The per-device cap is the other way
   *   round — opened far enough to say `too_many` and then ended — because
   *   four tabs of one phone is a person doing something ordinary and they
   *   deserve the sentence.
   * - **`Last-Event-ID` is the cursor and nothing else is.** No query
   *   parameter, no cookie, no byte offset: `(epoch, rev)`.
   * - **The session's expiry travels with the peer**, so the beat can end a
   *   stream whose credential ran out while it was open — which is the one
   *   way a long-lived answer could otherwise outlive the thing that
   *   authorised it.
   * - **Nothing is awaited.** The handler returns while the response stays
   *   open; what keeps it alive is the socket, and what closes it is the
   *   beat, a revocation or the client going away.
   */
  /**
   * The place a read names (`?m=`): this machine where it names none, another
   * where the rail lists it, and null for one it does not — which is never
   * read, as a path nobody built is not.
   */
  function placeAsked(url: string): string | null {
    const at = url.indexOf('?')
    const named = at === -1 ? null : new URLSearchParams(url.slice(at + 1)).get('m')
    if (named === null || named === '' || named === HERE) return HERE
    if (!PLACE_ID.test(named)) return null
    return opts.places?.places().some((one) => one.id === named && one.id !== HERE) === true
      ? named
      : null
  }

  /**
   * The server's own login (`linked-door.ts`). `linked session` mints a
   * session from the body `/v1/sessions` takes, by its checks and its
   * `mintSession`, and sets the cookie carrying it — `204`, the token never in a
   * body. `linked end` drops the session it carries and clears the cookie.
   * Rate-limited per address by the refusals window, as every refusal is.
   */
  async function linkedDoor(
    name: string,
    req: IncomingMessage,
    res: Res,
    origin: Origin,
    token: string | null,
  ): Promise<void> {
    const door = opts.linked
    if (door === undefined) return answer(res, refuse('no_such'))
    const secure = origin.scheme === 'https'
    if (name === 'linked end') {
      await readBody(req)
      if (token !== null) door.end(token)
      res.writeHead(204, {
        ...headersFor('api', 'application/json; charset=utf-8'),
        'set-cookie': linkedCookieCleared(secure),
      })
      res.end()
      return
    }
    const read = await readBody(req)
    if (!read.read) return answer(res, read.refusal)
    // The exact `Origin` the guard held to this listener's host, port and all:
    // what the device's proof was signed over (`sessionProof`).
    const minted = await door.mint(
      read.body,
      header(req, 'origin') ?? `${origin.scheme}://${origin.host}`,
    )
    if ('refused' in minted) {
      tell({ type: 'web_refused', detail: { from: 'linked', why: minted.refused } })
      return json(res, { error: 'no_session', said: minted.refused }, minted.status)
    }
    res.writeHead(204, {
      ...headersFor('api', 'application/json; charset=utf-8'),
      'set-cookie': linkedCookie(minted.token, minted.until, now(), secure),
    })
    res.end()
  }

  /**
   * One read of an agent's work at another place (`PlaceSource.read`): the
   * JSON its own route answers, or a page with nothing in it that says why —
   * an older server sends none, a server not linked now cannot be asked —
   * never an empty page that reads as an agent who said nothing.
   */
  async function readThere(
    place: string,
    found: { route: Route; params: Readonly<Record<string, string>> },
    req: IncomingMessage,
  ): Promise<string> {
    const task = taskIn(found.params)
    const query = queryOf(req.url ?? '/')
    query.delete('m')
    const name =
      found.route.name === 'agent work text'
        ? 'work text'
        : found.route.name === 'agent work find'
          ? 'work find'
          : found.route.name === 'agent looks'
            ? 'gate looks'
            : 'work'
    const n = name === 'work text' ? Number(found.params.n ?? '') : null
    // Where the place answers why in words — an older server sends none — it
    // is `off`, asked again only now and then; where nothing came, `unread`.
    const none = (why: 'unread' | 'off' = 'unread') =>
      JSON.stringify(
        name === 'work find'
          ? noFound(why)
          : name === 'work text'
            ? noPiece(why)
            : name === 'gate looks'
              ? { ...noGateLooks(), why }
              : noWork(why),
      )
    const read = opts.places?.read?.bind(opts.places)
    if (read === undefined || (n !== null && !Number.isSafeInteger(n))) return none()
    try {
      const readed = await read(
        place,
        { name, task, n, query: query.toString() },
        { how: 'remote', device: '' },
      )
      if (readed.kind === 'read') return readed.body
      return JSON.stringify({ ...JSON.parse(none('off')), said: readed.said })
    } catch (error) {
      // Said where somebody reads it, and to the page in its words: never an empty page.
      const said = `${place} could not be asked for ${task}'s work: ${error instanceof Error ? error.message : String(error)}`
      tell({ type: 'warning', detail: { message: said } })
      return JSON.stringify({ ...JSON.parse(none()), said })
    }
  }

  /**
   * Another place's documents, trees and plain screens (`there.ts`), each ask of it carried through
   * the rail's own door. What stops one is said in words: to the page, and where it broke, here too.
   */
  function thereOf(place: string): There {
    const source = opts.places
    const tile = source?.places().find((one) => one.id === place)
    const name = tile?.name ?? place
    const from = { how: 'remote', device: '' } as const
    const broke = (what: string, error: unknown) => {
      const said = `${name} could not be asked for ${what}: ${error instanceof Error ? error.message : String(error)}`
      tell({ type: 'warning', detail: { message: said } })
      return { kind: 'not', said } as const
    }
    return placeThere({
      name,
      projects: tile?.projects.map((one) => one.name) ?? [],
      read: async (ask) =>
        (await source?.read?.(place, ask, from).catch((err) => broke(ask.name, err))) ?? {
          kind: 'not',
          said: source?.capabilities.why.reads ?? `nothing of ${name} can be read from here`,
        },
      peek: async (ask) =>
        (await source?.peek?.(place, ask, from).catch((err) => broke('a checkout', err))) ?? {
          kind: 'not',
          said: source?.capabilities.why.peeks ?? `${name}’s checkouts cannot be read from here`,
        },
    })
  }

  /**
   * What a read of this machine's halves asks, and of which place: its query less `m`, and the
   * other place's halves where it names one. Null for a place that is not on the rail.
   */
  function placedAsk(req: IncomingMessage): { query: URLSearchParams; there: There | null } | null {
    const place = placeAsked(req.url ?? '/')
    if (place === null) return null
    const query = queryOf(req.url ?? '/')
    query.delete('m')
    return { query, there: place === HERE ? null : thereOf(place) }
  }

  /** One of a look's pictures at another place, a piece a read, or null where it sends none. */
  async function lookPictureThere(
    place: string,
    task: string,
    wanted: { at: number; file: string },
    size: 'thumb' | 'whole',
  ): Promise<SaidPicture | null> {
    const read = opts.places?.read?.bind(opts.places)
    if (read === undefined) return null
    const pieces: Buffer[] = []
    for (let from = 0; ; ) {
      const query = new URLSearchParams({
        at: String(wanted.at),
        file: wanted.file,
        size,
        from: String(from),
      })
      try {
        const readed = await read(
          place,
          { name: 'gate picture', task, n: null, query: query.toString() },
          { how: 'remote', device: '' },
        )
        const said = readed.kind === 'read' ? gatePieceIn(readed.body) : null
        if (said === null || said.data.length === 0) return null
        pieces.push(said.data)
        from += said.data.length
        if (said.bytes > LOOK_PICTURE_MOST || from > said.bytes) return null
        if (from === said.bytes)
          return gatePicture({ type: said.type, bytes: Buffer.concat(pieces) } as SaidPicture)
      } catch (error) {
        const said = `${place} could not be asked for a picture of ${task}: ${error instanceof Error ? error.message : String(error)}`
        tell({ type: 'warning', detail: { message: said } })
        return null
      }
    }
  }

  /** What a read is of: this machine, a place on the rail, or one orchestrator's conversation (`?o=`). */
  function reachAsked(url: string, device: Device): Reach | null {
    const place = placeAsked(url)
    const talk = talkAsked(url, opts.talks?.() ?? [])
    if (place === null || talk === undefined) return null
    return talk === null ? reachOf(device, place) : { device: device.id, talk }
  }

  function stream(req: IncomingMessage, res: ServerResponse, device: Device): void {
    if (streams.full) {
      answer(res, refuse('busy', { after: 5 }))
      return
    }
    // The place on the rail it follows (`?m=`): this machine, or another the
    // rail lists, whose projection is made here from what it said. A place
    // not on the rail is not a stream anybody may follow.
    const reach = reachAsked(req.url ?? '/', device)
    if (reach === null) {
      answer(res, refuse('no_such'))
      return
    }
    const reading = opts.readingFor(reach)
    res.writeHead(200, headersFor('stream', 'text/event-stream; charset=utf-8'))
    // A seventeen-byte keep-alive that waits for a full packet is a keep-alive
    // that arrives when the next one does, so the liveness line on the phone
    // would lag by whatever Nagle decided.
    req.socket.setNoDelay(true)
    // **Drain the request, which is how `requestTimeout` is satisfied.** It is
    // the deadline for receiving a *whole* request, and this is the one route
    // whose answer outlives it by hours: a `GET` carries no body, so nothing
    // is lost by reading it to its end, and a request nobody read is one the
    // timer is still counting.
    req.resume()
    const sink: Sink = {
      write: (text) => res.write(text),
      end: () => res.end(),
    }
    const opened = streams.open({
      device: device.id,
      key: projectionKey(reach),
      until: device.until,
      cursor: cursorOf(header(req, 'last-event-id')),
      sink,
      snapshot: () => reading.snapshot(),
      // What is written between beats is this machine's conversation's: not another place's.
      parts: reach.place === undefined && reach.talk === undefined && wantsParts(req.url ?? '/'),
      rev: reading.rev,
      now: now(),
    })
    if (opened.kind === 'too_many') return
    const peer = opened.peer
    res.on('drain', () => streams.drained(peer, now()))
    // **`res` and never `req`.** A request that has been drained — which the
    // line above does, deliberately — emits `close` the moment it is read to
    // its end, which for a bodyless `GET` is immediately: listening for it
    // would forget every peer a few microseconds after opening it, and the
    // stream would carry its opening bytes and then nothing for ever. The
    // response's `close` is the honest signal, because it is the one that
    // means nothing more can be written.
    //
    // An error is the same departure by another name, and not a `warning`
    // somebody needs: a line per dropped phone is a journal of somebody's
    // wifi. `gone` is idempotent, so both arriving is harmless.
    const gone = (): void => streams.gone(peer)
    res.on('close', gone)
    res.on('error', gone)
  }

  /**
   * One agent's own work, followed: an answer that stays open like `stream`'s,
   * with the same caps, expiry and end (`Streams.work`), which carries on from
   * the number the page says it got to (`work-follow.ts`).
   */
  async function workStream(
    req: IncomingMessage,
    res: Res,
    device: Device,
    task: string,
  ): Promise<void> {
    const query = queryOf(req.url ?? '/')
    const wanted = workWanted(query)
    if (wanted === null) return answer(res, refuse('malformed'))
    const work = opts.work
    if (work === undefined) return answer(res, refuse('no_such'))
    if (streams.work.full) return answer(res, refuse('busy', { after: 5 }))
    res.writeHead(200, headersFor('stream', 'text/event-stream; charset=utf-8'))
    req.socket.setNoDelay(true)
    req.resume()
    const peer = streams.work.open({
      device: device.id,
      until: device.until,
      sink: { write: (text) => res.write(text), end: () => res.end() },
      now: now(),
    })
    if (peer === null) return
    res.on('drain', () => peer.drained())
    const gone = (): void => streams.work.gone(peer)
    res.on('close', gone)
    res.on('error', gone)
    const asked =
      wanted.after === null ? null : { record: wanted.record ?? '', after: wanted.after }
    void followWork({
      peer,
      streams: streams.work,
      from: workCursor(header(req, 'last-event-id')) ?? asked,
      next: (cursor, signal) => work.follow(task, wanted.thread, cursor, signal),
      now,
    })
  }

  /**
   * One terminal, followed: an answer that stays open as `workStream`'s does,
   * with the same end, for a person's device and no machine's (`shell-follow.ts`).
   */
  async function shellStream(req: IncomingMessage, res: Res, device: Device): Promise<void> {
    const query = queryOf(req.url ?? '/')
    const named = shellNamed(query)
    if (named === null) return answer(res, refuse('malformed'))
    const shells = opts.shells
    if (shells === undefined) return answer(res, refuse('no_such'))
    if (streams.shells.full) return answer(res, refuse('busy', { after: 5 }))
    res.writeHead(200, headersFor('stream', 'text/event-stream; charset=utf-8'))
    req.socket.setNoDelay(true)
    req.resume()
    const peer = streams.shells.open({
      device: device.id,
      until: device.until,
      sink: { write: (text) => res.write(text), end: () => res.end() },
      now: now(),
    })
    if (peer === null) return
    res.on('drain', () => peer.drained())
    const gone = (): void => streams.shells.gone(peer)
    res.on('close', gone)
    res.on('error', gone)
    const from = shellCursor(header(req, 'last-event-id')) ?? shellCursor(query.get('from'))
    followShell({ peer, streams: streams.shells, ...named, from, shells, now }).catch((err) => {
      warn(`the away view lost a terminal: ${String(err).slice(0, 200)}`, 'a terminal on a page')
    })
  }

  /**
   * The terminals as a device is shown them: which there are, whether one may be
   * acted on now — what a page says before somebody types — and how. **`full` is
   * this machine's own door alone** (`thisMachine`, which the guard decided from
   * the socket, never a header or a device's word): a lane's own bytes are drawn
   * by a VT on the device. Anywhere else they are cleaned rows.
   */
  function shellsOut(device: Device, here: boolean) {
    return {
      shells: opts.shells?.list(device.id) ?? [],
      why: opts.shells === undefined ? ('off' as const) : null,
      acts: opts.surface.acting && (opts.shellActs?.unlocked() ?? false),
      opens: opts.shells !== undefined && (opts.shellActs?.opens() ?? false),
      mode: here && opts.shells?.raw !== undefined ? ('full' as const) : ('cleaned' as const),
    }
  }

  /**
   * One terminal's own bytes, for a page at this machine's own door: what it shows
   * now, then every byte it prints, as events — nothing taken out, so never off
   * this machine, and never written down. Anywhere else this route is no route.
   */
  async function shellRaw(req: IncomingMessage, res: Res, device: Device, at: At): Promise<void> {
    if (!thisMachine(at.origin)) return answer(res, refuse('no_such'))
    const named = shellNamed(queryOf(req.url ?? '/'))
    if (named === null) return answer(res, refuse('malformed'))
    const shells = opts.shells
    if (shells?.raw === undefined) return answer(res, refuse('no_such'))
    if (streams.shells.full) return answer(res, refuse('busy', { after: 5 }))
    res.writeHead(200, headersFor('stream', 'text/event-stream; charset=utf-8'))
    req.socket.setNoDelay(true)
    req.resume()
    const peer = streams.shells.open({
      device: device.id,
      until: device.until,
      sink: { write: (text) => res.write(text), end: () => res.end() },
      now: now(),
    })
    if (peer === null) return
    res.on('drain', () => peer.drained())
    let stop = () => {}
    const gone = (): void => {
      stop()
      streams.shells.gone(peer)
    }
    res.on('close', gone)
    res.on('error', gone)
    const ended = (why: keyof typeof SHELL_WHYS) =>
      streams.shells.end(peer, sseFrame({ event: 'over', data: { why, said: SHELL_WHYS[why] } }))
    const decoder = new TextDecoder()
    const got = await shells.raw(
      named.id,
      named.since,
      (bytes) => {
        if (!peer.open) return
        const text = decoder.decode(bytes, { stream: true })
        if (text !== '') peer.write(sseFrame({ event: 'bytes', data: text }), now())
      },
      ended,
    )
    if ('why' in got) return ended(got.why)
    stop = got.stop
    if (!peer.open) return stop()
    peer.write(sseFrame({ event: 'screen', data: { ...got, stop: undefined } }), now())
  }

  /** What is further back in one terminal. */
  async function shellLines(req: IncomingMessage, res: Res): Promise<void> {
    const query = queryOf(req.url ?? '/')
    const named = shellNamed(query)
    const before = shellBefore(query)
    if (named === null || before === null) return answer(res, refuse('malformed'))
    const none = { why: 'off', from: before, lines: [] }
    return json(res, (await opts.shells?.older(named.id, named.since, before)) ?? none)
  }

  /** One act on a terminal: `carryShell`, through `door`, written down as `shell <what>`. */
  async function shellAct(res: Res, device: Device, at: At): Promise<void> {
    const shells = opts.shellActs
    if (shells === undefined) return answer(res, refuse('no_such'))
    await readReceipts()
    return door(
      res,
      at,
      (body) =>
        carryShell(body, {
          shells,
          ...standing(device, at, () => shells.unlocked()),
          here: thisMachine(at.origin),
        }),
      ({ task: _task, ...detail }) => ({ type: 'web_did', detail }),
    )
  }

  /** A `tade/1` device's act on a terminal: `carryShell` over the door it came in at, as a page's. */
  async function linkShell(device: Device, body: unknown, door: LinkAt): Promise<LinkCarried> {
    const shells = opts.shellActs
    if (shells === undefined || !opts.surface.acting)
      return { outcome: null, again: false, refused: 'acting from a device is off on this machine' }
    await readReceipts()
    const at = { origin: door.origin, request: randomUUID() }
    const answered = await carryShell(body, {
      shells,
      ...standing(device, at, () => shells.unlocked()),
      here: thisMachine(door.origin),
    })
    linkTold(at.request, answered, ({ task: _task, ...detail }) => ({ type: 'web_did', detail }))
    return linkSaid(answered)
  }

  /**
   * A share of a document made, changed or taken back by a `tade/1` device (`away-link.ts`): `carryShare`,
   * the page's own press. Its link opens at the linked Server that keeps it or the public name, as
   * a page's does, and otherwise at the origin this device came in at, as a page puts its own.
   */
  async function linkShare(device: Device, body: unknown, door: LinkAt): Promise<LinkCarried> {
    await readReceipts()
    const request = randomUUID()
    const sharing = opts.sharing
    const answered = await carryShare(body, {
      sharing,
      base: sharing?.at?.() ?? (shareBase(opts.surface) || door.at),
      made: linksMade,
      receipts,
      surface: opts.surface,
      origin: door.origin,
      clear: device.clear,
      device: device.id,
      now: now(),
      request,
    })
    linkTold(request, answered, ({ task, ...detail }) => ({
      type: 'web_did',
      ...(task === '' ? {} : { task }),
      detail,
    }))
    return {
      ...linkSaid(answered),
      ...(answered.made === null ? {} : { made: answered.made }),
      ...(answered.there === null ? {} : { there: answered.there }),
    }
  }

  /**
   * The terminals and agents' screens as a `tade/1` device's `shells` read lists them, at the
   * door it came in at. Agent rows are marked `agent: true`; devices filter their Terminals list.
   */
  function linkShells(device: Device, door: LinkAt) {
    return shellsOut(device, thisMachine(door.origin))
  }

  /** Files opened from a path: only where the paths themselves are shown. */
  function opened() {
    return opts.pathsShown === undefined ? null : (opts.opened ?? null)
  }

  /** The documents of this machine's work (`documents.ts`), or of the place's the page is on. */
  async function documents(
    kind: Exclude<DocumentsKind, 'html' | 'file' | 'film' | 'captions'>,
    req: IncomingMessage,
    res: Res,
  ): Promise<void> {
    const asked = placedAsk(req)
    if (asked === null) return answer(res, refuse('no_such'))
    const { query } = asked
    const half = asked.there?.documents ?? opts.documents
    const read = {
      list: async () => {
        const wanted = documentsWanted('list', query)
        return wanted === null ? null : (half?.list(wanted) ?? noDocuments('off'))
      },
      piece: async () => {
        const wanted = documentsWanted('piece', query)
        return wanted === null ? null : (half?.piece(wanted) ?? noDocument('off'))
      },
      picture: async () => {
        const wanted = documentsWanted('picture', query)
        return wanted === null ? null : (half?.picture(wanted) ?? noPicture('off'))
      },
      tile: async () => {
        const wanted = documentsWanted('tile', query)
        return wanted === null ? null : (half?.tile(wanted) ?? noTile('off'))
      },
      versions: async () => {
        const wanted = documentsWanted('versions', query)
        return wanted === null ? null : (half?.versions(wanted) ?? noVersions('off'))
      },
      files: async () => {
        const wanted = documentsWanted('files', query)
        return wanted === null ? null : (half?.files(wanted) ?? noFiles('off'))
      },
    }
    const got = await read[kind]()
    return got === null ? answer(res, refuse('malformed')) : json(res, got)
  }

  /** An HTML file as the page it is, in a closed frame: it runs nothing and loads nothing. */
  function framed(res: Res, html: string | null): void {
    res.writeHead(200, framedHeaders())
    res.end(html === null ? '<p>There is nothing to show here.</p>' : framedHtml(html))
  }

  /** An `.html` document as the page it is, for the Desk's frame: why not, said in it, where there is none. */
  async function documentPage(req: IncomingMessage, res: Res, asking: Asking): Promise<void> {
    const asked = placedAsk(req)
    if (asked === null) return answer(res, refuse('no_such'))
    const wanted = documentsWanted('html', asked.query)
    if (wanted === null) return answer(res, refuse('malformed'))
    const half = asked.there?.documents ?? opts.documents
    const got = (await half?.html(wanted)) ?? { html: '', why: 'off' as const }
    // Another place's why is its own words, and drawn as words.
    const words = asked.there === null ? 'unread' : (got.why ?? '').replace(/[&<>]/g, ' ')
    const why = got.why === null ? null : (DOCUMENT_WHYS[got.why as DocumentWhy] ?? words)
    const door = documentDoor(req, asking)
    if (wanted.run === '1' && why === null && got.scripts === 'on' && !('refusal' in door)) {
      const by = `${asking.tls ? 'https' : 'http'}://${asking.host ?? ''}`
      const page = runningHtml(got.html, wanted.notes === '1', by)
      const at = await documentOrigins.enter(page, door)
      if (typeof at === 'string') {
        const around = runningAround(at)
        res.writeHead(200, { ...framedHeaders(), 'content-security-policy': around.policy })
        res.end(around.html)
        return
      }
      warn(`a document could not run its scripts: ${at.refusal}`, 'documents')
    }
    // Where its passages are commented on, one script of ours is in it, and no other runs.
    const nonce = wanted.notes === '1' && why === null ? randomUUID() : ''
    res.writeHead(200, framedHeaders(nonce))
    res.end(
      why === null ? framedHtml(got.html, nonce) : `<p>There is nothing to show here: ${why}.</p>`,
    )
  }

  /** The door a document of this reader's has its own address on, as a preview's does. */
  const documentDoor = (req: IncomingMessage, asking: Asking) => {
    const door = previewDoor(asking, {
      surface: opts.surface,
      interfaces: (opts.interfaces ?? networkInterfaces)(),
      networkAt: opts.networkAt ?? NETWORK_AT,
      local: req.socket.localAddress,
    })
    // A name carried to this machine's own listener is https in the browser, which draws no http
    // frame: only this machine's own address there is one it can.
    return asking.listener === 'loopback' && !loopbackHost(hostOf(asking.host ?? '') ?? '')
      ? { refusal: PROXIED }
      : door
  }

  /** Whether a document's own scripts run for this reader: asked before its frame is drawn. */
  async function documentScripts(req: IncomingMessage, res: Res, asking: Asking): Promise<void> {
    const asked = placedAsk(req)
    if (asked === null) return answer(res, refuse('no_such'))
    const wanted = documentsWanted('html', asked.query)
    if (wanted === null) return answer(res, refuse('malformed'))
    // Another place's runs none here: its settings are not this machine's to answer.
    if (asked.there !== null) return json(res, { scripts: 'off' } satisfies DocumentScripts)
    const { scripts = 'off' } = (await opts.documents?.html(wanted)) ?? {}
    const away = scripts === 'on' && 'refusal' in documentDoor(req, asking)
    const said: DocumentScripts = { scripts: away ? 'away' : scripts }
    return json(res, said)
  }

  /** A picture that is a document, made small: the gallery's. */
  async function documentSmall(req: IncomingMessage, res: Res): Promise<void> {
    const asked = placedAsk(req)
    if (asked === null) return answer(res, refuse('no_such'))
    const wanted = documentsWanted('tile', asked.query)
    if (wanted === null) return answer(res, refuse('malformed'))
    if (asked.there !== null)
      return pictured(res, await asked.there.documents.small(wanted.task, wanted.name))
    const src = encodeURIComponent(wanted.name.split('/').at(-1) ?? '')
    const got = await opts.documents?.picture({ ...wanted, src })
    if (got === undefined || got.why !== null) return pictured(res, null)
    const picture = { type: got.type, bytes: Buffer.from(got.data, 'base64') }
    return pictured(res, opts.thumb ? await opts.thumb(picture) : picture)
  }

  /**
   * A document's own bytes, as a file to save: never drawn by the browser from here, whatever its
   * name says it is (`attachment`, and no type but bytes). Read as it is sent, so its length costs
   * no memory.
   */
  async function documentFile(req: IncomingMessage, res: Res): Promise<void> {
    const asked = placedAsk(req)
    if (asked === null) return answer(res, refuse('no_such'))
    const wanted = documentsWanted('file', asked.query)
    if (wanted === null) return answer(res, refuse('malformed'))
    const file = (await (asked.there?.documents ?? opts.documents)?.file(wanted)) ?? null
    if (file === null)
      return answer(res, refuse('no_such', { told: asked.there?.documents.said() || undefined }))
    res.writeHead(200, savedAs(file.name, file.bytes))
    // One that stops half way ends the answer, which is then shorter than it said: the browser says so.
    file.read.on('error', () => res.destroy())
    res.on('close', () => file.read.destroy())
    file.read.pipe(res)
  }

  /**
   * A film, for the page's own player: the part of it that was asked for, read from the file as it
   * is sent, so neither its length nor a jump to its end costs any memory.
   */
  async function documentFilm(req: IncomingMessage, res: Res): Promise<void> {
    const asked = placedAsk(req)
    if (asked === null) return answer(res, refuse('no_such'))
    const wanted = documentsWanted('film', asked.query)
    if (wanted === null) return answer(res, refuse('malformed'))
    const half = asked.there?.documents ?? opts.documents
    const film = FILM_NAME.test(wanted.name) ? await half?.ranged(wanted) : null
    if (!film)
      return answer(res, refuse('no_such', { told: asked.there?.documents.said() || undefined }))
    const etag = `"${film.file}"`
    // The rest of a film written again meanwhile is another film's: it is sent from its start.
    const same = [undefined, etag].includes(req.headers['if-range'] as string | undefined)
    const range = same ? rangeOf(req.headers.range, film.bytes) : 'whole'
    const headers = { ...headersFor('api', 'video/mp4'), 'accept-ranges': 'bytes', etag }
    if (range === null || film.bytes === 0) {
      await film.close()
      res.writeHead(416, { ...headers, 'content-range': `bytes */${film.bytes}` })
      res.end()
      return
    }
    const { from, to } = range === 'whole' ? { from: 0, to: film.bytes - 1 } : range
    res.writeHead(range === 'whole' ? 200 : 206, {
      ...headers,
      'content-length': String(to - from + 1),
      ...(range === 'whole' ? {} : { 'content-range': `bytes ${from}-${to}/${film.bytes}` }),
    })
    const read = film.read(from, to)
    read.on('error', (err) => {
      film.failed(err)
      res.destroy()
    })
    // A player that jumps elsewhere drops this answer, and what it was reading with it.
    res.on('close', () => read.destroy())
    read.pipe(res)
  }

  /** The captions beside a film, for the player's own track; nothing where there are none. */
  async function documentCaptions(req: IncomingMessage, res: Res): Promise<void> {
    const asked = placedAsk(req)
    if (asked === null) return answer(res, refuse('no_such'))
    const wanted = documentsWanted('captions', asked.query)
    if (wanted === null) return answer(res, refuse('malformed'))
    const words = (await (asked.there?.documents ?? opts.documents)?.captions(wanted)) ?? null
    res.writeHead(words === null ? 204 : 200, headersFor('api', 'text/vtt; charset=utf-8'))
    res.end(words ?? undefined)
  }

  /** The picture made small where `?thumb=1` asks (`Serving.thumb`), and as it is where nothing makes one. */
  async function smallIf(req: IncomingMessage, picture: SaidPicture | null) {
    if (picture === null || queryOf(req.url ?? '/').get('thumb') !== '1') return picture
    return opts.thumb ? opts.thumb(picture) : picture
  }

  /** A picture as its own bytes, never kept by a browser, or that there is none. */
  function pictured(res: Res, picture: SaidPicture | null): void {
    if (picture === null) {
      answer(res, refuse('no_such'))
      return
    }
    res.writeHead(200, headersFor('api', picture.type))
    res.end(picture.bytes)
  }

  /** One plain screen of this machine's (`plain.ts`). */
  async function plainPage(
    req: IncomingMessage,
    res: Res,
    { page = '' }: Readonly<Record<string, string>>,
    device: string,
  ): Promise<void> {
    if (!isPlain(page)) return answer(res, refuse('no_such'))
    const asked = placedAsk(req)
    if (asked === null) return answer(res, refuse('no_such'))
    const wanted = plainWanted(asked.query)
    if (wanted === null) return answer(res, refuse('malformed'))
    if (asked.there !== null) return json(res, await asked.there.plain.read(page, wanted))
    const read = (await opts.plain?.read(page, wanted)) ?? plainNone(page, 'off')
    // The read happened before the line is written. A repeated read of the
    // same page is a refresh, not another open; another device has its own
    // current page (`PanelOpens`). Only a simple Settings group name is
    // carried as its category: a row path or a project scope is not a panel
    // name and does not belong in this compact trace.
    const category =
      page === 'settings' && /^[a-z][a-z0-9-]{0,63}$/.test(wanted.at) ? wanted.at : ''
    if (opts.plain !== undefined && panels.opened(device, page, category)) {
      tell({
        type: 'panel_opened',
        detail: { panel: page, surface: 'away', ...(category === '' ? {} : { category }) },
      })
    }
    return json(res, read)
  }

  /** What a project's work has come to on this machine (`trees.ts`), or on the place's the page is on. */
  async function treeOf(
    req: IncomingMessage,
    res: Res,
    { kind = '' }: Readonly<Record<string, string>>,
  ): Promise<void> {
    if (!isTreeKind(kind)) return answer(res, refuse('no_such'))
    const asked = placedAsk(req)
    if (asked === null) return answer(res, refuse('no_such'))
    const wanted = treeWanted(kind, asked.query)
    if (wanted === null) return answer(res, refuse('malformed'))
    const half = asked.there?.trees ?? opts.trees
    return json(res, (await half?.read(kind, wanted)) ?? NOTHING[kind]('off'))
  }

  /**
   * One act: `carryOut`, through `door`.
   *
   * Every decision is in `acted.ts` and every re-check is in `acts.ts`, so
   * what is here is the two things only a listener can do — read a bounded
   * body, and write an answer. No `WebActing` at all is a window that was not
   * given the acting half, which is "this listener does not do that": a `404`,
   * like every other capability that is not here — and the same holds for each
   * door below and its own half.
   */
  async function act(
    res: Res,
    route: Route,
    device: Device,
    at: At,
    native = false,
  ): Promise<void> {
    const half = opts.acting
    if (half === undefined) return answer(res, refuse('no_such'))
    const acting = wholeOnly(half, () => opts.readingFor(reachOf(device)).snapshot())
    await readReceipts()
    return door(
      res,
      at,
      (body) => {
        const given = standing(device, at, () => acting.unlocked())
        return carryOut(route, body, {
          acting,
          // A verb naming another place on the rail is carried there (`places.ts`).
          ...(opts.places ? { places: opts.places } : {}),
          ...given,
          // A native client draws no projection of this machine's: its `was`
          // decides, as a `tade/1` device's does (`linkAct`).
          ...(native ? { rev: revOn(body, given.rev) } : {}),
        })
      },
      ({ task, ...detail }) => ({ type: 'web_did', ...(task === '' ? {} : { task }), detail }),
      route.most,
    )
  }

  /**
   * One message to Tade: `carryAsk`, through `door`. The line is a
   * `web_asked` rather than a `web_did` — a bounded verb and a paragraph to a
   * model are different things to read back, and the question somebody has
   * about a phone is *what did it ask*.
   */
  async function say(res: Res, says: string, device: Device, at: At): Promise<void> {
    const asking = opts.asking
    if (asking === undefined) return answer(res, refuse('no_such'))
    if (says === 'file') {
      const handed = await carryFile(at.req, {
        asking,
        ...standing(device, at, () => asking.unlocked()),
      })
      return carried(res, at, handed, ({ task: _task, ...detail }) => ({
        type: 'web_asked',
        detail,
      }))
    }
    await readReceipts()
    return door(
      res,
      at,
      (body) => carryAsk(says, body, { asking, ...standing(device, at, () => asking.unlocked()) }),
      ({ task: _task, ...detail }) => ({ type: 'web_asked', detail }),
    )
  }

  /**
   * Subscribing or forgetting: `carryPush`, through `door`. The line is a
   * `web_subscribed` rather than a `web_did` — what changed is not work, it is
   * that this machine will now reach out to a push service about that phone —
   * and it has no task, ever.
   *
   * There is no `readReceipts()` here, and `pushed.ts` has the argument: a
   * repeat of this meets its own row, so there is nothing a key would buy.
   */
  async function notify(res: Res, notifies: string, device: Device, at: At): Promise<void> {
    const pushing = opts.pushing
    if (pushing === undefined) return answer(res, refuse('no_such'))
    return door(
      res,
      at,
      (body) =>
        carryPush(notifies, body, { pushing, ...standing(device, at, () => pushing.unlocked()) }),
      ({ task: _none, ...detail }) => ({ type: 'web_subscribed', detail }),
    )
  }

  /**
   * One door: a bounded body read once, the carrying, the audit line
   * **whatever** came of it, and the answer as a value — the five lines every
   * door owes, written once so five doors cannot each forget a different one.
   * The audit line is the half somebody will want to leave out: a device
   * asking for something it may not have is exactly what a person reading back
   * needs to see.
   */
  async function door(
    res: Res,
    at: At,
    carry: (body: unknown) => Promise<Carried>,
    line: (did: Did) => Told,
    most?: number,
  ): Promise<void> {
    const got = await readBody(at.req, most)
    if (!got.read) return answer(res, got.refusal)
    carried(res, at, await carry(got.body), line)
  }

  /** What an act came to, written down and answered: `door`'s last half. */
  function carried(res: Res, at: At, answered: Carried, line: (did: Did) => Told): void {
    if (answered.warning !== null) {
      tell({ type: 'warning', detail: { message: answered.warning, request: at.request } })
    }
    tell(line(answered.did))
    if (answered.refusal !== null) answer(res, answered.refusal)
    else json(res, answered.body ?? {})
  }

  /**
   * A `tade/1` device's verb (`away-link.ts`): `carryOut` over the route the
   * table has for it, so a verb with acting off is no route here either, and
   * the same receipts, re-checks and `web_did` line a page's press gets.
   *
   * **The screen's revision is the device's own word** (`rev` on its body): a
   * `tade/1` device draws no projection of this machine's, so the soft "how
   * old was the screen" check has nothing to measure, and the `was` it echoes
   * — compared by the verb against the world now — is what refuses a stale act.
   */
  async function linkAct(
    device: Device,
    verb: string,
    body: unknown,
    door: LinkAt,
  ): Promise<LinkCarried> {
    const found = routeFor('POST', `/api/act/${verb}`, table)
    const half = opts.acting
    if (found === null || found.route.verb === undefined || half === undefined) {
      return { outcome: null, again: false, refused: `there is no verb ${verb} here` }
    }
    const acting = wholeOnly(half, () => opts.readingFor(reachOf(device)).snapshot())
    await readReceipts()
    const at = { origin: door.origin, request: randomUUID() }
    const given = standing(device, at, () => acting.unlocked())
    const answered = await carryOut(found.route, body, {
      acting,
      ...(opts.places ? { places: opts.places } : {}),
      ...given,
      rev: revOn(body, given.rev),
    })
    linkTold(at.request, answered, ({ task, ...detail }) => ({
      type: 'web_did',
      ...(task === '' ? {} : { task }),
      detail,
    }))
    return linkSaid(answered)
  }

  /**
   * One agent's menu for a `tade/1` device (`away-link.ts`'s `menu` read): the page's own answer
   * (`menuHere`), for the task its id names, as the device the list has now — so a revoked one, or
   * one this machine's reach does not let read the task, is told what a crafted page would be.
   */
  async function linkMenu(device: Device, task: string): Promise<AgentMenuOut> {
    const slash = task.indexOf('/')
    const params = { project: task.slice(0, Math.max(0, slash)), task: task.slice(slash + 1) }
    return menuHere(params, reachOf(device), menuStanding(), opts)
  }

  /** A `tade/1` device's words to Tade (`away-link.ts`): `carryAsk`, as a page's message. */
  async function linkAsk(
    device: Device,
    words: { text: string; key: string; to?: string; files?: readonly string[] },
    door: LinkAt,
  ): Promise<LinkCarried> {
    const asking = opts.asking
    if (asking === undefined || !opts.surface.talking) {
      return { outcome: null, again: false, refused: NO_TALKING }
    }
    await readReceipts()
    const at = { origin: door.origin, request: randomUUID() }
    const given = standing(device, at, () => asking.unlocked())
    const answered = await carryAsk(
      'ask',
      // The conversation's revision as it is now: a message assumes nothing of it (`webAsking`).
      {
        was: chatRev({ busy: false }),
        key: words.key,
        rev: given.rev,
        said: words.text,
        ...(words.to === undefined ? {} : { to: words.to }),
        ...(words.files === undefined || words.files.length === 0
          ? {}
          : { files: [...words.files] }),
      },
      { asking, ...given },
    )
    linkTold(at.request, answered, ({ task: _task, ...detail }) => ({ type: 'web_asked', detail }))
    return linkSaid(answered)
  }

  /** A `tade/1` device's words in a thread with its files (`hands`): `carryAsk`'s `thread`, as a page's. */
  async function linkThread(
    device: Device,
    words: {
      thread: string
      text: string
      key: string
      files: readonly string[]
      to?: readonly string[]
    },
    door: LinkAt,
  ): Promise<LinkCarried> {
    const asking = opts.asking
    if (asking === undefined || !opts.surface.talking) {
      return { outcome: null, again: false, refused: NO_TALKING }
    }
    await readReceipts()
    const at = { origin: door.origin, request: randomUUID() }
    const given = standing(device, at, () => asking.unlocked())
    const answered = await carryAsk(
      'thread',
      {
        was: chatRev({ busy: false }),
        key: words.key,
        rev: given.rev,
        thread: words.thread,
        said: words.text,
        files: [...words.files],
        ...(words.to ? { to: [...words.to] } : {}),
      },
      { asking, ...given },
    )
    linkTold(at.request, answered, ({ task: _task, ...detail }) => ({ type: 'web_asked', detail }))
    return linkSaid(answered)
  }

  /** A `tade/1` device's file (`hands`): kept as `/api/ask/file` keeps a page's, under the same lock. */
  async function linkHand(
    device: Device,
    file: { name: string; bytes: Uint8Array },
  ): Promise<{ id: string } | { refused: string }> {
    const asking = opts.asking
    if (asking?.keep === undefined || !opts.surface.talking) return { refused: NO_TALKING }
    if (!asking.unlocked())
      return { refused: 'this machine is locked: unlock it to hand it a file' }
    if (file.bytes.length > FILE_BYTES) return { refused: 'that file is too large to hand over' }
    try {
      const id = await asking.keep(
        { name: file.name, bytes: Buffer.from(file.bytes) },
        { how: 'remote', device: device.id },
      )
      return { id }
    } catch (error) {
      return { refused: `it could not be kept: ${String(error).slice(0, 200)}` }
    }
  }

  /**
   * A `tade/1` device's stop for the turn in flight (`away-link.ts`): `carryAsk`'s
   * `stop`, as a page's — the same setting, origin and receipts, and the same
   * `web_asked` line. It is pressed on a turn the device saw begin, so the
   * revision it assumes is a busy conversation; one that ended since is `gone`.
   */
  async function linkStop(device: Device, door: LinkAt, to?: string): Promise<LinkCarried> {
    const asking = opts.asking
    if (asking === undefined || !opts.surface.talking) {
      return { outcome: null, again: false, refused: NO_TALKING }
    }
    await readReceipts()
    const at = { origin: door.origin, request: randomUUID() }
    const given = standing(device, at, () => asking.unlocked())
    const answered = await carryAsk(
      'stop',
      {
        was: chatRev({ busy: true }),
        key: randomUUID(),
        rev: given.rev,
        ...(to === undefined ? {} : { to }),
      },
      { asking, ...given },
    )
    linkTold(at.request, answered, ({ task: _task, ...detail }) => ({ type: 'web_asked', detail }))
    return linkSaid(answered)
  }

  /** What a `tade/1` carry writes down: what a page's would (`carried`), with no answer to write. */
  function linkTold(request: string, answered: Carried, line: (did: Did) => Told): void {
    if (answered.warning !== null) {
      tell({ type: 'warning', detail: { message: answered.warning, request } })
    }
    tell(line(answered.did))
  }

  /** What the protocol is told of a carry: `gone` is an answer about the world, not a refusal. */
  function linkSaid(answered: Carried): LinkCarried {
    const again = answered.did.why === 'already done' || answered.did.why === 'already going'
    const body = answered.body
    if (answered.refusal === null && body !== null) {
      return {
        outcome: {
          did: body.did === true,
          rev: String(body.rev ?? ''),
          said: String(body.said ?? ''),
        },
        again: again || answered.did.why === 'already said',
        refused: null,
      }
    }
    const refusal = answered.refusal ?? refuse('broke')
    if (refusal.error === 'gone') {
      return {
        outcome: { did: false, rev: refusal.rev ?? 'gone', said: refusal.said },
        again,
        refused: null,
      }
    }
    return { outcome: null, again: false, refused: refusal.said }
  }

  /** What one agent's menu may offer: whether acting is on now (no acting half is no act at all). */
  function menuStanding(): MenuStanding {
    const acting = opts.acting
    return {
      acting: acting !== undefined && opts.surface.acting && asked(() => acting.unlocked(), false),
    }
  }

  /**
   * What every door's gate is decided against, read **at this request**: the
   * device record was read a moment ago, and one revoked a second ago counts.
   * One function, so five doors cannot disagree about it.
   */
  function standing(device: Device, at: Pick<At, 'origin' | 'request'>, unlocked: () => boolean) {
    return {
      receipts,
      surface: opts.surface,
      unlocked: asked(unlocked, false),
      rev: opts.readingFor(reachOf(device)).rev,
      origin: at.origin,
      clear: device.clear,
      // Every paired device that may act is the owner under the current
      // pairing policy; a clear, read-only guest is not.
      owner: !device.clear,
      device: device.id,
      now: now(),
      request: at.request,
    }
  }

  /**
   * One of the window's own readers, asked, and **never allowed to throw a
   * request over**.
   *
   * One function and not five, which is what it had been: the five questions —
   * is acting unlocked, is talking, is saving, are notifications, and what is
   * the public key — all have the same answer when the reader throws, and it
   * is the *safe* one. `false` and `''` are refusals with a sentence behind
   * them; an exception out of a window's accessor would be a `500` on a
   * question somebody can read.
   */
  function asked<T>(read: (() => T) | undefined, safe: T): T {
    try {
      return read?.() ?? safe
    } catch {
      return safe
    }
  }

  /** What a connect route is answered with: the half, the words, and where this request came in. */
  function connectAt(host: string) {
    return {
      connecting: opts.connecting,
      states,
      publicName: opts.surface.publicName,
      host,
      // A name the config trusts is one a proxy ends TLS for, so a browser
      // there is on `https` and is sent back there.
      secure: opts.surface.trustedHosts.some((one) => sameHost(one, hostOf(host) ?? '')),
      now: now(),
    }
  }

  /** Signing out: this device's own credential, and only its own. */
  async function signOut(
    res: ServerResponse,
    origin: Origin,
    device: Device,
    id: string,
  ): Promise<void> {
    // Its **own** id, and a mismatch is a `403` rather than a `404`: revoking
    // another device is the window's, which is what keeps one stolen phone
    // from disconnecting the others while it still works.
    if (id !== device.id) return answer(res, refuse('out_of_scope'))
    await appendDevice(opts.home, {
      kind: 'revoked',
      device: device.id,
      at: new Date(now()).toISOString(),
      why: 'signed out',
    })
    streams.revoke(device.id, 'signed out')
    tell({ type: 'web_revoked', detail: { device: device.id, why: 'signed out' } })
    // The origin's scheme and not the socket's: behind `tailscale serve` the
    // socket is plaintext and the page is `https`, so a cookie set with
    // `Secure` is cleared by one set with `Secure` or not cleared at all.
    res.setHeader('set-cookie', clearCookie(origin.scheme === 'https'))
    return json(res, { signedOut: device.id })
  }

  /**
   * That lines of the device list could not be read — **said once**, not once
   * per request.
   *
   * A damaged file is damaged for every request that follows, so a warning per
   * request is thousands of lines about one truncated write. Said again only
   * when the number changes, which is the one thing that means something new
   * has happened to the file.
   */
  function saidSkipped(skipped: number): void {
    if (skipped === 0 || skipped === lastSkipped) return
    lastSkipped = skipped
    tell({
      type: 'warning',
      detail: {
        message: `${skipped} line(s) of the paired-device list could not be read and were skipped`,
        found: skipped,
      },
    })
  }

  /** That the device list could not be read: said once, and again only after a read that could. */
  function saidUnread(unread: boolean): void {
    if (unread === lastUnread) return
    lastUnread = unread
    if (unread) warn(LIST_UNREAD, 'the paired-device list')
  }

  /** A refusal, said once a peer is past the threshold rather than per request. */
  function said(asking: Asking, route: Route | null, why: string): void {
    const count = refusals.add(asking.from, now())
    if (count !== REFUSALS_BEFORE_SAYING) return
    tell({
      type: 'web_refused',
      detail: {
        from: asking.from,
        why,
        found: count,
        ...(route === null ? {} : { where: route.name }),
      },
    })
  }

  function answer(res: ServerResponse, refusal: Refusal): void {
    const headers = headersFor('refusal', 'application/json; charset=utf-8')
    if (refusal.after !== undefined) headers['retry-after'] = String(refusal.after)
    res.writeHead(refusal.status, headers)
    res.end(JSON.stringify(bodyOf(refusal)))
  }

  function json(res: ServerResponse, body: unknown, status = 200): void {
    jsonText(res, JSON.stringify(body), status)
  }

  /** JSON somebody already made: a thread's, so a large answer costs this one nothing. */
  function jsonText(res: ServerResponse, body: string, status = 200): void {
    res.writeHead(status, headersFor('api', 'application/json; charset=utf-8'))
    res.end(body)
  }

  return {
    get bound() {
      return bound
    },
    get public() {
      return publicAt
    },
    get network() {
      return networkAt
    },
    get networkCa() {
      return networkCa
    },
    get publicTrouble() {
      return publicTrouble
    },
    async listenPublicAgain(): Promise<boolean> {
      if (publicAt !== null) return true
      if (stopping || publicTrouble === null || servers.length === 0) return false
      const socket = opts.publicSocket ?? publicSocket()
      const up = await listenPublic(handle, socket, (said) => warn(said, socket), upgrading)
      if (stopping) {
        if (typeof up !== 'string') up.close()
        return false
      }
      if (typeof up === 'string') {
        if (up !== publicTrouble) warn(up, socket)
        publicTrouble = up
        return false
      }
      servers.push(up)
      publicAt = socket
      publicTrouble = null
      return true
    },
    handle,
    linkAct,
    linkMenu,
    linkShell,
    linkShare,
    linkShells,
    linkAsk,
    linkHand,
    linkStop,
    linkThread,
    async listen(): Promise<readonly string[]> {
      if (!opts.surface.enabled) return []
      const found = await files.read()
      if (opts.surface.acting || opts.surface.talking) await readReceipts()
      // **A folder with no files in it is said, not served.** `readAssets`
      // answers a folder it could not read the same way it answers an empty
      // one, which is right for it and is a listener that `404`s every page
      // with nothing anywhere saying why — the one failure here that only
      // happens on somebody else's machine. A warning costs a line and is the
      // difference between a broken install and a mystery.
      if (found.size === 0) {
        tell({
          type: 'warning',
          detail: {
            message: `the away view found none of its own files, so every page will be a 404 — ${folder}`,
            where: folder,
          },
        })
      }
      // **The home network's certificate, made or read before it listens**
      // (`network-tls.ts`): one that cannot be is a warning, and that listener
      // does not come up — never one over plain http in its place.
      let tls: NetworkTls | null = null
      const network = opts.surface.network ?? null
      if (network !== null) {
        try {
          tls = await networkTls(opts.home, network.name, now())
        } catch (error) {
          warn(
            `the away view could not make its home network certificate, so it listens on this machine alone — ${String(error).slice(0, 200)}`,
            NETWORK_TLS_DIR,
          )
        }
      }
      heldTls = tls
      const up = await listenAll(
        opts.surface,
        handle,
        opts.publicSocket ?? publicSocket(),
        warn,
        tls,
        opts.networkAt,
        upgrading,
      )
      servers.push(...up.servers)
      bound.push(...up.bound)
      boundHosts.push(...up.hosts)
      publicAt = up.public
      publicTrouble = up.trouble
      networkAt = up.network
      networkCa =
        up.network === null || tls === null || network === null
          ? null
          : { fingerprint: tls.fingerprint, page: caUrlOf(up.network) }
      // **Live reload, from the repository** (`reloading.ts`): once the
      // folder has been quiet a moment it is read again — a whole shell or
      // nothing — so `/sw.js` carries the new version and every open page is
      // told. An installed Tade is never this.
      // Its own code is watched too, because that is never reloaded: once it
      // changed, every page is told Tade has to be restarted to serve it.
      if (opts.liveReload === true && bound.length > 0) {
        const pages = followAssets(
          folder,
          files,
          () => streams.reloadAll(),
          (error) =>
            warn(
              `the away view could not read its files again, so it serves the ones it had — ${String(error).slice(0, 200)}`,
              folder,
            ),
        )
        const code = watchFolder(
          serverDir(),
          () => streams.restartAll(),
          SETTLE_MS,
          undefined,
          isServerCode,
        )
        unwatch = () => {
          pages()
          code()
        }
      }
      return bound
    },
    get streams() {
      return streams
    },
    epoch,
    async close(): Promise<void> {
      stopping = true
      unwatch()
      unwatch = () => {}
      opts.tickets.clear()
      passkeys.clear()
      states.clear()
      // Every open stream is told why before the listener goes, which is the
      // difference between a page that says *Tade is closing* and one that
      // says nothing and reconnects for the rest of the afternoon. Nothing is
      // awaited: there is no acknowledgement worth waiting for from a phone in
      // a drawer, and `App.stop()` may not hang on one.
      streams.closeAll('closing')
      await previewOrigins.close()
      await documentOrigins.close()
      await Promise.all(
        servers.map(
          (server) =>
            new Promise<void>((done) => {
              server.closeAllConnections()
              server.close(() => done())
            }),
        ),
      )
      servers.length = 0
      bound.length = 0
      boundHosts.length = 0
      publicAt = null
      publicTrouble = null
      networkAt = null
      networkCa = null
    },
  }
}

/** Where one door's request came from: the request itself, its origin, and its id. */
interface At {
  req: IncomingMessage
  origin: Origin
  request: string
}

type Res = ServerResponse

/** What every door's carrying comes to: what the device is told, and what is written down. */
interface Carried {
  body: Record<string, unknown> | null
  refusal: Refusal | null
  did: Did
  warning: string | null
}

/** No device list at all, for a route that needs none. */
const NO_DEVICES: { devices: readonly Device[]; skipped: number } = { devices: [], skipped: 0 }

/** Said to a `tade/1` device where talking to Tade is not on here. */
const NO_TALKING = 'talking to Tade from away is turned off on this machine'

/** The revision a body says its screen was of, where it says one; the device's own otherwise. */
function revOn(body: unknown, own: number): number {
  const rev =
    typeof body === 'object' && body !== null ? (body as { rev?: unknown }).rev : undefined
  return typeof rev === 'number' && Number.isInteger(rev) && rev >= 0 ? rev : own
}
