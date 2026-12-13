import { randomBytes, timingSafeEqual } from 'node:crypto'
import { appendFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LinkAsk } from '@tade/protocol/frames'
import { bodyOf, type LinkServer, send } from '@tade/protocol/serve'
import { Challenges } from '@tade/web/passkeys'
import { ALGORITHMS, type Credential, userIdOf, verifyMade, verifyProved } from '@tade/web/webauthn'
import { taskOfDeskPath } from './desk-tasks.ts'
import { userDir } from './home.ts'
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

const OWNER = 'u_1'

/** The pages and scripts of the desk, served from beside this file. */
const DESK_DIR = join(dirname(fileURLToPath(import.meta.url)), 'desk')

const require = createRequire(import.meta.url)

/** The desk's modules beside `desk.js`: For you, Projects and a project's screen, Settings, and the guided Setup. */
const DESK_MODULES = new Set([
  'for-you.js',
  'for-you-view.js',
  'settings-view.js',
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
  | { kind: 'made'; credential: Credential; at: string; rpId?: string }
  | { kind: 'used'; id: string; counter: number; rpId?: string }

/** A passkey as the desk holds it: the name it is held to, null where no line says. */
export type KeptPasskey = Credential & { rpId: string | null }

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
  private credentials: KeptPasskey[] = []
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
            challengeFor: (act) => this.challengeFor(act),
            proveFor: (ceremony, assertion, act) => this.proved(ceremony, assertion, act),
            // A passkey held to another name is no way in here (`tade server owner-link`);
            // one whose name no line says counts, as it did before names were kept.
            passkey: () =>
              this.credentials.some((one) => (one.rpId ?? this.rpId()) === this.rpId()),
            passkeysAt: () => [
              ...new Set(this.credentials.flatMap((one) => (one.rpId === null ? [] : [one.rpId]))),
            ],
          })
  }

  /** Read the owner's passkeys; where there are none, write the one-time setup link. */
  static async open(opts: DeskOptions): Promise<Desk> {
    const desk = new Desk(opts)
    desk.credentials = await readPasskeys(opts.home, OWNER)
    if (desk.credentials.length === 0) {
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
  challengeFor(act: string): { ceremony: string; options: Record<string, unknown> } | null {
    if (this.credentials.length === 0) return null
    return this.ask('get', act)
  }

  /** The owner's passkey used for exactly this act: null where it holds, or why not. Its challenge is taken once. */
  proveFor(ceremony: string, assertion: unknown, act: string): Promise<string | null> {
    return this.proved(ceremony, assertion, act)
  }

  private ask(
    ceremony: 'create' | 'get',
    act?: string,
  ): { ceremony: string; options: Record<string, unknown> } {
    const id = randomBytes(12).toString('base64url')
    const set = this.challenges.set(id, ceremony, this.opts.origin, this.rpId(), this.clock(), act)
    const options =
      ceremony === 'create'
        ? {
            challenge: set.challenge,
            rp: { id: set.rpId, name: 'Tade Server' },
            user: { id: userIdOf(OWNER), name: 'owner', displayName: 'Tade Server owner' },
            pubKeyCredParams: ALGORITHMS.map((alg) => ({ type: 'public-key', alg })),
            timeout: 120_000,
            attestation: 'none',
            authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
          }
        : {
            challenge: set.challenge,
            rpId: set.rpId,
            allowCredentials: this.credentials.map((one) => ({ type: 'public-key', id: one.id })),
            userVerification: 'required',
            timeout: 120_000,
          }
    return { ceremony: id, options }
  }

  /** A passkey assertion by the owner, for exactly this act — or why not. Its challenge is taken once. */
  private async proved(
    ceremony: unknown,
    assertion: unknown,
    act: string | null,
  ): Promise<string | null> {
    if (typeof ceremony !== 'string') return 'no ceremony'
    const set = this.challenges.take(ceremony, this.clock())
    if (set === null || set.ceremony !== 'get') return 'no challenge for this'
    if ((set.act ?? null) !== act) return 'a challenge set for something else'
    const id = (assertion as { id?: unknown } | null)?.id
    const credential = this.credentials.find((one) => one.id === id)
    if (!credential) return 'a passkey this server does not know'
    const proved = verifyProved(assertion, {
      challenge: set.challenge,
      origin: set.origin,
      rpId: set.rpId,
      credential,
      device: OWNER,
    })
    if (!proved.ok) return proved.why
    credential.counter = proved.counter
    credential.rpId = set.rpId
    await appendFile(
      passkeysPath(this.opts.home, OWNER),
      `${JSON.stringify({ kind: 'used', id: credential.id, counter: proved.counter, rpId: set.rpId } satisfies PasskeyLine)}\n`,
      { mode: 0o600 },
    )
    return null
  }

  /** The routes the desk serves beside the protocol's own. True where it answered. */
  async route(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    const path = url.pathname
    const method = req.method ?? 'GET'
    if (this.setup !== null && path.startsWith('/v1/setup')) return this.setup.route(req, res, url)
    if (method === 'GET') {
      if (path === '/v1/devices') return this.devices(req, res)
      if (path === '/v1/settings') return this.settingsRead(req, res)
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
      send(res, 200, this.ask('create'))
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
      this.credentials.push({ ...made.credential, rpId: set.rpId })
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
      if (this.credentials.length === 0) return deny(res, 409, 'the owner has no passkey yet')
      send(res, 200, this.ask('get', 'desk'))
      return true
    }
    if (path === '/v1/desk/passkey') {
      const body = await bodyOf(req)
      const ask = LinkAsk.safeParse({ key: body?.key, label: body?.label, kind: 'browser' })
      if (!ask.success) return deny(res, 400, 'malformed')
      const why = await this.proved(body?.ceremony, body?.assertion, 'desk')
      if (why !== null) {
        this.opts.noted?.({ type: 'web_denied', detail: { why: 'passkey', code: 'desk' } })
        return deny(res, 403, 'not signed in')
      }
      const device = await link.enrol(OWNER, ask.data)
      send(res, 201, { device: device.id, user: device.user, ...link.sessionFor(device.id) })
      return true
    }

    const code = /^\/v1\/devices\/link\/([B-Z]{4}-[B-Z]{4})\/(challenge|approve)$/.exec(path)
    if (code) {
      const [, userCode, step] = code as unknown as [string, string, string]
      if (step === 'challenge') {
        const pending = link.pendingCode(userCode)
        if (pending === null) return deny(res, 404, 'no such code')
        send(res, 200, {
          ...this.ask('get', `link ${userCode} ${pending.fingerprint}`),
          ...pending,
        })
        return true
      }
      // Claimed before the passkey is looked at: one code, one attempt.
      const claimed = link.claim(userCode)
      const body = await bodyOf(req)
      if (claimed === null) return deny(res, 404, 'no such code')
      const why = await this.proved(
        body?.ceremony,
        body?.assertion,
        `link ${userCode} ${claimed.fingerprint}`,
      )
      const device = await claimed.finish(why === null)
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

    const revoke = /^\/v1\/devices\/([0-9a-f]{16})\/revoke(\/challenge)?$/.exec(path)
    if (revoke) {
      const signedIn = this.signedIn(req)
      if (signedIn === null) return deny(res, 401, 'not signed in')
      const device = revoke[1] as string
      if (!link.devicesOf(signedIn).some((one) => one.id === device && !one.revoked))
        return deny(res, 404, 'no such device')
      if (revoke[2] !== undefined) {
        send(res, 200, this.ask('get', `revoke ${device}`))
        return true
      }
      const body = await bodyOf(req)
      const why = await this.proved(body?.ceremony, body?.assertion, `revoke ${device}`)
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
    return this.opts.link().sessionOf(token)?.device.user ?? null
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
      // A task's own page, which opens its agent's conversation (`desk-tasks.ts`).
      taskOfDeskPath(path) !== null
    ) {
      const html = await readFile(join(DESK_DIR, 'desk.html'), 'utf8')
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy':
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",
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
    const body = await bodyOf(req)
    if (typeof body?.path !== 'string' || typeof body.value !== 'string')
      return deny(res, 400, 'a setting is changed by its path and the value it is to have')
    const held = this.opts.settings?.(user) ?? null
    if (held === null) return deny(res, 409, NOT_HELD)
    if (rowAt(held.rows(), body.path) === null)
      return deny(res, 404, `${body.path} is no setting this server's page has`)
    const act = settingAct(body.path, body.value)
    if (challenge) {
      const asked = this.challengeFor(act)
      if (asked === null) return deny(res, 409, 'the owner has no passkey yet')
      send(res, 200, asked)
      return true
    }
    const why = await this.proved(body.ceremony, body.assertion, act)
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
