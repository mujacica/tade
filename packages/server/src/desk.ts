import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { appendFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { TadeEvent } from '@tade/core/events'
import type { SettingLine } from '@tade/core/settings-history'
import { WAITING_GROUP_WORDS } from '@tade/core/waiting'
import type { SaidHit } from '@tade/journal-index-core'
import { LinkAsk } from '@tade/protocol/frames'
import { bodyOf, type Device, type LinkServer, send } from '@tade/protocol/serve'
import { deskTokens } from '@tade/web/desk-tokens'
import { linkedTokenIn } from '@tade/web/linked-door'
import { Challenges } from '@tade/web/passkeys'
import type { PlaceSource } from '@tade/web/places'
import { saidWordsIn } from '@tade/web/said-find'
import { ALGORITHMS, type Credential, userIdOf, verifyMade, verifyProved } from '@tade/web/webauthn'
import type { Audited, AuditKind } from './audit.ts'
import type { Connect } from './connect.ts'
import { couldRead, type GrantsRouteContext, grantsRead, grantsWrite } from './desk-grants.ts'
import {
  type Answered,
  type IntakeAnswered,
  type IntakeHolder,
  type IntakeRouteContext,
  intakeAct,
  intakeRead,
  intakeSourceWrite,
} from './desk-intake.ts'
import { drainWrite, fleetRead, type NodesRouteContext, rebuildWrite } from './desk-nodes.ts'
import {
  type HeldTades,
  LinkAsks,
  type PeopleRouteContext,
  type PeopleVerb,
  peopleAct,
  peopleRead,
  yourself,
} from './desk-people.ts'
import { deskPlaces } from './desk-places.ts'
import {
  chainRead,
  eraseWrite,
  exportWrite,
  keepWrite,
  type RecordsExport,
  type RecordsRouteContext,
  recordsRead,
} from './desk-records.ts'
import {
  type DoneLine,
  deskOfAddress,
  HISTORY_LINES,
  historyAskOf,
  historyOf,
  seenIn,
  taskOfDeskPath,
} from './desk-tasks.ts'
import { updatesRead, updatesWrite } from './desk-updates.ts'
import type { EnvironmentState } from './environments.ts'
import { IDENTITY, type People, type Role, USER_ID, userDir, usersDir } from './home.ts'
import { MCP_CALLBACK, routeMcpCallback } from './mcp-oauth.ts'
import { keysPath, readNodeKeys } from './node-keys.ts'
import type { FleetNode, LostNode } from './nodes.ts'
import { OwnerLinks } from './owner-link.ts'
import { retired } from './retired.ts'
import type { SelfUpdate } from './self-update.ts'
import {
  type DeskSettings,
  deskGroups,
  deskHistory,
  deskPages,
  type HeldSettings,
  NOT_HELD,
  rowAt,
  settingsHere,
} from './settings.ts'
import { Setup, type SetupOptions } from './setup.ts'
import type { Waiting } from './surfaces.ts'
import type { Team } from './team.ts'
import { joinUrl } from './team-asks.ts'

// The desk's side of `tade/1` (design §8.4): what is done with the person's
// passkey, and the pages that do it.
//
// - **The owner's passkey** is made once, with the setup secret the server
//   wrote in its home (`setup-url`, wizard step 1, §10.1–10.2), and kept with
//   the owner (`users/<id>/passkeys.jsonl`). **Another is made the same way
//   at a new name** with an owner link (`owner-link.ts`, `tade server
//   owner-link`), because a passkey is held to its name; the old are kept.
// - **A browser logs in with it, and a login lasts `passkey_hours`** (the two
//   doors, decided 16 Dec, as the away view's remote door): the page makes its
//   own device key (WebCrypto, never sent), proves the passkey, and is enrolled
//   as a device of kind `browser` with a session. It renews by signing, like any
//   other device, **only until its login is `passkey_hours` old**
//   (`loginUntil`, `LinkServerOptions.loginUntil`); then nothing signs it in
//   but the passkey again, which logs that same device in anew. A login is kept
//   in `logins.jsonl`, so a restart signs nobody out.
// - **Inside a login nothing asks for the passkey again.** Settings, Setup's
//   steps, people and devices are acts of the session; the server still checks
//   each (`may`, the role), and one that cannot be undone gets the page's
//   `confirm` sheet, never a second proof.
// - **A link code is approved with it** — the challenge is set for exactly that
//   act (`link <code> <fingerprint>`), and the code is claimed before the
//   passkey is looked at, so a wrong passkey, a replay and a race all find
//   nothing. Linking hands out a key that never runs out, so it is no act of
//   a login: it is a passkey's, every time.
// - **Challenges are kept by the ceremony that asked**, never by the user, so
//   two desks approving at once do not replace each other's (the pairing
//   spike's §2.3 #5).
// - **What somebody nobody linked asked is put to the owner here too**
//   (`/v1/proposals`), beside their DM on the platform: listed for whoever is
//   signed in (the surfaces list only the owner's), and answered as the press
//   there is — whichever comes first decides it, once.
// - **Every user has their own passkeys** (`users/<id>/passkeys.jsonl`), and a
//   passkey proves only its own user, and only while `team.user` says they use
//   the server — the owner alone in personal mode, nobody taken off. A device a
//   link code enrols is **the approving user's**, never the owner's by default.
// - **An invitation is taken up at `/join#i=…`** (design §7.1): the person makes
//   a passkey there, and only once it verifies is the invitation spent and the
//   user made (`Team.accept`), so a failed ceremony spends nothing and leaves
//   no user without a passkey. Its WebAuthn user handle is minted at the
//   ceremony, since the user's id is not until it is accepted, and kept with
//   the passkey (`handle`); a credential is found by its id, never its handle.
// - **What a person sees of themselves** (`/v1/me`): their role, linked
//   accounts, a link code to say back on a platform, and the links a verified
//   address suggested; **who uses the server** (`/v1/people`) for whoever may
//   manage it. Every change is an act of the signed-in session.

const OWNER = 'u_1'

/** The pages and scripts of the desk, served from beside this file. */
const DESK_DIR = join(dirname(fileURLToPath(import.meta.url)), 'desk')

const require = createRequire(import.meta.url)

/** The desk's modules beside `desk.js`: the Inbox, Projects and a project's screen, History, Settings, the guided Setup, Shared, and a sign-in to a subscription Setup and You share. */
const DESK_MODULES = new Set([
  // The server's own screens inside Away at this server's `/` (`away-screens.js`),
  // and the sign-in that opens it (`sign-in.js`).
  'away-screens.js',
  'sign-in.js',
  'for-you.js',
  'for-you-view.js',
  'intake.js',
  'intake-view.js',
  'grants.js',
  'grants-view.js',
  'nodes.js',
  'nodes-view.js',
  'records.js',
  'records-view.js',
  'people.js',
  'people-view.js',
  'rail.js',
  'rail-view.js',
  'settings.js',
  'settings-view.js',
  'updates.js',
  'updates-view.js',
  'shown-view.js',
  'setup-flow.js',
  'setup-project.js',
  'shares.js',
  'shares-view.js',
  'setup-view.js',
  'sign-in-view.js',
  // An account's link button (`/link#t=…`), read only on that page.
  'link-account.js',
])

/**
 * Core's own Settings search, served to the desk's browser at
 * `/desk/core/<name>.js` (`settings-view.js`), so a search on the desk finds
 * what one in the window finds: the module and what it imports, by name from
 * this list alone. Each has no `node:` import (`pure.ts`).
 */
export const CORE_MODULES = new Set(['settings-search', 'settings-shown', 'settings-numbers'])

/**
 * The away view's own work view (`assets/next/agent-work.js`) and every module
 * it imports, by their path under `@tade/web`'s `assets/`: an agent on a
 * laptop on the machine rail is drawn by **the very view this machine's Desk
 * draws one with** (`rail-view.js`), fed by `read` over `tade/1`, never a
 * second drawing, and what it reads when first opened (`agent-head.js`). Served at `/desk/away/<path>` by name from this list alone,
 * so their imports of each other resolve as they do on the away view, and a
 * path a browser chose never reaches a file. `desk-away.test.ts` holds the
 * list to the view's whole import closure.
 */
export const AWAY_MODULES = new Set([
  'call-words.js',
  'conversation.js',
  'dom.js',
  'figures.js',
  'glyphs.js',
  'icons.js',
  'markdown.js',
  'store.js',
  'talk-words.js',
  'tool-said.js',
  'trouble.js',
  'next/agent-feed.js',
  'next/agent-find.js',
  'next/agent-head.js',
  'next/agent-head-later.js',
  'next/gate-look.js',
  'next/agent-held.js',
  'next/agent-items.js',
  'next/agent-row.js',
  'next/agent-work.js',
  // What paints a file's words (`file-view.js`).
  'next/code-colour.js',
  // A document as it is laid out, for the desk's own Shared (`shares-view.js`) and `file-view.js`.
  'next/doc-page.js',
  // A page saved with a message, read on its press (`talk-row.js`).
  'next/file-view.js',
  'next/folds.js',
  'next/inbox.js',
  // Copy link, read on its press (`make.js`'s `linkButton`).
  'next/link-copy.js',
  'next/make.js',
  'next/outbox.js',
  'next/picture-open.js',
  'next/picture-view.js',
  'next/place.js',
  'next/plain.js',
  'next/talk-items.js',
  'next/talk-row.js',
  // When a line was said and how long it took (`talk-row.js`, `agent-row.js`).
  'next/times.js',
  'next/vlist.js',
  'next/words.js',
])

/**
 * The away view's stylesheets the work view's rows are drawn with, by name,
 * served at `/desk/away/next/<name>`: its tokens and components (`desk.css`),
 * a pane's steps (`pane.css`), the conversation's rows (`talk.css`) and an
 * agent's work (`agent.css`, and `agent-head.css`, which the away view links
 * only once an agent is opened and the desk links with the rest).
 * Each is served wrapped in `@scope (.place-work)`, with its `@font-face`s,
 * `:root` tokens and page resets left out — the desk has its own — so they
 * draw the work view alone and never restyle the desk (`desk.html`).
 */
export const AWAY_STYLES = new Set([
  'desk.css',
  'pane.css',
  'talk.css',
  'agent.css',
  'agent-head.css',
  'picture-view.css',
  'file-view.css',
])

/** Where the away view's own files are, under `@tade/web`. */
const awayAssets = () => join(dirname(require.resolve('@tade/web')), 'assets')

/**
 * The fonts `desk.html` names — Ledger's, which are the away view's own files
 * byte for byte — and the only files under `/desk/fonts/`.
 */
const DESK_FONTS = new Set([
  'schibsted-grotesk-latin-wght-normal.woff2',
  'schibsted-grotesk-latin-ext-wght-normal.woff2',
  'ibm-plex-mono-latin-400-normal.woff2',
])

/**
 * One line of what is kept of a user's passkeys. `rpId` is the name a passkey
 * is held to, kept since a server's address could move: a line written before
 * says none, until a `used` line at a name says it.
 */
type PasskeyLine =
  | {
      kind: 'made'
      credential: Credential
      at: string
      rpId?: string
      /** What its WebAuthn user handle was made from, where not the user's id: an invited person's. */
      handle?: string
    }
  | { kind: 'used'; id: string; counter: number; rpId?: string }

/** A passkey as the desk holds it: the name it is held to, null where no line says. */
export type KeptPasskey = Credential & { rpId: string | null; handle?: string }

/** A passkey the desk holds, and whose it is. */
type Held = KeptPasskey & { user: string }

export const passkeysPath = (home: string, user: string) =>
  join(userDir(home, user), 'passkeys.jsonl')
export const setupPath = (home: string) => join(home, 'setup-url')
/** When each browser last logged in with a passkey: one line a login, the newest a device's. */
export const loginsPath = (home: string) => join(home, 'logins.jsonl')

/** One line of `logins.jsonl`: a browser device logged in with its user's passkey, at `at`. */
interface LoginLine {
  device: string
  at: string
}

/** How long a passkey login lasts where the server says nothing: `surfaces.web.passkey_hours`' default. */
const LOGIN_MS = 12 * 3_600_000

export interface DeskOptions {
  home: string
  origin: string
  link: () => LinkServer
  clock?: () => number
  /**
   * Whether a Tade serves Away at this server's `/` now (`Server.holdAway`):
   * its sign-in is then served at `/pair`, Away's one way in. Absent is no.
   */
  away?: () => boolean
  /**
   * How long a browser's passkey login lasts, read at every session:
   * `surfaces.web.passkey_hours` of the server's config, never under its floor
   * (`passkeyHoursOf`). Twelve hours where not given.
   */
  passkeyMs?: () => number
  /**
   * The wizard's steps 2–7 (`setup.ts`): what it is handed beyond the desk's
   * own — the forge that makes a GitHub App, this machine's node's home and
   * what signs in from a box there, where a tunnel delivers to, the server's
   * mode and its journal. No wizard where none is given.
   */
  setup?: Pick<
    SetupOptions,
    | 'nodeHome'
    | 'forge'
    | 'fetch'
    | 'mode'
    | 'append'
    | 'signIns'
    | 'serves'
    | 'orchestrator'
    | 'offered'
    | 'slackPressed'
    | 'link'
    | 'slackApi'
    | 'openrouterUrl'
    | 'environments'
    | 'projects'
    | 'setupAgent'
    | 'projectOpener'
    | 'nodes'
  >
  /** The proposals waiting on the owner, and their answer from here (`Surfaces.waiting`, `answer`). */
  /**
   * A user's own Tade's Settings (`settings.ts`), where it is running: the
   * window's rows and its one write. Read off the file, and written nowhere,
   * where it is not.
   */
  settings?: (user: string) => HeldSettings | null
  /** Settings › Updates (`desk-updates.ts`): the server updating and restarting itself. None, and it does not. */
  updates?: SelfUpdate
  /**
   * The journal's `config_changed` lines that are `user`'s, oldest first: what
   * a row's history (`/v1/settings?history=<path>`, `deskHistory`) is folded
   * from. None, and every row has none.
   */
  settingLines?: (user: string) => Promise<readonly SettingLine[]>
  /**
   * One person's rail (`hub.ts`'s `hub` source): this server, then their own
   * linked local Tades. Only this server's tile where none is given.
   */
  places?: (user: string) => PlaceSource | null
  /**
   * Intake (`desk-intake.ts`): the Tade holding it now, whose acts the socket's
   * `intake-*` go through too, and whose Tade that is. None, and the desk has no
   * Intake.
   */
  intake?: {
    held(): IntakeHolder | null
    owner(): string
    /** An answer written down as whoever pressed it (`intake_answered`). */
    answered?(one: IntakeAnswered): Promise<void>
  }
  /** Every `grant_changed` line, for Grants' who-and-when. None, and no row says when. */
  grantLines?: () => Promise<readonly TadeEvent[]>
  /**
   * Records (`desk-records.ts`): the audit a page at a time, the chain walked
   * again, the newest sweep, and export and erasure as whoever pressed. None,
   * and Records reads nothing.
   */
  records?: {
    page(ask: {
      before?: number
      user?: string
      kind?: AuditKind
      limit: number
    }): Promise<{ lines: Audited[]; older: number | null }>
    verify(): Promise<{ segments: number; wrong: { segment: number; why: string }[] }>
    swept(): Promise<{ at: string; detail: Record<string, unknown> } | null>
    exportUser(by: string, user: string): Promise<RecordsExport>
    erase(by: string, user: string): Promise<Record<string, unknown>>
  }
  /**
   * The projects the owner's Tade has now, for Grants (`desk-grants.ts`), beside
   * any a grant still names. None where not given: only those a grant names.
   */
  projects?: () => readonly string[]
  proposals?: {
    waiting(user: string): Waiting[]
    answer(user: string, id: string, yes: boolean): Promise<string | null>
  }
  /**
   * Who uses the server and what each may do (`team.ts`): whose a passkey is
   * allowed to prove, and the people pages. None, and the desk is the owner's
   * alone, as a personal server's is.
   */
  team?: Pick<
    Team,
    | 'mode'
    | 'user'
    | 'may'
    | 'invite'
    | 'withdraw'
    | 'invited'
    | 'accept'
    | 'setRole'
    | 'disable'
    | 'enable'
    | 'unlink'
    | 'linkCode'
    | 'offers'
    | 'confirm'
    | 'grant'
    | 'openProject'
    | 'channel'
  >
  /** Everybody `people.yaml` keeps, invitations too, for the people page. */
  people?: () => People
  /**
   * Each user's own Tade on the server (`ServerTades`): whether it is open, and
   * starting it again. None, and People says nobody's is running.
   */
  tades?: HeldTades
  /**
   * The journal's `task_done` lines, newest first, at most `limit` of them: what
   * the history (`/v1/history`, `desk-tasks.ts`) is folded from. None where not given.
   */
  finished?: (limit: number) => Promise<readonly DoneLine[]>
  /** Whether `user` may see `project` now (`mayRead`): the history lists no other. Every project where not given. */
  sees?: (user: string, project: string) => boolean
  /**
   * What one person finds in past conversations (`Server.findSaid`): their own
   * with their orchestrator and every task's they may read, newest first; null
   * where search is off. None, and the desk's search says it is off.
   */
  findSaid?: (
    user: string,
    asked: { words: readonly string[]; limit: number },
  ) => Promise<SaidHit[] | null>
  /** The nodes lost now and where each one's boxes went (`Nodes.lost`): the Inbox's *Node lost*. None, and none is lost. */
  lost?: () => readonly LostNode[]
  /**
   * Boxes & nodes (`desk-nodes.ts`): the fleet now (`Nodes.fleetNow`), and a
   * node drained or taken back into use as whoever pressed (`Nodes.drain`).
   * None, and the server holds no nodes.
   */
  fleet?: {
    now(): Promise<readonly FleetNode[]>
    drain(node: string, draining: boolean, by: string): Promise<void>
  }
  /** A project's environment now (`Environments.stateOf`), for Boxes & nodes. None, and none is kept. */
  environment?: (project: string) => Promise<EnvironmentState>
  /** A project's failed environment built again now, as `by` (`Environments.again`), Boxes & nodes' Build again. None, and none is kept. */
  rebuild?: (project: string, by: string) => Promise<void>
  /**
   * Signing in to a service just in time (`connect.ts`): the link page's button read, the
   * person sent to the provider, and the provider's return. None, and the page says the
   * server signs nobody in that way.
   */
  connect?: Pick<Connect, 'about' | 'begin' | 'confirm' | 'back' | 'offered' | 'button'>
  /** Told when a user's sign-in to a tool server is finished (`mcp-oauth.ts`): carries on what waited. */
  mcpFinished?: (user: string, server: string) => void
  /** Told of what happened, for the journal. */
  noted?: (what: {
    type: 'web_paired' | 'web_denied' | 'web_proved'
    detail: Record<string, unknown>
  }) => void
}

export class Desk {
  private readonly opts: DeskOptions
  private readonly clock: () => number
  private readonly challenges = new Challenges()
  /** Every user's passkeys, each with whose it is. */
  private credentials: Held[] = []
  /** The WebAuthn handle each join ceremony made its passkey with, until it is answered. */
  private readonly handles = new Map<string, string>()
  /** Invitations being taken up now, by their secret's digest: one ceremony at a time each. */
  private readonly joining = new Set<string>()
  private setupSecret: string | null = null
  private readonly ownerLinks = new OwnerLinks()
  private readonly setup: Setup | null
  /** When each browser device last logged in with a passkey (`logins.jsonl`). */
  private readonly logins = new Map<string, number>()
  /** Who was asked to link an account, by whom (`desk-people.ts`). */
  private readonly linkAsks = new LinkAsks()

  private constructor(opts: DeskOptions) {
    this.opts = opts
    this.clock = opts.clock ?? Date.now
    this.setup =
      opts.setup === undefined
        ? null
        : new Setup({
            ...opts.setup,
            home: opts.home,
            origin: () => this.opts.origin,
            clock: this.clock,
            signedIn: (req) => this.signedIn(req),
            // A passkey held to another name is no way in here (`tade server owner-link`);
            // one whose name no line says counts, as it did before names were kept.
            passkey: () =>
              this.ownerKeys().some((one) => (one.rpId ?? this.rpId()) === this.rpId()),
            passkeysAt: () => [
              ...new Set(this.ownerKeys().flatMap((one) => (one.rpId === null ? [] : [one.rpId]))),
            ],
            // What a signed-in user may do on the wizard (`setup.ts` reads it where it can).
            ...{ roleOf: (user: string): Role | null => this.roleOf(user) },
          })
  }

  /** Read the owner's passkeys; where there are none, write the one-time setup link. */
  static async open(opts: DeskOptions): Promise<Desk> {
    const desk = new Desk(opts)
    const users = await readdir(usersDir(opts.home)).catch((cause: NodeJS.ErrnoException) => {
      if (cause.code === 'ENOENT') return [] as string[]
      throw cause
    })
    for (const user of users.filter((one) => USER_ID.test(one)))
      for (const one of await readPasskeys(opts.home, user)) desk.credentials.push({ ...one, user })
    for (const [device, at] of await readLogins(opts.home)) desk.logins.set(device, at)
    if (desk.ownerKeys().length === 0) {
      desk.setupSecret = randomBytes(20).toString('base64url')
      await writeFile(setupPath(opts.home), `${opts.origin}/setup#k=${desk.setupSecret}\n`, {
        mode: 0o600,
      })
    }
    return desk
  }

  /**
   * A one-time link that makes the owner another passkey at this server's
   * current name, for `OWNER_LINK_MS`: asked for over the server's own socket
   * (`tade server owner-link`), never over the network.
   */
  ownerLink(): { url: string; until: string } {
    const { secret, until } = this.ownerLinks.mint(this.clock())
    return { url: `${this.opts.origin}/setup#k=${secret}`, until: new Date(until).toISOString() }
  }

  /** The owner's passkeys. */
  private ownerKeys(): Held[] {
    return this.credentials.filter((one) => one.user === OWNER)
  }

  /** Whether a user may do an act: the owner everything where there is no team. */
  private mayAct(user: string, act: Parameters<Team['may']>[1]): boolean {
    return this.opts.team ? this.opts.team.may(user, act) : user === OWNER
  }

  /** Whether somebody uses the server now: the owner alone where there is no team. */
  private active(user: string): boolean {
    return this.opts.team ? this.opts.team.user(user) !== null : user === OWNER
  }

  /** What somebody using the server now may do, by role; null for anybody else. */
  private roleOf(user: string): Role | null {
    if (!this.opts.team) return user === OWNER ? 'owner' : null
    return this.opts.team.user(user)?.role ?? null
  }

  /** Whether the owner has made a passkey yet; until then, where the link to make one is. */
  get waitingForOwner(): string | null {
    return this.setupSecret === null ? null : setupPath(this.opts.home)
  }

  private rpId(): string {
    return new URL(this.opts.origin).hostname
  }

  /** Where the desk is served: the origin a passkey's answer is held to. */
  get origin(): string {
    return this.opts.origin
  }

  /**
   * Until when a device may hold a session (`LinkServerOptions.loginUntil`):
   * a browser's, its last passkey login plus `passkey_hours` — the epoch for
   * one that never logged in, so it is signed in nowhere; any other device's
   * key alone decides (null), as local Tade's and a node's do.
   */
  loginUntil(device: Pick<Device, 'id' | 'kind'>): number | null {
    if (device.kind !== 'browser') return null
    const at = this.logins.get(device.id)
    return at === undefined ? 0 : at + (this.opts.passkeyMs?.() ?? LOGIN_MS)
  }

  /** A browser device logged in with its user's passkey now: kept before its session is minted. */
  private async loggedIn(device: string): Promise<void> {
    const at = this.clock()
    await appendFile(
      loginsPath(this.opts.home),
      `${JSON.stringify({ device, at: new Date(at).toISOString() } satisfies LoginLine)}\n`,
      { mode: 0o600 },
    )
    this.logins.set(device, at)
  }

  /** A ceremony that makes a passkey, for the user whose WebAuthn handle is made from `handle`. */
  private askCreate(
    handle: string,
    names: { name: string; displayName: string },
    act?: string,
  ): { ceremony: string; options: Record<string, unknown> } {
    const id = randomBytes(12).toString('base64url')
    const set = this.challenges.set(id, 'create', this.opts.origin, this.rpId(), this.clock(), act)
    return {
      ceremony: id,
      options: {
        challenge: set.challenge,
        rp: { id: set.rpId, name: 'Tade Server' },
        user: { id: userIdOf(handle), ...names },
        pubKeyCredParams: ALGORITHMS.map((alg) => ({ type: 'public-key', alg })),
        timeout: 120_000,
        attestation: 'none',
        authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
      },
    }
  }

  /** A ceremony that uses one of these passkeys, for exactly `act`. */
  private askGet(
    act: string,
    keys: readonly Held[],
  ): { ceremony: string; options: Record<string, unknown> } {
    const id = randomBytes(12).toString('base64url')
    const set = this.challenges.set(id, 'get', this.opts.origin, this.rpId(), this.clock(), act)
    return {
      ceremony: id,
      options: {
        challenge: set.challenge,
        rpId: set.rpId,
        allowCredentials: keys.map((one) => ({ type: 'public-key', id: one.id })),
        userVerification: 'required',
        timeout: 120_000,
      },
    }
  }

  /**
   * A passkey assertion for exactly this act, by somebody using the server
   * now — by `user` where said — or why not. Its challenge is taken once.
   */
  private async check(
    ceremony: unknown,
    assertion: unknown,
    act: string | null,
    user?: string,
  ): Promise<{ user: string } | { why: string }> {
    if (typeof ceremony !== 'string') return { why: 'no ceremony' }
    const set = this.challenges.take(ceremony, this.clock())
    if (set === null || set.ceremony !== 'get') return { why: 'no challenge for this' }
    if ((set.act ?? null) !== act) return { why: 'a challenge set for something else' }
    const id = (assertion as { id?: unknown } | null)?.id
    const credential = this.credentials.find((one) => one.id === id)
    if (!credential) return { why: 'a passkey this server does not know' }
    if (user !== undefined && credential.user !== user)
      return { why: 'a passkey of somebody else’s' }
    if (!this.active(credential.user))
      return { why: 'a passkey of somebody who does not use this server now' }
    const proved = verifyProved(assertion, {
      challenge: set.challenge,
      origin: set.origin,
      rpId: set.rpId,
      credential,
      device: credential.handle ?? credential.user,
    })
    if (!proved.ok) return { why: proved.why }
    credential.counter = proved.counter
    credential.rpId = set.rpId
    await appendFile(
      passkeysPath(this.opts.home, credential.user),
      `${JSON.stringify({ kind: 'used', id: credential.id, counter: proved.counter, rpId: set.rpId } satisfies PasskeyLine)}\n`,
      { mode: 0o600 },
    )
    return { user: credential.user }
  }

  /** The routes the desk serves beside the protocol's own. True where it answered. */
  async route(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    const path = url.pathname
    const method = req.method ?? 'GET'
    if (this.setup !== null && path.startsWith('/v1/setup')) return this.setup.route(req, res, url)
    if (method === 'GET') {
      // Where an authorization server sends a browser back from a sign-in
      // (`mcp-oauth.ts`): no desk session travels on a redirect, so the state
      // says whose sign-in it is, and the route answers it as such.
      if (path.startsWith(`${MCP_CALLBACK}/`)) {
        return routeMcpCallback(req, res, url, {
          home: this.opts.home,
          ...(this.opts.mcpFinished ? { finished: this.opts.mcpFinished } : {}),
        })
      }
      // A link button's page asks what it is about (`connect.ts`): nothing secret, nothing spent.
      if (path === '/v1/link') return this.linkAbout(res, url.searchParams.get('t'))
      // Where a service sends the browser back from signing in just in time.
      const back = /^\/link\/([a-z][a-z0-9-]{0,39})\/back$/.exec(path)
      if (back) return this.linkBack(res, back[1] as string, url)
      if (path === '/v1/devices') return this.devices(req, res)
      if (path === '/v1/settings' && url.searchParams.has('history'))
        return this.settingHistory(req, res, url.searchParams.get('history') ?? '')
      if (path === '/v1/settings')
        return this.settingsRead(req, res, url.searchParams.get('models') === '1')
      if (path === '/v1/me') return this.me(req, res)
      if (path === '/v1/updates') return this.updatesAsked(req, res, null)
      if (path === '/v1/places') return this.placesRead(req, res)
      if (path === '/v1/people') return this.peopleRead(req, res)
      if (path === '/v1/intake') return this.intakeAsked(req, res, path)
      if (path === '/v1/grants' || path === '/v1/grants/could')
        return this.grantsAsked(req, res, path, url)
      if (path === '/v1/history') return this.history(req, res, url)
      if (path === '/v1/said') return this.saidFound(req, res, url)
      if (path === '/v1/nodes/lost') return this.lostNodes(req, res)
      if (path === '/v1/nodes') return this.nodesAsked(req, res, path)
      if (path === '/v1/records' || path === '/v1/records/chain')
        return this.recordsAsked(req, res, path, url)
      // An address (roam P1: `/t`, `/d`, `/i`, `/f`), led to the desk's own place for it.
      const led = deskOfAddress(path, url.searchParams.get('m'))
      if (led !== null) {
        res.writeHead(302, {
          location: led,
          'cache-control': 'no-store',
          'referrer-policy': 'no-referrer',
        })
        res.end()
        return true
      }
      return path === '/v1/proposals' ? this.waiting(req, res) : this.page(path, res)
    }
    if (method !== 'POST') return false
    const link = this.opts.link()

    if (path === '/v1/link/begin' || path === '/v1/link/confirm') {
      const user = this.signedIn(req)
      if (user === null) return deny(res, 401, 'not signed in')
      const connect = this.opts.connect
      if (!connect) return deny(res, 409, 'this server signs nobody in to a service that way')
      const body = await bodyOf(req)
      try {
        if (path === '/v1/link/begin') send(res, 200, { go: await connect.begin(body?.t, user) })
        else send(res, 201, { linked: await connect.confirm(body?.t, user) })
      } catch (cause) {
        return deny(res, 409, cause instanceof Error ? cause.message : String(cause))
      }
      return true
    }

    if (path === '/v1/proposals/answer') {
      const user = this.signedIn(req)
      if (user === null) return deny(res, 401, 'not signed in')
      const body = await bodyOf(req)
      if (typeof body?.id !== 'string' || typeof body.yes !== 'boolean')
        return deny(res, 400, 'an answer names a proposal by its id, and says yes or no')
      const why = this.opts.proposals
        ? await this.opts.proposals.answer(user, body.id, body.yes)
        : 'this server takes nobody else’s requests'
      if (why !== null) return deny(res, 409, why)
      send(res, 200, { answered: body.id })
      return true
    }

    if (path === '/v1/owner/passkey/options') {
      const given = (await bodyOf(req))?.setup
      if (!this.setupOk(given) && !this.ownerLinks.holds(given, this.clock()))
        return deny(res, 403, 'not the setup link')
      send(res, 200, this.askCreate(OWNER, { name: 'owner', displayName: 'Tade Server owner' }))
      return true
    }
    if (path === '/v1/owner/passkey') {
      const body = await bodyOf(req)
      // The setup link holds until a passkey is made; an owner link is spent
      // here, on the claim, whatever comes of the passkey it carries.
      const setup = this.setupOk(body?.setup)
      if (!setup && !this.ownerLinks.take(body?.setup, this.clock()))
        return deny(res, 403, 'not the setup link')
      const set =
        typeof body?.ceremony === 'string'
          ? this.challenges.take(body.ceremony, this.clock())
          : null
      if (set === null || set.ceremony !== 'create') return deny(res, 409, 'no challenge for this')
      const made = verifyMade(body?.credential, {
        challenge: set.challenge,
        origin: set.origin,
        rpId: set.rpId,
      })
      if (!made.ok) return deny(res, 403, made.why)
      await mkdir(dirname(passkeysPath(this.opts.home, OWNER)), { recursive: true, mode: 0o700 })
      await appendFile(
        passkeysPath(this.opts.home, OWNER),
        `${JSON.stringify({ kind: 'made', credential: made.credential, at: new Date(this.clock()).toISOString(), rpId: set.rpId } satisfies PasskeyLine)}\n`,
        { mode: 0o600 },
      )
      this.credentials.push({ ...made.credential, rpId: set.rpId, user: OWNER })
      // The setup link is good once: gone from memory and from the home.
      if (setup) {
        this.setupSecret = null
        await rm(setupPath(this.opts.home), { force: true })
      }
      this.opts.noted?.({
        type: 'web_proved',
        detail: {
          what: setup
            ? 'the owner made a passkey'
            : `the owner made another passkey, at ${this.rpId()}, with an owner link`,
        },
      })
      // The browser that made it is signed in with it there and then, as one
      // that proved it would be: making the owner's passkey is the stronger
      // act, so a second press straight after it asks nothing new. A device
      // key that is not one is no refusal — the passkey is made, and the page
      // signs in the usual way.
      const ask = LinkAsk.safeParse({ key: body?.key, label: body?.label, kind: 'browser' })
      if (!ask.success) {
        send(res, 201, { ok: true })
        return true
      }
      const device = await link.enrol(OWNER, ask.data)
      await this.loggedIn(device.id)
      send(res, 201, {
        ok: true,
        device: device.id,
        user: device.user,
        ...link.sessionFor(device.id),
      })
      return true
    }

    if (path === '/v1/desk/passkey/options') {
      // Every passkey of everybody using the server now: whichever is pressed says whose.
      const keys = this.credentials.filter((one) => this.active(one.user))
      if (keys.length === 0) return deny(res, 409, 'the owner has no passkey yet')
      send(res, 200, this.askGet('desk', keys))
      return true
    }
    if (path === '/v1/desk/passkey') {
      const body = await bodyOf(req)
      const ask = LinkAsk.safeParse({ key: body?.key, label: body?.label, kind: 'browser' })
      if (!ask.success) return deny(res, 400, 'malformed')
      const checked = await this.check(body?.ceremony, body?.assertion, 'desk')
      if ('why' in checked) {
        this.opts.noted?.({ type: 'web_denied', detail: { why: 'passkey', code: 'desk' } })
        return deny(res, 403, 'not signed in')
      }
      // The browser this page already is, logged in anew where it is still the
      // passkey's own user's and not revoked; any other is enrolled with its key.
      const again =
        typeof body?.device === 'string'
          ? link
              .devicesOf(checked.user)
              .find((one) => one.id === body.device && one.kind === 'browser' && !one.revoked)
          : undefined
      const device = again ?? (await link.enrol(checked.user, ask.data))
      await this.loggedIn(device.id)
      send(res, 201, { device: device.id, user: device.user, ...link.sessionFor(device.id) })
      return true
    }

    const code = /^\/v1\/devices\/link\/([B-Z]{4}-[B-Z]{4})\/(challenge|approve)$/.exec(path)
    if (code) {
      const [, userCode, step] = code as unknown as [string, string, string]
      if (step === 'challenge') {
        const pending = link.pendingCode(userCode)
        if (pending === null) return deny(res, 404, 'no such code')
        // Signed in, the approver's own passkeys; otherwise anybody's using the server now.
        const signedIn = this.signedIn(req)
        const keys = this.credentials.filter((one) =>
          signedIn === null ? this.active(one.user) : one.user === signedIn,
        )
        if (keys.length === 0) return deny(res, 409, 'you have no passkey here')
        send(res, 200, {
          ...this.askGet(`link ${userCode} ${pending.fingerprint}`, keys),
          ...pending,
        })
        return true
      }
      // Claimed before the passkey is looked at: one code, one attempt.
      const claimed = link.claim(userCode)
      const body = await bodyOf(req)
      if (claimed === null) return deny(res, 404, 'no such code')
      // The device is the approver's: whoever's passkey proved it.
      const checked = await this.check(
        body?.ceremony,
        body?.assertion,
        `link ${userCode} ${claimed.fingerprint}`,
      )
      const device = await claimed.finish(
        !('why' in checked),
        'why' in checked ? undefined : checked.user,
      )
      if (device === null) {
        this.opts.noted?.({ type: 'web_denied', detail: { why: 'passkey', code: 'link' } })
        return deny(res, 403, 'not approved')
      }
      send(res, 201, { device: device.id, label: device.label })
      return true
    }

    if (path === '/v1/settings') return this.settingsWrite(req, res)
    const updates = /^\/v1\/updates\/(check|update|restart)$/.exec(path)
    if (updates) return this.updatesAsked(req, res, updates[1] as string)
    if (path === '/v1/intake/act' || path === '/v1/intake/sources')
      return this.intakeAsked(req, res, path)
    if (path.startsWith('/v1/grants/')) return this.grantsAsked(req, res, path, url)
    if (path === '/v1/nodes/drain' || path === '/v1/nodes/build')
      return this.nodesAsked(req, res, path)
    if (path.startsWith('/v1/records/')) return this.recordsAsked(req, res, path, url)

    if (path.startsWith('/v1/join/')) return this.join(req, res, path)
    if (path.startsWith('/v1/me/')) return this.meWrite(req, res, path)
    if (path.startsWith('/v1/people/')) return this.peopleWrite(req, res, path)

    const revoke = /^\/v1\/devices\/([0-9a-f]{16})\/revoke$/.exec(path)
    if (revoke) {
      // One of the signed-in person's own devices: the page's confirm sheet is the one more press.
      const signedIn = this.signedIn(req)
      if (signedIn === null) return deny(res, 401, 'not signed in')
      const device = revoke[1] as string
      if (!link.devicesOf(signedIn).some((one) => one.id === device && !one.revoked))
        return deny(res, 404, 'no such device')
      await bodyOf(req)
      await link.revoke(device)
      send(res, 200, { revoked: device })
      return true
    }
    return false
  }

  /** What a link button is about, for its page; 404 for one that ran out, was used or never was. */
  private async linkAbout(res: ServerResponse, secret: string | null): Promise<true> {
    const about = (await this.opts.connect?.about(secret)) ?? null
    if (about === null) return deny(res, 404, 'this button has run out or was used')
    send(res, 200, about)
    return true
  }

  /**
   * A service sent the browser back from a sign-in: finished, and the browser led to the link
   * page to say how it went — `#done=` what was linked, `#t=` the button again where the service
   * would not confirm it (it links on the passkey then), `#failed=` why nothing was. No session
   * travels on a redirect: the state the service carries back says whose sign-in it was.
   */
  private async linkBack(res: ServerResponse, provider: string, url: URL): Promise<true> {
    const connect = this.opts.connect
    let to: string
    try {
      if (!connect) throw new Error('this server signs nobody in to a service that way')
      const came = await connect.back(provider, {
        code: url.searchParams.get('code'),
        state: url.searchParams.get('state'),
        error: url.searchParams.get('error'),
      })
      if ('again' in came) to = `${came.again}&why=${encodeURIComponent(came.why)}`
      else
        to = `/link#done=${encodeURIComponent(came.label)}${came.confirmed ? '' : '&unconfirmed=1'}${came.already ? '&already=1' : ''}`
    } catch (cause) {
      to = `/link#failed=${encodeURIComponent(cause instanceof Error ? cause.message : String(cause))}`
    }
    res.writeHead(302, {
      location: to,
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
    })
    res.end()
    return true
  }

  /**
   * The person's rail (`desk-places.ts`): this server, then each of their own
   * linked local Tades as it last reported itself. Theirs alone, by session.
   */
  private placesRead(req: IncomingMessage, res: ServerResponse): true {
    const user = this.signedIn(req)
    if (user === null) return deny(res, 401, 'not signed in')
    send(res, 200, deskPlaces(this.opts.places?.(user) ?? null))
    return true
  }

  /**
   * The user a desk request's session is, or null: its bearer, or — Away at
   * this server's `/` asking a server screen's route (`linked-door.ts`) — the
   * same tade/1 session in its cookie. A cookie is taken only where the
   * browser itself says the request is this origin's own (`Sec-Fetch-Site`),
   * and on a mutation only with this origin's exact `Origin`, so no other site
   * can spend it, as Away's own guard asks of its routes.
   */
  private signedIn(req: IncomingMessage): string | null {
    const header = req.headers.authorization ?? ''
    const token = /^Bearer ([A-Za-z0-9_-]{32,128})$/.exec(header)?.[1] ?? this.cookied(req)
    if (!token) return null
    const user = this.opts.link().sessionOf(token)?.device.user ?? null
    // A session outlives nobody's use of the server: one taken off is signed in nowhere.
    return user !== null && this.active(user) ? user : null
  }

  /** The session Away's cookie carries, where this origin's own page sent it; null otherwise. */
  private cookied(req: IncomingMessage): string | null {
    const token = linkedTokenIn(req.headers.cookie ?? null)
    if (token === null) return null
    if (req.headers['sec-fetch-site'] !== 'same-origin') return null
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.headers.origin
      const own = this.opts.link().originNow
      if (origin === undefined || origin !== own) return null
    }
    return token
  }

  private setupOk(given: unknown): boolean {
    const secret = this.setupSecret
    if (secret === null || typeof given !== 'string' || given.length !== secret.length) return false
    return timingSafeEqual(Buffer.from(given), Buffer.from(secret))
  }

  /** The desk's pages and scripts, and the devices a signed-in desk lists. */
  private async page(path: string, res: ServerResponse): Promise<boolean> {
    // Signing in to Away at this server's `/` (`sign-in.js`): where an Away page
    // with no session goes, so one login — the server's passkey — opens it.
    if (path === '/pair' && this.opts.away?.() === true) {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy':
          "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
      })
      res.end(SIGN_IN_PAGE)
      return true
    }
    // An away view this address served before: its worker removed, its pages led here.
    if (retired(path, res)) return true
    if (
      path === '/' ||
      path === '/link' ||
      path === '/setup' ||
      // Where GitHub sends the browser back once the App is made, and once it is installed.
      path === '/setup/github/made' ||
      path === '/setup/github/installed' ||
      // Where Slack sends the browser back after Allow (`slack-making.ts`): the desk finishes it.
      path === '/hooks/slack/oauth' ||
      // Where OpenRouter sends the browser back with the code its key is traded for.
      path === '/hooks/openrouter/oauth' ||
      path === '/devices' ||
      // Taking an invitation up, a person's own page, and who uses the server.
      path === '/join' ||
      path === '/you' ||
      path === '/people' ||
      // A task's own page, which opens its agent's conversation (`desk-tasks.ts`).
      taskOfDeskPath(path) !== null
    ) {
      const html = await readFile(join(DESK_DIR, 'desk.html'), 'utf8')
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy':
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data: blob:; media-src blob:; frame-ancestors 'none'; base-uri 'none'",
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
      })
      res.end(html)
      return true
    }
    const served = await deskScript(path)
    if (served !== null) {
      script(res, served)
      return true
    }
    const style =
      path === DESK_TOKENS
        ? await deskTokensStyle()
        : path === AWAY_SCREENS_STYLE
          ? await awayScreensStyle()
          : await deskStyle(path)
    if (style !== null) {
      res.writeHead(200, {
        'content-type': 'text/css; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      })
      res.end(style)
      return true
    }
    const font = path.startsWith('/desk/fonts/') ? path.slice('/desk/fonts/'.length) : null
    if (font !== null && DESK_FONTS.has(font)) {
      // The Desk's own type, from the away view's files: by name, never a path a browser chose.
      // Read before answering, so a file that is gone is the server's 500 rather than an empty 200.
      const fonts = join(dirname(require.resolve('@tade/web')), 'assets', 'next', 'fonts')
      const bytes = await readFile(join(fonts, font))
      res.writeHead(200, {
        'content-type': 'font/woff2',
        'cache-control': 'public, max-age=86400',
        'x-content-type-options': 'nosniff',
      })
      res.end(bytes)
      return true
    }
    return false
  }

  /**
   * Settings › Updates (`desk-updates.ts`): read with `act` null, else one of
   * its presses. Whoever may change the server's settings, signed in.
   */
  private async updatesAsked(
    req: IncomingMessage,
    res: ServerResponse,
    act: string | null,
  ): Promise<true> {
    const user = this.signedIn(req)
    if (user === null) return deny(res, 401, 'not signed in')
    const ctx = {
      user,
      mayManage: this.mayAct(user, 'settings'),
      updates: this.opts.updates ?? null,
    }
    const answered =
      act === null ? await updatesRead(ctx) : await updatesWrite(ctx, act, await bodyOf(req))
    send(res, answered.status, answered.body)
    return true
  }

  /** A signed-in desk's server settings, grouped as the window's page groups them. */
  private async settingsRead(
    req: IncomingMessage,
    res: ServerResponse,
    models: boolean,
  ): Promise<true> {
    const user = this.signedIn(req)
    if (user === null) return deny(res, 401, 'not signed in')
    const here = await settingsHere(this.opts.home, this.opts.settings?.(user) ?? null, models)
    send(res, 200, {
      held: here.held !== null,
      groups: deskGroups(here.groups),
      pages: deskPages(here.groups),
      problem: here.problem ?? (here.held === null ? NOT_HELD : null),
    } satisfies DeskSettings)
    return true
  }

  /**
   * What was done to one row, newest first: who, when and on whose words, out
   * of the journal. For whoever may change the server's settings, because a
   * line carries the words of the person who asked for it. A path that is no
   * row of the page is refused, as a write to one is.
   */
  private async settingHistory(req: IncomingMessage, res: ServerResponse, path: string) {
    const user = this.signedIn(req)
    if (user === null) return deny(res, 401, 'not signed in')
    if (!this.mayAct(user, 'settings'))
      return deny(res, 403, 'a setting’s history is for whoever may change the server’s settings')
    const here = await settingsHere(this.opts.home, this.opts.settings?.(user) ?? null)
    const groups = here.groups.filter((group) => deskGroups([group]).length > 0)
    if (rowAt(groups, path) === null)
      return deny(res, 404, `${path || 'that'} is no setting this server's page has`)
    const lines = (await this.opts.settingLines?.(user)) ?? []
    send(res, 200, deskHistory(groups, path, lines))
    return true
  }

  /**
   * A setting changed from the desk: the held Tade's one write, by whoever may
   * change the server's settings. A path that is no row of its page is refused.
   */
  private async settingsWrite(req: IncomingMessage, res: ServerResponse): Promise<true> {
    const user = this.signedIn(req)
    if (user === null) return deny(res, 401, 'not signed in')
    const role = this.roleOf(user)
    if (role === null || !this.mayAct(user, 'settings'))
      return deny(res, 403, `a ${role ?? 'person'} may not change the server’s settings`)
    const body = await bodyOf(req)
    if (typeof body?.path !== 'string' || typeof body.value !== 'string')
      return deny(res, 400, 'a setting is changed by its path and the value it is to have')
    const held = this.opts.settings?.(user) ?? null
    if (held === null) return deny(res, 409, NOT_HELD)
    if (rowAt(held.rows(), body.path) === null)
      return deny(res, 404, `${body.path} is no setting this server's page has`)
    try {
      const told = await held.write(body.path, body.value, 'desk')
      send(res, 200, { path: body.path, told })
    } catch (cause) {
      deny(res, 422, cause instanceof Error ? cause.message : String(cause))
    }
    return true
  }

  /**
   * Intake's routes (`desk-intake.ts`): read by whoever may manage the server,
   * acted on through the Tade holding it, and a source's grant changed through
   * the owner's Tade's one write by whoever may change the server's settings.
   */
  private async intakeAsked(req: IncomingMessage, res: ServerResponse, path: string) {
    const user = this.signedIn(req)
    if (user === null) return deny(res, 401, 'not signed in')
    const intake = this.opts.intake
    if (!intake) return deny(res, 404, 'this server takes in nothing from outside')
    const owner = intake.owner()
    const people = this.opts.people?.() ?? { users: [] }
    const held = this.opts.settings?.(owner) ?? null
    const ctx: IntakeRouteContext = {
      user,
      may: (act) => this.mayAct(user, act),
      role: this.roleOf(user),
      people,
      mode: this.opts.team?.mode ?? 'personal',
      owner,
      owned: { id: owner, name: people.users.find((one) => one.id === owner)?.name ?? null },
      holder: intake.held(),
      groups: async () => (await settingsHere(this.opts.home, held)).groups,
      write: held ? (at, value) => held.write(at, value, 'desk') : null,
      answered: intake.answered ?? null,
    }
    const answered: Answered =
      path === '/v1/intake'
        ? await intakeRead(ctx)
        : path === '/v1/intake/act'
          ? await intakeAct(ctx, await bodyOf(req))
          : await intakeSourceWrite(ctx, await bodyOf(req))
    send(res, answered.status, answered.body)
    return true
  }

  /**
   * Grants' routes (`desk-grants.ts`): who may work where, and Could … start
   * here?, read by whoever may manage the server; a change is theirs, through
   * the team, which refuses in its own words what their role may not do.
   */
  private async grantsAsked(req: IncomingMessage, res: ServerResponse, path: string, url: URL) {
    const user = this.signedIn(req)
    if (user === null) return deny(res, 401, 'not signed in')
    const people = this.opts.people?.() ?? { users: [] }
    const ctx: GrantsRouteContext = {
      user,
      may: (act) => this.mayAct(user, act),
      role: this.roleOf(user),
      people,
      mode: this.opts.team?.mode ?? 'personal',
      owner: people.users.find((one) => one.role === 'owner')?.id ?? OWNER,
      projects: () => this.opts.projects?.() ?? [],
      team: this.opts.team ?? null,
      // Read only for the grants themselves, where each row says since when and by whom.
      ...(path === '/v1/grants' && this.opts.grantLines
        ? { lines: await this.opts.grantLines() }
        : {}),
    }
    const answered: Answered =
      path === '/v1/grants'
        ? grantsRead(ctx)
        : path === '/v1/grants/could'
          ? couldRead(ctx, url.searchParams)
          : req.method === 'POST'
            ? await grantsWrite(ctx, path.slice('/v1/grants/'.length), await bodyOf(req))
            : { status: 404, body: { why: 'no such route' } }
    send(res, answered.status, answered.body)
    return true
  }

  /**
   * Boxes & nodes' routes (`desk-nodes.ts`): the fleet and each project's
   * environment, read by whoever may start work here — their own boxes, or
   * everybody's for whoever manages the server — and Drain and Build again, theirs alone.
   */
  private async nodesAsked(req: IncomingMessage, res: ServerResponse, path: string) {
    const user = this.signedIn(req)
    if (user === null) return deny(res, 401, 'not signed in')
    const people = this.opts.people?.() ?? { users: [] }
    const fleet = this.opts.fleet ?? null
    const ctx: NodesRouteContext = {
      user,
      may: (act) => this.mayAct(user, act),
      role: this.roleOf(user),
      people,
      mode: this.opts.team?.mode ?? 'personal',
      owner: people.users.find((one) => one.role === 'owner')?.id ?? OWNER,
      fleet: fleet === null ? null : () => fleet.now(),
      environment: this.opts.environment ?? null,
      projects: () => this.opts.projects?.() ?? [],
      drain: fleet === null ? null : (node, draining, by) => fleet.drain(node, draining, by),
      rebuild: this.opts.rebuild ?? null,
    }
    const answered: Answered =
      path === '/v1/nodes'
        ? await fleetRead(ctx)
        : path === '/v1/nodes/build'
          ? await rebuildWrite(ctx, await bodyOf(req))
          : await drainWrite(ctx, await bodyOf(req))
    send(res, answered.status, answered.body)
    return true
  }

  /**
   * Records' routes (`desk-records.ts`): the audit and its chain, read by
   * whoever manages the server; Keeping written through the owner's Tade's one
   * write by whoever may change its settings; export by anybody of their own,
   * and erasure by whoever manages people — each refused again by the server's
   * own rule whatever the page offered.
   */
  private async recordsAsked(req: IncomingMessage, res: ServerResponse, path: string, url: URL) {
    const user = this.signedIn(req)
    if (user === null) return deny(res, 401, 'not signed in')
    const people = this.opts.people?.() ?? { users: [{ id: OWNER, role: 'owner' as const }] }
    const owner = people.users.find((one) => one.role === 'owner')?.id ?? OWNER
    const held = this.opts.settings?.(owner) ?? null
    const records = this.opts.records ?? null
    const ctx: RecordsRouteContext = {
      user,
      may: (act) => this.mayAct(user, act),
      role: this.roleOf(user),
      people,
      mode: this.opts.team?.mode ?? 'personal',
      projects: () => this.opts.projects?.() ?? [],
      audit: records === null ? null : (ask) => records.page(ask),
      verify: records === null ? null : () => records.verify(),
      swept: async () => (records === null ? null : await records.swept()),
      groups: async () => (await settingsHere(this.opts.home, held)).groups,
      write: held ? (at, value) => held.write(at, value, 'desk') : null,
      exportUser: records === null ? null : (by, one) => records.exportUser(by, one),
      erase: records === null ? null : (by, one) => records.erase(by, one),
    }
    const method = req.method ?? 'GET'
    const answered: Answered =
      method === 'GET'
        ? path === '/v1/records'
          ? await recordsRead(ctx, url.searchParams)
          : await chainRead(ctx)
        : path === '/v1/records/keep'
          ? await keepWrite(ctx, await bodyOf(req))
          : path === '/v1/records/export'
            ? await exportWrite(ctx, await bodyOf(req))
            : path === '/v1/records/erase'
              ? await eraseWrite(ctx, await bodyOf(req))
              : { status: 404, body: { why: 'no such route' } }
    send(res, answered.status, answered.body)
    return true
  }

  /** The proposals waiting on a signed-in desk's user: none but the owner's. */
  private waiting(req: IncomingMessage, res: ServerResponse): true {
    const user = this.signedIn(req)
    if (user === null) return deny(res, 401, 'not signed in')
    send(res, 200, this.opts.proposals?.waiting(user) ?? [])
    return true
  }

  /**
   * Taking an invitation up (`/join#i=…`): what it is for, a ceremony that
   * makes a passkey bound to it, and the passkey made — only then is the
   * invitation spent and the user made, their passkey kept, and this browser
   * enrolled as their device with a session.
   */
  private async join(req: IncomingMessage, res: ServerResponse, path: string): Promise<true> {
    const team = this.opts.team
    if (!team) return deny(res, 404, 'this server takes nobody up')
    const body = await bodyOf(req)
    const secret = body?.invite
    const invited = team.invited(secret)
    if (invited === null || typeof secret !== 'string')
      return deny(res, 404, 'that invitation has lapsed, was used, or was never made here')
    const bound = `join ${createHash('sha256').update(secret).digest('hex')}`
    if (path === '/v1/join/look') {
      send(res, 200, invited)
      return true
    }
    if (path === '/v1/join/passkey/options') {
      // The user's id is not until the invitation is accepted, so the handle is minted here.
      const handle = `join-${randomBytes(12).toString('hex')}`
      const name = invited.name ?? 'Tade Server user'
      const asked = this.askCreate(handle, { name, displayName: name }, bound)
      while (this.handles.size >= 64)
        this.handles.delete(this.handles.keys().next().value as string)
      this.handles.set(asked.ceremony, handle)
      send(res, 200, asked)
      return true
    }
    if (path !== '/v1/join/passkey') return deny(res, 404, 'no such route')
    const ask = LinkAsk.safeParse({ key: body?.key, label: body?.label, kind: 'browser' })
    if (!ask.success) return deny(res, 400, 'malformed')
    const ceremony = typeof body?.ceremony === 'string' ? body.ceremony : ''
    const handle = this.handles.get(ceremony)
    this.handles.delete(ceremony)
    const set = this.challenges.take(ceremony, this.clock())
    if (set === null || set.ceremony !== 'create' || set.act !== bound || handle === undefined)
      return deny(res, 409, 'no challenge for this')
    const made = verifyMade(body?.credential, {
      challenge: set.challenge,
      origin: set.origin,
      rpId: set.rpId,
    })
    if (!made.ok) return deny(res, 403, made.why)
    if (this.credentials.some((one) => one.id === made.credential.id))
      return deny(res, 409, 'that passkey is somebody’s here already')
    // One taking-up at a time per invitation: the second waits for nothing and is refused.
    if (this.joining.has(bound)) return deny(res, 409, 'that invitation is being taken up')
    this.joining.add(bound)
    let user: string
    try {
      const said = {
        ...(typeof body?.name === 'string' && body.name.trim() !== ''
          ? { name: body.name.trim().slice(0, 200) }
          : {}),
        ...(typeof body?.email === 'string' && body.email.trim() !== ''
          ? { email: body.email.trim() }
          : {}),
      }
      user = (await team.accept(secret, said)).id
    } catch (cause) {
      return deny(res, 410, cause instanceof Error ? cause.message : String(cause))
    } finally {
      this.joining.delete(bound)
    }
    await mkdir(dirname(passkeysPath(this.opts.home, user)), { recursive: true, mode: 0o700 })
    await appendFile(
      passkeysPath(this.opts.home, user),
      `${JSON.stringify({ kind: 'made', credential: made.credential, at: new Date(this.clock()).toISOString(), rpId: set.rpId, handle } satisfies PasskeyLine)}\n`,
      { mode: 0o600 },
    )
    this.credentials.push({ ...made.credential, rpId: set.rpId, handle, user })
    this.opts.noted?.({ type: 'web_proved', detail: { what: 'somebody took an invitation up' } })
    const device = await this.opts.link().enrol(user, ask.data)
    await this.loggedIn(device.id)
    send(res, 201, {
      ok: true,
      user,
      device: device.id,
      ...this.opts.link().sessionFor(device.id),
    })
    return true
  }

  /** What a signed-in person sees of themselves. */
  private async me(req: IncomingMessage, res: ServerResponse): Promise<true> {
    const user = this.signedIn(req)
    if (user === null) return deny(res, 401, 'not signed in')
    // The services a Connect button on You › Accounts can sign them in to now (`connect.ts`).
    const connect = (await this.opts.connect?.offered()) ?? []
    const team = this.opts.team
    const person = team?.user(user) ?? null
    send(res, 200, {
      user,
      role: this.roleOf(user),
      name: person?.name ?? null,
      linked: person?.linked ?? [],
      offers: (team?.offers(user) ?? []).map((one) => ({ identity: one.identity, name: one.name })),
      mode: team?.mode ?? 'personal',
      connect,
      may: {
        invite: this.mayAct(user, 'invite'),
        manage: this.mayAct(user, 'manage'),
        settings: this.mayAct(user, 'settings'),
      },
      // Your seat, your Tade, how far you reach and who asked you to link (`desk-people.ts`).
      ...yourself(this.peopleContext(user)),
    })
    return true
  }

  /** What People and You are read and changed with, for whoever is signed in. */
  private peopleContext(user: string): PeopleRouteContext {
    const people = this.opts.people?.() ?? { users: [{ id: OWNER, role: 'owner' }] }
    const nodeHome = this.opts.setup?.nodeHome ?? null
    const link = this.opts.link()
    return {
      user,
      people,
      mode: this.opts.team?.mode ?? 'personal',
      now: this.clock(),
      active: (one) => this.active(one),
      devices: (one) => link.devicesOf(one),
      logins: this.logins,
      // The names the node here keeps a key under: never a value.
      kept: () => (nodeHome === null ? null : new Set(readNodeKeys(keysPath(nodeHome)).keys())),
      tades: this.opts.tades ?? null,
      projects: () => this.opts.projects?.() ?? [],
      asks: this.linkAsks,
      revoke: async (device) => {
        await link.revoke(device)
      },
      unlink: this.opts.team
        ? async (by, one, identity) => {
            await this.opts.team?.unlink(by, one, identity)
          }
        : null,
    }
  }

  /** A signed-in person's own changes: a link code, a suggested link answered, an account unlinked. */
  private async meWrite(req: IncomingMessage, res: ServerResponse, path: string): Promise<true> {
    const user = this.signedIn(req)
    if (user === null) return deny(res, 401, 'not signed in')
    const team = this.opts.team
    if (!team) return deny(res, 404, 'this server links nobody but on its machine')
    const body = await bodyOf(req)
    try {
      if (path === '/v1/me/link-code') {
        send(res, 200, team.linkCode(user))
        // Whoever asked them to link is answered: they took a code.
        this.linkAsks.done(user)
        return true
      }
      if (path === '/v1/me/offers/answer') {
        if (typeof body?.identity !== 'string' || typeof body.yes !== 'boolean')
          return deny(res, 400, 'an answer names the account, and says yes or no')
        const done = await team.confirm(user, body.identity, body.yes)
        send(res, 200, { identity: body.identity, linked: body.yes, ...done })
        return true
      }
      if (path === '/v1/me/connect') {
        // A Connect button for themselves, begun on the desk: nothing waits on it.
        const provider = typeof body?.provider === 'string' ? body.provider : ''
        const url = this.opts.connect?.button(provider, { user }, { kind: 'none' }) ?? null
        if (url === null)
          return deny(res, 409, `this server cannot sign anybody in to ${provider} now`)
        send(res, 200, { go: url })
        return true
      }
      if (path === '/v1/me/unlink') {
        const identity = body?.identity
        if (typeof identity !== 'string' || !IDENTITY.test(identity))
          return deny(res, 400, 'say which account')
        if (!(team.user(user)?.linked ?? []).includes(identity))
          return deny(res, 404, 'that account is not linked to you')
        await team.unlink(user, user, identity)
        send(res, 200, { unlinked: identity })
        return true
      }
    } catch (cause) {
      return deny(res, 409, cause instanceof Error ? cause.message : String(cause))
    }
    return deny(res, 404, 'no such route')
  }

  /** Who uses the server, for whoever may manage it: never a secret or a digest. */
  private peopleRead(req: IncomingMessage, res: ServerResponse): true {
    const user = this.signedIn(req)
    if (user === null) return deny(res, 401, 'not signed in')
    if (!this.mayAct(user, 'manage') && !this.mayAct(user, 'invite'))
      return deny(res, 403, 'only an owner or an admin sees who uses the server')
    const answered = peopleRead(this.peopleContext(user))
    send(res, answered.status, answered.body)
    return true
  }

  /**
   * A change to who uses the server, by an owner or admin (`people <verb> …`);
   * the rules are the team's, which refuses in words what this role may not do
   * to that person.
   */
  private async peopleWrite(
    req: IncomingMessage,
    res: ServerResponse,
    path: string,
  ): Promise<true> {
    const user = this.signedIn(req)
    if (user === null) return deny(res, 401, 'not signed in')
    const team = this.opts.team
    if (!team) return deny(res, 404, 'this server is its owner’s alone')
    const more = /^\/v1\/people\/(revoke|tade|link-ask|unlink)$/.exec(path)?.[1]
    if (more !== undefined) {
      // Each checked against whose it is (`mayChange`), and a person's own Tade by them too.
      const answered = await peopleAct(
        this.peopleContext(user),
        more as PeopleVerb,
        await bodyOf(req),
      )
      send(res, answered.status, answered.body)
      return true
    }
    const asked = /^\/v1\/people\/(invite|withdraw|role|disable|enable)$/.exec(path)
    if (!asked) return deny(res, 404, 'no such route')
    const verb = asked[1] as 'invite' | 'withdraw' | 'role' | 'disable' | 'enable'
    if (!this.mayAct(user, verb === 'invite' || verb === 'withdraw' ? 'invite' : 'manage'))
      return deny(res, 403, `a ${this.roleOf(user) ?? 'person'} may not do that`)
    const body = await bodyOf(req)
    const str = (key: string) => (typeof body?.[key] === 'string' ? (body[key] as string) : '')
    const roles = ['admin', 'member', 'viewer'] as const
    const role = roles.find((one) => one === str('role'))
    const target = str(verb === 'withdraw' ? 'invite' : 'user')
    if ((verb === 'invite' || verb === 'role') && role === undefined)
      return deny(res, 400, 'a role is admin, member or viewer')
    if (verb !== 'invite' && target === '') return deny(res, 400, 'say whom')
    const act =
      verb === 'invite'
        ? `people invite ${role}`
        : `people ${verb} ${target}${verb === 'role' ? ` ${role}` : ''}`
    try {
      if (verb === 'invite') {
        const made = await team.invite(user, {
          role: role as (typeof roles)[number],
          ...(str('name') ? { name: str('name') } : {}),
          ...(str('email') ? { email: str('email') } : {}),
        })
        send(res, 201, {
          id: made.id,
          role: made.role,
          until: made.until,
          url: joinUrl(this.opts.origin, made.secret),
        })
        return true
      }
      if (verb === 'withdraw') await team.withdraw(user, target)
      else if (verb === 'role') await team.setRole(user, target, role as (typeof roles)[number])
      else if (verb === 'disable') await team.disable(user, target)
      else await team.enable(user, target)
      send(res, 200, { done: act })
    } catch (cause) {
      return deny(res, 409, cause instanceof Error ? cause.message : String(cause))
    }
    return true
  }

  /**
   * The finished tasks a signed-in desk lists, newest first, inside the
   * projects and with the words its address asks (`historyOf`) — the same work
   * the `tasks` stream carries to any signed-in device.
   */
  private async history(req: IncomingMessage, res: ServerResponse, url: URL): Promise<true> {
    const user = this.signedIn(req)
    if (user === null) return deny(res, 401, 'not signed in')
    // Only the projects this user may see now, as the `tasks` stream carries them.
    const sees = this.opts.sees
    const done = (await this.opts.finished?.(HISTORY_LINES)) ?? []
    const lines = sees ? seenIn(done, (project) => sees(user, project)) : done
    send(res, 200, historyOf(lines, historyAskOf(url.searchParams)))
    return true
  }

  /**
   * What the signed-in person finds in past conversations with the words its
   * address asks (`?q=`), newest first: never a line of somebody else's
   * conversation with Tade, nor of a task in a project they may not read now.
   */
  private async saidFound(req: IncomingMessage, res: ServerResponse, url: URL): Promise<true> {
    const user = this.signedIn(req)
    if (user === null) return deny(res, 401, 'not signed in')
    const words = saidWordsIn(url.searchParams.get('q'))
    if (this.opts.findSaid === undefined) {
      send(res, 200, { found: [], why: 'off' })
      return true
    }
    const hits = words.length === 0 ? [] : await this.opts.findSaid(user, { words, limit: 40 })
    send(res, 200, {
      found: (hits ?? []).map((hit) => ({
        conversation: hit.conversation,
        task: hit.task,
        n: hit.n,
        at: hit.at > 0 ? new Date(hit.at).toISOString() : null,
        kind: hit.kind,
        said: hit.passage,
      })),
      why: hits === null ? 'off' : null,
    })
    return true
  }

  /**
   * The nodes lost now, for whoever may manage the server: which boxes each
   * held, which were started again elsewhere and which wait, and why
   * (`Nodes.lost`). Starting one again is the `start` verb of the task's own
   * Tade, which places it anywhere but the lost node.
   */
  private lostNodes(req: IncomingMessage, res: ServerResponse): true {
    const user = this.signedIn(req)
    if (user === null) return deny(res, 401, 'not signed in')
    if (!this.mayAct(user, 'manage'))
      return deny(res, 403, 'the server’s nodes are for whoever manages it')
    send(res, 200, { nodes: this.opts.lost?.() ?? [] })
    return true
  }

  /** The devices a signed-in desk may list: its user's. */
  async devices(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const user = this.signedIn(req)
    if (user === null) return deny(res, 401, 'not signed in')
    send(
      res,
      200,
      this.opts
        .link()
        .devicesOf(user)
        .map(({ key: _key, ...one }) => one),
    )
    return true
  }
}

