import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { appendFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LinkAsk } from '@tade/protocol/frames'
import { bodyOf, type LinkServer, send } from '@tade/protocol/serve'
import { Challenges } from '@tade/web/passkeys'
import { ALGORITHMS, type Credential, userIdOf, verifyMade, verifyProved } from '@tade/web/webauthn'
import {
  type DoneLine,
  HISTORY_LINES,
  historyAskOf,
  historyOf,
  seenIn,
  taskOfDeskPath,
} from './desk-tasks.ts'
import { IDENTITY, type People, type Role, USER_ID, userDir, usersDir } from './home.ts'
import { OwnerLinks } from './owner-link.ts'
import type { Proving } from './proving.ts'
import { retired } from './retired.ts'
import {
  type DeskSettings,
  deskGroups,
  type HeldSettings,
  NOT_HELD,
  rowAt,
  settingAct,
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
// - **A browser signs in with it**: the page makes its own device key (WebCrypto,
//   never sent), proves the passkey, and is enrolled as a device of kind
//   `browser` with a session — from then on it renews by signing, like any other
//   device.
// - **A link code is approved with it** — the challenge is set for exactly that
//   act (`link <code> <fingerprint>`), and the code is claimed before the
//   passkey is looked at, so a wrong passkey, a replay and a race all find
//   nothing. Revoking a device asks for it the same way (`revoke <device>`).
// - **An act whose verb asks for the passkey on the press** is proved with it
//   too (`proving.ts`): a challenge set for exactly that act (`challengeFor`),
//   answered on the device or, for one that holds no passkey, on `/prove#c=…`,
//   where the page shows what the press is for before it is made.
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
//   manage it. Every change is a passkey-proved act set for exactly it.

const OWNER = 'u_1'

/** The pages and scripts of the desk, served from beside this file. */
const DESK_DIR = join(dirname(fileURLToPath(import.meta.url)), 'desk')

const require = createRequire(import.meta.url)

/** The desk's modules beside `desk.js`: For you, Projects and a project's screen, Settings, and the guided Setup. */
const DESK_MODULES = new Set([
  'for-you.js',
  'for-you-view.js',
  'people-view.js',
  'settings-view.js',
  'shown-view.js',
  'setup-flow.js',
  'setup-view.js',
])

/** The fonts `desk.html` names, and the only files under `/desk/fonts/`. */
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

export interface DeskOptions {
  home: string
  origin: string
  link: () => LinkServer
  clock?: () => number
  /** The ceremonies set for acts, whose page and press the desk serves. */
  proving?: Proving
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
    | 'environments'
    | 'projects'
    | 'setupAgent'
    | 'nodes'
  >
  /** The proposals waiting on the owner, and their answer from here (`Surfaces.waiting`, `answer`). */
  /**
   * A user's own Tade's Settings (`settings.ts`), where it is running: the
   * window's rows and its one write. Read off the file, and written nowhere,
   * where it is not.
   */
  settings?: (user: string) => HeldSettings | null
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
  >
  /** Everybody `people.yaml` keeps, invitations too, for the people page. */
  people?: () => People
  /**
   * The journal's `task_done` lines, newest first, at most `limit` of them: what
   * the history (`/v1/history`, `desk-tasks.ts`) is folded from. None where not given.
   */
  finished?: (limit: number) => Promise<readonly DoneLine[]>
  /** Whether `user` may see `project` now (`mayRead`): the history lists no other. Every project where not given. */
  sees?: (user: string, project: string) => boolean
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
            // The owner's passkeys unless the wizard names whose (a member keeping their own key).
            challengeFor: (act: string, user?: string) => this.challengeFor(act, user ?? OWNER),
            proveFor: (ceremony: string, assertion: unknown, act: string, user?: string) =>
              this.proved(ceremony, assertion, act, user ?? OWNER),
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
   * A challenge for the owner's passkey, set for exactly one act (`proving.ts`):
   * its ceremony and the options a browser hands its authenticator. Null where
   * the owner has made no passkey yet.
   */
  challengeFor(
    act: string,
    user: string = OWNER,
  ): { ceremony: string; options: Record<string, unknown> } | null {
    if (!this.active(user)) return null
    const keys = this.credentials.filter((one) => one.user === user)
    if (keys.length === 0) return null
    return this.askGet(act, keys)
  }

  /**
   * A passkey of `user`'s — the owner's unless said — used for exactly this
   * act: null where it holds, or why not. Its challenge is taken once.
   */
  proveFor(
    ceremony: string,
    assertion: unknown,
    act: string,
    user: string = OWNER,
  ): Promise<string | null> {
    return this.proved(ceremony, assertion, act, user)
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

  /** A passkey of `user`'s used for exactly this act: null where it holds, or why not. */
  private async proved(
    ceremony: unknown,
    assertion: unknown,
    act: string | null,
    user: string,
  ): Promise<string | null> {
    const checked = await this.check(ceremony, assertion, act, user)
    return 'why' in checked ? checked.why : null
  }

  /**
   * A signed-in user's act that asks for their passkey: on `challenge`, the
   * ceremony set for exactly `act` is sent and false answered; otherwise true
   * where the body carries their press for it, and 403 sent where it does not.
   */
  private async pressedFor(
    res: ServerResponse,
    user: string,
    act: string,
    challenge: boolean,
    body: Record<string, unknown> | null,
  ): Promise<boolean> {
    if (challenge) {
      const asked = this.challengeFor(act, user)
      if (asked === null) deny(res, 409, 'you have no passkey here')
      else send(res, 200, asked)
      return false
    }
    const why = await this.proved(body?.ceremony, body?.assertion, act, user)
    if (why !== null) {
      this.opts.noted?.({ type: 'web_denied', detail: { why: 'passkey', code: act.split(' ')[0] } })
      deny(res, 403, 'not approved')
      return false
    }
    return true
  }

  /** The routes the desk serves beside the protocol's own. True where it answered. */
  async route(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    const path = url.pathname
    const method = req.method ?? 'GET'
    if (this.setup !== null && path.startsWith('/v1/setup')) return this.setup.route(req, res, url)
    if (method === 'GET') {
      if (path === '/v1/devices') return this.devices(req, res)
      if (path === '/v1/settings') return this.settingsRead(req, res)
      if (path === '/v1/me') return this.me(req, res)
      if (path === '/v1/people') return this.peopleRead(req, res)
      if (path === '/v1/history') return this.history(req, res, url)
      return path === '/v1/proposals' ? this.waiting(req, res) : this.page(path, res)
    }
    if (method !== 'POST') return false
    const link = this.opts.link()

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
      const device = await link.enrol(checked.user, ask.data)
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

    // The page a device with no passkey of its own sends the person to: what the
    // press is for, then the press. The ceremony is in the body, never the path.
    const proving = this.opts.proving
    if (path === '/v1/acts/proof/look') {
      const shown = proving?.look((await bodyOf(req))?.ceremony) ?? null
      if (shown === null) return deny(res, 404, 'no such challenge is waiting')
      send(res, 200, shown)
      return true
    }
    if (path === '/v1/acts/proof') {
      if (!proving) return deny(res, 404, 'no such challenge is waiting')
      const body = await bodyOf(req)
      const why = await proving.pressed(body?.ceremony, body?.assertion)
      if (why === 'no such challenge is waiting') return deny(res, 404, why)
      if (why !== null) return deny(res, 403, 'not approved')
      send(res, 200, { proved: true })
      return true
    }

    if (path === '/v1/settings/challenge' || path === '/v1/settings')
      return this.settingsWrite(req, res, path === '/v1/settings/challenge')

    if (path.startsWith('/v1/join/')) return this.join(req, res, path)
    if (path.startsWith('/v1/me/')) return this.meWrite(req, res, path)
    if (path.startsWith('/v1/people/')) return this.peopleWrite(req, res, path)

    const revoke = /^\/v1\/devices\/([0-9a-f]{16})\/revoke(\/challenge)?$/.exec(path)
    if (revoke) {
      const signedIn = this.signedIn(req)
      if (signedIn === null) return deny(res, 401, 'not signed in')
      const device = revoke[1] as string
      if (!link.devicesOf(signedIn).some((one) => one.id === device && !one.revoked))
        return deny(res, 404, 'no such device')
      if (revoke[2] !== undefined) {
        const asked = this.challengeFor(`revoke ${device}`, signedIn)
        if (asked === null) return deny(res, 409, 'you have no passkey here')
        send(res, 200, asked)
        return true
      }
      const body = await bodyOf(req)
      const why = await this.proved(body?.ceremony, body?.assertion, `revoke ${device}`, signedIn)
      if (why !== null) return deny(res, 403, 'not approved')
      await link.revoke(device)
      send(res, 200, { revoked: device })
      return true
    }
    return false
  }

  /** The user a desk request's bearer session is, or null. */
  private signedIn(req: IncomingMessage): string | null {
    const header = req.headers.authorization ?? ''
    const token = /^Bearer ([A-Za-z0-9_-]{32,128})$/.exec(header)?.[1]
    if (!token) return null
    const user = this.opts.link().sessionOf(token)?.device.user ?? null
    // A session outlives nobody's use of the server: one taken off is signed in nowhere.
    return user !== null && this.active(user) ? user : null
  }

  private setupOk(given: unknown): boolean {
    const secret = this.setupSecret
    if (secret === null || typeof given !== 'string' || given.length !== secret.length) return false
    return timingSafeEqual(Buffer.from(given), Buffer.from(secret))
  }

  /** The desk's pages and scripts, and the devices a signed-in desk lists. */
  private async page(path: string, res: ServerResponse): Promise<boolean> {
    // An away view this address served before: its worker removed, its pages led here.
    if (retired(path, res)) return true
    if (
      path === '/' ||
      path === '/link' ||
      path === '/setup' ||
      // Where GitHub sends the browser back once the App is made, and once it is installed.
      path === '/setup/github/made' ||
      path === '/setup/github/installed' ||
      path === '/devices' ||
      path === '/prove' ||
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
    if (
      path === '/desk/desk.js' ||
      (path.startsWith('/desk/') && DESK_MODULES.has(path.slice('/desk/'.length)))
    ) {
      // The desk's own modules, by name, never a path a browser chose.
      script(res, await readFile(join(DESK_DIR, path.slice('/desk/'.length)), 'utf8'))
      return true
    }
    if (path === '/desk/passkey.js') {
      // The away view's own ceremonies: one encoding of a passkey's answer, for both pages.
      script(
        res,
        await readFile(join(dirname(require.resolve('@tade/web')), 'assets', 'passkey.js'), 'utf8'),
      )
      return true
    }
    if (path === '/desk/glyphs.js') {
      // The away view's own words for a state — the queue's are `describeQueueState`'s,
      // held to it by `glyphs.test.ts` — so the desk draws none of its own.
      script(
        res,
        await readFile(join(dirname(require.resolve('@tade/web')), 'assets', 'glyphs.js'), 'utf8'),
      )
      return true
    }
    if (path === '/desk/client.js') {
      // The protocol's own client: the desk and local Tade run one client.
      script(res, await deskClient(require.resolve('@tade/protocol/client')))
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

  /** A signed-in desk's server settings, grouped as the window's page groups them. */
  private async settingsRead(req: IncomingMessage, res: ServerResponse): Promise<true> {
    const user = this.signedIn(req)
    if (user === null) return deny(res, 401, 'not signed in')
    const here = await settingsHere(this.opts.home, this.opts.settings?.(user) ?? null)
    send(res, 200, {
      held: here.held !== null,
      groups: deskGroups(here.groups),
      problem: here.problem ?? (here.held === null ? NOT_HELD : null),
    } satisfies DeskSettings)
    return true
  }

  /**
   * A setting changed from the desk: the passkey set for exactly that path and
   * value (`challenge`), then the held Tade's one write with the press. A path
   * that is no row of its page is refused before any passkey is asked for.
   */
  private async settingsWrite(
    req: IncomingMessage,
    res: ServerResponse,
    challenge: boolean,
  ): Promise<true> {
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
    const act = settingAct(body.path, body.value)
    if (challenge) {
      const asked = this.challengeFor(act, user)
      if (asked === null) return deny(res, 409, 'the owner has no passkey yet')
      send(res, 200, asked)
      return true
    }
    const why = await this.proved(body.ceremony, body.assertion, act, user)
    if (why !== null) {
      this.opts.noted?.({ type: 'web_denied', detail: { why: 'passkey', code: 'setting' } })
      return deny(res, 403, 'not approved')
    }
    try {
      const told = await held.write(body.path, body.value, 'desk')
      send(res, 200, { path: body.path, told })
    } catch (cause) {
      deny(res, 422, cause instanceof Error ? cause.message : String(cause))
    }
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
    send(res, 201, {
      ok: true,
      user,
      device: device.id,
      ...this.opts.link().sessionFor(device.id),
    })
    return true
  }

  /** What a signed-in person sees of themselves. */
  private me(req: IncomingMessage, res: ServerResponse): true {
    const user = this.signedIn(req)
    if (user === null) return deny(res, 401, 'not signed in')
    const team = this.opts.team
    const person = team?.user(user) ?? null
    send(res, 200, {
      user,
      role: this.roleOf(user),
      name: person?.name ?? null,
      linked: person?.linked ?? [],
      offers: (team?.offers(user) ?? []).map((one) => ({ identity: one.identity, name: one.name })),
      mode: team?.mode ?? 'personal',
      may: {
        invite: this.mayAct(user, 'invite'),
        manage: this.mayAct(user, 'manage'),
        settings: this.mayAct(user, 'settings'),
      },
    })
    return true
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
        return true
      }
      if (path === '/v1/me/offers/answer') {
        if (typeof body?.identity !== 'string' || typeof body.yes !== 'boolean')
          return deny(res, 400, 'an answer names the account, and says yes or no')
        const done = await team.confirm(user, body.identity, body.yes)
        send(res, 200, { identity: body.identity, linked: body.yes, ...done })
        return true
      }
      const unlink = /^\/v1\/me\/unlink(\/challenge)?$/.exec(path)
      if (unlink) {
        const identity = body?.identity
        if (typeof identity !== 'string' || !IDENTITY.test(identity))
          return deny(res, 400, 'say which account')
        if (!(team.user(user)?.linked ?? []).includes(identity))
          return deny(res, 404, 'that account is not linked to you')
        if (
          !(await this.pressedFor(res, user, `unlink ${identity}`, unlink[1] !== undefined, body))
        )
          return true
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
    const people = this.opts.people?.() ?? { users: [] }
    send(res, 200, {
      mode: this.opts.team?.mode ?? 'personal',
      users: people.users.map((one) => ({
        id: one.id,
        role: one.role,
        name: one.name ?? null,
        linked: one.linked ?? [],
        disabled: one.disabled ?? null,
        active: this.active(one.id),
      })),
      invites: (people.invites ?? []).map((one) => ({
        id: one.id,
        role: one.role,
        until: one.until,
        name: one.name ?? null,
      })),
    })
    return true
  }

  /**
   * A change to who uses the server, by an owner or admin, each proved with
   * their passkey for exactly it (`people <verb> …`); the rules are the
   * team's, which refuses in words what this role may not do to that person.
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
    const asked = /^\/v1\/people\/(invite|withdraw|role|disable|enable)(\/challenge)?$/.exec(path)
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
    if (!(await this.pressedFor(res, user, act, asked[2] !== undefined, body))) return true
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
   * the `tasks` stream carries to the same user: only projects they may see.
   */
  private async history(req: IncomingMessage, res: ServerResponse, url: URL): Promise<true> {
    const user = this.signedIn(req)
    if (user === null) return deny(res, 401, 'not signed in')
    const sees = this.opts.sees
    const done = (await this.opts.finished?.(HISTORY_LINES)) ?? []
    const lines = sees ? seenIn(done, (project) => sees(user, project)) : done
    send(res, 200, historyOf(lines, historyAskOf(url.searchParams)))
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
let stripped: string | null = null
export async function deskClient(resolved: string): Promise<string> {
  if (!resolved.endsWith('.ts')) return readFile(resolved, 'utf8')
  if (stripped !== null) return stripped
  const { stripTypeScriptTypes } = require('node:module') as {
    stripTypeScriptTypes: (source: string, options: { mode: 'strip' }) => string
  }
  stripped = stripTypeScriptTypes(await readFile(resolved, 'utf8'), { mode: 'strip' })
  return stripped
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
