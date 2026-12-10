import { randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  CONNECT_FIELDS,
  CONNECT_FLOWS,
  CONNECT_SOURCES,
  CONNECT_STATE_MS,
  type ConnectFieldName,
  type ConnectPage,
  type ConnectPress,
  type ConnectSource,
} from '@tade/core'
import { z } from 'zod'
import {
  connectHome,
  installedPage,
  madePage,
  nothingPage,
  notInstalledPage,
  PAGE_CSP,
} from './connect-page.ts'
import { mintConnectTicket } from './connect-tickets.ts'
import { type Refusal, refuse } from './errors.ts'
import { headersFor } from './headers.ts'
import { queryOf, readBody } from './request.ts'
import type { Route } from './routes.ts'

// The guided pages that connect a source: who may use
// them, the one-time word each press mints, and what a source sending the
// browser back is answered with.
//
// **Turning a source on is `never`-tier** (`surfaces.intake` in `reach.ts`):
// never the orchestrator's, never a paired phone's. So the page and its presses
// answer **on this machine alone** (`Route.here`: the loopback listener and a
// loopback `Host`), which from anywhere else is a person over SSH — the reach
// that can already edit `config.yaml` — and to an owner device asking the same
// over its own door (`/api/connect`, the Mac's window for a remote), or a
// paired phone, every one the person's own, which already turns a `never`-tier
// setting on from Settings — `/api/connect`, and the pages and presses
// themselves, from any door, under its session: its cookie and token, an exact
// `Origin`, a trusted origin and the passkey (`allowed`), and the page it is
// drawn carries that token for its presses. Nothing else a phone holds gets to
// the pages or presses: the public listener refuses this machine's names at
// the door, a `lan` bind is public, and no session at all is the `404` of a
// path nobody built.
//
// **On this door no session is asked, and a ticket is** (`connect-tickets.ts`).
// The page is opened in whatever browser is here, or through another machine's
// link, neither of which holds a session; the cross-site layers are asked
// anyway — a press is a `POST` with an exact `Origin`, JSON only and
// `Sec-Fetch-Site: same-origin` where sent, so no page in a browser here can
// make one for somebody. But loopback is every account on this machine, and a
// program that is not a browser sends whatever headers it likes, so a press
// also carries the ticket its link was opened with: printed by `tade web
// connect`, minted by Open or Copy on Settings › Intake, or handed to another
// machine of the person's over its owner session (`connectHere`, `ticket`),
// whose `tade remote connect` puts it on each press it carries. Without one,
// another account here could replace the App with one of its own choosing; with one, only somebody running as you can.
//
// **No press here keeps anything pasted** (`keep`), and none installs with a
// proof key: those were Slack's and Linear's, which a Tade Server connects
// (design §16). A word still carries a verifier where one is minted with it,
// for whoever installs that way.
//
// **The callbacks are on the public name** where there is one (GitHub sends
// the browser there), and
// nothing but the word answers them: one this machine minted at a press, for
// the host it is answered at, within ten minutes, and burned at the first use
// — before the code is exchanged, so a replay, a race and a failure all find
// nothing. A stranger who reaches one has nothing to present, and is told
// there is nothing here. The page that answers never shows a secret: it says
// what was made and what is next.

/** How many words may be outstanding at once: a page pressed again and again forgets its oldest. */
export const STATES_HELD = 16

/** One word, as it was minted. */
interface Minted {
  source: ConnectSource
  press: ConnectPress
  /** The `Host` the source will send the browser back to, exactly. */
  host: string
  until: number
  /** The proof key's verifier, where the source installs with one: never sent anywhere but its exchange. */
  verifier?: string
}

/**
 * The one-time words, in this window's memory and nowhere else.
 *
 * In memory because the press and the callback are one person's next few
 * minutes in front of one window, and a word on disk would be one more thing
 * an agent here could read. A window that closed in between has forgotten it,
 * which is the press asked for again.
 */
export class ConnectStates {
  private readonly held = new Map<string, Minted>()

  mint(what: Omit<Minted, 'until'>, now: number): string {
    this.forget(now)
    const state = randomBytes(24).toString('base64url')
    this.held.set(state, { ...what, until: now + CONNECT_STATE_MS })
    while (this.held.size > STATES_HELD) {
      const oldest = this.held.keys().next().value
      if (oldest === undefined) break
      this.held.delete(oldest)
    }
    return state
  }

  /**
   * Whether this word was minted for this source, press and host, and is still
   * good — what it was minted with where it is, else null — and it is burned
   * whatever the answer, **before** anything is done with it, so a second try
   * with the same word finds nothing.
   */
  take(
    state: string,
    what: Omit<Minted, 'until' | 'verifier'>,
    now: number,
  ): { verifier: string | null } | null {
    const found = this.held.get(state)
    this.held.delete(state)
    if (found === undefined || found.until <= now) return null
    const same =
      found.source === what.source &&
      found.press === what.press &&
      found.host.toLowerCase() === what.host.toLowerCase()
    return same ? { verifier: found.verifier ?? null } : null
  }