/** `desk.html`, the one page the desk serves at every address it answers. */
export const DESK_PAGE = join(DESK_DIR, 'desk.html')

/** Every script path the desk serves: `desk.js` and the modules it imports. */
export const DESK_SCRIPTS: readonly string[] = [
  '/desk/desk.js',
  ...[...DESK_MODULES].map((one) => `/desk/${one}`),
  '/desk/passkey.js',
  '/desk/glyphs.js',
  '/desk/attention.js',
  '/desk/inbox-attention.js',
  '/desk/setup-row.js',
  '/desk/waiting.js',
  '/desk/client.js',
  ...[...CORE_MODULES].map((one) => `/desk/core/${one}.js`),
  ...[...AWAY_MODULES].map((one) => `/desk/away/${one}`),
]

/**
 * The script the desk serves at a path, or null where it serves none: what a
 * browser loads, and what the desk's pictures (`scripts/desk-still-visit.ts`)
 * load, so the two never disagree about a module.
 */
export async function deskScript(path: string): Promise<string | null> {
  // The desk's own modules, by name, never a path a browser chose.
  const name = path.startsWith('/desk/') ? path.slice('/desk/'.length) : null
  if (name !== null && (name === 'desk.js' || DESK_MODULES.has(name)))
    return readFile(join(DESK_DIR, name), 'utf8')
  // The away view's own ceremonies: one encoding of a passkey's answer, for both pages.
  if (path === '/desk/passkey.js')
    return readFile(join(dirname(require.resolve('@tade/web')), 'assets', 'passkey.js'), 'utf8')
  // The away view's own words for a state — the queue's are `describeQueueState`'s,
  // held to it by `glyphs.test.ts` — so the desk draws none of its own.
  if (path === '/desk/glyphs.js')
    return readFile(join(dirname(require.resolve('@tade/web')), 'assets', 'glyphs.js'), 'utf8')
  // The Inbox catching the eye — a pulse as something arrives, the count on the
  // title and icon, a notification where allowed — as the away view's own.
  // A setup board's row — marks, tones, words — as this laptop's Settings › Set up draws it too.
  if (path === '/desk/setup-row.js')
    return readFile(join(dirname(require.resolve('@tade/web')), 'assets', 'setup-row.js'), 'utf8')
  if (path === '/desk/attention.js')
    return readFile(join(dirname(require.resolve('@tade/web')), 'assets', 'attention.js'), 'utf8')
  // When it asks for the eye: the one rule the window keeps too (`inboxAttention`).
  if (path === '/desk/inbox-attention.js')
    return readFile(
      join(dirname(require.resolve('@tade/web')), 'assets', 'inbox-attention.js'),
      'utf8',
    )
  // Every surface's words for what waits (`@tade/core`'s), so the desk's
  // Inbox heads its groups as the window's DECISIONS and the away view do.
  if (path === '/desk/waiting.js') return waitingWordsModule()
  // The protocol's own client: the desk and local Tade run one client.
  if (path === '/desk/client.js') return deskClient(require.resolve('@tade/protocol/client'))
  // Core's Settings search, by name, never a path a browser chose.
  const core = /^\/desk\/core\/([a-z-]+)\.js$/.exec(path)?.[1]
  if (core !== undefined && CORE_MODULES.has(core))
    return deskClient(require.resolve(`@tade/core/${core}`))
  // The away view's own work view and what it imports, by name, never a path a browser chose.
  const away = path.startsWith('/desk/away/') ? path.slice('/desk/away/'.length) : null
  if (away !== null && AWAY_MODULES.has(away)) return readFile(join(awayAssets(), away), 'utf8')
  return null
}

