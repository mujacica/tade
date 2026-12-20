import {
  AWAY_ITSELF,
  type AwayAnswer,
  type AwayAsk,
  blocksFor,
  codeFor,
  noPairingSaid,
  type PendingCode,
  pairingUrl,
  readDevices,
  type Tickets,
  type Told,
  type WebAway,
  writeCode,
} from '@tade/web'
import { deviceViews, localOf, type PanelFacts, publicOf, remoteOf } from './web-panel.ts'
import { revokeEvery, revokeOne, type Sessions } from './web-sessions.ts'

// This machine's away view, answered for the page's own AWAY screen
// (`@tade/web`'s `away-there.ts` is the route and carries the argument).
//
// **Every press is this machine's own door, and nothing new.** A code is the
// one `tade web pair` writes (`writeCode`): the digest in the device list, the
// secret only in the link handed back once, nobody asked when it is used —
// the press there was the yes, as the command over SSH is. A sign-out is the
// panel's `revokeOne`, everything its `revokeEvery`, so the stream a revoked
// device holds closes here at once. What is answered is the panel's own facts
// (`PanelFacts`, `deviceViews`, `publicOf`), so the page's screen and the
// panel here draw one machine the same way.
//
// **Written down as the device's**, a `web_did` line a press, its verb and
// whether it was done — never the link, never the secret.

export interface AwayThereDeps {
  home: string
  facts: () => PanelFacts
  sessions: () => Sessions
  tickets: Tickets
  log: (line: Told) => Promise<void>
  /**
   * Answer the device asking at the door, the one that began at `at`, as the
   * panel's Allow and Deny do; throws why not where that one is not asking.
   */
  answerAsking?: (at: number, allow: boolean) => Promise<void>
  /** Link this machine to a Tade Server (`ServerSource.link`); absent where nothing here can. */
  link?: (url: string) => Promise<NonNullable<AwayAnswer['linking']>>
}

/** The window's `WebAway`. Never throws: what failed is the answer's `problem`. */
export function awayThereFrom(deps: AwayThereDeps): WebAway {
  return async (asked, device) => {
    let code: AwayAnswer['code'] = null
    let cannot: string | null = null
    let problem: string | null = null
    let linking: AwayAnswer['linking'] = null
    const pressed = 'press' in asked ? (asked as Pressed) : null
    if (pressed !== null) {
      try {
        const done = await press(deps, pressed)
        code = done.code
        cannot = done.cannot
        linking = done.linking ?? null
      } catch (err) {
        problem = err instanceof Error ? err.message : String(err)
      }
      // The window's own writer, which says a line it could not write rather than throwing.
      await deps.log({
        type: 'web_did',
        detail: {
          device,
          verb: `away ${pressed.press}`,
          state: problem !== null ? 'failed' : cannot !== null ? 'refused' : 'done',
        },
      })
    }
    return { ...(await answerOf(deps, code, cannot, problem)), linking }
  }
}

/** A press, rather than a look. */
type Pressed = Extract<AwayAsk, { press: string }>

/** One press, done by this machine's own doors. */
async function press(
  deps: AwayThereDeps,
  asked: Pressed,
): Promise<{ code: AwayAnswer['code']; cannot: string | null; linking?: AwayAnswer['linking'] }> {
  const facts = deps.facts()
  if (asked.press === 'link') {
    if (deps.link === undefined) return { code: null, cannot: 'this Tade links no server' }
    return { code: null, cannot: null, linking: await deps.link(asked.url) }
  }
  if (asked.press === 'code') {
    if (!facts.listening) return { code: null, cannot: 'the away view is off there' }
    const base = pairingUrl(facts.surface)
    if (base === null) {
      return { code: null, cannot: noPairingSaid(facts.surface) }
    }
    const now = facts.now
    const written = await writeCode(deps.home, { host: new URL(base).host, label: '' }, now)
    const url = `${base}#t=${written.secret}`
    const qr = codeFor(url)
    return {
      code: {
        url,
        device: written.device,
        secondsLeft: Math.max(0, Math.ceil((written.until - now) / 1000)),
        ...(qr === null ? {} : { qr: blocksFor(qr) }),
      },
      cannot: null,
    }
  }
  if (asked.press === 'allow') {
    const asking = deps.facts().asking
    if (asking === null) return { code: null, cannot: 'no device is asking now' }
    if (asking.at !== asked.at) return { code: null, cannot: 'another device is asking now' }
    if (deps.answerAsking === undefined) return { code: null, cannot: 'this Tade lets nobody in' }
    await deps.answerAsking(asked.at, asked.allow)
    return { code: null, cannot: null }
  }
  if (asked.press === 'revoke') {
    const known = facts.devices.some((one) => one.id === asked.device && one.revoked === null)
    // One known here is signed out even while the list cannot be read.
    const named = async () =>
      (await readDevices(deps.home)).pending.some((one) => one.id === asked.device)
    if (!known && !(await named())) return { code: null, cannot: 'no such device is paired there' }
    await revokeOne(deps.sessions(), asked.device)
    return { code: null, cannot: null }
  }
  await revokeEvery(deps.sessions(), deps.tickets)
  return { code: null, cannot: null }
}

/** What the tab draws: the panel's own facts, read again after any press. */
async function answerOf(
  deps: AwayThereDeps,
  code: AwayAnswer['code'],
  cannot: string | null,
  problem: string | null,
): Promise<AwayAnswer> {
  const facts = deps.facts()
  const shown = publicOf(facts)
  // The one file a handler may read: the codes written and not yet claimed.
  // One that could not be read is said, never answered as no code outstanding.
  let pending: readonly PendingCode[] = []
  try {
    pending = (await readDevices(deps.home)).pending
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err)
    problem ??= `its device list could not be read: ${why}`
  }
  const codes = pending
    .filter((one) => one.until > facts.now)
    .map((one) => ({ device: one.id, secondsLeft: Math.ceil((one.until - facts.now) / 1000) }))
  return {
    at: new Date(facts.now).toISOString(),
    listening: facts.listening,
    bind: facts.surface.bind,
    bound: [...facts.bound],
    reachable: facts.listening ? reachableOf(facts) : [],
    local: localOf(facts),
    remote: remoteOf(facts),
    public: shown === null ? null : { name: shown.name, up: shown.up, lines: [...shown.lines] },
    devices: deviceViews(facts, AWAY_ITSELF),
    codes,
    code,
    linking: null,
    asking:
      facts.asking === null
        ? null
        : {
            label: facts.asking.ask.label.slice(0, 200),
            from: facts.asking.ask.from.slice(0, 200),
            at: facts.asking.at,
          },
    streams: facts.streams,
    problem: problem ?? facts.problem,
    cannot,
  }
}

/** Where a phone could reach it: the address a code would carry, or nothing. */
function reachableOf(facts: PanelFacts): string[] {
  const base = pairingUrl(facts.surface)
  return base === null ? [] : [new URL(base).host]
}