  clear(): void {
    this.held.clear()
  }

  private forget(now: number): void {
    for (const [state, one] of this.held) if (one.until <= now) this.held.delete(state)
  }
}

/** What a press makes: where the browser goes, and — to make an app — what it posts there. */
export interface ConnectForm {
  url: string
  fields?: Readonly<Record<string, string>>
}

/** What making the app is asked with: where it lives and answers. Built here, from the door. */
export interface ConnectWant {
  home: string
  hook: string | null
  made: string
  installed: string
  /** The one-time word the source brings back, or '' where it brings nothing back. */
  state: string
  name: string
  organisation?: string
}

/** What a source sending the browser back after an install brought with it. */
export interface ConnectReturn {
  /** The code to exchange, where the source sends one; null where none came. */
  code: string | null
  /** The source's own word for why it did not install, where it said one (`access_denied`). */
  error: string | null
  /** The address the browser came back to: what the code's exchange must name again. */
  home: string
  /** The proof key's verifier the press minted with its word, where the source installs with one. */
  verifier?: string | null
}

/** The window's half: what is true of a source now, and the things only it can do. */
export interface WebConnecting {
  /**
   * A source's page as it stands now, with what making its app asks for and
   * why. Answers within its own deadline, a source that could not be asked
   * being a step that says so.
   */
  page(source: ConnectSource): Promise<{
    page: ConnectPage
    asks: readonly { what: string; why: string }[]
    events: readonly string[]
  }>
  /** Where the browser goes to make the app, and what it posts there where it posts anything. Pure. */
  form(source: ConnectSource, want: ConnectWant): ConnectForm
  /**
   * Where the browser goes to install it, carrying `state`, coming back to
   * `home` — and, where the source installs with a proof key, the verifier's
   * digest (`challenge`); null where no app is kept to install.
   */
  installUrl(
    source: ConnectSource,
    state: string,
    home: string,
    challenge: string | null,
  ): string | null
  /**
   * The code the source sent the browser back with, exchanged and kept through
   * the one write path: what was made, or why not — in Tade's words, never a
   * secret.
   */
  made(source: ConnectSource, code: string): Promise<{ name: string } | { problem: string }>
  /**
   * The source said it was installed: whatever holds what the page reads,
   * reads again — and where it sent a code, the code exchanged for the token
   * and kept. Where it is installed now, or why not.
   */
  installed(
    source: ConnectSource,
    back: ConnectReturn,
  ): Promise<{ where: string | null } | { problem: string }>
  /**
   * What the person pasted from the source's own page, kept through the one
   * write path: the names of what was kept, or why nothing was. No route here
   * asks it today (no source has a `keep` press); another machine's link
   * still carries it.
   */
  keep(
    source: ConnectSource,
    fields: Partial<Record<ConnectFieldName, string>>,
  ): Promise<{ kept: readonly string[] } | { problem: string }>
}

/** What a request to these routes is answered by, from the server. */
export interface Connecting {
  connecting: WebConnecting | undefined
  states: ConnectStates
  /** This machine's public name, where it has one: where callbacks are answered. */
  publicName: string | null
  /** The request's `Host`, as the guard accepted it. */
  host: string
  /** Whether that `Host` is one the config trusts, so a browser there is on `https`. */
  secure: boolean
  /**
   * The session's token where a paired device asked off this machine's
   * door, for the page to send with its presses;
   * null on this machine's door, which asks no session.
   */
  csrf?: string | null
  now: number
}

/** Where a browser at this door is sent back to: the public name, else this door on its own scheme. */
function homeOf(at: Pick<Connecting, 'publicName' | 'host' | 'secure'>): string {
  if (at.publicName !== null) return `https://${at.publicName}`
  return `${at.secure ? 'https' : 'http'}://${at.host}`
}