/**
 * Where the desk's palette is: the away view's own tokens and fonts, read out
 * of its `desk.css` at every request (`deskTokens`), so the desk is drawn in
 * Away's colours by linking them rather than by a copy kept equal.
 */
export const DESK_TOKENS = '/desk/tokens.css'

/** The away view's tokens, with its fonts at the desk's `/desk/fonts/`. */
/**
 * Away's sign-in at a server's own address (`desk/sign-in.js`): Away's own
 * sheets, so it is Away's page, and the server's script, which ends in the cookie.
 */
const SIGN_IN_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Sign in · Tade</title>
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<link rel="icon" href="/assets/icon-192.png">
<link rel="stylesheet" href="/assets/next/desk.css">
<link rel="stylesheet" href="/assets/next/pair.css">
<script type="module" src="/desk/sign-in.js"></script>
</head>
<body><main class="outside"><h1>Opening Tade…</h1></main></body>
</html>
`

/** Where the desk's own rules are served for its screens inside Away (`away-screens.js`). */
export const AWAY_SCREENS_STYLE = '/desk/away-screens.css'

/**
 * The desk's own rules, for its screens inside Away: the `<style>` of
 * `desk.html`, with what is the desk page's alone left out — its page rules
 * (`PAGE_RULE`), the sidebar, the tab bar and the More sheet — and the rest in
 * `@scope (.server-box)`, so Away's own page is never restyled by it.
 */
export async function awayScreensStyle(): Promise<string> {
  const html = await readFile(join(DESK_DIR, 'desk.html'), 'utf8')
  const css = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? ''
  return `${scopedTo(css, '.server-box', DESK_PAGE_ONLY)}${IN_AWAY}`
}

/**
 * The desk's views name their columns as Away names its own (`.list`,
 * `.pane`), so Away's page rules — which hide its list off the Inbox and
 * place both in its grid — would hide theirs. Inside `.server-box` the desk's
 * layout is its own: its list and pane shown, in its own split, filling the
 * screen's column; on a phone, one at a time as the desk drew them.
 */
const IN_AWAY = `
.server-box { display: flex; flex-direction: column; flex: 1; min-height: 0; }
.server-box > :not(dialog, svg) { flex: 1; min-height: 0; }
.server-box .split > .list,
.server-box .split > .pane { display: flex; grid-area: auto; flex-direction: column; min-height: 0; overflow: auto; background: none; }
.server-box .split { grid-template-columns: minmax(260px, 360px) minmax(0, 1fr); height: 100%; }
@media (max-width: 720px) {
  .server-box .split { grid-template-columns: minmax(0, 1fr); }
  .server-box .split:not(.picked) > .pane, .server-box .split.picked > .list { display: none; }
}
`

/** The desk page's own frame, which its screens inside Away have no use for. */
const DESK_PAGE_ONLY =
  /^(main\b|\.side\b|\.side-|\.nav\b|\.nav-|\.state\b|\.tabbar\b|#more\b|\.inbox-arrived|\.inbox-reminded)/

export async function deskTokensStyle(): Promise<string> {
  return deskTokens(await readFile(join(awayAssets(), 'next', 'desk.css'), 'utf8'), {
    fonts: '/desk/fonts/',
  })
}

/** A document's own look, for the desk's Shared (`shares-view.js`): classes alone, so in no scope. */
const DOCUMENT_STYLE = '/desk/doc-page.css'

/** The away view's stylesheet the desk serves at a path, or null where it serves none. */
export async function deskStyle(path: string): Promise<string | null> {
  if (path === DOCUMENT_STYLE) return readFile(join(awayAssets(), 'next', 'doc-page.css'), 'utf8')
  const name = path.startsWith('/desk/away/next/') ? path.slice('/desk/away/next/'.length) : null
  if (name === null || !AWAY_STYLES.has(name)) return null
  return scopedStyle(await readFile(join(awayAssets(), 'next', name), 'utf8'))
}

/**
 * The page's own rules in an away view stylesheet: its fonts, its tokens and
 * its resets of `html`, `body` and every element, which are the desk's to
 * say. A rule is a top-level block, its selector the text before its `{`.
 */
const PAGE_RULE =
  /^(@font-face|:root|\[data-theme|\*|html\b|body\b|button\b|a\b|p,|ol,|code,|summary\b|kbd\b|::selection|:focus-visible|\[hidden\])/

/**
 * An away view stylesheet as the desk lays it: its page rules left out, and
 * the rest in `@scope (.place-work)`, which an `@keyframes` cannot be in.
 */
export function scopedStyle(css: string): string {
  return scopedTo(css, '.place-work')
}

/**
 * A stylesheet's rules inside `@scope (<root>)`: its page rules and whatever
 * `leave` names left out, its `@keyframes` kept outside, where a scope cannot
 * hold one. `@media` and `@container` blocks are kept whole, inside it.
 */
export function scopedTo(css: string, root: string, leave: RegExp | null = null): string {
  const kept: string[] = []
  const frames: string[] = []
  let at = 0
  while (at < css.length) {
    const open = css.indexOf('{', at)
    if (open < 0) break
    let depth = 0
    let end = open
    for (; end < css.length; end++) {
      if (css[end] === '{') depth++
      else if (css[end] === '}' && --depth === 0) break
    }
    const rule = css.slice(at, end + 1)
    const head = rule
      .slice(0, open - at)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .trim()
    if (head.startsWith('@keyframes')) frames.push(rule)
    else if (!PAGE_RULE.test(head) && (leave === null || !leave.test(head))) kept.push(rule)
    at = end + 1
  }
  return `${frames.join('\n')}\n@scope (${root}) {\n${kept.join('\n')}\n}\n`
}

/** `/desk/waiting.js`: core's group words, as a module the desk's browser imports. */
export function waitingWordsModule(): string {
  return `export const WAITING_GROUP_WORDS = Object.freeze(${JSON.stringify(WAITING_GROUP_WORDS)})\n`
}

function deny(res: ServerResponse, status: number, why: string): true {
  send(res, status, { why })
  return true
}

function script(res: ServerResponse, text: string): void {
  res.writeHead(200, {
    'content-type': 'text/javascript; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(text)
}

/**
 * The protocol's client as a browser loads it. **An installed server serves the
 * file as it is**: release staging took its types off already, with the same
 * `stripTypeScriptTypes` (`scripts/release/stage.ts`, held by
 * `test/release.test.ts`), so `tade-sh/protocol/client` resolves to a `.js`
 * that is never stripped again — and Node's ExperimentalWarning for the
 * stripper is never printed by a server somebody installed. Only a checkout,
 * where it resolves to the `.ts`, strips it here, once per process.
 */
const stripped = new Map<string, string>()
export async function deskClient(resolved: string): Promise<string> {
  if (!resolved.endsWith('.ts')) return readFile(resolved, 'utf8')
  const kept = stripped.get(resolved)
  if (kept !== undefined) return kept
  const { stripTypeScriptTypes } = require('node:module') as {
    stripTypeScriptTypes: (source: string, options: { mode: 'strip' }) => string
  }
  // A relative import names the `.ts` beside it, which the desk serves as
  // `.js`, as release staging rewrites it (`rewrite`, `scripts/release/stage.ts`).
  const text = stripTypeScriptTypes(await readFile(resolved, 'utf8'), { mode: 'strip' }).replace(
    /(['"])(\.{1,2}\/[^'"\n]*)\.ts\1/g,
    '$1$2.js$1',
  )
  stripped.set(resolved, text)
  return text
}

/**
 * When each browser device last logged in (`logins.jsonl`): the newest line a
 * device's. A line that does not read is skipped, as a passkey's is.
 */
export async function readLogins(home: string): Promise<Map<string, number>> {
  const text = await readFile(loginsPath(home), 'utf8').catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === 'ENOENT') return ''
    throw cause
  })
  const at = new Map<string, number>()
  for (const one of text.split('\n')) {
    if (one.trim() === '') continue
    let line: Partial<LoginLine>
    try {
      line = JSON.parse(one) as Partial<LoginLine>
    } catch (cause) {
      // A torn line is skipped, as a passkey's is; anything else is not this file's to hide.
      if (!(cause instanceof SyntaxError)) throw cause
      continue
    }
    const when = typeof line.at === 'string' ? Date.parse(line.at) : Number.NaN
    if (typeof line.device === 'string' && Number.isFinite(when))
      at.set(line.device, Math.max(when, at.get(line.device) ?? 0))
  }
  return at
}

/** A user's passkeys, with the newest counter each was seen at and the name it is held to. */
export async function readPasskeys(home: string, user: string): Promise<KeptPasskey[]> {
  const text = await readFile(passkeysPath(home, user), 'utf8').catch(
    (cause: NodeJS.ErrnoException) => {
      if (cause.code === 'ENOENT') return ''
      throw cause
    },
  )
  const byId = new Map<string, KeptPasskey>()
  for (const one of text.split('\n')) {
    if (one.trim() === '') continue
    let line: PasskeyLine
    try {
      line = JSON.parse(one) as PasskeyLine
    } catch {
      continue
    }
    if (line.kind === 'made')
      byId.set(line.credential.id, { ...line.credential, rpId: line.rpId ?? null })
    else {
      const known = byId.get(line.id)
      if (known) {
        known.counter = line.counter
        if (line.rpId !== undefined) known.rpId = line.rpId
      }
    }
  }
  return [...byId.values()]
}