/** The page and its presses, and a source sending the browser back: one of `CONNECTS`. */
export async function carryConnect(
  route: Route,
  req: IncomingMessage,
  res: ServerResponse,
  at: Connecting,
  json: (body: unknown, status?: number) => void,
  answer: (refusal: Refusal) => void,
): Promise<void> {
  const connecting = at.connecting
  if (connecting === undefined) return answer(refuse('no_such'))
  if (route.connects === 'page') {
    const pages = await Promise.all(CONNECT_SOURCES.map((one) => connecting.page(one)))
    return html(res, 200, connectHome(pages, at.csrf ?? null))
  }
  const source = route.source
  if (source === undefined) return answer(refuse('no_such'))
  if (route.connects === 'press') {
    const got = await readBody(req)
    if (!got.read) return answer(got.refusal)
    const press = route.press
    if (press === undefined) return answer(refuse('malformed'))
    const asked = PressSchema.safeParse(got.body)
    if (!asked.success) return answer(refuse('malformed'))
    const made = pressed(connecting, at, source, press, asked.data)
    return 'refusal' in made ? json(made.said, made.refusal.status) : json(made.form)
  }
  // The source sending the browser back: the word, and nothing else, decides.
  const query = queryOf(req.url ?? '/')
  const state = query.get('state') ?? ''
  const press: ConnectPress = route.back === 'made' ? 'make' : 'install'
  const minted = at.states.take(state, { source, press, host: at.host }, at.now)
  if (minted === null) return html(res, 404, nothingPage())
  if (press === 'install') {
    // Where the browser came back to is where the code's exchange says it was
    // sent, which a source holds to the redirect the install was asked with.
    const home =
      at.publicName !== null && at.publicName.toLowerCase() === at.host.toLowerCase()
        ? `https://${at.publicName}`
        : `${at.secure ? 'https' : 'http'}://${at.host}`
    const installed = await connecting.installed(source, {
      code: query.get('code'),
      error: query.get('error'),
      home,
      verifier: minted.verifier,
    })
    if ('problem' in installed) return html(res, 502, notInstalledPage(source, installed.problem))
    return html(res, 200, installedPage(source, installed.where))
  }
  // What was kept is written down where it was written: a `config_changed`
  // line a key, by the window's one write path, each said as `set`.
  const kept = await connecting.made(source, query.get('code') ?? '')
  if ('problem' in kept) return html(res, 502, madePage({ problem: kept.problem }))
  // The next press is offered on the same page, with a word of its own: the
  // browser that just made the app is the one that installs it, and the page
  // it came from is on a door it may not be at now (`here`).
  const next = mintInstall(at, source, at.host)
  const install = connecting.installUrl(source, next.state, `https://${at.host}`, next.challenge)
  return html(res, 200, madePage({ name: kept.name, install }))
}

/** A word for an install, for the host the source will send the browser back to. */
function mintInstall(
  at: Pick<Connecting, 'states' | 'now'>,
  source: ConnectSource,
  host: string,
): { state: string; challenge: string | null } {
  return { state: at.states.mint({ source, press: 'install', host }, at.now), challenge: null }
}

/** What a press may carry: making an app under an organisation, and its name. Nothing else. */
export const PressSchema = z.strictObject({
  organisation: z
    .string()
    .regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/)
    .optional(),
  name: z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,33}$/)
    .optional(),
})

/**
 * One press: a word minted for the host the source will send the browser back
 * to, and the form or address that carries it. **That host is this machine's
 * public name where it has one**; without one it is the door the press came
 * in at — `localhost:<port>`, which a browser here, or at the end of an
 * `ssh -L`, reaches. The app is made with no webhook either way: a delivery is
 * a Tade Server's (design §16). A press nothing comes back from mints no word.
 */
export function pressed(
  connecting: WebConnecting,
  at: Pick<Connecting, 'states' | 'publicName' | 'host' | 'secure' | 'now'>,
  source: ConnectSource,
  press: ConnectPress,
  asked: z.infer<typeof PressSchema>,
): { form: ConnectForm } | { refusal: Refusal; said: { error: string; said: string } } {
  const flow = CONNECT_FLOWS[source]
  const back = at.publicName ?? at.host
  const home = homeOf(at)
  const returns = flow.backs.includes(press === 'make' ? 'made' : 'installed')
  if (press === 'install') {
    const minted = mintInstall(at, source, back)
    const url = connecting.installUrl(source, minted.state, home, minted.challenge)
    if (url === null) {
      const refusal = refuse('no_such')
      return {
        refusal,
        said: { error: refusal.error, said: 'there is no app kept here to install yet' },
      }
    }
    return { form: { url } }
  }
  const state = returns ? at.states.mint({ source, press, host: back }, at.now) : ''
  const form = connecting.form(source, {
    home,
    hook: null,
    made: `${home}/connect/${source}/made`,
    installed: `${home}/connect/${source}/installed`,
    state,
    name: asked.name ?? defaultName(at.publicName),
    ...(asked.organisation === undefined ? {} : { organisation: asked.organisation }),
  })
  return { form }
}

/**
 * A name to suggest: GitHub wants every App's name unique across GitHub and at
 * most 34 characters, so it carries the machine's public name where there is
 * one, cut to fit. The person may change it before the press.
 */
export function defaultName(publicName: string | null): string {
  const named = publicName === null ? 'Tade' : `Tade ${publicName.split('.')[0] ?? ''}`
  return named.slice(0, 34).trim()
}

function html(res: ServerResponse, status: number, page: string): void {
  res.writeHead(status, {
    ...headersFor('api', 'text/html; charset=utf-8'),
    'content-security-policy': PAGE_CSP,
  })
  res.end(page)
}

/**
 * The owner's ask (`OWNED`'s `connect`): a source's page as it stands, and —
 * pressed — the form that carries a word minted here, for another machine of
 * the person's whose browser cannot reach this one's loopback door. **Only
 * where this machine has a public name**, because that is where GitHub will
 * send that browser back to; without one the way in is this machine's own
 * `/connect`, which `tade remote connect` there serves to its browser over the
 * link (`RemoteLink.pages`), and the answer says so.
 *
 * **And a ticket, asked for** (`ticket`): what that link puts on each press it
 * carries to this machine's own door (`connect-tickets.ts`), since the browser
 * there was handed none — minted for an owner's session, which is the SSH key.
 */
export async function connectHere(
  req: IncomingMessage,
  at: Pick<Connecting, 'connecting' | 'states' | 'publicName' | 'host' | 'secure' | 'now'> & {
    home: string
  },
): Promise<{ body: ConnectAnswer } | { refusal: Refusal }> {
  const connecting = at.connecting
  if (connecting === undefined) return { refusal: refuse('no_such') }
  const got = await readBody(req)
  if (!got.read) return { refusal: got.refusal }
  const asked = OwnerAskSchema.safeParse(got.body)
  if (!asked.success) return { refusal: refuse('malformed') }
  const { source, press, ticket, ...rest } = asked.data
  const seen = await connecting.page(source)
  if (ticket === true) {
    const minted = await mintConnectTicket(at.home, at.now)
    return { body: { ...seen, publicName: at.publicName, form: null, ticket: minted.ticket } }
  }
  if (press === undefined) return { body: { ...seen, publicName: at.publicName, form: null } }
  if (at.publicName === null) {
    return {
      body: {
        ...seen,
        publicName: null,
        form: null,
        cannot: `this machine has no public name, so ${seen.page.title} cannot send a browser elsewhere back to it: give it one with \`tade host domain\`, or open /connect here with \`tade remote connect\` on the machine asking`,
      },
    }
  }
  const made = pressed(connecting, at, source, press, rest)
  if ('refusal' in made)
    return { body: { ...seen, publicName: at.publicName, form: null, cannot: made.said.said } }
  return { body: { ...seen, publicName: at.publicName, form: made.form } }
}

/** What an owner may ask: one source's page, and one press on it that opens a browser. */
export const OwnerAskSchema = PressSchema.extend({
  source: z.enum(CONNECT_SOURCES),
  press: z.enum(['make', 'install']).optional(),
  /** A ticket for this machine's own pages, for the link that serves them elsewhere (`pages.ts`). */
  ticket: z.literal(true).optional(),
})

const Said = z.string().max(600)
const StepSchema = z.object({
  id: z.enum(['make', 'keep', 'install', 'deliveries']),
  title: z.string().max(80),
  done: z.boolean(),
  said: Said,
  press: z
    .object({
      act: z.enum(['make', 'keep', 'install']),
      label: z.string().max(40),
      fields: z
        .array(
          z.object({
            name: z.enum(CONNECT_FIELDS),
            label: z.string().max(80),
            secret: z.boolean(),
            placeholder: z.string().max(80).optional(),
          }),
        )
        .max(8)
        .optional(),
      replaces: Said.optional(),
    })
    .optional(),
})

/** The answer, as this machine gives it and another reads it: for its shape, every value bounded. */
export const ConnectAnswerSchema = z.object({
  page: z.object({
    source: z.enum(CONNECT_SOURCES),
    title: z.string().max(40),
    steps: z.array(StepSchema).max(8),
    // An older Tade's answer says nothing of what its app may write.
    writes: Said.default(''),
  }),
  asks: z.array(z.object({ what: z.string().max(80), why: Said })).max(16),
  events: z.array(z.string().max(64)).max(32),
  publicName: z.string().max(253).nullable(),
  /** The form a press made: where the browser goes, and what it posts there. */
  form: z
    .object({
      url: z.string().max(8192),
      fields: z.record(z.string(), z.string().max(16_384)).optional(),
    })
    .nullable(),
  /** Why a press made nothing. */
  cannot: Said.optional(),
  /** A ticket for this machine's own pages, where one was asked for (`connect-tickets.ts`). */
  ticket: z
    .string()
    .regex(/^[A-Za-z0-9_-]{27}$/)
    .optional(),
})
export interface ConnectAnswer {
  page: ConnectPage
  asks: readonly { what: string; why: string }[]
  events: readonly string[]
  publicName: string | null
  form: ConnectForm | null
  cannot?: string
  ticket?: string
}
